"use client";

/**
 * API client. Auth goes to Supabase (supabase-js); everything else goes to the
 * FastAPI backend with the user's access token. Results land in lib/store.ts,
 * which the screens read.
 */
import { ApiError, http } from "./http";
import { getDb, resetStore, update } from "./store";
import { supabase } from "./supabase";
import type {
  ApiKey,
  ChatSession,
  Collection,
  CollectionPreset,
  Doc,
  EvalRun,
  FeedbackItem,
  GoldenQuestion,
  Limits,
  Message,
  OutlineItem,
  PerQuestionDiff,
  RankedRow,
  RetrievalProfile,
  SectionDetail,
  Suggestion,
  Thresholds,
  Usage,
  User,
  VersionLink,
} from "./types";

export { ApiError };

type MeOut = User & { setup: Partial<{ uploaded: boolean; asked: boolean; rated: boolean; ranEval: boolean }> };
type UsageOut = Usage & { limits: Limits };

/* ---------- loading ---------- */

function applyUsage(u: UsageOut) {
  update((d) => ({ ...d, usage: u, limits: u.limits, questionsToday: u.questionsToday[0] }));
}

export async function refreshStatus() {
  const s = await http<{ signupsPaused: boolean; readOnly: boolean; announcement: string | null; limits: Limits }>("/status");
  update((d) => ({ ...d, signupsPaused: s.signupsPaused, readOnly: s.readOnly, announcement: s.announcement, limits: d.user ? d.limits : s.limits }));
}

export async function refreshMe() {
  const me = await http<MeOut>("/me");
  const { setup, ...user } = me;
  update((d) => ({ ...d, user, setup: { uploaded: false, asked: false, rated: false, ranEval: false, ...setup } }));
}

export async function refreshUsage() {
  applyUsage(await http<UsageOut>("/me/usage"));
}

export async function refreshDocs() {
  const docs = await http<Doc[]>("/documents");
  update((d) => ({ ...d, docs }));
  if (docs.some((x) => !["ready", "failed"].includes(x.status))) pollDocs();
}

export async function refreshSessions() {
  const sessions = await http<ChatSession[]>("/sessions");
  update((d) => ({ ...d, sessions }));
}

export async function refreshEvals() {
  const [golden, runs, inbox] = await Promise.all([
    http<GoldenQuestion[]>("/golden"),
    http<EvalRun[]>("/runs"),
    http<FeedbackItem[]>("/feedback"),
  ]);
  update((d) => ({ ...d, golden, runs, inbox }));
  const running = runs.find((r) => r.gate === "running");
  if (running) driveRun(running.id);
}

export async function refreshSettings() {
  const s = await http<{ profile: RetrievalProfile; thresholds: Thresholds; geminiKeyLast4: string; serverKey: boolean; apiKeys: ApiKey[] }>(
    "/settings",
  );
  update((d) => ({ ...d, profile: s.profile, thresholds: s.thresholds, geminiKeyLast4: s.geminiKeyLast4, serverKey: s.serverKey, apiKeys: s.apiKeys }));
}

/** Loads everything the app shell needs after sign-in. */
export async function loadAll() {
  await refreshMe();
  const [cols] = await Promise.all([
    http<Collection[]>("/collections"),
    refreshStatus(),
    refreshUsage(),
    refreshDocs(),
    refreshSessions(),
    refreshEvals(),
    refreshSettings(),
  ]);
  update((d) => ({ ...d, collection: cols[0] ?? null, loaded: true }));
}

let docTimer: ReturnType<typeof setTimeout> | null = null;
function pollDocs() {
  if (docTimer) return;
  docTimer = setTimeout(async () => {
    docTimer = null;
    try {
      await refreshDocs();
      const d = getDb();
      if (!d.docs.some((x) => !["ready", "failed"].includes(x.status))) await refreshUsage();
    } catch {
      /* signed out or offline: stop polling */
    }
  }, 900);
}

/* ---------- auth ---------- */

function authMessage(msg: string): string {
  if (/database error saving new user/i.test(msg)) return "Sign-ups are paused right now. Try again later.";
  if (/invalid login credentials/i.test(msg)) return "Email or password is wrong.";
  if (/email not confirmed/i.test(msg)) return "Verify your email first. We sent you a new code.";
  if (/token has expired or is invalid/i.test(msg)) return "That code didn't work or has expired. Request a new one.";
  if (/rate limit/i.test(msg)) return "Too many attempts. Wait a minute and try again.";
  return msg;
}

