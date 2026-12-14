"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useDb, useHydrated } from "@/lib/store";

/** Visitors see the landing page; signed-in users go straight to their workspace. */
export function SignedInRedirect() {
  const user = useDb((d) => d.user);
  const collection = useDb((d) => d.collection);
  const hydrated = useHydrated();
  const router = useRouter();
  useEffect(() => {
    if (!hydrated || !user) return;
    router.replace(collection ? "/chat" : "/onboarding/collection");
  }, [hydrated, user, collection, router]);
  return null;
}
