import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Only `app/lib/whatsapp/agent/model.ts` may import the Anthropic SDK. The loop,
 * the tools, the screens and every test speak the neutral vocabulary of
 * `types.ts`, so the provider can change by rewriting one file, and nothing
 * that runs in the browser can pull the SDK (and, with it, a key) into a page.
 *
 * It is text read from the source: a reminder, not a barrier (the barrier is
 * that the key is only ever read on the server, from the environment).
 */
const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const NEEDLE = ["@anthropic-ai", "sdk"].join("/");
const ALLOWED = ["app/lib/whatsapp/agent/model.ts"];

const sources = [
  ...new Bun.Glob("{app,i18n,scripts}/**/*.{ts,tsx,mts,js,jsx,mjs}").scanSync({
    cwd: ROOT,
  }),
  ...new Bun.Glob("*.{ts,tsx,mts,js,mjs}").scanSync({ cwd: ROOT }),
].filter((file) => !file.includes("node_modules"));

describe("who imports the Anthropic SDK", () => {
  test("the scan sees the source tree", () => {
    expect(sources.length).toBeGreaterThan(200);
    expect(sources).toContain("app/lib/whatsapp/agent/model.ts");
  });

  test("only model.ts does", () => {
    const importers = sources
      .filter((file) => readFileSync(join(ROOT, file), "utf8").includes(NEEDLE))
      .sort();
    expect(importers).toEqual(ALLOWED);
  });

  test("and model.ts is the only module of the agent that names `new Anthropic`", () => {
    const named = sources.filter(
      (file) =>
        file.startsWith("app/lib/whatsapp/agent/") &&
        !file.endsWith(".test.ts") &&
        /new Anthropic\b/.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(named.map((file) => relative(".", file))).toEqual(ALLOWED);
  });
});
