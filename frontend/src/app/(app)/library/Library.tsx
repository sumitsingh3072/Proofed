"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { UploadModal } from "@/components/UploadModal";
import { Button, cx, Empty, MonoTag, PageHeader, StatusText } from "@/components/ui";
import { deleteDocs, unlinkVersion } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { DocStatus, DocType } from "@/lib/types";

const th = "px-3 py-2.5 text-left text-[13px] font-normal text-muted";

export function Library() {
  const LIMITS = useDb((d) => d.limits);
  const router = useRouter();
  const params = useSearchParams();
  const docs = useDb((d) => d.docs);
  const collection = useDb((d) => d.collection);
  const readOnly = useDb((d) => d.readOnly);
  const [q, setQ] = useState("");
  const [type, setType] = useState<DocType | "">("");
  const [status, setStatus] = useState<"" | "ready" | "working" | "failed">("");
  const [sel, setSel] = useState<string[]>([]);
  const uploadOpen = params.get("upload") === "1";
  const focusDoc = params.get("doc");
  const setUpload = (open: boolean) => router.replace(open ? "/library?upload=1" : "/library", { scroll: false });

  const filtered = useMemo(() => {
    const t = q.toLowerCase();
    const working: DocStatus[] = ["uploading", "parsing", "splitting", "queued"];
    return docs.filter(
      (d) =>
        (!t || d.name.toLowerCase().includes(t) || d.tags.some((g) => g.includes(t))) &&
        (!type || d.type === type) &&
        (!status || (status === "working" ? working.includes(d.status) : d.status === status)),
    );
  }, [docs, q, type, status]);

  const ready = docs.filter((d) => d.status === "ready").length;
  const failed = docs.filter((d) => d.status === "failed").length;
  const mb = docs.reduce((s, d) => s + (d.status === "failed" ? 0 : d.sizeMb), 0);
  const secs = docs.reduce((s, d) => s + (d.sections || 0), 0);
  const allSel = filtered.length > 0 && filtered.every((d) => sel.includes(d.id));

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <PageHeader
        eyebrow={`Collection · ${collection?.name ?? "All documents"}`}
        title={docs.length ? `${docs.length} document${docs.length === 1 ? "" : "s"}, ${ready} ready to answer from` : "No documents yet"}
        actions={
          <Button variant="primary" onClick={() => setUpload(true)} disabled={readOnly}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M7 1v12M1 7h12" stroke="#121314" strokeWidth="2" />
            </svg>
            Upload
          </Button>
        }
      />
      <div className="grid border border-line [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
        {[
          [`${docs.length} of ${LIMITS.files}`, "files", ""],
          [`${mb < 10 ? mb.toFixed(1) : Math.round(mb)} of ${LIMITS.storageMb} MB`, "storage", ""],
          [`${secs.toLocaleString()} of ${LIMITS.sections.toLocaleString()}`, "sections indexed", ""],
          [failed ? `${failed} failed` : "None failed", failed ? "needs your attention" : "all files parsed", failed ? "text-bad" : ""],
        ].map(([v, k, c], i) => (
          <div key={k} className={cx("flex flex-col gap-0.5 border-line px-4 py-3.5", i < 3 && "border-r")}>
            <b className={cx("font-display text-xl font-normal", c)}>{v}</b>
            <span className="text-[13px] text-muted">{k}</span>
          </div>
        ))}
      </div>

      {docs.length === 0 ? (
        <Empty
          title="Upload your first documents"
          body="PDF, DOCX, PPTX or HTML. Proofed splits each by section and indexes it so every answer can cite a page."
          action={
            <Button variant="primary" onClick={() => setUpload(true)}>
              Upload documents
            </Button>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <label htmlFor="ls" className="sr-only">
              Search documents
            </label>
            <input
              id="ls"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name or tag"
              className="min-h-10 min-w-[220px] flex-1 border border-line2 bg-panel px-3 text-sm outline-none focus:border-ink"
            />
            <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as DocType | "")} className="min-h-10 border border-line2 bg-panel px-2.5 text-sm">
              <option value="">All types</option>
              {["PDF", "DOCX", "PPTX", "HTML"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="min-h-10 border border-line2 bg-panel px-2.5 text-sm">
              <option value="">All statuses</option>
              <option value="ready">Ready</option>
              <option value="working">In progress</option>
              <option value="failed">Failed</option>
            </select>
          </div>
          {sel.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 border border-line2 bg-raise px-4 py-2.5 text-sm" role="status">
              {sel.length} selected
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  await deleteDocs(sel);
                  setSel([]);
                }}
              >
                Delete
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSel([])}>
                Clear
              </Button>
            </div>
          )}
          <div className="overflow-x-auto border border-line">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-panel">
                  <th className="w-10 px-3">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allSel}
                      onChange={() => setSel(allSel ? [] : filtered.map((d) => d.id))}
                    />
                  </th>
                  {["Name", "Type", "Pages", "Sections", "Status", "Tags", "Added"].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => (
                  <tr key={d.id} className={cx("border-b border-line last:border-b-0", focusDoc === d.id && "bg-tint2")}>
                    <td className="px-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${d.name}`}
                        checked={sel.includes(d.id)}
                        onChange={() => setSel((s) => (s.includes(d.id) ? s.filter((x) => x !== d.id) : [...s, d.id]))}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <Link href={`/documents/${d.id}`} className="text-ink no-underline hover:text-lime">
                        {d.name}
                      </Link>
                      {d.supersededBy && (
                        <span className="ml-2">
                          <MonoTag tone="warn">REPLACED</MonoTag>
                        </span>
                      )}
                      {d.supersedes && (
                        <span className="ml-2">
                          <MonoTag tone="ok">NEWEST</MonoTag>
                        </span>
                      )}
                      {focusDoc === d.id && d.familyId && (
                        <button onClick={() => unlinkVersion(d.id)} className="ml-3 text-[13px] text-ink2 underline hover:text-ink">
                          Unlink versions
                        </button>
                      )}
                      {d.docDate && <span className="block text-xs text-muted">dated {d.docDate}</span>}
                    </td>
                    <td className="px-3 font-mono text-xs text-ink2">{d.type}</td>
                    <td className="px-3 text-ink2">{d.pages ?? "—"}</td>
                    <td className="px-3 text-ink2">{d.sections ?? "—"}</td>
                    <td className="px-3">
                      <StatusText status={d.status} progress={d.progress} error={d.error} />
                    </td>
                    <td className="px-3 text-ink2">{d.tags.join(", ")}</td>
                    <td className="px-3 text-ink2">{d.added}</td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-muted">
                      No documents match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[13px] text-muted">
            Showing {filtered.length} of {docs.length}. Failed files keep their reason until you remove or replace them.
          </p>
        </>
      )}
      {uploadOpen && <UploadModal onClose={() => setUpload(false)} />}
    </main>
  );
}
