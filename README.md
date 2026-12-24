# sveltekit-poppy

SvelteKit 2 and 3 server hook for [Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec.md) discovery, letting personal AI agents find your site, APIs, and OAuth server. It serves `/.well-known/poppy.json` and, when you don't already define an exact route for it, `/.well-known/oauth-protected-resource` for optional [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth metadata.

Dropping a static `poppy.json` file into `static/.well-known/` breaks down when preview deploys like `*.vercel.app` or `*.pages.dev` advertise themselves as `example.com`, or when SvelteKit's HTML error and catch-all routes answer `/.well-known/oauth-protected-resource` where agents expect a JSON `404`. On those two `/.well-known/` paths, `sveltekit-poppy` checks `event.url.host` and returns a JSON `404` on unlisted hosts (and on `oauth-protected-resource` when OAuth isn't configured); every other request passes straight through to `resolve(event)`.

Built on `poppy-core`, it runs on Node.js 22.18+, Cloudflare Workers/Pages, Bun, and Deno. Requires a SvelteKit server adapter rather than `adapter-static`.

## Install

```sh
npm install sveltekit-poppy
```

## Quick start

Export `handle` from `src/hooks.server.ts`:

```ts
import { poppy } from "sveltekit-poppy";

export const handle = poppy({
  organization: { name: "Example", domain: "example.com" },
});
```

If you already have server hooks, compose them with `sequence` from `@sveltejs/kit/hooks`. Put `poppy()` after outer security-header hooks and ahead of i18n/Paraglide locale redirects, auth gates, or HTML fallbacks:

```ts
// src/hooks.server.ts
import { sequence } from "@sveltejs/kit/hooks";
import { poppy } from "sveltekit-poppy";
import { authHandle, i18nHandle, securityHeaders } from "$lib/server/hooks";

export const handle = sequence(
  securityHeaders,
  poppy({ organization: { name: "Example", domain: "example.com" } }),
  i18nHandle,
  authHandle,
);
```

### Testing locally

Fetching `http://localhost:5173/.well-known/poppy.json` in dev returns `404` because `localhost` isn't in your allowed hosts, and Poppy requires a dotted domain or canonical IPv4 address.

Allow `example.com` through Vite's dev host check and pass `-H 'Host: example.com'` to `curl`:

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=example.com npm run dev -- --host 127.0.0.1
```

```sh
curl -H 'Host: example.com' http://127.0.0.1:5173/.well-known/poppy.json
```

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Example", "domain": "example.com" },
  "web": {}
}
```

`web: {}` advertises ordinary signed-out web browsing. Until you configure `oauth`, `GET /.well-known/oauth-protected-resource` returns a JSON `404` (`{"error":"not_found"}`).

