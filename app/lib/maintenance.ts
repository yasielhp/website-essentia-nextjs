/**
 * The maintenance switch.
 *
 * With `MAINTENANCE_MODE` set to `1` or `true` (read on every request, so the
 * change takes effect with the next deploy or restart of the environment, no
 * rebuild), `proxy.ts` answers pages, server actions, APIs and the scheduled
 * jobs (`/api/cron/*`) with a 503, `Retry-After` and `Cache-Control: no-store`
 * (and a short bilingual page for a browser), and touches nothing else: no
 * session refresh (a refresh token spent during maintenance could not be
 * written back), no database.
 *
 * The one thing left open is `/api/webhooks/*`: a payment notification must
 * still be recorded. Cron jobs are NOT exempt on purpose: during a database
 * move a tick that stamps rows in the database being left would send the same
 * reminders again from the new one (Vercel just runs the next tick).
 *
 * Self-contained so it can be lifted onto another branch as it is: this file
 * plus ONE early return in `proxy.ts`:
 *
 *   const blocked = maintenanceGate(request.nextUrl.pathname, request.headers);
 *   if (blocked) return blocked;
 *
 * Pure (the decision and the answer), so a test needs no server.
 */

/** Seconds a client is told to wait. */
export const MAINTENANCE_RETRY_AFTER_SECONDS = 1800;

export function maintenanceOn(
  value: string | undefined = process.env.MAINTENANCE_MODE,
): boolean {
  const flag = value?.trim().toLowerCase();
  return flag === "1" || flag === "true";
}

/** Only the webhooks go through whatever the switch says. */
export function isMaintenanceExempt(pathname: string): boolean {
  return /^\/api\/webhooks(\/|$)/.test(pathname);
}

const HEADERS = {
  "Retry-After": String(MAINTENANCE_RETRY_AFTER_SECONDS),
  "Cache-Control": "no-store",
};

const PAGE = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>Essentia</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f0ede6;color:#103838;font-family:system-ui,sans-serif;padding:24px;text-align:center}
  main{max-width:32rem}
  h1{font-size:1.5rem;font-weight:500;margin:0 0 .5rem}
  p{margin:.25rem 0 1rem;line-height:1.5;color:#335554}
  hr{border:0;border-top:1px solid #c2baa5;margin:1.5rem auto;width:4rem}
</style>
</head>
<body>
<main>
  <h1>Volvemos en unos minutos</h1>
  <p>Estamos haciendo un mantenimiento programado. Vuelve a intentarlo en un rato.</p>
  <hr />
  <h1>We will be back in a few minutes</h1>
  <p>We are carrying out scheduled maintenance. Please try again shortly.</p>
</main>
</body>
</html>`;

/**
 * The 503 for a request. A server action (it carries `Next-Action`) gets plain
 * text, an API route JSON, anything else the page.
 */
export function maintenanceResponse(request: {
  pathname: string;
  headers: { get(name: string): string | null };
}): Response {
  if (request.headers.get("next-action")) {
    return new Response("Maintenance / Mantenimiento", {
      status: 503,
      headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (/^\/api(\/|$)/.test(request.pathname)) {
    return Response.json(
      { error: "maintenance" },
      { status: 503, headers: HEADERS },
    );
  }
  return new Response(PAGE, {
    status: 503,
    headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" },
  });
}

/**
 * The whole switch in one call: the 503 when maintenance is on and the path is
 * not exempt, else null (carry on). `proxy.ts` calls it first.
 */
export function maintenanceGate(
  pathname: string,
  headers: { get(name: string): string | null },
  value: string | undefined = process.env.MAINTENANCE_MODE,
): Response | null {
  if (!maintenanceOn(value) || isMaintenanceExempt(pathname)) return null;
  return maintenanceResponse({ pathname, headers });
}
