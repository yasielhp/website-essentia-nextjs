import { describe, expect, test } from "bun:test";
import { maiMenu } from "@/constants/menu";
import { bookableServices } from "@/data/services-data";
import { routing } from "../../../i18n/routing";
import {
  ALL_SERVICES_ON,
  SERVICE_IDS,
  SERVICE_ROUTES,
  SERVICE_STATES_CACHE_TAG,
  SERVICE_STATE_FIELDS,
  hiddenServiceIds,
  hiddenServiceRoutes,
  isMissingVisibleColumn,
  isOffered,
  isServiceId,
  isShown,
  menuWithoutRoutes,
  offeredServiceIds,
  serviceOfRoute,
  shownServiceIds,
  stateOfRow,
  toServiceStates,
  type ServiceStates,
} from "@/lib/services/state";

/**
 * The two switches of a service, as rules: what «Se ve en la web» and «Se
 * puede reservar» come to for the public. Everything the site does with a
 * service goes through these, so they are pinned on their own.
 */

const states = (over: Partial<ServiceStates> = {}): ServiceStates => ({
  ...ALL_SERVICES_ON,
  ...over,
});

const ON = { active: true, visible: true };
const NOT_BOOKABLE = { active: false, visible: true };
const HIDDEN = { active: true, visible: false };
const OFF = { active: false, visible: false };

describe("the services that have the switches", () => {
  test("are the ones the site books, and no other", () => {
    expect<string[]>([...SERVICE_IDS]).toEqual(
      bookableServices.map((s) => s.id),
    );
  });

  test("the two switches are the two columns", () => {
    expect([...SERVICE_STATE_FIELDS]).toEqual(["active", "visible"]);
    expect(SERVICE_STATES_CACHE_TAG).toBe("service-states");
  });

  test("anything else is not one of them", () => {
    for (const id of SERVICE_IDS) expect(isServiceId(id)).toBe(true);
    for (const other of [
      "red-light-therapy",
      "contrast-therapy",
      "",
      "manual-therapies ",
      42,
      null,
      undefined,
      {},
    ]) {
      expect(isServiceId(other)).toBe(false);
    }
  });
});

describe("shown and offered", () => {
  test("shown is «Se ve en la web», whatever the other switch says", () => {
    expect(isShown(ON)).toBe(true);
    expect(isShown(NOT_BOOKABLE)).toBe(true);
    expect(isShown(HIDDEN)).toBe(false);
    expect(isShown(OFF)).toBe(false);
  });

  test("offered needs BOTH: a service that is not on the web cannot be booked from it", () => {
    expect(isOffered(ON)).toBe(true);
    expect(isOffered(NOT_BOOKABLE)).toBe(false);
    expect(isOffered(HIDDEN)).toBe(false);
    expect(isOffered(OFF)).toBe(false);
  });

  test("with no read at all every service is shown and offered", () => {
    expect(shownServiceIds(ALL_SERVICES_ON)).toEqual([...SERVICE_IDS]);
    expect(offeredServiceIds(ALL_SERVICES_ON)).toEqual([...SERVICE_IDS]);
    expect(hiddenServiceIds(ALL_SERVICES_ON)).toEqual([]);
    expect(hiddenServiceRoutes(ALL_SERVICES_ON)).toEqual([]);
  });

  test("the lists follow the switches, in the site's own order", () => {
    const now = states({
      "manual-therapies": NOT_BOOKABLE,
      "intravenous-therapy": HIDDEN,
    });
    expect(shownServiceIds(now)).toEqual([
      "manual-therapies",
      "facial-therapies",
    ]);
    expect(offeredServiceIds(now)).toEqual(["facial-therapies"]);
    expect(hiddenServiceIds(now)).toEqual(["intravenous-therapy"]);
    expect(hiddenServiceRoutes(now)).toEqual(["/medicine/intravenous-therapy"]);
  });
});

