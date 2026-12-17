import { createFileRoute } from "@tanstack/react-router";
import { StudentPortalAuth } from "../components/student-portal-auth";

export const Route = createFileRoute("/student/login")({
  // Set after a sign-up, to explain how the new password is made.
  validateSearch: (search: Record<string, unknown>): { registered?: boolean } =>
    search["registered"] === true ? { registered: true } : {},
  head: () => ({
    meta: [
      { title: "Student Sign In — TRUSTGRID Portal" },
      { name: "description", content: "Sign in to your secure student account." },
    ],
  }),
  component: () => <StudentPortalAuth initialMode="login" />,
});