export async function signUp(email: string, password: string) {
  if (password.length < 12) throw new ApiError("Use at least 12 characters.");
  try {
    await refreshStatus();
  } catch {
    /* API down: Supabase still decides */
  }
  if (getDb().signupsPaused) throw new ApiError("Sign-ups are paused right now. Try again later.");
  const { error } = await supabase().auth.signUp({ email, password });
  if (error) throw new ApiError(authMessage(error.message));
  update((d) => ({ ...d, pendingEmail: email }));
}

export async function verifyCode(code: string) {
  if (!/^\d{6}$/.test(code)) throw new ApiError("Enter all 6 digits.");
  const email = getDb().pendingEmail;
  if (!email) throw new ApiError("Start again from sign up so we know which email to check.");
  const { error } = await supabase().auth.verifyOtp({ email, token: code, type: "signup" });
  if (error) throw new ApiError(authMessage(error.message));
  update((d) => ({ ...d, pendingEmail: null }));
  await loadAll();
}

export async function resendCode() {
  const email = getDb().pendingEmail;
  if (!email) return;
  const { error } = await supabase().auth.resend({ type: "signup", email });
  if (error) throw new ApiError(authMessage(error.message));
}

export async function signIn(email: string, password: string) {
  if (!email.includes("@")) throw new ApiError("Enter a valid email.");
  if (!password) throw new ApiError("Enter your password.");
  const { error } = await supabase().auth.signInWithPassword({ email, password });
  if (error) {
    if (/email not confirmed/i.test(error.message)) {
      update((d) => ({ ...d, pendingEmail: email }));
      await supabase().auth.resend({ type: "signup", email });
    }
    throw new ApiError(authMessage(error.message));
  }
  await loadAll();
}

export async function signInWithGoogle() {
  const { error } = await supabase().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${window.location.origin}/chat` },
  });
  if (error) throw new ApiError(/not enabled|unsupported provider/i.test(error.message) ? "Google sign-in isn't set up yet. Use email for now." : error.message);
}

export async function sendPasswordReset(email: string) {
  if (!email.includes("@")) throw new ApiError("Enter your email first.");
  const { error } = await supabase().auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/account` });
  if (error) throw new ApiError(authMessage(error.message));
}

export async function signOut() {
  await supabase().auth.signOut();
  resetStore();
}

/* ---------- account ---------- */

export async function updateAccount(name: string, email: string) {
  await http("/me", { method: "PATCH", json: { name } });
  const current = getDb().user?.email;
  if (email && current && email !== current) {
    const { error } = await supabase().auth.updateUser({ email });
    if (error) throw new ApiError(authMessage(error.message));
  }
  await refreshMe();
}

export async function changePassword(password: string) {
  if (password.length < 12) throw new ApiError("Use at least 12 characters.");
  const { error } = await supabase().auth.updateUser({ password });
  if (error) throw new ApiError(authMessage(error.message));
}

export async function setGoogleConnected(on: boolean) {
  const sb = supabase();
  if (on) {
    const { error } = await sb.auth.linkIdentity({ provider: "google", options: { redirectTo: `${window.location.origin}/account` } });
    if (error) throw new ApiError(/manual linking|not enabled|unsupported provider/i.test(error.message) ? "Google sign-in isn't set up yet." : error.message);
    return;
  }
  const { data } = await sb.auth.getUserIdentities();
  const g = data?.identities.find((i) => i.provider === "google");
  if (g) {
    const { error } = await sb.auth.unlinkIdentity(g);
    if (error) throw new ApiError(error.message);
  }
  await refreshMe();
}

export async function exportData() {
  const blob = await http<Blob>("/me/export");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "proofed-export.zip";
  a.click();
  URL.revokeObjectURL(a.href);
}

export async function deleteAccount() {
  await http("/me", { method: "DELETE" });
  await signOut();
}

/* ---------- collections and documents ---------- */

export async function createCollection(name: string, preset: CollectionPreset) {
  const c = await http<Collection>("/collections", { method: "POST", json: { name, preset } });
  update((d) => ({ ...d, collection: c }));
}

export interface UploadResult {
  id?: string;
  name: string;
  error?: string;
  duplicate?: boolean;
}

/** Uploads files; the server checks limits, stores them and queues ingestion. */
export async function uploadFiles(files: File[], opts: { tags?: string[]; docKind?: string } = {}): Promise<UploadResult[]> {
  const form = new FormData();
  files.forEach((f) => form.append("files", f, f.name));
  form.append("tags", (opts.tags || []).join(","));
  form.append("doc_kind", opts.docKind || "");
  const r = await http<{ results: UploadResult[] }>("/documents", { method: "POST", body: form });
  update((d) => ({ ...d, setup: { ...d.setup, uploaded: true } }));
  await Promise.all([refreshDocs(), refreshUsage()]);
  return r.results;
}

