import Link from "next/link";
import type { ReactNode } from "react";
import { cx, Logo } from "./ui";

export function StepBar({ step, label, total = 5 }: { step: number; label: string; total?: number }) {
  return (
    <div className="flex w-full max-w-[420px] flex-col gap-2.5">
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${total}, 1fr)` }} aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cx("h-[3px]", i < step ? "bg-lime" : "bg-line2")} />
        ))}
      </div>
      <span className="font-mono text-xs text-ink2">
        Step {step} of {total} · {label}
      </span>
    </div>
  );
}

export function OnboardingShell({ step, label, children, wide }: { step: number; label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-[clamp(20px,5vw,64px)] py-4">
        <Logo href="/" />
        <div className="order-3 flex w-full justify-center sm:order-none sm:w-auto">
          <StepBar step={step} label={label} />
        </div>
        {step > 1 ? (
          <Link href="/chat" className="text-sm text-ink2 no-underline hover:text-ink">
            Skip setup
          </Link>
        ) : (
          <span />
        )}
      </header>
      <main className={cx("mx-auto flex w-full flex-1 flex-col gap-6 px-5 py-12", wide ? "max-w-[920px]" : "max-w-[640px]")}>{children}</main>
    </div>
  );
}

export function OnbTitle({ title, sub }: { title: ReactNode; sub: ReactNode }) {
  return (
    <div>
      <h1 className="font-display text-[clamp(34px,4vw,46px)] font-light leading-[1.05] tracking-[-0.025em]">{title}</h1>
      <p className="mt-2.5 max-w-[56ch] text-ink2">{sub}</p>
    </div>
  );
}

/** Right-hand example used on sign up and sign in. */
export function ExampleAnswer() {
  const chip = "mx-0.5 inline-block px-[5px] align-[2px] font-mono text-xs leading-[18px]";
  return (
    <div className="flex w-full max-w-[520px] flex-col gap-4">
      <span className="font-mono text-xs text-muted">What an answer looks like</span>
      <div className="flex flex-col gap-4 border border-line bg-deep p-6">
        <p className="text-sm text-ink2">How much notice do we need to cancel Northwind?</p>
        <p className="text-lg leading-relaxed">
          90 days&apos; written notice before the renewal date<span className={cx(chip, "bg-lime text-bg")}>1</span>. The contract renews every 12
          months unless cancelled<span className={cx(chip, "border border-lime text-lime")}>2</span>.
        </p>
        <ol className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm">
          <li><span className="mr-2 font-mono text-xs text-lime">1</span>Northwind Cloud MSA, page 14, section 12.2</li>
          <li><span className="mr-2 font-mono text-xs text-lime">2</span>Northwind Cloud MSA, page 14, section 12.1</li>
        </ol>
      </div>
      <div className="grid grid-cols-3 border border-line">
        {[["0.91", "faithfulness"], ["0.82", "context recall"], ["3.4 s", "p95 answer time"]].map(([v, l], i) => (
          <div key={l} className={cx("px-3.5 py-3", i < 2 && "border-r border-line")}>
            <div className="font-display text-[26px] font-light">{v}</div>
            <span className="text-[13px] text-muted">{l}</span>
          </div>
        ))}
      </div>
      <span className="text-[13px] text-muted">An example answer. Scores come from the built-in eval suite.</span>
    </div>
  );
}

export function AuthShell({ children, top }: { children: ReactNode; top: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-[clamp(20px,5vw,64px)] py-8">
        <div className="flex max-w-[420px] items-center justify-between">
          <Logo href="/" />
          {top}
        </div>
        <main className="flex max-w-[420px] flex-1 flex-col justify-center gap-6 py-12">{children}</main>
      </div>
      <aside className="hidden items-center justify-center border-l border-line bg-panel px-12 lg:flex">
        <ExampleAnswer />
      </aside>
    </div>
  );
}

export function GoogleButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="flex min-h-12 items-center justify-center gap-3 border border-line2 text-base font-medium hover:border-ink"
    >
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" fill="none" stroke="#ecece6" strokeWidth="1.4" />
        <path d="M9 9h5" stroke="#ecece6" strokeWidth="1.4" />
      </svg>
      {busy ? "Connecting…" : "Continue with Google"}
    </button>
  );
}

export function OrDivider({ text = "or with email" }: { text?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted">
      <span className="h-px flex-1 bg-line2" />
      {text}
      <span className="h-px flex-1 bg-line2" />
    </div>
  );
}
