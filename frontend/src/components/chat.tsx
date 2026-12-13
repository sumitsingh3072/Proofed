"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { rateMessage } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { AnswerPart, Citation, Message } from "@/lib/types";
import { cx, MonoTag } from "./ui";

export function CitationChip({
  c,
  active,
  onSelect,
}: {
  c: Citation;
  active: boolean;
  onSelect: (n: number) => void;
}) {
  const replaced = c.version === "replaced";
  return (
    <button
      type="button"
      onClick={() => onSelect(c.n)}
      title={`${c.docName} · dated ${c.docDate}${c.version === "newest" ? " · newest version" : replaced ? " · replaced" : ""}`}
      aria-label={`Source ${c.n}, ${c.docName}, dated ${c.docDate}${replaced ? ", replaced" : ""}`}
      aria-pressed={active}
      className={cx(
        "mx-0.5 inline-block px-[5px] align-[2px] font-mono text-xs font-medium leading-[18px]",
        active
          ? "bg-lime text-bg"
          : replaced
            ? "border border-dashed border-muted text-muted"
            : "border border-lime text-lime hover:bg-tint",
      )}
    >
      {c.n}
    </button>
  );
}

function Parts({
  parts,
  citations,
  active,
  onSelect,
}: {
  parts: AnswerPart[];
  citations: Citation[];
  active: number;
  onSelect: (n: number) => void;
}) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === "text") return <span key={i}>{p.text}</span>;
        if (p.kind === "strong")
          return (
            <strong key={i} className="font-semibold">
              {p.text}
            </strong>
          );
        const c = citations.find((x) => x.n === p.n);
        return c ? (
          <CitationChip
            key={i}
            c={c}
            active={active === c.n}
            onSelect={onSelect}
          />
        ) : null;
      })}
    </>
  );
}

function plainText(m: Message) {
  const body = (m.paragraphs || [])
    .map((para) =>
      para.map((p) => (p.kind === "cite" ? ` [${p.n}]` : p.text)).join(""),
    )
    .join("\n\n");
  const refs = (m.citations || [])
    .map(
      (c) =>
        `[${c.n}] ${c.docName}, p. ${c.page}, ${c.where} (dated ${c.docDate})`,
    )
    .join("\n");
  return refs ? `${body}\n\nSources\n${refs}` : body;
}

