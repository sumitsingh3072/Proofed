import { createNeonAuth } from "@neon/auth/next/server";

type Handlers = ReturnType<ReturnType<typeof createNeonAuth>["handler"]>;
type Method = keyof Handlers;

let handlers: Handlers | null = null;

/** Built on the first request, so `next build` works without the two settings. */
function neon(): Handlers {
  if (!handlers) {
    const baseUrl = process.env.NEON_AUTH_BASE_URL;
    const secret = process.env.NEON_AUTH_COOKIE_SECRET;
    if (!baseUrl || !secret) throw new Error("Set NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET");
    handlers = createNeonAuth({ baseUrl, cookies: { secret } }).handler();
  }
  return handlers;
}

/** Passes sign-in requests on to Neon Auth, so its cookies belong to this site. */
const on =
  (method: Method): Handlers[Method] =>
  (request, context) =>
    neon()[method](request, context);

export const GET = on("GET");
export const POST = on("POST");
