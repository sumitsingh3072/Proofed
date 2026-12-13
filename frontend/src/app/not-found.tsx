import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-6">
      <div className="flex flex-col items-start gap-3">
        <span className="font-mono text-sm text-muted">404</span>
        <h1 className="font-display text-4xl font-light">This page doesn&apos;t exist</h1>
        <Link href="/" className="text-lime no-underline hover:text-white">
          Back to Proofed
        </Link>
      </div>
    </main>
  );
}
