import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/auth";
import { UserMenu } from "@/components/UserMenu";
import { useApp } from "@/context";
import type { AuthUser } from "@/lib/auth";
import { cn } from "@/lib/utils";

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to="/" className="text-sm font-medium text-[var(--green)]">
            Back to overview
          </Link>
          <h1 className="mt-1 text-lg font-semibold text-[var(--text)]">{title}</h1>
        </div>
        <UserMenu />
      </header>
      <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">{children}</section>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-[var(--muted)]">{label}</dt>
      <dd className="text-sm font-medium">{value && value.trim() ? value : "Not available"}</dd>
    </div>
  );
}

function formatWhen(value: string | null | undefined): string {
  if (!value) return "Not available";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not available";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function ProfilePage() {
  const { user } = useAuth();
  return (
    <Frame title="My Profile">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" value={user?.name} />
        <Field label={user?.email?.includes("@") ? "Email" : "User name"} value={user?.email} />
        <Field label="Initials" value={user?.initials} />
        <Field label="Object ID" value={user?.oid} />
        <Field label="Tenant ID" value={user?.tenant_id} />
        <Field label="Session expires" value={formatWhen(user?.expires_at)} />
      </dl>
    </Frame>
  );
}

export function PreferencesPage() {
  const { theme, setTheme } = useApp();
  return (
    <Frame title="Preferences">
      <p className="text-sm text-[var(--muted)]">Appearance uses the same setting as the account menu.</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Appearance">
        {(["light", "dark", "system"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={theme === option}
            onClick={() => setTheme(option)}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-sm",
              theme === option ? "border-[var(--green)] bg-[var(--green)] text-white" : "border-[var(--line)] bg-[var(--card)]",
            )}
          >
            {option === "light" ? "Light" : option === "dark" ? "Dark" : "System"}
          </button>
        ))}
      </div>
      <p className="mt-4 text-sm">
        Provisional population and window settings stay on the <Link className="font-medium text-[var(--green)]" to="/settings">Settings</Link> page.
      </p>
    </Frame>
  );
}

export function AccessPage() {
  const { user } = useAuth();
  return (
    <Frame title="Access & Permissions">
      <p className="text-sm text-[var(--muted)]">
        Only the signed-in account is shown. This page does not grant access.
      </p>
      <ClaimList title="Roles" values={user?.roles} source={rolesSource(user)} />
      <ClaimList title="Scopes" values={user?.scopes} source={user?.scopes?.length ? "From the access token scp claim." : null} />
    </Frame>
  );
}

function rolesSource(user: AuthUser | null): string | null {
  if (!user?.roles?.length) return null;
  if (user.roles_source === "access_token") return "From the access token roles claim.";
  if (user.roles_source === "id_token") return "From the ID token roles claim.";
  return null;
}

function ClaimList({
  title,
  values,
  source,
}: {
  title: string;
  values: string[] | null | undefined;
  source: string | null;
}) {
  return (
    <div className="mt-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      {values?.length ? (
        <>
          {source ? <p className="mt-1 text-xs text-[var(--muted)]">{source}</p> : null}
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {values.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-1 text-sm">Not available</p>
      )}
    </div>
  );
}

export function HelpPage() {
  return (
    <Frame title="Help & Documentation">
      <p className="text-sm text-[var(--muted)]">Documentation shipped with this application:</p>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
        <li>README.md</li>
        <li>docs/architecture.md</li>
        <li>docs/data-dictionary.md</li>
        <li>docs/assumptions-and-limitations.md</li>
      </ul>
    </Frame>
  );
}

export function AboutPage() {
  return (
    <Frame title="About Fleet Intelligence">
      <dl className="grid gap-3">
        <Field label="Application" value="SunStrong Fleet Intelligence" />
        <Field label="Version" value="0.1.0" />
      </dl>
      <p className="mt-4 text-sm text-[var(--muted)]">
        Production telemetry dashboard for residential accounts and commercial sites. Local development can sign in with
        email and password. Microsoft Entra ID is used when that mode is selected. Snowflake authentication is separate
        and is not granted by this sign-in.
      </p>
    </Frame>
  );
}
