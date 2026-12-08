import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { apiFetch, clearGetCache } from "@/lib/http";

type ThemePreference = "light" | "dark" | "system";

type AppContextValue = {
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  refreshToken: number;
  refresh: () => void;
  openSystemId: string | null;
  openSystem: (systemId: string) => void;
  closeSystem: () => void;
  portfolioNote: string | null;
  setPortfolioNote: (note: string | null) => void;
};

const AppContext = createContext<AppContextValue | null>(null);

function storedTheme(): ThemePreference {
  try {
    const stored = localStorage.getItem("fi-theme");
    if (stored === "dark" || stored === "light" || stored === "system") return stored;
  } catch {
    // The browser blocked storage. Keep the default theme.
  }
  return "light";
}

function prefersDark() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyTheme(theme: ThemePreference) {
  document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && prefersDark()));
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>(storedTheme);
  const [refreshToken, setRefreshToken] = useState(0);
  const [openSystemId, setOpenSystemId] = useState<string | null>(null);
  const [portfolioNote, setPortfolioNote] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem("fi-theme", theme);
    } catch {
      // Ignore storage that the browser blocked.
    }
    if (theme !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, [theme]);

  return (
    <AppContext.Provider
      value={{
        theme,
        setTheme: setThemeState,
        refreshToken,
        refresh: () => {
          clearGetCache();
          void apiFetch("/api/snowflake/refresh", { method: "POST" }).finally(() => {
            clearGetCache();
            setRefreshToken((value) => value + 1);
          });
        },
        openSystemId,
        openSystem: (systemId: string) => {
          const active = document.activeElement;
          returnFocus.current = active instanceof HTMLElement ? active : null;
          setOpenSystemId(systemId);
        },
        closeSystem: () => {
          setOpenSystemId(null);
          const node = returnFocus.current;
          window.setTimeout(() => {
            if (node?.isConnected) node.focus();
          }, 0);
        },
        portfolioNote,
        setPortfolioNote,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider");
  return value;
}
