"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, cx, H2, PageHeader } from "@/components/ui";
import { createApiKey, revokeApiKey, saveGeminiKey, saveProfile, saveThresholds, startRun } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { RetrievalProfile, Thresholds } from "@/lib/types";

const FIELDS: { k: keyof RetrievalProfile; l: string; h: string; step?: number }[] = [
  { k: "sectionTokens", l: "Section size, tokens", h: "Contracts preset" },
  { k: "overlap", l: "Overlap, tokens", h: "Repeats context across splits" },
  { k: "candidates", l: "Candidates per leg", h: "Keyword and vector each" },
  { k: "keepAfterRerank", l: "Keep after rerank", h: "Sent to the model" },
  { k: "keywordWeight", l: "Keyword weight", h: "Vector gets the rest", step: 0.1 },
  { k: "maxHops", l: "Max hops", h: "Agent retries before refusing" },
];

const GATES: { k: keyof Thresholds; n: string; op: string; step: number }[] = [
  { k: "faithfulness", n: "Faithfulness", op: "≥", step: 0.01 },
  { k: "relevance", n: "Answer relevance", op: "≥", step: 0.01 },
  { k: "recall", n: "Context recall", op: "≥", step: 0.01 },
  { k: "p95", n: "p95 latency, s", op: "≤", step: 0.1 },
  { k: "cost", n: "Cost per query, $", op: "≤", step: 0.001 },
];

const section = "flex min-w-0 flex-col gap-4 border border-line bg-panel p-5";
const input = "min-h-10 border border-line2 bg-bg px-3 text-ink outline-none focus:border-ink";

