import Image from "next/image";
import { treatmentImage } from "@/components/sections/gifts/catalog-items";

/** A treatment's picture, as small as the select draws it. */
export function TreatmentThumb({ name }: { name: string }) {
  const src = treatmentImage(name);
  return src ? (
    <Image
      src={src}
      alt=""
      width={72}
      height={72}
      className="size-9 shrink-0 rounded-lg object-cover"
    />
  ) : (
    <span
      aria-hidden="true"
      className="bg-sand-100 text-petroleum-500 flex size-9 shrink-0 items-center justify-center rounded-lg"
    >
      {name[0]}
    </span>
  );
}