Against a built server (such as `node build` on `adapter-node`; Vite's dev server blocks unknown `Host` headers with `403` before hooks run), check discovery, host isolation, and `HEAD` handling with [`poppy-conformance`](https://github.com/switchfrog/poppy-conformance):

```sh
npx poppy-conformance --url http://127.0.0.1:3000 --host example.com
```

If you do this often, add `server: { allowedHosts: ["example.com"] }` in `vite.config.ts`. Or, to open `http://127.0.0.1:5173/.well-known/poppy.json` directly in a browser during local dev without leaking a local host to production, gate `127.0.0.1:5173` on `dev` from `$app/environment`:

```ts
import { dev } from "$app/environment";
import { poppy } from "sveltekit-poppy";

export const handle = poppy({
  organization: { name: "Example", domain: "example.com" },
  hosts: dev ? ["example.com", "127.0.0.1:5173"] : ["example.com"],
});
```

## Advertising APIs and OAuth

```ts
import { poppy, type PoppyOptions } from "sveltekit-poppy";

const options: PoppyOptions = {
  organization: {
    name: "Example",
    domain: "example.com",
    logo_uri: "https://example.com/logo.png",
  },
  apis: [
    { type: "openapi", url: "https://example.com/openapi.json", description: "Orders" },
    { type: "mcp", url: "https://example.com/mcp", description: "Catalog search" },
  ],
  oauth: {
    issuer: "https://auth.example.com",
    scopes_supported: ["orders:read"],
    scopes: { "orders:read": "Read your orders" },
    scope_hints: {
      "orders:read": { changes: "none", personal_data: true },
    },
  },
};

export const handle = poppy(options);
```

With `oauth` configured, the two routes return:

```jsonc
// GET /.well-known/oauth-protected-resource -> 200
{
  "resource": "https://example.com",
  "authorization_servers": ["https://auth.example.com"],
  "scopes_supported": ["orders:read"]
}

// GET /.well-known/poppy.json -> 200
{
  "protocol_version": "1.0",
  "organization": {
    "name": "Example",
    "domain": "example.com",
    "logo_uri": "https://example.com/logo.png"
  },
  "web": {},
  // ...apis, plus:
  "auth": {
    "issuer": "https://auth.example.com",
    "scopes": { "orders:read": "Read your orders" },
    "scope_hints": {
      "orders:read": { "changes": "none", "personal_data": true }
    }
  }
}
```

`scopes_supported` is optional: omitting it leaves that key out of `oauth-protected-resource` so agents read supported scopes from your OAuth issuer's server metadata instead. Setting `oauth.disabled: true` (with `scopes_supported`, `scopes`, and `scope_hints` omitted) keeps returning `200` with your issuer identity on both routes and adds `auth.disabled: true` in `poppy.json` so agents don't offer sign-in.

### App-owned OAuth routes

By default, if your SvelteKit app defines an exact route for `/.well-known/oauth-protected-resource`, including inside a route group like `src/routes/(public)/.well-known/oauth-protected-resource/+server.ts`, `sveltekit-poppy` steps aside and lets your route run. Catch-all routes like `[...rest]` do not count as an exact match, so `sveltekit-poppy` still answers ahead of them.

Set `manageOAuthRoute: false` if a dynamic route in your app serves OAuth metadata, or `manageOAuthRoute: true` to override an exact route. Static files in `static/.well-known/` and prerendered pages always run before SvelteKit server hooks.

## Options

`poppy(options)` validates settings at startup and throws a `TypeError` on malformed `https://` URLs, wildcards, or invalid combinations:

```ts
export interface PoppyOptions {
  organization: {
    name: string;
    domain: string;      // e.g. "example.com" or "shop.example.com:8443", omitting :443
    logo_uri?: string;   // https:// URL
  };
  hosts?: readonly string[];      // replaces [organization.domain]; list organization.domain too to keep both
  base?: string;                  // subpath prefix like "/docs"; pass resolve("") (Kit 3) or resolve("/") (Kit 2.26+) from "$app/paths"
  enabled?: boolean;              // default: true; false returns a JSON 404 on managed paths
  manageOAuthRoute?: boolean;     // default: auto-detect exact app route
  web?: {
    disabled?: boolean;                // API/agent-only; requires apis or agent
    unscoped?: boolean;                // browser sign-in grants full account access
    browser_session_endpoint?: string; // https:// base URL; no trailing slash, query, or fragment
  };
  apis?: readonly {
    type: "mcp" | "openapi";
    url: string;         // https:// URL
    description: string;
  }[];
  oauth?: {
    issuer: string;      // https:// issuer URL; no query or fragment
    disabled?: boolean;
    scopes_supported?: readonly string[]; // emitted in oauth-protected-resource
    scopes?: Record<string, string>;      // emitted under auth.scopes in poppy.json
    scope_hints?: Record<string, {        // emitted under auth.scope_hints in poppy.json
      changes: "none" | "reversible" | "irreversible";
      personal_data: boolean;
    }>;
  };
  agent?: {
    protocols: readonly {
      type: string;
      endpoint: string;  // https:// URL
      description: string;
      access?: "session" | "signed_in";
    }[];
  };
  tasks?: { endpoint: string }; // https:// URL
  extensions?: Record<string, readonly {
    version: string;
    endpoint?: string;   // https:// URL
    [field: string]: unknown;
  }[]>;
  supported_versions?: Record<string, string>;
}
```

`agent`, `tasks`, `extensions`, and `web` pass straight through to the corresponding Poppy 1.0 discovery fields. When `hosts` lists multiple domains, each response sets both `organization.domain` in `poppy.json` and `resource` (`https://<matched-host>`) in `oauth-protected-resource` to whichever host matched `event.url.host`.

Note that non-empty `oauth.scopes_supported` throws at startup when `manageOAuthRoute` is `false`, and `oauth.disabled: true` requires omitting `scopes`, `scope_hints`, and any non-empty `scopes_supported`. `supported_versions` (e.g. `{ "0.4": "https://example.com/poppy-0.4.json" }`) only works when `hosts` contains a single domain matching those URLs.

## Deployment notes

### `adapter-node` and reverse proxies

`sveltekit-poppy` checks `event.url.host`. On `adapter-node`, watch out for `ORIGIN=https://example.com`: setting a fixed `ORIGIN` tells `adapter-node` to rewrite `event.url.host` on **every** incoming request to `example.com`, so any preview domains pointing at that container must be blocked at your edge proxy. When serving multiple domains listed in `hosts` behind a trusted proxy that overwrites `X-Forwarded-Host`, configure `adapter-node` with `HOST_HEADER=x-forwarded-host` instead of a fixed `ORIGIN`.

### Subpaths (`kit.paths.base`) and trailing slashes

Agents always fetch `/.well-known/...` at the origin root. Because SvelteKit rejects URLs outside `kit.paths.base` before running `handle`, pass `base: resolve("")` from `$app/paths` on SvelteKit 3 (or `resolve("/")` on SvelteKit 2.26+, and `base` before SvelteKit 2.26):

```ts
import { resolve } from "$app/paths";
import { poppy } from "sveltekit-poppy";

export const handle = poppy({
  base: resolve(""),
  organization: { name: "Example", domain: "example.com" },
});
```

Then rewrite both root `/.well-known/*` paths internally to `/<base>/.well-known/*` at your front proxy rather than returning a redirect. If you have a catch-all route like `src/routes/[...rest]/+server.ts`, keep `trailingSlash` set to `"never"` or `"ignore"` so SvelteKit doesn't redirect `/.well-known/poppy.json` to `poppy.json/` before hooks run.

### `POPPY_ENABLED` and caching

To disable discovery at runtime without rebuilding, set `POPPY_ENABLED=false` in your server environment rather than Vite's build-time `.env` (`event.platform?.env.POPPY_ENABLED` takes precedence over `process.env.POPPY_ENABLED`).

One gotcha: once `POPPY_ENABLED` is defined, only lowercase `"true"` or a boolean `true` Workers binding keeps discovery active. Values like `POPPY_ENABLED=1`, `POPPY_ENABLED=TRUE`, or an empty `POPPY_ENABLED=""` will turn discovery **off** and return a JSON `404`; leave the variable unset when you don't need an override.

`200` responses send `Vary: Host` and `Cache-Control: public, max-age=3600`. Include `Host` in your CDN cache key and purge cached responses after changing domains or flipping `POPPY_ENABLED=false`.

## Contributing

Requires Node.js 22.18+:

```sh
npm ci
npm run typecheck
npm test
npm run test:kit2
npm run check:package
```

## License

[MIT](LICENSE)
