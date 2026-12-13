"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { loadAll } from "./api";
import { getDb, resetStore, update, useDb, useHydrated } from "./store";
import { supabase } from "./supabase";

/** Keeps the store in step with the Supabase session: loads the account on sign-in
 *  (including the Google redirect) and clears it on sign-out. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const sb = supabase();
    let current: string | null = null;
    const onSession = async (userId: string | null) => {
      if (userId === current && getDb().authChecked) return;
      current = userId;
      if (!userId) {
        resetStore({ pendingEmail: getDb().pendingEmail });
        return;
      }
      try {
        if (!getDb().loaded || getDb().user?.id !== userId) await loadAll();
      } catch {
        /* API unreachable: screens show their own errors */
      }
      update((d) => ({ ...d, authChecked: true }));
    };
    sb.auth.getSession().then(({ data }) => onSession(data.session?.user.id ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "INITIAL_SESSION") {
        // Defer: supabase-js warns against awaiting other auth calls inside the callback.
        setTimeout(() => onSession(session?.user.id ?? null), 0);
      }
    });
    return () => sub.subscription.unsubscribe();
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
