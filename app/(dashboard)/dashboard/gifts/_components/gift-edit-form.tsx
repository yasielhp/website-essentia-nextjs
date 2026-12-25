"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS, TEXTAREA_CLASS } from "@/constants/form-styles";
import type { GiftCardDetail } from "@/lib/gifts/admin";
import {
  deliverOnBounds,
  GIFT_EMAIL_MAX,
  GIFT_MESSAGE_MAX,
  GIFT_NAME_MAX,
} from "@/lib/gifts/schema";
import type { GiftCopy } from "../_lib/copy";
import type { GiftRow } from "./gift-sheet";

/** What the form hands back: `deliverOn` only when it was changed. */
export type GiftEdit = {
  recipientName: string;
  recipientEmail: string;
  senderName: string;
  message: string;
  deliverOn?: string | null;
};

/**
 * One line of a card's page being changed, its fields named as where a card is
 * made. The day is only ever asked for while nobody has begun to send it; left
 * empty it means "on payment". The browser checks the obvious and the server
 * judges it all again.
 */
export function GiftEditForm({
  card,
  row,
  title,
  copy,
  busy,
  onSave,
  onBack,
}: {
  card: GiftCardDetail;
  row: Exclude<GiftRow, "status" | "treatment">;
  title: string;
  copy: GiftCopy;
  busy: boolean;
  onSave: (edit: GiftEdit) => void;
  onBack: () => void;
}) {
  const [values, setValues] = useState(() => ({
    recipientName: card.recipientName,
    recipientEmail: card.recipientEmail,
    senderName: card.senderName,
    message: card.message ?? "",
    deliverOn: card.deliverOn ?? "",
  }));
  const [bounds] = useState(() => deliverOnBounds());
  const f = copy.form;

  function submit(event: FormEvent) {
    event.preventDefault();
    const { deliverOn, ...rest } = values;
    onSave({
      ...rest,
      ...(card.deliverOnEditable && deliverOn !== (card.deliverOn ?? "")
        ? { deliverOn: deliverOn || null }
        : {}),
    });
  }

  const field = (
    name: "recipientName" | "recipientEmail" | "senderName",
    type: "text" | "email",
    max: number,
  ) => (
    <label className="flex flex-col gap-1.5">
      <span className="text-petroleum-500 text-xs font-medium">{f[name]}</span>
      <input
        name={name}
        type={type}
        required
        autoComplete="off"
        maxLength={max}
        disabled={busy}
        className={INPUT_CLASS}
        value={values[name]}
        onChange={(e) => setValues({ ...values, [name]: e.target.value })}
      />
    </label>
  );

  return (
    <form
      onSubmit={submit}
      className="border-sand-200 flex flex-col gap-4 rounded-2xl border bg-white p-6"
    >
      <h2 className="text-petroleum-500 text-sm font-semibold">{title}</h2>
      {row === "to" && (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("recipientName", "text", GIFT_NAME_MAX)}
          {field("recipientEmail", "email", GIFT_EMAIL_MAX)}
        </div>
      )}
      {row === "from" && field("senderName", "text", GIFT_NAME_MAX)}
      {row === "message" && (
        <label className="flex flex-col gap-1.5">
          <textarea
            name="message"
            aria-label={f.message}
            rows={3}
            maxLength={GIFT_MESSAGE_MAX}
            disabled={busy}
            className={TEXTAREA_CLASS}
            value={values.message}
            // One paragraph: a card takes no line breaks.
            onChange={(e) =>
              setValues({
                ...values,
                message: e.target.value.replace(/[\r\n]+/g, " "),
              })
            }
          />
        </label>
      )}
      {row === "delivery" && (
        <label className="flex flex-col gap-1.5">
          <span className="text-petroleum-500 text-xs font-medium">
            {f.deliverOn}
          </span>
          <input
            name="deliverOn"
            type="date"
            // A day already gone by stays as it is until it is changed.
            min={
              card.deliverOn && card.deliverOn < bounds.min
                ? card.deliverOn
                : bounds.min
            }
            max={bounds.max}
            disabled={busy}
            className={INPUT_CLASS}
            value={values.deliverOn}
            onChange={(e) =>
              setValues({ ...values, deliverOn: e.target.value })
            }
          />
        </label>
      )}
      {(card.deliveredAt || card.stuck) && (
        <p className="text-petroleum-400 text-xs">{copy.edit.sent}</p>
      )}
      <div className="flex gap-3 sm:justify-between">
        <Button
          variant="outline"
          disabled={busy}
          onClick={onBack}
          className="max-sm:flex-1"
        >
          {copy.edit.back}
        </Button>
        <Button type="submit" disabled={busy} className="max-sm:flex-1">
          {copy.edit.save}
        </Button>
      </div>
    </form>
  );
}
