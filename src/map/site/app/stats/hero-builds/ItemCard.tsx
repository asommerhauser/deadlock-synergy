import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { loadAbilities, loadItemDetails, type HeroAbility, type ItemDetails, type ItemProperty } from "../../../../assets";
import { cn } from "../../../lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { ItemIcon, SLOT_META, souls, tierNumeral, type Item } from "../items";

// The item card: click an item in a build for what the shop says about it. The site's also has how it has done in
// its own games, which the app doesn't.

function useLoaded<V>(load: () => Promise<Map<number, V>>): Map<number, V> {
  const [map, setMap] = useState<Map<number, V>>(() => new Map());
  useEffect(() => {
    let live = true;
    load().then((m) => live && setMap(m), () => undefined);
    return () => {
      live = false;
    };
  }, [load]);
  return map;
}
/** Every hero's four abilities by id; empty until loaded. */
export const useAbilities = (): Map<number, HeroAbility> => useLoaded(loadAbilities);
/** What the shop says of each item, by id; empty until loaded. */
export const useItemDetails = (): Map<number, ItemDetails> => useLoaded(loadItemDetails);

/** Stats whose value isn't a bonus: shown as "30s Cooldown" rather than "+30s Cooldown". */
const PLAIN_STATS = /^Ability|Cooldown|Duration|Range|Radius|Charges|Delay|Time$/;

/** A stat that is a cooldown, duration, range and the like rather than a bonus: it doesn't add up across items. */
export function isPlainStat(name: string, label: string): boolean {
  return PLAIN_STATS.test(name) || PLAIN_STATS.test(label) || /Chance|Time/.test(label);
}

/** "+8%", "30s": the shop's value with its sign, without the game's "{s:sign}" formatting tokens. */
export function propertyValue(name: string, p: ItemProperty): string {
  const prefix = (p.prefix ?? "").replace(/\{[^}]*\}/g, "").replace(/\+/g, "");
  const value = `${prefix.trim()}${p.value}${(p.postfix ?? "").trim()}`;
  const plain = PLAIN_STATS.test(name) || PLAIN_STATS.test(p.label) || value.startsWith("-") || value.startsWith("+");
  return `${plain ? "" : "+"}${value}`;
}

/** "+8% Weapon Damage", "30s Cooldown". */
export function propertyLine(name: string, p: ItemProperty): string {
  return `${propertyValue(name, p)} ${p.label}`;
}

/** The innate stats these items add up to, by name. */
export function innateTotals(ids: readonly number[], details: Map<number, ItemDetails>): { key: string; label: string; text: string }[] {
  const sums = new Map<string, { name: string; property: ItemProperty; value: number }>();
  for (const id of ids) {
    const d = details.get(id);
    if (!d) continue;
    for (const name of new Set(d.sections.filter((s) => s.type === "innate").flatMap((s) => [...s.properties, ...s.elevated, ...s.important]))) {
      const property = d.properties[name];
      if (!property || isPlainStat(name, property.label)) continue;
      const v = Number.parseFloat(property.value);
      if (!Number.isFinite(v) || v === 0) continue;
      const key = `${property.label}|${property.postfix ?? ""}`;
      const sum = sums.get(key) ?? { name, property, value: 0 };
      sum.value += v;
      sums.set(key, sum);
    }
  }
  return [...sums]
    .map(([key, s]) => ({ key, label: s.property.label, text: propertyValue(s.name, { ...s.property, value: String(Math.round(s.value * 10) / 10) }) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const SECTION_LABEL: Record<string, string> = { innate: "Innate", passive: "Passive", active: "Active" };

/** What the shop says about an item: its stats by section, and what it's built from and into. */
export function ItemShopDetails({ details, description, className }: { details: ItemDetails | undefined; description: string | null; className?: string }) {
  if (!details) return description ? <p className={cn("text-[12px] leading-snug opacity-90", className)}>{description}</p> : null;
  return (
    <div className={cn("space-y-2", className)}>
      {details.sections.map((s, i) => {
        const names = [...new Set([...s.important, ...s.properties, ...s.elevated])];
        const lines = names.map((n) => [n, details.properties[n]] as const).filter((x): x is readonly [string, ItemProperty] => Boolean(x[1]) && x[1]!.value !== "0" && x[1]!.value !== "");
        if (!lines.length && !s.text) return null;
        return (
          <div key={i}>
            <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{SECTION_LABEL[s.type] ?? s.type}</p>
            {s.text && <p className="text-[12px] leading-snug">{s.text}</p>}
            {lines.length > 0 && (
              <ul className="mt-0.5 grid grid-cols-2 gap-x-3 text-[12px] tabular-nums">
                {lines.map(([n, p]) => (
                  <li key={n} className={cn(s.important.includes(n) && "font-medium")}>
                    {propertyLine(n, p)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {(details.components.length > 0 || details.upgrades_into.length > 0) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
          {details.components.length > 0 && (
            <span className="flex flex-wrap items-center gap-1">
              <ArrowDownToLine className="size-3" /> From{" "}
              {details.components.map((c, i) => (
                <span key={c.id}>
                  <span className="text-foreground">{c.name}</span>
                  {i < details.components.length - 1 ? "," : ""}
                </span>
              ))}
            </span>
          )}
          {details.upgrades_into.length > 0 && (
            <span className="flex flex-wrap items-center gap-1">
              <ArrowUpFromLine className="size-3" /> Into{" "}
              {details.upgrades_into.map((c, i) => (
                <span key={c.id}>
                  <span className="text-foreground">{c.name}</span>
                  {i < details.upgrades_into.length - 1 ? "," : ""}
                </span>
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** The card's body. */
export function ItemCardPanel({ id, items }: { id: number; items: Map<number, Item> }) {
  const details = useItemDetails().get(id);
  const item = items.get(id);
  const meta = item ? SLOT_META[item.slot] : null;
  return (
    <div className="w-80 text-sm">
      <div className="flex items-center gap-3 px-3 py-2.5" style={meta ? { borderBottom: `1px solid color-mix(in oklab, ${meta.var} 60%, transparent)` } : undefined}>
        <ItemIcon id={id} items={items} size="md" tip={false} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{item?.name ?? `Item #${id}`}</p>
          {item && meta && (
            <p className="text-[11px] text-muted-foreground">
              {meta.label} {tierNumeral(item.tier)} · {souls(item.cost)}
              {item.active ? " · active" : ""}
              {!item.in_shop ? " · not in the shop now" : ""}
            </p>
          )}
        </div>
      </div>
      <ItemShopDetails details={details} description={item?.description ?? null} className="px-3 py-2" />
    </div>
  );
}

/**
 * An item icon that opens its card when clicked. `children` replaces the icon as the trigger (a chip in the editor).
 */
export function ItemButton({
  id,
  items,
  size = "lg",
  className,
  children,
}: {
  id: number;
  items: Map<number, Item>;
  size?: "sm" | "md" | "lg";
  className?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("inline-flex cursor-pointer rounded-md focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none", className)} title={items.get(id)?.name ?? `Item #${id}`}>
          {children ?? <ItemIcon id={id} items={items} size={size} tip={false} />}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-auto p-0">
        {open && <ItemCardPanel id={id} items={items} />}
      </PopoverContent>
    </Popover>
  );
}
