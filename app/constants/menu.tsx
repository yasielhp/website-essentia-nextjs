import { GIFTS_ON_SALE } from "@/constants/gifts";

/**
 * The sections of the site's menu.
 *
 *  - `topMenu`: drawn in the header's own row. Every section that has pages is
 *    in the footer, whatever this says.
 *  - `link`: the section is ONE page, a plain link with no panel and no
 *    chevron, and no list in the footer (the footer is a heading over pages).
 *    A section that is not a link opens a panel of its pages, and keeps its
 *    place even when the services' switches leave it with none.
 *
 * The ORDER is the header's: Bienestar · Medicina · Experiencias (the owner's,
 * 2026-12-18: the row it had before 2026-12-07). «Método Essentia» is not an
 * entry of the menu: it is a section of the home page (`MethodBlock`).
 *
 * «Regala Essentia» is the first page of Experiencias, in the header and the
 * footer (the owner's, 2026-12-25), and only while the gifts are on sale:
 * their page answers 404 in production otherwise. The constant is asked, not
 * `giftsShown()`: that one reads a variable the browser does not have, so a
 * preview with the switch off shows the page and not this entry.
 */
export const maiMenu = [
  {
    name: "Wellness",
    href: "/wellness",
    topMenu: true,
    link: false,
    card: {
      title: "Wellness",
      description:
        "Thermal contrast, manual therapies, and breathwork — a curated journey to restore your body's natural balance.",
      imagen: "/images/menu/wellness-900x600.webp",
    },
    itemMenu: [
      {
        itemName: "Manual therapies",
        href: "/wellness/manual-therapies",
        card: {
          title: "Manual Therapies",
          description:
            "Skilled hands releasing tension, restoring mobility, and deepening your sense of physical ease.",
          imagen: "/images/menu/manual-therapies-900x400.webp",
        },
      },
      {
        itemName: "Therapeutic Facials",
        href: "/wellness/facial-therapies",
        card: {
          title: "Therapeutic Facials",
          description:
            "Expert facial protocols combining manual techniques and advanced technology for radiant, lasting skin health.",
          imagen: "/images/menu/facial-therapies-900x600.webp",
        },
      },
      // TODO: re-enable when thermal contrast goes live
      // {
      //   itemName: "Thermal contrast",
      //   href: "/wellness/contrast-therapy",
      //   comingSoon: true,
      //   card: {
      //     title: "Thermal contrast",
      //     description:
      //       "Cold immersion and dry saunas to activate the nervous system, boost circulation, and sharpen mental resilience.",
      //     imagen: "/images/menu/thermal-contrast-900x600.webp",
      //   },
      // },
      // TODO: re-enable when breathing sessions go live
      // {
      //   itemName: "Breathing sessions",
      //   href: "/wellness/breathing-sessions",
      //   comingSoon: true,
      //   card: {
      //     title: "Breathing Sessions",
      //     description:
      //       "Structured breathwork to calm the mind, regulate the nervous system, and cultivate lasting inner stillness.",
      //     imagen: "/images/menu/breathing-sessions-900x600.webp",
      //   },
      // },
      {
        itemName: "Red light therapy",
        href: "/wellness/red-light-therapy",
        comingSoon: true,
        card: {
          title: "Red Light Therapy",
          description:
            "Targeted red and near-infrared light to accelerate cellular repair, reduce inflammation, and support deep tissue recovery.",
          imagen: "/images/menu/red-light-therapy-900x600.webp",
        },
      },
      {
        itemName: "Functional wellbeing",
        href: "/wellness/functional-wellbeing",
        comingSoon: true,
        card: {
          title: "Functional Wellbeing",
          description:
            "Assessment and training built around how your body actually moves, to sustain strength, mobility and energy over time.",
          imagen: "/images/menu/functional-wellbeing-900x600.webp",
        },
      },
    ],
  },
  {
    name: "Medicine",
    href: "/medicine",
    topMenu: true,
    link: false,
    card: {
      title: "Medicine",
      description:
        "Clinical protocols bridging regenerative science and integrative medicine to address the root causes of imbalance.",
      imagen: "/images/menu/medicine-900x600.webp",
    },
    itemMenu: [
      // TODO: re-enable when regenerative medicine goes live
      // {
      //   itemName: "Regenerative medicine",
      //   href: "/medicine/regenerative-medicine",
      //   comingSoon: true,
      //   card: {
      //     title: "Regenerative Medicine",
      //     description:
      //       "Treatments that activate the body's own repair mechanisms — promoting deep, long-term healing from within.",
      //     imagen: "/images/menu/regenerative-medicine-900x600.webp",
      //   },
      // },
      {
        itemName: "Intravenous therapy",
        href: "/medicine/intravenous-therapy",
        card: {
          title: "Intravenous Therapy",
          description:
            "Vitamins, minerals, and nutrients infused directly into the bloodstream for immediate cellular impact.",
          imagen: "/images/menu/intravenous-therapy-900x600.webp",
        },
      },
      // TODO: re-enable when hyperbaric chambers go live
      // {
      //   itemName: "Hyperbaric chambers",
      //   href: "/medicine/hyperbaric-chambers",
      //   comingSoon: true,
      //   card: {
      //     title: "Hyperbaric Chambers",
      //     description:
      //       "Pressurized oxygen therapy that floods tissues with healing oxygen — speeding recovery and sharpening focus.",
      //     imagen: "/images/menu/hyperbaric-chambers-900x600.webp",
      //   },
      // },
    ],
  },
  {
    name: "Experiences",
    href: "/experiences",
    topMenu: true,
    link: false,
    card: {
      title: "Experiences",
      description:
        "A living ecosystem of people united by a shared commitment to health, movement, learning, and meaningful connection.",
      imagen: "/images/menu/community-900x600.webp",
    },
    itemMenu: [
      ...(GIFTS_ON_SALE
        ? [
            {
              itemName: "Give Essentia",
              href: "/gifts",
              card: {
                title: "Give Essentia",
                description:
                  "Some gifts go beyond the material. Give a moment of wellbeing, attention and personal care to someone special.",
                // The members' picture: a green card on a table. Nothing else
                // uses it while the memberships are not on sale.
                imagen: "/images/menu/memberships-900x600.webp",
              },
            },
          ]
        : []),
      {
        itemName: "Education and programs",
        href: "/experiences/education-programs",
        comingSoon: true,
        card: {
          title: "Education and Programs",
          description:
            "Talks, workshops, and immersive programs that deepen your health knowledge and empower real, lasting change.",
          imagen: "/images/menu/education-programs-900x600.webp",
        },
      },
      {
        itemName: "Running club",
        href: "/experiences/running-club",
        comingSoon: true,
        card: {
          title: "Running Club",
          description:
            "Group runs along curated routes — structured training with the energy and accountability of a like-minded community.",
          imagen: "/images/menu/running-club-900x600.webp",
        },
      },
      // TODO: re-enable when memberships go live
      // {
      //   itemName: "Memberships",
      //   href: "/experiences/memberships",
      //   card: {
      //     title: "Memberships",
      //     description:
      //       "Tiered memberships for consistent access to Essentia's full ecosystem of wellness, medicine, and experiences.",
      //     imagen: "/images/menu/memberships-900x600.webp",
      //   },
      // },
    ],
  },
  {
    name: "Essentia",
    href: "/",
    topMenu: false,
    link: false,
    card: {
      title: null,
      description: null,
      imagen: null,
    },
    itemMenu: [
      {
        itemName: "About",
        href: "/about",
        card: null,
      },
      {
        itemName: "Reviews",
        href: "/reviews",
        card: null,
      },
      {
        itemName: "Blog",
        href: "/blog",
        card: null,
      },
      {
        itemName: "Shop",
        href: "/shop",
        card: null,
      },
      {
        itemName: "Contact",
        href: "/contact",
        card: null,
      },
    ],
  },
];

export const legalMenu = [
  {
    name: "Legal",
    href: "/legal",
  },
  {
    name: "Privacy",
    href: "/privacy",
  },
  {
    name: "Terms",
    href: "/terms",
  },
  {
    name: "Cookies",
    href: "/cookies",
  },
];
