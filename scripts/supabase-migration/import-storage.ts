/**
 * import-storage.ts: creates the buckets in the Supabase target with the same
 * public flag and uploads every file under the same path, with the service key,
 * through the Storage API; then downloads each one back and checks count, size
 * and content per bucket (and that the private bucket is NOT readable without a
 * key). DRY RUN BY DEFAULT: without --apply it only checks the local files
 * against the manifest and prints the plan.
 *
 * INPUTS
 *   --dir      a local directory holding the already downloaded files as
 *              <dir>/<bucket>/<key> (for example <dir>/blog/covers/1779...webp).
 *              Download them yourself from Insforge (read only); this script
 *              never talks to Insforge. The consents bucket holds signed
 *              consent signatures (personal data): keep the directory out of the
 *              repository and delete it after the check.
 *   --manifest objects.json   rows of {bucket, key, size, mime_type}
 *   --buckets  buckets.json   rows of {name, public}
 *   (both are the CLI's {rows: [...]} files, or plain arrays)
 *
 *   TARGET_SUPABASE_URL=https://supabase.essentiawellnessclub.online \
 *   SUPABASE_SERVICE_ROLE_KEY=... TARGET_SUPABASE_ANON_KEY=... \
 *     bun scripts/supabase-migration/import-storage.ts --dir /abs/dir --manifest objects.json --buckets buckets.json [--apply]
 *
 * WHAT IT WRITES (only with --apply): buckets (created, or their public flag
 * set), and one object per manifest line (upsert, Content-Type from the
 * manifest). It never deletes anything. WHAT IT NEVER DOES: print the key,
 * touch a URL containing "insforge", or upload a file whose size differs from
 * the manifest's.
 *
 * THE ANON KEY IS REQUIRED WITH --apply (TARGET_SUPABASE_ANON_KEY, the public
 * key of the target): after the upload the script proves, through the Storage API
 * with that key, that the private bucket (consents) cannot be read or listed and
 * that no bucket accepts an upload. That is the check that can fail; the
 * "private bucket is not on the public route" one cannot, whatever the policies
 * are. It uploads probes under __rls_probe__/ only to see them refused (an
 * accepted one is deleted again and reported). Run storage-policies.sql BEFORE
 * this script's verification is meaningful: without its policies the answers
 * are Storage's defaults.
 *
 * AFTER IT: rewrite-urls.sql (the two blog_posts columns that hold a file address).
 * BEFORE IT: storage-policies.sql (the four policies of bucket events: public read,
 * and writes for admin and staff accounts only; it needs public.get_user_role, so
 * it runs after restore.ts).
 *
 * A key the Storage API refuses (InvalidKey: an accented letter, an emoji, # % " <
 * > | [ ] { } ~ ^ ` or a backslash) is a PROBLEM of the dry run, not a failure half
 * way through the upload: the allowed set is ASCII letters, digits and
 * _ ! - . * ' ( ) space & $ @ = ; : + , ? (checked against a real Storage, 24 keys).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { scrubSecrets } from "./db";
import {
  ensureBuckets,
  parseManifest,
  planStorage,
  uploadAll,
  verifyAll,
  type FileReader,
  type StorageFetch,
  verifyPrivacy,
} from "./import-storage-lib";

function arg(name: string, required = true): string {
  const i = process.argv.indexOf(name);
  const v = i === -1 ? "" : (process.argv[i + 1] ?? "");
  if (!v && required) {
    console.error(`missing ${name} (see the header of this script)`);
    process.exit(2);
  }
  return v;
}

const files: FileReader = {
  size: (p) => (existsSync(p) ? statSync(p).size : null),
  read: async (p) => new Uint8Array(await readFile(p)),
};

async function main() {
  const dir = arg("--dir").replace(/\/+$/, "");
  const manifest = parseManifest(
    JSON.parse(readFileSync(arg("--manifest"), "utf8")),
    JSON.parse(readFileSync(arg("--buckets"), "utf8")),
  );
  const apply = process.argv.includes("--apply");
  const plan = planStorage(manifest, dir, files);
  for (const b of plan.perBucket) {
    console.log(
      `${b.name.padEnd(10)} ${b.public ? "public " : "private"} ${b.count} files, ${b.bytes} bytes`,
    );
  }
  for (const p of plan.problems) console.error(`PROBLEM: ${p}`);
  if (plan.problems.length > 0) process.exit(1);
  if (!apply) {
    console.log(
      "dry run: local files match the manifest; nothing was uploaded. Add --apply.",
    );
    return;
  }
  const base = (process.env.TARGET_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const anonKey = process.env.TARGET_SUPABASE_ANON_KEY ?? "";
  if (!base || !key || !anonKey) {
    console.error(
      "set TARGET_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and TARGET_SUPABASE_ANON_KEY (the anon key proves the private bucket is closed)",
    );
    process.exit(2);
  }
  if (anonKey === key) {
    console.error(
      "TARGET_SUPABASE_ANON_KEY is the service key: it must be the PUBLIC key",
    );
    process.exit(2);
  }
  if (base.toLowerCase().includes("insforge")) {
    console.error("refusing to run: the target looks like Insforge");
    process.exit(2);
  }
  const f = fetch as unknown as StorageFetch;
  const failures = [
    ...(await ensureBuckets(f, base, key, manifest.buckets)),
    ...(await uploadAll(f, base, key, plan, dir, files, (l) =>
      console.log(`  ${l}`),
    )),
  ];
  const report = await verifyAll(f, base, key, plan, dir, files);
  failures.push(...report.failures);
  failures.push(...(await verifyPrivacy(f, base, key, anonKey, plan)));
  for (const b of report.buckets) {
    console.log(
      `${b.name.padEnd(10)} verified ${b.verifiedCount}/${b.expectedCount} files, ${b.verifiedBytes}/${b.expectedBytes} bytes`,
    );
  }
  for (const x of failures) console.error(`FAILED: ${x}`);
  if (failures.length > 0) process.exit(1);
  console.log(
    "storage matches the manifest. Next: rewrite-urls.sql, parity.ts (storage-policies.sql goes BEFORE this script)",
  );
}

main().catch((error) => {
  console.error(
    scrubSecrets(error instanceof Error ? error.message : String(error), [
      process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
      process.env.TARGET_SUPABASE_ANON_KEY ?? "",
    ]),
  );
  process.exit(1);
});
