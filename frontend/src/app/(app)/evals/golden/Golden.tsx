"use client";

import { useRef, useState } from "react";
import { Button, cx, Field, PageHeader } from "@/components/ui";
import { addGolden, dismissFeedback, removeGolden } from "@/lib/api";
import { useDb } from "@/lib/store";

function score(s: number | "refused" | null) {
  if (s === null) return <span className="text-muted">Not run</span>;
  if (s === "refused") return <span className="text-bad">Refused</span>;
  return <span className={s >= 0.85 ? "text-lime" : "text-warn"}>{s.toFixed(2)}</span>;
}

export function Golden() {
  const golden = useDb((d) => d.golden);
  const inbox = useDb((d) => d.inbox);
  const [form, setForm] = useState<{ question: string; reference: string; sources: string; feedbackId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const csv = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form?.question.trim() || !form.reference.trim()) return;
    setBusy(true);
    try {
      await addGolden(form.question.trim(), form.reference.trim(), form.sources.split(",").map((s) => s.trim()).filter(Boolean), form.feedbackId);
      setForm(null);
    } catch {
      setNote("Couldn't save that question. Try again.");
    }
    setBusy(false);
  }

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <PageHeader
        eyebrow="Evals · Golden set"
        title={`${golden.length} question${golden.length === 1 ? "" : "s"} with known answer${golden.length === 1 ? "" : "s"}${inbox.length ? `, ${inbox.length} new one${inbox.length === 1 ? "" : "s"} waiting` : ""}`}
        actions={
          <>
            <Button onClick={() => csv.current?.click()}>Import CSV</Button>
            <input
              ref={csv}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                const rows = (await f.text()).split(/\r?\n/).slice(1).filter(Boolean);
                for (const r of rows) {
                  const [question, reference, sources = ""] = r.split(",").map((x) => x.replace(/^"|"$/g, "").trim());
                  if (question && reference) await addGolden(question, reference, sources.split(";").filter(Boolean));
                }
                setNote(`Imported ${rows.length} row${rows.length === 1 ? "" : "s"}. Columns: question, reference, sources (separated by ;).`);
              }}
            />
            <Button variant="primary" onClick={() => setForm({ question: "", reference: "", sources: "" })}>
              Add question
            </Button>
          </>
        }
      />
      {note && (
        <p role="status" className="text-sm text-lime">
          {note}
        </p>
      )}
      {form && (
        <form onSubmit={save} className="grid gap-3 border border-line2 bg-panel p-4 md:grid-cols-2">
          <Field label="Question" value={form.question} onChange={(e) => setForm({ ...form, question: e.target.value })} className="md:col-span-2" autoFocus />
          <Field label="Reference answer" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          <Field label="Expected sources" hint="Comma separated, e.g. Northwind MSA §12.2" value={form.sources} onChange={(e) => setForm({ ...form, sources: e.target.value })} />
          <div className="flex gap-2 md:col-span-2">
            <Button type="submit" variant="primary" disabled={busy || !form.question.trim() || !form.reference.trim()}>
              {busy ? "Saving…" : "Save question"}
            </Button>
            <Button variant="ghost" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap items-start gap-6">
        <section aria-label="Questions" className="min-w-0 flex-[999_1_560px]">
          <div className="overflow-x-auto border border-line">
            <table className="w-full min-w-[480px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-panel text-left text-[13px] text-muted">
                  <th className="w-12 px-3 py-2.5 font-normal">#</th>
                  <th className="px-3 py-2.5 font-normal">Question and reference answer</th>
                  <th className="px-3 py-2.5 font-normal">Expected sources</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-normal">Last score</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {golden.map((q) => (
                  <tr key={q.id} className="group border-b border-line last:border-b-0">
                    <td className="px-3 py-3 align-top font-mono text-xs text-muted">{q.n}</td>
                    <td className="px-3 py-3 align-top">
                      {q.question}
                      <br />
                      <span className="text-[13px] text-muted">{q.reference}</span>
                    </td>
                    <td className="px-3 py-3 align-top text-[13px] text-ink2">{q.sources.join(", ")}</td>
                    <td className="px-3 py-3 align-top font-mono text-[13px]">{score(q.lastScore)}</td>
                    <td className="px-2 align-top">
                      <button
                        aria-label={`Remove question ${q.n}`}
                        onClick={() => removeGolden(q.id)}
                        className="h-9 w-9 text-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-bad"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2.5 text-[13px] text-muted">Score is faithfulness from the last run.</p>
        </section>
        <aside id="inbox" aria-label="Feedback inbox" className="flex min-w-0 flex-[1_1_300px] scroll-mt-6 flex-col gap-3 border border-line bg-panel p-4">
          <h2 className="font-display text-xl">
            Feedback inbox <span className={cx("font-mono text-sm", inbox.length ? "text-warn" : "text-muted")}>{inbox.length}</span>
          </h2>
          <p className="text-[13px] text-muted">Answers rated not helpful. Add the right answer to turn one into a test.</p>
          {inbox.length === 0 && <p className="border-t border-line pt-3 text-sm text-ink2">Nothing waiting. Ratings from chat land here.</p>}
          {inbox.map((i) => (
            <article key={i.id} className="flex flex-col gap-1.5 border-t border-line pt-3">
              <span className="text-sm">{i.question}</span>
              <span className="text-[13px] italic text-warn">&ldquo;{i.comment}&rdquo;</span>
              <span className="text-xs text-muted">{i.when}</span>
              <div className="mt-1 flex gap-2">
                <Button
                  size="sm"
                  variant="light"
                  onClick={() => {
                    setForm({ question: i.question, reference: "", sources: "", feedbackId: i.id });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  Add to golden set
                </Button>
                <Button size="sm" variant="ghost" onClick={() => dismissFeedback(i.id)}>
                  Dismiss
                </Button>
              </div>
            </article>
          ))}
        </aside>
      </div>
    </main>
  );
}
