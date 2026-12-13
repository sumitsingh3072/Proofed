"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthShell, GoogleButton, OrDivider } from "@/components/onboarding";
import { Button, Field } from "@/components/ui";
import { ApiError, sendPasswordReset, signIn, signInWithGoogle } from "@/lib/api";
import { getDb } from "@/lib/store";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const after = () => router.push(getDb().collection ? "/chat" : "/onboarding/collection");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email, password);
      after();
    } catch (err) {
      if (getDb().pendingEmail === email && err instanceof ApiError && /confirm|verify/i.test(err.message)) {
        router.push("/verify");
        return;
      }
      setError(err instanceof ApiError ? err.message : "Couldn't sign in. Try again.");
      setBusy(false);
    }
  }

  return (
    <AuthShell
      top={
        <span className="text-sm text-ink2">
          New here?{" "}
          <Link href="/signup" className="text-lime no-underline hover:text-white">
            Create an account
          </Link>
        </span>
      }
    >
      <div>
        <h1 className="font-display text-[clamp(40px,4.4vw,52px)] font-light leading-[1.04] tracking-[-0.03em]">Welcome back</h1>
        <p className="mt-3 text-ink2">Sign in to your documents and answers.</p>
      </div>
      <GoogleButton
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await signInWithGoogle(); // redirects to Google; the session loads on return
          } catch (err) {
            setError(err instanceof ApiError ? err.message : "Couldn't start Google sign-in.");
            setBusy(false);
          }
        }}
        busy={busy}
      />
      <OrDivider />
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error}
        />
        <div className="flex items-center justify-between">
          <Button type="submit" variant="primary" size="lg" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
          <button
            type="button"
            className="text-sm text-lime hover:text-white"
            onClick={async () => {
              setError(null);
              try {
                await sendPasswordReset(email);
                setNote(`If ${email} has an account, a reset link is on its way.`);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : "Couldn't send the reset email.");
              }
            }}
          >
            Forgot password?
          </button>
        </div>
        {note && (
          <p role="status" className="text-sm text-lime">
            {note}
          </p>
        )}
      </form>
    </AuthShell>
  );
}
