"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { OnbTitle, OnboardingShell } from "@/components/onboarding";
import { ButtonLink } from "@/components/ui";
import { DropZone, FileProgressRow } from "@/components/upload";
import { ApiError, uploadFiles, type UploadResult } from "@/lib/api";
import { useDb } from "@/lib/store";

const SAMPLES = ["Northwind Cloud MSA.pdf", "Halcyon Analytics order form.docx", "Brightline Facilities agreement.html"];

async function sampleFiles(): Promise<File[]> {
  return Promise.all(
    SAMPLES.map(async (name) => {
      const blob = await (await fetch(`/samples/${encodeURIComponent(name)}`)).blob();
      return new File([blob], name, { type: blob.type });
    }),
  );
}

export default function UploadStep() {
  const docs = useDb((d) => d.docs);
  const LIMITS = useDb((d) => d.limits);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const send = async (files: File[] | Promise<File[]>) => {
    setBusy(true);
    try {
      const results: UploadResult[] = await uploadFiles(await files);
      setNotes(results.filter((r) => r.duplicate || !r.id).map((r) => `${r.name}: ${r.error}.`));
    } catch (e) {
      setNotes([e instanceof ApiError ? e.message : "Upload failed. Try again."]);
    } finally {
      setBusy(false);
    }
  };
  const ready = useMemo(() => docs.filter((d) => d.status === "ready").length, [docs]);
  const used = useMemo(() => docs.reduce((s, d) => s + (d.status === "failed" ? 0 : d.sizeMb), 0), [docs]);

  return (
    <OnboardingShell step={4} label="Add documents" wide>
      <OnbTitle
        title="Add a few documents"
        sub="Three is enough to try it. Proofed reads each one, splits it by section and indexes it for search."
      />
      <DropZone onFiles={(f) => send(f)} />
      {busy && <p className="text-sm text-ink2" aria-live="polite">Uploading…</p>}
      {notes.map((n) => (
        <p key={n} className="text-sm text-warn">
          {n}
        </p>
      ))}
      {docs.length === 0 ? (
        <p className="text-sm text-ink2">
          No files handy?{" "}
          <button className="text-lime hover:text-white" disabled={busy} onClick={() => send(sampleFiles())}>
            Use three sample contracts
          </button>
        </p>
      ) : (
        <div className="border-t border-line">
          {docs.slice(0, 8).map((d) => (
            <FileProgressRow key={d.id} doc={d} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/onboarding/collection" className="inline-flex min-h-12 items-center border border-line2 px-4 text-ink no-underline hover:border-ink">
          Back
        </Link>
        <ButtonLink
          href="/onboarding/ask"
          variant="primary"
          size="lg"
          className="min-h-12 px-7"
          aria-disabled={ready === 0}
          onClick={(e) => ready === 0 && e.preventDefault()}
          style={ready === 0 ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
        >
          Ask your first question
        </ButtonLink>
        <span className="ml-auto text-sm text-ink2">
          {ready === 0 ? "Waiting for the first file to be ready." : `${ready} ready. You can ask while the rest finish.`}
        </span>
      </div>
      <p className="text-sm text-muted">
        Stages: uploaded, parsed, split into sections, indexed. {used.toFixed(1)} of {LIMITS.storageMb} MB used.
      </p>
    </OnboardingShell>
  );
}
