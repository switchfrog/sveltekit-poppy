import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, copyFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "sveltekit-poppy-"));
try {
  const tarball = execFileSync(
    "npm",
    ["pack", "--silent", "--ignore-scripts", "--pack-destination", cwd],
    { encoding: "utf8" },
  ).trim();
  cpSync("fixture/kit3", cwd, { recursive: true });
  copyFileSync("fixture/src/app.html", join(cwd, "src/app.html"));
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "./" + tarball], {
    cwd,
    stdio: "inherit",
  });
  execFileSync(
    "node_modules/.bin/tsc",
    ["--strict", "--noEmit", "--module", "preserve", "--target", "es2022", "src/hooks.server.ts"],
    { cwd, stdio: "inherit" },
  );
  execFileSync("node_modules/.bin/vite", ["build"], { cwd, stdio: "inherit" });
  execFileSync(process.execPath, ["check.ts"], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: "example.com" },
  });
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
