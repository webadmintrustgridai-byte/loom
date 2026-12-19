import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/student-store", () => ({
  isDelivered: () => false,
  useStudentStore: () => ({
    user: {
      id: "usr-pooja",
      name: "Pooja",
      email: "poojasri.trustgrid@gmail.com",
      phone: "7530044868",
      applicationNumber: "STU-POOJA01",
    },
    submissions: [],
    assignments: [
      { id: "assignment-1" },
      { id: "assignment-2" },
      { id: "assignment-3" },
      { id: "assignment-4" },
      { id: "assignment-5" },
    ],
    updateProfile: vi.fn(),
  }),
}));

import { Route } from "@/routes/student.profile";

describe("Student profile page", () => {
  it("renders profile details without the Change password section", () => {
    const StudentProfilePage = Route.options.component!;
    render(<StudentProfilePage />);

    expect(screen.getByRole("heading", { name: "Student Profile" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("poojasri.trustgrid@gmail.com")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Pooja")).toBeInTheDocument();
    expect(screen.getByDisplayValue("7530044868")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save profile" })).toBeInTheDocument();

    expect(screen.queryByRole("heading", { name: "Change password" })).not.toBeInTheDocument();
    expect(
      screen.queryByText("This signs you out on every other device."),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Current password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/New password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Confirm new password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save new password" })).not.toBeInTheDocument();
  });
});
