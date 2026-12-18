import { createFileRoute } from "@tanstack/react-router";
import { StudentPortfolioView } from "../components/student-portfolio-view";

export const Route = createFileRoute("/students/$studentId")({
  head: () => ({
    meta: [{ title: "Candidate 5-Video Assessment — DeepMind — TRUSTGRID.AI" }],
  }),
  component: DedicatedStudentPortfolioPage,
});

function DedicatedStudentPortfolioPage() {
  const { studentId } = Route.useParams();
  return <StudentPortfolioView studentId={studentId} standaloneHeader />;
}
