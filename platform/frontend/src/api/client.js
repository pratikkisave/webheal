const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  (typeof window !== "undefined" && window.location?.hostname
    ? `${window.location.protocol === "https:" ? "https:" : "http:"}//${window.location.hostname}:8000`
    : "http://127.0.0.1:8000");

export function getToken() {
  return localStorage.getItem("selfheal_token");
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const resp = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (resp.status === 401) {
    localStorage.removeItem("selfheal_token");
    localStorage.removeItem("selfheal_user");
  }

  const text = await resp.text();
  const data = text ? JSON.parse(text) : null;
  if (!resp.ok) {
    throw new Error(data?.detail || `HTTP ${resp.status}`);
  }
  return data;
}

export const api = {
  baseUrl: API_BASE,
  login: (email, password, portal = null) =>
    request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(portal ? { email, password, portal } : { email, password }),
    }),
  getAuthProviders: () => request("/api/auth/providers"),
  googleLogin: (payload) =>
    request("/api/auth/google", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  register: (email, password, full_name) =>
    request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, full_name }),
    }),
  getMe: () => request("/api/auth/me"),

  getApps: () => request("/api/apps"),
  createApp: (payload) =>
    request("/api/apps", { method: "POST", body: JSON.stringify(payload) }),
  deleteApp: (id) => request(`/api/apps/${id}`, { method: "DELETE" }),
  getAppMetrics: (id, limit = 40) => request(`/api/apps/${id}/metrics?limit=${limit}`),
  collectApp: (id) => request(`/api/apps/${id}/collect`, { method: "POST" }),
  triggerManualAction: (id, action, dryRun = false) =>
    request(`/api/apps/${id}/actions/${action}?dry_run=${dryRun}`, { method: "POST" }),

  getIncidents: (filters = {}) => {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    if (filters.fault_type) params.set("fault_type", filters.fault_type);
    if (filters.app_id) params.set("app_id", filters.app_id);
    const qs = params.toString();
    return request(`/api/incidents${qs ? `?${qs}` : ""}`);
  },
  getIncidentDetail: (id) => request(`/api/incidents/${id}`),

  getRecoveryHistory: () => request("/api/recovery/history"),
  getRecoveryStats: () => request("/api/recovery/stats"),

  getRules: (appId) => request(`/api/rules${appId ? `?app_id=${appId}` : ""}`),
  createRule: (payload) =>
    request("/api/rules", { method: "POST", body: JSON.stringify(payload) }),
  updateRule: (id, payload) =>
    request(`/api/rules/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteRule: (id) => request(`/api/rules/${id}`, { method: "DELETE" }),

  getPolicies: () => request("/api/policies"),
  updatePolicy: (faultType, payload) =>
    request(`/api/policies/${faultType}`, { method: "PUT", body: JSON.stringify(payload) }),

  getReportsSummary: () => request("/api/reports/summary"),

  getNotifications: () => request("/api/alerts/notifications"),
  getAlertSettings: () => request("/api/alerts/settings"),
  updateAlertSettings: (payload) =>
    request("/api/alerts/settings", { method: "PUT", body: JSON.stringify(payload) }),
  sendTestAlert: () => request("/api/alerts/test", { method: "POST" }),

  getOrchestratorStatus: () => request("/api/orchestrator/status"),
  tickOrchestrator: () => request("/api/orchestrator/tick", { method: "POST" }),
  startOrchestrator: () => request("/api/orchestrator/start", { method: "POST" }),
  stopOrchestrator: () => request("/api/orchestrator/stop", { method: "POST" }),
  setOrchestratorMode: (dry_run_mode) =>
    request("/api/orchestrator/mode", {
      method: "PUT",
      body: JSON.stringify({ dry_run_mode }),
    }),

  probeUrl: (url) =>
    request("/api/probe/url", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  getPublicOverview: () => request("/api/public/overview"),
  onboardUrl: (payload) =>
    request("/api/apps/onboard-url", { method: "POST", body: JSON.stringify(payload) }),

  getPremiumInsights: () => request("/api/premium/insights"),
  getIncidentPostmortem: (id) => request(`/api/premium/postmortems/${id}`),

  getPlans: () => request("/api/plans"),
  subscribePlan: (plan_id, billing_cycle = "monthly") =>
    request("/api/plans/subscribe", {
      method: "POST",
      body: JSON.stringify({ plan_id, billing_cycle }),
    }),

  getUserApps: () => request("/api/user/apps"),
  createUserApp: (payload) =>
    request("/api/user/apps", { method: "POST", body: JSON.stringify(payload) }),
  requestDeleteUserAppOtp: (id) =>
    request(`/api/user/apps/${id}/delete-otp`, { method: "POST" }),
  deleteUserApp: (id, otp) =>
    request(`/api/user/apps/${id}?otp=${encodeURIComponent(otp || "")}`, { method: "DELETE" }),
  updateUserAppSettings: (id, payload) =>
    request(`/api/user/apps/${id}/settings`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  testUserAppWebhook: (id) =>
    request(`/api/user/apps/${id}/test-webhook`, { method: "POST" }),
  getUserAppMetrics: (id, limit = 40) => request(`/api/user/apps/${id}/metrics?limit=${limit}`),
  getUserIncidents: () => request("/api/user/incidents"),
  getUserUrlChecks: () => request("/api/user/url-checks"),
  getUserBilling: () => request("/api/user/billing"),
  getUserAlertSettings: () => request("/api/user/alerts/settings"),
  updateUserAlertSettings: (payload) =>
    request("/api/user/alerts/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  sendUserTestAlert: () => request("/api/user/alerts/test", { method: "POST" }),
  getUserSlaSummary: () => request("/api/user/reports/summary"),
  getUserPostmortem: (incidentId) => request(`/api/user/postmortems/${incidentId}`),
  getPublicStatus: (slug) => request(`/api/public/status/${slug}`),

  getMe: () => request("/api/auth/me"),
  getUserProfile: () => request("/api/user/profile"),
  updateUserProfile: (full_name) =>
    request("/api/user/profile", {
      method: "PATCH",
      body: JSON.stringify({ full_name }),
    }),
  changeUserPassword: (current_password, new_password) =>
    request("/api/user/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    }),

  getAdminUsers: () => request("/api/admin/users"),
  getAdminUrlChecks: () => request("/api/admin/url-checks"),
  submitContact: (payload) =>
    request("/api/public/contact", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getAdminInquiries: () => request("/api/admin/inquiries"),
  updateAdminInquiry: (id, payload) =>
    request(`/api/admin/inquiries/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getAdvisorStatus: () => request("/api/advisor/status"),
  updateAiSettings: (apiKey, model = "") => {
    const trimmed = String(apiKey || "").trim();
    const isOpenAi = trimmed.startsWith("sk-");
    return request("/api/admin/ai-settings", {
      method: "PUT",
      body: JSON.stringify(
        isOpenAi
          ? { openai_api_key: trimmed, openai_model: model || "gpt-4o-mini" }
          : { gemini_api_key: trimmed, gemini_model: model || "gemini-2.5-flash" }
      ),
    });
  },
  askAdvisor: (payload) =>
    request("/api/advisor/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

