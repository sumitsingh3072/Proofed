"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, ButtonLink, cx, MonoTag, StatusText } from "@/components/ui";
import { ApiError, getDocument, linkVersion, searchDocument, unlinkVersion, type DocumentDetail } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { SectionDetail } from "@/lib/types";

const PARSER: Record<string, string> = { PDF: "PyMuPDF", DOCX: "python-docx", PPTX: "python-pptx", HTML: "selectolax" };

export function DocumentView({ id }: { id: string }) {
  const docs = useDb((d) => d.docs);
  const doc = docs.find((d) => d.id === id);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SectionDetail[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [linkTo, setLinkTo] = useState("");
  const [busy, setBusy] = useState(false);

  const status = doc?.status;
  const familyKey = `${doc?.supersedes ?? ""}|${doc?.supersededBy ?? ""}`;
  useEffect(() => {
    if (status !== "ready") return;
    let live = true;
    getDocument(id)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setLoadError(e instanceof ApiError ? e.message : "Couldn't load this document."));
    return () => {
      live = false;
    };
  }, [id, status, familyKey]);

  if (!doc) {
    return (
      <main className="px-[clamp(20px,4vw,48px)] py-7">
        <p className="text-ink2">Document not found. It may have been deleted.</p>
        <Link href="/library">Back to Library</Link>
      </main>
    );
  }

  const ready = doc.status === "ready";
  const shown = hits ?? detail?.sections ?? [];
  const top = hits?.[0];
  const suggested = detail?.links.filter((l) => l.status === "suggested") ?? [];
  const others = docs.filter((d) => d.id !== doc.id && d.status === "ready");

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setSearching(true);
    try {
      setHits(await searchDocument(id, q.trim()));
      setQuery(q.trim());
    } finally {
      setSearching(false);
    }
  }

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <header className="flex flex-wrap items-end gap-4 border-b border-line pb-[18px]">
        <div className="min-w-0 flex-[1_1_420px]">
          <p className="mb-2 text-sm text-muted">
            <Link href="/library">Library</Link> / {doc.name}
          </p>
          <h1 className="font-display text-[clamp(32px,3.4vw,46px)] font-light leading-[1.05] tracking-[-0.025em]">
            {ready
              ? doc.type === "PPTX"
                ? `Split into ${doc.sections} sections, one per slide`
                : `Split into ${doc.sections} sections, every clause kept whole`
              : doc.status === "failed"
                ? "This file couldn't be added"
                : "Still processing"}
          </h1>
          {!ready && (
            <p className="mt-2">
              <StatusText status={doc.status} progress={doc.progress} error={doc.error} />
            </p>
          )}
        </div>
        {ready && (
          <div className="flex gap-2">
            <ButtonLink href={`/documents/${doc.id}/page/1`} variant="secondary">
              View pages
            </ButtonLink>
          </div>
        )}
      </header>

      <div className="grid border border-line [grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr))]">
        {[
          [doc.pages ?? "—", doc.type === "PPTX" ? "slides" : "pages"],
          [doc.sections ?? "—", "sections"],
          [doc.avgTokens ?? "—", "avg tokens per section"],
          [doc.parseSeconds != null ? `${doc.parseSeconds} s` : "—", "to parse and index"],
          [doc.sizeMb >= 1 ? `${doc.sizeMb.toFixed(1)} MB` : `${Math.max(1, Math.round(doc.sizeMb * 1024))} KB`, "file size"],
        ].map(([v, k], i) => (
          <div key={k} className={cx("flex flex-col gap-0.5 border-line px-4 py-3.5", i < 4 && "border-r")}>
            <b className="font-display text-2xl font-light">{v}</b>
            <span className="text-[13px] text-muted">{k}</span>
          </div>
        ))}
      </div>

      {loadError && <p className="text-sm text-bad">{loadError}</p>}

      {ready && (
        <>
          <form onSubmit={search} className="flex flex-wrap items-center gap-2">
            <label htmlFor="tq" className="w-full text-sm text-ink2">
              Test a query on this document only
            </label>
            <input
              id="tq"
              value={q}
              placeholder="e.g. renewal notice period"
              onChange={(e) => setQ(e.target.value)}
              className="min-h-10 min-w-[240px] flex-1 border border-line2 bg-panel px-3 text-sm outline-none focus:border-ink"
            />
            <Button type="submit" variant="light" disabled={searching}>
              {searching ? "Searching…" : "Search"}
            </Button>
            {hits && (
              <span className="w-full text-[13px] text-muted">
                {top
                  ? `Top match: ${top.where || top.path}, rank 1 of ${doc.sections}, rerank ${(top.score ?? 0).toFixed(2)}. Best ${hits.length} shown below.`
                  : "No section matched. Try other words."}
              </span>
            )}
          </form>

          <div className="flex flex-wrap items-start gap-7">
            <div className="flex flex-[1_1_240px] flex-col gap-6">
              <nav aria-label="Structure">
                <h2 className="mb-2.5 font-display text-xl">Structure</h2>
                {detail && detail.outline.length === 0 && <p className="border-t border-line py-2 text-sm text-muted">No headings found.</p>}
                <ol className="border-t border-line text-sm">
                  {detail?.outline.slice(0, 40).map((o, i) => (
                    <li
                      key={`${o.title}-${i}`}
                      className={cx("flex justify-between gap-3 border-b border-line py-2", o.depth ? "text-ink2" : "text-ink")}
                      style={{ paddingLeft: o.depth * 16 }}
                    >
                      <Link href={`/documents/${doc.id}/page/${o.page}`} className="min-w-0 truncate text-inherit no-underline hover:text-lime">
                        {o.title}
                      </Link>
                      <span className="shrink-0 font-mono text-xs text-muted">p. {o.page}</span>
                    </li>
                  ))}
                </ol>
              </nav>
              <section aria-label="Versions">
                <h2 className="mb-2.5 font-display text-xl">Versions</h2>
                {suggested.map((l) => (
                  <div key={l.id} className="mb-2 border border-warn p-3 text-sm">
                    <p className="text-ink">
                      {l.newName} may {l.relation === "amends" ? "amend" : "replace"} {l.oldName} ({Math.round(l.confidence * 100)}% sure).
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button
                        size="sm"
                        variant="light"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          await linkVersion(l.oldId, l.newId);
                          setBusy(false);
                        }}
                      >
                        Link them
                      </Button>
                    </div>
                  </div>
                ))}
                {doc.supersedes || doc.supersededBy ? (
                  <div className="flex flex-col gap-2 border-t border-line pt-3 text-sm">
                    {doc.supersededBy && (
                      <span>
                        <MonoTag tone="warn">REPLACED</MonoTag> by{" "}
                        <Link href={`/documents/${doc.supersededBy}`}>{docs.find((d) => d.id === doc.supersededBy)?.name}</Link>
                      </span>
                    )}
                    {doc.supersedes && (
                      <span>
                        <MonoTag tone="ok">NEWEST</MonoTag> replaces{" "}
                        <Link href={`/documents/${doc.supersedes}`}>{docs.find((d) => d.id === doc.supersedes)?.name}</Link>
                      </span>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="self-start"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        await unlinkVersion(doc.id);
                        setBusy(false);
                      }}
                    >
                      Unlink versions
                    </Button>
                  </div>
                ) : (
                  <form
                    className="flex flex-col gap-2 border-t border-line pt-3"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!linkTo) return;
                      setBusy(true);
                      await linkVersion(doc.id, linkTo);
                      setBusy(false);
                      setLinkTo("");
                    }}
                  >
                    <label className="text-[13px] text-muted" htmlFor="newer">
                      No other version found. Link a newer version:
                    </label>
                    <div className="flex gap-2">
                      <select
                        id="newer"
                        value={linkTo}
                        onChange={(e) => setLinkTo(e.target.value)}
                        className="min-h-9 min-w-0 flex-1 border border-line2 bg-panel px-2 text-sm"
                      >
                        <option value="">Choose a document</option>
                        {others.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <Button size="sm" type="submit" variant="light" disabled={!linkTo || busy}>
                        Link
                      </Button>
                    </div>
                  </form>
                )}
              </section>
            </div>
            <section aria-label="Sections" className="flex min-w-0 flex-[999_1_520px] flex-col gap-2.5">
              <h2 className="mb-1 font-display text-xl">{hits ? `Matches for "${query}"` : "First sections"}</h2>
              {!detail && !hits && <p className="text-sm text-muted">Loading sections…</p>}
              {shown.map((s) => {
                const best = hits && s === top;
                return (
                  <article key={s.id} className={cx("border p-4", best ? "border-lime bg-tint2" : "border-line bg-bg")}>
                    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted">
                      <span className="text-ink2">{s.id.slice(0, 8)}</span>
                      <span>p. {s.page}</span>
                      {s.tokens > 0 && <span>{s.tokens} tokens</span>}
                      <span>{s.where || s.path}</span>
                      {s.rank && <span className={best ? "text-lime" : ""}>rank {s.rank} · {(s.score ?? 0).toFixed(2)}</span>}
                    </div>
                    <p className="whitespace-pre-line text-sm leading-relaxed text-ink2">{s.text}</p>
                  </article>
                );
              })}
              <p className="text-[13px] text-muted">
                Parsed with {PARSER[doc.type]}. Each section is stored with its vector, keyword index and owner.
              </p>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
