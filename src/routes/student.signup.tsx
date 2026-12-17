import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/student/signup")({
  head: () => ({
    meta: [
      { title: "Student Sign In — TRUSTGRID Portal" },
      { name: "description", content: "Sign in to your secure student account." },
    ],
  }),
  component: () => <Navigate to="/student/login" replace />,
});
