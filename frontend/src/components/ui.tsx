import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { DocStatus } from "@/lib/types";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Logo({ href = "/chat", size = 26 }: { href?: string; size?: number }) {
  return (
    <Link href={href} className="flex items-center gap-2.5 text-ink no-underline hover:text-ink">
      <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
        <rect x="1" y="1" width="24" height="24" fill="none" stroke="#ecece6" strokeWidth="1.5" />
        <path d="M7 13.5l4 4 8-9" fill="none" stroke="#c6f135" strokeWidth="2" />
      </svg>
      <span className="font-display text-[21px] font-medium leading-none tracking-[-0.01em]">Proofed</span>
    </Link>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "light" | "danger" | "raise" | "warn";
const variants: Record<Variant, string> = {
  primary: "bg-lime text-bg font-semibold border border-lime hover:bg-[#d4f75c]",
  secondary: "bg-transparent text-ink border border-line2 hover:border-ink",
  ghost: "bg-transparent text-ink2 border border-transparent hover:text-ink",
  light: "bg-ink text-bg font-medium border border-ink hover:bg-white",
  danger: "bg-transparent text-bad border border-bad hover:bg-[#2a1614]",
  raise: "bg-raise text-ink border border-raise hover:border-line2",
  warn: "bg-transparent text-warn border border-warn hover:bg-[#2a1d10]",
};
const sizes = { sm: "min-h-9 px-3 text-[13px]", md: "min-h-10 px-3.5 text-sm", lg: "min-h-11 px-4 text-[15px]" };

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...p
}: ComponentProps<"button"> & { variant?: Variant; size?: keyof typeof sizes }) {
  return (
    <button
      type="button"
      {...p}
      className={cx("inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors", variants[variant], sizes[size], className)}
    />
  );
}

export function ButtonLink({
  variant = "secondary",
  size = "md",
  className,
  ...p
}: ComponentProps<typeof Link> & { variant?: Variant; size?: keyof typeof sizes }) {
  return (
    <Link
      {...p}
      className={cx("inline-flex items-center justify-center gap-2 whitespace-nowrap no-underline transition-colors", variants[variant], sizes[size], className)}
    />
  );
}

export function TextLink({ className, ...p }: ComponentProps<typeof Link>) {
  return <Link {...p} className={cx("text-lime no-underline hover:text-white", className)} />;
}

export function Field({
  label,
  hint,
  error,
  className,
  inputClassName,
  mono,
  ...p
}: ComponentProps<"input"> & { label: ReactNode; hint?: ReactNode; error?: string | null; inputClassName?: string; mono?: boolean }) {
  return (
    <label className={cx("flex flex-col gap-1.5 text-sm text-ink2", className)}>
      {label}
      <input
        {...p}
        aria-invalid={!!error || undefined}
        className={cx(
          "min-h-11 border bg-panel px-3 text-base text-ink outline-none focus:border-ink",
          error ? "border-bad" : "border-line2",
          mono && "font-mono",
          inputClassName,
        )}
      />
      {error ? <span className="text-[13px] text-bad">{error}</span> : hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function SelectField({ label, children, className, ...p }: ComponentProps<"select"> & { label: ReactNode }) {
  return (
    <label className={cx("flex flex-col gap-1.5 text-sm text-ink2", className)}>
      {label}
      <select {...p} className="min-h-11 border border-line2 bg-panel px-2.5 text-base text-ink">
        {children}
      </select>
    </label>
  );
}

export function PageHeader({ eyebrow, title, actions }: { eyebrow: ReactNode; title: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end gap-4 border-b border-line pb-[18px]">
      <div className="min-w-0 flex-[1_1_420px]">
        <p className="mb-2 text-sm text-muted">{eyebrow}</p>
        <h1 className="font-display text-[clamp(32px,3.4vw,46px)] font-light leading-[1.05] tracking-[-0.025em]">{title}</h1>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function H2({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cx("font-display text-[22px] font-normal leading-tight", className)}>{children}</h2>;
}

const toneText = { ok: "text-lime", warn: "text-warn", bad: "text-bad", muted: "text-muted", ink: "text-ink" };
export type Tone = keyof typeof toneText;
export const toneClass = (t: Tone) => toneText[t];
export const toneBg = (t: Tone) => ({ ok: "bg-lime", warn: "bg-warn", bad: "bg-bad", muted: "bg-bar", ink: "bg-ink" })[t];

export function Bar({ pct, tone = "ok", className }: { pct: number; tone?: Tone; className?: string }) {
  return (
    <div className={cx("h-1 bg-line", className)} role="presentation">
      <div className={cx("h-1", toneBg(tone))} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function MetricTile({ label, value, sub, tone = "muted" }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className="border-line px-[18px] py-4 [&:not(:last-child)]:border-r">
      <span className="text-[13px] text-muted">{label}</span>
      <div className="my-1 font-display text-[34px] font-light leading-[1.15]">{value}</div>
      {sub && <span className={cx("font-mono text-xs", toneClass(tone))}>{sub}</span>}
    </div>
  );
}

export function MetricRow({ children }: { children: ReactNode }) {
  return <div className="grid border border-line [grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr))]">{children}</div>;
}

export function StatusText({ status, progress, error }: { status: DocStatus; progress?: number; error?: string }) {
  switch (status) {
    case "ready":
      return <span className="text-lime">Ready</span>;
    case "failed":
      return <span className="text-bad">Failed · {error}</span>;
    case "queued":
      return <span className="text-muted">Queued</span>;
    case "uploading":
      return <span className="text-ink">Uploading · {progress ?? 0}%</span>;
    case "parsing":
      return <span className="text-ink">Parsing · {progress ?? 0}%</span>;
    case "splitting":
      return <span className="text-ink">Splitting · {progress ?? 0}%</span>;
  }
}

export function MonoTag({ children, tone = "muted" }: { children: ReactNode; tone?: Tone }) {
  return <span className={cx("font-mono text-[11px] font-medium tracking-wide", toneClass(tone))}>{children}</span>;
}

export function Empty({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 border border-dashed border-line2 p-8">
      <h3 className="font-display text-xl">{title}</h3>
      <p className="max-w-[56ch] text-sm text-ink2">{body}</p>
      {action}
    </div>
  );
}

export function SampleNote({ children = "Sample data." }: { children?: ReactNode }) {
  return <p className="text-[13px] text-muted">{children}</p>;
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx("border border-line bg-panel p-4", className)}>{children}</section>;
}
