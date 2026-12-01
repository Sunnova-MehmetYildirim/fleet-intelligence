import { ChevronDown, LogOut, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState, type Ref } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/auth";
import { useApp } from "@/context";
import { cn } from "@/lib/utils";

const LINKS = [
  { to: "/account/profile", label: "My Profile" },
  { to: "/account/preferences", label: "Preferences" },
  { to: "/account/access", label: "Access & Permissions" },
  { to: "/account/help", label: "Help & Documentation" },
  { to: "/account/about", label: "About Fleet Intelligence" },
];

export function UserMenu() {
  const { user, signOut } = useAuth();
  const { theme, setTheme } = useApp();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLAnchorElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    firstItemRef.current?.focus();
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) return null;

  const name = user.name || "Not available";
  const email = user.email || "Not available";

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={user.name ? `Account menu for ${user.name}` : "Account menu"}
        onClick={() => setOpen((current) => !current)}
        className="flex max-w-full items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--card)] py-1 pl-1 pr-3"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-navy text-xs font-bold text-white" aria-hidden="true">
          {user.initials || <UserRound className="h-4 w-4" />}
        </span>
        <span className="min-w-0 leading-tight text-left">
          <span className="block max-w-[9.5rem] truncate text-[13px] font-semibold text-[var(--text)]">{name}</span>
          <span className="block max-w-[9.5rem] truncate text-[11px] text-[var(--muted)]">{email}</span>
        </span>
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-slate-400", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] py-1 text-[var(--text)] shadow-[0_8px_24px_rgba(15,23,42,0.12)]"
        >
          <div className="border-b border-[var(--line)] px-3 py-2">
            <div className="text-sm font-semibold">{name}</div>
            <div className="truncate text-xs text-[var(--muted)]">{email}</div>
          </div>
          {LINKS.slice(0, 3).map((item, index) => (
            <MenuLink key={item.to} item={item} firstRef={index === 0 ? firstItemRef : undefined} onNavigate={() => setOpen(false)} />
          ))}
          <div className="border-t border-[var(--line)] px-3 py-2" role="group" aria-label="Appearance">
            <div className="text-xs font-medium text-[var(--muted)]">Appearance</div>
            <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg bg-black/5 p-0.5 dark:bg-white/10">
              {(["light", "dark", "system"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={theme === option}
                  onClick={() => setTheme(option)}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs",
                    theme === option && "bg-[var(--card)] font-semibold text-[var(--text)] shadow-sm",
                  )}
                >
                  {option === "light" ? "Light" : option === "dark" ? "Dark" : "System"}
                </button>
              ))}
            </div>
          </div>
          {LINKS.slice(3).map((item) => (
            <MenuLink key={item.to} item={item} onNavigate={() => setOpen(false)} />
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => void signOut()}
            className="flex w-full items-center gap-2 border-t border-[var(--line)] px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

function MenuLink({
  item,
  onNavigate,
  firstRef,
}: {
  item: { to: string; label: string };
  onNavigate: () => void;
  firstRef?: Ref<HTMLAnchorElement>;
}) {
  return (
    <Link
      ref={firstRef}
      to={item.to}
      role="menuitem"
      onClick={onNavigate}
      className="block px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-white/10"
    >
      {item.label}
    </Link>
  );
}
