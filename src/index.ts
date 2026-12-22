import type { sequence } from "@sveltejs/kit/hooks";
import { parse, type PoppyOptions } from "./options";

export type { PoppyOptions };

const oauthPath = "/.well-known/oauth-protected-resource";

function response(method: string, status: 200 | 304 | 404 | 405 | 412, body?: string) {
  const cacheable = status === 200 || status === 304;
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheable ? "public, max-age=3600" : "no-store",
  });
  if (cacheable) headers.set("Vary", "Host");
  if (status === 405) headers.set("Allow", "GET, HEAD");
  return new Response(method === "HEAD" ? null : body, { status, headers });
}

/** Create a SvelteKit server hook. Invalid discovery settings throw during initialization. */
export function poppy(options: PoppyOptions): ReturnType<typeof sequence> {
  const { documents, base, manageOAuthRoute } = parse(options);
  const discovery = base + "/.well-known/poppy.json";
  const metadata = base + oauthPath;

  return function poppyHandle({ event, resolve }) {
    const { pathname, host } = event.url;
    const path = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
    // SvelteKit exposes the originating page's pathname for data and remote requests.
    if (event.isDataRequest || event.isRemoteRequest || (path !== discovery && path !== metadata)) {
      return resolve(event);
    }
    if (path === metadata) {
      // Route groups don't appear in URLs. A catch-all is not an app-owned metadata endpoint.
      const manage = manageOAuthRoute ?? event.route?.id?.replace(/\/\([^)]+\)/g, "") !== oauthPath;
      if (!manage) return resolve(event);
    }

    const { headers, method } = event.request;
    const platform = event.platform as { env?: { POPPY_ENABLED?: unknown } } | undefined;
    const binding = platform?.env?.POPPY_ENABLED;
    const enabled = binding === undefined ? globalThis.process?.env?.POPPY_ENABLED : binding;
    const pair = documents.get(host);
    const body = path === discovery ? pair?.discovery : pair?.metadata;
    // The adapter selects the public origin. Reject invalid raw Host forms that URL silently normalizes.
    const raw = headers.get("host")?.toLowerCase();
    if (
      !body ||
      (enabled !== undefined && enabled !== "true" && enabled !== true) ||
      (raw !== undefined && raw !== host && !validProxyHost(raw))
    ) {
      return response(method, 404, '{"error":"not_found"}');
    }
    if (method !== "GET" && method !== "HEAD") {
      return response(method, 405, '{"error":"method_not_allowed"}');
    }
    const match = headers.get("if-match");
    if (match !== null && match !== "*")
      return response(method, 412, '{"error":"precondition_failed"}');
    if (headers.get("if-none-match") === "*") return response(method, 304);
    return response(method, 200, body);
  };
}

function validProxyHost(raw: string) {
  return (
    /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::[1-9]\d{0,4})?$/.test(raw) &&
    URL.parse("https://" + raw)?.host === raw.replace(/:443$/, "")
  );
}
