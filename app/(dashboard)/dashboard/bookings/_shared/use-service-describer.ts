"use client";

import { useTranslations } from "next-intl";
import type { DescribeService } from "./service-names";

/**
 * The services' descriptions in the dashboard's language, with the public
 * booking flow's own words (`booking.serviceStep.services.<id>.description`,
 * the one branch of `booking` the dashboard's layout hands down:
 * `getDashboardMessages`). A service with no description there gets none.
 */
export function useServiceDescriber(): DescribeService {
  const t = useTranslations("booking.serviceStep.services");
  return (id) => {
    const key = `${id}.description`;
    return t.has(key) ? t(key) : undefined;
  };
}
