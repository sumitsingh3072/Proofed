"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { OnboardingShell } from "@/components/onboarding";
import { Button, cx } from "@/components/ui";
import { ApiError, resendCode, verifyCode } from "@/lib/api";
import { useDb } from "@/lib/store";

export default function VerifyPage() {
  const router = useRouter();
  const email = useDb((d) => d.pendingEmail);
  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(42);
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  function set(i: number, v: string) {
    const clean = v.replace(/\D/g, "");
    if (clean.length > 1) {
      const next = [...digits];
      clean.slice(0, 6 - i).split("").forEach((c, k) => (next[i + k] = c));
      setDigits(next);
      refs.current[Math.min(5, i + clean.length)]?.focus();
      return;
    }
    const next = [...digits];
    next[i] = clean;
    setDigits(next);
    if (clean && i < 5) refs.current[i + 1]?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await verifyCode(digits.join(""));
      router.push("/onboarding/collection");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That code didn't work.");
      setBusy(false);
    }
  }

  return (
    <OnboardingShell step={2} label="Verify email">
      <svg width="40" height="34" viewBox="0 0 40 34" aria-hidden="true">
        <rect x="1" y="5" width="32" height="24" fill="none" stroke="#ecece6" strokeWidth="1.5" />
        <path d="M1 6l16 12 16-12" fill="none" stroke="#ecece6" strokeWidth="1.5" />
        <circle cx="33" cy="6" r="5" fill="#c6f135" />
      </svg>
      <div>
        <h1 className="font-display text-[clamp(34px,4vw,46px)] font-light leading-[1.05] tracking-[-0.025em]">Check your inbox</h1>
        <p className="mt-3 text-ink2">
          We sent a 6-digit code to <strong className="font-semibold text-ink">{email || "your email"}</strong>. It expires in 10 minutes.
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm text-ink2">Verification code</legend>
          <div className="grid grid-cols-6 gap-2">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                inputMode="numeric"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                aria-label={`Digit ${i + 1}`}
                value={d}
                onChange={(e) => set(i, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus();
                }}
                className={cx(
                  "h-[60px] border bg-panel text-center font-display text-2xl outline-none focus:border-ink",
                  d ? "border-lime" : "border-line2",
                )}
              />
            ))}
          </div>
          {error && <span className="text-[13px] text-bad">{error}</span>}
        </fieldset>
        <Button type="submit" variant="primary" size="lg" className="min-h-12" disabled={busy || digits.some((d) => !d)}>
          {busy ? "Verifying…" : "Verify and continue"}
        </Button>
      </form>
      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <span className="text-ink2">
          No email?{" "}
          {left > 0 ? (
            <>
              Resend in 0:{String(left).padStart(2, "0")}
            </>
          ) : (
            <button
              className="text-lime hover:text-white"
              onClick={async () => {
                setError(null);
                try {
                  await resendCode();
                  setLeft(42);
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : "Couldn't resend the code.");
                }
              }}
            >
              Resend
            </button>
          )}
        </span>
        <Link href="/signup" className="text-lime no-underline hover:text-white">
          Use a different email
        </Link>
      </div>
      <p className="border-t border-line pt-4 text-[13px] text-muted">
        Verifying ties your documents to you. Nobody else, including other Proofed users, can see what you upload.
      </p>
    </OnboardingShell>
  );
}
