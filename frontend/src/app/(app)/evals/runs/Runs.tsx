"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bar, Button, ButtonLink, cx, Field, PageHeader } from "@/components/ui";
import { ApiError, cancelRun, driveRun, startRun } from "@/lib/api";
import { useDb } from "@/lib/store";

const f2 = (n: number) => n.toFixed(2);

export function Runs() {
  const runs = useDb((d) => d.runs);
  const golden = useDb((d) => d.golden);
  const thresholds = useDb((d) => d.thresholds);
  const [newRun, setNewRun] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const running = runs.find((r) => r.gate === "running");
  const done = useMemo(() => runs.filter((r) => r.gate !== "running"), [runs]);
  const trend = useMemo(() => [...done].slice(0, 10).reverse(), [done]);

  useEffect(() => {
    if (running) driveRun(running.id);
  }, [running]);

  // Zoom the y-axis to the data so a few points of recall are visible.
  const lo = Math.max(0, Math.floor((Math.min(thresholds.recall, ...trend.map((t) => t.recall)) - 0.1) * 10) / 10);
  const hi = Math.min(1, Math.ceil((Math.max(thresholds.recall, ...trend.map((t) => t.recall)) + 0.05) * 10) / 10);
  const pos = (v: number) => ((v - lo) / (hi - lo || 1)) * 100;

  const first = trend[0];
  const lastRun = trend[trend.length - 1];
  const headline =
    first && lastRun && first !== lastRun
      ? `Context recall ${lastRun.recall >= first.recall ? "up" : "down"} from ${f2(first.recall)} to ${f2(lastRun.recall)} over ${trend.length === 10 ? "ten" : trend.length} runs`
      : lastRun
        ? `First run ${lastRun.gate === "passed" ? "passed" : "failed"} the gate with context recall ${f2(lastRun.recall)}`
        : "Run the golden set to start tracking quality";
  const [a, b] = [done[1], done[0]];

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <PageHeader
        eyebrow={`Evals · ${runs.length} run${runs.length === 1 ? "" : "s"} on ${golden.length} golden question${golden.length === 1 ? "" : "s"}`}
        title={headline}
        actions={
          <>
            {a && b && (
              <ButtonLink href={`/evals/compare?a=${a.n}&b=${b.n}`}>
                Compare {a.n} and {b.n}
              </ButtonLink>
            )}
            <Button variant="primary" onClick={() => setNewRun("")} disabled={!!running}>
              New run
            </Button>
          </>
        }
      />
      {newRun !== null && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await startRun(newRun.trim() || "Manual run");
              setNewRun(null);
              setError(null);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : "Couldn't start the run.");
            }
          }}
          className="flex flex-wrap items-end gap-2 border border-line2 bg-panel p-4"
        >
          <Field
            label="What changed since the last run?"
            placeholder="e.g. Rerank keep 8 instead of 5"
            value={newRun}
            onChange={(e) => setNewRun(e.target.value)}
            className="min-w-[260px] flex-1"
            autoFocus
            error={error}
          />
          <Button type="submit" variant="primary" className="min-h-11">
            Start run
          </Button>
          <Button variant="ghost" className="min-h-11" onClick={() => setNewRun(null)}>
            Cancel
          </Button>
        </form>
      )}

      <div className="flex flex-wrap items-stretch gap-4">
        <section aria-label="Context recall by run" className="min-w-0 flex-[999_1_520px] border border-line bg-panel p-5">
          <div className="mb-4 flex justify-between text-sm">
            <strong className="font-medium">Context recall, last {trend.length === 1 ? "run" : `${trend.length} runs`}</strong>
            <span className="font-mono text-xs text-warn">gate {f2(thresholds.recall)}</span>
          </div>
          <div className="relative flex h-[160px] items-end gap-1 border-b border-line2 sm:gap-2">
            <div className="absolute inset-x-0 border-t border-dashed border-warn" style={{ bottom: `${pos(thresholds.recall)}%` }} aria-hidden="true" />
            {trend.map((t, i) => (
              <div key={t.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                <span className="font-mono text-[10px] text-ink2 sm:text-[11px]">{f2(t.recall)}</span>
                <div className={cx("w-full", i === trend.length - 1 ? "bg-lime" : t.recall >= thresholds.recall ? "bg-bar" : "bg-[#4a3a2a]")} style={{ height: `${pos(t.recall)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-2 font-mono text-[11px] text-muted">
            {trend.map((t) => (
              <span key={t.id} className="flex-1 text-center">
                {t.n}
              </span>
            ))}
          </div>
        </section>
        <aside aria-label="Running now" aria-live="polite" className="flex min-w-0 flex-[1_1_260px] flex-col gap-2.5 border border-line bg-panel p-5">
          {running ? (
            <>
              <span className="font-mono text-xs text-lime">RUNNING · RUN {running.n}</span>
              <strong className="font-medium">{running.change}</strong>
              <Bar pct={(running.progress![0] / running.progress![1]) * 100} />
              <span className="text-sm text-ink2">
                {running.progress![0]} of {running.progress![1]} questions · about {Math.max(1, Math.ceil(((running.progress![1] - running.progress![0]) * 10) / 60))} min left
              </span>
              <span className="text-[13px] text-muted">Gemini free tier: requests are paced, so runs take a few minutes.</span>
              <Button size="sm" variant="danger" className="mt-auto self-start" onClick={() => cancelRun(running.id)}>
                Cancel run
              </Button>
            </>
          ) : (
            <>
              <span className="font-mono text-xs text-muted">IDLE</span>
              <p className="text-sm text-ink2">No run in progress. Start one after changing settings, or from CI with an API key.</p>
            </>
          )}
        </aside>
      </div>

      <div className="overflow-x-auto border border-line">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-panel text-left text-[13px] text-muted">
              {["Run", "Change", "Commit", "Faithful", "Relevance", "Recall", "p95", "Cost / q", "Gate"].map((h) => (
                <th key={h} className="px-3 py-2.5 font-normal">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const isRun = r.gate === "running";
              const m = (v: number, ok: boolean, txt: string) => <span className={isRun ? "text-muted" : ok ? "text-ink" : "text-bad"}>{isRun ? "—" : txt}</span>;
              return (
                <tr key={r.id} className="border-b border-line last:border-b-0">
                  <td className="px-3 py-3">
                    <Link href={`/evals/compare?a=${r.n - 1}&b=${r.n}`}>{r.n}</Link>
                    <br />
                    <span className="text-xs text-muted">{r.when}</span>
                  </td>
                  <td className="px-3">{r.change}</td>
                  <td className="px-3 font-mono text-xs text-ink2">{r.commit}</td>
                  <td className="px-3 font-mono text-[13px]">{m(r.faithfulness, r.faithfulness >= thresholds.faithfulness, f2(r.faithfulness))}</td>
                  <td className="px-3 font-mono text-[13px]">{m(r.relevance, r.relevance >= thresholds.relevance, f2(r.relevance))}</td>
                  <td className="px-3 font-mono text-[13px]">{m(r.recall, r.recall >= thresholds.recall, f2(r.recall))}</td>
                  <td className="px-3 font-mono text-[13px]">{m(r.p95, r.p95 <= thresholds.p95, `${r.p95.toFixed(1)} s`)}</td>
                  <td className="px-3 font-mono text-[13px]">{m(r.cost, r.cost <= thresholds.cost, `$${r.cost.toFixed(4)}`)}</td>
                  <td className="px-3 font-mono text-xs">
                    {r.gate === "passed" && <span className="text-lime">PASSED</span>}
                    {r.gate === "failed" && <span className="text-bad">FAILED · {r.failedOn}</span>}
                    {r.gate === "running" && <span className="text-ink">RUNNING</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[13px] text-muted">Runs from CI are marked with their commit; manual runs show &ldquo;local&rdquo;.</p>
    </main>
  );
}
