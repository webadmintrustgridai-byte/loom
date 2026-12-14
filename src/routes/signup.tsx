import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/signup")({
  head: () => ({
    meta: [
      { title: "Student Registration — TRUSTGRID" },
      { name: "description", content: "Create a TRUSTGRID Student Portal account." },
      { property: "og:title", content: "Student Registration — TRUSTGRID" },
      { property: "og:description", content: "Create a TRUSTGRID Student Portal account." },
    ],
  }),
  component: () => <Navigate to="/student/signup" />,
});
