import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { requestJson } from "./csrf-fetch";

export type PortalNotification = {
  id: string;
  eventType: string;
  title: string;
  message: string;
  submissionId?: string;
  cmsUrl?: string;
  read: boolean;
  createdAt: string;
};

const REFRESH_MS = 60_000;

/**
 * Notifications for the signed-in user. A live stream delivers them at once where the server
 * supports it; a refresh every minute while the page is visible covers everything else.
 */
export function useNotifications(
  basePath: "/api/student" | "/api/admin",
  userId: string | undefined,
  onArrival?: () => void,
) {
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const knownIds = useRef<Set<string> | null>(null);
  const onArrivalRef = useRef(onArrival);
  useEffect(() => {
    onArrivalRef.current = onArrival;
  });

  const announce = useCallback((arrivals: PortalNotification[]) => {
    if (arrivals.length === 0) return;
    const [latest] = arrivals;
    toast.info(latest!.title, {
      description:
        arrivals.length === 1 ? latest!.message : `and ${arrivals.length - 1} more notifications`,
    });
    onArrivalRef.current?.();
  }, []);

  const refresh = useCallback(async () => {
    const result = await requestJson<{ notifications: PortalNotification[] }>(
      `${basePath}/notifications`,
    );
    if (!result.ok) return;
    const list = result.data.notifications;
    const known = knownIds.current;
    knownIds.current = new Set(list.map((item) => item.id));
    setNotifications(list);
    if (known) announce(list.filter((item) => !item.read && !known.has(item.id)));
  }, [announce, basePath]);

  useEffect(() => {
    if (!userId) {
      knownIds.current = null;
      setNotifications([]);
      return;
    }
    void refresh();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);

    let source: EventSource | null = null;
    if (typeof EventSource !== "undefined") {
      source = new EventSource("/api/notifications/stream", { withCredentials: true });
      source.addEventListener("notification", () => void refresh());
    }
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      source?.close();
    };
  }, [refresh, userId]);

  const markRead = useCallback(
    async (id: string) => {
      setNotifications((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
      await requestJson(`${basePath}/notifications/${encodeURIComponent(id)}/read`, {
        method: "POST",
      });
    },
    [basePath],
  );

  const markAllRead = useCallback(async () => {
    setNotifications((list) => list.map((n) => ({ ...n, read: true })));
    const result = await requestJson(`${basePath}/notifications/read-all`, { method: "POST" });
    if (!result.ok) {
      toast.error(result.error);
      void refresh();
    }
  }, [basePath, refresh]);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  return { notifications, unreadCount, refresh, markRead, markAllRead };
}
