"use client";

import { useState } from "react";
import { Button, cx, PageHeader } from "@/components/ui";
import { ApiError, runPlayground, saveProfile } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { RankedRow } from "@/lib/types";

type Cols = { keyword: RankedRow[]; vector: RankedRow[]; fused: RankedRow[]; reranked: RankedRow[] };

export function Playground() {
  const profile = useDb((d) => d.profile);
  const ready = useDb((d) => d.docs.some((x) => x.status === "ready"));
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState(profile.candidates);
  const [weight, setWeight] = useState(Math.round(profile.keywordWeight * 10));
  const [rerank, setRerank] = useState(true);
  const [ran, setRan] = useState<{ rerank: boolean; data: Cols; ms: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

  const cols = ran
    ? [
        { name: "Keyword", sub: "Postgres full-text, top 6 shown", rows: ran.data.keyword },
        { name: "Vector", sub: "bge-small, cosine, top 6 shown", rows: ran.data.vector },
        { name: "Fused", sub: "Reciprocal rank fusion (score ×100)", rows: ran.data.fused },
        ...(ran.rerank ? [{ name: "Reranked", sub: `MiniLM cross-encoder, keep ${profile.keepAfterRerank}`, rows: ran.data.reranked }] : []),
      ]
    : [];
  const playgroundExpected = ran?.data.reranked[0]?.id;
  const fusedRank = ran?.data.fused.find((r) => r.id === playgroundExpected)?.rank;
  const headline = !ran
    ? "See how each search leg ranks your sections"
    : !ran.rerank
      ? fusedRank
        ? `Without reranking, the reranker's pick sits ${ordinal(fusedRank)}`
        : "Fusion alone, no reranking"
      : fusedRank && fusedRank > 1
        ? `The reranker moves the best section from ${ordinal(fusedRank)} to 1st`
        : fusedRank === 1
          ? "Fusion and the reranker agree on the top section"
          : "The reranker found the best section outside the fused top 6";

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);
    const t0 = performance.now();
    try {
      const data = await runPlayground(query.trim(), { candidates, keywordWeight: weight / 10 });
      setRan({ rerank, data, ms: Math.round(performance.now() - t0) });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The search failed. Try again.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <PageHeader
        eyebrow={`Retrieval playground · profile: default v${profile.version}`}
        title={headline}
        actions={
          <Button
            variant="secondary"
            onClick={async () => {
              await saveProfile({ ...profile, candidates, keywordWeight: weight / 10 });
              setSaved(profile.version + 1);
            }}
          >
            {saved ? `Saved as v${saved}` : `Save as profile v${profile.version + 1}`}
          </Button>
        }
      />
      <form
        onSubmit={run}
        className="grid items-end gap-4 border border-line bg-panel p-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))]"
      >
        <label htmlFor="pq" className="col-span-full flex flex-col gap-1.5 text-sm text-ink2">
          Query
          <input id="pq" placeholder="e.g. How much notice to cancel before it renews?" value={query} onChange={(e) => setQuery(e.target.value)} className="min-h-11 border border-line2 bg-bg px-3 text-base text-ink outline-none focus:border-ink" />
        </label>
        <label htmlFor="tk" className="flex flex-col gap-1.5 text-sm text-ink2">
          <span className="flex justify-between">
            Candidates per leg <span className="font-mono text-ink">{candidates}</span>
          </span>
          <input id="tk" type="range" min={5} max={50} value={candidates} onChange={(e) => setCandidates(+e.target.value)} />
        </label>
        <label htmlFor="fw" className="flex flex-col gap-1.5 text-sm text-ink2">
          <span className="flex justify-between">
            Keyword / vector weight
            <span className="whitespace-nowrap font-mono text-ink">
              {(weight / 10).toFixed(1)} / {(1 - weight / 10).toFixed(1)}
            </span>
          </span>
          <input id="fw" type="range" min={0} max={10} value={weight} onChange={(e) => setWeight(+e.target.value)} />
        </label>
        <label htmlFor="rk" className="flex min-h-11 items-center gap-2.5 text-sm">
          <input id="rk" type="checkbox" checked={rerank} onChange={(e) => setRerank(e.target.checked)} className="h-[18px] w-[18px]" />
          Rerank, keep top {profile.keepAfterRerank}
        </label>
        <Button type="submit" variant="primary" className="min-h-11" disabled={running || !query.trim() || !ready}>
          {running ? "Running…" : "Run"}
        </Button>
      </form>

      {error && <p className="text-sm text-bad">{error}</p>}
      {!ready && <p className="text-sm text-ink2">Add a document in Library first; the playground searches your own sections.</p>}
      <div className={cx("grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))]", running && "opacity-50")}>
        {cols.map((col) => (
          <section key={col.name} aria-label={col.name} className={cx("border bg-panel", col.name === "Reranked" ? "border-lime" : "border-line")}>
            <div className="border-b border-line px-4 py-3">
              <strong className="font-medium">{col.name}</strong>
              <br />
              <span className="text-[13px] text-muted">{col.sub}</span>
            </div>
            {col.rows.map((r) => {
              const hit = r.id === playgroundExpected;
              return (
                <div
                  key={r.id + r.rank}
                  className={cx("grid grid-cols-[24px_minmax(0,1fr)_auto] gap-2.5 border-b border-line px-4 py-2.5 last:border-b-0", hit && "bg-tint")}
                >
                  <span className={cx("font-mono text-xs", hit ? "text-lime" : "text-muted")}>{r.rank}</span>
                  <span className="text-sm leading-snug">
                    {r.title}
                    <br />
                    <span className="text-xs text-muted">{r.doc}</span>
                  </span>
                  <span className="text-right font-mono text-xs text-ink2">
                    {r.score}
                    {r.move && (
                      <>
                        <br />
                        <span className={r.move.startsWith("↑") ? "text-lime" : "text-bad"}>{r.move}</span>
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      {ran && (
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted">
          <span className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 bg-tint outline outline-1 outline-lime" />
            The reranker&apos;s top section, traced through each leg
          </span>
          <span>Round trip {ran.ms} ms, all four legs</span>
        </div>
      )}
    </main>
  );
}

function ordinal(n: number) {
  return `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4] || "th"}`;
}
