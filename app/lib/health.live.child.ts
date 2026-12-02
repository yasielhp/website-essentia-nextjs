import {
  isLocalUrl,
  scrubEnvironment,
  guardFetchToLocal,
} from "@/lib/live-local";

/**
 * Run as a separate process by `health.live.test.ts`: the REAL route
 * (`app/api/health/route.ts`, with its two real probes) answers one request
 * against the local Supabase stack and prints `{ status, body, log }` as one
 * line of JSON.
 *
 * A child process because the two clients the probes use are memoised for the
 * life of a process (`getAdminClient`, `insforgePublic`): a wrong key can only
 * be shown by a process that starts with it. The parent hands the three
 * variables over explicitly, per scenario. It refuses anything that is not
 * this machine, and its `fetch` refuses every other host.
 */
if (!process.env.SUPABASE_LIVE_LOCAL) {
  throw new Error("health.live.child: SUPABASE_LIVE_LOCAL is not set");
}
if (!isLocalUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)) {
  throw new Error("health.live.child: the Supabase URL is not local");
}
scrubEnvironment();
guardFetchToLocal();

const log: string[] = [];
console.error = (...args: unknown[]) => {
  log.push(args.map(String).join(" "));
};

const { GET } = await import("@/api/health/route");
const answer = await GET(new Request("http://127.0.0.1:3000/api/health"));
const body = (await answer.json()) as unknown;
process.stdout.write(
  `${JSON.stringify({ status: answer.status, body, log })}\n`,
);
process.exit(0);
