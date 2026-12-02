/**
 * export-users.ts: reads the SOURCE's auth users and the places that point at
 * them, and writes two JSON files for import-users.ts. READ ONLY, provably (one
 * connection, a READ ONLY transaction, a SELECT-only guard).
 *
 *   SOURCE_DATABASE_URL=postgres://... \
 *     bun scripts/supabase-migration/export-users.ts --users-out /abs/path/users.json --refs-out /abs/path/refs.json
 *
 * The users query is, exactly (every column of the row, so no column name of
 * Insforge's auth.users has to be guessed; the importer picks the id, address,
 * password hash, verified flag, metadata, created_at and anonymous flag out of
 * whatever names it finds):
 *
 *   SELECT to_jsonb(u) AS u FROM auth.users u ORDER BY 1;
 *
 * You can run that one yourself with `npx -y @insforge/cli@latest db query "..."`
 * and save its JSON instead of using this script. The refs query lives in
 * import-users-lib.ts (`collectUserRefs`): for every uuid column of every table
 * of `public`, how many rows hold the id of an auth user.
 *
 * The users file holds password hashes and addresses: it is written with mode
 * 0600 (also over an existing file, which is REFUSED unless --overwrite is
 * given), keep it out of the repository, delete it after the import. This script
 * prints counts only, never a hash or an address.
 */
import { connectBun, readOnlyGuard, scrubSecrets } from "./db";
import { collectUserRefs } from "./import-users-lib";
import { writeSecretFile } from "./secret-file";

function arg(name: string): string {
  const i = process.argv.indexOf(name);
  const v = i === -1 ? "" : (process.argv[i + 1] ?? "");
  if (!v) {
    console.error(
      `usage: export-users.ts --users-out FILE --refs-out FILE (missing ${name})`,
    );
    process.exit(2);
  }
  return v;
}

async function main() {
  const usersOut = arg("--users-out");
  const refsOut = arg("--refs-out");
  const url = process.env.SOURCE_DATABASE_URL ?? "";
  if (!url) {
    console.error("missing environment variable SOURCE_DATABASE_URL");
    process.exit(2);
  }
  const db = await connectBun(url);
  try {
    const { users, refs } = await db.readOnly(async (tx) => {
      const guarded = readOnlyGuard(tx);
      const rows = await guarded.query(
        "SELECT to_jsonb(u) AS u FROM auth.users u ORDER BY 1",
      );
      return { users: rows, refs: await collectUserRefs(guarded) };
    });
    const overwrite = process.argv.includes("--overwrite");
    writeSecretFile(usersOut, JSON.stringify({ rows: users }), overwrite);
    writeSecretFile(refsOut, JSON.stringify(refs), overwrite);
    console.log(
      `${users.length} users, ${refs.length} reference groups written`,
    );
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(
    scrubSecrets(error instanceof Error ? error.message : String(error), [
      process.env.SOURCE_DATABASE_URL ?? "",
    ]),
  );
  process.exit(1);
});
