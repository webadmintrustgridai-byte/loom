import { createFileRoute } from "@tanstack/react-router";
import { StudentPortalAuth } from "../components/student-portal-auth";

export const Route = createFileRoute("/student/signup")({
  head: () => ({
    meta: [
      { title: "Student Registration — TRUSTGRID Portal" },
      { name: "description", content: "Create a secure student account." },
    ],
  }),
  component: () => <StudentPortalAuth initialMode="register" />,
});
