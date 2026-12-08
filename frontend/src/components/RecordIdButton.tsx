import type { ReactNode } from "react";
import { useApp } from "@/context";

export function useRecordDrawer() {
  const { openSystem } = useApp();
  return { openRecord: openSystem };
}

export function RecordIdButton({
  id,
  children,
}: {
  id: string | null | undefined;
  children?: ReactNode;
}) {
  const { openRecord } = useRecordDrawer();
  const text = (id || "").trim();
  if (!text) return <>—</>;
  return (
    <button
      type="button"
      className="font-medium text-[var(--green)] underline decoration-[var(--line)] underline-offset-2 hover:decoration-[var(--green)]"
      aria-label={`Open record ${text}`}
      onClick={(event) => {
        event.stopPropagation();
        openRecord(text);
      }}
    >
      {children ?? text}
    </button>
  );
}
