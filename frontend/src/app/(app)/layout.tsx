"use client";

import { Sidebar } from "@/components/Sidebar";
import { RequireAuth } from "@/lib/auth";
import { useDb } from "@/lib/store";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const announcement = useDb((d) => d.announcement);
  const readOnly = useDb((d) => d.readOnly);
  return (
    <RequireAuth>
      <div className="min-h-screen md:flex">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          {(announcement || readOnly) && (
            <div role="status" className="border-b border-warn bg-[#2a1d10] px-6 py-2.5 text-sm text-warn">
              {readOnly ? "Read-only mode: uploads and edits are paused for maintenance. " : ""}
              {announcement}
            </div>
          )}
          {children}
        </div>
      </div>
    </RequireAuth>
  );
}
