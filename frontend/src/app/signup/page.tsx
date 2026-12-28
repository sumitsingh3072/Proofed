"use client";

import { useDb } from "@/lib/store";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthShell, GoogleButton, OrDivider, StepBar } from "@/components/onboarding";
import { Button, cx, Field } from "@/components/ui";
import { ApiError, signInWithGoogle, signUp } from "@/lib/api";

function strength(pw: string) {
  let s = 0;
  if (pw.length >= 12) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 16) s++;
  return s;
}

export default function SignupPage() {
  const LIMITS = useDb((d) => d.limits);
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const s = strength(password);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy("email");
    try {
      await signUp(email, password);
      router.push("/verify");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setBusy(null);
    }
  }

  async function google() {
    setBusy("google");
    setError(null);
    try {
      await signInWithGoogle(); // redirects to Google; the session loads on return
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start Google sign-in.");
      setBusy(null);
    }
  }

  return (
    <AuthShell
      top={
        <span className="text-sm text-ink2">
          Have an account?{" "}
          <Link href="/login" className="text-lime no-underline hover:text-white">
            Sign in
          </Link>
        </span>
      }
    >
      <StepBar step={1} label="Create account" />
      <div>
        <h1 className="font-display text-[clamp(40px,4.4vw,56px)] font-light leading-[1.04] tracking-[-0.03em]">
          Answers from your documents, with the proof attached.
        </h1>
        <p className="mt-4 text-[17px] text-ink2">
          Upload contracts, reports or slides. Ask in plain words. Every answer cites the page it came from, or says it can&apos;t find one.
        </p>
      </div>
      <GoogleButton onClick={google} busy={busy === "google"} />
      <OrDivider />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="Work email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <div className="flex flex-col gap-2">
          <Field
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={error}
          />
          <div className="grid grid-cols-4 gap-1" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={cx("h-[3px]", i < s ? (s >= 3 ? "bg-lime" : "bg-warn") : "bg-line2")} />
            ))}
          </div>
          <span className="text-[13px] text-muted">
            {password.length === 0 ? "12+ characters." : s >= 3 ? "Strong password. 12+ characters." : "Add length, numbers or symbols."}
          </span>
        </div>
        <Button type="submit" variant="primary" size="lg" className="min-h-12" disabled={busy !== null || !email}>
          {busy === "email" ? "Creating account…" : "Create account"}
        </Button>
      </form>
      <p className="text-sm text-muted">
        Your files are private to your account. Free plan: {LIMITS.files} files, {LIMITS.storageMb} MB, {LIMITS.questionsPerDay} questions a day.
      </p>
    </AuthShell>
  );
}
