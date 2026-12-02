"""A body the API can't read gets a clean 422, never a 500 (live, 2026-12-02).

Saving a royalty rate sent JSON without a JSON content type. FastAPI reported the raw body bytes
as the error's `input`, and writing that into the reply crashed into a 500. The reply now carries
each error's type, place and message only, so it never echoes what was typed either.
"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from cornerroom.infra.errors import register_exception_handlers, safe_validation_errors


class _Body(BaseModel):
    share_bps: int
    password: str | None = None


def _app() -> FastAPI:
    app = FastAPI()
    register_exception_handlers(app)

    @app.put("/thing")
    async def put_thing(body: _Body) -> dict:
        return {"ok": body.share_bps}

    return app


def test_body_sent_as_plain_text_gets_a_422_not_a_500() -> None:
    client = TestClient(_app(), raise_server_exceptions=False)
    res = client.put("/thing", content=b'{"share_bps": 7000}', headers={"Content-Type": "text/plain"})
    assert res.status_code == 422
    body = res.json()
    assert body["code"] == "VALIDATION_ERROR"
    assert body["errors"] and all(set(e) == {"type", "loc", "msg"} for e in body["errors"])


def test_reply_never_echoes_what_was_typed() -> None:
    client = TestClient(_app(), raise_server_exceptions=False)
    res = client.put("/thing", json={"share_bps": "lots", "password": "hunter2-secret"})
    assert res.status_code == 422
    assert "hunter2-secret" not in res.text
    assert "lots" not in res.text


def test_safe_validation_errors_keeps_type_place_and_message() -> None:
    errors = [{"type": "model_attributes_type", "loc": ("body", 0), "msg": "bad", "input": b"\x00", "ctx": {"error": ValueError("x")}}, "junk"]
    assert safe_validation_errors(errors) == [{"type": "model_attributes_type", "loc": ["body", 0], "msg": "bad"}]
    assert safe_validation_errors(None) == []
