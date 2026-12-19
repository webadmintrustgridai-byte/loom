import type { ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  Bell,
  ClipboardCheck,
  Database,
  FileBarChart2,
  Globe,
  LayoutGrid,
  LogOut,
  Users,
} from "lucide-react";
import { useAdminStore } from "../lib/admin-store";
import { MobileMenu, NotificationBell, SkipLink } from "./shell-parts";

const NAV_ITEMS = [
  { to: "/admin/dashboard", label: "Overview", icon: LayoutGrid, superOnly: false },
  { to: "/admin/reviews", label: "Review Queue", icon: ClipboardCheck, superOnly: false },
  { to: "/admin/analytics", label: "Analytics", icon: BarChart3, superOnly: false },
  { to: "/admin/reports", label: "Daily Reports", icon: FileBarChart2, superOnly: false },
  { to: "/admin/cms-pages", label: "CMS Pages", icon: Globe, superOnly: false },
  { to: "/admin/cms", label: "CMS & Sheets", icon: Database, superOnly: true },
  { to: "/admin/users", label: "Users & Roles", icon: Users, superOnly: true },
  { to: "/admin/audit-logs", label: "Audit Logs", icon: Activity, superOnly: false },
  { to: "/admin/notifications", label: "Alerts", icon: Bell, superOnly: false },
] as const;

export function AdminShell({ children }: { children: ReactNode }) {
  const { user, isSuperAdmin, logout, notifications, unreadCount, markNotificationRead } =
    useAdminStore();
  const navigate = useNavigate();

  const handleLogout = async () => {
    if (await logout()) await navigate({ to: "/admin/login" });
  };

  const sidebar = (onNavigate?: () => void) => (
    <>
      <nav aria-label="Main" className="flex-1 space-y-1">
        {NAV_ITEMS.filter((item) => !item.superOnly || isSuperAdmin).map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              {...(onNavigate ? { onClick: onNavigate } : {})}
              className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-900 hover:text-white aria-[current=page]:bg-indigo-600 aria-[current=page]:text-white"
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {item.label}
              </span>
              {item.to === "/admin/notifications" && unreadCount > 0 && (
                <span className="rounded-full bg-rose-700 px-2 py-0.5 text-[11px] font-bold text-white">
                  {unreadCount}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="space-y-3 border-t border-slate-800 pt-4">
        <div className="rounded-xl bg-slate-900 p-3">
          <p className="truncate text-xs font-bold text-white">{user?.name}</p>
          <p className="truncate text-[11px] text-slate-400">{user?.email}</p>
          <p className="mt-1 text-[11px] font-semibold text-indigo-300">
            {isSuperAdmin ? "Super Admin" : "Reviewer"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 py-2.5 text-xs font-semibold text-slate-200 hover:bg-rose-950 hover:text-rose-100"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <SkipLink />
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-4 overflow-y-auto bg-slate-950 p-3 text-slate-100 lg:flex">
        <div className="flex items-center gap-3 px-2 pt-2">
          <img
            src="/trustgrid-logo.png"
            alt="TRUSTGRID.AI"
            className="h-9 w-auto shrink-0 rounded-lg bg-white p-1 object-contain"
          />
          <div className="leading-tight min-w-0">
            <p className="text-sm font-bold tracking-tight text-white">TRUSTGRID.AI</p>
            <p className="text-[11px] font-medium text-indigo-300 truncate">
              DeepMind – Video Assessment
            </p>
          </div>
        </div>
        {sidebar()}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <MobileMenu title="DeepMind – Video Assessment" dark>
              {(close) => sidebar(close)}
            </MobileMenu>
            <img
              src="/trustgrid-logo.png"
              alt="TRUSTGRID.AI"
              className="h-7 w-auto shrink-0 object-contain lg:hidden"
            />
            <p className="truncate text-xs font-semibold text-slate-600">
              DeepMind – Video Assessment · {isSuperAdmin ? "Admin Console" : "Reviewer"}
            </p>
          </div>
          <NotificationBell
            notifications={notifications}
            unreadCount={unreadCount}
            onOpen={(notification) => {
              void markNotificationRead(notification.id);
              void navigate(
                notification.submissionId
                  ? {
                      to: "/admin/reviews/$submissionId",
                      params: { submissionId: notification.submissionId },
                    }
                  : { to: "/admin/notifications" },
              );
            }}
            viewAll={(close) => (
              <Link
                to="/admin/notifications"
                onClick={close}
                className="text-xs font-semibold text-indigo-700 hover:underline"
              >
                View all
              </Link>
            )}
          />
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] flex-1 p-4 outline-none sm:p-6 lg:p-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