describe("the rows of the database as states", () => {
  test("each service is what its row says", () => {
    expect(
      toServiceStates([
        { id: "manual-therapies", active: true, visible: true },
        { id: "facial-therapies", active: false, visible: true },
        { id: "intravenous-therapy", active: true, visible: false },
      ]),
    ).toEqual({
      "manual-therapies": ON,
      "facial-therapies": NOT_BOOKABLE,
      "intravenous-therapy": HIDDEN,
    });
  });

  test("a service with no row is shown and offered", () => {
    expect(
      toServiceStates([
        { id: "facial-therapies", active: false, visible: false },
      ]),
    ).toEqual(states({ "facial-therapies": OFF }));
    expect(toServiceStates([])).toEqual(ALL_SERVICES_ON);
  });

  test("a row read without the column (the database before the migration) is visible", () => {
    expect(
      toServiceStates([
        { id: "manual-therapies", active: true },
        { id: "facial-therapies", active: false },
      ]),
    ).toEqual(states({ "facial-therapies": NOT_BOOKABLE }));
    expect(stateOfRow({ active: true })).toEqual(ON);
    expect(stateOfRow({ active: true, visible: null })).toEqual(ON);
  });

  test("`active` is on only when the column says true, as the form's last step reads it", () => {
    for (const active of [false, null, undefined, "true", 1]) {
      expect(stateOfRow({ active, visible: true }).active).toBe(false);
    }
  });

  test("the rows of other services, and what is not a row, are ignored", () => {
    expect(
      toServiceStates([
        null,
        "manual-therapies",
        { id: "red-light-therapy", active: false, visible: false },
        { id: 7, active: false },
        { active: false, visible: false },
      ]),
    ).toEqual(ALL_SERVICES_ON);
    for (const notRows of [
      null,
      undefined,
      "x",
      3,
      { id: "manual-therapies" },
    ]) {
      expect(toServiceStates(notRows)).toEqual(ALL_SERVICES_ON);
    }
  });

  test("the answer is a copy: changing it does not change what 'all on' means", () => {
    const made = toServiceStates([]);
    made["manual-therapies"] = OFF;
    expect(ALL_SERVICES_ON["manual-therapies"]).toEqual(ON);
  });
});

describe("where each service lives on the site", () => {
  test("its list page, which the site's routing knows in both languages", () => {
    expect(SERVICE_ROUTES).toEqual({
      "manual-therapies": "/wellness/manual-therapies",
      "facial-therapies": "/wellness/facial-therapies",
      "intravenous-therapy": "/medicine/intravenous-therapy",
    });
    const known = Object.keys(routing.pathnames);
    for (const route of Object.values(SERVICE_ROUTES)) {
      expect(known).toContain(route);
      expect(known).toContain(`${route}/[slug]`);
    }
  });

  test("the category and the id of the service make the same address", () => {
    for (const service of bookableServices) {
      expect(SERVICE_ROUTES[service.id as keyof typeof SERVICE_ROUTES]).toBe(
        `/${service.category}/${service.id}`,
      );
    }
  });

  test("a list page is its service; any other address is none", () => {
    expect(serviceOfRoute("/wellness/manual-therapies")).toBe(
      "manual-therapies",
    );
    expect(serviceOfRoute("/medicine/intravenous-therapy")).toBe(
      "intravenous-therapy",
    );
    for (const other of [
      "/wellness",
      "/wellness/red-light-therapy",
      "/wellness/manual-therapies/espira",
      "",
    ]) {
      expect(serviceOfRoute(other)).toBeNull();
    }
  });
});

