import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/signup")({
  head: () => ({
    meta: [
      { title: "Student Sign In — TRUSTGRID" },
      { name: "description", content: "Sign in to your TRUSTGRID Student Portal account." },
    ],
  }),
  component: () => <Navigate to="/student/login" replace />,
});
