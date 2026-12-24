import { sequence } from "@sveltejs/kit/hooks";
import { poppy } from "sveltekit-poppy";

export const handle = sequence(poppy({ organization: { name: "Example", domain: "example.com" } }));
