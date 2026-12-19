import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/reset-password")({
  component: ResetPasswordRedirect,
});

function ResetPasswordRedirect() {
  return <Navigate to="/student/login" replace />;
}
