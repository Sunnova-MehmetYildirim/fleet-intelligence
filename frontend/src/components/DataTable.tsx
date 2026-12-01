import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useMemo } from "react";
import { StatusChip } from "@/components/StatusChip";
import { formatDay } from "@/lib/format";
import type { SystemRow } from "@/lib/types";

export function systemColumns(mode: "residential" | "commercial" | "explorer" | "gaps"): ColumnDef<SystemRow>[] {
  const cols: ColumnDef<SystemRow>[] = [];
  if (mode === "explorer" || mode === "gaps") {
    cols.push({ accessorKey: "population_label", header: "Population" });
  }
  cols.push({ accessorKey: "system_id", header: mode === "commercial" ? "Site ID" : "System ID" });
  if (mode !== "gaps") {
    cols.push({
      accessorKey: "meter_serial",
      header: "Datalogger Serial Number",
      cell: ({ getValue }) => (getValue() as string) || "—",
    });
  }
  if (mode !== "commercial") cols.push({ accessorKey: "originator", header: "Originator", cell: ({ getValue }) => (getValue() as string) || "—" });
  cols.push({ accessorKey: "oem_display", header: mode === "commercial" ? "Datasource" : "OEM" });
  if (mode !== "commercial") cols.push({ accessorKey: "financial_account_id", header: "Financial Account", cell: ({ getValue }) => (getValue() as string) || "—" });
  if (mode === "explorer" || mode === "gaps") {
    cols.push({ accessorKey: "site_id", header: "Site ID", cell: ({ getValue }) => (getValue() as string) || "—" });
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
  sort,
  sortDir,
  onSort,
  onOpen,
  emptyMessage,
}: {
  rows: SystemRow[];
  mode: "residential" | "commercial" | "explorer" | "gaps";
  sort: string;
  sortDir: string;
  onSort: (id: string, dir: "asc" | "desc") => void;
  onOpen: (row: SystemRow) => void;
  emptyMessage?: string;
}) {
  const columns = useMemo(() => systemColumns(mode), [mode]);
  const sorting: SortingState = [{ id: sort, desc: sortDir === "desc" }];
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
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
                  <button type="button" className="text-left" onClick={header.column.getToggleSortingHandler()}>
                    {flexRender(header.column.columnDef.header, header.getContext())}
                    {header.column.id === sort ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                  </button>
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
              onClick={() => onOpen(row.original)}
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
                {emptyMessage || "No rows match these filters."}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
