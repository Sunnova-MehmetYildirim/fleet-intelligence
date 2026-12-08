import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { useMemo } from "react";
import { RecordIdButton } from "@/components/RecordIdButton";
import { StatusChip } from "@/components/StatusChip";
import { NOT_AVAILABLE, formatDay } from "@/lib/format";
import type { SystemRow } from "@/lib/types";

export type GapGrain = "sunnova" | "sunpower" | "goodleap" | "posigen" | "commercial";

function stageLabel(state: string | undefined): string {
  if (state === "PRESENT") return "Present";
  if (state === "ABSENT") return "Absent";
  if (state === "UNKNOWN") return "Unknown";
  if (state === "NOT_APPLICABLE") return "Not applicable";
  return NOT_AVAILABLE;
}

function textOrUnavailable(value: string | null | undefined): string {
  const text = (value || "").trim();
  return text || NOT_AVAILABLE;
}

export function gapColumns(grain: GapGrain): ColumnDef<SystemRow>[] {
  const site = grain === "sunpower" || grain === "goodleap" || grain === "commercial";
  const pid = grain === "posigen";
  const sunnova = grain === "sunnova";
  const cols: ColumnDef<SystemRow>[] = [];
  if (sunnova) {
    cols.push({
      accessorKey: "system_id",
      header: "System ID",
      cell: ({ getValue }) => <RecordIdButton id={getValue() as string} />,
    });
    cols.push({
      accessorKey: "meter_serial",
      header: "Datalogger Serial",
      cell: ({ getValue }) => <RecordIdButton id={getValue() as string | null} />,
    });
  }
  if (site) {
    cols.push({
      id: "site_id",
      header: "Site ID",
      cell: ({ row }) => <RecordIdButton id={row.original.site_id || row.original.site_key} />,
    });
  }
  if (pid) {
    cols.push({
      accessorKey: "pid",
      header: "PID",
      cell: ({ getValue }) => <RecordIdButton id={getValue() as string | null} />,
    });
    cols.push({
      accessorKey: "meter_serial",
      header: "Datalogger Serial",
      cell: ({ getValue }) => <RecordIdButton id={getValue() as string | null} />,
    });
  }
  if (grain !== "commercial") {
    cols.push({ accessorKey: "originator", header: "Portfolio", cell: ({ getValue }) => textOrUnavailable(getValue() as string | null) });
  }
  if (sunnova || grain === "goodleap" || pid) {
    cols.push({ accessorKey: "oem_display", header: "OEM", cell: ({ getValue }) => textOrUnavailable(getValue() as string | null) });
  }
  if (sunnova || pid || grain === "goodleap") {
    cols.push({
      accessorKey: "financial_account_id",
      header: "Financial Account",
      cell: ({ getValue }) => textOrUnavailable(getValue() as string | null),
    });
  }
  if (grain !== "commercial") {
    cols.push({
      accessorKey: "finance_type",
      header: "Finance Type",
      cell: ({ getValue }) => textOrUnavailable(getValue() as string | null),
    });
  }
  cols.push(
    {
      id: "upstream_status",
      header: "Upstream Status",
      cell: ({ row }) => stageLabel(row.original.source_reported?.state),
    },
    {
      id: "downstream_status",
      header: "Downstream Status",
      cell: ({ row }) => stageLabel(row.original.in_snowflake_fact?.state),
    },
    {
      accessorKey: "last_measurement_on",
      header: "Last Measurement",
      cell: ({ getValue }) => {
        const value = getValue() as string | null;
        return value ? formatDay(value) : NOT_AVAILABLE;
      },
    },
    {
      accessorKey: "last_ingested_on",
      header: "Last Ingestion",
      cell: ({ getValue }) => {
        const value = getValue() as string | null;
        return value ? formatDay(value) : NOT_AVAILABLE;
      },
    },
    {
      id: "gap_duration",
      header: "Gap Duration",
      cell: () => NOT_AVAILABLE,
    },
    {
      id: "suspected_cause",
      header: "Suspected Cause",
      cell: ({ row }) => textOrUnavailable(row.original.pipeline_gap_detail),
    },
    {
      id: "recovery_category",
      header: "Recovery Category",
      cell: () => NOT_AVAILABLE,
    },
  );
  return cols;
}

