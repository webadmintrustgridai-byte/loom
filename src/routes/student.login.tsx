import { createFileRoute } from "@tanstack/react-router";
import { StudentPortalAuth } from "../components/student-portal-auth";

export const Route = createFileRoute("/student/login")({
  head: () => ({
    meta: [
      { title: "Student Sign In — TRUSTGRID Portal" },
      { name: "description", content: "Sign in to your secure student account." },
    ],
  }),
  component: () => <StudentPortalAuth initialMode="login" />,
});
