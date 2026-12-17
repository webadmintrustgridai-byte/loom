import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { requestJson, SESSION_EXPIRED_EVENT } from "./csrf-fetch";

type Outcome = {
  ok: boolean;
  /** False when an account was created and the person still has to sign in. */
  signedIn?: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  data?: Record<string, unknown>;
};

/** Signed-in user of one portal, kept in step with the server and with other tabs. */
export function useSession<User extends { id: string }>(authPath: string) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const storageKey = `trustgrid-session:${authPath}`;

  const reload = useCallback(async () => {
    const result = await requestJson<{ user: User | null }>(`${authPath}/me`);
    if (result.ok) setUser(result.data.user);
    // Being offline is not the same as being signed out, so say so instead of showing a login form.
    setLoadError(result.ok ? null : result.error);
    setReady(true);
  }, [authPath]);

  const tellOtherTabs = useCallback(() => {
    try {
      localStorage.setItem(storageKey, String(Date.now()));
    } catch {
      // Storage can be unavailable; other tabs then notice on their next request.
    }
  }, [storageKey]);

  useEffect(() => {
    void reload();
    const onExpired = () => {
      setUser((current) => {
        if (current) toast.error("Your session has ended. Please sign in again.");
        return null;
      });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey) void reload();
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
      window.removeEventListener("storage", onStorage);
    };
  }, [reload, storageKey]);

  const signIn = useCallback(
    async (action: string, body: unknown): Promise<Outcome> => {
      const result = await requestJson<{ user: User | null }>(`${authPath}/${action}`, {
        method: "POST",
        body,
        isSignIn: true,
      });
      if (!result.ok) return { ok: false, error: result.error, fieldErrors: result.fieldErrors };
      setUser(result.data.user);
      tellOtherTabs();
      return {
        ok: true,
        signedIn: Boolean(result.data.user),
        data: result.data as Record<string, unknown>,
      };
    },
    [authPath, tellOtherTabs],
  );

  const signOut = useCallback(async () => {
    const result = await requestJson(`${authPath}/logout`, { method: "POST", isSignIn: true });
    if (!result.ok) {
      // Hiding the page while the cookie still works would leave a shared computer signed in.
      toast.error(`You are still signed in. ${result.error}`);
      return false;
    }
    setUser(null);
    tellOtherTabs();
    return true;
  }, [authPath, tellOtherTabs]);

  return { user, setUser, ready, loadError, reload, signIn, signOut };
}
