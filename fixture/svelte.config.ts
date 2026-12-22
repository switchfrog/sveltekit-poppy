import adapter from "@sveltejs/adapter-node";
import type { Config } from "@sveltejs/kit";

export default {
  kit: {
    adapter: adapter(),
    paths: { base: process.env.TEST_BASE === "/shop" ? "/shop" : "" },
  },
} satisfies Config;
