import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { captureAccountScope, type AccountScope } from "../application/accountScope";
import type { User } from "../types";
import { AUTH_LOGOUT_EVENT } from "../utils/APIClient";
import { retireHostedUploadPayloads } from "../services/hostedUploadRecovery";
import { retireConversationPayloads } from "../services/pendingConversationRequest";

type AuthContextType = {
  user: User | null;
  token: string | null;
  scope: AccountScope;
  login: (userData: User, token: string) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthContextType | null>(null);

type AuthSession = Pick<AuthContextType, "user" | "token">;

function readStoredSession(): AuthSession {
  try {
    const savedUser = localStorage.getItem("user");
    const token = localStorage.getItem("token");
    const user = savedUser ? JSON.parse(savedUser) as User : null;
    if (user && typeof user.id === "string" && token) return { user, token };
  } catch (error) {
    console.warn("Failed to read stored authentication:", error);
  }
  return { user: null, token: null };
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState(() => ({ ...readStoredSession(), scope: captureAccountScope() }));
  const current = useRef(session);
  const { user, token, scope } = session;
  const publish = useCallback((next: AuthSession) => {
    const scoped = { ...next, scope: captureAccountScope() };
    const retiring = current.current.scope;
    if (retiring !== scoped.scope && retiring.accountId) {
      retireConversationPayloads(retiring);
      retireHostedUploadPayloads(retiring);
    }
    current.current = scoped;
    setSession(scoped);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("user");
    localStorage.removeItem("token");
    publish({ user: null, token: null });
  }, [publish]);

  const login = useCallback((userData: User, newToken: string) => {
    localStorage.setItem("user", JSON.stringify(userData));
    localStorage.setItem("token", newToken);
    publish({ user: userData, token: newToken });
  }, [publish]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== null && event.key !== "user" && event.key !== "token")) return;
      const next = readStoredSession();
      // Both storage events may describe the same completed account transition.
      if (next.token === current.current.token && next.user?.id === current.current.user?.id &&
          JSON.stringify(next.user) === JSON.stringify(current.current.user) &&
          captureAccountScope() === current.current.scope) return;
      publish(next);
    };
    // Reconcile a transition occurring between initial render and subscription.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || captureAccountScope() === current.current.scope) return;
      publish(readStoredSession());
    });
    window.addEventListener(AUTH_LOGOUT_EVENT, logout);
    window.addEventListener("storage", handleStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_LOGOUT_EVENT, logout);
      window.removeEventListener("storage", handleStorage);
    };
  }, [logout, publish]);

  return (
    <AuthContext.Provider value={{ user, token, scope, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};
