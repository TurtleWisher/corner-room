"""Consistent problem+json errors. No stack traces in responses."""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError
from starlette.exceptions import HTTPException as StarletteHTTPException

from cornerroom.infra.logging import redact_path
from cornerroom.kernel.pagination import InvalidCursorError

log = structlog.get_logger("errors")


class AppError(Exception):
    def __init__(
        self,
        code: str,
        title: str,
        status: int,
        detail: str | None = None,
        extras: dict[str, Any] | None = None,
    ) -> None:
        self.code = code
        self.title = title
        self.status = status
        self.detail = detail or title
        self.extras = extras or {}
        super().__init__(self.detail)


class UnauthorizedError(AppError):
    def __init__(self, detail: str = "Authentication required") -> None:
        super().__init__("UNAUTHENTICATED", "Unauthenticated", 401, detail)


class ForbiddenError(AppError):
    def __init__(self, detail: str = "Not permitted") -> None:
        super().__init__("FORBIDDEN", "Forbidden", 403, detail)


class NotFoundError(AppError):
    def __init__(self, detail: str = "Not found") -> None:
        super().__init__("NOT_FOUND", "Not found", 404, detail)


class ConflictError(AppError):
    def __init__(self, detail: str = "Conflict") -> None:
        super().__init__("CONFLICT", "Conflict", 409, detail)


class ResidencyGateError(AppError):
    def __init__(self, detail: str = "Storage class blocked until a cloud region is named") -> None:
        super().__init__("RESIDENCY_GATE", "Residency gate", 403, detail)


def problem(
    *,
    status: int,
    code: str,
    title: str,
    detail: str,
    request_id: str | None,
    instance: str | None = None,
    extras: dict[str, Any] | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "type": f"https://cornerroom.local/problems/{code.lower().replace('_', '-')}",
        "title": title,
        "status": status,
        "code": code,
        "detail": detail,
        "instance": instance,
        "request_id": request_id,
        "correlation_id": request_id,
    }
    if extras:
        body.update(extras)
    return body


def _request_id(request: Request) -> str | None:
    return (
        getattr(request.state, "correlation_id", None)
        or getattr(request.state, "request_id", None)
        or request.headers.get("x-correlation-id")
        or request.headers.get("x-request-id")
    )


def safe_validation_errors(errors: Any) -> list[dict[str, Any]]:
    """Each validation error as its type, place and message only.

    Raw `input` can be the request's own bytes (a body sent without a JSON content type), which
    JSON can't carry: the reply itself then crashed into a 500 (live, 2026-12-02). It also echoed
    what was typed, a password included. `ctx` can hold exception objects. Neither goes out.
    """
    out: list[dict[str, Any]] = []
    for err in errors or []:
        if not isinstance(err, dict):
            continue
        out.append(
            {
                "type": str(err.get("type", "")),
                "loc": [p if isinstance(p, (int, str)) else str(p) for p in err.get("loc", ())],
                "msg": str(err.get("msg", "")),
            }
        )
    return out


def _is_data_error(exc: BaseException) -> bool:
    """True when the database driver rejected a value (asyncpg DataError and its kinds)."""
    seen: BaseException | None = exc
    for _ in range(5):
        if seen is None:
            return False
        if any(cls.__name__ == "DataError" for cls in type(seen).__mro__):
            return True
        seen = getattr(seen, "orig", None) or seen.__cause__
    return False


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content=problem(
                status=exc.status,
                code=exc.code,
                title=exc.title,
                detail=exc.detail,
                request_id=_request_id(request),
                instance=redact_path(str(request.url.path)),
                extras=exc.extras,
            ),
            media_type="application/problem+json",
        )

    @app.exception_handler(InvalidCursorError)
    async def cursor_handler(request: Request, exc: InvalidCursorError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=problem(
                status=422,
                code="VALIDATION_ERROR",
                title="Invalid cursor",
                detail="Invalid cursor",
                request_id=_request_id(request),
                instance=redact_path(str(request.url.path)),
            ),
            media_type="application/problem+json",
        )

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=problem(
                status=422,
                code="VALIDATION_ERROR",
                title="Validation Error",
                detail="Request failed validation",
                request_id=_request_id(request),
                instance=redact_path(str(request.url.path)),
                extras={"errors": safe_validation_errors(exc.errors())},
            ),
            media_type="application/problem+json",
        )

    @app.exception_handler(DBAPIError)
    async def data_error_handler(request: Request, exc: DBAPIError) -> JSONResponse:
        # The database refused a value (a number beyond its range, text longer than the column).
        # That is bad input, not a crash (security stage 1, 2026-10-24). Any other database
        # failure stays an internal error.
        if not _is_data_error(exc):
            return await unhandled_handler(request, exc)
        log.warning("value_out_of_range", path=redact_path(str(request.url.path)))
        return JSONResponse(
            status_code=422,
            content=problem(
                status=422,
                code="VALIDATION_ERROR",
                title="Validation Error",
                detail="A value is out of range",
                request_id=_request_id(request),
                instance=redact_path(str(request.url.path)),
            ),
            media_type="application/problem+json",
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = "NOT_FOUND" if exc.status_code == 404 else "HTTP_ERROR"
        title = "Not found" if exc.status_code == 404 else "Request failed"
        return JSONResponse(
            status_code=exc.status_code,
            content=problem(
                status=exc.status_code,
                code=code,
                title=title,
                detail=str(exc.detail),
                request_id=_request_id(request),
                instance=redact_path(str(request.url.path)),
            ),
            media_type="application/problem+json",
        )

    @app.exception_handler(Exception)
    async def unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
        log.exception("unhandled_error", error_code="INTERNAL_ERROR")
        return JSONResponse(
            status_code=500,
            content=problem(
                status=500,
                code="INTERNAL_ERROR",
                title="Internal Error",
                detail="An unexpected error occurred",
                request_id=_request_id(request),
                instance=redact_path(str(request.url.path)),
            ),
            media_type="application/problem+json",
        )
