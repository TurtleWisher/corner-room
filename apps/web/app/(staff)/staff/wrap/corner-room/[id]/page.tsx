"use client";

/* One of Corner Room's own Wraps, end to end (owner, 2026-11-29, D-WRAP-02). */

import { useParams } from "next/navigation";

import { CornerRoomWrapEditor } from "@/components/staff/corner-room-wrap-editor";
import { ErrorState, LoadingState, Protected } from "@/components/staff/kit";
import { useAsync } from "@/components/use-async";
import { fetchStaffCrWrap, fetchStaffCrWraps } from "@/features/wraps/api";
import { friendlyError } from "@/lib/error-copy";

function Editor({ id }: { id: string }) {
  const data = useAsync(() => Promise.all([fetchStaffCrWrap(id), fetchStaffCrWraps()]), [id]);
  if (data.status === "loading") return <LoadingState />;
  if (data.status === "error") return <ErrorState message={friendlyError(data.error, "This Wrap couldn't be loaded. It is for platform admins.")} />;
  const [wrap, list] = data.data;
  return <CornerRoomWrapEditor initial={wrap} options={list.options} />;
}

export default function StaffCornerRoomWrapPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <Protected>
      <Editor id={id} />
    </Protected>
  );
}
