import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TeamRole } from "./contracts";
import { ALL_MODULES, NAV_GROUPS, findModuleByPath, visibleGroups } from "./modules";
import {
  BUSINESS_SCOPED,
  ROLE_EXPERIENCE,
  ROLE_HOME,
  ROLE_MODULES,
  ROLE_PAGES,
  roleAllows,
  rolesFor,
} from "./role-views";
import { ROLES } from "./team-roles";

const WEB = fileURLToPath(new URL("../..", import.meta.url));
const ROLES_LIST = Object.keys(ROLES) as TeamRole[];
const MODULE_IDS = new Set(ALL_MODULES.map((m) => m.id));
const PERMISSIONS = new Set(
  ALL_MODULES.flatMap((m) => [m.permission, ...(m.managePermission ? [m.managePermission] : [])]),
);

/** The app/ page file that serves a URL path, if any. */
const pageFor = (href: string) => join(WEB, "app", ...href.split("/").filter(Boolean), "page.tsx");

describe("module registry", () => {
  it("has unique ids and hrefs", () => {
    const ids = ALL_MODULES.map((m) => m.id);
    const hrefs = ALL_MODULES.map((m) => m.href);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("every module links to a page that exists", () => {
    const missing = ALL_MODULES.filter((m) => !existsSync(pageFor(m.href))).map((m) => m.href);
    expect(missing).toEqual([]);
  });

  it("every module names a permission and a description", () => {
    for (const m of ALL_MODULES) {
      expect(m.permission, m.id).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
      expect(m.description.length, m.id).toBeGreaterThan(0);
    }
  });

  it("no nav group is empty", () => {
    for (const g of NAV_GROUPS) expect(g.modules.length, g.id).toBeGreaterThan(0);
  });
});

describe("findModuleByPath", () => {
  it("matches the overview only on /dashboard itself", () => {
    expect(findModuleByPath("/dashboard")?.id).toBe("overview");
    expect(findModuleByPath("/dashboard/unknown-page")).toBeUndefined();
  });

  it("matches a module and its sub-pages", () => {
    expect(findModuleByPath("/dashboard/campaigns")?.id).toBe("campaigns");
    expect(findModuleByPath("/dashboard/campaigns/c1/edit")?.id).toBe("campaigns");
  });

  it("does not match a different page that only shares a prefix", () => {
    expect(findModuleByPath("/dashboard/campaignsx")?.id).not.toBe("campaigns");
  });

  it("resolves every module's own href to that module", () => {
    for (const m of ALL_MODULES) expect(findModuleByPath(m.href)?.id, m.href).toBe(m.id);
  });
});

describe("role views", () => {
  it("covers every role", () => {
    for (const r of ROLES_LIST) {
      expect(ROLE_MODULES[r], r).toBeDefined();
      expect(ROLE_HOME[r], r).toBeDefined();
      expect(ROLE_EXPERIENCE[r], r).toBeDefined();
    }
  });

  it("lists only modules that exist", () => {
    for (const [role, mods] of Object.entries(ROLE_MODULES)) {
      if (typeof mods === "string") continue;
      for (const id of mods) expect(MODULE_IDS.has(id), `${role}: ${id}`).toBe(true);
    }
    for (const id of ROLE_PAGES) expect(MODULE_IDS.has(id), id).toBe(true);
  });

  it("lands each role on a page it is allowed to open", () => {
    for (const r of ROLES_LIST) {
      const mod = findModuleByPath(ROLE_HOME[r]);
      expect(mod, `${r} home ${ROLE_HOME[r]}`).toBeDefined();
      expect(roleAllows(r, mod!.id), `${r} -> ${mod!.id}`).toBe(true);
    }
  });

  it("gives owners and admins everything except other roles' own pages", () => {
    for (const r of ["org_owner", "org_admin"] as const) {
      for (const m of ALL_MODULES)
        expect(roleAllows(r, m.id), `${r}: ${m.id}`).toBe(!ROLE_PAGES.includes(m.id));
    }
  });

  it("keeps staff, sponsors and judges to their one job", () => {
    const allowed = (r: TeamRole) =>
      ALL_MODULES.filter((m) => roleAllows(r, m.id)).map((m) => m.id);
    expect(allowed("business_staff")).toEqual(["counter"]);
    expect(allowed("sponsor")).toEqual(["sponsor-portal"]);
    expect(allowed("contest_judge")).toEqual(["judging"]);
  });

  it("business-scoped roles are business roles", () => {
    for (const r of BUSINESS_SCOPED) expect(r.startsWith("business_"), r).toBe(true);
  });

  it("offers the festival admin role only to festival organisations", () => {
    expect(rolesFor("festival")).toContain("festival_admin");
    expect(rolesFor("business")).not.toContain("festival_admin");
    expect(rolesFor("festival")).toHaveLength(ROLES_LIST.length);
  });
});

describe("visibleGroups", () => {
  const ids = (v: Parameters<typeof visibleGroups>[0]) =>
    visibleGroups(v).flatMap((g) => g.modules.map((m) => m.id));

  it("shows the festival workspace only to festival organisations", () => {
    expect(ids({ orgType: "festival", permissions: null })).toContain("festival");
    expect(ids({ orgType: "business", permissions: null })).not.toContain("festival");
  });

  it("hides modules whose permission is missing", () => {
    const shown = ids({ orgType: "business", permissions: ["dashboard.read", "campaigns.read"] });
    expect(shown).toContain("overview");
    expect(shown).toContain("campaigns");
    expect(shown).not.toContain("customers");
  });

  it("applies the role view on top", () => {
    const shown = ids({
      orgType: "festival",
      permissions: null,
      allow: (id) => roleAllows("business_staff", id),
    });
    expect(shown).toEqual(["counter"]);
  });

  it("drops groups left with no modules", () => {
    const groups = visibleGroups({ orgType: "business", permissions: ["dashboard.read"] });
    expect(groups.map((g) => g.modules.length)).toEqual([1]);
  });

  it("the demo viewer, granted every module permission, sees every module of its org type", () => {
    const demo = { orgType: "festival" as const, permissions: [...PERMISSIONS] };
    const expected = ALL_MODULES.filter((m) => !m.orgTypes || m.orgTypes.includes("festival"));
    expect(ids(demo)).toEqual(expected.map((m) => m.id));
  });
});

/*
 * Pages that check a permission by name must use one a module declares: the demo viewer is
 * granted exactly those, so any other name locks demo mode out. (The festival workspace once
 * checked "festival.read", which nothing grants.)
 */
describe("hardcoded permission checks", () => {
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(p);
      return /\.tsx?$/.test(e.name) && !e.name.endsWith(".test.ts") ? [p] : [];
    });
  }

  it("only use permissions a module declares", () => {
    const unknown: string[] = [];
    for (const file of [...sources(join(WEB, "components")), ...sources(join(WEB, "app"))]) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/permissions\??\.(?:includes|has)\(\s*"([^"]+)"\s*\)/g)) {
        // `demo || permissions.has("…")` lets demo mode through whatever the name is.
        const before = text.slice(Math.max(0, m.index - 120), m.index);
        if (/\bdemo \|\|[^;]*$/.test(before)) continue;
        if (!PERMISSIONS.has(m[1]!)) unknown.push(`${relative(WEB, file)}: ${m[1]}`);
      }
    }
    expect(unknown).toEqual([]);
  });
});
