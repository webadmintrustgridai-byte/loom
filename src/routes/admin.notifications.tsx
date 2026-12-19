import { Link, createFileRoute } from "@tanstack/react-router";
import { Bell, CheckCheck, ExternalLink } from "lucide-react";
import { useAdminStore } from "../lib/admin-store";

export const Route = createFileRoute("/admin/notifications")({
  head: () => ({
    meta: [{ title: "Alerts Center — TRUSTGRID Admin" }],
  }),
  component: AdminNotificationsPage,
});

function AdminNotificationsPage() {
  const { notifications, unreadCount, markNotificationRead, markAllNotificationsRead } =
    useAdminStore();

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Operations Alerts Center
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Automatic notifications for student video submissions, CMS links, and daily reports.
          </p>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void markAllNotificationsRead()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <CheckCheck className="h-4 w-4" />
            Mark all as read ({unreadCount})
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-12 text-center">
          <Bell className="mx-auto h-8 w-8 text-slate-600" />
          <p className="mt-3 text-sm font-bold text-slate-900">No alerts yet</p>
        </div>
      ) : (
        <div className="space-y-3">
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`rounded-2xl border p-4 ${
                n.read ? "border-slate-200 bg-white" : "border-indigo-200 bg-indigo-50/50"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{n.title}</h2>
                  <p className="mt-1 text-xs text-slate-700">{n.message}</p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {n.cmsUrl && (
                    <a
                      href={n.cmsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      CMS Link
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {n.submissionId && (
                    <Link
                      to="/admin/reviews/$submissionId"
                      params={{ submissionId: n.submissionId }}
                      onClick={() => void markNotificationRead(n.id)}
                      className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Inspect Submission
                    </Link>
                  )}
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(n.id)}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
