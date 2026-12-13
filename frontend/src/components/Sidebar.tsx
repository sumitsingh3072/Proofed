"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useDb } from "@/lib/store";
import { cx, Logo } from "./ui";

const NAV = [
  { label: "Chat", href: "/chat", match: ["/chat"] as string[] },
  { label: "Library", href: "/library", match: ["/library", "/documents"] },
  { label: "Playground", href: "/playground", match: ["/playground"] },
  { label: "Evals", href: "/evals/runs", match: ["/evals"] },
  { label: "Settings", href: "/settings", match: ["/settings"] },
];

const EVAL_NAV = [
  { label: "Golden set", href: "/evals/golden" },
  { label: "Runs", href: "/evals/runs" },
  { label: "Compare", href: "/evals/compare" },
  { label: "Feedback inbox", href: "/evals/golden#inbox" },
];

export function Sidebar() {
  const LIMITS = useDb((d) => d.limits);
  const path = usePathname();
  const router = useRouter();
  const user = useDb((d) => d.user);
  const docs = useDb((d) => d.docs);
  const sessions = useDb((d) => d.sessions);
  const golden = useDb((d) => d.golden);
  const runs = useDb((d) => d.runs);
  const inbox = useDb((d) => d.inbox);
  const setup = useDb((d) => d.setup);
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        router.push("/chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const storage = useMemo(() => docs.reduce((s, d) => s + (d.status === "failed" ? 0 : d.sizeMb), 0), [docs]);
  const steps = [setup.uploaded, setup.asked, setup.rated, setup.ranEval];
  const stepsDone = steps.filter(Boolean).length;
  const nextStep = !setup.uploaded
    ? { text: "Upload your first documents", href: "/library" }
    : !setup.asked
      ? { text: "Ask your first question", href: "/chat" }
      : !setup.rated
        ? { text: "Rate an answer to finish setup", href: "/chat" }
        : { text: "Run your first eval", href: "/evals/runs" };

  // A cited page opens from an answer, so it belongs to Chat; the document inspector belongs to Library.
  const onSourcePage = /^\/documents\/[^/]+\/page\//.test(path);
  const isActive = (m: string[]) => (onSourcePage ? m.includes("/chat") : m.some((p) => path.startsWith(p)));
  const inEvals = path.startsWith("/evals");
  const inChat = path.startsWith("/chat");
  const initials = (user?.name || "?").split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const counts: Record<string, number | undefined> = { Library: docs.length };
  const evalCounts: Record<string, number | undefined> = { "Golden set": golden.length, Runs: runs.length, "Feedback inbox": inbox.length };

  return (
    <>
      <div className="flex items-center justify-between border-b border-line bg-panel px-5 py-3 md:hidden">
        <Logo />
        <button
          className="min-h-10 border border-line2 px-3 text-sm"
          aria-expanded={open}
          aria-controls="sidebar"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>
      <aside
        id="sidebar"
        className={cx(
          "flex-col gap-[22px] border-r border-line bg-panel px-5 pb-5 pt-[22px] md:sticky md:top-0 md:flex md:h-screen md:w-[248px] md:shrink-0 md:overflow-y-auto",
          open ? "flex" : "hidden",
        )}
      >
        <div className="hidden md:block">
          <Logo />
        </div>
        <Link
          href="/chat"
          className="flex min-h-11 items-center justify-between gap-3 whitespace-nowrap bg-ink px-3.5 font-medium text-bg no-underline hover:bg-white hover:text-bg"
        >
          New question <span className="font-mono text-xs text-bar">Ctrl K</span>
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-0.5">
          {NAV.map((n) => {
            const active = isActive(n.match);
            return (
              <Link
                key={n.label}
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-10 items-center px-2.5 no-underline",
                  active ? "bg-raise font-medium text-ink" : "text-ink2 hover:text-ink",
                )}
              >
                {n.label}
                {counts[n.label] !== undefined && <span className="ml-auto font-mono text-xs text-muted">{counts[n.label]}</span>}
              </Link>
            );
          })}
          {user?.isAdmin && (
            <Link
              href="/admin"
              className="flex min-h-10 items-center px-2.5 text-warn no-underline hover:text-white"
            >
              Admin console
            </Link>
          )}
        </nav>

        {inEvals && (
          <nav aria-label="Evals" className="flex flex-col gap-0.5">
            <span className="mb-1 text-xs text-muted">Evals</span>
            {EVAL_NAV.map((n) => {
              const base = n.href.split("#")[0];
              const active = path === base && !n.href.includes("#");
              return (
                <Link
                  key={n.label}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "flex min-h-9 items-center border-l px-3 text-sm no-underline",
                    active ? "border-lime text-ink" : "border-line text-ink2 hover:text-ink",
                  )}
                >
                  {n.label}
                  {evalCounts[n.label] !== undefined && (
                    <span className={cx("ml-auto font-mono text-xs", n.label === "Feedback inbox" && inbox.length ? "text-warn" : "text-muted")}>
                      {evalCounts[n.label]}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        )}

        {inChat && sessions.length > 0 && (
          <nav aria-label="Recent questions" className="flex min-h-0 flex-col gap-0.5">
            <span className="mb-1 text-xs text-muted">Recent</span>
            {sessions.slice(0, 6).map((s) => {
              const active = path === `/chat/${s.id}`;
              return (
                <Link
                  key={s.id}
                  href={`/chat/${s.id}`}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "truncate border-l px-3 py-1.5 text-sm no-underline",
                    active ? "border-lime text-ink" : "border-transparent text-ink2 hover:text-ink",
                  )}
                >
                  {s.title}
                </Link>
              );
            })}
          </nav>
        )}

        <div className="mt-auto flex flex-col gap-4 border-t border-line pt-4">
          {stepsDone < 4 && (
            <div className="flex flex-col gap-2">
              <div className="flex justify-between text-sm">
                <strong className="font-medium">Getting started</strong>
                <span className="font-mono text-lime">
                  {stepsDone} of 4
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {steps.map((s, i) => (
                  <span key={i} className={cx("h-[3px]", s ? "bg-lime" : "bg-line2")} />
                ))}
              </div>
              <Link href={nextStep.href} className="text-sm text-lime no-underline hover:text-white">
                {nextStep.text}
              </Link>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-sm text-ink2">
              <span>Storage</span>
              <span>
                {Math.round(storage)} of {LIMITS.storageMb} MB
              </span>
            </div>
            <div className="h-[3px] bg-line2">
              <div className={cx("h-[3px]", storage / LIMITS.storageMb > 0.9 ? "bg-bad" : "bg-ink")} style={{ width: `${Math.min(100, (storage / LIMITS.storageMb) * 100)}%` }} />
            </div>
          </div>
          <Link href="/account" className="flex items-center gap-2.5 text-ink no-underline hover:text-ink">
            <span className="grid h-8 w-8 place-items-center bg-ink font-mono text-xs font-medium text-bg">{initials}</span>
            <span className="text-sm leading-tight">
              {user?.name}
              <br />
              <span className="text-[13px] text-muted">Personal workspace</span>
            </span>
          </Link>
        </div>
      </aside>
    </>
  );
}
