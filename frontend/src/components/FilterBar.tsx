import type { ReactNode } from "react";
import { STATUS_LABEL } from "@/lib/format";
import type { FilterOptions } from "@/lib/types";
import type { FilterState } from "@/lib/filters";

export function FilterBar({
  filters,
  options,
  population,
  onChange,
}: {
  filters: FilterState;
  options: FilterOptions | null;
  population: "residential" | "commercial" | "all";
  onChange: (key: keyof FilterState, value: string) => void;
}) {
  const residentialLocked = population === "commercial";
  return (
    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-7">
      <Field label="Originator" disabled={residentialLocked} hint="Commercial sites have no residential originator.">
        <Select
          value={filters.originator}
          disabled={residentialLocked}
          onChange={(value) => onChange("originator", value)}
          allLabel="All Originators"
          options={(options?.originators || []).map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field label="OEM">
        <Select
          value={filters.oem}
          onChange={(value) => onChange("oem", value)}
          allLabel="All OEMs"
          options={(options?.oems || []).map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field label="Financial Account" disabled={residentialLocked} hint="Commercial sites are not financial accounts.">
        <Select
          value={filters.financial_account}
          disabled={residentialLocked}
          onChange={(value) => onChange("financial_account", value)}
          allLabel="All Accounts"
          options={(options?.financial_accounts || []).map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field label="Finance Type" disabled={residentialLocked} hint="Finance type is a residential account field. Match is case-sensitive.">
        <Select
          value={filters.finance_type}
          disabled={residentialLocked}
          onChange={(value) => onChange("finance_type", value)}
          allLabel="All Types"
          options={(options?.finance_types || []).map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field label="Fund">
        <Select
          value={filters.fund}
          onChange={(value) => onChange("fund", value)}
          allLabel="All Funds"
          options={(options?.funds || []).map((value) => ({ value, label: value }))}
        />
      </Field>
      <Field label="Reporting Window">
        <Select
          value={filters.window}
          onChange={(value) => onChange("window", value)}
          options={(options?.windows || [
            { value: "21", label: "Last 21 days" },
            { value: "book", label: "Book defaults" },
          ]).map((item) => ({ value: item.value, label: item.label }))}
        />
      </Field>
      <Field label="Reporting Status">
        <Select
          value={filters.reporting_status}
          onChange={(value) => onChange("reporting_status", value)}
          allLabel="All Statuses"
          options={(options?.statuses || []).map((value) => ({ value, label: STATUS_LABEL[value] || value }))}
        />
      </Field>
    </div>
  );
}

function Field({
  label,
  children,
  disabled,
  hint,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <label className="block text-xs text-[var(--muted)]" title={disabled ? hint : undefined}>
      <span className="mb-1 block">{label}</span>
      {children}
    </label>
  );
}

function Select({
  value,
  onChange,
  options,
  allLabel,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  allLabel?: string;
  disabled?: boolean;
}) {
  return (
    <select
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--card)] px-2 text-sm text-[var(--text)] disabled:opacity-50"
    >
      {allLabel ? <option value="">{allLabel}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