describe("the menus without the services that are off the site", () => {
  const hrefs = (menu: readonly { itemMenu: readonly { href: string }[] }[]) =>
    menu.flatMap((section) => section.itemMenu.map((item) => item.href));

  test("every list page is in the site's menu, so there is something to take out", () => {
    for (const route of Object.values(SERVICE_ROUTES)) {
      expect(hrefs(maiMenu)).toContain(route);
    }
  });

  test("with nothing hidden the menu is the menu", () => {
    expect(menuWithoutRoutes(maiMenu, [])).toEqual(maiMenu);
  });

  test("a hidden service leaves, and nothing else does", () => {
    const menu = menuWithoutRoutes(maiMenu, ["/wellness/manual-therapies"]);
    expect(hrefs(menu)).not.toContain("/wellness/manual-therapies");
    expect(hrefs(menu)).toEqual(
      hrefs(maiMenu).filter((href) => href !== "/wellness/manual-therapies"),
    );
    // The "coming soon" pages are not services with a switch: they stay.
    expect(hrefs(menu)).toContain("/wellness/red-light-therapy");
  });

  test("a section keeps its place when it is left with nothing", () => {
    const menu = menuWithoutRoutes(maiMenu, ["/medicine/intravenous-therapy"]);
    expect(menu.map((section) => section.href)).toEqual(
      maiMenu.map((section) => section.href),
    );
    expect(menu.find((s) => s.href === "/medicine")?.itemMenu).toEqual([]);
  });

  test("the menu it is given is not changed", () => {
    const before = JSON.stringify(maiMenu);
    menuWithoutRoutes(maiMenu, Object.values(SERVICE_ROUTES));
    expect(JSON.stringify(maiMenu)).toBe(before);
  });

  test("a section that is ONE page of a hidden service goes with it: the Essentia Method is a treatment of the manual therapies", () => {
    const names = (menu: readonly { name: string }[]) =>
      menu.map((section) => section.name);
    expect(names(menuWithoutRoutes(maiMenu, []))).toContain("Essentia Method");
    expect(
      names(menuWithoutRoutes(maiMenu, [SERVICE_ROUTES["manual-therapies"]])),
    ).not.toContain("Essentia Method");
    // Only the service it hangs from takes it: not the other two.
    for (const other of ["facial-therapies", "intravenous-therapy"] as const) {
      expect(
        names(menuWithoutRoutes(maiMenu, [SERVICE_ROUTES[other]])),
      ).toContain("Essentia Method");
    }
  });

  test("the hubs are not pages of a service: hiding a service leaves Wellness, Medicine, Experiences and Essentia in place", () => {
    const menu = menuWithoutRoutes(maiMenu, Object.values(SERVICE_ROUTES));
    expect(menu.map((section) => section.href)).toEqual(
      maiMenu
        .map((section) => section.href)
        .filter((href) => !href.startsWith("/wellness/")),
    );
  });

  test("a section is under a route only by whole segments: the manual-therapies-extra page of nobody is not one of the manual therapies", () => {
    const menu = menuWithoutRoutes(
      [
        { href: "/wellness/manual-therapies-extra", itemMenu: [] },
        { href: "/wellness/manual-therapies/x", itemMenu: [] },
        { href: "/wellness/manual-therapies", itemMenu: [] },
        { itemMenu: [] },
      ],
      ["/wellness/manual-therapies"],
    );
    expect(menu.map((section) => section.href)).toEqual([
      "/wellness/manual-therapies-extra",
      undefined,
    ]);
  });
});

describe("a read refused because the column is not there yet", () => {
  test("is told by Postgres' code, the schema cache's, or the words", () => {
    for (const error of [
      {
        code: "42703",
        message: "column service_settings.visible does not exist",
      },
      { code: "42703", message: "" },
      {
        code: "PGRST204",
        message:
          "Could not find the 'visible' column of 'service_settings' in the schema cache",
      },
      {
        code: "DATABASE_ERROR",
        message: 'column "visible" does not exist',
      },
      { message: "Could not find the visible column" },
    ]) {
      expect(isMissingVisibleColumn(error)).toBe(true);
    }
  });

  test("any other failure is a failure, not a missing column", () => {
    for (const error of [
      null,
      undefined,
      "42703",
      {},
      { message: "boom" },
      {
        code: "42501",
        message: "permission denied for table service_settings",
      },
      {
        code: "57014",
        message: "canceling statement due to statement timeout",
      },
      { message: "relation service_settings does not exist" },
      { message: "the visible rows could not be read" },
    ]) {
      expect(isMissingVisibleColumn(error)).toBe(false);
    }
  });
});
