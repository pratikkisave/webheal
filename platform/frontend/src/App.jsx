import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { api } from "./api/client";
import AdvisorChatbot from "./components/AdvisorChatbot";
import Layout from "./components/Layout";
import SmoothCursor from "./components/SmoothCursor";
import ToastContainer from "./components/ToastContainer";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { useLiveWebSocket } from "./hooks/useLiveWebSocket";
import { ThemeProvider } from "./hooks/useTheme";
import AdminUrlChecksPage from "./pages/AdminUrlChecksPage";
import AdminUsersPage from "./pages/AdminUsersPage";
import IncidentsPage from "./pages/IncidentsPage";
import LoginPage from "./pages/LoginPage";
import OverviewPage from "./pages/OverviewPage";
import PublicStatusPage from "./pages/PublicStatusPage";
import UserCheckGuidePage from "./pages/UserCheckGuidePage";
import UserMonitoringPage from "./pages/UserMonitoringPage";
import UserPremiumPlansPage from "./pages/UserPremiumPlansPage";
import UserReportsAlertsPage from "./pages/UserReportsAlertsPage";
import UserSettingsPage from "./pages/UserSettingsPage";

function ProtectedApp() {
  const { user, isAdmin } = useAuth();
  const [liveTick, setLiveTick] = useState(0);
  const [lastEvent, setLastEvent] = useState(null);
  const [liveEvents, setLiveEvents] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [advisorPrompt, setAdvisorPrompt] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const openAdvisorForIncident = useCallback((inc) => {
    setAdvisorPrompt({
      message: `Help resolve strong/unresolved ${inc.fault_type} incident #${inc.id} (${inc.status})`,
      incidentId: inc.id,
      appId: inc.app_id,
    });
  }, []);

  const openAdvisorGeneral = useCallback(() => {
    setAdvisorPrompt({
      message: "Inspect current application health and recommend recovery steps if needed.",
    });
  }, []);

  const addToast = useCallback((title, message, variant = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-4), { id, title, message, variant }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleWsMessage = useCallback(
    (msg) => {
      const eventRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ...msg,
        receivedAt: msg.timestamp || new Date().toISOString(),
      };
      setLastEvent(eventRecord);
      if (msg.type !== "stream_ready") {
        setLiveEvents((prev) => [eventRecord, ...prev].slice(0, 20));
      }
      if (msg.type !== "metric_sample") {
        setLiveTick((n) => n + 1);
      }
      if (msg.type === "fault_detected") {
        addToast(
          `Fault Detected: ${msg.data?.app_name}`,
          `${msg.data?.fault_type} (${msg.data?.severity})`,
          "error"
        );
      } else if (msg.type === "incident_resolved") {
        addToast(
          `Recovered: ${msg.data?.app_name}`,
          `Resolved ${msg.data?.fault_type} via ${msg.data?.action} in ${msg.data?.mttr_seconds}s`,
          "success"
        );
      } else if (msg.type === "incident_escalated") {
        addToast(
          `Escalation: ${msg.data?.app_name}`,
          `Manual intervention needed for ${msg.data?.fault_type}`,
          "error"
        );
      }
    },
    [addToast]
  );

  const { connected } = useLiveWebSocket(true, handleWsMessage);

  // Automatic real-time polling fallback whenever WebSocket is disconnected
  useEffect(() => {
    if (connected) return undefined;
    const id = setInterval(() => {
      setLiveTick((n) => n + 1);
    }, 4000);
    return () => clearInterval(id);
  }, [connected]);

  async function handleManualTick() {
    try {
      const res = await api.tickOrchestrator();
      setLiveTick((n) => n + 1);
      addToast("MAPE-K Cycle Complete", `Cycle #${res.cycles_completed} finished`, "success");
    } catch (err) {
      addToast("Cycle Error", err.message, "error");
    }
  }

  return (
    <>
      <Routes>
        <Route path="/status/:slug" element={<PublicStatusPage />} />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route
          path="/"
          element={
            <Layout
              wsConnected={connected}
              onRefreshTick={handleManualTick}
              onOpenAdvisor={user ? openAdvisorGeneral : undefined}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          }
        >
          {isAdmin ? (
            <>
              <Route
                index
                element={
                  <OverviewPage
                    liveTick={liveTick}
                    lastEvent={lastEvent}
                    liveEvents={liveEvents}
                    addToast={addToast}
                  />
                }
              />
              <Route path="users" element={<AdminUsersPage liveTick={liveTick} />} />
              <Route path="checks" element={<AdminUrlChecksPage liveTick={liveTick} />} />
              <Route
                path="incidents"
                element={<IncidentsPage liveTick={liveTick} onAskAdvisor={openAdvisorForIncident} />}
              />
            </>
          ) : !user ? (
            <>
              <Route index element={<UserCheckGuidePage addToast={addToast} />} />
              <Route
                path="overview"
                element={
                  <OverviewPage
                    publicMode
                    liveTick={liveTick}
                    lastEvent={lastEvent}
                    liveEvents={liveEvents}
                    addToast={addToast}
                  />
                }
              />
              <Route path="upgrade" element={<UserPremiumPlansPage addToast={addToast} />} />
            </>
          ) : (
            <>
              <Route index element={<UserCheckGuidePage addToast={addToast} />} />
              <Route
                path="monitor"
                element={
                  <UserMonitoringPage
                    addToast={addToast}
                    liveTick={liveTick}
                    lastEvent={lastEvent}
                    liveEvents={liveEvents}
                    onAskAdvisor={openAdvisorForIncident}
                  />
                }
              />
              <Route
                path="user-reports"
                element={<UserReportsAlertsPage addToast={addToast} liveTick={liveTick} />}
              />
              <Route path="upgrade" element={<UserPremiumPlansPage addToast={addToast} />} />
              <Route path="settings" element={<UserSettingsPage addToast={addToast} />} />
            </>
          )}
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {authModalOpen &&
        !user &&
        createPortal(
          <div
            className="google-chooser-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Account sign in"
            onClick={() => setAuthModalOpen(false)}
          >
            <LoginPage
              embedded
              addToast={addToast}
              onClose={() => setAuthModalOpen(false)}
              onSuccess={() => setAuthModalOpen(false)}
            />
          </div>,
          document.body
        )}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      {user && (
        <AdvisorChatbot
          externalRequest={advisorPrompt}
          onClearExternal={() => setAdvisorPrompt(null)}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <SmoothCursor />
        <BrowserRouter>
          <ProtectedApp />
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
