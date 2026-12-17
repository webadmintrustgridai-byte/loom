import { createFileRoute } from "@tanstack/react-router";
import { AdminSignIn } from "../components/admin-sign-in";

export const Route = createFileRoute("/admin/login")({
  head: () => ({
    meta: [
      { title: "Staff Sign In — TRUSTGRID" },
      { name: "description", content: "For reviewers and administrators only." },
    ],
  }),
  component: AdminSignIn,
});
