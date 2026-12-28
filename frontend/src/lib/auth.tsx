"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { loadAll } from "./api";
import { sessionUserId } from "./authClient";
import { getDb, resetStore, update, useDb, useHydrated } from "./store";


/** Tells this site's other tabs that someone signed in or out. */
export function announceAuthChange() {
  authChannel().postMessage("changed");
}

// One shared object: a second one in the same tab would receive this tab's own messages.
let channel: BroadcastChannel | null = null;
const authChannel = () => (channel ??= new BroadcastChannel("proofed-auth"));

/** Loads the account if there is a session (including on return from Google), and again
 *  when another tab signs in or out. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const check = async () => {
      let userId: string | null = null;
      try {
        userId = await sessionUserId();
        if (!userId) {
          resetStore({ pendingEmail: getDb().pendingEmail });
          return;
        }
        if (!getDb().loaded || getDb().user?.id !== userId) await loadAll();
      } catch {
        /* sign-in service or API unreachable: screens show their own errors */
      }
      update((d) => ({ ...d, authChecked: true }));
    };
    check();
    // A full reload also drops this tab's cached token.
    authChannel().onmessage = () => window.location.reload();
    return () => {
      authChannel().onmessage = null;
    };
  }, []);
  return <>{children}</>;
}

export function useUser() {
  return useDb((d) => d.user);
}

/** Redirects to /login when signed out. Renders nothing until the session is known. */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const user = useUser();
  const hydrated = useHydrated();
  const router = useRouter();
  useEffect(() => {
    if (hydrated && !user) router.replace("/login");
  }, [hydrated, user, router]);
  if (!hydrated || !user) return <div className="min-h-screen bg-bg" aria-busy="true" />;
  return <>{children}</>;
}
