import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";

export const ProtectedRoute = ({
  children,
}: {
  children: React.JSX.Element;
}) => {
  const { user } = useAuth();
  const location = useLocation();

  // If not logged in, send them to the login page
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
};
