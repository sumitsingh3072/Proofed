"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, uploadFiles } from "@/lib/api";
import { useDb } from "@/lib/store";
import { Button, cx } from "./ui";

const OK = /\.(pdf|docx|pptx|html?)$/i;
const fmt = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

export function UploadModal({ onClose }: { onClose: () => void }) {
  const docs = useDb((d) => d.docs);
  const collection = useDb((d) => d.collection);
  const LIMITS = useDb((d) => d.limits);
  const [staged, setStaged] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tags, setTags] = useState("");
  const [docType, setDocType] = useState("Contracts and legal");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    dialog.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const used = useMemo(() => docs.reduce((s, d) => s + (d.status === "failed" ? 0 : d.sizeMb), 0), [docs]);
  const filesLeft = LIMITS.files - docs.length;
  const mbLeft = Math.max(0, LIMITS.storageMb - used);

  const check = (f: File): string | null => {
    if (!OK.test(f.name)) return f.name.match(/\.(doc|ppt)$/i) ? "Old format. Save as .docx or .pptx first." : "Not a supported type.";
    if (f.size > LIMITS.fileMb * 1024 * 1024) return "Over the 10 MB limit.";
    if (docs.some((d) => d.name === f.name.replace(/\.[^.]+$/, "") && d.status !== "failed")) return "Already uploaded. It will be skipped.";
    return null;
  };
  const good = staged.filter((f) => !check(f));

  const take = (list: FileList | null) => {
    if (!list) return;
    setStaged((s) => [...s, ...Array.from(list)]);
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#0a0b0c]/85 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="up-title"
        className="flex max-h-[90vh] w-full max-w-[640px] flex-col overflow-y-auto border border-line2 bg-panel outline-none"
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div>
            <h1 id="up-title" className="font-display text-[26px] font-light">
              Upload documents
            </h1>
            <p className="text-sm text-muted">
              To {collection?.name ?? "your library"} · {filesLeft} files and {Math.round(mbLeft)} MB left on your plan
            </p>
          </div>
          <button aria-label="Close" onClick={onClose} className="grid h-9 w-9 place-items-center">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M2 2l10 10M12 2L2 12" stroke="#ecece6" strokeWidth="1.5" />
            </svg>
          </button>
        </header>
        <div className="flex flex-col gap-5 px-6 py-5">
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              take(e.dataTransfer.files);
            }}
            className={cx("flex flex-col items-center gap-2 border border-dashed px-6 py-8 text-center", over ? "border-lime bg-tint2" : "border-line2 bg-bg")}
          >
            <svg width="34" height="34" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M20 28V8M12 15l8-8 8 8" fill="none" stroke="#c6f135" strokeWidth="2" />
              <path d="M6 26v8h28v-8" fill="none" stroke="#ecece6" strokeWidth="1.5" />
            </svg>
            <strong className="font-medium">Drop files or click to browse</strong>
            <span className="text-[13px] text-muted">
              PDF, DOCX, PPTX, HTML · 10 MB and 200 pages max each · .doc and .ppt: save as the newer format first
            </span>
          </button>
          <input
            ref={input}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              take(e.target.files);
              e.target.value = "";
            }}
          />
          {staged.length > 0 && (
            <ul className="border-t border-line">
              {staged.map((f, i) => {
                const err = check(f);
                return (
                  <li key={i} className="flex flex-col gap-1 border-b border-line py-3 text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="truncate">
                        {f.name} <span className="text-muted">{fmt(f.size)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className={cx("font-mono text-xs", err ? "text-warn" : "text-lime")}>{err ? "Skipped" : "Ready to upload"}</span>
                        <button aria-label={`Remove ${f.name}`} onClick={() => setStaged((s) => s.filter((_, k) => k !== i))} className="text-muted hover:text-ink">
                          ×
                        </button>
                      </span>
                    </div>
                    {err && <span className="text-[13px] text-warn">{err}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm text-ink2">
            Document type
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="min-h-11 border border-line2 bg-bg px-2.5 text-ink"
            >
              {["Contracts and legal", "Reports and research", "Policies and handbooks", "Slides and decks", "Course material", "A mix"].map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm text-ink2">
            Tags
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="e.g. renewal, 2026"
              className="min-h-11 border border-line2 bg-bg px-3 text-ink outline-none focus:border-ink"
            />
          </label>
          </div>
        </div>
        <footer className="mt-auto flex flex-wrap items-center gap-2 border-t border-line px-6 py-4">
          <span className={cx("mr-auto text-[13px]", error ? "text-bad" : "text-muted")}>{error ?? "Files are private to your account."}</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={good.length === 0 || busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const results = await uploadFiles(good, { tags: tags.split(",").map((t) => t.trim()).filter(Boolean), docKind: docType });
                const failed = results.filter((r) => r.error);
                if (failed.length) {
                  setStaged([]);
                  setError(failed.map((r) => `${r.name}: ${r.error}.`).join(" "));
                  setBusy(false);
                  return;
                }
                onClose();
              } catch (e) {
                setError(e instanceof ApiError ? e.message : "Upload failed. Try again.");
                setBusy(false);
              }
            }}
          >
            {busy ? "Uploading…" : `Upload ${good.length || ""} file${good.length === 1 ? "" : "s"}`}
          </Button>
        </footer>
      </div>
    </div>
  );
}
