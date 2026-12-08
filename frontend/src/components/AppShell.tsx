import { NavLink, useLocation } from "react-router-dom";
import { navSearch } from "@/lib/segments";
import {
  Building2,
  Database,
  GitBranch,
  Home,
  LayoutDashboard,
  LifeBuoy,
  LineChart,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import sunstrongLogo from "@/assets/sunstrong-logo.png";
import { SystemDetailsModal } from "@/components/SystemDetailsModal";
import { useApp } from "@/context";
import { apiFetch } from "@/lib/http";
import { layoutForWidth } from "@/lib/layout";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/residential", label: "Residential", icon: Home, end: false },
  { to: "/commercial", label: "Commercial", icon: Building2, end: false },
  { to: "/gaps", label: "Pipeline Gaps", icon: GitBranch, end: false },
  { to: "/recovery", label: "Recovery Opportunities", icon: LifeBuoy, end: false },
  { to: "/kpi-performance", label: "KPI Performance", icon: LineChart, end: false },
  { to: "/explorer", label: "System Explorer", icon: Search, end: false },
  { to: "/sources", label: "Data Sources", icon: Database, end: false },
  { to: "/settings", label: "Settings", icon: Settings, end: false },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { theme, setTheme, openSystemId, closeSystem } = useApp();
  const location = useLocation();
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 1280 : window.innerWidth));
  const [live, setLive] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    if (collapsed) sidebar.setAttribute("inert", "");
    else sidebar.removeAttribute("inert");
  }, [collapsed]);

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    apiFetch("/api/health")
      .then((response) => response.json())
      .then((body: { data_mode?: string }) => setLive(body.data_mode === "live"))
      .catch(() => setLive(false));
  }, []);

  const layout = layoutForWidth(width);

  return (
    <div data-layout={layout} className="relative min-h-screen bg-[var(--bg)] text-[var(--text)] lg:grid lg:h-dvh lg:grid-cols-[auto_1fr] lg:overflow-hidden">
      <button
        type="button"
        aria-label="Expand sidebar"
        aria-controls="app-sidebar"
        aria-expanded={false}
        onClick={() => setCollapsed(false)}
        className={cn(
          "items-center justify-center gap-2 bg-navy-sidebar text-slate-100 hover:text-white",
          collapsed ? "flex" : "hidden",
          "h-10 w-full lg:absolute lg:left-0 lg:top-4 lg:z-30 lg:h-9 lg:w-9 lg:rounded-r-lg lg:shadow-md",
        )}
      >
        <PanelLeftOpen className="h-4 w-4" />
        <span className="text-sm font-medium lg:sr-only">Expand</span>
      </button>
      <aside
        id="app-sidebar"
        ref={sidebarRef}
        className={cn(
          "relative flex flex-col bg-navy-sidebar text-slate-100 lg:sticky lg:top-0 lg:h-dvh lg:min-w-0 lg:overflow-hidden lg:transition-[width] lg:duration-200 lg:ease-out",
          collapsed ? "hidden lg:flex lg:w-0" : "lg:w-[248px]",
        )}
      >
        <button
          type="button"
          aria-label="Collapse sidebar"
          aria-controls="app-sidebar"
          aria-expanded={true}
          onClick={() => setCollapsed(true)}
          className="absolute right-2 top-3 z-10 rounded-md p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
        <div className="px-4 pb-1 pr-10 pt-3">
          <img src={sunstrongLogo} alt="SunStrong" className="h-auto w-full object-contain" />
        </div>
        <div className="px-5 pb-2 pt-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Fleet Intelligence</div>
          <div className="mt-1 text-xs text-slate-400">Telemetry Pipeline</div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:min-h-0 lg:flex-1 lg:flex-col lg:overflow-y-auto">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={{ pathname: item.to, search: navSearch(item.to, location.search) }}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-[15px] text-slate-200",
                  isActive && "bg-[#0e8a4b] text-white",
                )
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex shrink-0 items-center justify-between gap-3 px-4 py-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span className="font-medium">MVP v0.1</span>
            <span className="text-slate-300">{live ? "Live" : "Mock"}</span>
          </div>
          <div className="flex rounded-lg bg-white/10 p-0.5">
            <button
              type="button"
              aria-label="Light mode"
              onClick={() => setTheme("light")}
              className={cn("rounded-md p-1.5", theme === "light" && "bg-white text-navy")}
            >
              <Sun className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Dark mode"
              onClick={() => setTheme("dark")}
              className={cn("rounded-md p-1.5", theme === "dark" && "bg-white text-navy")}
            >
              <Moon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>
      <main className={cn("flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden px-3 pt-1.5 lg:px-3", collapsed && "lg:pl-12")}>
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">{children}</div>
      </main>
      <SystemDetailsModal systemId={openSystemId} onClose={closeSystem} />
    </div>
  );
}
