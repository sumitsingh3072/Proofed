"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { OnbTitle, OnboardingShell } from "@/components/onboarding";
import { Button } from "@/components/ui";
import { ask, newSession } from "@/lib/api";
import { useSuggestions } from "@/lib/hooks";
import { useDb } from "@/lib/store";

export default function AskStep() {
  const router = useRouter();
  const docs = useDb((d) => d.docs);
  const ready = useMemo(() => docs.filter((d) => d.status === "ready").length, [docs]);
  const [q, setQ] = useState("");
  const suggestedQuestions = useSuggestions();
  const [busy, setBusy] = useState(false);

  async function go(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true);
    const id = await newSession(question.trim());
    ask(id, question.trim()).catch(() => {});
    router.push(`/chat/${id}`);
  }

  return (
    <OnboardingShell step={5} label="First question" wide>
      <OnbTitle title="Ask your first question" sub={`We wrote these from your ${ready} ready document${ready === 1 ? "" : "s"}. Pick one, or type your own.`} />
      <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]">
        {suggestedQuestions.map((s) => (
          <button
            key={s.q}
            onClick={() => go(s.q)}
            className="flex flex-col gap-2.5 border border-line bg-panel p-[18px] text-left text-[17px] leading-snug hover:border-lime"
          >
            {s.q}
            <span className="text-[13px] text-muted">From {s.from}</span>
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(q);
        }}
        className="flex items-center gap-2 border border-ink bg-panel p-1.5 pl-[18px]"
      >
        <label htmlFor="first-q" className="sr-only">
          Your question
        </label>
        <input
          id="first-q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Or ask anything about these documents"
          className="min-h-12 flex-1 bg-transparent text-lg outline-none"
        />
        <Button type="submit" variant="primary" size="lg" className="min-h-12 px-6" disabled={!q.trim()}>
          Ask
        </Button>
      </form>
      <div className="grid border border-line [grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))]">
        {[
          { tag: "1 2", tone: "text-lime", title: "Every claim is cited", body: "Click a number to see the exact page and sentence." },
          { tag: "Not found", tone: "text-warn", title: "No guessing", body: "If your files don't say it, Proofed tells you instead of inventing an answer." },
          { tag: "Thread", tone: "text-muted", title: "Follow-ups remember", body: 'Ask "what about Halcyon?" and it knows what you meant.' },
        ].map((p, i) => (
          <div key={p.title} className={i < 2 ? "border-line p-[18px] sm:border-r" : "p-[18px]"}>
            <span className={`font-mono text-xs ${p.tone}`}>{p.tag}</span>
            <strong className="mt-1.5 block font-medium">{p.title}</strong>
            <p className="mt-1 text-sm text-ink2">{p.body}</p>
          </div>
        ))}
      </div>
    </OnboardingShell>
  );
}
