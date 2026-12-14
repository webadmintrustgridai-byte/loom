import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/student/")({
  component: () => <Navigate to="/student/dashboard" />,
});
