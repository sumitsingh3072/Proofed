"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Button, cx, H2, Logo, toneBg, toneClass, type Tone } from "@/components/ui";
import {
  adminRaiseQuota,
  adminRestore,
  adminRetryIngest,
  adminSuspend,
  ApiError,
  getAdminOverview,
  setAdminFlag,
  setAnnouncement,
  type AdminOverview,
} from "@/lib/api";
import { useDb } from "@/lib/store";

const TABS = [
  ["Overview", "#top"],
  ["Services", "#services"],
  ["Limits", "#limits"],
  ["Users", "#users"],
  ["Queue", "#queue"],
  ["Audit log", "#audit"],
];

const panel = "min-w-0 border border-line bg-panel p-5";
const fmtNum = (n: number) => (n >= 1000 ? n.toLocaleString() : String(n));

export function Admin() {
  const [A, setA] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setA(await getAdminOverview());
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the overview.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!A) {
    return (
      <main className="grid min-h-screen place-items-center px-6 text-ink2">
        <p>{error ?? "Loading overview…"}</p>
      </main>
    );
  }
  return <AdminBody A={A} reload={load} />;
}

function AdminBody({ A, reload }: { A: AdminOverview; reload: () => Promise<void> }) {
  const paused = useDb((d) => d.signupsPaused);
  const readOnly = useDb((d) => d.readOnly);
  const announcement = useDb((d) => d.announcement);
  const audit = A.audit;
  const users = useMemo(() => [...A.users].sort((a, b) => b.storageMb - a.storageMb), [A.users]);
  const queue = A.queue;
  const [search, setSearch] = useState("");
  const [manage, setManage] = useState<string | null>(null);
  const [annDraft, setAnnDraft] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  /** Run an admin action, then reload the overview so the audit log shows the server's own record. */
  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "That action failed.");
    }
    setManage(null);
    await reload();
  };

  // Title is set here, not in metadata, so non-admins (who get a 404) see nothing that names this page.
  useEffect(() => {
    document.title = "Admin · Proofed";
  }, []);

  const shown = useMemo(() => users.filter((u) => u.email.includes(search.toLowerCase()) || u.id.includes(search)), [users, search]);
  const maxDay = Math.max(1, ...A.days.map((d) => d[1]));
  const peak = A.days.reduce((m, d) => (d[1] > m[1] ? d : m), A.days[0] ?? ["", 0, 0]);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line bg-deep px-[clamp(20px,4vw,48px)] py-3.5">
        <Logo href="/chat" size={22} />
        <span className="font-mono text-xs text-warn">ADMIN</span>
        <nav aria-label="Admin" className="flex flex-wrap gap-1">
          {TABS.map(([l, h]) => (
            <a key={l} href={h} className="px-2.5 py-1.5 text-sm text-ink2 no-underline hover:bg-raise hover:text-ink">
              {l}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-4 text-sm text-muted">
          <span>Owner</span>
          <Link href="/chat">Back to app</Link>
        </div>
      </header>

      <main id="top" className="mx-auto flex max-w-[1440px] flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-12 pt-7">
        <div className="flex flex-wrap items-end gap-4 border-b border-line pb-[18px]">
          <div className="min-w-0 flex-[1_1_420px]">
            <p className="mb-2 text-sm text-muted">Overview · {A.refreshed}</p>
            <h1 className="font-display text-[clamp(30px,3.2vw,44px)] font-light leading-[1.05] tracking-[-0.025em]">{A.headline}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={paused ? "warn" : "secondary"}
              aria-pressed={paused}
              onClick={() => act(() => setAdminFlag("signupsPaused", !paused))}
            >
              {paused ? "Sign-ups paused · resume" : "Pause sign-ups"}
            </Button>
            <Button
              variant={readOnly ? "warn" : "secondary"}
              aria-pressed={readOnly}
              onClick={() => act(() => setAdminFlag("readOnly", !readOnly))}
            >
              {readOnly ? "Read-only on · turn off" : "Read-only mode"}
            </Button>
            <Button variant="light" onClick={() => setAnnDraft(announcement ?? "")}>
              {announcement ? "Edit announcement" : "Post announcement"}
            </Button>
          </div>
        </div>

        {actionError && (
          <p role="alert" className="text-sm text-bad">
            {actionError}
          </p>
        )}
        {annDraft !== null && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = annDraft.trim() || null;
              setAnnDraft(null);
              void act(() => setAnnouncement(t));
            }}
            className="flex flex-wrap items-end gap-2 border border-line2 bg-panel p-4"
          >
            <label className="flex min-w-[280px] flex-1 flex-col gap-1.5 text-sm text-ink2">
              Banner shown to every signed-in user (empty removes it)
              <input autoFocus value={annDraft} onChange={(e) => setAnnDraft(e.target.value)} className="min-h-10 border border-line2 bg-bg px-3 text-ink outline-none focus:border-ink" />
            </label>
            <Button type="submit" variant="primary">
              Publish
            </Button>
            <Button variant="ghost" onClick={() => setAnnDraft(null)}>
              Cancel
            </Button>
          </form>
        )}

        <div className="grid border border-line [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
          {A.kpis.map((k, i) => (
            <div key={k.label} className={cx("flex flex-col gap-1 border-line px-[18px] py-4", i < A.kpis.length - 1 && "border-r")}>
              <span className="text-[13px] text-muted">{k.label}</span>
              <div className="font-display text-[32px] font-light leading-tight">{k.value}</div>
              <span className={cx("font-mono text-xs", toneClass(k.tone))}>{k.delta}</span>
            </div>
          ))}
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section id="services" aria-label="Services" className={cx(panel, "scroll-mt-20")}>
            <div className="mb-3 flex items-center justify-between">
              <H2>Services and deploys</H2>
              <button
                className="text-sm text-lime hover:text-white"
                disabled={checking}
                onClick={async () => {
                  setChecking(true);
                  await reload();
                  setChecking(false);
                  setCheckedAt(new Date().toTimeString().slice(0, 8));
                }}
              >
                {checking ? "Checking…" : checkedAt ? `Checked ${checkedAt} · run again` : "Run health check"}
              </button>
            </div>
            {A.services.map((s) => (
              <div key={s.name} className="grid grid-cols-[10px_minmax(140px,1fr)_minmax(0,2fr)_auto] items-center gap-3 border-t border-line py-3 text-sm">
                <span className={cx("h-2 w-2", toneBg(s.tone))} aria-hidden="true" />
                <span>
                  {s.name}
                  <br />
                  <span className="text-xs text-muted">{s.host}</span>
                </span>
                <span className="text-[13px] text-ink2">{s.info}</span>
                <span className={cx("font-mono text-xs", toneClass(s.tone))}>{s.status}</span>
              </div>
            ))}
          </section>
          <section id="limits" aria-label="Free tier limits" className={cx(panel, "scroll-mt-20")}>
            <div className="mb-3 flex items-center justify-between">
              <H2>Free-tier limits</H2>
              <span className="font-mono text-xs text-muted">alert at 80%</span>
            </div>
            {A.limits.map((q) => {
              const pct = (q.used / q.cap) * 100;
              const tone: Tone = pct >= 80 ? "bad" : pct >= 60 ? "warn" : "ok";
              return (
                <div key={q.name} className="flex flex-col gap-1.5 border-t border-line py-2.5 text-sm">
                  <div className="flex justify-between gap-3">
                    <span>
                      {q.name} <span className="text-xs text-muted">{q.per}</span>
                    </span>
                    <span className={cx("font-mono text-xs", toneClass(tone))}>
                      {fmtNum(q.used)} of {fmtNum(q.cap)} {q.unit}
                    </span>
                  </div>
                  <div className="h-1 bg-line">
                    <div className={cx("h-1", toneBg(tone))} style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                </div>
              );
            })}
          </section>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-label="Activity" className={panel}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <H2>Questions per day, last 14 days</H2>
              <span className="flex items-center gap-3 text-xs text-muted">
                <span className="inline-block h-2 w-2 bg-ink" /> answered <span className="inline-block h-2 w-2 bg-warn" /> refused
              </span>
            </div>
            <div className="flex h-[160px] items-end gap-1.5 border-b border-line2" role="img" aria-label={`Questions per day; peak ${peak[1]} on ${peak[0]}`}>
              {A.days.map(([n, total, refused], i) => (
                <div key={n} className="flex h-full flex-1 flex-col justify-end" title={`${n}: ${total} questions, ${refused} refused`}>
                  <div className="bg-warn" style={{ height: `${(refused / maxDay) * 100}%` }} />
                  <div className={i === A.days.length - 1 ? "bg-lime" : "bg-ink"} style={{ height: `${((total - refused) / maxDay) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex gap-1.5 font-mono text-[11px] text-muted">
              {A.days.map(([n]) => (
                <span key={n} className="flex-1 text-center">
                  {n}
                </span>
              ))}
            </div>
          </section>
          <section aria-label="Alerts" className={panel}>
            <H2 className="mb-3">Alerts</H2>
            {A.alerts.length === 0 && <p className="text-sm text-muted">Nothing needs attention.</p>}
            {A.alerts.map((a) => (
              <article key={a.title} className={cx("mb-2 flex flex-col gap-1 border-l-2 bg-bg px-3.5 py-2.5", { ok: "border-lime", warn: "border-warn", bad: "border-bad", muted: "border-bar", ink: "border-ink" }[a.tone])}>
                <div className="flex justify-between gap-3 text-sm">
                  <strong className="font-medium">{a.title}</strong>
                  <span className="font-mono text-xs text-muted">{a.when}</span>
                </div>
                <span className="text-[13px] text-ink2">{a.detail}</span>
              </article>
            ))}
          </section>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section id="users" aria-label="Users" className={cx(panel, "scroll-mt-20")}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <H2>
                Users <span className="font-mono text-sm text-muted">{users.length}</span>
              </H2>
              <label>
                <span className="sr-only">Search users</span>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by email or id"
                  className="min-h-9 w-[240px] border border-line2 bg-bg px-3 text-sm outline-none focus:border-ink"
                />
              </label>
            </div>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[13px] text-muted">
                    {["User", "Joined", "Docs", "Storage", "Questions 7d", "Status", ""].map((h) => (
                      <th key={h} className="px-2 py-2 font-normal">
                        {h || <span className="sr-only">Actions</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((u) => (
                    <Fragment key={u.id}>
                    <tr className={cx("border-b border-line", manage === u.id && "bg-raise")}>
                      <td className="px-2 py-2.5">
                        {u.email}
                        <br />
                        <span className="font-mono text-xs text-muted">{u.id}</span>
                      </td>
                      <td className="px-2 text-ink2">{u.joined}</td>
                      <td className="px-2 font-mono text-[13px]">{u.docs}</td>
                      <td className="px-2 font-mono text-[13px]">{u.storageMb.toFixed(1)} MB</td>
                      <td className="px-2 font-mono text-[13px]">{u.q7}</td>
                      <td className={cx("px-2 text-[13px]", u.status === "Suspended" ? "text-bad" : u.status.startsWith("At") ? "text-warn" : u.status === "Active" ? "text-lime" : "text-muted")}>
                        {u.status}
                      </td>
                      <td className="px-2">
                        <Button size="sm" onClick={() => setManage(manage === u.id ? null : u.id)} aria-expanded={manage === u.id}>
                          Manage
                        </Button>
                      </td>
                    </tr>
                    {manage === u.id && (
                      <tr className="border-b border-line bg-raise">
                        <td colSpan={7} className="px-2 pb-3">
                          <div className="flex flex-wrap gap-2">
                            {u.status === "Suspended" ? (
                              <Button
                                size="sm"
                                onClick={() => act(() => adminRestore(u.id))}
                              >
                                Restore account
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => act(() => adminSuspend(u.id))}
                              >
                                Suspend account
                              </Button>
                            )}
                            <Button
                              size="sm"
                              onClick={() => act(() => adminRaiseQuota(u.id))}
                            >
                              Raise limits for 7 days
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setManage(null)}>
                              Close
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[13px] text-muted">
              Sorted by storage. You see counts and sizes only: document text, questions and answers stay private to each user.
            </p>
          </section>
          <aside className="flex min-w-0 flex-col gap-4">
            <section id="queue" aria-label="Ingestion queue" className={cx(panel, "flex scroll-mt-20 flex-col gap-3")}>
              <H2>Ingestion queue</H2>
              <div className="grid grid-cols-3 border border-line">
                {(
                  [
                    [queue.waiting, "waiting", "ink"],
                    [queue.processing, "processing", "ok"],
                    [queue.failed, "failed 24 h", queue.failed ? "bad" : "muted"],
                  ] as [number, string, Tone][]
                ).map(([v, l, tone], i) => (
                  <div key={l} className={cx("px-3.5 py-3", i < 2 && "border-r border-line")}>
                    <div className={cx("font-display text-[28px] font-light", toneClass(tone))}>{v}</div>
                    <span className="text-xs text-muted">{l}</span>
                  </div>
                ))}
              </div>
              <span className="text-[13px] text-ink2">{queue.note}</span>
              <Button
                size="sm"
                className="self-start"
                disabled={queue.failed === 0}
                onClick={() => act(() => adminRetryIngest())}
              >
                Retry failed
              </Button>
            </section>
            <section aria-label="Production quality" className={cx(panel, "flex flex-col gap-2")}>
              <H2 className="mb-1">Latest eval runs, all users</H2>
              {A.quality.map((m) => (
                <div key={m.name} className="flex justify-between border-t border-line pt-2 text-sm">
                  <span>{m.name}</span>
                  <span className={cx("font-mono", toneClass(m.tone))}>{m.value}</span>
                </div>
              ))}
              <Link href="/evals/runs" className="mt-1 text-sm">
                Open eval runs
              </Link>
            </section>
          </aside>
        </div>

        <section id="audit" aria-label="Audit log" className="scroll-mt-20">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <H2>Admin audit log</H2>
            <span className="text-[13px] text-muted">Every admin action is recorded and can&apos;t be edited</span>
          </div>
          {audit.map((l, i) => (
            <div key={i} className="grid grid-cols-[130px_minmax(0,1fr)_auto] gap-4 border-t border-line py-2.5 text-sm">
              <span className="font-mono text-xs text-muted">{l.when}</span>
              <span>{l.what}</span>
              <span className={cx("text-[13px]", l.who.includes("blocked") ? "text-bad" : "text-muted")}>{l.who}</span>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}