export function systemColumns(mode: "residential" | "commercial" | "explorer" | "gaps", grain: GapGrain = "sunnova"): ColumnDef<SystemRow>[] {
  if (mode === "gaps") return gapColumns(grain);
  const cols: ColumnDef<SystemRow>[] = [];
  if (mode === "explorer") {
    cols.push({ accessorKey: "population_label", header: "Population" });
  }
  cols.push({
    accessorKey: "system_id",
    header: mode === "commercial" ? "Site ID" : "System ID",
    cell: ({ getValue }) => <RecordIdButton id={getValue() as string} />,
  });
  cols.push({
    accessorKey: "meter_serial",
    header: "Datalogger Serial Number",
    cell: ({ getValue }) => <RecordIdButton id={getValue() as string | null} />,
  });
  if (mode !== "commercial") cols.push({ accessorKey: "originator", header: "Originator", cell: ({ getValue }) => (getValue() as string) || "—" });
  cols.push({ accessorKey: "oem_display", header: mode === "commercial" ? "Datasource" : "OEM" });
  if (mode !== "commercial") cols.push({ accessorKey: "financial_account_id", header: "Financial Account", cell: ({ getValue }) => (getValue() as string) || "—" });
  if (mode !== "commercial") {
    cols.push({
      accessorKey: "site_id",
      header: "Site ID",
      cell: ({ row }) => <RecordIdButton id={row.original.site_id || row.original.site_key} />,
    });
    cols.push({
      accessorKey: "pid",
      header: "PID",
      cell: ({ getValue }) => <RecordIdButton id={getValue() as string | null} />,
    });
  }
  if (mode !== "commercial") cols.push({ accessorKey: "finance_type", header: "Finance Type", cell: ({ row }) => row.original.finance_type ? <span>{row.original.finance_type}{row.original.finance_type_verified ? "" : " *"}</span> : "—" });
  cols.push({ accessorKey: "fund", header: "Fund", cell: ({ row }) => row.original.fund ? <span>{row.original.fund}{row.original.fund_verified ? "" : " *"}</span> : "—" });
  cols.push({
    accessorKey: "reporting_status",
    header: "Status",
    cell: ({ row }) => (
      <span className="inline-flex flex-wrap gap-1">
        <StatusChip status={row.original.reporting_status} />
        {row.original.pipeline_gap ? <StatusChip status="PIPELINE_GAP" /> : null}
      </span>
    ),
  });
  cols.push({
    accessorKey: "last_measurement_on",
    header: "Last Measurement",
    cell: ({ getValue }) => formatDay(getValue() as string | null),
  });
  cols.push({
    accessorKey: "last_ingested_on",
    header: "Last Ingestion",
    cell: ({ getValue }) => formatDay(getValue() as string | null),
  });
  return cols;
}

export function DataTable({
  rows,
  mode,
  grain = "sunnova",
  sort,
  sortDir,
  onSort,
  onOpen,
  emptyMessage,
  sortable,
  columnVisibility,
  loading,
}: {
  rows: SystemRow[];
  mode: "residential" | "commercial" | "explorer" | "gaps";
  grain?: GapGrain;
  sort: string;
  sortDir: string;
  onSort: (id: string, dir: "asc" | "desc") => void;
  onOpen: (row: SystemRow) => void;
  emptyMessage?: string;
  sortable?: string[];
  columnVisibility?: VisibilityState;
  loading?: boolean;
}) {
  const columns = useMemo(() => systemColumns(mode, grain), [mode, grain]);
  const sorting: SortingState = [{ id: sort, desc: sortDir === "desc" }];
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnVisibility },
    manualSorting: true,
    sortDescFirst: false,
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      const first = next[0];
      onSort(first?.id || "system_id", first?.desc ? "desc" : "asc");
    },
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[880px] text-left text-[15px]">
        <thead className="text-[13px] text-[var(--text)]">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} className="border-b border-[var(--line)]">
              {group.headers.map((header) => (
                <th key={header.id} className="px-2 py-1.5 font-bold">
                  {sortable && !sortable.includes(header.column.id) ? (
                    <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                  ) : (
                    <button type="button" className="text-left" onClick={header.column.getToggleSortingHandler()}>
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      {header.column.id === sort ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr
              key={row.id}
              className="cursor-pointer border-b border-[var(--line)] hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("button")) return;
                onOpen(row.original);
              }}
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} className="px-2 py-1.5 align-middle">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td className="px-2 py-8 text-sm text-[var(--muted)]" colSpan={columns.length}>
                {loading ? "Loading…" : emptyMessage || "No rows match these filters."}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
