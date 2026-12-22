# sveltekit-poppy

Publish [Poppy 1.0 discovery](https://personalagentprotocol.org/docs/1.0/spec.md) from SvelteKit 2 or 3. No runtime dependencies, client script or account required.

```sh
npm install sveltekit-poppy
```

In `src/hooks.server.ts`, replace the name and domain with yours:

```ts
import { poppy } from "sveltekit-poppy";

export const handle = poppy({
  organization: { name: "Example", domain: "example.com" },
});
```

## Verify locally in 60 seconds

Start Vite with just your configured domain allowed, then run the curl command in another terminal. Substitute your domain in both commands and use the port Vite prints.

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=example.com npm run dev -- --host 127.0.0.1
curl -i -H 'Host: example.com' http://127.0.0.1:5173/.well-known/poppy.json
```

Expect 200 JSON with your organization, `protocol_version: "1.0"` and `web: {}` (guest browsing). Without an issuer or existing metadata route, `/.well-known/oauth-protected-resource` returns **404 JSON**. That tells a Personal Agent there is no issuer, even when the app normally serves HTML for every path.

An exact app route for OAuth metadata wins by default. Set `manageOAuthRoute: false` for an app-owned dynamic route, or `true` to override an exact route. Static and prerendered files bypass hooks at runtime.

After deploying over HTTPS, check `curl -i https://example.com/.well-known/poppy.json`.

## Existing hooks and routes

Import `sequence` from `@sveltejs/kit/hooks` and use `sequence(securityHeaders, poppy(options), paraglideHandle, auth)`. Put headers that must apply to discovery first. Mutate the returned `response.headers` rather than using `event.setHeaders()` for these direct responses. Other requests continue unchanged. Keep locale redirects, auth gates and HTML fallbacks after Poppy. Exclude the two paths from earlier `reroute` hooks, CDN redirects, static and prerendered files. Mark links to discovery on prerendered pages `rel="external"` to keep the crawler from baking in a response. A server adapter is required.

- **Base path:** Import `resolve` from `$app/paths` and pass `poppy({ base: resolve("/"), organization })` (before Kit 2.26, pass the `base` export instead). SvelteKit rejects paths outside its base before calling hooks. Internally rewrite the two public root paths to their base-prefixed equivalents, preserving Host. Don't redirect to a prefixed URL: Poppy requires the final URL to use the exact root path without a query.
- **Trailing slash:** The hook accepts both spellings. SvelteKit normalizes matched routes *before* hooks run. For a catch-all like `[...rest]/+server.ts`, use `export const trailingSlash = "ignore"` or `"never"`. Override `"always"` on matching well-known routes to avoid a redirect to `poppy.json/`.
- **Hosts:** By default only `organization.domain` is allowed. Set `hosts` to replace it with an exact list, e.g. `["example.com", "shop.example.com:8443"]`. Use dotted ASCII names or canonical IPv4, without scheme, wildcard, path or default port. Each document names the matched host. Preview hosts get 404.
- **Reverse proxies:** The allowlist applies to `event.url.host`, the public origin resolved by SvelteKit, not the internal Host header. On adapter-node a fixed `ORIGIN=https://example.com` maps **all** requests to that host. Reject preview domains and malformed Host values at the edge: a slash in Host can alter the path before hooks run. For multiple domains use `HOST_HEADER=x-forwarded-host` only behind a trusted proxy that overwrites that header. Key the cache by the resolved public host. Poppy never reads forwarding headers directly.
- **Deployment switch:** Set `POPPY_ENABLED=false` in the server process (not just Vite's `.env`) to return 404 on managed routes. If present, `event.platform?.env.POPPY_ENABLED` overrides `process.env`; unset means enabled, only boolean or string `true` enables an explicit value. For Cloudflare use standard URL behavior (compatibility date 2022-10-31 or newer). On adapters without platform bindings, including adapter-cloudflare 10, expose the setting through `process.env`. Purge adapter and CDN caches when switching it off: Cloudflare's `caches.default` can serve the previous response for an hour.
- **Caching:** GET and HEAD share status and headers. Successes set `Vary: Host` and `Cache-Control: public, max-age=3600`. Key caches by host and path. Purge when changing domains or disabling discovery. Errors use `no-store`. Other methods on published resources return 405 with `Allow: GET, HEAD` when they reach the hook.

## Describe services you already run

```ts
import type { PoppyOptions } from "sveltekit-poppy";

const options = {
  organization: { name: "Example", domain: "example.com" },
  oauth: {
    issuer: "https://auth.example.com",
    scopes_supported: ["orders:read"],
    scopes: { "orders:read": "Read your orders" },
    scope_hints: { "orders:read": { changes: "none", personal_data: true } },
  },
  apis: [{ type: "openapi", url: "https://example.com/openapi.json", description: "Orders" }],
} satisfies PoppyOptions;
```

- `oauth` publishes [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) metadata with the origin as `resource`, the issuer in `authorization_servers` and `scopes_supported` when nonempty. The issuer must list each origin in `protected_resources` without a trailing slash. Set `manageOAuthRoute: false` if the app already serves matching metadata.
- `oauth.issuer`, `disabled`, `scopes` and `scope_hints` appear under `auth` in discovery. Set `oauth.disabled: true` to retain issuer identity without offering sign-in. Omit `oauth` for an issuerless company.
- `web.browser_session_endpoint` advertises a browser join service. If browser sign-in grants full account access, set `web.unscoped: true` and describe that access in the `poppy:browser-sign-in` scope. Use `web.disabled: true` only without a join endpoint and with at least one API or Company Agent.
- `apis` accepts OpenAPI (`openapi`) and MCP (`mcp`). You can also set `organization.logo_uri`, `agent.protocols`, `tasks.endpoint`, versioned `extensions` and single-host `supported_versions` in [§3 format](https://personalagentprotocol.org/docs/1.0/spec.md). Use HTTPS. Extension-specific fields are public JSON; validate your own extensions. Signed-in agent access and mediated sign-in require an enabled issuer.

Invalid options throw when the hook is created, which can be at server startup rather than build time. Never include secrets. This hook doesn't implement sign-in, issue tokens, verify Sessions, track visitors or make network requests.

## Development

Use Node 22.18+ or 24. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run test:kit3` and `npm run check:package`. Tests build ESM and CommonJS entry points and send requests to adapter-node with Paraglide and a catch-all route. Run `TEST_BASE=/shop npm test` for a subpath deployment.

## License

[MIT](LICENSE)
