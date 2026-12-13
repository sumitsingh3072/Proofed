"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, ask, newSession } from "@/lib/api";
import { useSuggestions } from "@/lib/hooks";
import { useDb } from "@/lib/store";
import type { DocType } from "@/lib/types";
import { AnswerBlock, Composer, SourcePanel, Thinking } from "./chat";
import { ScopeBar, useScope } from "./ScopeBar";
import { ButtonLink } from "./ui";

export function ChatView({ sessionId }: { sessionId?: string }) {
  const router = useRouter();
  const sessions = useDb((d) => d.sessions);
  const docs = useDb((d) => d.docs);
  const session = useMemo(() => sessions.find((s) => s.id === sessionId), [sessions, sessionId]);
  const [type, setType] = useState<DocType | "All">("All");
  const { inScope } = useScope(type);
  const suggestedQuestions = useSuggestions();
  const [active, setActive] = useState(1);
  const [panelOpen, setPanelOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const messages = useMemo(() => session?.messages ?? [], [session]);
  const last = messages[messages.length - 1];
  const waiting = last?.role === "user";
  const latestAnswer = useMemo(() => [...messages].reverse().find((m) => m.role === "assistant" && m.citations?.length), [messages]);

  useEffect(() => {
    if (messages.length) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
  }, [messages.length, waiting]);

  async function onAsk(q: string) {
    setError(null);
    try {
      let id = sessionId;
      if (!id || !session) {
        id = await newSession(q);
        router.push(`/chat/${id}`);
      }
      await ask(id, q, type === "All" ? undefined : type);
      setActive(1);
      setPanelOpen(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't get an answer. Try again.");
    }
  }

  const select = (n: number) => {
    setActive(n);
    setPanelOpen(true);
  };

  if (sessionId && !session) {
    return (
      <main className="px-[clamp(20px,4vw,48px)] py-7">
        <p className="text-ink2">This conversation doesn&apos;t exist or was deleted.</p>
        <ButtonLink href="/chat" variant="primary" className="mt-4">
          Start a new question
        </ButtonLink>
      </main>
    );
  }

  const readyCount = docs.filter((d) => d.status === "ready").length;

  return (
    <div className="flex min-h-screen flex-col xl:flex-row">
      <main className="flex min-w-0 flex-1 flex-col gap-7 px-[clamp(20px,4vw,48px)] pb-6 pt-7">
        <ScopeBar type={type} setType={setType} />

        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col gap-6">
            <h1 className="font-display text-[clamp(32px,3.4vw,44px)] font-light leading-[1.05] tracking-[-0.025em]">
              {readyCount ? "What do you want to know?" : "Add a document to start asking."}
            </h1>
            {readyCount ? (
              <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))]">
                {suggestedQuestions.map((s) => (
                  <button
                    key={s.q}
                    onClick={() => onAsk(s.q)}
                    className="flex flex-col gap-2 border border-line bg-panel p-4 text-left leading-snug hover:border-lime"
                  >
                    {s.q}
                    <span className="text-[13px] text-muted">From {s.from}</span>
                  </button>
                ))}
              </div>
            ) : (
              <ButtonLink href="/library" variant="primary" className="self-start">
                Go to Library
              </ButtonLink>
            )}
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-7">
            {messages.map((m) =>
              m.role === "user" ? (
                <section key={m.id} aria-label="Your question" className="grid gap-2 sm:grid-cols-[72px_minmax(0,1fr)] sm:gap-4">
                  <span className="pt-1 text-[13px] text-muted">You</span>
                  <p className="max-w-[60ch] font-display text-[clamp(22px,2.2vw,28px)] font-light leading-[1.25] tracking-[-0.01em]">{m.text}</p>
                </section>
              ) : (
                <div key={m.id} className="flex flex-col gap-4">
                  <AnswerBlock m={m} sessionId={session!.id} active={m === latestAnswer ? active : 0} onSelect={select} />
                  {m === last && m.followUps && m.followUps.length > 0 && (
                    <div className="flex flex-wrap gap-2 sm:ml-[88px]">
                      {m.followUps.map((f) => (
                        <button key={f} onClick={() => onAsk(f)} className="min-h-10 border border-line2 px-3.5 text-sm text-ink2 hover:border-ink hover:text-ink">
                          {f}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ),
            )}
            {waiting && <Thinking />}
            <div ref={bottom} />
          </div>
        )}

        <div className="sticky bottom-0 mt-auto bg-bg pt-2">
          {error && (
            <p role="alert" className="mb-2 text-sm text-bad">
              {error}
            </p>
          )}
          <Composer onAsk={onAsk} busy={waiting} scopeCount={inScope} />
        </div>
      </main>
      {latestAnswer && panelOpen && (
        <SourcePanel citations={latestAnswer.citations!} active={active} onSelect={select} onClose={() => setPanelOpen(false)} />
      )}
    </div>
  );
}
