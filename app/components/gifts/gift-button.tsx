"use client";

import { useLocale, useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import {
  giftsHref,
  type GiftChoice,
} from "@/components/sections/gifts/gift-links";

type Variant = "solid" | "outline" | "white" | "outline-white" | "ghost-white";

type GiftButtonProps = {
  /**
   * Decided by the page ON THE SERVER (`giftsShown()`) and handed down: the
   * switch reads an environment variable the browser does not have. False
   * draws nothing, and the translations are not even asked for.
   */
  giftsShown: boolean;
  /** The treatment to open the gifts page on; none opens it unchosen. */
  choice?: GiftChoice;
  /** Overrides the words: «Regalar tratamiento» or, for an experience, «Regalar experiencia». */
  label?: string;
  /** The treatment is an experience (the Signature): picks its wording. */
  experience?: boolean;
  variant?: Variant;
  className?: string;
};

/**
 * «Regalar tratamiento» (or «Regalar experiencia») on a treatment's page: it
 * opens the gifts page with that treatment already chosen (`giftsHref`), where the
 * card is personalised. Nothing at all while the gifts are not shown.
 *
 * Two components so the one that asks for words only exists when it is drawn:
 * a page that does not show the button never needs the `gifts` messages.
 */
export function GiftButton({ giftsShown, ...props }: GiftButtonProps) {
  if (!giftsShown) return null;
  return <GiftLink {...props} />;
}

function GiftLink({
  choice,
  label,
  experience = false,
  variant = "outline-white",
  className,
}: Omit<GiftButtonProps, "giftsShown">) {
  const t = useTranslations("gifts.button");
  const locale = useLocale() === "es" ? "es" : "en";
  return (
    <Button
      variant={variant}
      size="md"
      href={giftsHref(locale, choice)}
      className={className}
    >
      {label ?? t(experience ? "experience" : "treatment")}
    </Button>
  );
}
