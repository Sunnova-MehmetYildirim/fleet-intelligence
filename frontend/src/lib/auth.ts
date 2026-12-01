import {
  LogLevel,
  PublicClientApplication,
  type AuthenticationResult,
  type Configuration,
} from "@azure/msal-browser";
import { apiFetch } from "@/lib/http";

export type AuthConfig = {
  auth_mode?: "local" | "entra" | "invalid";
  configured: boolean;
  missing: string[];
  provider?: string;
  flow?: string;
  tenant_id?: string;
  client_id?: string;
  redirect_uri?: string;
  post_logout_redirect_uri?: string;
  authority?: string;
  scopes?: string[];
  api_scope?: string | null;
};

export type AuthUser = {
  name: string | null;
  email: string | null;
  initials: string | null;
  oid: string | null;
  tenant_id: string | null;
  roles: string[] | null;
  roles_source: "access_token" | "id_token" | null;
  scopes: string[] | null;
  expires_at: string | null;
};

let clientPromise: Promise<PublicClientApplication> | null = null;
let redirectPromise: Promise<AuthenticationResult | null> | null = null;
let client: PublicClientApplication | null = null;

export function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Sign-in failed.";
  if (!message || message.includes("eyJ") || message.length > 300) return "Sign-in failed.";
  return message;
}

export function msalClient(): PublicClientApplication | null {
  return client;
}

export function bootMsal(config: AuthConfig): Promise<AuthenticationResult | null> {
  if (!config.configured || !config.client_id || !config.authority || !config.redirect_uri) {
    return Promise.resolve(null);
  }
  if (!clientPromise) {
    const configuration: Configuration = {
      auth: {
        clientId: config.client_id,
        authority: config.authority,
        redirectUri: config.redirect_uri,
        postLogoutRedirectUri: config.post_logout_redirect_uri,
      },
      cache: { cacheLocation: "sessionStorage" },
      system: {
        loggerOptions: {
          logLevel: LogLevel.Error,
          piiLoggingEnabled: false,
          loggerCallback: () => undefined,
        },
      },
    };
    const application = new PublicClientApplication(configuration);
    clientPromise = application.initialize().then(() => {
      client = application;
      return application;
    });
  }
  if (!redirectPromise) {
    redirectPromise = clientPromise.then((application) =>
      application.handleRedirectPromise({ navigateToLoginRequestUrl: true }),
    );
  }
  return redirectPromise;
}

export async function postSession(result: AuthenticationResult) {
  const graphToken = await graphTokenForMissingProfile(result.idToken);
  return apiFetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id_token: result.idToken,
      access_token: result.accessToken || null,
      graph_access_token: graphToken,
    }),
  });
}

export async function loginRedirect(config: AuthConfig) {
  await bootMsal(config);
  const application = msalClient();
  if (!application || !config.scopes?.length) {
    throw new Error("Corporate sign-in is not configured.");
  }
  await application.loginRedirect({ scopes: config.scopes });
}

export async function logoutRedirect(config: AuthConfig | null): Promise<boolean> {
  const application = msalClient();
  if (!application) return false;
  const account = application.getAllAccounts()[0];
  try {
    await application.logoutRedirect({
      account,
      postLogoutRedirectUri: config?.post_logout_redirect_uri,
    });
    return true;
  } catch {
    await application.clearCache().catch(() => undefined);
    return false;
  }
}

async function graphTokenForMissingProfile(idToken: string): Promise<string | null> {
  const name = peek(idToken, "name");
  const email = peek(idToken, "email") || peek(idToken, "preferred_username");
  const application = msalClient();
  if ((name && email) || !application) return null;
  const account = application.getAllAccounts()[0];
  if (!account) return null;
  try {
    const graph = await application.acquireTokenSilent({ account, scopes: ["User.Read"] });
    return graph.accessToken || null;
  } catch {
    return null;
  }
}

function peek(token: string, key: string): string | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (part.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>;
    const value = payload[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}
