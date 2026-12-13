"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { OnbTitle, OnboardingShell } from "@/components/onboarding";
import { Button, cx, Field } from "@/components/ui";
import { createCollection } from "@/lib/api";
import { useDb } from "@/lib/store";
import type { CollectionPreset } from "@/lib/types";

const PRESETS: { id: CollectionPreset; title: string; body: string }[] = [
  { id: "contracts", title: "Contracts and legal", body: "Keeps clauses whole, cites section numbers" },
  { id: "research", title: "Reports and research", body: "Keeps tables and figures with their captions" },
  { id: "policies", title: "Policies and handbooks", body: "Splits by heading, good for how-to questions" },
  { id: "slides", title: "Slides and decks", body: "One section per slide, speaker notes included" },
  { id: "course", title: "Course material", body: "Follows chapters, cites page numbers" },
  { id: "mix", title: "A mix", body: "Balanced default for anything else" },
];

export default function CollectionStep() {
  const router = useRouter();
  const existing = useDb((d) => d.collection);
  const [name, setName] = useState(existing?.name ?? "");
  const [preset, setPreset] = useState<CollectionPreset>(existing?.preset ?? "contracts");
  const [busy, setBusy] = useState(false);

  async function next(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    await createCollection(name.trim(), preset);
    router.push("/onboarding/upload");
  }

  return (
    <OnboardingShell step={3} label="Name collection" wide>
      <OnbTitle
        title="Set up your first collection"
        sub="A collection is a set of documents you ask questions about together. You can make more later."
      />
      <form onSubmit={next} className="flex flex-col gap-6">
        <Field
          label="Collection name"
          placeholder="e.g. Vendor contracts 2026"
          value={name}
          onChange={(e) => setName(e.target.value)}
          inputClassName="border-lime"
          required
          autoFocus
        />
        <fieldset>
          <legend className="mb-3 text-sm text-ink2">What are these documents? We tune splitting and suggested questions to fit.</legend>
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))]">
            {PRESETS.map((p) => (
              <label
                key={p.id}
                className={cx(
                  "flex cursor-pointer gap-3 border p-4",
                  preset === p.id ? "border-lime bg-tint2" : "border-line bg-panel hover:border-line2",
                )}
              >
                <input type="radio" name="preset" value={p.id} checked={preset === p.id} onChange={() => setPreset(p.id)} className="mt-1 h-[18px] w-[18px]" />
                <span>
                  <span className="font-medium">{p.title}</span>
                  <br />
                  <span className="text-sm text-muted">{p.body}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/verify" className="inline-flex min-h-12 items-center border border-line2 px-4 text-ink no-underline hover:border-ink">
            Back
          </Link>
          <Button type="submit" variant="primary" size="lg" className="min-h-12 px-7" disabled={busy || !name.trim()}>
            {busy ? "Saving…" : "Continue to upload"}
          </Button>
          <span className="ml-auto text-sm text-muted">You can rename it any time.</span>
        </div>
      </form>
    </OnboardingShell>
  );
}
