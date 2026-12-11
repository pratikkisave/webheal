import { createContext, useContext, useState } from "react";
import { api } from "../api/client";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem("selfheal_user");
    return raw ? JSON.parse(raw) : null;
  });

  async function login(email, password, portal = null) {
    const res = await api.login(email, password, portal);
    if (portal === "admin" && res.role !== "admin") {
      localStorage.removeItem("selfheal_token");
      localStorage.removeItem("selfheal_user");
      throw new Error("Access denied: Admin credentials required for the Admin portal.");
    }
    if (portal === "user" && res.role !== "viewer") {
      localStorage.removeItem("selfheal_token");
      localStorage.removeItem("selfheal_user");
      throw new Error("Access denied: Admin accounts must sign in via the Admin tab.");
    }
    localStorage.setItem("selfheal_token", res.access_token);
    const profile = {
      email: res.email,
      role: res.role,
      full_name: res.full_name,
      plan: res.plan || "free",
    };
    localStorage.setItem("selfheal_user", JSON.stringify(profile));
    setUser(profile);
    return profile;
  }

  async function loginWithGoogle(payload) {
    const res = await api.googleLogin(payload);
    if (res.role !== "viewer") {
      throw new Error("Admin accounts must sign in via the Admin tab.");
    }
    localStorage.setItem("selfheal_token", res.access_token);
    const profile = {
      email: res.email,
      role: res.role,
      full_name: res.full_name,
      plan: res.plan || "free",
    };
    localStorage.setItem("selfheal_user", JSON.stringify(profile));
    setUser(profile);
    return profile;
  }

  function updatePlan(plan) {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, plan };
      localStorage.setItem("selfheal_user", JSON.stringify(updated));
      return updated;
    });
  }

  function updateUserProfile(fields) {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...fields };
      localStorage.setItem("selfheal_user", JSON.stringify(updated));
      return updated;
    });
  }

  function logout() {
    localStorage.removeItem("selfheal_token");
    localStorage.removeItem("selfheal_user");
    setUser(null);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin: user?.role === "admin",
        plan: user?.plan || "free",
        login,
        loginWithGoogle,
        updatePlan,
        updateUserProfile,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
