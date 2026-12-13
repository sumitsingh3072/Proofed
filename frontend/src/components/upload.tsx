"use client";

import { useRef, useState } from "react";
import type { Doc } from "@/lib/types";
import { cx } from "./ui";

export function DropZone({ onFiles, compact }: { onFiles: (f: File[]) => void; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    if (!list?.length) return;
    onFiles(Array.from(list));
  };
  return (
    <div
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
      className={cx(
        "flex flex-wrap items-center gap-5 border border-dashed bg-panel",
        compact ? "flex-col justify-center px-6 py-7 text-center" : "px-6 py-6",
        over ? "border-lime bg-tint2" : "border-line2",
      )}
    >
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
        <path d="M14 19V5M8 11l6-6 6 6" fill="none" stroke="#c6f135" strokeWidth="1.6" />
        <path d="M4 18v6h20v-6" fill="none" stroke="#ecece6" strokeWidth="1.4" />
      </svg>
      <div className="min-w-0 flex-1">
        <strong className="text-[17px] font-medium">Drop files here, or browse</strong>
        <p className="mt-1 text-[13px] text-muted">PDF, DOCX, PPTX, HTML · up to 10 MB and 200 pages each</p>
      </div>
      <button type="button" onClick={() => input.current?.click()} className="min-h-10 border border-line2 bg-bg px-4 text-sm hover:border-ink">
        Browse files
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept=".pdf,.docx,.pptx,.html,.htm"
        className="hidden"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

const STAGE: Record<Doc["status"], number> = { uploading: 0, parsing: 1, splitting: 2, queued: 0, ready: 4, failed: -1 };

export function FileProgressRow({ doc, note }: { doc: Doc; note?: string }) {
  const stage = STAGE[doc.status];
  const failed = doc.status === "failed";
  const label = failed
    ? "Not added"
    : doc.status === "ready"
      ? `Ready · ${doc.sections} sections`
      : `${doc.status[0].toUpperCase()}${doc.status.slice(1)} · ${doc.progress ?? 0}%`;
  const reason =
    note ??
    (failed
      ? /10 MB/.test(doc.error || "")
        ? "Over the 10 MB limit. Split it, or compress the scans, and try again."
        : `Not added: ${doc.error}.`
      : doc.status === "ready"
        ? "Sections kept whole. Date and section numbers found."
        : doc.status === "queued"
          ? "Waiting for the indexer."
          : "Usually under 20 seconds.");
  return (
    <div className="flex flex-col gap-2 border-b border-line py-3.5" aria-live="polite">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">
          {doc.name}.{doc.type.toLowerCase()}{" "}
          <span className="text-sm text-muted">
            {doc.pages ? `${doc.pages} pages · ` : ""}
            {doc.sizeMb >= 1 ? `${doc.sizeMb.toFixed(1)} MB` : `${Math.round(doc.sizeMb * 1024)} KB`}
          </span>
        </span>
        <span className={cx("shrink-0 font-mono text-xs", failed ? "text-bad" : doc.status === "ready" ? "text-lime" : "text-ink")}>{label}</span>
      </div>
      <div className="grid grid-cols-4 gap-1" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={cx(
              "h-[3px]",
              failed ? (i === 0 ? "bg-bad" : "bg-line2") : i < stage ? "bg-lime" : i === stage ? "animate-pulse-bar bg-ink" : "bg-line2",
            )}
          />
        ))}
      </div>
      <span className={cx("text-sm", failed ? "text-bad" : "text-ink2")}>{reason}</span>
    </div>
  );
}
