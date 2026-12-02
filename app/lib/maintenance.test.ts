import { describe, expect, test } from "bun:test";
import {
  MAINTENANCE_RETRY_AFTER_SECONDS,
  isMaintenanceExempt,
  maintenanceGate,
  maintenanceOn,
  maintenanceResponse,
} from "@/lib/maintenance";

const headers = (init: Record<string, string> = {}) => ({
  get: (name: string) => init[name.toLowerCase()] ?? null,
});

describe("maintenanceOn", () => {
  test("only `1` and `true`, in any case and with spaces", () => {
    for (const on of ["1", "true", "TRUE", " True ", "  1"]) {
      expect(maintenanceOn(on)).toBe(true);
    }
    for (const off of [undefined, "", "0", "false", "yes", "on", "2"]) {
      expect(maintenanceOn(off)).toBe(false);
    }
  });

  test("it reads the environment variable at the moment it is asked", () => {
    const saved = process.env.MAINTENANCE_MODE;
    try {
      process.env.MAINTENANCE_MODE = "1";
      expect(maintenanceOn()).toBe(true);
      process.env.MAINTENANCE_MODE = "0";
      expect(maintenanceOn()).toBe(false);
      delete process.env.MAINTENANCE_MODE;
      expect(maintenanceOn()).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.MAINTENANCE_MODE;
      else process.env.MAINTENANCE_MODE = saved;
    }
  });
});

describe("isMaintenanceExempt", () => {
  test("ONLY webhooks are left alone: cron jobs and everything else are not", () => {
    for (const path of [
      "/api/webhooks/redsys",
      "/api/webhooks/whatsapp",
      "/api/webhooks",
    ]) {
      expect(isMaintenanceExempt(path)).toBe(true);
    }
    for (const path of [
      "/api/cron/campaigns",
      "/api/cron/booking-reminders",
      "/api/cron/whatsapp-templates",
      "/api/cron",
      "/",
      "/es/reserva",
      "/dashboard",
      "/api/checkout/booking-session",
      "/api/auth/refresh",
      "/api/mcp",
      "/api/webhooksx",
      "/api/cronjob",
      "/x/api/webhooks/redsys",
    ]) {
      expect(isMaintenanceExempt(path)).toBe(false);
    }
  });
});

describe("maintenanceResponse", () => {
  test("a page gets a bilingual 503 with Retry-After and no caching", async () => {
    const response = maintenanceResponse({
      pathname: "/es/reserva",
      headers: headers(),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe(
      String(MAINTENANCE_RETRY_AFTER_SECONDS),
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain("Volvemos en unos minutos");
    expect(html).toContain("We will be back in a few minutes");
    expect(html).toContain("noindex");
  });

  test("a server action gets plain text, which the client can read", async () => {
    const response = maintenanceResponse({
      pathname: "/es/reserva",
      headers: headers({ "next-action": "abc123" }),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("retry-after")).toBe(
      String(MAINTENANCE_RETRY_AFTER_SECONDS),
    );
    expect(await response.text()).toContain("Mantenimiento");
  });

  test("an API route gets JSON", async () => {
    const response = maintenanceResponse({
      pathname: "/api/checkout/booking-session",
      headers: headers(),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "maintenance" });
    expect(response.headers.get("retry-after")).toBe(
      String(MAINTENANCE_RETRY_AFTER_SECONDS),
    );
  });
});

describe("maintenanceGate", () => {
  test("off: null for every path, so the request carries on", () => {
    for (const value of [undefined, "", "0", "false"]) {
      expect(maintenanceGate("/dashboard", headers(), value)).toBeNull();
      expect(
        maintenanceGate("/api/cron/campaigns", headers(), value),
      ).toBeNull();
    }
  });

  test("on: a 503 with Retry-After and no-store for pages, actions, APIs and cron; webhooks pass", async () => {
    const page = maintenanceGate("/es/reserva", headers(), "1")!;
    expect(page.status).toBe(503);
    expect(page.headers.get("retry-after")).toBe(
      String(MAINTENANCE_RETRY_AFTER_SECONDS),
    );
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(await page.text()).toContain("We will be back");

    const action = maintenanceGate(
      "/es/reserva",
      headers({ "next-action": "x" }),
      "true",
    )!;
    expect(action.status).toBe(503);
    expect(action.headers.get("cache-control")).toBe("no-store");

    for (const path of ["/api/cron/campaigns", "/api/cron/booking-reminders"]) {
      const cron = maintenanceGate(path, headers(), "1")!;
      expect(cron.status).toBe(503);
      expect(cron.headers.get("retry-after")).toBeTruthy();
      expect(cron.headers.get("cache-control")).toBe("no-store");
    }

    expect(maintenanceGate("/api/webhooks/redsys", headers(), "1")).toBeNull();
  });
});
