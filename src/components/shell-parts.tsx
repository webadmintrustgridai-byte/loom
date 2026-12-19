import { useState, type ReactNode } from "react";
import { Bell, Menu } from "lucide-react";
import { cn } from "../lib/utils";
import type { PortalNotification } from "../lib/use-notifications";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "./ui/sheet";

/** First stop for keyboard users: jumps past the navigation. */
export function SkipLink() {
  return (
    <a
      href="#main-content"
      className="sr-only z-50 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
    >
      Skip to content
    </a>
  );
}

export function NotificationBell({
  notifications,
  unreadCount,
  onOpen,
  viewAll,
}: {
  notifications: PortalNotification[];
  unreadCount: number;
  onOpen: (notification: PortalNotification) => void;
  /** Link to the full list; receives a function that closes the menu. */
  viewAll: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-700 px-1 text-[11px] font-bold text-white"
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] rounded-2xl p-3">
        <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
          <h2 className="text-xs font-bold text-slate-700">Recent notifications</h2>
          {viewAll(() => setOpen(false))}
        </div>
        {notifications.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-600">No notifications yet.</p>
        ) : (
          <ul className="max-h-72 space-y-1.5 overflow-y-auto">
            {notifications.slice(0, 5).map((notification) => (
              <li key={notification.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpen(notification);
                  }}
                  className={cn(
                    "w-full rounded-xl p-2.5 text-left hover:bg-slate-50",
                    !notification.read && "bg-indigo-50 hover:bg-indigo-100",
                  )}
                >
                  <span className="block text-xs font-semibold text-slate-900">
                    {!notification.read && <span className="sr-only">Unread: </span>}
                    {notification.title}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[11px] text-slate-600">
                    {notification.message}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Navigation drawer for small screens. Closes with Escape and returns focus to its button. */
export function MobileMenu({
  title,
  dark = false,
  children,
}: {
  title: string;
  dark?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label="Open navigation menu"
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 lg:hidden"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </SheetTrigger>
      <SheetContent
        side="left"
        className={cn(
          "flex w-72 flex-col overflow-y-auto p-4",
          dark && "border-slate-800 bg-slate-950 text-white",
        )}
      >
        <SheetTitle className={cn("text-sm font-bold", dark && "text-white")}>{title}</SheetTitle>
        <SheetDescription className="sr-only">Pages in this portal</SheetDescription>
        {children(() => setOpen(false))}
      </SheetContent>
    </Sheet>
  );
}
