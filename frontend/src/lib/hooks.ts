"use client";

import { useEffect, useMemo, useState } from "react";
import { getSuggestions } from "./api";
import { useDb } from "./store";
import type { Suggestion } from "./types";

/** Starter questions the backend writes from the user's ready documents. */
export function useSuggestions(): Suggestion[] {
  const docs = useDb((d) => d.docs);
  const readyKey = useMemo(() => docs.filter((d) => d.status === "ready").map((d) => d.id).join(","), [docs]);
  const [list, setList] = useState<Suggestion[]>([]);
  useEffect(() => {
    if (!readyKey) return;
    let live = true;
    getSuggestions()
      .then((s) => live && setList(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [readyKey]);
  return readyKey ? list : [];
}
