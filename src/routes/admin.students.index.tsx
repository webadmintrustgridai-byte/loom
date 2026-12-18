import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/students/")({
  component: () => <Navigate to="/admin/dashboard" />,
});
