import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StatusBadge from "../components/StatusBadge";
import ToastContainer from "../components/ToastContainer";
import { AuthProvider } from "../hooks/useAuth";
import { ThemeProvider, useTheme } from "../hooks/useTheme";
import AboutUsPage from "../pages/AboutUsPage";
import IncidentsPage from "../pages/IncidentsPage";
import LandingHeroPage from "../pages/LandingHeroPage";
import LoginPage from "../pages/LoginPage";
import OverviewPage from "../pages/OverviewPage";
import PublicStatusPage from "../pages/PublicStatusPage";
import UserCheckGuidePage from "../pages/UserCheckGuidePage";
import UserMonitoringPage from "../pages/UserMonitoringPage";
import UserPremiumPlansPage from "../pages/UserPremiumPlansPage";
import UserReportsAlertsPage from "../pages/UserReportsAlertsPage";
import UserSettingsPage from "../pages/UserSettingsPage";
import AdminUrlChecksPage from "../pages/AdminUrlChecksPage";
import AdminUsersPage from "../pages/AdminUsersPage";
import AdvisorChatbot from "../components/AdvisorChatbot";
import Layout from "../components/Layout";
import AnimatedContent from "../components/AnimatedContent";
import Auth2AdminPanel from "../components/Auth2AdminPanel";
import MagicBento from "../components/MagicBento";
import MaskedHeading from "../components/MaskedHeading";
import PixelCard from "../components/PixelCard";
import SmoothCursor from "../components/SmoothCursor";

vi.mock("react-chartjs-2", () => ({
  Line: () => <div data-testid="mock-line-chart" />,
  Bar: () => <div data-testid="mock-bar-chart" />,
  Doughnut: () => <div data-testid="mock-doughnut-chart" />,
}));

function ThemeProbe() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme}>
      theme:{theme}
    </button>
  );
}

