import { Suspense } from "react";
import { SourceViewer } from "./SourceViewer";

export const metadata = { title: "Source" };

export default async function SourcePage({ params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params;
  return (
    <Suspense>
      <SourceViewer id={id} n={Number(n) || 1} />
    </Suspense>
  );
}
