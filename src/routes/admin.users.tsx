import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Copy, KeyRound, ShieldAlert, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type Column } from "../components/data-table";
import { ConfirmDialog, EmptyPanel, Notice, type Confirmation } from "../components/feedback";
import { PasswordField, TextField } from "../components/form-field";
import { StatusBadge } from "../components/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { useAdminStore } from "../lib/admin-store";
import { requestJson } from "../lib/csrf-fetch";
import {
  MIN_PASSWORD_LENGTH,
  PASSWORD_RULE,
  validateBirthDate,
  validateEmail,
  validateFullName,
  validatePassword,
  validatePhone,
} from "../lib/validation";

export const Route = createFileRoute("/admin/users")({
  head: () => ({
    meta: [{ title: "Users & Roles — TRUSTGRID Admin" }],
  }),
  component: AdminUsersPage,
});

type Role = "student" | "reviewer" | "super_admin";
type ManagedUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  applicationNumber?: string;
  portalRole: Role;
  accountStatus: "active" | "suspended";
  createdAt: string;
};

const ROLE_LABELS: Record<Role, string> = {
  student: "Student",
  reviewer: "Reviewer",
  super_admin: "Super Admin",
};
const ROLES = Object.keys(ROLE_LABELS) as Role[];

const EMPTY_FORM = {
  name: "",
  email: "",
  phone: "",
  password: "",
  dateOfBirth: "",
  role: "reviewer" as Role,
};

function AdminUsersPage() {
  const { isSuperAdmin } = useAdminStore();
  if (!isSuperAdmin) {
    return (
      <EmptyPanel icon={ShieldAlert} title="Super Admin access required">
        Only Super Admins can manage accounts.
      </EmptyPanel>
    );
  }
  return <UserManagement />;
}

