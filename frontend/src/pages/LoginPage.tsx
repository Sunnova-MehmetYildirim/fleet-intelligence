import { useState, type FormEvent } from "react";
import sunstrongLogo from "@/assets/sunstrong-logo.png";
import { useAuth } from "@/auth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const REQUIRED = ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_REDIRECT_URI"];

export function LoginPage() {
  const { config } = useAuth();
  const mode = config?.auth_mode === "local" || config?.auth_mode === "invalid" ? config.auth_mode : "entra";

  return (
    <div className="grid min-h-screen place-items-center bg-[var(--bg)] px-4 py-10 text-[var(--text)]">
      <div
        className={cn(
          "w-full rounded-2xl border border-[var(--line)] bg-[var(--card)] p-6 shadow-card",
          mode === "local" ? "max-w-md" : "max-w-lg",
        )}
      >
        <img src={sunstrongLogo} alt="SunStrong" className="mx-auto h-auto w-40 object-contain" />
        <h1 className="mt-4 text-center text-xl font-semibold">Fleet Intelligence</h1>
        {mode === "local" ? <LocalSignIn /> : mode === "invalid" ? <InvalidMode /> : <EntraSignIn />}
      </div>
    </div>
  );
}

function LocalSignIn() {
  const { error, signIn } = useAuth();
  const [email, setEmail] = useState("myildirim@sunstrongmanagement.com");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await signIn({ email, password });
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p className="mt-2 text-center text-sm text-[var(--muted)]">Sign in with a local development account.</p>
      <form className="mt-6 space-y-4" onSubmit={(event) => void onSubmit(event)}>
        <div>
          <label htmlFor="email" className="text-sm font-medium">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            <button
              type="button"
              aria-pressed={visible}
              aria-controls="password"
              onClick={() => setVisible((current) => !current)}
              className="text-xs font-medium text-[var(--green)]"
            >
              {visible ? "Hide password" : "Show password"}
            </button>
          </div>
          <input
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          />
        </div>
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
        {error ? (
          <p className="text-sm text-rose-700" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </>
  );
}

function InvalidMode() {
  return (
    <div className="mt-6 space-y-3 text-sm">
      <p className="font-medium">Sign-in mode is not recognized.</p>
      <p className="text-[var(--muted)]">
        Set <code>FLEET_AUTH_MODE</code> to <code>local</code> or <code>entra</code> on the API process and restart it.
        Sign-in stays required.
      </p>
    </div>
  );
}

function EntraSignIn() {
  const { config, error, signIn } = useAuth();
  const configured = config?.configured === true;
  const missing = config?.missing?.length ? config.missing : REQUIRED;
  const redirectOrigin = originOf(config?.redirect_uri);
  const originMatches = Boolean(redirectOrigin && redirectOrigin === window.location.origin);
  const configUnavailable = config !== null && !config.configured && config.missing?.length === 0;

  return (
    <>
      <p className="mt-2 text-center text-sm text-[var(--muted)]">Sign in with your SunStrong work account.</p>
      {configured && originMatches ? (
        <div className="mt-6">
          <Button className="w-full" onClick={() => void signIn()}>
            Sign in with Microsoft
          </Button>
          <p className="mt-3 text-center text-xs text-[var(--muted)]">
            This uses Microsoft Entra ID. Snowflake sign-in is separate and is not granted here.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-3 text-sm">
          <p className="font-medium">Corporate sign-in is not configured.</p>
          <p className="text-[var(--muted)]">
            {config === null || configUnavailable
              ? "The API did not return Entra settings. Set the variables below on the API process and restart it."
              : "Set these variables on the API process. No client secret belongs in the browser."}
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {missing.map((name) => (
              <li key={name}>
                <code>{name}</code>
              </li>
            ))}
          </ul>
          <p className="text-[var(--muted)]">
            Register the SPA redirect URI <code>http://127.0.0.1:5173</code> and the origin this app is served from.
            Optional: <code>ENTRA_API_SCOPE</code> (<code>api://&lt;client-id&gt;/access_as_user</code>) and{" "}
            <code>ENTRA_POST_LOGOUT_REDIRECT_URI</code> (defaults to the redirect origin plus <code>/login</code>).
          </p>
          {configured && !originMatches ? (
            <p>
              This page is {window.location.origin}. <code>ENTRA_REDIRECT_URI</code> uses a different origin, so sign-in
              stays unavailable.
            </p>
          ) : null}
        </div>
      )}
      {error ? <p className="mt-4 text-sm text-rose-700">{error}</p> : null}
    </>
  );
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
