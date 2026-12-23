import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";
import { loadItems } from "../../../assets";

// Shop items: names, slots, tiers and icons, from the app's own copy of deadlock-api's.

export type ItemSlot = "weapon" | "vitality" | "spirit";

export interface Item {
  id: number;
  name: string;
  slot: ItemSlot;
  tier: number;
  cost: number | null;
  /** Has an activation. */
  active: boolean;
  /** In the shop now. */
  in_shop: boolean;
  description: string | null;
  image_url: string | null;
}

export const SLOTS = ["weapon", "vitality", "spirit"] as const;

/** Each slot as the shop colours it; `var` is the CSS variable the theme sets. */
export const SLOT_META: Record<ItemSlot, { label: string; var: string; text: string; bg: string }> = {
  weapon: { label: "Weapon", var: "var(--slot-weapon)", text: "text-slot-weapon", bg: "bg-slot-weapon" },
  vitality: { label: "Vitality", var: "var(--slot-vitality)", text: "text-slot-vitality", bg: "bg-slot-vitality" },
  spirit: { label: "Spirit", var: "var(--slot-spirit)", text: "text-slot-spirit", bg: "bg-slot-spirit" },
};

export const TIER_NUMERAL = ["", "I", "II", "III", "IV", "V"] as const;
export const tierNumeral = (tier: number) => TIER_NUMERAL[tier] ?? String(tier);

/** Item id -> item; an empty map until loaded (names fall back to "Item #id"). */
export function useItems(): Map<number, Item> {
  const [items, setItems] = useState<Map<number, Item>>(() => new Map());
  useEffect(() => {
    let live = true;
    loadItems().then((m) => live && setItems(m), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return items;
}

export const itemName = (items: Map<number, Item>, id: number | null | undefined) =>
  id === null || id === undefined ? "—" : (items.get(id)?.name ?? `Item #${id}`);

/** Souls as the shop writes them: 800, 1.6k, 3.2k, 6.4k. */
export const souls = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n >= 1000 ? `${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k` : String(n));

const SIZES = {
  xs: { box: "size-5 rounded-[3px]", tier: "hidden" },
  sm: { box: "size-7 rounded-[4px]", tier: "text-[7px] px-0.5" },
  md: { box: "size-9 rounded-[5px]", tier: "text-[8px] px-0.5" },
  lg: { box: "size-12 rounded-md", tier: "text-[9px] px-1" },
} as const;

/**
 * A shop icon in its slot colour, the tier numeral in the corner, with a
 * tooltip naming the item and what it does. `note` adds a line to the tooltip
 * (when it was bought); `dim` greys it (sold). With `onClick` it's a button
 * that lifts on hover, and `selected` rings it in the accent colour.
 */
export function ItemIcon({
  id,
  items,
  size = "sm",
  note,
  dim,
  className,
  tip = true,
  onClick,
  selected,
}: {
  id: number;
  items: Map<number, Item>;
  size?: keyof typeof SIZES;
  note?: ReactNode;
  dim?: boolean;
  className?: string;
  tip?: boolean;
  onClick?: () => void;
  selected?: boolean;
}) {
  const item = items.get(id);
  const s = SIZES[size];
  const color = item ? SLOT_META[item.slot].var : "var(--muted-foreground)";
  const Tag = onClick ? "button" : "span";
  const icon = (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden",
        s.box,
        dim && "opacity-40 grayscale",
        onClick && "cursor-pointer transition-[transform,box-shadow,opacity] hover:-translate-y-0.5 hover:opacity-100 hover:grayscale-0 focus-visible:outline-none",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-card",
        className,
      )}
      style={{ background: `color-mix(in oklab, ${color} 22%, var(--card))`, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${color} 55%, transparent)` }}
      aria-label={itemName(items, id)}
      aria-pressed={onClick ? Boolean(selected) : undefined}
    >
      {item?.image_url ? (
        // The shop's own art: coloured on a dark ground, so it reads on both themes.
        <img src={item.image_url} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        <span className="text-[9px] font-semibold text-muted-foreground">{item ? item.name.slice(0, 2) : "?"}</span>
      )}
      {item && (
        <span className={cn("absolute right-0 bottom-0 rounded-tl-[3px] font-bold leading-[1.4] text-white", s.tier)} style={{ background: color }}>
          {tierNumeral(item.tier)}
        </span>
      )}
    </Tag>
  );
  if (!tip) return icon;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{icon}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-72 p-0 text-left">
          <ItemCard item={item} id={id} note={note} />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The tooltip body: name, slot, tier and cost on top, the description under. */
export function ItemCard({ item, id, note }: { item: Item | undefined; id: number; note?: ReactNode }) {
  if (!item) return <div className="px-3 py-2">Item #{id} (not synced yet)</div>;
  const meta = SLOT_META[item.slot];
  return (
    <div className="w-64">
      <div className="flex items-center gap-2 px-3 py-2" style={{ borderBottom: `1px solid color-mix(in oklab, ${meta.var} 60%, transparent)` }}>
        <span className="size-2 rounded-[2px]" style={{ background: meta.var }} />
        <span className="font-semibold">{item.name}</span>
        <span className="ml-auto text-[11px] opacity-70">
          {meta.label} {tierNumeral(item.tier)} · {souls(item.cost)}
          {item.active ? " · active" : ""}
        </span>
      </div>
      {item.description && <p className="px-3 py-2 text-[12px] leading-snug opacity-90">{item.description}</p>}
      {note && <p className="border-t border-white/15 px-3 py-1.5 text-[11px] opacity-80">{note}</p>}
    </div>
  );
}
