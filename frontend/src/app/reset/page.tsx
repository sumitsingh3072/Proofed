"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthShell } from "@/components/onboarding";
import { Button, Field } from "@/components/ui";
import { ApiError, resetPassword, sendPasswordReset } from "@/lib/api";
import { getDb } from "@/lib/store";

export default function ResetPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (sent) {
        await resetPassword(email, code.trim(), password);
        router.push(getDb().collection ? "/chat" : "/onboarding/collection");
        return;
      }
      await sendPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    }
    setBusy(false);
  }

  return (
    <AuthShell
      top={
        <Link href="/login" className="text-sm text-lime no-underline hover:text-white">
          Back to sign in
        </Link>
      }
    >
      <div>
        <h1 className="font-display text-[clamp(40px,4.4vw,52px)] font-light leading-[1.04] tracking-[-0.03em]">Reset your password</h1>
        <p className="mt-3 text-ink2">
          {sent ? `If ${email} has an account, a 6-digit code is on its way. It expires in 5 minutes.` : "We'll email you a 6-digit code."}
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {!sent && (
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={error} />
        )}
        {sent && (
          <>
            <Field label="Code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
            <Field
              label="New password (12+ characters)"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={error}
            />
          </>
        )}
        <Button type="submit" variant="primary" size="lg" className="self-start" disabled={busy}>
          {sent ? (busy ? "Saving…" : "Save and sign in") : busy ? "Sending…" : "Send code"}
        </Button>
      </form>
    </AuthShell>
  );
}
