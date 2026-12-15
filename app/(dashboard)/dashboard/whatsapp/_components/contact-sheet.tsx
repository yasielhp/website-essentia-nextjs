"use client";

import type { ReactNode } from "react";
import { SideSheet } from "@/components/dashboard/side-sheet";

/**
 * Who she is, in a sheet at the side: opened from her name at the top of the
 * thread and closed with its button, Escape or a click outside it. Until the
 * owner asked for this (2026-12-07) the same details sat open above every
 * conversation and pushed the messages down the screen. Her name and her
 * number are NOT in its header: they are the first rows of its «Datos» card.
 *
 * The sheet itself is the dashboard's `SideSheet` (the transactions page opens
 * a payment in the same one).
 */
export function ContactSheet(props: {
  /** What the dialog is, for a screen reader («Ficha»). */
  label: string;
  /** The sheet's own word («Ficha»). */
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return <SideSheet {...props} />;
}
