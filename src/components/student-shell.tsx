import type { ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Bell,
  FileVideo2,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Upload,
  UserCircle2,
} from "lucide-react";
import { useStudentStore } from "../lib/student-store";
import { Logo } from "./logo";
import { MobileMenu, NotificationBell, SkipLink } from "./shell-parts";

export function StudentShell({ children }: { children: ReactNode }) {
  const { user, logout, unreadCount, reuploadRequests, notifications, markNotificationRead } =
    useStudentStore();
  const navigate = useNavigate();

  const navItems = [
    {
      to: "/student/dashboard",
      label: "Dashboard",
      shortLabel: "Home",
      icon: LayoutDashboard,
      badge: 0,
    },
    {
      to: "/student/upload",
      label: "Upload Video",
      shortLabel: "Upload",
      icon: Upload,
      badge: 0,
    },
    {
      to: "/student/submissions",
      label: "My Submissions",
      shortLabel: "Videos",
      icon: FileVideo2,
      badge: reuploadRequests.length,
    },
    {
      to: "/student/notifications",
      label: "Notifications",
      shortLabel: "Alerts",
      icon: Bell,
      badge: unreadCount,
    },
    {
      to: "/student/profile",
      label: "My Profile",
      shortLabel: "Profile",
      icon: UserCircle2,
      badge: 0,
    },
  ] as const;

  const handleLogout = async () => {
    if (await logout()) await navigate({ to: "/student/login" });
  };

  const renderLinks = (onNavigate?: () => void) =>
    navItems.map((item) => {
      const Icon = item.icon;
      return (
        <Link
          key={item.to}
          to={item.to}
          {...(onNavigate ? { onClick: onNavigate } : {})}
          className="group flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 aria-[current=page]:bg-indigo-600 aria-[current=page]:text-white"
        >
          <span className="flex items-center gap-2.5">
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {item.label}
          </span>
          {item.badge > 0 && (
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-800">
              {item.badge}
            </span>
          )}
        </Link>
      );
    });

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <SkipLink />
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <MobileMenu title="DeepMind – Video Assessment">
              {(close) => (
                <nav aria-label="Main" className="space-y-1">
                  {renderLinks(close)}
                </nav>
              )}
            </MobileMenu>
            <Link to="/student/dashboard" className="flex min-w-0 items-center gap-2.5">
              <Logo asLink={false} />
              <span className="leading-tight">
                <span className="block text-sm font-bold tracking-tight text-slate-900">
                  TRUSTGRID.AI
                </span>
                <span className="block text-[11px] font-medium text-indigo-700 truncate max-w-[160px] sm:max-w-none">
                  DeepMind – Video Assessment
                </span>
              </span>
            </Link>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {reuploadRequests.length > 0 && (
              <Link
                to="/student/submissions"
                className="hidden items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 md:inline-flex"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {reuploadRequests.length} re-upload requested
              </Link>
            )}
            <NotificationBell
              notifications={notifications}
              unreadCount={unreadCount}
              onOpen={(notification) => {
                void markNotificationRead(notification.id);
                void navigate(
                  notification.submissionId
                    ? {
                        to: "/student/submissions/$submissionId",
                        params: { submissionId: notification.submissionId },
                      }
                    : { to: "/student/notifications" },
                );
              }}
              viewAll={(close) => (
                <Link
                  to="/student/notifications"
                  onClick={close}
                  className="text-xs font-semibold text-indigo-700 hover:underline"
                >
                  View all
                </Link>
              )}
            />
            <div className="hidden items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 sm:flex">
              <span
                aria-hidden="true"
                className="grid h-7 w-7 place-items-center rounded-full bg-indigo-600 text-xs font-bold text-white"
              >
                {Array.from(user?.name ?? "S")[0]?.toUpperCase()}
              </span>
              <span className="max-w-36 truncate text-xs font-semibold text-slate-900">
                {user?.name}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-800"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-6 px-4 py-6 pb-24 sm:px-6 lg:pb-8">
        <aside className="hidden w-60 shrink-0 lg:block">
          <nav
            aria-label="Main"
            className="sticky top-24 space-y-1 rounded-2xl border border-slate-200 bg-white p-2.5"
          >
            {renderLinks()}
          </nav>
        </aside>
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>
      </div>

      <nav
        aria-label="Quick links"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <div className="grid grid-cols-5">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="relative flex min-h-14 flex-col items-center justify-center text-[11px] font-medium text-slate-600 aria-[current=page]:text-indigo-700"
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="mt-0.5">{item.shortLabel}</span>
                {item.badge > 0 && (
                  <span className="absolute right-1/4 top-1.5 h-2 w-2 rounded-full bg-rose-600">
                    <span className="sr-only">{item.badge} new</span>
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
