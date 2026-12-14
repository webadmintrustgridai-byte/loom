import { createFileRoute } from "@tanstack/react-router";
import { StudentCheckIn } from "../components/student-checkin";

export const Route = createFileRoute("/student/signup")({
  head: () => ({
    meta: [
      { title: "Student Check-In — TRUSTGRID Portal" },
      { name: "description", content: "Enter your basic student details to start recording." },
    ],
  }),
  component: StudentCheckIn,
});
