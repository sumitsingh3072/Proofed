"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, cx, Field, H2, PageHeader } from "@/components/ui";
import { ApiError, changePassword, deleteAccount, exportData, signOut, updateName } from "@/lib/api";
import { useDb } from "@/lib/store";

export function Account() {
  const LIMITS = useDb((d) => d.limits);
  const router = useRouter();
  const user = useDb((d) => d.user)!;
  const docs = useDb((d) => d.docs);
  const sessions = useDb((d) => d.sessions);
  const runs = useDb((d) => d.runs);
  const asked = useDb((d) => d.questionsToday);
  const [name, setName] = useState(user.name);
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const mb = useMemo(() => docs.reduce((s, d) => s + (d.status === "failed" ? 0 : d.sizeMb), 0), [docs]);
  const secs = useMemo(() => docs.reduce((s, d) => s + (d.sections || 0), 0), [docs]);
  const usage: [string, number, number, string][] = [
    ["Files", docs.length, LIMITS.files, `${docs.length} of ${LIMITS.files}`],
    ["Storage", mb, LIMITS.storageMb, `${Math.round(mb)} of ${LIMITS.storageMb} MB`],
    ["Indexed sections", secs, LIMITS.sections, `${secs.toLocaleString()} of ${LIMITS.sections.toLocaleString()}`],
    ["Questions today", asked, LIMITS.questionsPerDay, `${asked} of ${LIMITS.questionsPerDay}`],
  ];
  const storagePct = Math.round((mb / LIMITS.storageMb) * 100);
  const now = new Date();
  const mins = 24 * 60 - (now.getUTCHours() * 60 + now.getUTCMinutes());

  return (
    <main className="flex min-w-0 flex-col gap-6 px-[clamp(20px,4vw,48px)] pb-10 pt-7">
      <PageHeader eyebrow="Account · Free plan" title={`You have used ${storagePct}% of your storage`} />
      <section aria-label="Usage" className="flex flex-col gap-3 border border-line bg-panel p-5">
        <H2>Usage</H2>
        {usage.map(([n, v, max, label]) => {
          const pct = (v / max) * 100;
          return (
            <div key={n} className="grid grid-cols-[150px_minmax(0,1fr)_120px] items-center gap-4 text-sm">
              <span>{n}</span>
              <div className="h-1 bg-line">
                <div className={cx("h-1", pct >= 80 ? "bg-warn" : "bg-lime")} style={{ width: `${Math.min(100, pct)}%` }} />
              </div>
              <span className="text-right font-mono text-[13px] text-ink2">{label}</span>
            </div>
          );
        })}
        <p className="text-[13px] text-muted">
          Questions reset at midnight UTC, in {Math.floor(mins / 60)} h {mins % 60} min.
        </p>
      </section>
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="flex flex-col gap-4 border border-line bg-panel p-5">
          <H2>Profile</H2>
          <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="flex flex-col gap-1.5 text-sm text-ink2">
            Email
            <span className="text-ink">{user.email}</span>
          </div>
          <PasswordForm />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              disabled={name.trim() === user.name}
              onClick={async () => {
                await updateName(name.trim());
                setSaved(true);
                setTimeout(() => setSaved(false), 2000);
              }}
            >
              Save changes
            </Button>
            {saved && (
              <span role="status" className="text-sm text-lime">
                Saved
              </span>
            )}
            <Button
              variant="ghost"
              className="ml-auto"
              onClick={async () => {
                await signOut();
                router.push("/login");
              }}
            >
              Sign out
            </Button>
          </div>
        </section>
        <section className="flex flex-col gap-4 border border-line bg-panel p-5">
          <H2>Your data</H2>
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <strong className="font-medium">Export everything</strong>
            <span className="text-sm text-ink2">One zip with your original files, chats with citations, golden set and eval results.</span>
            <Button
              className="self-start"
              disabled={exporting}
              onClick={async () => {
                setExporting(true);
                setDataError(null);
                try {
                  await exportData();
                } catch (e) {
                  setDataError(e instanceof ApiError ? e.message : "Couldn't build the export. Try again.");
                } finally {
                  setExporting(false);
                }
              }}
            >
              {exporting ? "Preparing…" : "Download export"}
            </Button>
            {dataError && (
              <span role="alert" className="text-sm text-bad">
                {dataError}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <strong className="font-medium text-bad">Delete account</strong>
            <span className="text-sm text-ink2">
              Removes your {docs.length} documents, {secs.toLocaleString()} indexed sections, {sessions.length} chats and {runs.length} eval runs. This can&apos;t be undone.
            </span>
            <label className="flex flex-col gap-1.5 text-sm text-ink2">
              Type DELETE to confirm
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} className="min-h-10 max-w-[240px] border border-line2 bg-bg px-3 font-mono text-ink outline-none focus:border-bad" />
            </label>
            <Button
              variant="danger"
              className="self-start"
              disabled={confirm !== "DELETE" || deleting}
              onClick={async () => {
                setDeleting(true);
                setDataError(null);
                try {
                  await deleteAccount();
                  router.push("/signup");
                } catch (e) {
                  setDataError(e instanceof ApiError ? e.message : "Couldn't delete the account. Try again.");
                  setDeleting(false);
                }
              }}
            >
              {deleting ? "Deleting…" : "Delete my account"}
            </Button>
          </div>
        </section>
      </div>
    </main>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't change the password. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t border-line pt-4">
      <Field label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      <Field label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={busy || !current || !next}>
          {busy ? "Changing…" : "Change password"}
        </Button>
        {done && (
          <span role="status" className="text-sm text-lime">
            Password changed. Other devices are signed out.
          </span>
        )}
      </div>
      <p className="text-[13px] text-muted">Signed up with Google? Sign out and use “Forgot password?” to add a password.</p>
    </form>
  );
}
