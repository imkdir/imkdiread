import { Navigate, Outlet, useLocation, useOutletContext } from "react-router-dom";
import { useAuth } from "./AuthContext";

export function ProtectedRoute() {
  const { user } = useAuth();
  const location = useLocation();
  const outletContext = useOutletContext();

  return user ? <Outlet context={outletContext} /> : <Navigate to="/" state={{ from: location }} replace />;
}
