"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { cx, MonoTag } from "@/components/ui";
import { ApiError, getDocument, getPage } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { Citation, Doc, OutlineItem, SectionDetail } from "@/lib/types";

const PRESET_LABEL: Record<string, string> = {
  contracts: "Contracts and legal",
  research: "Reports and research",
  policies: "Policies and handbooks",
  slides: "Slides and decks",
  course: "Course material",
  mix: "A mix",
};

function usePage(id: string | undefined, page: number) {
  const [state, setState] = useState<{ key: string; sections: SectionDetail[]; error?: string } | null>(null);
  const key = `${id}:${page}`;
  useEffect(() => {
    if (!id) return;
    let live = true;
    getPage(id, page)
      .then((r) => live && setState({ key, sections: r.sections }))
      .catch((e) => live && setState({ key, sections: [], error: e instanceof ApiError ? e.message : "Couldn't load this page." }));
    return () => {
      live = false;
    };
  }, [id, page, key]);
  return state?.key === key ? state : null;
}

function PageText({
  doc,
  page,
  highlight,
  cites,
}: {
  doc: Doc;
  page: number;
  highlight?: string;
  cites: Citation[];
}) {
  const state = usePage(doc.id, page);
  return (
    <div className={cx("max-w-[760px] border border-line bg-panel p-[clamp(24px,4vw,56px)] text-[15px] leading-[1.8] text-ink2")}>
      <p className="mb-[18px] font-mono text-xs text-[#8f908a]">
        {doc.name} · {doc.type === "PPTX" ? "Slide" : "Page"} {page}
      </p>
      {!state && <p className="text-muted">Loading…</p>}
      {state?.error && <p className="text-bad">{state.error}</p>}
      {state && !state.error && state.sections.length === 0 && <p className="text-muted">No text on this page.</p>}
      {state?.sections.map((s) => {
        const c = cites.find((x) => x.sectionId === s.id);
        const main = s.id === highlight;
        const quote = main ? c?.quote : undefined;
        const at = quote ? s.text.indexOf(quote) : -1;
        return (
          <div key={s.id} className="mb-3.5 last:mb-0">
            {s.heading && <p className="mb-3.5 font-semibold text-ink">{s.heading}</p>}
            <p
              id={s.id}
              className={cx(
                "whitespace-pre-line",
                main && at < 0 && "border-l-2 border-lime bg-tint pl-2.5 text-ink shadow-[-10px_0_0_#2a3312,10px_0_0_#2a3312]",
                main && at >= 0 && "border-l-2 border-lime pl-2.5",
                !main && c && "bg-raise shadow-[-10px_0_0_#232528,10px_0_0_#232528]",
              )}
            >
              {c && <span className={cx("mr-1.5 font-mono text-[11px] font-medium", main ? "bg-lime px-[5px] text-bg" : "text-lime")}>{c.n}</span>}
              {at >= 0 ? (
                <>
                  {s.text.slice(0, at)}
                  <mark className="bg-tint text-ink shadow-[-4px_0_0_#2a3312,4px_0_0_#2a3312]">{quote}</mark>
                  {s.text.slice(at + quote!.length)}
                </>
              ) : (
                s.text
              )}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function SourceViewer({ id, n }: { id: string; n: number }) {
  const router = useRouter();
  const params = useSearchParams();
  const docs = useDb((d) => d.docs);
  const sessions = useDb((d) => d.sessions);
  const collection = useDb((d) => d.collection);
  const doc = docs.find((d) => d.id === id);
  const compareId = params.get("compare");
  const compareDoc = compareId ? docs.find((d) => d.id === compareId) : undefined;
  const [fit, setFit] = useState(false);
  const [outline, setOutline] = useState<OutlineItem[]>([]);

  // Citations of this document in recent answers, newest first, one per passage.
  const { cites, thread } = useMemo(() => {
    const out: Citation[] = [];
    let thread: string | undefined;
    for (const s of sessions) {
      for (const m of [...s.messages].reverse()) {
        for (const c of m.citations ?? []) {
          if (c.docId === id && !out.some((x) => x.sectionId === c.sectionId)) {
            out.push(c);
            thread ??= s.title;
          }
        }
      }
    }
    return { cites: out, thread };
  }, [sessions, id]);
  const highlight = params.get("s") || cites.find((c) => c.page === n)?.sectionId;

  useEffect(() => {
    if (!doc || doc.status !== "ready") return;
    let live = true;
    getDocument(doc.id)
      .then((d) => live && setOutline(d.outline))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [doc]);

  if (!doc) {
    return (
      <main className="px-[clamp(20px,4vw,48px)] py-7">
        <p className="text-ink2">Document not found. It may have been deleted.</p>
        <Link href="/library" className="mt-3 inline-block">
          Back to Library
        </Link>
      </main>
    );
  }
  const pages = doc.pages || 1;
  const go = (p: number) => router.push(`/documents/${id}/page/${Math.max(1, Math.min(pages, p))}`);
  const newer = doc.supersededBy ? docs.find((d) => d.id === doc.supersededBy) : undefined;
  const older = doc.supersedes ? docs.find((d) => d.id === doc.supersedes) : undefined;
  const preset = PRESET_LABEL[collection?.preset ?? "mix"];
  const here = outline.filter((o) => o.page <= n).at(-1);

  return (
    <main className="flex min-w-0 flex-col gap-[26px] px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <header className="flex flex-wrap items-center gap-3 border-b border-line pb-[18px]">
        <button onClick={() => router.back()} className="flex min-h-10 items-center gap-2 text-sm text-muted hover:text-ink">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M9 2L4 7l5 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          Back to answer
        </button>
        {thread && (
          <>
            <span className="text-line2">/</span>
            <span className="text-sm">{thread}</span>
          </>
        )}
        {!compareDoc && (
          <div className="ml-auto flex items-center gap-1.5">
            <button aria-label="Previous page" disabled={n <= 1} onClick={() => go(n - 1)} className="h-10 w-10 border border-line bg-panel">
              ‹
            </button>
            <span className="px-2 font-mono text-[13px]">
              {n} / {pages}
            </span>
            <button aria-label="Next page" disabled={n >= pages} onClick={() => go(n + 1)} className="h-10 w-10 border border-line bg-panel">
              ›
            </button>
            <button aria-pressed={fit} onClick={() => setFit((f) => !f)} className="ml-1.5 min-h-10 border border-line bg-panel px-3 text-sm">
              {fit ? "Actual size" : "Fit width"}
            </button>
          </div>
        )}
      </header>

      {compareDoc ? (
        <section aria-label="Compare versions" className="flex flex-col gap-4">
          <h1 className="font-display text-[clamp(30px,3vw,40px)] font-light tracking-[-0.02em]">Compare versions</h1>
          <div className="grid gap-5 lg:grid-cols-2">
            {[compareDoc, doc].map((d, i) => (
              <div key={d.id} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between">
                  <span className="font-medium">{d.name}</span>
                  <MonoTag tone={i === 0 ? "warn" : "ok"}>{i === 0 ? "REPLACED" : "NEWEST"}</MonoTag>
                </div>
                <span className="text-[13px] text-muted">{d.docDate ? `dated ${d.docDate}` : "no date found"}</span>
                <PageText doc={d} page={1} cites={[]} />
              </div>
            ))}
          </div>
          <p className="text-[13px] text-muted">Proofed answers from the newest version and notes what changed.</p>
        </section>
      ) : (
        <div className="flex flex-wrap items-start gap-7">
          <article aria-label={`Page ${n}`} className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5">
            <div>
              <h1 className="mb-1.5 font-display text-[40px] font-light leading-[1.05] tracking-[-0.02em]">{doc.name}</h1>
              <p className="text-sm text-muted">
                {doc.type} · {doc.pages ?? "?"} {doc.type === "PPTX" ? "slides" : "pages"} · {doc.docDate ? `dated ${doc.docDate}` : "no date found"} · uploaded{" "}
                {doc.added} · {preset}
              </p>
            </div>
            <div className={fit ? "[&>div]:max-w-none" : ""}>
              <PageText doc={doc} page={n} highlight={highlight} cites={cites} />
            </div>
            <p className="text-[13px] text-muted">
              Text layer shown{doc.type === "DOCX" || doc.type === "HTML" ? " (page numbers estimated for this format)" : ""}. Bright lime marks the cited
              sentence; grey marks other passages used.
            </p>
          </article>

          <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-5">
            <section>
              <h2 className="mb-2.5 font-display text-xl">Cited from this document</h2>
              {cites.length === 0 && <p className="border-t border-line py-3 text-sm text-muted">Not cited in your recent answers.</p>}
              {cites.slice(0, 8).map((c) => (
                <Link
                  key={c.sectionId}
                  href={`/documents/${id}/page/${c.page}?s=${c.sectionId}`}
                  className="grid grid-cols-[28px_minmax(0,1fr)] gap-2.5 border-t border-line py-3 text-ink no-underline hover:text-ink"
                >
                  <span className="font-mono text-xs font-medium text-lime">{c.n}</span>
                  <span className="text-sm leading-snug">
                    {c.docName}, {c.where}
                    <br />
                    <span className="font-mono text-xs text-muted">
                      page {c.page} · rerank {c.score.toFixed(2)}
                    </span>
                  </span>
                </Link>
              ))}
            </section>
            <section aria-label="Versions">
              <h2 className="mb-2.5 font-display text-xl">Versions</h2>
              {[newer, doc, older].filter(Boolean).map((d) => (
                <div key={d!.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-t border-line py-3 text-sm">
                  <Link href={`/documents/${d!.id}/page/1`} className="text-ink no-underline">
                    {d!.name}
                  </Link>
                  <MonoTag tone={d!.supersededBy ? "warn" : "ok"}>{d!.supersededBy ? "REPLACED" : "NEWEST"}</MonoTag>
                  <span className="col-span-2 text-xs text-muted">
                    {d!.docDate ? `dated ${d!.docDate}` : "no date found"}
                    {d!.id === doc.id ? " · the one you're viewing" : ""}
                  </span>
                </div>
              ))}
              {!newer && !older && (
                <p className="border-t border-line py-2.5 text-[13px] text-muted">
                  No amendment or later copy found in your library. Proofed checks titles, parties and dates on every upload.
                </p>
              )}
              {(newer || older) && (
                <Link
                  href={`/documents/${newer?.id ?? doc.id}/page/1?compare=${newer ? doc.id : older!.id}`}
                  className="mt-1 inline-flex min-h-9 items-center border border-line2 px-3 text-[13px] text-ink no-underline"
                >
                  Compare versions
                </Link>
              )}
            </section>
            {outline.length > 0 && (
              <section>
                <h2 className="mb-2.5 font-display text-xl">Where it sits</h2>
                <ol className="max-h-[360px] overflow-y-auto border-t border-line text-sm">
                  {outline.slice(0, 40).map((o, i) => (
                    <li
                      key={`${o.title}-${i}`}
                      className={cx("flex justify-between gap-3 border-b border-line py-2", o === here ? "text-lime" : o.depth ? "text-ink2" : "text-muted")}
                      style={{ paddingLeft: o.depth * 16 }}
                    >
                      <Link href={`/documents/${id}/page/${o.page}`} className="min-w-0 truncate text-inherit no-underline">
                        {o.title}
                      </Link>
                      <span className="shrink-0 font-mono text-xs text-muted">p. {o.page}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            <div className="flex flex-wrap gap-2">
              <Link href={`/documents/${id}`} className="grid min-h-11 place-items-center border border-line2 px-4 text-sm text-ink no-underline">
                Inspect sections
              </Link>
              <Link href="/chat" className="grid min-h-11 place-items-center bg-lime px-4 text-sm font-semibold text-bg no-underline hover:text-bg">
                Ask about this document
              </Link>
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
