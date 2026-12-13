"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useDb, useHydrated } from "@/lib/store";

export default function Home() {
  const user = useDb((d) => d.user);
  const collection = useDb((d) => d.collection);
  const hydrated = useHydrated();
  const router = useRouter();
  useEffect(() => {
    if (!hydrated) return;
    if (!user) router.replace("/signup");
    else if (!collection) router.replace("/onboarding/collection");
    else router.replace("/chat");
  }, [hydrated, user, collection, router]);
  return <div className="min-h-screen bg-bg" aria-busy="true" />;
}