describe("Self-Healing Dashboard UI", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders StatusBadge with normalized class", () => {
    render(<StatusBadge value="RESOLVED" />);
    const el = screen.getByText("RESOLVED");
    expect(el).toHaveClass("badge", "badge-resolved");
  });

  it("renders and dismisses ToastContainer items", () => {
    const onDismiss = vi.fn();
    render(
      <ToastContainer
        toasts={[{ id: 42, title: "Fault Detected", message: "db_failure", variant: "error" }]}
        onDismiss={onDismiss}
      />
    );
    expect(screen.getByText("Fault Detected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(onDismiss).toHaveBeenCalledWith(42);
  });

  it("toggles between dark and light monochrome themes", () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("theme:dark");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent("theme:light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  it("submits login credentials via API", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          access_token: "jwt-token-123",
          email: "admin@selfheal.local",
          role: "admin",
          full_name: "Platform Admin",
        }),
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("tab", { name: "User" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Admin" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Admin" }));
    expect(screen.getByText("Admin Sign In")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "operator@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "test-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Sign In$/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/auth/login"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            email: "operator@example.com",
            password: "test-password",
            portal: "admin",
          }),
        })
      );
    });
    expect(localStorage.getItem("selfheal_token")).toBe("jwt-token-123");
  });

  it("blocks mismatched portal role in AuthProvider", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          access_token: "viewer-token",
          email: "user@example.com",
          role: "viewer",
          full_name: "User",
        }),
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole("tab", { name: "Admin" }));
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "pass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(
        screen.getByText("Access denied: Admin credentials required for the Admin portal.")
      ).toBeInTheDocument();
    });
    expect(localStorage.getItem("selfheal_token")).toBeNull();
  });

  it("allows user registration and Continue with Google on User tab", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/auth/providers")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ google_enabled: false, google_client_id: "", dev_google_auth_enabled: true }),
        };
      }
      if (u.includes("/api/auth/google")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              access_token: "google-jwt",
              email: "me@gmail.com",
              role: "viewer",
              full_name: "Me",
              plan: "free",
            }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({}) };
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    // Register tab visible on User portal
    fireEvent.click(screen.getByRole("tab", { name: "Register" }));
    expect(screen.getByText("Create User Account")).toBeInTheDocument();

    // Continue with Google flow opens Choose an account modal & saves device account
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Continue with Google/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/i }));
    expect(screen.getByRole("dialog", { name: /Choose an account/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Google Email"), {
      target: { value: "me@gmail.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google Account/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/auth/google"),
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(localStorage.getItem("selfheal_token")).toBe("google-jwt");
    expect(JSON.parse(localStorage.getItem("selfheal_device_google_accounts"))).toEqual([
      { email: "me@gmail.com", full_name: "Me" },
    ]);
  });

  it("shows remembered device Google accounts in Choose an account modal for 1-click sign-in", async () => {
    localStorage.setItem(
      "selfheal_device_google_accounts",
      JSON.stringify([{ email: "saved.user@gmail.com", full_name: "Saved User" }])
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/auth/providers")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ google_enabled: false, google_client_id: "", dev_google_auth_enabled: true }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "device-google-jwt",
            email: "saved.user@gmail.com",
            role: "viewer",
            full_name: "Saved User",
            plan: "free",
          }),
      };
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <LoginPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Continue with Google/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/i }));
    expect(screen.getByText("saved.user@gmail.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Saved User/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/auth/google"),
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(localStorage.getItem("selfheal_token")).toBe("device-google-jwt");
  });

  it("invokes Google select_account OAuth chooser when GOOGLE_CLIENT_ID is configured", async () => {
    let tokenCallback = null;
    const requestAccessToken = vi.fn(() => {
      tokenCallback?.({ access_token: "live-google-access-token" });
    });
    window.google = {
      accounts: {
        id: { initialize: vi.fn(), prompt: vi.fn() },
        oauth2: {
          initTokenClient: vi.fn((cfg) => {
            tokenCallback = cfg.callback;
            return { requestAccessToken };
          }),
        },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/auth/providers")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              google_enabled: true,
              google_client_id: "test-client-id.apps.googleusercontent.com",
              dev_google_auth_enabled: false,
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "oauth-jwt",
            email: "real.device@gmail.com",
            role: "viewer",
            full_name: "Real User",
            plan: "free",
          }),
      };
    });

    try {
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(window.google.accounts.oauth2.initTokenClient).toHaveBeenCalled();
      });
      fireEvent.click(screen.getByRole("button", { name: /Continue with Google/i }));
      expect(requestAccessToken).toHaveBeenCalledWith({ prompt: "select_account" });

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(
          expect.stringContaining("/api/auth/google"),
          expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ access_token: "live-google-access-token" }),
          })
        );
      });
      expect(localStorage.getItem("selfheal_token")).toBe("oauth-jwt");
    } finally {
      delete window.google;
    }
  });

  it("renders OverviewPage KPI cards, app status, and charts", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith("/api/apps")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify([
              {
                id: 1,
                name: "target-primary",
                health_url: "http://localhost:8001/health",
                status: "UP",
                availability_percent: 99.5,
                latest_metric: {
                  response_time_ms: 14.2,
                  cpu_percent: 18.0,
                  memory_percent: 42.0,
                  error_rate: 0.0,
                  db_connected: true,
                },
              },
            ]),
        };
      }
      if (u.endsWith("/api/reports/summary")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              availability_percent: 99.5,
              auto_recovery_percent: 100.0,
              auto_recovered_count: 5,
              total_incidents: 5,
              average_mttd_seconds: 0.05,
              average_mttr_seconds: 2.1,
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify([
            {
              timestamp: new Date().toISOString(),
              cpu_percent: 18.0,
              memory_percent: 42.0,
              response_time_ms: 14.2,
              error_rate: 0.0,
            },
          ]),
      };
    });

    render(
      <ThemeProvider>
        <OverviewPage liveTick={0} />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("target-primary")).toBeInTheDocument();
      expect(screen.getByText("2.1s")).toBeInTheDocument();
    });
    expect(screen.getByText("UP")).toBeInTheDocument();
    expect(screen.getAllByTestId("mock-line-chart")).toHaveLength(2);
    expect(screen.getByRole("region", { name: /HEALX AI hero banner/i })).toBeInTheDocument();
  });

  it("renders UserCheckGuidePage and probes URL health first", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          input_url: "http://127.0.0.1:8001",
          normalized_base_url: "http://127.0.0.1:8001",
          discovered_health_url: "http://127.0.0.1:8001/health",
          status: "UP",
          health_score: 100,
          http_status_code: 200,
          response_time_ms: 12.5,
          dns_time_ms: 1.2,
          tls_valid: null,
          tls_days_remaining: null,
          tls_issuer: null,
          db_connected: true,
          server_header: "uvicorn",
          health_payload: { status: "healthy" },
          issues: [],
          recommendations: ["Ready for autonomous monitoring."],
        }),
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <UserCheckGuidePage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /Check Web App Health/i }));
    await waitFor(() => {
      expect(screen.getByText("100/100")).toBeInTheDocument();
    });
    expect(screen.getByText("http://127.0.0.1:8001/health")).toBeInTheDocument();
  });

  it("shows only Admin modules in Admin Panel when authenticated as admin", async () => {
    localStorage.setItem(
      "selfheal_user",
      JSON.stringify({ email: "admin@example.com", role: "admin", full_name: "Admin" })
    );
    const { unmount } = render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <Layout wsConnected={true} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    expect(screen.getByRole("button", { name: "Control Plane" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Governance" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Users & Audits" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Monitoring" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Workspace" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Control Plane" }));
    expect(screen.getByText("Admin Overview")).toBeInTheDocument();
    expect(screen.getByText("Applications")).toBeInTheDocument();
    expect(screen.getByText("Incidents")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Governance" }));
    expect(screen.getByText("Rules & Policies")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Users & Audits" }));
    expect(screen.getByText("Users & Plans")).toBeInTheDocument();
    expect(screen.getByText("User URL Checks")).toBeInTheDocument();

    expect(screen.getByTestId("corner-login-widget")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Logout" })).toBeInTheDocument();
    unmount();

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify([
          {
            id: 1,
            user_email: "user@example.com",
            discovered_health_url: "https://site.example.com/health",
            status: "UP",
            health_score: 100,
            http_status_code: 200,
            response_time_ms: 14.2,
            issues: [],
            checked_at: new Date().toISOString(),
          },
        ]),
    });

    render(<AdminUrlChecksPage liveTick={0} />);
    await waitFor(() => {
      expect(screen.getByText("user@example.com")).toBeInTheDocument();
    });
    expect(screen.getByText("100/100")).toBeInTheDocument();
  });

  it("hides module names on first page / and opens auth-free User Panel inside workspace routes with corner Admin Login", () => {
    const { unmount } = render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={["/"]}>
            <Layout wsConnected={true} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    expect(screen.queryByRole("button", { name: "Monitoring" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Workspace" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Admin Login" })).toBeInTheDocument();
    unmount();

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={["/check"]}>
            <Layout wsConnected={true} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    expect(screen.queryByRole("button", { name: "Control Plane" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Governance" })).not.toBeInTheDocument();
    expect(screen.queryByText("Run MAPE-K Cycle")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Monitoring" }));
    expect(screen.getByText("Check Web App")).toBeInTheDocument();
    expect(screen.getByText("Live Overview")).toBeInTheDocument();
    expect(screen.getByText("24/7 Monitor")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    const workspaceMenu = screen.getByRole("menu", { name: "Workspace" });
    expect(within(workspaceMenu).getByText("SLA & Alerts")).toBeInTheDocument();
    expect(within(workspaceMenu).getByText("Buy Premium")).toBeInTheDocument();
    expect(within(workspaceMenu).getByText("Settings")).toBeInTheDocument();
    expect(within(workspaceMenu).queryByRole("menuitem", { name: /^About Us/i })).not.toBeInTheDocument();
    expect(workspaceMenu).toHaveTextContent(/About Us/i);

    const adminBtn = screen.getByRole("button", { name: "Admin Login" });
    fireEvent.click(adminBtn);
    expect(screen.getByRole("dialog", { name: /Admin Corner Login/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Admin Sign In" })).toBeInTheDocument();
  });

  it("renders UserCheckGuidePage and UserPremiumPlansPage purchase flow", async () => {
    localStorage.setItem(
      "selfheal_user",
      JSON.stringify({ email: "user@example.com", role: "viewer", full_name: "Demo User", plan: "free" })
    );
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith("/api/plans")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify([
              { id: "free", name: "Starter Check", monthly_price: 0, annual_price: 0, tagline: "Manual", features: ["URL Probe"] },
              { id: "pro", name: "Pro Self-Healing", monthly_price: 29, annual_price: 24, tagline: "Auto", highlighted: true, features: ["24/7 MAPE-K"] },
            ]),
        };
      }
      if (u.endsWith("/api/plans/subscribe")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ id: 2, email: "user@example.com", role: "viewer", full_name: "Demo User", plan: "pro", is_active: true }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({}) };
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <UserCheckGuidePage />
            <UserPremiumPlansPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    expect(screen.getByText("Check Web Application")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Pro Self-Healing")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Buy Pro Self-Healing/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Buy Premium/i }));
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem("selfheal_user")).plan).toBe("pro");
    });
  });

  it("shows 24/7 Monitor tab for paid user and renders AdminUsersPage history", async () => {
    localStorage.setItem(
      "selfheal_user",
      JSON.stringify({ email: "pro@example.com", role: "viewer", full_name: "Pro User", plan: "pro" })
    );
    const { unmount } = render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={["/check"]}>
            <Layout wsConnected={false} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Monitoring" }));
    expect(screen.getByText("24/7 Monitor")).toBeInTheDocument();
    unmount();

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          summary: {
            total_accounts: 2,
            customer_users: 1,
            free_users: 0,
            pro_users: 1,
            enterprise_users: 0,
            paid_subscribers: 1,
            estimated_mrr_usd: 29,
            user_monitored_apps: 1,
          },
          users: [
            {
              id: 2,
              full_name: "Pro User",
              email: "pro@example.com",
              role: "viewer",
              plan: "pro",
              monitored_apps_count: 1,
              created_at: new Date().toISOString(),
              last_login_at: new Date().toISOString(),
              monitored_apps: [
                { id: 1, name: "my-site", health_url: "https://demo.example.com/health", status: "UP" },
              ],
              subscription_history: [
                {
                  id: 1,
                  previous_plan: "free",
                  plan_id: "pro",
                  billing_cycle: "monthly",
                  amount_usd: 29,
                  subscribed_at: new Date().toISOString(),
                },
              ],
            },
          ],
          subscription_history: [
            {
              id: 1,
              user_email: "pro@example.com",
              previous_plan: "free",
              plan_id: "pro",
              billing_cycle: "monthly",
              amount_usd: 29,
              subscribed_at: new Date().toISOString(),
            },
          ],
        }),
    });

    render(
      <ThemeProvider>
        <AdminUsersPage liveTick={0} />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText("pro@example.com").length).toBeGreaterThanOrEqual(1);
    });
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText(/my-site/)).toBeInTheDocument();
  });

  it("opens AdvisorChatbot and returns suggestions for unresolved faults", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/api/advisor/status")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ gemini_configured: true, gemini_model: "gemini-2.5-flash" }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            fault_category: "db_failure",
            incident_id: 7,
            incident_status: "ESCALATED",
            powered_by: "gemini:gemini-2.5-flash",
            gemini_configured: true,
            exact_error: {
              app_name: "target-primary",
              http_status_code: 503,
              error_summary: "HTTP 503: database_disconnected",
              failed_recovery_attempts: ["reconnect_db: connection refused"],
              log_lines: ["ERROR: PostgreSQL down"],
            },
            reply: "Check PostgreSQL max_connections.",
            suggestions: ["Check pg_stat_activity"],
          }),
      };
    });

    render(
      <AuthProvider>
        <AdvisorChatbot />
      </AuthProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /AI Error Advisor/i }));
    fireEvent.change(screen.getByLabelText("Ask AI Advisor"), {
      target: { value: "Why did DB fail?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(screen.getByText(/HTTP 503: database_disconnected/i)).toBeInTheDocument();
      expect(screen.getByText(/Check PostgreSQL max_connections/i)).toBeInTheDocument();
    });
    expect(screen.getByText("GEMINI")).toBeInTheDocument();
  });

  it("displays OPENAI badge when OpenAI API key is connected", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          openai_configured: true,
          openai_model: "gpt-4o-mini",
          gemini_configured: false,
          ai_configured: true,
          ai_provider: "openai",
        }),
    });

    render(
      <AuthProvider>
        <AdvisorChatbot />
      </AuthProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /AI Error Advisor/i }));
    await waitFor(() => {
      expect(screen.getByText("OPENAI")).toBeInTheDocument();
    });
  });

  it("renders UserReportsAlertsPage and PublicStatusPage", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/user/reports/summary")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              availability_percent: 99.9,
              auto_recovery_percent: 100,
              auto_recovered_count: 2,
              total_incidents: 2,
              average_mttd_seconds: 0.2,
              average_mttr_seconds: 3.1,
              per_app: [{ app_id: 1, app_name: "my-web", status: "UP", healthy_samples: 99, total_samples: 100, availability_percent: 99.0 }],
            }),
        };
      }
      if (u.includes("/api/user/alerts/settings")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              email_enabled: true,
              slack_enabled: false,
              telegram_enabled: false,
              notify_email: "owner@example.com",
              slack_webhook_url: "",
              telegram_chat_id: "",
            }),
        };
      }
      if (u.includes("/api/public/status/")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              app_name: "my-web",
              status: "UP",
              availability_percent: 99.9,
              latest_latency_ms: 18,
              last_checked_at: new Date().toISOString(),
              recent_incidents: [],
            }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({}) };
    });

    const { unmount } = render(<UserReportsAlertsPage liveTick={0} />);
    await waitFor(() => {
      expect(screen.getByText("my-web")).toBeInTheDocument();
      expect(screen.getByText("99.9%")).toBeInTheDocument();
    });
    unmount();

    render(
      <ThemeProvider>
        <MemoryRouter>
          <PublicStatusPage />
        </MemoryRouter>
      </ThemeProvider>
    );
    await waitFor(() => {
      expect(screen.getByText("my-web")).toBeInTheDocument();
    });
    expect(screen.getByText("UP")).toBeInTheDocument();
  });

  it("opens interactive Quick Command Palette and switches MAPE-K stages", async () => {
    localStorage.setItem(
      "selfheal_user",
      JSON.stringify({ email: "admin@example.com", role: "admin", full_name: "Admin" })
    );
    const onCycle = vi.fn();
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <Layout wsConnected={true} onRefreshTick={onCycle} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /Quick Command/i }));
    expect(screen.getByRole("dialog", { name: /Command palette/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Search commands/i), {
      target: { value: "MAPE-K" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Run MAPE-K Autonomous Cycle Now/i }));
    expect(onCycle).toHaveBeenCalledTimes(1);
  });

  it("requires OTP verification before deleting a paid user monitored web application", async () => {
    localStorage.setItem(
      "selfheal_user",
      JSON.stringify({ email: "pro@example.com", role: "viewer", full_name: "Pro User", plan: "pro" })
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
      const u = String(url);
      if (u.endsWith("/api/user/apps")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify([
              {
                id: 1,
                name: "prod-web",
                health_url: "https://prod.example.com/health",
                status: "UP",
                availability_percent: 99.9,
                check_interval_seconds: 10,
                latest_metric: { response_time_ms: 15 },
              },
            ]),
        };
      }
      if (u.includes("/api/user/apps/1/delete-otp")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              status: "otp_sent",
              delivery: "preview",
              recipient: "pro@example.com",
              expires_in_seconds: 300,
              dev_otp_preview: "654321",
            }),
        };
      }
      if (u.includes("/api/user/apps/1?otp=654321") && opts?.method === "DELETE") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: "deleted", app_name: "prod-web" }),
        };
      }
      if (u.includes("/api/user/incidents") || u.includes("/metrics")) {
        return { ok: true, status: 200, text: async () => JSON.stringify([]) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({}) };
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <UserMonitoringPage liveTick={0} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("prod-web")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: /Delete application OTP verification/i })).toBeInTheDocument();
      expect(screen.getByText("654321")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("6-Digit OTP Code"), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Verify OTP & Delete/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/user/apps/1?otp=654321"),
        expect.objectContaining({ method: "DELETE" })
      );
    });
  });

  it("streams real-time metric_sample WebSocket events into OverviewPage cards and stream feed", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith("/api/apps")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify([
              {
                id: 1,
                name: "rt-app",
                health_url: "https://rt.example.com/health",
                status: "UP",
                availability_percent: 100.0,
                latest_metric: { response_time_ms: 10, cpu_percent: 15, memory_percent: 30, error_rate: 0, db_connected: true },
              },
            ]),
        };
      }
      if (u.endsWith("/api/reports/summary")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ availability_percent: 100, auto_recovery_percent: 100, auto_recovered_count: 0, total_incidents: 0, average_mttd_seconds: 0, average_mttr_seconds: 0 }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify([]) };
    });

    const liveEvent = {
      id: "ev-1",
      type: "metric_sample",
      receivedAt: new Date().toISOString(),
      data: {
        app_id: 1,
        app_name: "rt-app",
        status: "DEGRADED",
        response_time_ms: 287.4,
        cpu_percent: 62.5,
        memory_percent: 45.0,
        error_rate: 0.02,
        db_connected: true,
        timestamp: new Date().toISOString(),
      },
    };

    const { rerender } = render(
      <ThemeProvider>
        <OverviewPage liveTick={0} lastEvent={null} liveEvents={[]} />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("rt-app")).toBeInTheDocument();
    });

    rerender(
      <ThemeProvider>
        <OverviewPage liveTick={0} lastEvent={liveEvent} liveEvents={[liveEvent]} />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("287.4ms")).toBeInTheDocument();
      expect(screen.getByText("Real-Time WebSocket Stream")).toBeInTheDocument();
    });
  });

  it("renders UserSettingsPage and updates profile & security settings", async () => {
    localStorage.setItem(
      "selfheal_user",
      JSON.stringify({ email: "user@example.com", role: "viewer", full_name: "Demo User", plan: "free" })
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
      const u = String(url);
      if (u.includes("/api/auth/me")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 2,
              email: "user@example.com",
              full_name: "Demo User",
              role: "viewer",
              plan: "free",
              auth_provider: "local",
              is_active: true,
            }),
        };
      }
      if (u.includes("/api/user/alerts/settings")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ email_enabled: true, notify_email: "user@example.com" }),
        };
      }
      if (u.includes("/api/user/profile") && opts?.method === "PATCH") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 2,
              email: "user@example.com",
              full_name: "Renamed User",
              role: "viewer",
              plan: "free",
              auth_provider: "local",
              is_active: true,
            }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ status: "ok" }) };
    });

    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <UserSettingsPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Display Name")).toHaveValue("Demo User");
    });

    fireEvent.change(screen.getByLabelText("Display Name"), {
      target: { value: "Renamed User" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Profile/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/user/profile"),
        expect.objectContaining({ method: "PATCH" })
      );
    });

    fireEvent.click(screen.getByRole("tab", { name: /Security & Password/i }));
    expect(screen.getByLabelText("Current Password")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /OTP & Notifications/i }));
    await waitFor(() => {
      expect(screen.getByText(/user@example.com/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: /About Us/i }));
    expect(screen.getByText("COMPANY INFORMATION")).toBeInTheDocument();
    expect(screen.getByText("Connect with HEALX AI")).toBeInTheDocument();
  });

  it("renders SmoothCursor overlay non-interactively across dashboard themes", () => {
    render(
      <ThemeProvider>
        <SmoothCursor />
      </ThemeProvider>
    );
    const canvas = screen.getByTestId("smooth-cursor-canvas");
    expect(canvas).toBeInTheDocument();
    expect(canvas).toHaveStyle({ pointerEvents: "none", position: "fixed" });
  });

  it("renders simplified Check Web Application page with Other Models popup", () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <UserCheckGuidePage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Check Web Application/i);
    expect(screen.queryByRole("dialog", { name: /HEALX AI Models & Modules/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Other Models/i }));
    const dialog = screen.getByRole("dialog", { name: /HEALX AI Models & Modules/i });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText("Autonomous MAPE-K Loop")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Close/i }));
    expect(screen.queryByRole("dialog", { name: /HEALX AI Models & Modules/i })).not.toBeInTheDocument();
  });

  it("renders standalone MaskedHeading component with spotlight and outline", () => {
    const { container } = render(
      <MaskedHeading text="HEALX AI" spotlight outline reveal="none" trigger="mount" />
    );
    expect(container.querySelector(".masked-heading")).toBeInTheDocument();
    expect(container.querySelector(".masked-heading__outline")).toBeInTheDocument();
    expect(container.querySelector(".masked-heading__spot--tone")).toBeInTheDocument();
  });

  it("renders AnimatedContent component with GSAP stagger on mount and scroll", () => {
    const onDone = vi.fn();
    render(
      <AnimatedContent distance={60} stagger={0.08} trigger="mount" onComplete={onDone}>
        <h2>HEALX AI</h2>
        <p>Every child animates in turn.</p>
      </AnimatedContent>
    );
    expect(screen.getByText("HEALX AI")).toBeInTheDocument();
    expect(screen.getByText("Every child animates in turn.")).toBeInTheDocument();
  });

  it("renders MagicBento grid and handles item click interaction", () => {
    const onItemClick = vi.fn();
    const bentoItems = [
      {
        label: "Telemetry",
        title: "Telemetry Analytics",
        description: "Real-time CPU, latency, and anomaly scoring across production nodes.",
        visual: "analytics",
      },
      {
        label: "Self-Healing",
        title: "Autonomous MAPE-K Loop",
        description: "Monitor, diagnose, execute remediation, and verify zero-downtime recovery.",
        visual: "automation",
        colSpan: 2,
        rowSpan: 2,
      },
    ];
    const { container } = render(
      <MagicBento
        items={bentoItems}
        theme="dark"
        columns={4}
        enableBorderGlow
        enableSpotlight
        enableStars
        clickEffect
        onItemClick={onItemClick}
      />
    );
    expect(container.querySelector(".magic-bento")).toBeInTheDocument();
    expect(screen.getByText("Telemetry Analytics")).toBeInTheDocument();
    expect(screen.getByText("Autonomous MAPE-K Loop")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Telemetry Analytics/i }));
    expect(onItemClick).toHaveBeenCalledTimes(1);
    expect(onItemClick).toHaveBeenCalledWith(expect.objectContaining({ title: "Telemetry Analytics" }), 0);
  });

  it("renders PixelCard with canvas overlay for payment modules", () => {
    const { container } = render(
      <PixelCard
        colors={["#f8fafc", "#f1f5f9", "#cbd5e1"]}
        glowColor="#cbd5e1"
        shape="square"
        origin="center"
        opacity={0.35}
        fade={0.7}
        theme="dark"
      >
        <div>Pro Payment Plan</div>
      </PixelCard>
    );
    expect(container.querySelector(".pixel-card")).toBeInTheDocument();
    expect(container.querySelector(".pixel-card-canvas")).toBeInTheDocument();
    expect(screen.getByText("Pro Payment Plan")).toBeInTheDocument();
  });

  it("renders simplified Gen AI Hero14 welcome page with inline prompt and Enter Workspace popup", () => {
    render(
      <MemoryRouter>
        <LandingHeroPage />
      </MemoryRouter>
    );
    expect(screen.getByRole("region", { name: /HEALX AI landing hero/i })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: /Self-healing intelligence/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Live telemetry analytics preview")).not.toBeInTheDocument();

    const input = screen.getByLabelText("Work email or workspace handle");
    fireEvent.change(input, { target: { value: "ops@acme.io" } });
    fireEvent.click(screen.getByRole("button", { name: /Enter Platform/i }));
    const dialog = screen.getByRole("dialog", { name: /Enter HEALX AI Workspace/i });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("ops@acme.io");
    expect(screen.getByRole("button", { name: /Start Website Health Inspection/i })).toBeInTheDocument();
  });

  it("renders Auth2AdminPanel split sign-in with OAuth buttons and authenticates admin", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/api/auth/providers")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ google_enabled: false, dev_google_auth_enabled: true }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "admin-auth2-jwt",
            email: "admin@healx.ai",
            role: "admin",
            full_name: "Platform Admin",
            plan: "enterprise",
          }),
      };
    });

    const onSuccess = vi.fn();
    render(
      <ThemeProvider>
        <AuthProvider>
          <Auth2AdminPanel onSuccess={onSuccess} />
        </AuthProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("heading", { name: "Admin Sign In" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Google SSO/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /GitHub SSO/i })).toBeInTheDocument();
    expect(screen.getByText("ZERO-TRUST ADMIN PLANE")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Admin Email"), { target: { value: "admin@healx.ai" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pratik0209" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign In to Admin Panel/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
    expect(localStorage.getItem("selfheal_token")).toBe("admin-auth2-jwt");
  });

  it("renders AboutUsPage with Contact 2 company info and inquiry submission", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 201,
      text: async () =>
        JSON.stringify({
          id: 1,
          ticket_code: "HX-AB12CD",
          name: "Aarav Shah",
          email: "aarav@acme.io",
          topic: "Enterprise Self-Healing",
          message: "Need 24/7 Docker failover monitoring for 12 services.",
          status: "OPEN",
          created_at: new Date().toISOString(),
        }),
    });

    const addToast = vi.fn();
    render(
      <ThemeProvider>
        <AboutUsPage addToast={addToast} />
      </ThemeProvider>
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/A\s*b\s*o\s*u\s*t/i);
    expect(screen.getByText("COMPANY INFORMATION")).toBeInTheDocument();
    expect(screen.getByText("pratikkisave@gmail.com")).toBeInTheDocument();
    expect(screen.getByText("github.com/pratikkisave/webheal")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Your Name"), { target: { value: "Aarav Shah" } });
    fireEvent.change(screen.getByLabelText("Work Email"), { target: { value: "aarav@acme.io" } });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Need 24/7 Docker failover monitoring for 12 services." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send Message/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Message Received • HX-AB12CD");
    });
    expect(screen.getByRole("status")).toHaveTextContent("aarav@acme.io");
    expect(addToast).toHaveBeenCalledWith(
      "Inquiry Sent",
      expect.stringContaining("HX-AB12CD"),
      "success"
    );
  });

  it("opens Navigation2 mobile glass drawer and displays User Panel cards cleanly", () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={["/check"]}>
            <Layout wsConnected={true} />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    const toggle = screen.getByRole("button", { name: "Toggle mobile navigation" });
    fireEvent.click(toggle);

    const drawer = screen.getByRole("dialog", { name: "Mobile navigation drawer" });
    expect(drawer).toBeInTheDocument();
    expect(drawer).toHaveTextContent("Check Web App");
    expect(drawer).toHaveTextContent("Buy Premium");
    expect(drawer).toHaveTextContent(/Settings/i);
    expect(drawer).toHaveTextContent(/About Us/i);
    expect(drawer).not.toHaveTextContent("Rules & Policies");
  });

  it("renders Android bottom navigation dock on mobile viewports", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query.includes("860px"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
    try {
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/check"]}>
              <Layout wsConnected={true} />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );
      const dock = screen.getByRole("navigation", { name: "Android bottom navigation" });
      expect(dock).toBeInTheDocument();
      expect(within(dock).getByText("Check")).toBeInTheDocument();
      expect(within(dock).getByText("Settings")).toBeInTheDocument();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
