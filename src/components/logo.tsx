import { Link } from "@tanstack/react-router";

type LogoProps = {
  showInternship?: boolean;
  asLink?: boolean;
};

export function Logo({ showInternship = false, asLink = true }: LogoProps) {
  const content = (
    <>
      <img
        src="/trustgrid-logo.png"
        alt="TrustGrid"
        className="h-10 w-auto shrink-0 object-contain"
      />
      {showInternship && (
        <div className="flex flex-col leading-none">
          <span className="mt-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground">
            AI SDE/FDE Internship 2028 G3
          </span>
        </div>
      )}
    </>
  );

  if (!asLink) {
    return (
      <div className="group flex items-center gap-2.5 font-bold tracking-tight">{content}</div>
    );
  }

  return (
    <Link
      to="/student/dashboard"
      className="group flex items-center gap-2.5 font-bold tracking-tight"
    >
      {content}
    </Link>
  );
}
