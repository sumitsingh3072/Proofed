"use client";

/**
 * API client. Signing in goes to Neon Auth; everything else goes to the FastAPI
 * backend with the user's access token. Results land in lib/store.ts,
 * which the screens read.
 */
import { announceAuthChange } from "./auth";
import { authCall, forgetToken, neonAuth, sessionUserId } from "./authClient";
import { ApiError, http } from "./http";
import { getDb, resetStore, update } from "./store";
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

// Kept in memory only, to sign in right after the email is verified.
let pendingPassword: string | null = null;

async function finishSignIn() {
  forgetToken();
  announceAuthChange();
  await loadAll();
}

const sendCode = (email: string) => authCall(neonAuth().emailOtp.sendVerificationOtp({ email, type: "email-verification" }));

export async function signUp(email: string, password: string) {
  if (password.length < 12) throw new ApiError("Use at least 12 characters.");
  try {
    await refreshStatus();
  } catch {
    /* API down: it refuses new accounts itself while sign-ups are paused */
  }
  if (getDb().signupsPaused) throw new ApiError("Sign-ups are paused right now. Try again later.");
  await authCall(neonAuth().signUp.email({ email, password, name: email.split("@")[0] }));
  pendingPassword = password;
  update((d) => ({ ...d, pendingEmail: email }));
}

export async function verifyCode(code: string) {
  if (!/^\d{6}$/.test(code)) throw new ApiError("Enter all 6 digits.");
  const email = getDb().pendingEmail;
  if (!email) throw new ApiError("Start again from sign up so we know which email to check.");
  await authCall(neonAuth().emailOtp.verifyEmail({ email, otp: code }));
  if (!(await sessionUserId())) {
    if (!pendingPassword) throw new ApiError("Your email is verified. Sign in to continue.");
    await authCall(neonAuth().signIn.email({ email, password: pendingPassword }));
  }
  pendingPassword = null;
  update((d) => ({ ...d, pendingEmail: null }));
  await finishSignIn();
}

export async function resendCode() {
  const email = getDb().pendingEmail;
  if (email) await sendCode(email);
}

export async function signIn(email: string, password: string) {
  if (!email.includes("@")) throw new ApiError("Enter a valid email.");
  if (!password) throw new ApiError("Enter your password.");
  try {
    await authCall(neonAuth().signIn.email({ email, password }));
  } catch (e) {
    if (e instanceof ApiError && /verify your email/i.test(e.message)) {
      pendingPassword = password;
      update((d) => ({ ...d, pendingEmail: email }));
      await sendCode(email);
    }
    throw e;
  }
  await finishSignIn();
}

export async function signInWithGoogle() {
  await authCall(neonAuth().signIn.social({ provider: "google", callbackURL: `${window.location.origin}/chat` }));
}

export async function sendPasswordReset(email: string) {
  if (!email.includes("@")) throw new ApiError("Enter your email first.");
  await authCall(neonAuth().emailOtp.requestPasswordReset({ email }));
}

export async function resetPassword(email: string, code: string, password: string) {
  if (!/^\d{6}$/.test(code)) throw new ApiError("Enter all 6 digits.");
  if (password.length < 12) throw new ApiError("Use at least 12 characters.");
  await authCall(neonAuth().emailOtp.resetPassword({ email, otp: code, password }));
  await signIn(email, password);
}

export async function signOut() {
  await authCall(neonAuth().signOut());
  forgetToken();
  resetStore();
  announceAuthChange();
}

/* ---------- account ---------- */

export async function updateName(name: string) {
  await http("/me", { method: "PATCH", json: { name } });
  await refreshMe();
}

export async function changePassword(currentPassword: string, newPassword: string) {
  if (newPassword.length < 12) throw new ApiError("Use at least 12 characters.");
  try {
    await authCall(neonAuth().changePassword({ currentPassword, newPassword, revokeOtherSessions: true }));
  } catch (e) {
    // The client reports a wrong current password the same way as a failed sign-in.
    if (e instanceof ApiError && /password is wrong/.test(e.message)) throw new ApiError("Your current password is wrong.", e.status);
    throw e;
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The backend builds the zip in the background; the finished link lasts a minute. */
export async function exportData() {
  const { id } = await http<{ id: string }>("/me/export", { method: "POST" });
  for (let i = 0; i < 150; i++) {
    const e = await http<{ status: string; error: string | null; url: string | null }>(`/me/export/${id}`);
    if (e.status === "failed") throw new ApiError(e.error || "Couldn't build the export. Try again.");
    if (e.url) {
      window.location.assign(e.url); // sent as an attachment, so the page stays open
      return;
    }
    await wait(2000);
  }
  throw new ApiError("The export is taking longer than usual. Try again in a few minutes.");
}

export async function deleteAccount() {
  await http("/me", { method: "DELETE" });
  // The sign-in itself is gone by now, so Neon may answer this with an error.
  await signOut().catch(() => {
    forgetToken();
    resetStore();
  });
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

interface UploadForm {
  url: string;
  fields: Record<string, string>;
}

async function sha256(file: File): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sendToS3(form: UploadForm, file: File) {
  const body = new FormData();
  Object.entries(form.fields).forEach(([k, v]) => body.append(k, v));
  body.append("file", file); // S3 ignores anything after the file
  const res = await fetch(form.url, { method: "POST", body });
  if (!res.ok) throw new Error(`S3 answered ${res.status}`);
}

/** Uploads files straight to S3. The API checks limits first and queues ingestion after. */
export async function uploadFiles(files: File[], opts: { tags?: string[]; docKind?: string } = {}): Promise<UploadResult[]> {
  const list = [];
  for (const f of files) list.push({ name: f.name, size: f.size, sha256: await sha256(f) });
  const r = await http<{ results: (UploadResult & { upload?: UploadForm })[] }>("/documents/uploads", {
    method: "POST",
    json: { files: list, tags: opts.tags || [], doc_kind: opts.docKind || "" },
  });
  await refreshDocs();
  const results = await Promise.all(
    r.results.map(async ({ upload, ...result }, i): Promise<UploadResult> => {
      if (!upload) return result;
      try {
        await sendToS3(upload, files[i]);
        await http(`/documents/${result.id}/uploaded`, { method: "POST" });
        return result;
      } catch {
        await http("/documents/delete", { method: "POST", json: { ids: [result.id] } }).catch(() => {});
        return { name: result.name, error: "upload failed; try again" };
      }
    }),
  );
  const sent = results.filter((x) => !x.error).length;
  if (sent) update((d) => ({ ...d, setup: { ...d.setup, uploaded: true } }));
  await Promise.all([refreshDocs(), refreshUsage()]);
  const lost = r.results.filter((x, i) => x.upload && results[i].error).length;
  if (lost && !sent) throw new ApiError("Upload failed. Check your connection and try again.");
  return results;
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
