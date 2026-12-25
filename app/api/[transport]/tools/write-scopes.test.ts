import { expect, test } from "bun:test";
import type { ToolServer } from "@/lib/mcp/tool";
import { registerBlogTools } from "./blog";
import { registerBookingTools } from "./bookings";
import { registerBusinessTools } from "./business";
import { registerContactTools } from "./contacts";
import { registerCouponTools } from "./coupons";
import { registerCouponWriteTools } from "./coupons-write";
import { registerFinanceTools } from "./finance";
import { registerGiftTools } from "./gifts";
import { registerOperationTools } from "./operations";
import { registerServiceTools } from "./services";
import { registerVoucherTools } from "./vouchers";

/**
 * A connection that may only read must not be able to write: EVERY tool that
 * does not say it only reads asks for a write scope. A new tool that forgets
 * it fails here.
 */
test("every tool that writes asks for a write scope", () => {
  const forgot: string[] = [];
  const seen: string[] = [];
  const server: ToolServer = {
    registerTool: (name, config) => {
      seen.push(name);
      const { annotations, _meta } = config as unknown as {
        annotations?: { readOnlyHint?: boolean };
        _meta: { securitySchemes: { scopes: string[] }[] };
      };
      const scopes = _meta.securitySchemes.flatMap((s) => s.scopes);
      if (
        annotations?.readOnlyHint !== true &&
        !scopes.some((scope) => scope.endsWith(":write"))
      ) {
        forgot.push(name);
      }
    },
  };
  for (const register of [
    registerBlogTools,
    registerBookingTools,
    registerBusinessTools,
    registerContactTools,
    registerCouponTools,
    registerCouponWriteTools,
    registerFinanceTools,
    registerGiftTools,
    registerOperationTools,
    registerServiceTools,
    registerVoucherTools,
  ]) {
    register(server);
  }
  expect(seen).toContain("create_booking");
  expect(forgot).toEqual([]);
});
