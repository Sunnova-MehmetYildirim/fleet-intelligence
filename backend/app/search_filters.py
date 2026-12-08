"""Global search and advanced-filter rules.

Values inside one category are OR. Categories are AND. Portfolios are never
added into one reporting rate. Option lists come from records or from an
already validated aggregate. Missing dimensions stay unavailable.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator
from typing import TypeVar

from app.models import FilterQuery

MULTI_SEP = "\x1f"
SEARCH_LIMIT_MAX = 25
RATE_SURFACES = {"overview", "kpi", "recovery", "pipeline"}
USER_FILTERS = (
    "originator",
    "oem",
    "fleet_type",
    "finance_type",
    "reporting_status",
    "mapping_status",
    "recovery_type",
    "financial_account",
    "fund",
    "state",
    "postal_code",
    "data_availability",
    "last_reported",
    "q",
)

T = TypeVar("T")


def unpack_terms(value: str | None) -> list[str]:
    if value is None:
        return []
    text = str(value).strip()
    if not text:
        return []
    if MULTI_SEP not in text:
        return [text]
    return [part.strip() for part in text.split(MULTI_SEP) if part.strip()]


def quote_sql(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def equality_clause(column: str, value: str | None, blank_sql: str | None = None) -> str | None:
    """One stored term keeps `column = 'value'`. Several terms become IN or OR."""
    terms = unpack_terms(value)
    if not terms:
        return None
    blanks = [term for term in terms if term == "(blank)"]
    named = [term for term in terms if term != "(blank)"]
    parts: list[str] = []
    if blanks:
        if not blank_sql:
            return "1 = 0"
        parts.append(f"({blank_sql})")
    if len(named) == 1:
        parts.append(f"{column} = {quote_sql(named[0])}")
    elif len(named) > 1:
        listed = ", ".join(quote_sql(term) for term in named)
        parts.append(f"{column} IN ({listed})")
    if not parts:
        return "1 = 0"
    if len(parts) == 1:
        return parts[0]
    return "(" + " OR ".join(parts) + ")"


def _any(value: str | None, *candidates: str | None) -> bool:
    terms = unpack_terms(value)
    if not terms:
        return True
    hay = {candidate for candidate in candidates if candidate}
    return any(term in hay for term in terms)


def request_conflict(filters: FilterQuery, *, live: bool, surface: str) -> str | None:
    """Return a user-facing message when the combination would lie or mix grains."""
    origins = unpack_terms(filters.originator)
    fleet = unpack_terms(filters.fleet_type)
    if filters.state or filters.postal_code:
        return (
            "Geography is Not Available. No validated state or ZIP list is returned by the current sources."
        )
    if filters.data_availability:
        return "Data availability is Not Available. No validated availability list is returned by the current sources."
    if filters.last_reported:
        return "Last reported is Not Available. There is no validated bucket list that avoids a full-fleet scan."
    if live and unpack_terms(filters.fund):
        return "Fund is Not Available. No validated fund list is returned by the current sources."
    if live and unpack_terms(filters.recovery_type):
        return "Recovery type is Not Available. Recovery classes were not read from Snowflake."
    if len(origins) > 1 and (surface in RATE_SURFACES or live):
        if surface in RATE_SURFACES:
            return "Select one portfolio. Reporting rates are not combined across portfolios."
        return "Live detail runs one portfolio at a time. Select a single portfolio."
    if filters.population == "commercial" and origins:
        return "Commercial sites have no residential originator. Clear the portfolio filter."
    if fleet == ["commercial"] and origins:
        return (
            "Commercial fleet type cannot be combined with a residential portfolio. "
            "Clear the portfolio or switch the fleet type."
        )
    if fleet == ["commercial"] and filters.population == "residential":
        return "Commercial fleet type is a separate segment. Open Commercial, or clear the fleet type filter."
    if fleet == ["residential"] and filters.population == "commercial":
        return "Residential fleet type does not apply on the commercial segment. Clear the fleet type filter."
    book = origins[0].casefold() if len(origins) == 1 else ("sunnova" if live and not origins else "")
    if live and surface in {"overview", "kpi"} and book == "sunnova" and unpack_terms(filters.finance_type):
        return (
            "Finance type does not change the Sunnova portfolio rate. "
            "Clear finance type so the rate is not shown for a narrower book than the query."
        )
    if live and surface in {"overview", "kpi"} and book == "sunnova" and unpack_terms(filters.financial_account):
        return (
            "Financial account does not change the Sunnova portfolio rate. "
            "Search by account ID. Clear the account filter so the rate is not shown unfiltered."
        )
    if live and surface in {"overview", "kpi"} and book == "sunpower" and unpack_terms(filters.oem):
        return "OEM is Not Available for SunPower sites. FACTPRODMETRICS_DAILY has no OEM column."
    if live and surface in RATE_SURFACES and surface != "pipeline" and unpack_terms(filters.reporting_status):
        return "Reporting status is not a portfolio-rate filter. Rates are not split by status. Clear reporting status."
    if live and surface in RATE_SURFACES and unpack_terms(filters.mapping_status):
        return "Mapping status is not a portfolio-rate filter. Rates are not split by mapping. Clear mapping status."
    return None


def collect_matches(source: Iterable[T], predicate: Callable[[T], bool], limit: int) -> tuple[list[T], bool]:
    """Keep at most `limit` matches and stop once one extra match proves the page is short."""
    found: list[T] = []
    capped = max(1, int(limit))
    for item in source:
        if not predicate(item):
            continue
        if len(found) >= capped:
            return found, True
        found.append(item)
    return found, False


def iter_search(source: Iterable[T], predicate: Callable[[T], bool], limit: int) -> Iterator[T]:
    found, _truncated = collect_matches(source, predicate, limit)
    yield from found


def _option(value: str, label: str | None = None) -> dict:
    return {"value": value, "label": label or value}


def _category(category_id: str, label: str, options: list[dict], reason: str | None = None) -> dict:
    return {
        "id": category_id,
        "label": label,
        "available": bool(options),
        "reason": None if options else reason,
        "options": options,
    }


def _unavailable(category_id: str, label: str, reason: str) -> dict:
    return _category(category_id, label, [], reason)


def _distinct(rows: list, read: Callable) -> list[str]:
    values: list[str] = []
    seen: set[str] = set()
    for row in rows:
        value = read(row)
        if value and value not in seen:
            seen.add(value)
            values.append(str(value))
    return sorted(values)


def _unsupported() -> list[dict]:
    return [
        _unavailable(
            "geography",
            "Geography",
            "Not Available. No validated state or ZIP list is returned by the current sources.",
        ),
        _unavailable(
            "data_availability",
            "Data Availability",
            "Not Available. No validated availability list is returned by the current sources.",
        ),
        _unavailable(
            "last_reported",
            "Last Reported",
            "Not Available. There is no validated bucket list that avoids a full-fleet scan.",
        ),
    ]


def mock_categories(rows: list, originator: str | None, population: str) -> list[dict]:
    from app.recovery import CATEGORIES, category_for

    expected = [row for row in rows if row.expected]
    fleet_options = []
    if any(row.population == "residential" for row in expected):
        fleet_options.append(_option("residential", "Residential"))
    if any(row.population == "commercial" for row in expected):
        fleet_options.append(_option("commercial", "Commercial"))
    books = [row for row in expected if row.population == "residential" and row.originator]
    origin_options = [_option(value) for value in _distinct(books, lambda row: row.originator)]
    origins = unpack_terms(originator)
    if len(origins) == 1:
        scoped = [row for row in expected if row.population == "residential" and row.originator == origins[0]]
        ready = True
        wait = None
    elif population == "commercial":
        scoped = [row for row in expected if row.population == "commercial"]
        ready = True
        wait = None
    else:
        scoped = []
        ready = False
        wait = "Select one portfolio. Values are not combined across books."

    def dimension(category_id: str, label: str, values: list[str], empty: str) -> dict:
        if not ready:
            return _unavailable(category_id, label, wait or empty)
        if not values:
            return _unavailable(category_id, label, empty)
        return _category(category_id, label, [_option(value) for value in values])

    recovery_values: list[str] = []
    seen: set[str] = set()
    for row in scoped:
        kind = category_for(row)
        if kind and kind not in seen:
            seen.add(kind)
            recovery_values.append(kind)
    labels = {item["key"]: item["label"] for item in CATEGORIES}
    recovery_options = [_option(value, labels.get(value, value)) for value in recovery_values]
    return [
        _category("originator", "Portfolio", origin_options, "Not Available. No portfolio list was returned."),
        dimension("oem", "OEM", _distinct(scoped, lambda row: row.oem_display), "Not Available. This portfolio has no OEM values."),
        _category("fleet_type", "Fleet Type", fleet_options, "Not Available. Fleet type was not returned."),
        dimension(
            "finance_type",
            "Finance Type",
            _distinct(scoped, lambda row: row.finance_type),
            "Not Available. This portfolio has no finance type values.",
        ),
        dimension(
            "reporting_status",
            "Reporting Status",
            _distinct(scoped, lambda row: row.reporting_status.value),
            "Not Available. This portfolio has no reporting status values.",
        ),
        _category(
            "recovery_type",
            "Recovery Type",
            recovery_options,
            "Not Available. No recovery class was returned for this portfolio.",
        ) if ready else _unavailable("recovery_type", "Recovery Type", wait or "Not Available."),
        dimension(
            "financial_account",
            "Financial Account",
            _distinct(scoped, lambda row: row.financial_account_id),
            "Not Available. This portfolio has no financial account values.",
        ),
        dimension("fund", "Fund", _distinct(scoped, lambda row: row.fund), "Not Available. This portfolio has no fund values."),
        *_unsupported(),
    ]


def live_categories(originator: str | None, population: str, facts: dict | None) -> list[dict]:
    from app.live_book import COMMERCIAL_BLOCKER, ORIGINATORS

    origins = unpack_terms(originator)
    book = origins[0] if len(origins) == 1 else ""
    portfolio = [_option(name) for name in ORIGINATORS]
    fleet = [_option("residential", "Residential"), _option("commercial", "Commercial")]
    wait = "Select one portfolio. Values are not combined across books."
    if population == "commercial" or book.casefold() == "commercial":
        commercial_reason = COMMERCIAL_BLOCKER
        return [
            _category("originator", "Portfolio", portfolio),
            _unavailable("oem", "OEM", commercial_reason),
            _category("fleet_type", "Fleet Type", fleet),
            _unavailable("finance_type", "Finance Type", commercial_reason),
            _unavailable("reporting_status", "Reporting Status", "Reporting status is not split for commercial sites."),
            _unavailable("recovery_type", "Recovery Type", "Recovery classes were not read from Snowflake."),
            _unavailable("financial_account", "Financial Account", commercial_reason),
            _unavailable("fund", "Fund", "Not Available. No validated fund list is returned by the current sources."),
            *_unsupported(),
        ]
    if not book:
        return [
            _category("originator", "Portfolio", portfolio),
            _unavailable("oem", "OEM", wait),
            _category("fleet_type", "Fleet Type", fleet),
            _unavailable("finance_type", "Finance Type", wait),
            _unavailable("reporting_status", "Reporting Status", wait),
            _unavailable("recovery_type", "Recovery Type", "Recovery classes were not read from Snowflake."),
            _unavailable(
                "financial_account",
                "Financial Account",
                "Not Available. No validated account list is returned without a full-fleet scan. Search by account ID.",
            ),
            _unavailable("fund", "Fund", "Not Available. No validated fund list is returned by the current sources."),
            *_unsupported(),
        ]
    oem_names = [str(row[0]) for row in (facts or {}).get("oems") or [] if row and row[0]]
    finance_names = [str(row[0]) for row in (facts or {}).get("finance") or [] if row and row[0]]
    if book.casefold() == "sunpower":
        oem = _unavailable("oem", "OEM", "Not Available. FACTPRODMETRICS_DAILY has no OEM column.")
    elif not facts:
        oem = _unavailable("oem", "OEM", "Not Available. This portfolio aggregate was not read, so no OEM list is shown.")
    elif not oem_names:
        oem = _unavailable("oem", "OEM", "Not Available. This portfolio aggregate returned no OEM values.")
    else:
        oem = _category("oem", "OEM", [_option(name) for name in oem_names])
    if book.casefold() == "sunnova":
        finance = _unavailable(
            "finance_type",
            "Finance Type",
            "Not Available for the Sunnova portfolio rate. The rate is not filtered by finance type.",
        )
    elif not facts:
        finance = _unavailable("finance_type", "Finance Type", "Not Available. This portfolio aggregate was not read, so no finance type list is shown.")
    elif not finance_names:
        finance = _unavailable("finance_type", "Finance Type", "Not Available. This portfolio aggregate returned no finance type values.")
    else:
        finance = _category("finance_type", "Finance Type", [_option(name) for name in finance_names])
    return [
        _category("originator", "Portfolio", portfolio),
        oem,
        _category("fleet_type", "Fleet Type", fleet),
        finance,
        _unavailable(
            "reporting_status",
            "Reporting Status",
            "Not Available for portfolio rates. Rates are not split by reporting status.",
        ),
        _unavailable("recovery_type", "Recovery Type", "Not Available. Recovery classes were not read from Snowflake."),
        _unavailable(
            "financial_account",
            "Financial Account",
            "Not Available. No validated account list is returned without a full-fleet scan. Search by account ID.",
        ),
        _unavailable("fund", "Fund", "Not Available. No validated fund list is returned by the current sources."),
        *_unsupported(),
    ]


def public_hit(row: dict) -> dict:
    """Copy only fields the row actually has. Missing fields are omitted, not filled in."""
    hit: dict = {}
    system_id = row.get("system_id")
    if system_id:
        hit["system_id"] = system_id
    originator = row.get("originator")
    if originator:
        hit["originator"] = originator
    oem = row.get("oem") or row.get("oem_display")
    if oem:
        hit["oem"] = oem
    population = row.get("population")
    if population == "residential":
        hit["fleet_type"] = "Residential"
    elif population == "commercial":
        hit["fleet_type"] = "Commercial"
    status = row.get("reporting_status")
    if hasattr(status, "value"):
        status = status.value
    if status:
        hit["reporting_status"] = status
    for key in ("meter_serial", "site_id", "site_key", "pid"):
        value = row.get(key)
        if value:
            hit[key] = value
    return hit


def record_hit(row) -> dict:
    return public_hit({
        "system_id": row.system_id,
        "originator": row.originator,
        "oem_display": row.oem_display,
        "population": row.population,
        "reporting_status": row.reporting_status,
        "meter_serial": getattr(row, "meter_serial", None),
        "site_id": getattr(row, "site_id", None),
        "site_key": getattr(row, "site_key", None),
        "pid": getattr(row, "pid", None),
    })


def search_grains(q: str, limit: int, books: list[str], fetch: Callable[[str, str, int], dict]) -> dict:
    """Search one limited page per grain. A grain that cannot be searched is named, not filled with rows."""
    capped = max(1, min(int(limit or 8), SEARCH_LIMIT_MAX))
    results: list[dict] = []
    grains: list[dict] = []
    truncated = False
    for book in books:
        if len(results) >= capped:
            truncated = True
            grains.append({"grain": book, "status": "skipped", "reason": "The result page is full."})
            continue
        try:
            page = fetch(book, q, capped - len(results))
        except Exception as exc:
            grains.append({
                "grain": book,
                "status": "unavailable",
                "reason": f"Not Available. {book} search was not run ({type(exc).__name__}).",
            })
            continue
        message = page.get("detail_message")
        raw_rows = page.get("rows") or []
        rows = [annotate_match(row, q) for row in raw_rows if row.get("system_id")]
        if message and not rows:
            grains.append({"grain": book, "status": "unavailable", "reason": message})
            continue
        room = capped - len(results)
        if len(raw_rows) >= room:
            truncated = True
        for hit in rows[:room]:
            hit.pop("match_rank", None)
        results.extend(rows[:room])
        grains.append({"grain": book, "status": "ok", "reason": None})
    grains.append({
        "grain": "Commercial",
        "status": "unavailable",
        "reason": (
            "Not Available. Commercial sites were not queried. "
            "Database FLEET is not authorized for SUNPOWER_ANALYST."
        ),
    })
    return {
        "q": q,
        "results": results,
        "returned": len(results),
        "limit": capped,
        "truncated": truncated,
        "loaded_fleet": False,
        "grains": grains,
    }


# Columns already selected by each portfolio's detail read. A named field is
# searchable only when that read already projects the column. Shared columns
# are listed once in the SQL predicate. Attributes (OEM name, finance type,
# originator) are matched but do not outrank an exact identifier.
_GRAIN_FIELDS: dict[str, dict[str, tuple[str, ...]]] = {
    "sunnova": {
        "system_id": ("system_id",),
        "asset_id": ("system_asset_id",),
        "datalogger_serial": ("serial_number",),
        "meter_serial": ("serial_number",),
        "monitor_id": ("monitor_asset_id",),
        "monitor_serial": ("serial_number",),
        "financial_account_id": ("financial_account_id",),
        "oem_name": ("oem_name",),
        "finance_type": ("finance_type",),
        "portfolio": ("originator",),
    },
    "sunpower": {
        "system_id": ("site_key",),
        "site_id": ("site_key",),
        "financial_account_id": ("energy_contract_id",),
        "contract_id": ("contract_number",),
        "finance_type": ("finance_type",),
    },
    "goodleap": {
        "system_id": ("site_id",),
        "site_id": ("site_id",),
        "financial_account_id": ("finance_account_id",),
        "oem_name": ("manufacturer",),
        "finance_type": ("contract_type",),
    },
    "posigen": {
        "system_id": ("pid",),
        "pid": ("pid",),
        "oem_id": ("oem_id",),
        "oem_name": ("manufacturer",),
        "meter_serial": ("meter_serial_number",),
        "financial_account_id": ("account_opp_id",),
        "contract_id": ("contract_number",),
        "finance_type": ("contract_type",),
    },
}
_IDENTIFIER_FIELDS = {
    "system_id",
    "asset_id",
    "datalogger_serial",
    "meter_serial",
    "monitor_id",
    "monitor_serial",
    "site_id",
    "pid",
    "oem_id",
    "financial_account_id",
    "contract_id",
}
_NAMED_FIELDS = (
    ("system_id", "System ID"),
    ("system_name", "System Name"),
    ("datalogger_id", "Datalogger ID"),
    ("datalogger_serial", "Datalogger Serial Number"),
    ("site_id", "Site ID"),
    ("site_name", "Site Name"),
    ("asset_id", "Asset ID"),
    ("asset_serial", "Asset Serial Number"),
    ("pid", "PID"),
    ("oem_id", "OEM ID"),
    ("oem_name", "OEM Name"),
    ("meter_id", "Meter ID"),
    ("meter_serial", "Meter Serial Number"),
    ("inverter_serial", "Inverter Serial Number"),
    ("monitor_id", "Monitor ID"),
    ("monitor_serial", "Monitor Serial Number"),
    ("financial_account_id", "Financial Account ID"),
    ("financial_account_name", "Financial Account Name"),
    ("contract_id", "Contract ID"),
    ("finance_type", "Finance Type"),
    ("fund_id", "Fund ID"),
    ("fund_name", "Fund Name"),
    ("portfolio", "Portfolio / Originator"),
    ("state", "State"),
    ("zip", "ZIP Code"),
)
_FIELD_REASON = {
    "system_name": "No system name column is in this portfolio's read.",
    "datalogger_id": "No datalogger id column is in this portfolio's read.",
    "datalogger_serial": "No datalogger serial column is in this portfolio's read.",
    "site_id": "No site id column is in this portfolio's read.",
    "site_name": "No site name column is in this portfolio's read.",
    "asset_id": "No asset id column is in this portfolio's read.",
    "asset_serial": "No asset serial column is in this portfolio's read.",
    "pid": "No PID column is in this portfolio's read.",
    "oem_id": "No OEM id column is in this portfolio's read.",
    "oem_name": "No OEM name column is in this portfolio's read.",
    "meter_id": "No meter id column is in this portfolio's read.",
    "meter_serial": "No meter serial column is in this portfolio's read.",
    "inverter_serial": "No inverter serial column is in this portfolio's read.",
    "monitor_id": "No monitor id column is in this portfolio's read.",
    "monitor_serial": "No monitor serial column is in this portfolio's read.",
    "financial_account_id": "No financial account id column is in this portfolio's read.",
    "financial_account_name": "No financial account name column is in this portfolio's read.",
    "contract_id": "No contract id column is in this portfolio's read.",
    "finance_type": "No finance type column is in this portfolio's read.",
    "fund_id": "No fund id is returned by the current sources.",
    "fund_name": "No fund name is returned by the current sources.",
    "portfolio": "Originator is not a column on this portfolio's fact table.",
    "state": "No state column is in this portfolio's read.",
    "zip": "No ZIP code column is in this portfolio's read.",
}
_GRAIN_REASON = {
    ("sunnova", "site_id"): "The Sunnova monitor read does not select a site id.",
    ("sunnova", "pid"): "The Sunnova monitor read does not select a PID.",
    ("sunnova", "oem_id"): "OEM id is not selected. The meter join returns the OEM name only.",
    ("sunnova", "contract_id"): "The Sunnova monitor read does not select a contract id.",
    ("sunpower", "oem_name"): "DIMSITE_ENERGY_CONTRACT_MDS has no OEM column in this read.",
    ("sunpower", "oem_id"): "DIMSITE_ENERGY_CONTRACT_MDS has no OEM id in this read.",
    ("sunpower", "datalogger_serial"): "SunPower grain is SITE_KEY, not a datalogger serial.",
    ("goodleap", "contract_id"): "contract_type is the finance type, not a contract id.",
    ("goodleap", "oem_id"): "GoodLeap reads manufacturer, not an OEM id.",
    ("posigen", "site_id"): "The PosiGen tape read does not select a site id. OEM id is separate.",
    ("posigen", "datalogger_serial"): "PosiGen grain is a PID, not a datalogger serial.",
}
_SUNNOVA_STATUSES = ("REPORTING", "MISSING", "UNKNOWN", "PIPELINE_GAP")
_NO_BUCKET = "Not Available. There is no validated bucket list that avoids a full-fleet scan."
_NO_INGEST = "Not Available. Last ingestion is not read for this grain."
_NO_FUND = "Not Available. No validated fund list is returned by the current sources."
_NO_RECOVERY = "Not Available. Recovery classes were not read from Snowflake."
_NO_ACCOUNT = "Not Available. No validated account list is returned without a full-fleet scan. Search by account ID."
_ONE_PORTFOLIO = "Live detail runs one portfolio at a time. Select a single portfolio. Populations are not added together."


def is_full_token(value: str) -> bool:
    text = value.strip()
    return bool(text) and not any(char in text for char in "*_%")


def like_literal(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return quote_sql(f"%{escaped}%")


def _unique_columns(grain: str, *, identifiers_only: bool = False) -> list[str]:
    fields = _GRAIN_FIELDS.get(grain) or {}
    names: list[str] = []
    for field_id, _label in _NAMED_FIELDS:
        if identifiers_only and field_id not in _IDENTIFIER_FIELDS:
            continue
        for column in fields.get(field_id, ()):
            if column not in names:
                names.append(column)
    return names


def search_columns(grain: str) -> tuple[str, ...]:
    return tuple(_unique_columns(grain))


def search_support(grain: str) -> list[dict]:
    """Every named field, with the column this portfolio already reads or the reason it is omitted."""
    if grain == "commercial":
        reason = (
            "Not Available. Commercial sites were not queried. "
            "Database FLEET is not authorized for SUNPOWER_ANALYST."
        )
        return [
            {"id": field_id, "label": label, "supported": False, "columns": [], "reason": reason}
            for field_id, label in _NAMED_FIELDS
        ]
    fields = _GRAIN_FIELDS.get(grain) or {}
    rows = []
    for field_id, label in _NAMED_FIELDS:
        columns = list(fields.get(field_id, ()))
        if columns:
            rows.append({"id": field_id, "label": label, "supported": True, "columns": columns, "reason": None})
        else:
            rows.append({
                "id": field_id,
                "label": label,
                "supported": False,
                "columns": [],
                "reason": _GRAIN_REASON.get((grain, field_id)) or _FIELD_REASON.get(field_id) or "This column is not in the current read.",
            })
    return rows


def search_clause(grain: str, q: str | None, qualifier: str = "") -> tuple[str | None, str | None]:
    """Match predicate and exact-identifier rank.

    A full token matches equality or contains, and exact identifier equality
    sorts first. `*` is contains only. `%` and `_` stay escaped literals.
    The value is bound as a string so leading zeros are preserved.
    """
    text = (q or "").strip()
    columns = [f"{qualifier}{name}" for name in _unique_columns(grain)]
    if not text:
        return None, None
    if not columns:
        return "1 = 0", None
    if is_full_token(text):
        ident = quote_sql(text)
        pattern = like_literal(text)
        exact_columns = [f"{qualifier}{name}" for name in _unique_columns(grain, identifiers_only=True)]
        exact = " OR ".join(f"{name} = {ident}" for name in exact_columns) if exact_columns else "1 = 0"
        partial = " OR ".join(f"{name} ILIKE {pattern} ESCAPE '\\'" for name in columns)
        rank = f"CASE WHEN {exact} THEN 0 ELSE 1 END" if exact_columns else None
        return f"(({exact}) OR ({partial}))", rank
    literal = text.replace("*", "")
    if not literal:
        return "1 = 0", None
    pattern = like_literal(literal)
    partial = " OR ".join(f"{name} ILIKE {pattern} ESCAPE '\\'" for name in columns)
    return f"({partial})", None


def search_rank_sql(grain: str, q: str | None, qualifier: str = "") -> str | None:
    _predicate, rank = search_clause(grain, q, qualifier)
    return rank


def order_with_exact_rank(base_order: str, rank: str | None) -> str:
    if not rank:
        return base_order
    return f"{rank}, {base_order}"


def prefixed_order(order: str, qualifier: str) -> str:
    column, _, direction = order.partition(" ")
    return f"{qualifier}{column} {direction or 'ASC'}"


def table_search_predicate(grain: str, q: str | None, field: str | None = None) -> str | None:
    """Search every supported column. The field argument is ignored."""
    del field
    predicate, _rank = search_clause(grain, q)
    return predicate


def all_fields_predicate(grain: str, q: str | None) -> str | None:
    return table_search_predicate(grain, q)


def detail_grain(originator: str | None, population: str, live: bool) -> str:
    if (population or "").casefold() == "commercial" or (originator or "").strip().casefold() == "commercial":
        return "commercial"
    if not live:
        return "mock"
    book = (originator or "Sunnova").strip().casefold()
    if book in {"sunnova", "sunpower", "goodleap", "posigen"}:
        return book
    return "sunnova"


def search_field_options(grain: str) -> list[dict]:
    """Supported columns for this grain. Search does not require picking one."""
    catalog_grain = "sunnova" if grain == "mock" else grain
    options = [{"id": "all", "label": "All supported fields", "available": True, "reason": None}]
    for item in search_support(catalog_grain):
        options.append({
            "id": item["id"],
            "label": item["label"] if item["supported"] else f"{item['label']} (unavailable)",
            "available": item["supported"],
            "reason": item["reason"],
        })
    return options


def sortable_columns(grain: str) -> list[str]:
    if grain == "mock":
        return [
            "system_id",
            "originator",
            "oem_display",
            "reporting_status",
            "last_measurement_on",
            "last_ingested_on",
            "financial_account_id",
            "fund",
            "finance_type",
            "population_label",
            "site_id",
            "meter_serial",
            "pid",
        ]
    if grain == "sunnova":
        return [
            "system_id",
            "originator",
            "oem_display",
            "financial_account_id",
            "finance_type",
            "meter_serial",
            "reporting_status",
            "last_measurement_on",
            "population_label",
        ]
    if grain in {"sunpower", "goodleap"}:
        return ["system_id", "site_id"]
    if grain == "posigen":
        return ["system_id", "pid"]
    return []


def identity_order(column: str, sort: str | None, sort_dir: str | None, allowed: set[str]) -> str:
    direction = "DESC" if sort in allowed and str(sort_dir or "").lower() == "desc" else "ASC"
    return f"{column} {direction}"


def _names(values: list[str]) -> list[dict]:
    return [_option(value) for value in values if value]


def detail_categories(originator: str | None, population: str, *, live: bool, facts: dict | None = None, rows: list | None = None) -> list[dict]:
    """Filter menu for the telemetry table. Unavailable categories stay visible and disabled."""
    from app.live_book import COMMERCIAL_BLOCKER, ORIGINATORS

    grain = detail_grain(originator, population, live)
    if grain == "commercial":
        return [
            _unavailable("originator", "Portfolio/Originator", COMMERCIAL_BLOCKER),
            _unavailable("oem", "OEM", COMMERCIAL_BLOCKER),
            _unavailable("fleet_type", "Fleet Type", COMMERCIAL_BLOCKER),
            _unavailable("finance_type", "Finance Type", COMMERCIAL_BLOCKER),
            _unavailable("financial_account", "Financial Account", COMMERCIAL_BLOCKER),
            _unavailable("fund", "Fund", _NO_FUND),
            _unavailable("reporting_status", "Reporting Status", COMMERCIAL_BLOCKER),
            _unavailable("recovery_type", "Recovery Type", _NO_RECOVERY),
            _unavailable("last_measurement", "Last Measurement", _NO_BUCKET),
            _unavailable("last_ingestion", "Last Ingestion", _NO_INGEST),
        ]
    if not live:
        return _mock_detail_categories(originator, population, rows or [])
    portfolio = [_option(name) for name in ORIGINATORS]
    oem_names = [str(row[0]) for row in (facts or {}).get("oems") or [] if row and row[0]]
    finance_names = [str(row[0]) for row in (facts or {}).get("finance") or [] if row and row[0]]
    if grain == "sunpower":
        oem = _unavailable("oem", "OEM", "Not Available. FACTPRODMETRICS_DAILY has no OEM column.")
    elif not facts:
        oem = _unavailable("oem", "OEM", "Not Available. This portfolio aggregate was not read, so no OEM list is shown.")
    elif not oem_names:
        oem = _unavailable("oem", "OEM", "Not Available. This portfolio aggregate returned no OEM values.")
    else:
        oem = _category("oem", "OEM", _names(oem_names))
    if not facts:
        finance = _unavailable("finance_type", "Finance Type", "Not Available. This portfolio aggregate was not read, so no finance type list is shown.")
    elif not finance_names:
        finance = _unavailable("finance_type", "Finance Type", "Not Available. This portfolio aggregate returned no finance type values.")
    else:
        finance = _category("finance_type", "Finance Type", _names(finance_names))
    status = (
        _category("reporting_status", "Reporting Status", [_option(value, value.replace("_", " ").title()) for value in _SUNNOVA_STATUSES])
        if grain == "sunnova"
        else _unavailable("reporting_status", "Reporting Status", "Not Available. Reporting status is not filtered before the page for this grain.")
    )
    return [
        _category("originator", "Portfolio/Originator", portfolio),
        oem,
        _category("fleet_type", "Fleet Type", [_option("residential", "Residential")]),
        finance,
        _unavailable("financial_account", "Financial Account", _NO_ACCOUNT),
        _unavailable("fund", "Fund", _NO_FUND),
        status,
        _unavailable("recovery_type", "Recovery Type", _NO_RECOVERY),
        _unavailable("last_measurement", "Last Measurement", _NO_BUCKET),
        _unavailable("last_ingestion", "Last Ingestion", _NO_INGEST),
    ]


def _mock_detail_categories(originator: str | None, population: str, rows: list) -> list[dict]:
    from app.recovery import CATEGORIES, category_for

    expected = [row for row in rows if getattr(row, "expected", True)]
    if population in {"residential", "commercial"}:
        expected = [row for row in expected if row.population == population]
    origins = unpack_terms(originator)
    scoped = expected
    if len(origins) == 1:
        scoped = [row for row in expected if row.population != "residential" or row.originator == origins[0]]
    fleet = []
    if any(row.population == "residential" for row in expected):
        fleet.append(_option("residential", "Residential"))
    if population == "all" and any(row.population == "commercial" for row in expected):
        fleet.append(_option("commercial", "Commercial"))
    recovery_values: list[str] = []
    seen: set[str] = set()
    for row in scoped:
        kind = category_for(row)
        if kind and kind not in seen:
            seen.add(kind)
            recovery_values.append(kind)
    labels = {item["key"]: item["label"] for item in CATEGORIES}

    def dimension(category_id: str, label: str, values: list[str], empty: str) -> dict:
        if not values:
            return _unavailable(category_id, label, empty)
        return _category(category_id, label, _names(values))

    return [
        dimension("originator", "Portfolio/Originator", _distinct(expected, lambda row: row.originator), "Not Available. No portfolio list was returned."),
        dimension("oem", "OEM", _distinct(scoped, lambda row: row.oem_display), "Not Available. This portfolio has no OEM values."),
        _category("fleet_type", "Fleet Type", fleet, "Not Available. Fleet type was not returned.") if fleet else _unavailable("fleet_type", "Fleet Type", "Not Available. Fleet type was not returned."),
        dimension("finance_type", "Finance Type", _distinct(scoped, lambda row: row.finance_type), "Not Available. This portfolio has no finance type values."),
        dimension("financial_account", "Financial Account", _distinct(scoped, lambda row: row.financial_account_id), "Not Available. This portfolio has no financial account values."),
        dimension("fund", "Fund", _distinct(scoped, lambda row: row.fund), "Not Available. This portfolio has no fund values."),
        dimension("reporting_status", "Reporting Status", _distinct(scoped, lambda row: row.reporting_status.value), "Not Available. This portfolio has no reporting status values."),
        _category("recovery_type", "Recovery Type", [_option(value, labels.get(value, value)) for value in recovery_values], "Not Available. No recovery class was returned for this portfolio.")
        if recovery_values
        else _unavailable("recovery_type", "Recovery Type", "Not Available. No recovery class was returned for this portfolio."),
        _unavailable("last_measurement", "Last Measurement", _NO_BUCKET),
        _unavailable("last_ingestion", "Last Ingestion", _NO_INGEST),
    ]


def _local_requested(narrow: dict) -> bool:
    if (narrow.get("q") or "").strip():
        return True
    return any(unpack_terms(value) for key, value in narrow.items() if key != "q_field")


def table_filter_block(narrow: dict, *, live: bool, grain: str, global_originator: str | None) -> str | None:
    """Refuse a table filter that would invent a metric or mix grains."""
    if live and grain == "commercial":
        from app.live_book import COMMERCIAL_BLOCKER
        return COMMERCIAL_BLOCKER if _local_requested(narrow) else None
    if unpack_terms(narrow.get("last_measurement")) or unpack_terms(narrow.get("last_ingestion")):
        return _NO_BUCKET if unpack_terms(narrow.get("last_measurement")) else _NO_INGEST
    if not live:
        return None
    if unpack_terms(narrow.get("fund")):
        return _NO_FUND
    if unpack_terms(narrow.get("recovery_type")):
        return _NO_RECOVERY
    if unpack_terms(narrow.get("financial_account")):
        return _NO_ACCOUNT
    if grain == "sunpower" and unpack_terms(narrow.get("oem")):
        return "OEM is Not Available for SunPower sites. FACTPRODMETRICS_DAILY has no OEM column."
    if grain != "sunnova" and unpack_terms(narrow.get("reporting_status")):
        return "Reporting status is Not Available for this grain. It is not filtered before the page."
    if grain != "sunnova" and unpack_terms(narrow.get("mapping_status")):
        return "Mapping status is Not Available for this grain. It is not filtered before the page."
    origins = unpack_terms(narrow.get("originator"))
    if len(origins) > 1:
        return _ONE_PORTFOLIO
    book = (global_originator or "Sunnova").strip()
    if len(origins) == 1 and origins[0].casefold() != book.casefold():
        return "This table stays on the dashboard portfolio. Those populations are not added together."
    fleet = unpack_terms(narrow.get("fleet_type"))
    if any(term.casefold() == "commercial" for term in fleet):
        return "Commercial sites are a separate population and are not added to this table."
    return None


def _row_text(value) -> str:
    if value is None:
        return ""
    if hasattr(value, "value"):
        return str(value.value)
    return str(value)


def _table_field_values(row, field: str) -> list[str]:
    mapping = {
        "system_id": ("system_id", "asset_id", "ssm_id"),
        "serial": ("meter_serial",),
        "site_id": ("site_id", "site_key"),
        "pid": ("pid",),
        "financial_account": ("financial_account_id", "sfdc_financial_account_id", "contract_number"),
        "oem_id": ("oem_id",),
    }
    return [_row_text(getattr(row, name, None)) for name in mapping.get(field, ()) if _row_text(getattr(row, name, None))]


_ROW_MATCH_KEYS = (
    ("System ID", ("system_id",)),
    ("Asset ID", ("system_asset_id", "asset_id")),
    ("Datalogger Serial Number", ("meter_serial",)),
    ("Monitor ID", ("monitor_asset_id",)),
    ("Site ID", ("site_id", "site_key")),
    ("PID", ("pid",)),
    ("OEM ID", ("oem_id",)),
    ("Meter Serial Number", ("meter_serial",)),
    ("Financial Account ID", ("financial_account_id", "sfdc_financial_account_id")),
    ("Contract ID", ("contract_number",)),
    ("OEM Name", ("oem_name", "oem_display", "oem")),
    ("Finance Type", ("finance_type",)),
    ("Portfolio / Originator", ("originator",)),
)
_IDENTIFIER_LABELS = {
    "System ID",
    "Asset ID",
    "Datalogger Serial Number",
    "Monitor ID",
    "Site ID",
    "PID",
    "OEM ID",
    "Meter Serial Number",
    "Financial Account ID",
    "Contract ID",
}


def _row_mapping(row) -> dict:
    if isinstance(row, dict):
        return row
    names = (
        "system_id",
        "originator",
        "oem_display",
        "oem_name",
        "oem",
        "population",
        "reporting_status",
        "meter_serial",
        "site_id",
        "site_key",
        "pid",
        "oem_id",
        "system_asset_id",
        "monitor_asset_id",
        "financial_account_id",
        "sfdc_financial_account_id",
        "contract_number",
        "finance_type",
        "asset_id",
    )
    return {name: getattr(row, name, None) for name in names}


def annotate_match(row, q: str) -> dict:
    """public hit plus the field that matched, exact identifier first."""
    source = _row_mapping(row)
    hit = public_hit(source)
    text = (q or "").strip()
    needle = text.replace("*", "")
    exact_token = is_full_token(text)
    chosen: tuple[int, str, str] | None = None
    for label, keys in _ROW_MATCH_KEYS:
        for key in keys:
            raw = source.get(key)
            if raw is None or str(raw).strip() == "":
                continue
            value = str(raw)
            if exact_token and value == text and label in _IDENTIFIER_LABELS:
                chosen = (0, label, value)
                break
            if needle and needle.lower() in value.lower() and (chosen is None or chosen[0] > 1):
                chosen = (1, label, value)
        if chosen and chosen[0] == 0:
            break
    if chosen:
        hit["matched_field"] = chosen[1]
        hit["matched_value"] = chosen[2]
        hit["match_rank"] = chosen[0]
    return hit


def table_search_match(row, q: str | None, field: str | None) -> bool:
    """Contains match across the row's real identifiers. A field picker is not required."""
    del field
    text = (q or "").strip()
    if not text:
        return True
    needle = text.replace("*", "").lower()
    if not needle:
        return False
    hay = " ".join(
        _row_text(getattr(row, name, None) if not isinstance(row, dict) else row.get(name))
        for name in (
            "system_id",
            "originator",
            "financial_account_id",
            "sfdc_financial_account_id",
            "contract_number",
            "site_id",
            "site_key",
            "pid",
            "oem_id",
            "oem_name",
            "oem_display",
            "meter_serial",
            "monitor_asset_id",
            "system_asset_id",
            "asset_id",
            "ssm_id",
            "vendor_site_id",
            "finance_type",
            "account_name",
        )
    ).lower()
    return needle in hay


