"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useDb } from "@/lib/store";
import type { DocType } from "@/lib/types";

export function useScope(type: DocType | "All") {
  const docs = useDb((d) => d.docs);
  return useMemo(() => {
    const total = docs.length;
    const inScope = docs.filter((d) => d.status === "ready" && (type === "All" || d.type === type)).length;
    return { total, inScope };
  }, [docs, type]);
}

export function ScopeBar({ type, setType }: { type: DocType | "All"; setType: (t: DocType | "All") => void }) {
  const collection = useDb((d) => d.collection);
  const { total, inScope } = useScope(type);
  return (
    <header className="flex flex-wrap items-center gap-2.5 border-b border-line pb-[18px]">
      <span className="text-[13px] text-muted">Collection</span>
      <Link href="/library" className="inline-flex min-h-9 items-center border border-ink px-3 font-medium text-ink no-underline hover:bg-raise">
        {collection?.name ?? "All documents"}
      </Link>
      <label className="inline-flex min-h-9 items-center gap-1.5 bg-raise px-3 text-[#d6d6d0]">
        <span className="text-sm">Type:</span>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as DocType | "All")}
          className="bg-transparent text-sm outline-none"
          aria-label="Filter by document type"
        >
          {["All", "PDF", "DOCX", "PPTX", "HTML"].map((t) => (
            <option key={t} value={t} className="bg-panel">
              {t === "All" ? "Any" : t}
            </option>
          ))}
        </select>
      </label>
      <span className="ml-auto text-[13px] text-muted">
        {inScope} of {total} documents in scope
      </span>
    </header>
  );
}
