import { useState, type ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  Bell,
  ClipboardCheck,
  Database,
  FileBarChart2,
  LayoutGrid,
  LogOut,
  Menu,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { useAdminStore } from "../lib/admin-store";

export function AdminShell({ children }: { children: ReactNode }) {
  const { user, isSuperAdmin, logout, notifications, unreadCount, markNotificationRead } =
    useAdminStore();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  const navItems = [
    { to: "/admin/dashboard" as const, label: "Overview", icon: LayoutGrid, superOnly: false },
    {
      to: "/admin/reviews" as const,
      label: "Review Queue",
      icon: ClipboardCheck,
      superOnly: false,
    },
    { to: "/admin/analytics" as const, label: "Analytics", icon: BarChart3, superOnly: false },
    {
      to: "/admin/reports" as const,
      label: "Daily Reports",
      icon: FileBarChart2,
      superOnly: false,
    },
    { to: "/admin/cms" as const, label: "CMS & Sheets DB", icon: Database, superOnly: true },
    { to: "/admin/users" as const, label: "Users & Roles", icon: Users, superOnly: true },
    { to: "/admin/audit-logs" as const, label: "Audit Logs", icon: Activity, superOnly: false },
    { to: "/admin/notifications" as const, label: "Alerts Center", icon: Bell, superOnly: false },
  ].filter((item) => !item.superOnly || isSuperAdmin);

  const handleLogout = async () => {
    await logout();
    await navigate({ to: "/admin/login" });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-950 text-slate-100">
        <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="leading-tight">
            <span className="block text-sm font-bold tracking-tight text-white">
              TRUSTGRID ADMIN
            </span>
            <span className="block text-[11px] font-medium text-indigo-300">
              {isSuperAdmin ? "Super Admin Console" : "Reviewer Workspace"}
            </span>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.to ||
              (item.to !== "/admin/dashboard" && pathname.startsWith(item.to));
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-indigo-600 text-white"
                    : "text-slate-300 hover:bg-slate-900 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.to === "/admin/notifications" && unreadCount > 0 && (
                  <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 space-y-3">
          <div className="rounded-xl bg-slate-900 p-3">
            <p className="text-xs font-bold text-white truncate">{user?.name}</p>
            <p className="text-[11px] text-slate-400 truncate">{user?.email}</p>
            <span className="mt-1.5 inline-block rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-300">
              {user?.portalRole === "super_admin" ? "Super Admin" : "Reviewer"}
            </span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900 py-2 text-xs font-semibold text-slate-300 hover:bg-rose-950 hover:text-rose-200 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 flex w-72 flex-col bg-slate-950 text-white p-4">
            <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
              <span className="text-sm font-bold">TRUSTGRID ADMIN</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="space-y-1 flex-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
                      active ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-900"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 sm:px-6 backdrop-blur">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-700 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="text-xs font-semibold text-slate-500">
              Operations &amp; Assessment Review Portal
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl z-50">
                  <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      Operations Alerts
                    </span>
                    <Link
                      to="/admin/notifications"
                      onClick={() => setBellOpen(false)}
                      className="text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  <div className="space-y-1.5 max-h-72 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500">No alerts yet.</p>
                    ) : (
                      notifications.slice(0, 5).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            await markNotificationRead(n.id);
                            setBellOpen(false);
                            if (n.submissionId) {
                              await navigate({
                                to: "/admin/reviews/$submissionId",
                                params: { submissionId: n.submissionId },
                              });
                            }
                          }}
                          className={`w-full rounded-xl p-2.5 text-left ${
                            n.read ? "bg-white hover:bg-slate-50" : "bg-indigo-50/70"
                          }`}
                        >
                          <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                            {n.message}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
