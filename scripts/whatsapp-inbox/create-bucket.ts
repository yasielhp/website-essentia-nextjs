/**
 * create-bucket.ts: creates the PRIVATE bucket of the WhatsApp inbox in the
 * self-hosted Supabase, through the Storage API with the service key, and
 * proves it is closed. DRY RUN BY DEFAULT: without --apply it opens no
 * connection and only says what it would do. NEVER run by the tests, and not
 * to be run by anybody but the owner, once, with her approval (see
 * docs/plans/2026-12-07-whatsapp-inbox-apply.md, in this order: the migration
 * first, then this, then the deploy).
 *
 *   TARGET_SUPABASE_URL=https://supabase.essentiawellnessclub.online \
 *   SUPABASE_SERVICE_ROLE_KEY=... TARGET_SUPABASE_ANON_KEY=... \
 *     bun scripts/whatsapp-inbox/create-bucket.ts [--apply]
 *
 * WHAT IT WRITES (only with --apply): the bucket (created private with a size
 * limit equal to the app's, or, if it already exists, set private again) and
 * ONE probe object under `__bucket_probe__/`, which it removes. It never
 * deletes anything else, never prints a key, never touches a URL containing
 * "insforge", and never runs against a bucket it cannot read back as private.
 *
 * WHAT IT PROVES, and fails on:
 *  - with the SERVICE key, what the app does: write a file, read it back, ask
 *    for a signed address and open the file through it with no key at all;
 *  - with the PUBLIC key (TARGET_SUPABASE_ANON_KEY, required with --apply, and
 *    refused if it is the service key): an upload is refused and the bucket
 *    cannot be listed. The bucket has NO policy: only the service key reaches
 *    it.
 * It does not prove who of the signed-in accounts may do what (there is no
 * policy for any of them, so none may): that is what "no policy" means.
 *
 * The bucket's name is in `app/lib/whatsapp/inbox/bucket.ts` and nowhere else.
 */
import { scrubSecrets } from "../supabase-migration/db";
import {
  createAndVerify,
  describePlan,
  type StorageFetch,
} from "./create-bucket-lib";

async function main() {
  const apply = process.argv.includes("--apply");
  const base = (process.env.TARGET_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const anonKey = process.env.TARGET_SUPABASE_ANON_KEY ?? "";

  for (const line of describePlan(base)) console.log(line);
  if (!apply) {
    console.log("dry run: nothing was created or contacted. Add --apply.");
    return;
  }

  if (!base || !key || !anonKey) {
    console.error(
      "set TARGET_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and TARGET_SUPABASE_ANON_KEY (the public key proves the bucket is closed)",
    );
    process.exit(2);
  }
  try {
    new URL(base);
  } catch {
    console.error("TARGET_SUPABASE_URL is not an address");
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

  const failures = await createAndVerify(
    fetch as unknown as StorageFetch,
    base,
    key,
    anonKey,
  );
  for (const failure of failures) console.error(`FAILED: ${failure}`);
  if (failures.length > 0) process.exit(1);
  console.log(
    "the bucket exists, is private, takes and gives files to the service key and answers nothing to the public one. Next: deploy the code (docs/plans/2026-12-07-whatsapp-inbox-apply.md).",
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
