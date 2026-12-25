"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { insforge } from "@/lib/insforge";
import { serviceLocaleOf, serviceNameIn } from "@/lib/services/service-name";
import {
  clientDuration,
  type TierLengths,
} from "@/lib/session-types/announced";

type Booking = {
  id: string;
  service_id: string | null;
  service_title: string | null;
  date: string | null;
  time: string | null;
  duration: string | null;
  status: string | null;
};

const statusBadgeClasses: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800",
  confirmed: "bg-green-100 text-green-800",
  cancelled: "bg-red-100 text-red-600",
};

function StatusBadge({ status }: { status: string | null }) {
  const t = useTranslations("account.status");
  const s = status ?? "unknown";
  const cls = statusBadgeClasses[s] ?? "bg-sand-100 text-petroleum-500";
  const strikethrough = s === "cancelled" ? "line-through" : "";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${cls} ${strikethrough}`}
    >
      {t.has(s) ? t(s) : s}
    </span>
  );
}

type Length = {
  id: string;
  service_tiers: TierLengths | TierLengths[] | null;
};

export default function AccountBookingsPage() {
  const t = useTranslations("account");
  const locale = useLocale();
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const { push } = router;

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      push("/sign-in");
      return;
    }

    let cancelled = false;

    async function load() {
      if (!user) return;

      const { data } = await insforge.database
        .from("bookings")
        .select("id, service_id, service_title, date, time, duration, status")
        .eq("user_id", user.id)
        .order("date", { ascending: false });

      if (cancelled) return;
      // The advertised length of each, read apart: without it the list shows
      // the booking's own.
      const { data: lengths } = await insforge.database
        .from("bookings")
        .select("id, service_tiers(duration_minutes, announced_minutes)")
        .eq("user_id", user.id);
      if (cancelled) return;
      const tierOf = new Map(
        ((lengths ?? []) as unknown as Length[]).map((row) => [
          row.id,
          Array.isArray(row.service_tiers)
            ? row.service_tiers[0]
            : row.service_tiers,
        ]),
      );
      setBookings(
        ((data as Booking[] | null) ?? []).map((booking) => ({
          ...booking,
          duration: clientDuration(booking.duration, tierOf.get(booking.id)),
        })),
      );
      setDataLoading(false);
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [user, authLoading, push]);

  if (authLoading) return null;
  if (!user) return null;

  return (
    <div className="bg-sand-50 min-h-dvh pt-30 pb-24 md:pt-50">
      <div className="mx-auto max-w-4xl px-5">
        <div className="mb-10">
          <h1 className="font-display text-petroleum-700 text-4xl md:text-5xl">
            {t("bookings.heading")}
          </h1>
          {!dataLoading && (
            <p className="text-petroleum-400 mt-2 text-sm">
              {bookings.length} booking{bookings.length !== 1 ? "s" : ""}
            </p>
          )}
        </div>

        <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead>
                <tr className="border-sand-200 border-b text-left">
                  <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                    {t("columns.service")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                    {t("columns.date")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                    {t("columns.time")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                    {t("columns.duration")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 font-medium">
                    {t("columns.status")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {dataLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i} className="border-sand-50 border-b">
                      {Array.from({ length: 5 }).map((_, j) => (
                        <td key={j} className="px-5 py-4">
                          <div className="bg-sand-100 h-4 animate-pulse rounded" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : bookings.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="text-petroleum-400 px-5 py-12 text-center"
                    >
                      No bookings yet.{" "}
                      <Link
                        href="/booking"
                        className="text-petroleum-700 underline underline-offset-2"
                      >
                        Book your first session →
                      </Link>
                    </td>
                  </tr>
                ) : (
                  bookings.map((b) => (
                    <tr
                      key={b.id}
                      className="border-sand-50 hover:bg-sand-50 border-b transition-colors last:border-0"
                    >
                      <td className="text-petroleum-700 px-5 py-4 font-medium">
                        {serviceNameIn(serviceLocaleOf(locale), {
                          id: b.service_id,
                          title: b.service_title,
                        }) || "—"}
                      </td>
                      <td className="text-petroleum-500 px-5 py-4">
                        {b.date ?? "—"}
                      </td>
                      <td className="text-petroleum-500 px-5 py-4">
                        {b.time ?? "—"}
                      </td>
                      <td className="text-petroleum-400 px-5 py-4">
                        {b.duration ?? "—"}
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={b.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
