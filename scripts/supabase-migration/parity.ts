/**
 * parity.ts: compares the SOURCE (Insforge) and the TARGET (Supabase) and exits
 * non-zero, with a precise diff, on ANY difference outside the allow-list in
 * parity-lib.ts. Run it after restore, import-storage and rewrite-urls, and
 * again at the cutover: "green twice in a row from scratch" is the exit
 * criterion of phase 2 of the plan.
 *
 *   SOURCE_DATABASE_URL=postgres://...  TARGET_DATABASE_URL=postgres://... \
 *     bun scripts/supabase-migration/parity.ts [--content] [--json] [--verbose] \
 *       [--old-host abc123.eu-central.insforge.app] [--target-owner postgres] [--source-service-role project_admin] \
 *       [--target-service-role service_role] [--ack-source-schema NAME ...]
 *
 * Exit code: 0 = parity, 1 = differences, 2 = bad usage or a connection failure.
 *
 * READ ONLY, provably: each side is ONE connection inside a `READ ONLY`
 * transaction (Postgres refuses any write), the catalog collector refuses to
 * start unless `transaction_read_only` is on, and every statement it sends
 * passes a SELECT/SHOW-only guard. It never connects to anything else and
 * prints no password. The row counts are exact COUNT(*) per table; `--content`
 * also hashes every row's text (reads the whole database: use it on the
 * rehearsal, and on the cutover if the maintenance window allows).
 *
 * `--old-host HOST` also scans EVERY text, varchar, json, jsonb and text-array
 * column of `public` for the old file host: on the source it lists where the
 * old address is stored (information), on the target any row that still holds it
 * is a difference (rewrite-urls.sql only knows two blog_posts columns).
 *
 * On the TARGET alone it also asserts, whatever the source says: no default
 * privilege (built-in PUBLIC EXECUTE included) for anon, authenticated or
 * PUBLIC; nobody but the owner may CREATE in schema public; and storage.objects
 * has RLS on with exactly the four policies of storage-policies.sql (the
 * closed `consents` bucket depends on it).
 *
 * Expected differences are not hidden: `--verbose` lists every allowed one with
 * its reason (the three dropped admin functions, project_admin owners and
 * grants, Supabase's extra schemas and extensions, versions). MAINTAIN is NOT
 * ignored: only its grant to the service key on a PostgreSQL 17 target, when the
 * source has none, is allowed (and listed); for anon, authenticated or PUBLIC it
 * is critical.
 */
import { connectBun, readOnlyGuard, scrubSecrets } from "./db";
import {
  collectCatalog,
  diffCatalogs,
  formatReport,
  hostScanDifferences,
  scanHost,
} from "./parity-lib";

function parseArgs(argv: string[]) {
  const a = {
    content: false,
    json: false,
    verbose: false,
    targetOwner: undefined as string | undefined,
    sourceServiceRole: undefined as string | undefined,
    targetServiceRole: undefined as string | undefined,
    ack: [] as string[],
    oldHost: undefined as string | undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--content") a.content = true;
    else if (x === "--json") a.json = true;
    else if (x === "--verbose") a.verbose = true;
    else if (x === "--target-owner") a.targetOwner = argv[++i];
    else if (x === "--source-service-role") a.sourceServiceRole = argv[++i];
    else if (x === "--target-service-role") a.targetServiceRole = argv[++i];
    else if (x === "--old-host") a.oldHost = argv[++i];
    else if (x === "--ack-source-schema") a.ack.push(argv[++i] ?? "");
    else {
      console.error(`unknown argument ${x}`);
      process.exit(2);
    }
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourceUrl = process.env.SOURCE_DATABASE_URL ?? "";
  const targetUrl = process.env.TARGET_DATABASE_URL ?? "";
  if (!sourceUrl || !targetUrl) {
    console.error(
      "set SOURCE_DATABASE_URL and TARGET_DATABASE_URL (see the header)",
    );
    process.exit(2);
  }
  if (sourceUrl === targetUrl) {
    console.error("source and target are the same connection string");
    process.exit(2);
  }
  const [src, tgt] = [await connectBun(sourceUrl), await connectBun(targetUrl)];
  try {
    const collect = (db: typeof src) =>
      db.readOnly((tx) =>
        collectCatalog(readOnlyGuard(tx), { content: args.content }),
      );
    const [source, target] = [await collect(src), await collect(tgt)];
    const report = diffCatalogs(source, target, {
      ...(args.targetOwner ? { targetOwner: args.targetOwner } : {}),
      ...(args.sourceServiceRole
        ? { sourceServiceRole: args.sourceServiceRole }
        : {}),
      ...(args.targetServiceRole
        ? { targetServiceRole: args.targetServiceRole }
        : {}),
      acknowledgedSourceSchemas: args.ack,
    });
    if (args.oldHost) {
      const host = args.oldHost;
      const scan = (db: typeof src) =>
        db.readOnly((tx) => scanHost(readOnlyGuard(tx), host));
      const hosts = hostScanDifferences(await scan(src), await scan(tgt));
      report.differences.push(...hosts.differences);
      report.ok = report.differences.length === 0;
      for (const line of hosts.info) console.log(line);
    }
    console.log(
      args.json
        ? JSON.stringify(report, null, 2)
        : formatReport(report, args.verbose),
    );
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    await src.close();
    await tgt.close();
  }
}

main().catch((error) => {
  console.error(
    scrubSecrets(error instanceof Error ? error.message : String(error), [
      process.env.SOURCE_DATABASE_URL ?? "",
      process.env.TARGET_DATABASE_URL ?? "",
    ]),
  );
  process.exit(2);
});
