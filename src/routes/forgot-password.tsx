import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/forgot-password")({
  component: ForgotPasswordRedirect,
});

function ForgotPasswordRedirect() {
  return <Navigate to="/student/login" replace />;
}
