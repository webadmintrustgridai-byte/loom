import { Link } from "@tanstack/react-router";

export function Logo({ showInternship = false }: { showInternship?: boolean }) {
  return (
    <Link
      to="/student/dashboard"
      className="flex items-center gap-2.5 font-bold tracking-tight group"
    >
      <img
        src="/trustgrid-logo.png"
        alt="TrustGrid"
        className="h-10 w-auto shrink-0 object-contain"
      />
      {showInternship && (
        <div className="flex flex-col leading-none">
          <span className="text-[10px] font-semibold tracking-wide text-muted-foreground mt-0.5">
            AI SDE/FDE Internship 2028 G3
          </span>
        </div>
      )}
    </Link>
  );
}
