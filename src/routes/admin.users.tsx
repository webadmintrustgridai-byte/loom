import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ShieldAlert, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { useAdminStore } from "../lib/admin-store";
import { apiFetch } from "../lib/csrf-fetch";

export const Route = createFileRoute("/admin/users")({
  head: () => ({
    meta: [{ title: "User & Role Management — TRUSTGRID Super Admin" }],
  }),
  component: AdminUsersPage,
});

type ManagedUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  applicationNumber?: string;
  portalRole: "student" | "reviewer" | "super_admin";
  accountStatus: "active" | "suspended";
  createdAt: string;
};

function AdminUsersPage() {
  const { isSuperAdmin } = useAdminStore();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [roleFilter, setRoleFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [applicationNumber, setApplicationNumber] = useState("");
  const [password, setPassword] = useState("");
  const [newRole, setNewRole] = useState<"reviewer" | "super_admin" | "student">("reviewer");
  const [creating, setCreating] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadUsers = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/admin/users", { credentials: "include" });
      if (res.ok) {
        const data = (await res.json()) as { users?: ManagedUser[] };
        setUsers(data.users || []);
      }
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-3xl border border-amber-200 bg-amber-50 p-8 text-center space-y-2">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
        <h1 className="text-lg font-bold text-slate-900">Super Admin Access Required</h1>
        <p className="text-xs text-slate-600">
          User &amp; RBAC provisioning is restricted exclusively to Super Administrators.
        </p>
      </div>
    );
  }

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          phone,
          applicationNumber: applicationNumber || undefined,
          password,
          role: newRole,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!res.ok || !data.success) {
        toast.error(data.error || "Could not create user.");
        return;
      }
      toast.success(`Created ${newRole} account for ${email}.`);
      setName("");
      setEmail("");
      setPhone("");
      setApplicationNumber("");
      setPassword("");
      await loadUsers();
    } finally {
      setCreating(false);
    }
  };

  const patchUser = async (
    id: string,
    patch: {
      role?: "student" | "reviewer" | "super_admin";
      accountStatus?: "active" | "suspended";
    },
  ) => {
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      toast.success("Account updated.");
      await loadUsers();
    } else {
      toast.error("Failed to update user account.");
    }
  };

  const removeUser = async (user: ManagedUser) => {
    if (!window.confirm(`Remove user "${user.name}" (${user.email})?`)) return;
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(user.id)}`, {
      method: "DELETE",
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
    };
    if (res.ok && data.success) {
      toast.success(`Removed ${user.email}.`);
      await loadUsers();
    } else {
      toast.error(data.error || "Failed to remove user.");
    }
  };

  const clearNonAdminUsers = async () => {
    if (
      !window.confirm(
        "Remove all registered and existing non-admin users (Students & Reviewers) while keeping your Super Admin account?",
      )
    ) {
      return;
    }
    setClearing(true);
    try {
      const res = await apiFetch("/api/admin/users/clear-non-admin", {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        removedCount?: number;
        sheetsSync?: { synced?: boolean };
        error?: string;
      };
      if (res.ok && data.success) {
        const sheetsMsg = data.sheetsSync?.synced ? " and synced to Google Sheets" : "";
        toast.success(`Removed ${data.removedCount ?? 0} non-admin users${sheetsMsg}.`);
        await loadUsers();
      } else {
        toast.error(data.error || "Failed to clear users.");
      }
    } finally {
      setClearing(false);
    }
  };

  const filtered = users.filter((u) => roleFilter === "all" || u.portalRole === roleFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Users &amp; RBAC Management
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Provision Reviewer, Super Admin, and Student accounts and enforce access policies.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void clearNonAdminUsers()}
          disabled={clearing || users.every((u) => u.portalRole === "super_admin")}
          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {clearing ? "Removing..." : "Remove Non-Admin Users"}
        </button>
      </div>

      {/* Create Staff / Student Form */}
      <form
        onSubmit={handleCreateUser}
        className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <UserPlus className="h-4 w-4 text-indigo-600" />
          Provision New Account
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          <input
            type="text"
            required
            placeholder="Full Name *"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5"
          />
          <input
            type="email"
            required
            placeholder="Email Address *"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5"
          />
          <input
            type="tel"
            placeholder="Phone Number"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5"
          />
          <input
            type="password"
            required
            minLength={8}
            placeholder="Temporary Password (min 8 chars) *"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as "reviewer" | "super_admin" | "student")}
            className="rounded-xl border border-slate-200 px-3 py-2.5 font-semibold"
          >
            <option value="reviewer">Role: Reviewer</option>
            <option value="super_admin">Role: Super Admin</option>
            <option value="student">Role: Student</option>
          </select>
          <input
            type="text"
            placeholder="Application # (students)"
            value={applicationNumber}
            onChange={(e) => setApplicationNumber(e.target.value.toUpperCase())}
            className="rounded-xl border border-slate-200 px-3 py-2.5 uppercase"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {creating ? "Creating..." : "Create Account"}
        </button>
      </form>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {(["all", "student", "reviewer", "super_admin"] as const).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRoleFilter(r)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${
              roleFilter === r
                ? "bg-slate-900 text-white"
                : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            {r === "all" ? `All (${users.length})` : r}
          </button>
        ))}
      </div>

      {/* Users Table */}
      <div className="rounded-3xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3 font-semibold">User</th>
                <th className="px-5 py-3 font-semibold">App # / Phone</th>
                <th className="px-5 py-3 font-semibold">Role</th>
                <th className="px-5 py-3 font-semibold">Status</th>
                <th className="px-5 py-3 font-semibold text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    Loading directory...
                  </td>
                </tr>
              ) : (
                filtered.map((u) => (
                  <tr key={u.id}>
                    <td className="px-5 py-3">
                      <p className="font-semibold text-slate-900">{u.name}</p>
                      <p className="text-[11px] text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-5 py-3 text-slate-600">
                      {u.applicationNumber ? `${u.applicationNumber} · ` : ""}
                      {u.phone || "-"}
                    </td>
                    <td className="px-5 py-3">
                      <select
                        value={u.portalRole}
                        onChange={(e) =>
                          void patchUser(u.id, {
                            role: e.target.value as "student" | "reviewer" | "super_admin",
                          })
                        }
                        className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                      >
                        <option value="student">student</option>
                        <option value="reviewer">reviewer</option>
                        <option value="super_admin">super_admin</option>
                      </select>
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-semibold ${
                          u.accountStatus === "active"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {u.accountStatus}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void patchUser(u.id, {
                              accountStatus: u.accountStatus === "active" ? "suspended" : "active",
                            })
                          }
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {u.accountStatus === "active" ? "Suspend" : "Activate"}
                        </button>
                        {u.portalRole !== "super_admin" && (
                          <button
                            type="button"
                            onClick={() => void removeUser(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
