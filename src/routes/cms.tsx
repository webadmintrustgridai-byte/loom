import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/cms")({
  component: () => <Navigate to="/admin/cms-pages" />,
});
