export type RecordIdSource = {
  originator?: string | null;
  population?: string | null;
  meter_serial?: string | null;
  system_id?: string | null;
  site_id?: string | null;
  site_key?: string | null;
  pid?: string | null;
};

/** Portfolio grain for the identifier that should open the drawer. */
export function primaryRecordId(row: RecordIdSource): string {
  const origin = (row.originator || "").trim().toLowerCase();
  if (origin === "sunnova") return row.meter_serial || row.system_id || "";
  if (origin === "sunpower") return row.site_key || row.site_id || row.system_id || "";
  if (origin === "goodleap") return row.site_id || row.system_id || "";
  if (origin === "posigen") return row.pid || row.system_id || "";
  if ((row.population || "").toLowerCase() === "commercial") return row.site_id || row.system_id || "";
  return row.meter_serial || row.pid || row.site_id || row.site_key || row.system_id || "";
}
