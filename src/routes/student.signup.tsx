import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/student/signup")({
  head: () => ({
    meta: [
      { title: "Candidate Sign In — DeepMind – Video Assessment | TRUSTGRID.AI" },
      { name: "description", content: "Sign in to your secure student account." },
    ],
  }),
  component: () => <Navigate to="/student/login" replace />,
});
