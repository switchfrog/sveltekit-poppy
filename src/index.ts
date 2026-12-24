import type { sequence } from "@sveltejs/kit/hooks";
import {
  createResponder,
  discoveryPath,
  metadataPath,
  parseOptions,
  type OAuth,
  type PoppyOptions as Options,
} from "poppy-core";

export interface PoppyOptions extends Omit<Options, "supabaseUrl" | "auth" | "oauth"> {
  oauth?: Omit<OAuth, "resourcePaths"> | undefined;
  /** Pass resolve("") (Kit 3) or resolve("/") (Kit 2.26+) from $app/paths when using paths.base. */
  base?: string | undefined;
}

function parseBase(value = "") {
  if (typeof value !== "string") throw new TypeError("sveltekit-poppy: invalid base");
  const base = value.replace(/\/$/, "");
  if (!base) return "";
  // URL silently collapses dot segments and accepts malformed escapes.
  if (!/^(?:\/[^/?#\\\s]+)+$/.test(base) || /%(?![\da-f]{2})|\/(?:\.|%2e){1,2}(?:\/|$)/i.test(base))
    throw new TypeError("sveltekit-poppy: invalid base");
  return new URL(base, "https://example.invalid").pathname;
}

function compile({ manageOAuthRoute = true, ...options }: Options) {
  try {
    // Guest sites reserve a root 404, not OAuth metadata for each advertised MCP URL.
    const config = parseOptions({
      ...options,
      manageOAuthRoute: !options.oauth && manageOAuthRoute === true ? false : manageOAuthRoute,
    });
    return createResponder({ ...config, manageOAuthRoute });
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    throw new TypeError(`sveltekit-poppy: ${cause.message}`, { cause });
  }
}

/** Create a SvelteKit server hook. Invalid discovery settings throw during initialization. */
export function poppy({
  base,
  manageOAuthRoute,
  ...options
}: PoppyOptions): ReturnType<typeof sequence> {
  const prefix = parseBase(base);
  const core = compile({ ...options, manageOAuthRoute });
  const discovery = prefix + discoveryPath;
  const metadata = prefix + metadataPath;

  return function poppyHandle({ event, resolve }) {
    const { pathname, host } = event.url;
    const path = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
    // SvelteKit exposes the originating page's pathname for data and remote requests.
    if (event.isDataRequest || event.isRemoteRequest || (path !== discovery && path !== metadata))
      return resolve(event);
    if (path === metadata) {
      // Route groups don't appear in URLs. A catch-all is not an app-owned metadata endpoint.
      const manage =
        manageOAuthRoute ?? event.route?.id?.replace(/\/\([^)]+\)/g, "") !== metadataPath;
      if (!manage) return resolve(event);
    }
    const { headers, method } = event.request;
    const platform = event.platform as { env?: { POPPY_ENABLED?: unknown } } | undefined;
    const binding = platform?.env?.POPPY_ENABLED;
    const enabled = binding === undefined ? globalThis.process?.env?.POPPY_ENABLED : binding;
    // The adapter selects the public origin. Reject raw Host forms that URL silently normalizes.
    const raw = headers.get("host")?.toLowerCase();
    const allowed =
      (enabled === undefined || enabled === "true" || enabled === true) &&
      (raw === undefined || raw === host || validProxyHost(raw));
    const result = core.respond({
      path: path.slice(prefix.length),
      method,
      host: allowed ? host : undefined,
      ifMatch: headers.get("if-match"),
      ifNoneMatch: headers.get("if-none-match"),
    });
    if (!result) return resolve(event);
    if (result.status === 200 || result.status === 304)
      result.headers["Cache-Control"] = "public, max-age=3600";
    return new Response(result.body, result);
  };
}

function validProxyHost(raw: string) {
  return (
    /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::[1-9]\d{0,4})?$/.test(raw) &&
    URL.parse("https://" + raw)?.host === raw.replace(/:443$/, "")
  );
}