export async function deleteDocs(ids: string[]) {
  await http("/documents/delete", { method: "POST", json: { ids } });
  await Promise.all([refreshDocs(), refreshUsage()]);
}

export async function unlinkVersion(docId: string) {
  await http(`/documents/${docId}/unlink`, { method: "POST" });
  await refreshDocs();
}

export async function linkVersion(olderId: string, newerId: string) {
  await http(`/documents/${olderId}/link`, { method: "POST", json: { newer_id: newerId } });
  await refreshDocs();
}

export interface DocumentDetail {
  doc: Doc;
  outline: OutlineItem[];
  sections: SectionDetail[];
  links: VersionLink[];
}

export const getDocument = (id: string) => http<DocumentDetail>(`/documents/${id}`);
export const getPage = (id: string, n: number) => http<{ doc: Doc; page: number; sections: SectionDetail[] }>(`/documents/${id}/pages/${n}`);
export const searchDocument = (id: string, q: string) => http<SectionDetail[]>(`/documents/${id}/search?q=${encodeURIComponent(q)}`);
export const getSection = (id: string) => http<SectionDetail>(`/sections/${id}`);
export const fileUrl = (id: string) => http<{ url: string }>(`/documents/${id}/file`);

/* ---------- chat ---------- */

export async function newSession(firstQuestion: string): Promise<string> {
  const s = await http<ChatSession>("/sessions", { method: "POST", json: { title: firstQuestion } });
  update((d) => ({ ...d, sessions: [s, ...d.sessions] }));
  return s.id;
}

export async function ask(sessionId: string, question: string, docType?: string): Promise<void> {
  const tempId = `pending_${Date.now()}`;
  const userMsg: Message = { id: tempId, role: "user", text: question };
  update((d) => ({
    ...d,
    sessions: d.sessions.map((s) => (s.id === sessionId ? { ...s, updated: "Today", messages: [...s.messages, userMsg] } : s)),
  }));
  try {
    const r = await http<{ user: Message; assistant: Message }>(`/sessions/${sessionId}/ask`, {
      method: "POST",
      json: { question, doc_type: docType && docType !== "Any" ? docType : null },
    });
    update((d) => ({
      ...d,
      setup: { ...d.setup, asked: true },
      sessions: d.sessions.map((s) =>
        s.id === sessionId ? { ...s, messages: [...s.messages.filter((m) => m.id !== tempId), r.user, r.assistant] } : s,
      ),
    }));
  } catch (e) {
    update((d) => ({
      ...d,
      sessions: d.sessions.map((s) => (s.id === sessionId ? { ...s, messages: s.messages.filter((m) => m.id !== tempId) } : s)),
    }));
    throw e;
  } finally {
    refreshUsage().catch(() => {});
  }
}

export async function rateMessage(sessionId: string, messageId: string, value: "up" | "down", comment?: string) {
  update((d) => ({
    ...d,
    setup: { ...d.setup, rated: true },
    sessions: d.sessions.map((s) =>
      s.id === sessionId ? { ...s, messages: s.messages.map((m) => (m.id === messageId ? { ...m, feedback: value } : m)) } : s,
    ),
  }));
  await http(`/messages/${messageId}/feedback`, { method: "POST", json: { value, comment: comment || "" } });
  if (value === "down") {
    const inbox = await http<FeedbackItem[]>("/feedback");
    update((d) => ({ ...d, inbox }));
  }
}

export async function deleteSession(id: string) {
  update((d) => ({ ...d, sessions: d.sessions.filter((s) => s.id !== id) }));
  await http(`/sessions/${id}`, { method: "DELETE" });
}

export const getSuggestions = () => http<Suggestion[]>("/suggestions");
export const getScope = (docType?: string) =>
  http<{ inScope: number; total: number }>(`/scope${docType && docType !== "Any" ? `?doc_type=${docType}` : ""}`);

/* ---------- evals ---------- */

export async function addGolden(question: string, reference: string, sources: string[], feedbackId?: string) {
  await http("/golden", { method: "POST", json: { question, reference, sources, feedback_id: feedbackId ?? null } });
  await refreshEvals();
}

export async function removeGolden(id: string) {
  update((d) => ({ ...d, golden: d.golden.filter((g) => g.id !== id) }));
  await http(`/golden/${id}`, { method: "DELETE" });
}

export async function dismissFeedback(id: string) {
  update((d) => ({ ...d, inbox: d.inbox.filter((f) => f.id !== id) }));
  await http(`/feedback/${id}/dismiss`, { method: "POST" });
}

