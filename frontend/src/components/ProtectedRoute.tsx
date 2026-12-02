import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";

export function ProtectedRoute() {
  const { user } = useAuth();
  const location = useLocation();

  return user ? <Outlet /> : <Navigate to="/" state={{ from: location }} replace />;
}
