import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/signup")({
  head: () => ({
    meta: [
      { title: "Sign In — DeepMind – Video Assessment | TRUSTGRID.AI" },
      { name: "description", content: "Sign in to DeepMind – Video Assessment." },
    ],
  }),
  component: () => <Navigate to="/student/login" replace />,
});
