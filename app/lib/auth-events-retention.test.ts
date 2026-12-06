import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTH_EVENTS_RETENTION_DAYS,
  authEventsCutoff,
} from "./auth-events-retention";

describe("auth_events retention", () => {
  test("keeps a year, counted back from the moment of the run", () => {
    expect(AUTH_EVENTS_RETENTION_DAYS).toBe(365);
    expect(authEventsCutoff(new Date("2026-12-06T12:00:00.000Z"))).toBe(
      "2025-12-06T12:00:00.000Z",
    );
  });

  test("the cron that releases unpaid bookings also purges, every run", () => {
    const route = readFileSync(
      join(import.meta.dir, "../api/cron/expire-bookings/route.ts"),
      "utf8",
    );
    expect(route).toContain("purgeOldAuthEvents()");
  });

  test("the Privacy Policy states the same twelve months, in both languages", () => {
    const dir = join(
      import.meta.dir,
      "../(site)/[locale]/(page)/(legal)/privacy",
    );
    expect(readFileSync(join(dir, "content-es.tsx"), "utf8")).toMatch(
      /registros de seguridad[^]*?12\s+meses/,
    );
    expect(readFileSync(join(dir, "content-en.tsx"), "utf8")).toMatch(
      /security logs[^]*?12\s+months/,
    );
  });
});
