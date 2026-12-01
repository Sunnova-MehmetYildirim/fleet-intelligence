import { STATUS_CLASS, STATUS_LABEL } from "@/lib/format";

export function StatusChip({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_CLASS[status] || STATUS_CLASS.UNKNOWN}`}>
      {STATUS_LABEL[status] || status}
    </span>
  );
}
