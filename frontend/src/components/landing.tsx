import type { ReactNode } from "react";
import { ButtonLink, Logo } from "@/components/ui";

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="font-mono text-[12px] uppercase tracking-[0.12em] text-muted">{children}</p>;
}

function Chip({ n, active = false }: { n: number; active?: boolean }) {
  return (
    <span
      className={
        "mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center px-1 align-[2px] font-mono text-[11px] " +
        (active ? "bg-lime text-bg" : "border border-lime text-lime")
      }
    >
      {n}
    </span>
  );
}

/** The product, drawn in HTML: a question, a cited answer and the source page it points to. */
function HeroDemo() {
  return (
    <div className="border border-line bg-panel" aria-label="Example: a cited answer and its source page">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5 font-mono text-[11px] text-muted">
        <span>Vendor contracts · 3 documents</span>
        <span>3 hops · 2.4 s</span>
      </div>
      <div className="grid md:grid-cols-[1.1fr_1fr]">
        <div className="flex flex-col gap-4 p-5">
          <div className="self-end max-w-[85%] bg-raise px-3.5 py-2.5 text-[14px] text-ink">
            How much notice do we need to give to stop the Northwind contract renewing?
          </div>
          <div className="text-[14.5px] leading-relaxed text-ink2">
            At least <span className="text-ink">ninety (90) days&apos; written notice</span> of non-renewal before the end
            of the current term <Chip n={1} active />. Otherwise it renews for another twelve months.
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-[11px]">
            <span className="border border-line2 px-2 py-1 text-ink2">[1] Northwind Cloud MSA · p.14 · §12.2</span>
          </div>
        </div>
        <div className="border-t border-line bg-deep p-5 md:border-l md:border-t-0">
          <div className="mb-3 flex items-center justify-between font-mono text-[11px] text-muted">
            <span>Northwind Cloud MSA.pdf</span>
            <span>Page 14</span>
          </div>
          <div className="flex flex-col gap-3 text-[13px] leading-relaxed text-muted">
            <p>
              <span className="font-mono text-[11px]">12.1</span> This Agreement starts on the Effective Date and continues
              for an initial term of twelve (12) months.
            </p>
            <p className="border-l-2 border-lime bg-tint px-3 py-2 text-ink">
              <span className="font-mono text-[11px] text-lime">12.2</span> This Agreement renews automatically for
              successive twelve-month terms unless either party gives at least ninety (90) days&apos; written notice of
              non-renewal before the end of the then-current term.
            </p>
            <p>
              <span className="font-mono text-[11px]">12.3</span> Either party may terminate this Agreement for material
              breach if the breach remains uncured thirty (30) days after written notice.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Proof({ label, title, body, children }: { label: string; title: string; body: string; children: ReactNode }) {
  return (
    <div className="flex flex-col border border-line bg-panel">
      <div className="flex flex-col gap-2 p-6">
        <Eyebrow>{label}</Eyebrow>
        <h3 className="font-display text-[22px] font-normal leading-tight tracking-[-0.01em]">{title}</h3>
        <p className="text-[14.5px] text-ink2">{body}</p>
      </div>
      <div className="mt-auto border-t border-line bg-deep p-5 text-[13px]">{children}</div>
    </div>
  );
}

const steps = [
  ["Upload", "PDF, Word, PowerPoint or HTML. Up to 20 files on the free plan."],
  ["Index", "Split into sections with page numbers, then indexed for keyword and meaning search."],
  ["Ask", "The agent searches, reranks the best passages and checks the evidence before it writes."],
  ["Check", "Click any citation to open the page with the exact sentence highlighted."],
] as const;

export function Landing() {
  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between px-5 md:px-8">
          <Logo href="/" />
          <nav className="hidden items-center gap-7 text-sm md:flex" aria-label="Sections">
            <a href="#how" className="text-ink2 hover:text-ink">How it works</a>
            <a href="#evals" className="text-ink2 hover:text-ink">Evals</a>
            <a href="#privacy" className="text-ink2 hover:text-ink">Privacy</a>
          </nav>
          <div className="flex items-center gap-2">
            <ButtonLink href="/login" variant="ghost">Sign in</ButtonLink>
            <ButtonLink href="/signup" variant="primary">Get started</ButtonLink>
          </div>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-[1160px] gap-12 px-5 pb-20 pt-16 md:px-8 lg:grid-cols-[1fr_1.15fr] lg:items-center lg:pt-24">
          <div className="flex flex-col gap-6">
            <Eyebrow>Answers with the proof attached</Eyebrow>
            <h1 className="font-display text-[clamp(42px,5.6vw,68px)] font-light leading-[1.02] tracking-[-0.035em]">
              Ask your documents. Get the sentence that proves it.
            </h1>
            <p className="max-w-[520px] text-[17px] leading-relaxed text-ink2">
              Proofed answers questions from your own contracts, reports and policies, and cites the exact page and
              sentence. If the evidence isn&apos;t there, it says so instead of guessing.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ButtonLink href="/signup" variant="primary" size="lg">Start free</ButtonLink>
              <ButtonLink href="/login" variant="secondary" size="lg">Sign in</ButtonLink>
            </div>
            <p className="font-mono text-[12px] text-muted">Free · 20 files · 30 questions a day · no card</p>
          </div>
          <HeroDemo />
        </section>

        <section className="border-t border-line">
          <div className="mx-auto max-w-[1160px] px-5 py-20 md:px-8">
            <h2 className="max-w-[720px] font-display text-[clamp(30px,3.4vw,42px)] font-light leading-[1.08] tracking-[-0.025em]">
              Built to be checked, not trusted.
            </h2>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              <Proof
                label="Citations"
                title="Every claim points to a sentence"
                body="Answers may only cite passages retrieved for that question. Anything unsupported is removed before you see it."
              >
                <p className="text-ink2">
                  Late payments bear interest at 1.5% per month <Chip n={1} active />
                </p>
                <p className="mt-2 font-mono text-[11px] text-muted">[1] Northwind Cloud MSA · §11.2</p>
              </Proof>
              <Proof
                label="Refusals"
                title="No evidence, no answer"
                body="When your documents don't cover a question, Proofed says so and shows what it searched."
              >
                <p className="text-ink">Not found in your documents.</p>
                <p className="mt-2 font-mono text-[11px] text-muted">Searched 3 documents · 3 hops · nothing above the evidence bar</p>
              </Proof>
              <Proof
                label="Versions"
                title="Knows which version is current"
                body="Upload an amendment and it links to the original. Answers use the newest terms and say what changed."
              >
                <p className="text-ink2">
                  Notice period: <span className="text-muted line-through">90 days</span>{" "}
                  <span className="text-ink">60 days</span>
                </p>
                <p className="mt-2 font-mono text-[11px] text-warn">Halcyon amendment 1 replaces §2.1 of the order form</p>
              </Proof>
            </div>
          </div>
        </section>

        <section id="how" className="scroll-mt-16 border-t border-line">
          <div className="mx-auto max-w-[1160px] px-5 py-20 md:px-8">
            <Eyebrow>How it works</Eyebrow>
            <h2 className="mt-3 max-w-[720px] font-display text-[clamp(30px,3.4vw,42px)] font-light leading-[1.08] tracking-[-0.025em]">
              From upload to a checked answer in four steps.
            </h2>
            <ol className="mt-10 grid border-l border-t border-line md:grid-cols-4">
              {steps.map(([title, body], i) => (
                <li key={title} className="flex flex-col gap-3 border-b border-r border-line p-6">
                  <span className="font-mono text-[12px] text-lime">0{i + 1}</span>
                  <h3 className="font-display text-[20px] font-normal">{title}</h3>
                  <p className="text-[14px] text-ink2">{body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="evals" className="scroll-mt-16 border-t border-line">
          <div className="mx-auto grid max-w-[1160px] gap-10 px-5 py-20 md:px-8 lg:grid-cols-[1fr_1.1fr] lg:items-center">
            <div className="flex flex-col gap-4">
              <Eyebrow>Evals</Eyebrow>
              <h2 className="font-display text-[clamp(30px,3.4vw,42px)] font-light leading-[1.08] tracking-[-0.025em]">
                Measure answer quality instead of hoping.
              </h2>
              <p className="text-[16px] text-ink2">
                Save real questions with their expected sources as a golden set. Every run scores faithfulness, relevance,
                recall, speed and cost, compares against the last run, and fails the gate when quality drops.
              </p>
              <p className="text-[16px] text-ink2">
                The retrieval playground shows each stage side by side: keyword, vector, fusion and the reranker&apos;s
                final order.
              </p>
            </div>
            <div className="border border-line bg-panel">
              <div className="flex items-center justify-between border-b border-line px-5 py-3 font-mono text-[11px] text-muted">
                <span>Example run · 12 golden questions</span>
                <span className="text-lime">Gate passed</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4">
                {[
                  ["Faithfulness", "0.96", "gate ≥ 0.85"],
                  ["Relevance", "0.91", "gate ≥ 0.80"],
                  ["Recall", "0.88", "gate ≥ 0.75"],
                  ["p95 time", "4.1 s", "gate ≤ 6 s"],
                ].map(([label, value, gate]) => (
                  <div key={label} className="flex flex-col gap-1 border-b border-r border-line p-5">
                    <span className="font-mono text-[11px] text-muted">{label}</span>
                    <span className="font-display text-[30px] font-light text-ink">{value}</span>
                    <span className="font-mono text-[11px] text-muted">{gate}</span>
                  </div>
                ))}
              </div>
              <p className="px-5 py-4 font-mono text-[11px] text-muted">
                Illustrative numbers. Your runs use your own golden questions and thresholds.
              </p>
            </div>
          </div>
        </section>

        <section id="privacy" className="scroll-mt-16 border-t border-line">
          <div className="mx-auto max-w-[1160px] px-5 py-20 md:px-8">
            <Eyebrow>Privacy</Eyebrow>
            <h2 className="mt-3 max-w-[720px] font-display text-[clamp(30px,3.4vw,42px)] font-light leading-[1.08] tracking-[-0.025em]">
              Your files are only ever searched for you.
            </h2>
            <ul className="mt-10 grid gap-x-10 gap-y-6 md:grid-cols-2">
              {[
                ["Isolated in the database", "Every row is locked to its owner with row-level security, so one account can never retrieve another's passages."],
                ["Private storage", "Files sit in a private bucket. Viewing a page uses a signed link that expires after 60 seconds."],
                ["Bring your own key", "Use the built-in model, or add your own Gemini key. It's encrypted at rest."],
                ["Leave with everything", "Export your files, chats and evals as a zip. Deleting your account removes all of it."],
              ].map(([title, body]) => (
                <li key={title} className="flex gap-4 border-t border-line pt-5">
                  <svg width="18" height="18" viewBox="0 0 26 26" aria-hidden="true" className="mt-1 shrink-0">
                    <rect x="1" y="1" width="24" height="24" fill="none" stroke="#3a3d41" strokeWidth="1.5" />
                    <path d="M7 13.5l4 4 8-9" fill="none" stroke="#c6f135" strokeWidth="2.4" />
                  </svg>
                  <div>
                    <h3 className="text-[16px] font-medium text-ink">{title}</h3>
                    <p className="mt-1 text-[14.5px] text-ink2">{body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-t border-line bg-deep">
          <div className="mx-auto flex max-w-[1160px] flex-col items-start gap-6 px-5 py-20 md:flex-row md:items-center md:justify-between md:px-8">
            <div>
              <h2 className="font-display text-[clamp(30px,3.4vw,42px)] font-light leading-[1.08] tracking-[-0.025em]">
                Try it on your own documents.
              </h2>
              <p className="mt-3 text-ink2">Sample contracts are included if you want to look around first.</p>
            </div>
            <ButtonLink href="/signup" variant="primary" size="lg">Start free</ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1160px] flex-col gap-4 px-5 py-8 text-[13px] text-muted md:flex-row md:items-center md:justify-between md:px-8">
          <Logo href="/" size={20} />
          <span className="font-mono text-[11px]">Answers from your documents, with the proof attached.</span>
        </div>
      </footer>
    </div>
  );
}