export function AnswerBlock({
  m,
  sessionId,
  active,
  onSelect,
}: {
  m: Message;
  sessionId: string;
  active: number;
  onSelect: (n: number) => void;
}) {
  const [showTrace, setShowTrace] = useState(false);
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState("");
  const cites = m.citations || [];
  const v = m.versionNote;

  return (
    <section
      aria-label="Answer"
      className="grid gap-2 sm:grid-cols-[72px_minmax(0,1fr)] sm:gap-4"
    >
      <span
        className={cx(
          "pt-[3px] text-[13px] font-semibold",
          m.refused ? "text-warn" : "text-lime",
        )}
      >
        {m.refused ? "Not found" : "Proofed"}
      </span>
      <div className="flex max-w-[66ch] flex-col gap-4">
        {m.trace && (
          <div>
            <button
              aria-expanded={showTrace}
              onClick={() => setShowTrace((s) => !s)}
              className="flex min-h-9 items-center gap-3 border border-line px-3 text-[13px] text-ink2 hover:border-line2"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                aria-hidden="true"
                className={cx("transition-transform", showTrace && "rotate-90")}
              >
                <path
                  d="M4 2l4 4-4 4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              {m.trace.rewrote ? "Rewrote question, " : ""}
              {m.trace.hops} hop{m.trace.hops > 1 ? "s" : ""}, read{" "}
              {m.trace.read} passages, kept {m.trace.kept}
              <span className="whitespace-nowrap font-mono text-ink">
                {m.trace.seconds} s
              </span>
            </button>
            {showTrace && (
              <ol className="mt-2 flex flex-col gap-1.5 border-l border-line2 pl-4 text-sm text-ink2">
                {m.trace.steps.map((s, i) => (
                  <li key={i}>
                    <span className="mr-2 font-mono text-xs text-muted">
                      {i + 1}
                    </span>
                    {s}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
        {(m.paragraphs || []).map((para, i) => (
          <p key={i} className="text-[17px] leading-[1.65]">
            <Parts
              parts={para}
              citations={cites}
              active={active}
              onSelect={onSelect}
            />
          </p>
        ))}

        {v && (
          <div
            role="note"
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border border-l-2 border-line2 border-l-warn bg-panel px-4 py-3.5"
          >
            <span className="font-mono text-xs font-medium leading-5 text-warn">
              NEWER VERSION
            </span>
            <span className="text-sm leading-normal">
              A newer version changes this. The {v.oldDoc}{" "}
              <span className="text-muted">(dated {v.oldDate})</span> says{" "}
              {v.oldValue}
              {cites.find((c) => c.n === v.oldCite) && (
                <CitationChip
                  c={cites.find((c) => c.n === v.oldCite)!}
                  active={active === v.oldCite}
                  onSelect={onSelect}
                />
              )}
              ; {v.newDoc}{" "}
              <span className="text-muted">(dated {v.newDate})</span> replaces
              it with {v.newValue}. I used the {v.newDoc}.
            </span>
            <span />
            {v.newId && v.oldId && (
              <div className="flex flex-wrap gap-2 pt-1.5">
                <Link
                  href={`/documents/${v.newId}/page/1?compare=${v.oldId}`}
                  className="inline-flex min-h-9 items-center border border-line2 px-3 text-[13px] text-ink no-underline hover:border-ink"
                >
                  Compare versions
                </Link>
                <Link
                  href={`/documents/${v.newId}`}
                  className="inline-flex min-h-9 items-center px-1 text-[13px] text-ink2 underline hover:text-ink"
                >
                  Not a newer version? Unlink
                </Link>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            aria-label="Helpful"
            aria-pressed={m.feedback === "up"}
            onClick={() => rateMessage(sessionId, m.id, "up")}
            className={cx(
              "grid h-10 w-10 place-items-center border",
              m.feedback === "up"
                ? "border-lime bg-tint"
                : "border-line hover:border-line2",
            )}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M3 8l3 3 7-7"
                fill="none"
                stroke={m.feedback === "up" ? "#c6f135" : "#ecece6"}
                strokeWidth="1.5"
              />
            </svg>
          </button>
          <button
            aria-label="Not helpful"
            aria-pressed={m.feedback === "down"}
            onClick={() => (m.feedback === "down" ? null : setAsking(true))}
            className={cx(
              "grid h-10 w-10 place-items-center border",
              m.feedback === "down"
                ? "border-warn"
                : "border-line hover:border-line2",
            )}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                fill="none"
                stroke={m.feedback === "down" ? "#ff9f4a" : "#ecece6"}
                strokeWidth="1.5"
              />
            </svg>
          </button>
          {!m.refused && (
            <button
              onClick={async () => {
                await navigator.clipboard?.writeText(plainText(m));
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="min-h-10 border border-line px-3 text-sm hover:border-line2"
            >
              {copied ? "Copied" : "Copy with citations"}
            </button>
          )}
          <span className="ml-1.5 text-[13px] text-muted">
            {m.feedback === "down"
              ? "Thanks. Sent to your feedback inbox."
              : m.refused
                ? "No passage met the evidence threshold"
                : m.faithfulness === "passed"
                  ? "Faithfulness check passed"
                  : ""}
          </span>
        </div>
        {asking && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              rateMessage(sessionId, m.id, "down", comment || undefined);
              setAsking(false);
            }}
            className="flex flex-wrap gap-2"
          >
            <label htmlFor={`fb-${m.id}`} className="sr-only">
              What was wrong?
            </label>
            <input
              id={`fb-${m.id}`}
              autoFocus
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="What was wrong? (optional)"
              className="min-h-10 min-w-[240px] flex-1 border border-line2 bg-panel px-3 text-sm outline-none focus:border-ink"
            />
            <button
              type="submit"
              className="min-h-10 bg-ink px-3 text-sm font-medium text-bg"
            >
              Send
            </button>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="min-h-10 px-2 text-sm text-ink2"
            >
              Cancel
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

export function Thinking() {
  const steps = [
    "Rewriting the question",
    "Searching keyword and vector indexes",
    "Reranking passages",
    "Checking the evidence",
  ];
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(
      () => setI((x) => Math.min(steps.length - 1, x + 1)),
      500,
    );
    return () => clearInterval(t);
  }, [steps.length]);
  return (
    <section
      aria-label="Answering"
      aria-live="polite"
      className="grid gap-2 sm:grid-cols-[72px_minmax(0,1fr)] sm:gap-4"
    >
      <span className="pt-[3px] text-[13px] font-semibold text-lime">
        Proofed
      </span>
      <div className="flex flex-col gap-2">
        <span className="text-sm text-ink2">{steps[i]}…</span>
        <div className="h-[3px] w-48 bg-line2">
          <div
            className="animate-pulse-bar h-[3px] bg-lime transition-all"
            style={{ width: `${((i + 1) / steps.length) * 100}%` }}
          />
        </div>
      </div>
    </section>
  );
}

/** A passage with the cited sentence highlighted (lime tint), as in the source viewer. */
export function Highlighted({
  text,
  quote,
  className,
}: {
  text: string;
  quote?: string;
  className?: string;
}) {
  const paras = text.split(/\n+/).filter(Boolean);
  return (
    <>
      {paras.map((p, i) => {
        const at = quote ? p.indexOf(quote) : -1;
        return (
          <p key={i} className={cx("mb-2.5 last:mb-0", className)}>
            {at < 0 ? (
              p
            ) : (
              <>
                {p.slice(0, at)}
                <mark className="bg-tint text-ink shadow-[-4px_0_0_#2a3312,4px_0_0_#2a3312]">
                  {quote}
                </mark>
                {p.slice(at + quote!.length)}
              </>
            )}
          </p>
        );
      })}
    </>
  );
}

export function SourcePanel({
  citations,
  active,
  onSelect,
  onClose,
}: {
  citations: Citation[];
  active: number;
  onSelect: (n: number) => void;
  onClose: () => void;
}) {
  const docs = useDb((d) => d.docs);
  const c = citations.find((x) => x.n === active) || citations[0];
  const doc = useMemo(() => docs.find((d) => d.id === c?.docId), [docs, c]);
  if (!c) return null;
  const version = doc?.supersededBy
    ? "replaced by a newer version"
    : doc?.supersedes
      ? "newest of 2 versions"
      : "only version";

  return (
    <aside
      aria-label="Source"
      className="flex flex-col gap-[18px] border-t border-line bg-panel px-6 py-7 xl:sticky xl:top-0 xl:h-screen xl:w-[380px] xl:shrink-0 xl:overflow-y-auto xl:border-l xl:border-t-0"
    >
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-muted">
          Source {c.n} of {citations.length}
        </span>
        <button
          aria-label="Close source"
          onClick={onClose}
          className="grid h-9 w-9 place-items-center"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M2 2l10 10M12 2L2 12" stroke="#ecece6" strokeWidth="1.5" />
          </svg>
        </button>
      </div>
      <div>
        <h2 className="mb-1 font-display text-2xl font-normal leading-tight tracking-[-0.01em]">
          {c.docName}
        </h2>
        <p className="text-[13px] text-muted">
          {doc?.type}, {doc?.pages} pages · dated {c.docDate} · uploaded{" "}
          {doc?.added}
          <br />
          {c.where[0].toUpperCase() + c.where.slice(1)}, page {c.page} ·{" "}
          {version}
        </p>
      </div>
      <div className="border border-line bg-deep px-5 py-[22px] text-sm leading-[1.7] text-ink2">
        {c.text ? (
          <Highlighted text={c.text} quote={c.quote} />
        ) : (
          <p className="text-muted">
            This passage is no longer in your library.
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <Link
          href={`/documents/${c.docId}/page/${c.page}?s=${c.sectionId}`}
          className="grid min-h-10 flex-1 place-items-center border border-ink text-sm text-ink no-underline hover:bg-raise"
        >
          Open page {c.page}
        </Link>
        <Link
          href={`/documents/${c.docId}`}
          className="grid min-h-10 flex-1 place-items-center border border-line text-sm text-ink2 no-underline hover:border-line2 hover:text-ink"
        >
          Whole document
        </Link>
      </div>
      <div className="border-t border-line pt-3.5">
        <p className="mb-1.5 text-[13px] text-muted">
          All sources in this answer
        </p>
        {citations.map((s) => (
          <button
            key={s.n}
            onClick={() => onSelect(s.n)}
            className={cx(
              "grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-baseline gap-2.5 border-b border-raise py-2 text-left",
              s.n === c.n && "bg-raise",
            )}
          >
            <span className="pl-1 font-mono text-xs font-medium text-lime">
              {s.n}
            </span>
            <span
              className={cx(
                "text-sm leading-snug",
                s.version === "replaced" ? "text-muted" : "text-ink",
              )}
            >
              {s.docName}{" "}
              {s.version === "newest" && <MonoTag tone="ok">NEWEST</MonoTag>}
              {s.version === "replaced" && (
                <MonoTag tone="warn">REPLACED</MonoTag>
              )}
              <br />
              <span className="text-[13px] text-muted">
                p. {s.page}, {s.where} · dated {s.docDate}
              </span>
            </span>
            <span className="font-mono text-xs text-muted">
              {s.score.toFixed(2)}
            </span>
          </button>
        ))}
        <p className="mt-2.5 text-[13px] text-muted">
          Dates come from the document itself, or the upload date when none is
          found. Score is the reranker&apos;s relevance, 0 to 1.
        </p>
      </div>
    </aside>
  );
}

export function Composer({
  onAsk,
  busy,
  scopeCount,
}: {
  onAsk: (q: string) => void;
  busy: boolean;
  scopeCount: number;
}) {
  const [q, setQ] = useState("");
  const used = useDb((d) => d.questionsToday);
  const limit = useDb((d) => d.limits.questionsPerDay);
  const left = Math.max(0, limit - used);
  const send = () => {
    if (!q.trim() || busy) return;
    onAsk(q.trim());
    setQ("");
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="flex flex-col border border-ink bg-panel"
    >
      <label htmlFor="composer" className="sr-only">
        Ask a question
      </label>
      <textarea
        id="composer"
        rows={2}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        placeholder="Ask about your documents. Follow-ups remember this thread."
        className="resize-none bg-transparent px-[18px] pb-1.5 pt-4 text-base leading-normal outline-none"
      />
      <div className="flex flex-wrap items-center gap-3 py-2 pl-[18px] pr-2.5">
        <span className="text-[13px] text-muted">
          Answers only from your {scopeCount} documents in scope. {left}{" "}
          questions left today.
        </span>
        <button
          type="submit"
          disabled={busy || !q.trim() || left === 0}
          className="ml-auto min-h-11 bg-lime px-5 font-semibold text-bg"
        >
          {busy ? "Answering…" : "Ask"}
        </button>
      </div>
    </form>
  );
}
