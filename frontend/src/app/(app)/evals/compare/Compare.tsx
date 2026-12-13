"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, cx } from "@/components/ui";
import { ApiError, compareRuns, saveProfile, startRun } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { PerQuestionDiff } from "@/lib/types";

const f2 = (n: number) => n.toFixed(2);

export function Compare() {
  const router = useRouter();
  const params = useSearchParams();
  const runs = useDb((d) => d.runs);
  const t = useDb((d) => d.thresholds);
  const profile = useDb((d) => d.profile);
  const golden = useDb((d) => d.golden);
  const done = useMemo(() => runs.filter((r) => r.gate !== "running"), [runs]);
  const b = done.find((r) => r.n === Number(params.get("b"))) ?? done[0];
  const a = done.find((r) => r.n === Number(params.get("a"))) ?? done.find((r) => r.n < (b?.n ?? 0)) ?? done[1];
  const [regressedOnly, setRegressedOnly] = useState(false);
  const [sel, setSel] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; rows: PerQuestionDiff[] } | null>(null);
  const key = `${a?.id}:${b?.id}`;
  useEffect(() => {
    if (!a || !b) return;
    let live = true;
    compareRuns(a.id, b.id)
      .then((r) => {
        if (!live) return;
        const sorted = [...r.rows].sort((x, y) => Number(!!y.regressed) - Number(!!x.regressed) || x.recall[1] - x.recall[0] - (y.recall[1] - y.recall[0]));
        setLoaded({ key: `${a.id}:${b.id}`, rows: sorted });
        setSel(0);
      })
      .catch(() => live && setLoaded({ key: `${a.id}:${b.id}`, rows: [] }));
    return () => {
      live = false;
    };
  }, [a, b]);
  const compareRows = loaded?.key === key ? loaded.rows : [];

  if (!a || !b) {
    return (
      <main className="px-[clamp(20px,4vw,48px)] py-7">
        <p className="text-ink2">You need at least two finished runs to compare.</p>
        <Link href="/evals/runs">Go to runs</Link>
      </main>
    );
  }

  const metrics = [
    { name: "Faithfulness", before: a.faithfulness, after: b.faithfulness, fmt: f2, gate: `≥ ${f2(t.faithfulness)}`, ok: b.faithfulness >= t.faithfulness, higher: true, max: 1 },
    { name: "Answer relevance", before: a.relevance, after: b.relevance, fmt: f2, gate: `≥ ${f2(t.relevance)}`, ok: b.relevance >= t.relevance, higher: true, max: 1 },
    { name: "Context recall", before: a.recall, after: b.recall, fmt: f2, gate: `≥ ${f2(t.recall)}`, ok: b.recall >= t.recall, higher: true, max: 1 },
    { name: "p95 latency", before: a.p95, after: b.p95, fmt: (n: number) => `${n.toFixed(1)} s`, gate: `≤ ${t.p95.toFixed(1)} s`, ok: b.p95 <= t.p95, higher: false, max: t.p95 },
    { name: "Cost per query", before: a.cost, after: b.cost, fmt: (n: number) => `$${n.toFixed(4)}`, gate: `≤ $${t.cost.toFixed(3)}`, ok: b.cost <= t.cost, higher: false, max: t.cost },
  ];
  const passed = metrics.every((m) => m.ok);
  const recallDelta = Math.round((b.recall - a.recall) * 100);
  const rows = regressedOnly ? compareRows.filter((r) => r.regressed) : compareRows;
  const s: PerQuestionDiff | undefined = compareRows[sel];
  const regressed = compareRows.filter((r) => r.regressed).length;

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <header className="flex flex-wrap items-start gap-6 border-b border-line pb-[18px]">
        <div className="min-w-0 flex-[999_1_480px]">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-muted">
            <label className="flex items-center gap-1">
              Run
              <select aria-label="Baseline run" value={a.n} onChange={(e) => router.replace(`/evals/compare?a=${e.target.value}&b=${b.n}`)} className="bg-transparent text-ink">
                {done.map((r) => (
                  <option key={r.id} value={r.n} className="bg-panel">
                    {r.n}
                  </option>
                ))}
              </select>
            </label>
            →
            <label className="flex items-center gap-1">
              Run
              <select aria-label="Compared run" value={b.n} onChange={(e) => router.replace(`/evals/compare?a=${a.n}&b=${e.target.value}`)} className="bg-transparent text-ink">
                {done.map((r) => (
                  <option key={r.id} value={r.n} className="bg-panel">
                    {r.n}
                  </option>
                ))}
              </select>
            </label>
            · {golden.length} golden questions · commit {b.commit}
          </div>
          <h1 className="font-display text-[clamp(32px,3.4vw,46px)] font-light leading-[1.05] tracking-[-0.025em]">
            {b.change} {recallDelta >= 0 ? "lifts" : "drops"} context recall by {Math.abs(recallDelta)} point{Math.abs(recallDelta) === 1 ? "" : "s"}
          </h1>
          <p className="mt-3 max-w-[70ch] text-ink2">
            Run {b.n}: {b.change}. Latency {b.p95 >= a.p95 ? "rose" : "fell"} {Math.abs(b.p95 - a.p95).toFixed(1)} s{" "}
            {b.p95 <= t.p95 ? "but stays under the gate" : "and crosses the gate"}. {regressed} question{regressed === 1 ? "" : "s"} regressed.
          </p>
        </div>
        <div className={cx("flex min-w-0 flex-[1_1_260px] flex-col gap-2.5 border p-4", passed ? "border-lime bg-tint2" : "border-bad")}>
          <strong className={cx("font-medium", passed ? "text-lime" : "text-bad")}>CI gate {passed ? "passed" : "failed"}</strong>
          <p className="text-sm text-ink2">
            {passed ? "All 5 thresholds met. Safe to promote this profile to default." : `Failed on ${metrics.filter((m) => !m.ok).map((m) => m.name.toLowerCase()).join(", ")}.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!passed}
              onClick={async () => {
                await saveProfile(profile);
                setMsg(`Run ${b.n} promoted. Default profile is now v${profile.version + 1}.`);
              }}
            >
              Promote run {b.n}
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await startRun(`Rerun of ${b.n}: ${b.change}`);
                  router.push("/evals/runs");
                } catch (e) {
                  setMsg(e instanceof ApiError ? e.message : "Couldn't start the run.");
                }
              }}
            >
              Rerun
            </Button>
          </div>
          {msg && (
            <p role="status" className="text-[13px] text-lime">
              {msg}
            </p>
          )}
        </div>
      </header>

      <section aria-label="Metrics" className="grid border border-line [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
        {metrics.map((m, i) => {
          const d = m.after - m.before;
          const good = m.higher ? d >= 0 : d <= 0;
          const deltaTxt =
            m.name === "Cost per query" ? `${d >= 0 ? "+" : ""}${Math.round((d / (m.before || 1)) * 100)}%` : m.name === "p95 latency" ? `${d >= 0 ? "+" : ""}${d.toFixed(1)} s` : `${d >= 0 ? "+" : ""}${f2(d)}`;
          return (
            <div key={m.name} className={cx("flex flex-col gap-2 border-line p-4", i < 4 && "border-r")}>
              <span className="text-[13px] text-muted">{m.name}</span>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-[30px] font-light">{m.fmt(m.after)}</span>
                <span className={cx("font-mono text-xs", good ? "text-lime" : "text-warn")}>{deltaTxt}</span>
              </div>
              <div className="flex flex-col gap-1" aria-hidden="true">
                <div className="h-1 bg-line">
                  <div className="h-1 bg-bar" style={{ width: `${Math.min(100, (m.before / m.max) * 100)}%` }} />
                </div>
                <div className="h-1 bg-line">
                  <div className={cx("h-1", good ? "bg-lime" : "bg-warn")} style={{ width: `${Math.min(100, (m.after / m.max) * 100)}%` }} />
                </div>
              </div>
              <span className="text-xs text-muted">
                was {m.fmt(m.before)} · gate {m.gate}
              </span>
            </div>
          );
        })}
      </section>

      <div className="flex flex-wrap items-start gap-6">
        <section aria-label="Per question" className="min-w-0 flex-[999_1_560px]">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="font-display text-xl">Per question</h2>
            <span className="text-[13px] text-muted">Sorted by change</span>
            <Button size="sm" variant={regressedOnly ? "light" : "secondary"} aria-pressed={regressedOnly} onClick={() => setRegressedOnly((r) => !r)} className="ml-auto">
              Regressed only
            </Button>
          </div>
          <div className="overflow-x-auto border border-line">
            <table className="w-full min-w-[620px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-panel text-left text-[13px] text-muted">
                  {["Question", "Recall", "Faithful", "Hops", "Change"].map((h) => (
                    <th key={h} className="px-3 py-2.5 font-normal">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const idx = compareRows.indexOf(r);
                  const ch = r.regressed ? "Regressed" : r.recall[1] > r.recall[0] ? "Improved" : "Same";
                  return (
                    <tr
                      key={r.question}
                      onClick={() => setSel(idx)}
                      className={cx("cursor-pointer border-b border-line last:border-b-0", r.regressed && "bg-[#1f1a15]", idx === sel && "outline outline-1 -outline-offset-1 outline-line2")}
                    >
                      <td className="px-3 py-3">
                        <button className="text-left" onClick={() => setSel(idx)}>
                          {r.question}
                        </button>
                      </td>
                      <td className="px-3 font-mono text-[13px]">
                        {f2(r.recall[0])} → {f2(r.recall[1])}
                      </td>
                      <td className="px-3 font-mono text-[13px]">
                        {f2(r.faithful[0])} → {typeof r.faithful[1] === "number" ? f2(r.faithful[1]) : r.faithful[1]}
                      </td>
                      <td className="px-3 font-mono text-[13px]">{r.hops}</td>
                      <td className={cx("px-3 text-[13px]", ch === "Improved" ? "text-lime" : ch === "Regressed" ? "text-warn" : "text-muted")}>{ch}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2.5 text-[13px] text-muted">
            {loaded?.key === key
              ? `Showing ${rows.length} of ${compareRows.length} questions answered in both runs.`
              : "Loading per-question results…"}
          </p>
        </section>
        {s && (
        <aside aria-label="Selected question" className="flex min-w-0 flex-[1_1_300px] flex-col gap-3 border border-line bg-panel p-5">
          <span className={cx("font-mono text-xs", s.regressed ? "text-warn" : "text-lime")}>{s.regressed ? "REGRESSED" : "SELECTED"}</span>
          <h3 className="font-display text-xl font-normal leading-snug">{s.question}</h3>
          {s.regressed ? (
            <p className="border-t border-line pt-3 text-sm text-ink2">
              Recall fell from {f2(s.recall[0])} to {f2(s.recall[1])}
              {s.faithful[1] === "refused" ? " and the answer was refused" : ""}. Run {b.n} used profile v{b.profileVersion ?? "?"}; try the question in
              the playground to see which sections each leg ranks.
            </p>
          ) : (
            <p className="border-t border-line pt-3 text-sm text-ink2">
              Recall {f2(s.recall[0])} → {f2(s.recall[1])} in {s.hops} hop{s.hops === 1 ? "" : "s"}. Open the trace to see which passages were kept.
            </p>
          )}
          <div className="flex flex-wrap gap-3 text-sm">
            <a href="https://cloud.langfuse.com" target="_blank" rel="noreferrer">
              Open trace in Langfuse
            </a>
            <Link href="/playground">Try in playground</Link>
          </div>
        </aside>
        )}
      </div>
    </main>
  );
}
