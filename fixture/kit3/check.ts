import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "vite";

const metadata = "/.well-known/oauth-protected-resource";
const prerendered = JSON.parse(
  readFileSync(".svelte-kit/output/prerendered/pages" + metadata, "utf8"),
);
assert.deepEqual(prerendered.authorization_servers, ["https://auth.example.test"]);

const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
try {
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address === "object");
  for (const path of ["/.well-known/poppy.json", metadata]) {
    const req = request({
      hostname: "127.0.0.1",
      port: address.port,
      path,
      headers: { Host: "example.com" },
    });
    req.end();
    const [res] = await once(req, "response");
    let body = "";
    for await (const chunk of res) body += chunk;
    assert.equal(res.statusCode, 200, body);
    if (path === metadata) assert.deepEqual(JSON.parse(body), prerendered);
    else assert.equal(JSON.parse(body).organization.domain, "example.com");
  }
} finally {
  await server.close();
}
