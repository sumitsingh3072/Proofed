export type DocType = "PDF" | "DOCX" | "PPTX" | "HTML";

export type DocStatus = "ready" | "splitting" | "queued" | "uploading" | "parsing" | "failed";

export type CollectionPreset = "contracts" | "research" | "policies" | "slides" | "course" | "mix";

export interface User {
  id: string;
  email: string;
  name: string;
  verified: boolean;
  isAdmin: boolean;
  googleConnected: boolean;
  passwordChangedAt: string;
}

export interface Collection {
  id: string;
  name: string;
  preset: CollectionPreset;
}

export interface Doc {
  id: string;
  name: string;
  type: DocType;
  pages: number | null;
  sections: number | null;
  sizeMb: number;
  status: DocStatus;
  progress?: number;
  error?: string;
  tags: string[];
  added: string;
  docDate: string | null;
  docDateSource: "text" | "filename" | "upload";
  familyId?: string;
  versionNo?: number;
  supersededBy?: string;
  supersedes?: string;
  parseSeconds?: number;
  avgTokens?: number;
  docKind?: string;
}

export interface Section {
  id: string;
  docId: string;
  page: number;
  tokens: number;
  path: string;
  text: string;
  rank?: string;
  /** Heading printed above this section in the page view, when it starts a new clause. */
  heading?: string;
}

export interface OutlineItem {
  title: string;
  page: number;
  sections: number;
  depth: number;
  active?: boolean;
}

export interface Citation {
  n: number;
  docId: string;
  docName: string;
  page: number;
  where: string;
  docDate: string;
  score: number;
  sectionId: string;
  version?: "newest" | "replaced";
  /** The cited passage and the sentence to highlight in it. */
  text?: string;
  quote?: string;
}

export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "cite"; n: number };

export interface VersionNote {
  docFamily: string;
  oldDoc: string;
  oldDate: string;
  oldValue: string;
  oldCite: number;
  newDoc: string;
  newDate: string;
  newValue: string;
  oldId?: string;
  newId?: string;
}

export interface AgentTrace {
  rewrote: boolean;
  hops: number;
  read: number;
  kept: number;
  seconds: number;
  steps: string[];
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  text?: string;
  paragraphs?: AnswerPart[][];
  citations?: Citation[];
  trace?: AgentTrace;
  versionNote?: VersionNote;
  refused?: boolean;
  faithfulness?: "passed" | "trimmed";
  followUps?: string[];
  feedback?: "up" | "down";
}

export interface ChatSession {
  id: string;
  title: string;
  updated: string;
  messages: Message[];
}

export interface Usage {
  files: [number, number];
  storageMb: [number, number];
  sections: [number, number];
  questionsToday: [number, number];
  resetsIn: string;
}

export interface GoldenQuestion {
  id: string;
  n: number;
  question: string;
  reference: string;
  sources: string[];
  lastScore: number | "refused" | null;
}

export interface FeedbackItem {
  id: string;
  question: string;
  comment: string;
  when: string;
}

export interface EvalRun {
  id: string;
  profileVersion?: number;
  n: number;
  when: string;
  change: string;
  commit: string;
  faithfulness: number;
  relevance: number;
  recall: number;
  p95: number;
  cost: number;
  gate: "passed" | "failed" | "running";
  failedOn?: string;
  progress?: [number, number];
}

export interface PerQuestionDiff {
  question: string;
  recall: [number, number];
  faithful: [number, number | "refused"];
  hops: number;
  regressed?: boolean;
}

export interface RetrievalProfile {
  version: number;
  sectionTokens: number;
  overlap: number;
  candidates: number;
  keepAfterRerank: number;
  keywordWeight: number;
  maxHops: number;
  reranker: string;
  model: "gemini" | "claude";
}

export interface Thresholds {
  faithfulness: number;
  relevance: number;
  recall: number;
  p95: number;
  cost: number;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  lastUsed: string;
}

export interface RankedRow {
  rank: number;
  id: string;
  title: string;
  doc: string;
  score: string;
  move?: string;
}

export interface Limits {
  fileMb: number;
  filePages: number;
  files: number;
  storageMb: number;
  questionsPerDay: number;
  sections: number;
}

export interface SectionDetail {
  id: string;
  docId: string;
  page: number;
  tokens: number;
  path: string;
  where: string;
  text: string;
  heading?: string | null;
  rank?: string;
  score?: number;
}

export interface VersionLink {
  id: string;
  oldId: string;
  newId: string;
  oldName: string;
  newName: string;
  relation: string;
  confidence: number;
  status: "linked" | "suggested";
}

export interface Suggestion {
  q: string;
  from: string;
}
