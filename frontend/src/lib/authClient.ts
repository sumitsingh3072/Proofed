"use client";

import { createAuthClient } from "@neon/auth/next";
import { ApiError } from "./http";

let client: ReturnType<typeof createAuthClient> | null = null;

/** Neon Auth in the browser. It talks to /api/auth on this site, never to Neon directly. */
export function neonAuth() {
  client ??= createAuthClient();
  return client;
}

function message(e: { message?: string; code?: string; status?: number }): string {
  const text = `${e.code ?? ""} ${e.message ?? ""}`;
  if (/invalid.?(login.?credentials|email.?or.?password)/i.test(text)) return "Email or password is wrong.";
  if (/email.?not.?(verified|confirmed)/i.test(text)) return "Verify your email first. We sent you a new code.";
  if (/invalid.?password/i.test(text)) return "Your current password is wrong.";
  if (/otp|invalid.?code/i.test(text)) return "That code didn't work or has expired. Request a new one.";
  if (/already.?exists/i.test(text)) return "That email already has an account. Sign in instead.";
  if (e.status === 429 || /rate.?limit|too.?many/i.test(text)) return "Too many attempts. Wait a minute and try again.";
  return e.message || "Something went wrong. Try again.";
}

/** Runs one auth call. The client reports some failures by returning them and others by
 *  throwing, so both become an ApiError with a message people can act on. */
export async function authCall<T>(call: Promise<{ data: T; error: unknown }>): Promise<T> {
  let error: unknown;
  try {
    const r = await call;
    if (!r.error) return r.data;
    error = r.error;
  } catch (e) {
    error = e;
  }
  const e = (error ?? {}) as { message?: string; code?: string; status?: number };
  throw new ApiError(message(e), e.status ?? 0);
}

export async function sessionUserId(): Promise<string | null> {
  const s = await authCall(neonAuth().getSession());
  return s?.user.id ?? null;
}

const isJwt = (t?: string | null): t is string => !!t && t.split(".").length === 3;

let cached: { jwt: string; expires: number } | null = null;

/** Call whenever someone signs in or out, so no token outlives its session. */
export function forgetToken() {
  cached = null;
}

/** A token for the Proofed API. It lasts 15 minutes and is renewed a minute early. */
export async function apiToken(): Promise<string | null> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.jwt;
  const s = await authCall(neonAuth().getSession());
  if (!s) return null;
  // A session served from the cookie cache has no JWT in it, and a kept one may be about to expire.
  let jwt: string | null = s.session.token;
  if (!isJwt(jwt) || expiry(jwt) < Date.now() + 60_000) jwt = (await authCall(neonAuth().token()))?.token ?? null;
  if (!isJwt(jwt)) return null;
  cached = { jwt, expires: expiry(jwt) };
  return jwt;
}

function expiry(jwt: string): number {
  const body = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(body)).exp * 1000;
}
