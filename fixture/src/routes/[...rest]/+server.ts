import type { RequestHandler } from "@sveltejs/kit";

export const trailingSlash = "ignore";
export const GET: RequestHandler = ({ params }) => new Response("App: " + params.rest);
