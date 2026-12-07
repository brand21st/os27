#!/usr/bin/env node
// Stages a self-contained upload for one deploy target:
//   node scripts/deploy/prepare.mjs api|worker|web|web-hosting   (output: deploy/.out/<target>)
//
// api, worker, web: `turbo prune --docker` (only the packages the service needs, plus a pruned
//   lockfile), then the service's Dockerfile and a .dockerignore. Built remotely on Fly for
//   InsForge Compute. For web, the NEXT_PUBLIC_* keys from apps/web/.env.production are written
//   to public.env, because Next compiles them into the browser bundle at build time.
// web-hosting: a copy of apps/web with workspace packages vendored under vendor/ as `file:`
//   dependencies, for InsForge (Vercel) hosting, whose build only sees this one folder.
//
// No env files are ever copied. Only public NEXT_PUBLIC_* values reach a build; everything else
// is set on the running service.

import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TARGETS = {
  api: { pkg: "@engage/api", dir: "apps/api" },
  worker: { pkg: "@engage/worker", dir: "apps/worker" },
  web: { pkg: "@engage/web", dir: "apps/web" },
  "web-hosting": { pkg: "@engage/web", dir: "apps/web" },
};

const PUBLIC_REQUIRED = [
  "NEXT_PUBLIC_API_URL",
  "NEXT_PUBLIC_INSFORGE_URL",
  "NEXT_PUBLIC_INSFORGE_ANON_KEY",
];

const name = process.argv[2];
const target = TARGETS[name];
if (!target) {
  console.error(`Usage: node scripts/deploy/prepare.mjs <${Object.keys(TARGETS).join("|")}>`);
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(root, "deploy", ".out", name);
rmSync(out, { recursive: true, force: true });

/** Never upload secrets, build output or installed modules. */
const SKIP = new Set(["node_modules", ".next", ".turbo", "dist", "tsconfig.tsbuildinfo"]);
const keep = (src) => {
  const file = basename(src);
  if (SKIP.has(file)) return false;
  if (file.startsWith(".env") && file !== ".env.example") return false;
  return !file.endsWith(".log");
};

if (name === "web-hosting") {
  cpSync(join(root, target.dir), out, { recursive: true, filter: keep });
  const pkgPath = join(out, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  for (const field of ["dependencies", "devDependencies"]) {
    for (const [dep, version] of Object.entries(pkg[field] ?? {})) {
      if (!String(version).startsWith("workspace:")) continue;
      const short = dep.split("/").pop();
      const src = join(root, "packages", short);
      if (!existsSync(src))
        throw new Error(`Can't vendor ${dep}: ${relative(root, src)} not found`);
      const dest = join(out, "vendor", short);
      cpSync(src, dest, { recursive: true, filter: keep });
      // The vendored copy is only consumed as source; its own workspace devDependencies
      // (tsconfig presets, typescript) aren't needed and wouldn't resolve outside the repo.
      const vendored = JSON.parse(readFileSync(join(dest, "package.json"), "utf8"));
      delete vendored.devDependencies;
      delete vendored.scripts;
      rmSync(join(dest, "tsconfig.json"), { force: true });
      writeFileSync(join(dest, "package.json"), `${JSON.stringify(vendored, null, 2)}\n`);
      pkg[field][dep] = `file:./vendor/${short}`;
    }
  }
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`\nWeb upload ready: ${out}`);
  process.exit(0);
}

// Relative out-dir: on Windows the command runs through a shell, which splits paths with spaces.
execFileSync(
  "pnpm",
  ["exec", "turbo", "prune", target.pkg, "--docker", "--out-dir", `deploy/.out/${name}`],
  { cwd: root, stdio: "inherit", shell: process.platform === "win32" },
);

copyFileSync(join(root, target.dir, "Dockerfile"), join(out, "Dockerfile"));
writeFileSync(
  join(out, ".dockerignore"),
  ["**/node_modules", "**/dist", "**/.turbo", "**/.env", "**/.env.*", "**/*.log", ""].join("\n"),
);

if (name === "web") {
  const envFile = join(root, target.dir, ".env.production");
  if (!existsSync(envFile)) {
    console.error(`Missing ${relative(root, envFile)} with the NEXT_PUBLIC_* build settings.`);
    process.exit(1);
  }
  const lines = readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => /^NEXT_PUBLIC_[A-Z0-9_]+=./.test(line));
  for (const key of PUBLIC_REQUIRED) {
    if (!lines.some((line) => line.startsWith(`${key}=`))) {
      console.error(`${relative(root, envFile)} is missing ${key}`);
      process.exit(1);
    }
  }
  writeFileSync(join(out, "public.env"), `${lines.join("\n")}\n`);
}

for (const f of ["json", "full", "pnpm-lock.yaml", "Dockerfile"]) {
  if (!existsSync(join(out, f))) {
    console.error(`Prune output is missing ${f}`);
    process.exit(1);
  }
}
console.log(`\nBuild context ready: ${out}`);
