import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as schema from "../src/schema/index.js";

// The SQL migrations are the source of truth. This test fails when the Drizzle
// definitions drift from what the migrations actually create.

const tables = Object.values(schema as Record<string, unknown>).filter((value): value is PgTable =>
  is(value, PgTable),
);

let admin: pg.Pool;

beforeAll(() => {
  admin = new pg.Pool({ connectionString: inject("adminUrl"), max: 1 });
});

afterAll(async () => {
  await admin?.end();
});

describe("Drizzle schema matches the migrations", () => {
  it("covers at least the core tables", () => {
    expect(tables.length).toBeGreaterThanOrEqual(34);
  });

  for (const table of tables) {
    const config = getTableConfig(table);

    it(`${config.name}: same columns, nullability and types`, async () => {
      const { rows } = await admin.query<{
        column_name: string;
        is_nullable: "YES" | "NO";
        udt_name: string;
      }>(
        `select column_name, is_nullable, udt_name
           from information_schema.columns
          where table_schema = 'public' and table_name = $1
          order by column_name`,
        [config.name],
      );
      expect(rows.length, `table ${config.name} exists`).toBeGreaterThan(0);

      const actual = Object.fromEntries(
        rows.map((r) => [r.column_name, { notNull: r.is_nullable === "NO", type: r.udt_name }]),
      );
      const expected = Object.fromEntries(
        config.columns.map((c) => [
          c.name,
          { notNull: c.notNull, type: normalizeType(c.getSQLType()) },
        ]),
      );
      expect(actual).toEqual(expected);
    });
  }
});

/** Maps Drizzle SQL types to Postgres `udt_name`s. */
function normalizeType(sqlType: string): string {
  const base = sqlType.replace(/\(.*\)/, "").trim();
  const map: Record<string, string> = {
    uuid: "uuid",
    text: "text",
    "timestamp with time zone": "timestamptz",
    integer: "int4",
    smallint: "int2",
    bigint: "int8",
    numeric: "numeric",
    jsonb: "jsonb",
    inet: "inet",
    boolean: "bool",
    "text[]": "_text",
    "boolean[]": "_bool",
  };
  return map[base] ?? base;
}
