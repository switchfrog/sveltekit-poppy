import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { RequestEvent } from "@sveltejs/kit";
import { poppy, type PoppyOptions } from "sveltekit-poppy";

const organization = { name: "Example", domain: "example.test" };
const issuer = "https://auth.example.test";
const discovery = "/.well-known/poppy.json";
const metadata = "/.well-known/oauth-protected-resource";

function request(handle: ReturnType<typeof poppy>, path: string, host?: string, enabled?: unknown) {
  const url = new URL(path, (host && URL.parse("https://" + host)) || "https://example.test");
  const event = {
    request: new Request(url, { headers: host === undefined ? {} : { host } }),
    url,
    platform: { env: { POPPY_ENABLED: enabled } } as App.Platform,
  } as RequestEvent;
  return handle({ event, resolve: async () => new Response("app") });
}

test("both package entry points serve guest discovery", async () => {
  const cjs = createRequire(import.meta.url)("sveltekit-poppy");
  for (const hook of [poppy, cjs.poppy]) {
    const handle = hook({ organization });
    assert.deepEqual(await (await request(handle, discovery)).json(), {
      protocol_version: "1.0",
      organization,
      web: {},
    });
  }
});

test("publishes the configured interfaces and separates OAuth metadata", async () => {
  const options = {
    organization,
    web: { browser_session_endpoint: "https://example.test/join", unscoped: true },
    apis: [{ type: "mcp", url: "https://example.test/mcp", description: "Catalog" }],
    tasks: { endpoint: "https://example.test/tasks" },
    agent: {
      protocols: [
        {
          type: "poppy",
          endpoint: "https://example.test/chat",
          access: "signed_in",
          description: "Support",
        },
      ],
    },
    supported_versions: { "0.9": "https://example.test/v0.9.json" },
    extensions: {
      "example.test/wrap": [{ version: "1", endpoint: "https://example.test/wrap", gift: true }],
    },
    oauth: {
      issuer,
      scopes_supported: ["orders"],
      scopes: { orders: "Read orders" },
      scope_hints: { orders: { changes: "none", personal_data: true } },
    },
  } satisfies PoppyOptions;
  const handle = poppy(options);
  const { oauth, ...doc } = options;
  const { scopes_supported, ...auth } = oauth;
  assert.deepEqual(await (await request(handle, discovery)).json(), {
    ...doc,
    protocol_version: "1.0",
    auth,
  });
  assert.deepEqual(await (await request(handle, metadata)).json(), {
    resource: "https://example.test",
    authorization_servers: [issuer],
    scopes_supported,
  });
});

test("a guest MCP endpoint can include a query without claiming path-scoped metadata", async () => {
  const apis = [
    { type: "mcp", url: "https://example.test/mcp?tenant=shop", description: "Search" },
  ] as const;
  const handle = poppy({ organization, apis });
  assert.deepEqual((await (await request(handle, discovery)).json()).apis, apis);
  assert.equal((await request(handle, metadata)).status, 404);
  assert.equal(await (await request(handle, metadata + "/mcp")).text(), "app");
});

test("disabled sign-in retains issuer and omits empty scopes", async () => {
  const handle = poppy({
    organization,
    hosts: ["shop.example.test:8443"],
    oauth: { issuer, disabled: true, scopes_supported: [] },
  });
  const host = "SHOP.EXAMPLE.TEST:8443";
  assert.deepEqual(await (await request(handle, metadata, host)).json(), {
    resource: "https://shop.example.test:8443",
    authorization_servers: [issuer],
  });
  const doc = await (await request(handle, discovery, host)).json();
  assert.deepEqual(doc.auth, { issuer, disabled: true });
  for (const denied of [
    "example.test",
    "shop.example.test:8443:443",
    "shop.example.test:08443",
    "",
  ]) {
    assert.equal((await request(handle, discovery, denied)).status, 404);
  }
});

test("base, app-owned metadata and per-request deployment settings", async () => {
  const handle = poppy({ organization, base: "/shop", manageOAuthRoute: false });
  assert.equal(await (await request(handle, "/shop" + metadata)).text(), "app");
  assert.equal(await (await request(handle, discovery)).text(), "app");
  for (const [enabled, expected] of [
    ["false", 404],
    ["typo", 404],
    [null, 404],
    [false, 404],
    [true, 200],
    ["true", 200],
  ] as const) {
    const res = await request(handle, "/shop" + discovery, undefined, enabled);
    assert.equal(res.status, expected);
  }
});

