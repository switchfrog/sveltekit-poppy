export const prerender = true;
export const GET = () =>
  Response.json({
    resource: "https://example.test",
    authorization_servers: ["https://auth.example.test"],
  });
