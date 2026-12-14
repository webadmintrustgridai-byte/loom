import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Student Login — TRUSTGRID" },
      { name: "description", content: "Sign in to your TRUSTGRID Student Portal." },
      { property: "og:title", content: "Student Login — TRUSTGRID" },
      { property: "og:description", content: "Sign in to your TRUSTGRID Student Portal." },
    ],
  }),
  component: () => <Navigate to="/student/login" />,
});
