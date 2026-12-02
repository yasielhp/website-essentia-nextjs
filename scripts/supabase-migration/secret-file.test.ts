import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSecretFile } from "./secret-file";

const dir = mkdtempSync(join(tmpdir(), "secret-file-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const mode = (p: string) => statSync(p).mode & 0o777;

describe("writeSecretFile", () => {
  test("creates the file with mode 0600 whatever the umask, and leaves no temporary file", () => {
    const p = join(dir, "new.sql");
    writeSecretFile(p, "hashes");
    expect(readFileSync(p, "utf8")).toBe("hashes");
    expect(mode(p)).toBe(0o600);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("refuses to overwrite an existing file, leaves it untouched, and says how to overwrite", () => {
    const p = join(dir, "existing.sql");
    writeFileSync(p, "old", { mode: 0o644 });
    chmodSync(p, 0o644);
    expect(() => writeSecretFile(p, "new hashes")).toThrow(
      /already exists.*--overwrite/,
    );
    expect(readFileSync(p, "utf8")).toBe("old");
    expect(mode(p)).toBe(0o644);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("with the flag it replaces a world-readable file and the result is 0600", () => {
    const p = join(dir, "readable.sql");
    writeFileSync(p, "old", { mode: 0o644 });
    chmodSync(p, 0o644);
    expect(mode(p)).toBe(0o644);
    writeSecretFile(p, "new hashes", true);
    expect(readFileSync(p, "utf8")).toBe("new hashes");
    expect(mode(p)).toBe(0o600);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("a missing directory is an error, not a silent skip", () => {
    expect(() => writeSecretFile(join(dir, "nope", "x.sql"), "a")).toThrow();
  });
});
