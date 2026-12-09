import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SAMPLE_FESTIVAL } from "@engage/fixtures";

/*
 * Spec: "Do not hardcode Bathery Festival." The product works for any organisation, so its code
 * never names a specific event. The Bathery Fest sample lives in @engage/fixtures, and the
 * dashboard reads its name from SAMPLE_FESTIVAL. Demo data files (demo-*.ts) and the marketing
 * site (components/site) are allowed to tell stories; product code is not.
 */
const WEB = fileURLToPath(new URL("../..", import.meta.url));
const PRODUCT_DIRS = ["app", "components", "lib"];
const ALLOWED = [/[\\/]components[\\/]site[\\/]/, /[\\/]demo-[^\\/]+\.ts$/, /\.test\.ts$/];

// The fixture's function name is an import, not product copy.
const EVENT_NAME = /bathery(?!Fest\()|sulthan/i;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("no hardcoded event", () => {
  it("product code never names the sample festival", () => {
    const hits: string[] = [];
    for (const file of PRODUCT_DIRS.flatMap((d) => sources(join(WEB, d)))) {
      if (ALLOWED.some((re) => re.test(file))) continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (EVENT_NAME.test(line.replace(/seedBatheryFest/g, "")))
            hits.push(`${relative(WEB, file)}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("the sample's name comes from the fixtures package", () => {
    expect(SAMPLE_FESTIVAL.name).toMatch(/\S/);
    expect(SAMPLE_FESTIVAL.slug).toMatch(/^[a-z0-9-]+$/);
  });
});