export function Settings() {
  const router = useRouter();
  const saved = useDb((d) => d.profile);
  const savedT = useDb((d) => d.thresholds);
  const collection = useDb((d) => d.collection);
  const keys = useDb((d) => d.apiKeys);
  const last4 = useDb((d) => d.geminiKeyLast4);
  const [p, setP] = useState(saved);
  const [t, setT] = useState(savedT);
  const [gemini, setGemini] = useState("");
  const [newKey, setNewKey] = useState<{ name: string; secret?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(p) !== JSON.stringify(saved) || JSON.stringify(t) !== JSON.stringify(savedT) || gemini !== "";

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <PageHeader
        eyebrow={`Settings · ${collection?.name ?? "Personal workspace"}`}
        title={`Default profile v${saved.version}, gated on five scores`}
        actions={
          <>
            <Button
              disabled={!dirty}
              onClick={() => {
                setP(saved);
                setT(savedT);
                setGemini("");
              }}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              disabled={!dirty || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await Promise.all([saveProfile(p), saveThresholds(t), gemini ? saveGeminiKey(gemini) : null]);
                } catch {
                  setBusy(false);
                  return;
                }
                setGemini("");
                try {
                  await startRun(`Profile v${saved.version + 1}`);
                } catch {
                  /* a run is already going, or no golden questions yet; the new profile is still saved */
                }
                setBusy(false);
                router.push("/evals/runs");
              }}
            >
              {busy ? "Saving…" : `Save as v${saved.version + 1} and run evals`}
            </Button>
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <section className={section}>
          <H2>Retrieval profile</H2>
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
            {FIELDS.map((f) => (
              <label key={f.k} className="flex flex-col gap-1.5 text-sm text-ink2">
                {f.l}
                <input
                  type="number"
                  step={f.step ?? 1}
                  min={0}
                  value={p[f.k] as number}
                  onChange={(e) => setP({ ...p, [f.k]: Number(e.target.value) })}
                  className={cx(input, "font-mono")}
                />
                <span className="text-xs text-muted">{f.h}</span>
              </label>
            ))}
          </div>
          <label htmlFor="rr" className="flex flex-col gap-1.5 text-sm text-ink2">
            Reranker
            <select id="rr" value={p.reranker} onChange={(e) => setP({ ...p, reranker: e.target.value })} className={input}>
              <option value="MiniLM-L6 cross-encoder">MiniLM cross-encoder (runs on server, free)</option>
              {["bge-reranker-base (needs 1 GB RAM)", "Cohere rerank (API key)"].map((o) => (
                <option key={o} disabled>
                  {o} · not available yet
                </option>
              ))}
            </select>
          </label>
        </section>

        <section className={section}>
          <H2>Model</H2>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm text-ink2">Answers, rewrites and eval judging</legend>
            {(
              [
                ["gemini", "Gemini Flash", "Free tier · rate limited"],
                ["claude", "Claude", "Not available in this build yet"],
              ] as const
            ).map(([v, name, sub]) => (
              <label key={v} className={cx("flex cursor-pointer items-center gap-3 border p-3.5", p.model === v ? "border-lime bg-tint2" : "border-line")}>
                <input
                  type="radio"
                  name="m"
                  disabled={v === "claude"}
                  checked={p.model === v}
                  onChange={() => setP({ ...p, model: v })}
                  className="h-[18px] w-[18px]"
                />
                <span className="flex-1">
                  {name}
                  <br />
                  <span className="text-[13px] text-muted">{sub}</span>
                </span>
                {saved.model === v && <span className="font-mono text-xs text-lime">In use</span>}
              </label>
            ))}
          </fieldset>
          <label htmlFor="ak" className="flex flex-col gap-1.5 text-sm text-ink2">
            Gemini API key (optional: without one, answers are extracted from the passages instead of written by the model)
            <input
              id="ak"
              type="password"
              autoComplete="off"
              value={gemini}
              placeholder={`••••••••••••••••••••${last4}`}
              onChange={(e) => setGemini(e.target.value)}
              className={cx(input, "font-mono")}
            />
            <span className="text-xs text-muted">Stored encrypted on the server. Never shown again after saving.</span>
          </label>
        </section>

        <section className={section}>
          <H2>CI gate</H2>
          <p className="text-sm text-muted">A pull request fails if any score crosses its limit.</p>
          {GATES.map((g) => (
            <div key={g.k} className="flex items-center gap-3 border-t border-line pt-3 text-sm">
              <span className="flex-1">{g.n}</span>
              <span className="font-mono text-muted">{g.op}</span>
              <input
                aria-label={`${g.n} limit`}
                type="number"
                step={g.step}
                min={0}
                value={t[g.k]}
                onChange={(e) => setT({ ...t, [g.k]: Number(e.target.value) })}
                className={cx(input, "w-28 font-mono")}
              />
            </div>
          ))}
        </section>

        <section className={section}>
          <H2>API keys for scripts</H2>
          <p className="text-sm text-muted">Use these from CI or your own code. They act as you and see only your documents.</p>
          {keys.map((k) => (
            <div key={k.id} className="flex items-center gap-3 border-t border-line pt-3 text-sm">
              <span className="flex-1">
                {k.name}
                <br />
                <span className="font-mono text-xs text-muted">{k.prefix}</span>
              </span>
              <span className="text-[13px] text-muted">{k.lastUsed}</span>
              <Button size="sm" variant="danger" onClick={() => revokeApiKey(k.id)}>
                Revoke
              </Button>
            </div>
          ))}
          {newKey?.secret ? (
            <div role="status" className="flex flex-col gap-2 border border-lime bg-tint2 p-3 text-sm">
              <strong className="font-medium">Copy this key now. It won&apos;t be shown again.</strong>
              <code className="break-all font-mono text-xs text-lime">{newKey.secret}</code>
              <div className="flex gap-2">
                <Button size="sm" variant="light" onClick={() => navigator.clipboard?.writeText(newKey.secret!)}>
                  Copy
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setNewKey(null)}>
                  Done
                </Button>
              </div>
            </div>
          ) : newKey ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newKey.name.trim()) createApiKey(newKey.name.trim()).then((secret) => setNewKey({ name: newKey.name, secret }));
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                aria-label="Key name"
                autoFocus
                placeholder="Key name, e.g. Staging CI"
                value={newKey.name}
                onChange={(e) => setNewKey({ name: e.target.value })}
                className={cx(input, "min-w-[200px] flex-1")}
              />
              <Button type="submit" variant="primary" disabled={!newKey.name.trim()}>
                Create
              </Button>
              <Button variant="ghost" onClick={() => setNewKey(null)}>
                Cancel
              </Button>
            </form>
          ) : (
            <Button className="self-start" onClick={() => setNewKey({ name: "" })}>
              Create key
            </Button>
          )}
        </section>
      </div>
    </main>
  );
}
