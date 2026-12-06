/**
 * Where the agent's screen is. No imports on purpose: the Settings card that
 * links to it, the page and the tests all take the address from here.
 */

/** The page of the agent's prompt, playground and corrections (admin only; not in the sidebar). */
export const WHATSAPP_AGENT_PATH = "/dashboard/settings/whatsapp-agent";

/** The id of the card on the Settings page (`SettingsCard` writes `settings-<id>`). */
export const WHATSAPP_AGENT_CARD_ID = "whatsapp-agent";
