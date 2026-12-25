/**
 * Who may use which tool of the MCP server, in one place.
 *
 * It mirrors the dashboard: an administrator can do everything, staff can run
 * the day-to-day (bookings, services, availability, the basics of a contact and
 * the blog), and a partner cannot connect an assistant at all. Writing outside
 * the blog also needs the `essentia:write` scope of the connection. Keeping the
 * table apart from the tools means the rule can be read — and tested — without
 * running a server, and a tool that is not listed here cannot be registered.
 */

export type McpRole = "admin" | "staff";

const ADMIN: readonly McpRole[] = ["admin"];
const STAFF: readonly McpRole[] = ["admin", "staff"];

export const TOOL_ACCESS = {
  // Services and availability
  list_services: STAFF,
  get_availability: STAFF,
  list_session_types: STAFF,
  list_staff: STAFF,

  // Bookings
  list_bookings: STAFF,
  get_booking: STAFF,
  create_booking: STAFF,
  cancel_booking: STAFF,

  // Contacts: staff see who someone is; the money and the memberships are the administrator's
  search_contacts: STAFF,
  get_contact: STAFF,

  // Blog
  list_blog_categories: STAFF,
  create_blog_category: STAFF,
  update_blog_category: STAFF,
  list_blog_posts: STAFF,
  get_blog_post: STAFF,
  create_blog_draft: STAFF,
  update_blog_post: STAFF,
  list_blog_drafts: STAFF,
  // The bylines a post may carry (`author_id` of the two tools above): who is
  // on the list and her role, never her biography or her linked account.
  list_blog_authors: STAFF,

  // The business
  list_transactions: ADMIN,
  list_memberships: ADMIN,
  list_membership_plans: ADMIN,
  list_campaigns: ADMIN,
  get_campaign: ADMIN,
  list_races: ADMIN,
  list_race_registrations: ADMIN,
  list_education_sessions: ADMIN,
  list_education_enrollees: ADMIN,

  // Coupons and the welcome windows: the discount rules are the
  // administrator's, the uses of a coupon carry customers' e-mail addresses
  // and a window's name is the team's. Readers only.
  list_coupons: ADMIN,
  get_coupon: ADMIN,
  list_coupon_uses: ADMIN,
  list_welcome_windows: ADMIN,
  get_welcome_window: ADMIN,
  create_coupon: ADMIN,
  update_coupon: ADMIN,
  set_coupon_active: ADMIN,
  set_welcome_window_enabled: ADMIN,

  // The automatic messages: the administrator's, as in Settings
  list_automatic_messages: ADMIN,
  set_automatic_message_enabled: ADMIN,

  // Gift cards: the team redeems and sells them, as in the dashboard
  list_gift_cards: STAFF,
  get_gift_card: STAFF,
  list_giftable_treatments: STAFF,
  create_gift_card: STAFF,
  update_gift_card: STAFF,
  change_gift_card_treatment: STAFF,
  resend_gift_card: STAFF,
  cancel_gift_card: STAFF,
  redeem_gift_card: STAFF,
  restore_gift_card: STAFF,
  book_gift_card: STAFF,

  // Bonuses: the desk sells and draws them; the plans are the administrator's
  list_bonus_plans: STAFF,
  list_contact_bonuses: STAFF,
  sell_bonus: STAFF,
  update_contact_bonus: STAFF,
  void_contact_bonus: STAFF,
  assign_bonus_to_booking: STAFF,
  remove_bonus_from_booking: STAFF,
  save_bonus_plan: ADMIN,

  // Changes to bookings and contacts
  update_booking: STAFF,
  record_payment: STAFF,
  create_payment_link: STAFF,
  create_contact: STAFF,
  update_contact: STAFF,
} as const satisfies Record<string, readonly McpRole[]>;

export type ToolName = keyof typeof TOOL_ACCESS;

/** Whether a role is on a tool's list. Anything else — partner, client, nothing — is not. */
export function roleAllowed(
  role: string | null | undefined,
  allowed: readonly McpRole[],
): boolean {
  return (allowed as readonly string[]).includes(role ?? "");
}
