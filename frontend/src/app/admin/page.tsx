"use client";

import Link from "next/link";
import { RequireAuth, useUser } from "@/lib/auth";
import { Admin } from "./Admin";

/** Non-admins get the same page as any unknown URL, so the console's existence isn't revealed. */
function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-6">
      <div className="flex flex-col items-start gap-3">
        <span className="font-mono text-sm text-muted">404</span>
        <h1 className="font-display text-4xl font-light">This page doesn&apos;t exist</h1>
        <Link href="/chat">Back to Proofed</Link>
      </div>
    </main>
  );
}

function Gate() {
  const user = useUser();
  return user?.isAdmin ? <Admin /> : <NotFound />;
}

export default function AdminPage() {
  return (
    <RequireAuth>
      <Gate />
    </RequireAuth>
  );
}
