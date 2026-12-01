import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/http";
import {
  bootMsal,
  loginRedirect,
  logoutRedirect,
  msalClient,
  postSession,
  safeError,
  type AuthConfig,
  type AuthUser,
} from "@/lib/auth";

type AuthStatus = "loading" | "anonymous" | "authenticated";

type LocalCredentials = { email: string; password: string };

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  config: AuthConfig | null;
  error: string | null;
  signIn: (credentials?: LocalCredentials) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const configResponse = await apiFetch("/api/auth/config");
        const nextConfig = configResponse.ok
          ? ((await configResponse.json()) as AuthConfig)
          : { configured: false, missing: ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_REDIRECT_URI"] };
        if (cancelled) return;
        setConfig(nextConfig);
        if (nextConfig.auth_mode !== "local" && nextConfig.auth_mode !== "invalid" && nextConfig.configured) {
          const result = await bootMsal(nextConfig);
          if (result?.idToken) {
            const posted = await postSession(result);
            if (!posted.ok && !cancelled) {
              const body = await posted.json().catch(() => ({}));
              const detail = typeof body.detail === "string" ? body.detail : "The sign-in token was rejected.";
              setError(detail);
            }
          } else if (msalClient()?.getAllAccounts()[0]) {
            try {
              const account = msalClient()!.getAllAccounts()[0];
              const silent = await msalClient()!.acquireTokenSilent({
                account,
                scopes: nextConfig.scopes || ["openid", "profile", "email"],
              });
              await postSession(silent);
            } catch {
              // A server session may still be valid until the token expiry.
            }
          }
        }
        const me = await apiFetch("/api/auth/me");
        if (cancelled) return;
        if (!me.ok) {
          setUser(null);
          setStatus("anonymous");
          return;
        }
        setUser((await me.json()) as AuthUser);
        setStatus("authenticated");
      } catch (caught) {
        if (!cancelled) {
          setError(safeError(caught));
          setUser(null);
          setStatus("anonymous");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function onUnauthorized() {
      setUser(null);
      setStatus("anonymous");
    }
    window.addEventListener("fi-unauthorized", onUnauthorized);
    return () => window.removeEventListener("fi-unauthorized", onUnauthorized);
  }, []);

  async function signIn(credentials?: LocalCredentials) {
    setError(null);
    if (config?.auth_mode === "local") {
      const email = credentials?.email.trim() ?? "";
      const password = credentials?.password ?? "";
      if (!email || !password) {
        setError("Enter your email and password.");
        return;
      }
      try {
        const response = await apiFetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          const detail = typeof body.detail === "string" ? body.detail : "Email or password is incorrect.";
          setError(detail.length > 300 ? "Email or password is incorrect." : detail);
          return;
        }
        setUser((await response.json()) as AuthUser);
        setStatus("authenticated");
      } catch (caught) {
        setError(safeError(caught));
      }
      return;
    }
    if (!config?.configured) return;
    try {
      await loginRedirect(config);
    } catch (caught) {
      setError(safeError(caught));
    }
  }

  async function signOut() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    if (config?.auth_mode === "local" || config?.auth_mode === "invalid") {
      setUser(null);
      setStatus("anonymous");
      if (window.location.pathname !== "/login") window.location.assign("/login");
      return;
    }
    const leaving = await logoutRedirect(config);
    if (leaving) return;
    setUser(null);
    setStatus("anonymous");
    if (window.location.pathname !== "/login") window.location.assign("/login");
  }

  return (
    <AuthContext.Provider value={{ status, user, config, error, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
