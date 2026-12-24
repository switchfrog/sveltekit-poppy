import { fork } from "node:child_process";
import assert from "node:assert/strict";
import { createServer, request, type RequestListener } from "node:http";
import { once } from "node:events";
import { test } from "node:test";

test("adapter-node serves discovery before Paraglide and the catch-all", async (t) => {
  const entry = new URL("../fixture/build/handler.js", import.meta.url);
  const { handler }: { handler: RequestListener } = await import(entry.href);
  const server = createServer(handler);
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = process.env.TEST_BASE ?? "";
  const url = "http://127.0.0.1:" + address.port + base;
  const discovery = "/.well-known/poppy.json";
  async function probe(
    path: string,
    method = "GET",
    host = "example.test",
    headers: Record<string, string> = {},
  ) {
    const req = request(url + path, {
      method,
      headers: {
        host,
        "accept-language": "de",
        "x-forwarded-host": "example.test",
        ...headers,
      },
    });
    req.end();
    const [res] = await once(req, "response");
    let body = "";
    for await (const chunk of res) body += chunk;
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    return { status: res.statusCode, headers: res.headers, body };
  }

  for (const path of [discovery, discovery + "/", discovery + "?v=1"]) {
    const res = await probe(path, "GET", "EXAMPLE.TEST:443");
    assert.equal(res.status, 200);
    assert.equal(res.headers.vary, "Host");
    assert.match(res.headers["cache-control"], /public/);
    assert.equal(res.headers["content-language"], undefined);
    assert.equal(JSON.parse(res.body).organization.domain, "example.test");
  }
  const head = await probe(discovery, "HEAD", "shop.example.test:8443");
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
  const post = await probe(discovery, "POST", "example.test", {
    "content-type": "application/json",
  });
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, "GET, HEAD");
  const cached = await probe(discovery, "GET", "example.test", { "if-none-match": "*" });
  assert.equal(cached.status, 304);
  assert.equal(cached.body, "");
  assert.equal(cached.headers.vary, "Host");
  const precondition = await probe(discovery, "HEAD", "example.test", { "if-match": '"unknown"' });
  assert.equal(precondition.status, 412);
  assert.equal(precondition.body, "");
  for (const res of [
    await probe(discovery, "GET", "preview.example.test"),
    await probe("/.well-known/oauth-protected-resource"),
  ]) {
    assert.equal(res.status, 404);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.deepEqual(JSON.parse(res.body), { error: "not_found" });
  }
  const page = await probe("/orders/123");
  assert.equal(page.headers["content-language"], "de");
  assert.equal(page.body, "App: orders/123");
  const remote = await probe("/_app/remote/example", "GET", "example.test", {
    "x-sveltekit-pathname": base + discovery,
  });
  assert.equal(remote.status, 404);
  assert.equal(remote.headers["content-language"], "de");
});

for (const proxy of [{ ORIGIN: "https://example.test" }, { HOST_HEADER: "x-public-host" }]) {
  test("adapter-node uses " + Object.keys(proxy)[0] + " for public discovery", async (t) => {
    const server = fork(new URL("../fixture/build/index.js", import.meta.url), {
      env: { ...process.env, ...proxy, HOST: "127.0.0.1", PORT: "0" },
      silent: true,
    });
    t.after(() => {
      server.kill();
    });
    const [output] = await once(server.stdout!, "data", { signal: AbortSignal.timeout(10000) });
    const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(String(output))?.[0];
    assert.ok(origin, String(output));
    const response = await fetch(
      origin + (process.env.TEST_BASE ?? "") + "/.well-known/poppy.json",
      {
        headers: { "x-public-host": "example.test" },
      },
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).organization.domain, "example.test");
  });
}
