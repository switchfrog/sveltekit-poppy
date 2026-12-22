import { sequence } from "@sveltejs/kit/hooks";
import { resolve } from "$app/paths";
import { poppy } from "../../dist/index.mjs";
import { paraglideMiddleware } from "./paraglide/server.js";

type Handle = ReturnType<typeof sequence>;

const headers: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
};

const i18n: Handle = ({ event, resolve }) =>
  paraglideMiddleware(event.request, async ({ request, locale }) => {
    event.request = request;
    const response = await resolve(event);
    response.headers.set("Content-Language", locale);
    return response;
  });

export const handle = sequence(
  headers,
  poppy({
    base: resolve("/"),
    organization: { name: "Example", domain: "example.test" },
    hosts: ["example.test", "shop.example.test:8443"],
  }),
  i18n,
);
