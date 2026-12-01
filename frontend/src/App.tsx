import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "@/auth";
import { AppShell } from "@/components/AppShell";
import { AppProvider } from "@/context";
import { AboutPage, AccessPage, HelpPage, PreferencesPage, ProfilePage } from "@/pages/AccountPages";
import { KpiPerformancePage } from "@/pages/KpiPerformancePage";
import { LoginPage } from "@/pages/LoginPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { PipelinePage } from "@/pages/PipelinePage";
import { RecoveryPage } from "@/pages/RecoveryPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SourcesPage } from "@/pages/SourcesPage";
import { SystemsPage } from "@/pages/SystemsPage";

function CheckingSignIn() {
  return (
    <div className="grid min-h-screen place-items-center bg-[var(--bg)] px-4 text-sm text-[var(--muted)]">
      Checking sign-in…
    </div>
  );
}

function Gate() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <CheckingSignIn />;
  if (status !== "authenticated") {
    if (location.pathname !== "/login") return <Navigate to="/login" replace />;
    return <LoginPage />;
  }
  if (location.pathname === "/login") return <Navigate to="/" replace />;
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/residential" element={<SystemsPage mode="residential" />} />
        <Route path="/commercial" element={<SystemsPage mode="commercial" />} />
        <Route path="/gaps" element={<PipelinePage />} />
        <Route path="/recovery" element={<RecoveryPage />} />
        <Route path="/kpi-performance" element={<KpiPerformancePage />} />
        <Route path="/explorer" element={<SystemsPage mode="explorer" />} />
        <Route path="/sources" element={<SourcesPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/account/profile" element={<ProfilePage />} />
        <Route path="/account/preferences" element={<PreferencesPage />} />
        <Route path="/account/access" element={<AccessPage />} />
        <Route path="/account/help" element={<HelpPage />} />
        <Route path="/account/about" element={<AboutPage />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppProvider>
          <Gate />
        </AppProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
