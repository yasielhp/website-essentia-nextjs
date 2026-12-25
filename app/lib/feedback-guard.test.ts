import { describe, expect, it } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

/**
 * Every toast of the dashboard goes through `lib/feedback`, which gives it its
 * cue and silences the click that led to it. Only that file and the toast host
 * may import `sonner`.
 */

const APP = join(import.meta.dir, "..");
const ALLOWED = [
  "lib/feedback.ts",
  "components/dashboard/dashboard-toaster.tsx",
];

describe("sonner", () => {
  it("is imported nowhere but the feedback module and the toast host", async () => {
    const offenders: string[] = [];
    for await (const file of new Glob("**/*.{ts,tsx}").scan({ cwd: APP })) {
      if (/\.test\.tsx?$/.test(file) || ALLOWED.includes(file)) continue;
      const source = await Bun.file(join(APP, file)).text();
      if (/(from\s+|import\(\s*)["']sonner["']/.test(source))
        offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