test("invalid input is rejected before serving", () => {
  const protocol = {
    type: "poppy",
    endpoint: "https://example.test/chat",
    description: "Chat",
    access: "signed_in",
  };
  for (const value of [
    { hosts: [] },
    { hosts: ["x".repeat(64) + ".test"] },
    { hosts: ["a.".repeat(125) + "test"] },
    { unknown: "option" },
    { base: "/shop//" },
    { web: { browser_session_endpoint: "https://example.test/join/" } },
    { oauth: { issuer: issuer + "/%GG" } },
    { extensions: { "gift-wrap": [{ version: "1" }] } },
    { extensions: { "shop/wrap": [{ version: "1" }] } },
    { extensions: { "example.test:8443/gift": [{ version: "1" }] } },
    { extensions: { "browser-control": [{ version: "1" }] } },
    { extensions: { operations: [{ version: "3", endpoint: "https://example.test/op" }] } },
    { hosts: ["example.test:8443:443"] },
    { hosts: ["127.1"] },
    { hosts: ["999.999.999.999"] },
    { hosts: ["0177.0.0.1"] },
    { hosts: ["0.0.0.0"] },
    { oauth: { issuer: issuer + ":443" } },
    { oauth: { issuer: issuer + "/?q" } },
    { oauth: { issuer, scopes: { "bad scope": "Read" } } },
    { oauth: { issuer, scope_hints: { read: { changes: "never", personal_data: false } } } },
    { apis: [{ type: "mcp", description: "Search", url: "https://example.test/mcp#fragment" }] },
    { web: { unscoped: true } },
    { web: { disabled: true } },
    { web: { browser_session_endpoint: "http://example.test/join" } },
    { supported_versions: { "0.9": "https://other.test/doc" } },
    { agent: { protocols: [] } },
    { agent: { protocols: [protocol] }, oauth: { issuer, disabled: true } },
    { extensions: { "mediated-sign-in": [{ version: "1" }] } },
    { extensions: { "example.test/gift": [{ version: "1", endpoint: "/gift" }] } },
    { tasks: { endpoint: "https://user@example.test/tasks" } },
  ]) {
    assert.throws(
      () => poppy({ organization, ...value } as PoppyOptions),
      /sveltekit-poppy/,
      JSON.stringify(value),
    );
  }
});

test("resolve('/') accepts root, prefixed and non-ASCII paths", async () => {
  for (const base of ["/", "/shop/", "/café/"]) {
    const handle = poppy({ organization, base });
    assert.equal((await request(handle, base + ".well-known/poppy.json")).status, 200);
  }
});

test("an exact app route owns OAuth unless explicitly overridden", async () => {
  const event = {
    url: new URL(metadata, "https://example.test"),
    request: new Request("https://example.test" + metadata),
    route: { id: "/(auth)" + metadata },
  } as RequestEvent;
  for (const manageOAuthRoute of [undefined, false, true]) {
    const handle = poppy({ organization, oauth: { issuer }, manageOAuthRoute });
    const response = await handle({ event, resolve: async () => new Response("app issuer") });
    if (manageOAuthRoute) assert.deepEqual((await response.json()).authorization_servers, [issuer]);
    else assert.equal(await response.text(), "app issuer");
  }
});

test("the published snapshot cannot change after validation", async () => {
  let reads = 0;
  const tasks = Object.defineProperty({ endpoint: "https://example.test/tasks" }, "toJSON", {
    value: () => ({ endpoint: "http://other.test" }),
  });
  const handle = poppy({
    organization,
    tasks,
    oauth: {
      get issuer() {
        return ++reads === 1 ? issuer : "http://other.test";
      },
    },
  });
  const doc = await (await request(handle, discovery)).json();
  assert.equal(doc.auth.issuer, issuer);
  assert.equal(doc.tasks.endpoint, "https://example.test/tasks");
  assert.equal(reads, 1);
});

test("mediated sign-in fields are distinct and cannot replace OAuth parameters", () => {
  const field = { name: "email", label: "Account", secret: false };
  const mediated = (fields: (typeof field)[], scopes: string[]) =>
    poppy({
      organization,
      oauth: { issuer },
      extensions: { "mediated-sign-in": [{ version: "1", fields, scopes }] },
    });
  mediated([field], ["orders"]);
  assert.throws(() => mediated([field], []), /scopes/);
  assert.throws(() => mediated([field, field], ["orders"]), /fields/);
  assert.throws(() => mediated([{ ...field, name: " scope " }], ["orders"]), /fields/);
});
