"use client";

import { useSyncExternalStore } from "react";
import type {
  ApiKey,
  ChatSession,
  Collection,
  Doc,
  EvalRun,
  FeedbackItem,
  GoldenQuestion,
  Limits,
  RetrievalProfile,
  Thresholds,
  Usage,
  User,
} from "./types";

/**
 * Client cache of the signed-in user's data. The backend is the source of truth;
 * lib/api.ts loads into this store and every mutation refreshes the parts it changes.
 * Screens read with useDb(select).
 */
export interface DB {
  /** Supabase session checked once on load. */
  authChecked: boolean;
  loaded: boolean;
  user: User | null;
  pendingEmail: string | null;
  collection: Collection | null;
  docs: Doc[];
  sessions: ChatSession[];
  golden: GoldenQuestion[];
  runs: EvalRun[];
  inbox: FeedbackItem[];
  profile: RetrievalProfile;
  thresholds: Thresholds;
  apiKeys: ApiKey[];
  usage: Usage;
  limits: Limits;
  questionsToday: number;
  setup: { uploaded: boolean; asked: boolean; rated: boolean; ranEval: boolean };
  geminiKeyLast4: string;
  serverKey: boolean;
  signupsPaused: boolean;
  readOnly: boolean;
  announcement: string | null;
}

export const DEFAULT_LIMITS: Limits = { fileMb: 10, filePages: 200, files: 20, storageMb: 30, questionsPerDay: 30, sections: 1500 };

export function emptyDb(): DB {
  return {
    authChecked: false,
    loaded: false,
    user: null,
    pendingEmail: null,
    collection: null,
    docs: [],
    sessions: [],
    golden: [],
    runs: [],
    inbox: [],
    profile: {
      version: 1,
      sectionTokens: 400,
      overlap: 50,
      candidates: 20,
      keepAfterRerank: 5,
      keywordWeight: 0.4,
      maxHops: 3,
      reranker: "MiniLM-L6 cross-encoder",
      model: "gemini",
    },
    thresholds: { faithfulness: 0.85, relevance: 0.8, recall: 0.75, p95: 6, cost: 0.005 },
    apiKeys: [],
    usage: { files: [0, 20], storageMb: [0, 30], sections: [0, 1500], questionsToday: [0, 30], resetsIn: "" },
    limits: DEFAULT_LIMITS,
    questionsToday: 0,
    setup: { uploaded: false, asked: false, rated: false, ranEval: false },
    geminiKeyLast4: "",
    serverKey: false,
    signupsPaused: false,
    readOnly: false,
    announcement: null,
  };
}

const SERVER_SNAPSHOT = emptyDb();
let db: DB = emptyDb();
const listeners = new Set<() => void>();

export function getDb(): DB {
  return db;
}

export function update(fn: (d: DB) => DB) {
  db = fn(db);
  listeners.forEach((l) => l());
}

export function resetStore(keep?: Partial<DB>) {
  db = { ...emptyDb(), authChecked: true, ...keep };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Select a field of the store. Return stored values as-is (no filter/map here),
 *  or the snapshot changes every render; derive with useMemo in the component. */
export function useDb<T>(select: (d: DB) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => select(db),
    () => select(SERVER_SNAPSHOT),
  );
}

/** True once the Supabase session has been checked (and, when signed in, the account loaded). */
export function useHydrated(): boolean {
  return useDb((d) => d.authChecked);
}
