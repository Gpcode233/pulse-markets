import { IconCoin, IconFlame, IconLifebuoy, IconServer2 } from "@tabler/icons-react";
import type { Kind } from "@/lib/markets";
import { cn } from "@/lib/utils";

/**
 * Each market family gets its own pastel tray, like specimens in a field journal:
 * Mint = price, Lavender = outages, Buttercream = fees, Blush = everything else.
 */
export const TRAY: Record<Kind, { tint: string; deep: string; ink: string; label: string; Icon: typeof IconCoin }> = {
  coin: { tint: "bg-mint", deep: "bg-[#c4ecf0]", ink: "text-deep-teal", label: "Price", Icon: IconCoin },
  servers: { tint: "bg-lavender", deep: "bg-[#cbcbf5]", ink: "text-iris", label: "Outage", Icon: IconServer2 },
  flame: { tint: "bg-buttercream", deep: "bg-[#ffe794]", ink: "text-saffron", label: "Fees", Icon: IconFlame },
  lifebuoy: { tint: "bg-blush", deep: "bg-petal", ink: "text-plum", label: "Event", Icon: IconLifebuoy },
};

/** Round category icon in a slightly deeper shade of the tray. */
export function KindIcon({ kind, size = 40, className }: { kind: Kind; size?: number; className?: string }) {
  const t = TRAY[kind];
  return (
    <span aria-hidden className={cn("inline-grid shrink-0 place-items-center rounded-full", t.deep, t.ink, className)} style={{ width: size, height: size }}>
      <t.Icon size={Math.round(size * 0.52)} stroke={1.8} />
    </span>
  );
}

/** Pastel tile with the category mark, used where a market needs a picture. */
export function Specimen({ kind, className }: { kind: Kind; className?: string }) {
  const t = TRAY[kind];
  return (
    <span aria-hidden className={cn("relative grid place-items-center overflow-hidden", t.tint, className)}>
      <span className={cn("absolute h-[78%] aspect-square rounded-full opacity-60", t.deep)} />
      <span className={cn("absolute h-[52%] aspect-square rounded-full opacity-80", t.deep)} />
      <span className={cn("relative grid h-[34%] min-h-9 aspect-square place-items-center rounded-full bg-white shadow-[var(--shadow-md)]", t.ink)}>
        <t.Icon className="h-1/2 w-1/2" stroke={1.8} />
      </span>
    </span>
  );
}
