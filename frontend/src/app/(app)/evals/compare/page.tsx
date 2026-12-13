import { Suspense } from "react";
import { Compare } from "./Compare";

export const metadata = { title: "Compare runs" };

export default function ComparePage() {
  return (
    <Suspense>
      <Compare />
    </Suspense>
  );
}
