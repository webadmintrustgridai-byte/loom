import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Home,
  Compass,
  Video,
  Share2,
  Star,
  Settings,
  Menu,
  X,
  Circle,
  Bell,
  ShieldAlert,
  Users,
  Clapperboard,
  Server,
  KeyRound,
  FileText,
  Sparkles,
  ChevronDown,
  User as UserIcon,
  Edit3,
  LogOut,
  Building2,
  Phone,
  Briefcase,
  Mail,
  Check,
  Loader2,
  Folder,
  Combine,
  Scissors,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Logo } from "./logo";
import { useVideos } from "@/lib/video-store";

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (r) => r.location.pathname });
  const nav = useNavigate();
  const { user, notifications, logoutUser, updateProfile } = useVideos();

  // Top-right profile dropdown & modals
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileModalMode, setProfileModalMode] = useState<"view" | "edit" | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editOrg, setEditOrg] = useState("");
  const [editDesignation, setEditDesignation] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileStatusMsg, setProfileStatusMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const openProfileModal = (mode: "view" | "edit") => {
    setProfileMenuOpen(false);
    setEditName(user?.name || "");
    setEditPhone(user?.phone || "");
    setEditOrg(user?.organization || "");
    setEditDesignation(user?.designation || user?.title || "");
    setProfileStatusMsg(null);
    setProfileModalMode(mode);
  };

  const handleSaveProfileModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) return;
    setSavingProfile(true);
    setProfileStatusMsg(null);
    const res = await updateProfile({
      name: editName.trim(),
      phone: editPhone.trim(),
      organization: editOrg.trim(),
      designation: editDesignation.trim(),
      title: editDesignation.trim(),
    });
    setSavingProfile(false);
    if (!res.success) {
      setProfileStatusMsg({ type: "error", text: res.error || "Failed to update profile." });
      return;
    }
    setProfileStatusMsg({
      type: "success",
      text: "Profile updated and synced successfully.",
    });
    setTimeout(() => {
      setProfileModalMode(null);
    }, 800);
  };

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await logoutUser();
    nav({ to: "/login" });
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const currentRole = user?.role || "creator";

  const primaryNav = [
    {
      to: "/dashboard",
      label: "Dashboard",
      icon: Home,
      roles: ["super_admin", "org_admin", "admin", "creator", "moderator", "viewer"],
    },
    {
      to: "/record",
      label: "Recorder Studio",
      icon: Circle,
      roles: ["super_admin", "org_admin", "admin", "creator"],
      badge: "Live",
    },
    {
      to: "/videos",
      label: "My Videos (CMS)",
      icon: Video,
      roles: ["super_admin", "org_admin", "admin", "creator"],
    },
    {
      to: "/shared",
      label: "Shared Videos",
      icon: Share2,
      roles: ["super_admin", "org_admin", "admin", "creator", "moderator", "viewer"],
    },
    {
      to: "/favorites",
      label: "Favorites",
      icon: Star,
      roles: ["super_admin", "org_admin", "admin", "creator", "moderator", "viewer"],
    },
  ];

  const adminNav = [
    {
      to: "/admin/videos",
      label: "Super Admin Videos",
      icon: Clapperboard,
      roles: ["super_admin", "org_admin", "admin"],
    },
    {
      to: "/admin/users",
      label: "Registered Users",
      icon: Users,
      roles: ["super_admin", "admin"],
    },
  ];

  const availablePrimary = primaryNav.filter((item) => item.roles.includes(currentRole));
  const availableAdmin = adminNav.filter((item) => item.roles.includes(currentRole));

  const sidebar = (
    <div className="flex h-full flex-col gap-5 p-4 overflow-y-auto">
      <div className="flex items-center justify-between px-2">
        <Logo showInternship />
        <button
          className="btn btn-ghost p-2 lg:hidden"
          onClick={() => setOpen(false)}
          aria-label="Close menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {(currentRole === "super_admin" ||
        currentRole === "org_admin" ||
        currentRole === "admin" ||
        currentRole === "creator") && (
        <Link
          to="/record"
          onClick={() => setOpen(false)}
          className="btn btn-primary w-full shadow-glow py-2.5 font-semibold text-sm"
        >
          <Circle className="h-4 w-4 fill-current animate-pulse text-recording" />
          <span>New recording</span>
        </Link>
      )}

      {/* Main Navigation */}
      <div className="space-y-1">
        <p className="px-3 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">
          Studio & Portal
        </p>
        <nav className="flex flex-col gap-0.5">
          {availablePrimary.map((n) => {
            const active =
              path === n.to ||
              (n.to === "/videos" && (path === "/videos" || path.startsWith("/videos/")));
            return (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setOpen(false)}
                className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-accent text-accent-foreground font-semibold shadow-sm"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <div className="flex items-center gap-3">
                  <n.icon className={`h-4 w-4 ${active ? "text-primary" : ""}`} />
                  <span>{n.label}</span>
                </div>
                {n.count && n.count > 0 ? (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground">
                    {n.count}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Admin / Moderator Navigation */}
      {availableAdmin.length > 0 && (
        <div className="space-y-1 pt-2 border-t">
          <div className="flex items-center justify-between px-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">
              Platform Administration
            </p>
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
              {currentRole.toUpperCase()}
            </span>
          </div>
          <nav className="flex flex-col gap-0.5">
            {availableAdmin.map((n) => {
              const active = path === n.to || path.startsWith(`${n.to}/`);
              return (
                <Link
                  key={n.to}
                  to={n.to}
                  onClick={() => setOpen(false)}
                  className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-accent text-accent-foreground font-semibold shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <n.icon className={`h-4 w-4 ${active ? "text-primary" : ""}`} />
                    <span>{n.label}</span>
                  </div>
                  {n.badge && (
                    <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {n.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>
      )}

      {/* Account / Settings Navigation */}
      <div className="space-y-1 pt-2 border-t">
        <Link
          to="/settings"
          onClick={() => setOpen(false)}
          className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
            path === "/settings"
              ? "bg-accent text-accent-foreground font-semibold shadow-sm"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          }`}
        >
          <Settings className={`h-4 w-4 ${path === "/settings" ? "text-primary" : ""}`} />
          <span>Settings</span>
        </Link>
      </div>

      {/* Interactive Role Switcher & User Profile Card */}
      <div className="mt-auto space-y-2 pt-2 border-t">
        <div className="relative rounded-2xl border bg-card/60 p-3 shadow-card">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-gradient text-sm font-bold text-primary-foreground shadow-sm">
                {user?.name?.[0] ?? "U"}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold">{user?.name ?? "Guest User"}</p>
                <p className="truncate text-[11px] text-muted-foreground">{user?.email}</p>
              </div>
            </div>
            <span className="rounded-lg border px-2 py-1 text-[11px] font-semibold capitalize text-muted-foreground">
              {currentRole.replace("_", " ")}
            </span>
          </div>
        </div>

        {/* Demo Mode Notice */}
        <div className="rounded-xl bg-primary/5 p-2.5 text-center border border-primary/10">
          <p className="text-[10px] font-medium text-muted-foreground">
            <Sparkles className="inline h-3 w-3 text-primary mr-1 -mt-0.5" />
            Frontend UI Prototype · In-Memory Mode
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-muted/40 font-sans">
      {/* Desktop Sticky Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r bg-background lg:block shadow-sm">
        {sidebar}
      </aside>

      {/* Mobile Drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-xs transition-opacity"
            onClick={() => setOpen(false)}
          />
          <aside className="relative h-full w-72 bg-background shadow-2xl animate-in slide-in-from-left duration-200">
            {sidebar}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Application Header (Desktop & Mobile) with Top-Right Profile Dropdown */}
        <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b bg-background/95 backdrop-blur-md px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              className="btn btn-ghost p-2 lg:hidden"
              onClick={() => setOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden">
              <Logo showInternship />
            </div>
            <div className="hidden lg:flex items-center gap-2.5 text-xs text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="font-bold text-foreground tracking-tight">TRUSTGRID</span>
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                AI SDE/FDE Internship 2028 G3
              </span>
              <span>·</span>
              <span className="capitalize font-medium text-primary">Role: {currentRole}</span>
            </div>
          </div>

          {/* Top-Right Actions & Profile Dropdown */}
          <div className="flex items-center gap-2.5">
            <Link
              to="/notifications"
              className="btn btn-ghost p-2 relative"
              aria-label="Notifications"
            >
              <Bell className="h-4.5 w-4.5" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-primary" />
              )}
            </Link>

            {user ? (
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2.5 rounded-full border bg-card py-1 pl-1.5 pr-3 text-left shadow-xs hover:border-primary/50 transition"
                >
                  <div className="grid h-7 w-7 place-items-center rounded-full bg-brand-gradient text-xs font-bold text-primary-foreground">
                    {user.name?.[0]?.toUpperCase() ?? "U"}
                  </div>
                  <div className="hidden sm:block leading-tight max-w-[140px]">
                    <p className="truncate text-xs font-bold text-foreground">{user.name}</p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {user.designation || user.title || currentRole}
                    </p>
                  </div>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-64 rounded-2xl border bg-card p-2 shadow-2xl animate-in fade-in zoom-in-95 duration-150 z-50"
                  >
                    <div className="px-3 py-2.5 border-b mb-1">
                      <p className="text-xs font-bold text-foreground truncate">{user.name}</p>
                      <p className="text-[11px] text-muted-foreground truncate">{user.email}</p>
                      {(user.organization || user.designation) && (
                        <p className="text-[10px] text-primary font-semibold truncate mt-0.5">
                          {[user.designation, user.organization].filter(Boolean).join(" · ")}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => openProfileModal("view")}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
                    >
                      <UserIcon className="h-4 w-4 text-primary" />
                      <span>Profile Information</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => openProfileModal("edit")}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
                    >
                      <Edit3 className="h-4 w-4 text-primary" />
                      <span>Edit Profile</span>
                    </button>

                    <Link
                      to="/videos"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
                    >
                      <Video className="h-4 w-4 text-primary" />
                      <span>My Videos</span>
                    </Link>

                    <Link
                      to="/settings"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-foreground hover:bg-muted transition"
                    >
                      <Settings className="h-4 w-4 text-primary" />
                      <span>Account Settings</span>
                    </Link>

                    <div className="my-1 border-t" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 transition"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>Logout</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link to="/login" className="btn btn-primary py-1.5 px-3 text-xs font-bold">
                Log in
              </Link>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>

      {/* Profile Information & Edit Profile Modal */}
      {profileModalMode && user && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-xs"
            onClick={() => !savingProfile && setProfileModalMode(null)}
          />
          <div className="relative w-full max-w-md rounded-3xl border bg-card p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 place-items-center rounded-2xl bg-brand-gradient text-base font-bold text-primary-foreground shadow-sm">
                  {user.name?.[0]?.toUpperCase() ?? "U"}
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    {profileModalMode === "view" ? "Profile Information" : "Edit Profile"}
                  </h3>
                  <p className="text-[11px] text-muted-foreground capitalize">Role: {user.role}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalMode(null)}
                className="btn btn-ghost p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {profileModalMode === "view" ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                  <UserIcon className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase">
                      Full Name
                    </p>
                    <p className="font-bold text-foreground">{user.name}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                  <Mail className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase">
                      Email ID
                    </p>
                    <p className="font-bold text-foreground">{user.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                  <Phone className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase">
                      Phone Number
                    </p>
                    <p className="font-bold text-foreground">{user.phone || "Not provided"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                  <Building2 className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase">
                      Organization
                    </p>
                    <p className="font-bold text-foreground">
                      {user.organization || "TRUSTGRID Workspace"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                  <Briefcase className="h-4 w-4 text-primary shrink-0" />
                  <div>
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase">
                      Designation
                    </p>
                    <p className="font-bold text-foreground">
                      {user.designation || user.title || "Member"}
                    </p>
                  </div>
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setProfileModalMode("edit")}
                    className="btn btn-primary flex-1 text-xs font-bold"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => setProfileModalMode(null)}
                    className="btn btn-outline flex-1 text-xs"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveProfileModal} className="space-y-3">
                <label className="block space-y-1 text-xs font-semibold">
                  <span>Full Name *</span>
                  <input
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="input-field text-xs"
                    disabled={savingProfile}
                  />
                </label>

                <label className="block space-y-1 text-xs font-semibold">
                  <span>Phone Number</span>
                  <input
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="input-field text-xs"
                    placeholder="+1 555 234 5678"
                    disabled={savingProfile}
                  />
                </label>

                <label className="block space-y-1 text-xs font-semibold">
                  <span>Organization</span>
                  <input
                    value={editOrg}
                    onChange={(e) => setEditOrg(e.target.value)}
                    className="input-field text-xs"
                    placeholder="Organization name"
                    disabled={savingProfile}
                  />
                </label>

                <label className="block space-y-1 text-xs font-semibold">
                  <span>Designation</span>
                  <input
                    value={editDesignation}
                    onChange={(e) => setEditDesignation(e.target.value)}
                    className="input-field text-xs"
                    placeholder="Job title / designation"
                    disabled={savingProfile}
                  />
                </label>

                {profileStatusMsg && (
                  <div
                    className={`rounded-xl border p-2.5 text-xs font-semibold ${
                      profileStatusMsg.type === "success"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                        : "border-destructive/40 bg-destructive/10 text-destructive"
                    }`}
                  >
                    {profileStatusMsg.text}
                  </div>
                )}

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={() => setProfileModalMode(null)}
                    className="btn btn-outline flex-1 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile || !editName.trim()}
                    className="btn btn-primary flex-1 text-xs font-bold"
                  >
                    {savingProfile ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…
                      </>
                    ) : (
                      <>
                        <Check className="h-3.5 w-3.5" /> Save Changes
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
