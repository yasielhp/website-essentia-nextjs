import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * The two crons that send to clients and had no test of their refusal: without
 * the secret they read nothing, write nothing and send nothing.
 */

let h: Harness;
let queries = 0;
const before = process.env.CRON_SECRET;

type Handler = (request: NextRequest) => Promise<Response>;
const routes: Record<string, { GET: Handler; POST: Handler }> = {};

beforeAll(async () => {
  h = await installHarness("cron-doors");
  routes.campaigns = await import("./campaigns/route");
  routes["booking-reminders"] = await import("./booking-reminders/route");
});

afterAll(() => {
  h.restore();
  if (before === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = before;
});

beforeEach(() => {
  h.reset();
  queries = 0;
  h.state.fail = () => (queries++, false);
});

const request = (authorization?: string) =>
  new NextRequest("https://shop.example.test/api/cron/x", {
    headers: authorization ? { authorization } : {},
  });

describe.each(["campaigns", "booking-reminders"])("/api/cron/%s", (name) => {
  test("without CRON_SECRET configured, or without the right one, does nothing", async () => {
    for (const method of ["GET", "POST"] as const) {
      delete process.env.CRON_SECRET;
      const off = await routes[name]![method](request("Bearer cron-secret"));
      expect(off.status).toBeGreaterThanOrEqual(500);

      process.env.CRON_SECRET = "cron-secret";
      for (const header of [undefined, "Bearer wrong", "Bearer "]) {
        const res = await routes[name]![method](request(header));
        expect(res.status).toBe(403);
      }
    }
    expect(queries).toBe(0);
    expect(h.state.writes).toEqual([]);
    expect(h.sent).toEqual([]);
  });
});
