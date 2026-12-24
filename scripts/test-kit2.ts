import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const kit2Deps = [
  "@sveltejs/kit@2.70.4",
  "@sveltejs/adapter-node@5.5.8",
  "@sveltejs/vite-plugin-svelte@7.4.0",
  "svelte@5.63.0",
  "vite@8.4.5",
  "typescript@6.0.3",
  "@types/node@26.6.12",
];

const cwd = mkdtempSync(join(tmpdir(), "sveltekit-poppy-"));
try {
  const tarball = execFileSync(
    "npm",
    ["pack", "--silent", "--ignore-scripts", "--pack-destination", cwd],
    { encoding: "utf8" },
  ).trim();
  cpSync("fixture/kit2", cwd, { recursive: true });
  copyFileSync("fixture/src/app.html", join(cwd, "src/app.html"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  const core = process.argv[2];
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "./" + tarball,
      ...(core ? [resolve(core)] : []),
      ...kit2Deps,
    ],
    { cwd, stdio: "inherit" },
  );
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
