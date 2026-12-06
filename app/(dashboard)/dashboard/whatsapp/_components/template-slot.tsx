/**
 * THE PLACE OF «SEND A TEMPLATE» (task 8 of the plan fills it in).
 *
 * Past the 24 hours Meta only lets an approved template through, so the reply
 * box (`reply-box.tsx`) shows its explanation and, below it, this. Today it
 * draws nothing, so the screen says what is true (the window is closed) and
 * offers nothing that does not work yet.
 *
 * What goes here: the choice of an APPROVED template in the conversation's
 * language, a field for each `{{n}}`, and the send (`sendInboxTemplate`, which
 * refuses a number with a BAJA or on the suppression list). Nothing else of the
 * screen needs to change: it is mounted exactly where the closed box is, with
 * the conversation it is for.
 */
export function TemplateSlot({ conversationId }: { conversationId: string }) {
  return (
    <div hidden data-template-slot data-conversation-id={conversationId} />
  );
}
