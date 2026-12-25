import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../messages/es/dashboard.json";
import { CampaignTable } from "../../(dashboard)/dashboard/campaigns/campaign-table";
import { CouponTableSkeleton } from "../../(dashboard)/dashboard/coupons/_components/coupon-table";
import {
  GiftTable,
  GiftTableSkeleton,
} from "../../(dashboard)/dashboard/gifts/_components/gift-table";
import { GIFT_COPY } from "../../(dashboard)/dashboard/gifts/_lib/copy";
import { TemplateTable } from "../../(dashboard)/dashboard/settings/messages/whatsapp/template-table";
import { SubscriptionTable } from "../../(dashboard)/dashboard/subscriptions/subscription-table";

const render = (node: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      timeZone="Atlantic/Canary"
      messages={{ dashboard: es }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const heads = (html: string) =>
  [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);

/** The cells of the first placeholder row. */
const cells = (html: string) =>
  (html.split("<tbody>")[1].split("</tr>")[0].match(/<td/g) ?? []).length;

const none = () => {};

const LOADING: [string, ReactNode, string[]][] = [
  [
    "coupons",
    <CouponTableSkeleton key="c" />,
    [
      "Estado",
      "Código",
      "Nombre",
      "Descuento",
      "Se aplica a",
      "Quién puede usarlo",
      "Usos",
      "Vigencia",
    ],
  ],
  [
    "gifts",
    <GiftTableSkeleton key="g" copy={GIFT_COPY.es} />,
    heads(render(<GiftTable cards={[]} copy={GIFT_COPY.es} locale="es" />)),
  ],
  [
    "campaigns",
    <CampaignTable
      key="a"
      campaigns={[]}
      loading
      page={0}
      totalPages={1}
      onPage={none}
      onOpen={none}
      locale="es"
    />,
    Object.values(
      (({
        name,
        type,
        status,
        recipients,
        delivered,
        openedOrRead,
        clicked,
        date,
      }) => ({
        name,
        type,
        status,
        recipients,
        delivered,
        openedOrRead,
        clicked,
        date,
      }))(es.campaigns.table),
    ),
  ],
  [
    "WhatsApp templates",
    <TemplateTable
      key="t"
      templates={[]}
      loading
      configured
      lastSync={null}
      locale="es"
      onOpen={none}
    />,
    ["status", "name", "language", "category", "params", "updated"].map(
      (key) =>
        es.messages.whatsapp.table[
          key as keyof typeof es.messages.whatsapp.table
        ],
    ),
  ],
  [
    "subscriptions",
    <SubscriptionTable
      key="s"
      subscriptions={[]}
      loading
      page={0}
      totalPages={1}
      onPage={none}
      onOpen={none}
      locale="es"
      planLabel={() => ""}
      statusLabel={() => ""}
    />,
    ["name", "contact", "plan", "status", "start", "expires"].map(
      (key) =>
        es.subscriptions.columns[key as keyof typeof es.subscriptions.columns],
    ),
  ],
];

describe("a table while it loads", () => {
  for (const [name, node, columns] of LOADING) {
    test(`${name}: the loaded table's header, one cell a column`, () => {
      const html = render(node);
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-busy="true"');
      expect(heads(html)).toEqual(columns);
      expect(cells(html)).toBe(columns.length);
    });
  }
});
