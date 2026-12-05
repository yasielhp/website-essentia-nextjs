/**
 * export-storage.ts: downloads the files of Insforge's Storage, READ ONLY, for
 * import-storage.ts. Run it yourself in a terminal (it talks to Insforge through
 * the Insforge CLI, which must be logged in to the project; nothing here goes
 * through a chat), from the repository root:
 *
 *   bun scripts/supabase-migration/export-storage.ts --out-dir /absolute/path/outside/the/repo
 *   bun scripts/supabase-migration/export-storage.ts --out-dir ... --dry-run
 *       (prints what it would do; writes nothing and makes no call to Insforge)
 *
 * WHAT IT WRITES (mode 600 / 700, inside --out-dir only):
 *   buckets.json   {rows: [{name, public}]}              (input of import-storage.ts --buckets)
 *   objects.json   {rows: [{bucket, key, size, mime_type}]}   (--manifest)
 *   storage/<bucket>/<key>   every file, at the path import-storage.ts expects (--dir is <out-dir>/storage)
 *
 * WHAT IT DOES: two read-only SELECTs through `db query` (storage.buckets and
 * storage.objects), then `storage download` for each row, checking the size of
 * what arrived against the manifest. WHAT IT NEVER DOES: write to Insforge, write
 * inside the repository, overwrite an existing file or folder of the three above,
 * follow a key out of its folder (`..`, an absolute key), or print a key (it
 * prints counts per bucket; a failure names the bucket and the row's position).
 * Anything that goes wrong removes what this run created. The consents bucket
 * holds signed consent signatures (personal data): delete the folder after the
 * cutover.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

export interface ObjectRow {
  bucket: string;
  key: string;
  size: number | null;
  mime_type: string | null;
}
export interface BucketRow {
  name: string;
  public: boolean;
}

/** The CLI may print notices around its JSON: take the JSON part. */
export function extractJson(text: string): unknown {
  const whole = text.trim();
  try {
    return JSON.parse(whole);
  } catch {
    // fall through to the slice below
  }
  const start = whole.search(/[[{]/);
  const end = Math.max(whole.lastIndexOf("}"), whole.lastIndexOf("]"));
  if (start < 0 || end <= start) throw new Error("no JSON in the CLI's answer");
  return JSON.parse(whole.slice(start, end + 1));
}

/** The CLI's `{rows: [...]}` or a plain array. */
export function rowsOf(value: unknown): Record<string, unknown>[] {
  const list = Array.isArray(value)
    ? value
    : value &&
        typeof value === "object" &&
        Array.isArray((value as { rows?: unknown }).rows)
      ? (value as { rows: unknown[] }).rows
      : null;
  if (!list)
    throw new Error("the answer is neither an array nor {rows: [...]}");
  return list.filter(
    (r): r is Record<string, unknown> => Boolean(r) && typeof r === "object",
  );
}

export function parseBuckets(rows: Record<string, unknown>[]): {
  buckets: BucketRow[];
  problems: string[];
} {
  const problems: string[] = [];
  const buckets: BucketRow[] = [];
  rows.forEach((r, i) => {
    if (
      typeof r.name !== "string" ||
      !r.name ||
      typeof r.public !== "boolean"
    ) {
      problems.push(`bucket row ${i}: needs a text name and a boolean public`);
      return;
    }
    buckets.push({ name: r.name, public: r.public });
  });
  return { buckets, problems };
}

export function parseObjects(rows: Record<string, unknown>[]): {
  objects: ObjectRow[];
  problems: string[];
} {
  const problems: string[] = [];
  const objects: ObjectRow[] = [];
  rows.forEach((r, i) => {
    if (
      typeof r.bucket !== "string" ||
      !r.bucket ||
      typeof r.key !== "string" ||
      !r.key
    ) {
      problems.push(`object row ${i}: needs a text bucket and key`);
      return;
    }
    const size =
      r.size === null || r.size === undefined ? null : Number(r.size);
    if (size !== null && (!Number.isFinite(size) || size < 0)) {
      problems.push(
        `object row ${i} (bucket ${r.bucket}): size is not a number`,
      );
      return;
    }
    objects.push({
      bucket: r.bucket,
      key: r.key,
      size,
      mime_type: typeof r.mime_type === "string" ? r.mime_type : null,
    });
  });
  return { objects, problems };
}

/**
 * Where a file goes inside `root`, or null when the bucket or the key could step
 * out of it (an empty or absolute name, a `.` or `..` segment, a NUL or a
 * backslash): such a row is a problem of the run, never a path.
 */
export function targetPath(
  root: string,
  bucket: string,
  key: string,
): string | null {
  const bad = (s: string) =>
    !s ||
    s.startsWith("/") ||
    s.includes("\0") ||
    s.includes("\\") ||
    s.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
  if (bad(bucket) || bucket.includes("/") || bad(key)) return null;
  const full = join(root, bucket, key);
  return full.startsWith(root + sep) ? full : null;
}

function args() {
  const a = { outDir: "", dry: false };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (v[i] === "--out-dir") a.outDir = v[++i] ?? "";
    else if (v[i] === "--dry-run") a.dry = true;
    else {
      console.error(`unknown argument ${v[i]}`);
      process.exit(2);
    }
  }
  if (!a.outDir || !isAbsolute(a.outDir)) {
    console.error(
      "usage: export-storage.ts --out-dir /absolute/path/outside/the/repo [--dry-run]",
    );
    process.exit(2);
  }
  return a;
}

async function cli(cliArgs: string[]) {
  const p = Bun.spawn(["npx", "-y", "@insforge/cli@latest", ...cliArgs], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  return { out, err, code };
}

async function query(sql: string) {
  const r = await cli(["db", "query", sql, "--json"]);
  if (r.code !== 0) {
    throw new Error(
      `the Insforge CLI failed (exit ${r.code}): ${(r.err || r.out).trim().slice(0, 400)}`,
    );
  }
  return rowsOf(extractJson(r.out));
}

async function main() {
  const a = args();
  const repoRoot = realpathSync(resolve(dirname(import.meta.path), "..", ".."));
  const out = existsSync(a.outDir) ? realpathSync(a.outDir) : resolve(a.outDir);
  if (`${out}${sep}`.startsWith(`${repoRoot}${sep}`)) {
    console.error(
      `refusing: --out-dir is inside the repository (${repoRoot}). Use a folder outside it.`,
    );
    process.exit(2);
  }
  const bucketsFile = join(out, "buckets.json");
  const objectsFile = join(out, "objects.json");
  const filesDir = join(out, "storage");
  for (const f of [bucketsFile, objectsFile, filesDir]) {
    if (existsSync(f)) {
      console.error(`refusing to overwrite ${f}: move or delete it first`);
      process.exit(2);
    }
  }
  if (a.dry) {
    console.log("dry run, nothing written and no call to Insforge. It would:");
    console.log(
      "  db query: SELECT name, public FROM storage.buckets ORDER BY name",
    );
    console.log(
      "  db query: SELECT bucket, key, size, mime_type FROM storage.objects ORDER BY bucket, key",
    );
    console.log(
      `  storage download of every row into ${filesDir}/<bucket>/<key>, then write ${bucketsFile} and ${objectsFile}`,
    );
    return;
  }

  const created: string[] = [];
  try {
    const { buckets, problems: bp } = parseBuckets(
      await query("SELECT name, public FROM storage.buckets ORDER BY name"),
    );
    const { objects, problems: op } = parseObjects(
      await query(
        "SELECT bucket, key, size, mime_type FROM storage.objects ORDER BY bucket, key",
      ),
    );
    const problems = [...bp, ...op];
    const known = new Set(buckets.map((b) => b.name));
    for (const o of objects) {
      if (!known.has(o.bucket))
        problems.push(
          `an object names bucket ${o.bucket}, which is not in storage.buckets`,
        );
      if (targetPath(filesDir, o.bucket, o.key) === null) {
        problems.push(
          `an object of bucket ${o.bucket} has a key that cannot be a path inside the folder`,
        );
      }
    }
    if (problems.length > 0) {
      console.error(
        `PROBLEMS (nothing downloaded):\n  ${problems.join("\n  ")}`,
      );
      process.exit(1);
    }
    for (const b of buckets) {
      const mine = objects.filter((o) => o.bucket === b.name);
      console.log(
        `bucket ${b.name} (${b.public ? "public" : "PRIVATE"}): ${mine.length} files, ${mine.reduce((n, o) => n + (o.size ?? 0), 0)} bytes`,
      );
    }

    mkdirSync(out, { recursive: true, mode: 0o700 });
    mkdirSync(filesDir, { mode: 0o700 });
    created.push(filesDir);
    const done = new Map<string, number>();
    for (const o of objects) {
      const dest = targetPath(filesDir, o.bucket, o.key)!;
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      const position = (done.get(o.bucket) ?? 0) + 1;
      const r = await cli([
        "storage",
        "download",
        o.key,
        "--bucket",
        o.bucket,
        "--output",
        dest,
      ]);
      if (r.code !== 0 || !existsSync(dest)) {
        throw new Error(
          `download failed for file ${position} of bucket ${o.bucket} (exit ${r.code}): ${(r.err || r.out).trim().slice(0, 300).split(o.key).join("<key>")}`,
        );
      }
      chmodSync(dest, 0o600);
      const got = statSync(dest).size;
      if (o.size !== null && got !== o.size) {
        throw new Error(
          `file ${position} of bucket ${o.bucket}: ${got} bytes arrived, the manifest says ${o.size}`,
        );
      }
      done.set(o.bucket, position);
    }
    writeFileSync(bucketsFile, JSON.stringify({ rows: buckets }, null, 2), {
      mode: 0o600,
    });
    created.push(bucketsFile);
    writeFileSync(objectsFile, JSON.stringify({ rows: objects }, null, 2), {
      mode: 0o600,
    });
    created.push(objectsFile);
    console.log(
      `\ndone: ${objects.length} files. Mode 600, personal data (the consents bucket): keep them out of the repo and delete after the cutover.`,
    );
    console.log(`  --dir      ${filesDir}`);
    console.log(`  --manifest ${objectsFile}`);
    console.log(`  --buckets  ${bucketsFile}`);
    console.log("Tell Claude only these paths.");
  } catch (e) {
    for (const p of created.reverse())
      rmSync(p, { recursive: true, force: true });
    console.error(String((e as Error).message ?? e));
    process.exit(1);
  }
}

if (import.meta.main) await main();
