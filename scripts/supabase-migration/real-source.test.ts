import { describe, expect, test } from "bun:test";
import { realSourceSql } from "./real-source";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("real-source: the stand-in's SQL for the real users", () => {
  test("carries the schema and one row per user, ids and addresses only, quotes doubled", () => {
    const sql = realSourceSql({
      rows: [
        {
          u: {
            id: A,
            email: "a@example.test",
            password: "$2b$10$secret",
            email_confirmed_at: "2026-01-01",
          },
        },
        { u: { id: B, email: "o'neil@example.test", is_anonymous: false } },
      ],
    });
    expect(sql).toContain("CREATE ROLE project_admin");
    expect(sql).toContain("CREATE TABLE auth.users");
    expect(sql).toContain(`'${A}'`);
    expect(sql).toContain("'o''neil@example.test'");
    // no hash reaches the stand-in
    expect(sql).not.toContain("$2b$10$secret");
    expect(sql.match(/INSERT INTO auth\.users/g)).toHaveLength(1);
  });

  test("refuses a file with no users instead of writing an empty insert", () => {
    expect(() => realSourceSql({ rows: [] })).toThrow(/not usable/);
    expect(() => realSourceSql(null)).toThrow(/not usable/);
  });
});

describe("real-source: default ACLs go after the load", () => {
  test("the schema part has none, the after-load part has all seven", async () => {
    const { afterLoadSql } = await import("./real-source");
    const sql = realSourceSql({
      rows: [{ u: { id: A, email: "a@example.test" } }],
    });
    expect(sql).not.toContain("ALTER DEFAULT PRIVILEGES");
    expect(afterLoadSql().match(/ALTER DEFAULT PRIVILEGES/g)).toHaveLength(7);
  });
});