def table_row_match(row, narrow: dict) -> bool:
    """Local table filters only. Several values in one category are OR."""
    origins = unpack_terms(narrow.get("originator"))
    if origins and _row_text(getattr(row, "originator", None)) not in origins:
        return False
    oems = unpack_terms(narrow.get("oem"))
    if oems and _row_text(getattr(row, "oem_display", None)) not in oems and _row_text(getattr(row, "oem_name", None)) not in oems:
        return False
    fleet = {term.casefold() for term in unpack_terms(narrow.get("fleet_type"))}
    if fleet and _row_text(getattr(row, "population", None)).casefold() not in fleet:
        return False
    finance = unpack_terms(narrow.get("finance_type"))
    if finance and _row_text(getattr(row, "finance_type", None)) not in finance:
        return False
    accounts = unpack_terms(narrow.get("financial_account"))
    if accounts and _row_text(getattr(row, "financial_account_id", None)) not in accounts:
        return False
    funds = unpack_terms(narrow.get("fund"))
    if funds and _row_text(getattr(row, "fund", None)) not in funds:
        return False
    statuses = unpack_terms(narrow.get("reporting_status"))
    if statuses:
        status = _row_text(getattr(row, "reporting_status", None))
        gap = bool(getattr(row, "pipeline_gap", False))
        if not any(term == status or (term == "PIPELINE_GAP" and gap) for term in statuses):
            return False
    mapping = {term.casefold() for term in unpack_terms(narrow.get("mapping_status"))}
    if mapping:
        unmapped = _row_text(getattr(row, "reporting_status", None)) == "UNMAPPED"
        if not (("unmapped" in mapping and unmapped) or ("mapped" in mapping and not unmapped)):
            return False
    recovery = unpack_terms(narrow.get("recovery_type"))
    if recovery:
        from app.recovery import category_for

        if category_for(row) not in recovery:
            return False
    if not table_search_match(row, narrow.get("q"), narrow.get("q_field")):
        return False
    return True