function UserManagement() {
  const { user: me } = useAdminStore();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [resetLink, setResetLink] = useState<{ email: string; link: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await requestJson<{ users: ManagedUser[] }>("/api/admin/users");
    if (result.ok) setUsers(result.data.users);
    setError(result.ok ? null : result.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const columns = useMemo<Column<ManagedUser>[]>(() => {
    const act = async (method: string, path: string, done: string, body?: unknown) => {
      const result = await requestJson(`/api/admin/users/${path}`, {
        method,
        ...(body ? { body } : {}),
      });
      if (!result.ok) {
        toast.error(result.error);
        return false;
      }
      toast.success(done);
      await load();
      return true;
    };
    const createResetLink = async (user: ManagedUser) => {
      const result = await requestJson<{ link: string }>(
        `/api/admin/users/${encodeURIComponent(user.id)}/reset-link`,
        { method: "POST" },
      );
      if (result.ok) setResetLink({ email: user.email, link: result.data.link });
      else toast.error(result.error);
    };

    return [
      {
        id: "name",
        header: "Name",
        required: true,
        value: (user) => user.name,
        cell: (user) => <span className="font-semibold text-slate-900">{user.name}</span>,
      },
      {
        id: "email",
        header: "Email",
        value: (user) => user.email,
        cell: (user) => <span className="break-all">{user.email}</span>,
      },
      {
        id: "phone",
        header: "Phone",
        value: (user) => user.phone,
        cell: (user) => user.phone || "—",
      },
      {
        id: "application",
        header: "Application number",
        value: (user) => user.applicationNumber,
        cell: (user) => <span className="font-mono">{user.applicationNumber || "—"}</span>,
      },
      {
        id: "created",
        header: "Created",
        value: (user) => user.createdAt,
        cell: (user) => new Date(user.createdAt).toLocaleDateString(),
      },
      {
        id: "role",
        header: "Role",
        value: (user) => ROLE_LABELS[user.portalRole],
        cell: (user) => (
          <select
            aria-label={`Role of ${user.name}`}
            value={user.portalRole}
            disabled={user.id === me?.id}
            onChange={(event) => {
              const next = event.target.value as Role;
              setConfirmation({
                title: `Make ${user.name} a ${ROLE_LABELS[next]}?`,
                description:
                  next === "super_admin"
                    ? "They will be able to manage every account, submission and setting."
                    : "Their access changes immediately.",
                confirmLabel: "Change role",
                onConfirm: () =>
                  act("PATCH", encodeURIComponent(user.id), "Role changed.", { role: next }),
              });
            }}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs disabled:bg-slate-100"
          >
            {ROLES.map((option) => (
              <option key={option} value={option}>
                {ROLE_LABELS[option]}
              </option>
            ))}
          </select>
        ),
      },
      {
        id: "status",
        header: "Status",
        value: (user) => user.accountStatus,
        cell: (user) => <StatusBadge status={user.accountStatus} />,
      },
      {
        id: "actions",
        header: "Actions",
        required: true,
        cell: (user) => {
          if (user.id === me?.id) return <span className="text-slate-600">This is you</span>;
          const suspend = user.accountStatus === "active";
          return (
            <div className="flex flex-wrap justify-end gap-1.5 @4xl:justify-start">
              <button
                type="button"
                onClick={() =>
                  setConfirmation({
                    title: `${suspend ? "Suspend" : "Reactivate"} ${user.name}?`,
                    description: suspend
                      ? "They are signed out and cannot sign in until you reactivate them."
                      : "They will be able to sign in again.",
                    confirmLabel: suspend ? "Suspend" : "Reactivate",
                    onConfirm: () =>
                      act(
                        "PATCH",
                        encodeURIComponent(user.id),
                        suspend ? "Account suspended." : "Account reactivated.",
                        { accountStatus: suspend ? "suspended" : "active" },
                      ),
                  })
                }
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                {suspend ? "Suspend" : "Reactivate"}
                <span className="sr-only"> {user.name}</span>
              </button>
              <button
                type="button"
                onClick={() => void createResetLink(user)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                <KeyRound className="h-3 w-3" aria-hidden="true" />
                Reset link
                <span className="sr-only"> for {user.name}</span>
              </button>
              {user.portalRole !== "super_admin" && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmation({
                      title: `Remove ${user.name}?`,
                      description: `This permanently deletes the account ${user.email}. Their submitted videos stay in the review queue. This cannot be undone.`,
                      confirmLabel: "Remove account",
                      onConfirm: () =>
                        act("DELETE", encodeURIComponent(user.id), "Account removed."),
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 font-semibold text-rose-800 hover:bg-rose-50"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Remove
                  <span className="sr-only"> {user.name}</span>
                </button>
              )}
            </div>
          );
        },
      },
    ];
  }, [load, me?.id]);

  const shown = useMemo(
    () =>
      users.filter(
        (user) => (!role || user.portalRole === role) && (!status || user.accountStatus === status),
      ),
    [users, role, status],
  );
  const removable = users.filter((user) => user.portalRole !== "super_admin").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Users and roles</h1>
        <p className="mt-1 text-sm text-slate-600">
          Add staff and students, change what they can do, or remove access.
        </p>
      </div>

      <CreateUserForm onCreated={load} />

      <DataTable
        name="Users"
        columns={columns}
        rows={shown}
        rowKey={(user) => user.id}
        loading={loading}
        error={error}
        onRetry={() => void load()}
        emptyMessage="There are no accounts yet."
        searchPlaceholder="Name, email, phone or application number"
        filtersActive={Boolean(role || status)}
        onReset={() => {
          setRole("");
          setStatus("");
        }}
        initialSort={{ column: "created", direction: "desc" }}
        filters={
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              aria-label="Role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:w-44"
            >
              <option value="">All roles</option>
              {ROLES.map((option) => (
                <option key={option} value={option}>
                  {ROLE_LABELS[option]}
                </option>
              ))}
            </select>
            <select
              aria-label="Account status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:w-44"
            >
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>
        }
      />

      {removable > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-white p-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Remove everyone except admins</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Deletes every student and reviewer account ({removable}) here and in Google Sheets.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setConfirmation({
                title: `Remove ${removable} ${removable === 1 ? "account" : "accounts"}?`,
                description:
                  "Every student and reviewer account is permanently deleted, here and in Google Sheets. Super Admins are kept. This cannot be undone.",
                confirmLabel: `Remove ${removable} ${removable === 1 ? "account" : "accounts"}`,
                onConfirm: async () => {
                  const result = await requestJson<{ removedCount: number }>(
                    "/api/admin/users/clear-non-admin",
                    { method: "POST" },
                  );
                  if (!result.ok) {
                    toast.error(result.error);
                    return false;
                  }
                  toast.success(`Accounts removed: ${result.data.removedCount}.`);
                  await load();
                  return true;
                },
              })
            }
            className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100"
          >
            Remove accounts…
          </button>
        </section>
      )}

      <ConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
      <Dialog open={resetLink !== null} onOpenChange={(open) => !open && setResetLink(null)}>
        <DialogContent className="max-w-lg rounded-2xl">
          <DialogTitle>Password reset link</DialogTitle>
          <DialogDescription>
            Send this link to {resetLink?.email}. It works once and expires in one hour. Anyone who
            has it can set the password, so share it privately.
          </DialogDescription>
          <div className="flex gap-2">
            <input
              readOnly
              aria-label="Password reset link"
              value={resetLink?.link ?? ""}
              onFocus={(event) => event.target.select()}
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() =>
                navigator.clipboard.writeText(resetLink?.link ?? "").then(
                  () => toast.success("Link copied."),
                  () => toast.error("Copying is blocked. Select the link and copy it yourself."),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              Copy
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CreateUserForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const isStudent = form.role === "student";
  const set = (name: keyof typeof EMPTY_FORM) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [name]: event.target.value }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const found = {
      name: validateFullName(form.name).error,
      email: validateEmail(form.email).error,
      phone: isStudent || form.phone.trim() ? validatePhone(form.phone).error : undefined,
      password: isStudent ? undefined : validatePassword(form.password).error,
      dateOfBirth: isStudent ? validateBirthDate(form.dateOfBirth).error : undefined,
    };
    setErrors(found);
    setFormError(null);
    if (Object.values(found).some(Boolean)) return;
    setCreating(true);
    const { password, dateOfBirth, ...common } = form;
    const result = await requestJson("/api/admin/users", {
      method: "POST",
      body: { ...common, ...(isStudent ? { dateOfBirth } : { password }) },
    });
    setCreating(false);
    if (!result.ok) {
      setErrors(result.fieldErrors ?? {});
      setFormError(result.error);
      return;
    }
    toast.success(
      `${ROLE_LABELS[form.role]} account created for ${form.email.trim()}.${
        isStudent ? " The same login works in all the portals." : ""
      }`,
    );
    setForm({ ...EMPTY_FORM, role: form.role });
    await onCreated();
  };

  return (
    <details className="rounded-2xl border border-slate-200 bg-white">
      <summary className="flex cursor-pointer items-center gap-2 rounded-2xl p-4 text-sm font-bold text-slate-900">
        <UserPlus className="h-4 w-4 text-indigo-700" aria-hidden="true" />
        Add an account
      </summary>
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4 border-t border-slate-100 p-4"
        noValidate
      >
        {formError && <Notice>{formError}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block text-xs font-semibold text-slate-700">
            Role
            <select
              value={form.role}
              onChange={set("role")}
              className="mt-1.5 block h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900"
            >
              {ROLES.map((option) => (
                <option key={option} value={option}>
                  {ROLE_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
          <TextField
            label="Full name"
            required
            maxLength={100}
            autoComplete="off"
            value={form.name}
            onChange={set("name")}
            error={errors["name"]}
          />
          <TextField
            label="Email address"
            type="email"
            required
            maxLength={254}
            autoComplete="off"
            value={form.email}
            onChange={set("email")}
            error={errors["email"]}
          />
          <TextField
            label={isStudent ? "Phone number" : "Phone number (optional)"}
            type="tel"
            required={isStudent}
            maxLength={24}
            autoComplete="off"
            value={form.phone}
            onChange={set("phone")}
            error={errors["phone"]}
          />
          {isStudent ? (
            <TextField
              label="Date of birth"
              type="date"
              required
              autoComplete="off"
              value={form.dateOfBirth}
              onChange={set("dateOfBirth")}
              error={errors["dateOfBirth"]}
              hint={`The password is created automatically: ${PASSWORD_RULE}`}
            />
          ) : (
            <PasswordField
              label="Temporary password"
              required
              maxLength={128}
              autoComplete="new-password"
              value={form.password}
              onChange={set("password")}
              error={errors["password"]}
              hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
            />
          )}
        </div>
        <button
          type="submit"
          disabled={creating}
          className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {creating ? "Creating…" : "Create account"}
        </button>
      </form>
    </details>
  );
}
