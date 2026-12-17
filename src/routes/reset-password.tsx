import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Notice } from "@/components/feedback";
import { Logo } from "@/components/logo";
import { PasswordForm } from "@/components/password-form";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Choose a New Password — TRUSTGRID" },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const [resetCredential, setResetCredential] = useState<{
    field: "token" | "accessToken";
    value: string;
  } | null>(null);
  const [linkChecked, setLinkChecked] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = params.get("access_token");
    const localToken = params.get("token");
    if (params.get("type") === "recovery" && accessToken) {
      setResetCredential({ field: "accessToken", value: accessToken });
    } else if (localToken) {
      setResetCredential({ field: "token", value: localToken });
    }
    setLinkChecked(true);
    // Keep the one-time link out of the address bar and browser history.
    if (accessToken || localToken) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <Logo asLink={false} />
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Choose a new password</h1>
        {done ? (
          <>
            <Notice tone="success">Your password has been changed.</Notice>
            <div className="flex flex-wrap gap-4 text-sm font-semibold text-indigo-700">
              <Link to="/student/login" className="hover:underline">
                Sign in as a student
              </Link>
              <Link to="/admin/login" className="hover:underline">
                Sign in as staff
              </Link>
            </div>
          </>
        ) : linkChecked && !resetCredential ? (
          <>
            <Notice>This link is incomplete. Open the link from your email again.</Notice>
            <Link
              to="/forgot-password"
              className="text-sm font-semibold text-indigo-700 hover:underline"
            >
              Request a new link
            </Link>
          </>
        ) : (
          resetCredential && (
            <PasswordForm
              endpoint="/api/auth/password/reset"
              extraFields={{ [resetCredential.field]: resetCredential.value }}
              onSuccess={() => setDone(true)}
            />
          )
        )}
      </div>
    </main>
  );
}
