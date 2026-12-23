import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Production is installed by npm from `package-lock.json`, not by bun: Vercel
 * picks that lockfile before `bun.lockb` (the build log says «npm install»),
 * and it is also the only lockfile Dependabot reads. Between May and December
 * 2026 it was never regenerated: it said `next` 16.2.6 while `package.json`
 * asked for 16.4.6, every build quietly resolved the difference on its own,
 * and Dependabot reported holes that production did not have.
 *
 * So the lockfile must say what `package.json` says. After changing a
 * dependency, run `npm install --package-lock-only` (and `bun install` for the
 * local `bun.lockb`).
 */

const root = join(import.meta.dir, "../..");
const read = (name: string) =>
  JSON.parse(readFileSync(join(root, name), "utf8")) as Record<string, unknown>;

describe("the npm lockfile production installs from", () => {
  const manifest = read("package.json");
  const lock = read("package-lock.json") as {
    lockfileVersion: number;
    packages: Record<string, Record<string, unknown>>;
  };
  const top = lock.packages[""];

  test("asks for exactly the dependencies package.json asks for", () => {
    expect(lock.lockfileVersion).toBe(3);
    expect(top.dependencies ?? {}).toEqual(manifest.dependencies ?? {});
    expect(top.devDependencies ?? {}).toEqual(manifest.devDependencies ?? {});
  });

  test("has every direct dependency locked at a version", () => {
    const direct = Object.keys({
      ...(manifest.dependencies as object),
      ...(manifest.devDependencies as object),
    });
    for (const name of direct) {
      expect(lock.packages[`node_modules/${name}`]?.version).toBeString();
    }
  });
});