const ticking = new Set<string>();

/** Polls a running eval run until it finishes. */
export function driveRun(id: string) {
  if (ticking.has(id)) return;
  ticking.add(id);
  const step = async () => {
    try {
      const runs = await http<EvalRun[]>("/runs");
      update((d) => ({ ...d, runs }));
      const r = runs.find((x) => x.id === id);
      if (r && r.gate === "running") {
        setTimeout(step, 1000);
        return;
      }
      ticking.delete(id);
      await refreshEvals();
      await refreshMe();
    } catch {
      ticking.delete(id);
    }
  };
  setTimeout(step, 800);
}

export async function startRun(change: string) {
  const r = await http<EvalRun>("/runs", { method: "POST", json: { change } });
  update((d) => ({ ...d, runs: [r, ...d.runs] }));
  driveRun(r.id);
}

export async function cancelRun(id: string) {
  await http(`/runs/${id}/cancel`, { method: "POST" });
  ticking.delete(id);
  await refreshEvals();
}

export const compareRuns = (a: string, b: string) =>
  http<{ a: EvalRun; b: EvalRun; rows: PerQuestionDiff[] }>(`/runs/compare?a=${a}&b=${b}`);

/* ---------- settings ---------- */

export async function saveProfile(p: RetrievalProfile) {
  const profile = await http<RetrievalProfile>("/settings/profile", { method: "PUT", json: p });
  update((d) => ({ ...d, profile }));
}

export async function saveThresholds(t: Thresholds) {
  const thresholds = await http<Thresholds>("/settings/thresholds", { method: "PUT", json: t });
  update((d) => ({ ...d, thresholds }));
}

export async function saveGeminiKey(key: string) {
  const r = await http<{ geminiKeyLast4: string }>("/settings/gemini-key", { method: "PUT", json: { key } });
  update((d) => ({ ...d, geminiKeyLast4: r.geminiKeyLast4 }));
}

export async function createApiKey(name: string): Promise<string> {
  const r = await http<{ secret: string; apiKeys: ApiKey[] }>("/settings/api-keys", { method: "POST", json: { name } });
  update((d) => ({ ...d, apiKeys: r.apiKeys }));
  return r.secret;
}

export async function revokeApiKey(id: string) {
  const r = await http<{ apiKeys: ApiKey[] }>(`/settings/api-keys/${id}`, { method: "DELETE" });
  update((d) => ({ ...d, apiKeys: r.apiKeys }));
}

export const runPlayground = (query: string, profile: Partial<RetrievalProfile>) =>
  http<{ keyword: RankedRow[]; vector: RankedRow[]; fused: RankedRow[]; reranked: RankedRow[] }>("/playground", {
    method: "POST",
    json: { query, profile },
  });

/* ---------- admin ---------- */

export type Tone = "ok" | "warn" | "bad" | "muted";
export interface AdminOverview {
  headline: string;
  refreshed: string;
  kpis: { label: string; value: string; delta: string; tone: Tone }[];
  services: { name: string; host: string; info: string; status: string; tone: Tone }[];
  limits: { name: string; per: string; used: number; cap: number; unit: string }[];
  days: [string, number, number][];
  alerts: { title: string; detail: string; when: string; tone: Tone }[];
  users: { email: string; id: string; joined: string; docs: number; storageMb: number; q7: number; status: string }[];
  queue: { waiting: number; processing: number; failed: number; note: string };
  quality: { name: string; value: string; tone: Tone }[];
  audit: { when: string; what: string; who: string }[];
  flags: { signupsPaused: boolean; readOnly: boolean; announcement: string | null };
}

export const getAdminOverview = () => http<AdminOverview>("/admin/overview");

export async function setAdminFlag(flag: "signupsPaused" | "readOnly", value: boolean) {
  await http(`/admin/flags/${flag}`, { method: "POST", json: { value } });
  await refreshStatus();
}

export async function setAnnouncement(text: string | null) {
  await http("/admin/announcement", { method: "POST", json: { text } });
  await refreshStatus();
}

export const adminSuspend = (id: string, reason = "") => http(`/admin/users/${id}/suspend`, { method: "POST", json: { reason } });
export const adminRestore = (id: string) => http(`/admin/users/${id}/restore`, { method: "POST", json: {} });
export const adminRaiseQuota = (id: string, days = 7) =>
  http(`/admin/users/${id}/quota`, { method: "POST", json: { extra_files: 10, extra_storage_mb: 20, extra_questions: 30, days } });
export const adminRetryIngest = () => http<{ retried: number; needReupload: number }>("/admin/ingest/retry", { method: "POST" });
