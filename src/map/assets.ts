import { assets } from "../app/backend";
import type { Item } from "./site/app/stats/items";

// deadlock-api's items and abilities in the shapes the site's own API gives them (apps/api/src/lib/items.ts there).

/** One stat: label "Weapon Damage", value "8", postfix "%" reads "+8% Weapon Damage". */
export interface ItemProperty {
  label: string;
  value: string;
  postfix: string | null;
  prefix: string | null;
}
export interface ItemDetails {
  properties: Record<string, ItemProperty>;
  sections: { type: string; text: string | null; properties: string[]; important: string[]; elevated: string[] }[];
  components: { id: number; name: string }[];
  upgrades_into: { id: number; name: string }[];
}
export interface HeroAbility {
  id: number;
  hero_id: number;
  name: string;
  kind: "signature" | "ultimate";
  image_url: string | null;
  details: { description: string | null; properties: Record<string, ItemProperty>; upgrades: { name: string; label: string; bonus: string; postfix: string | null }[][] };
}

type RawProperties = Record<string, { label?: string | null; value?: string | number | null; postfix?: string | null; prefix?: string | null }>;
interface RawItem {
  id: number;
  name: string;
  class_name: string;
  item_slot_type: Item["slot"];
  item_tier: number;
  cost?: number | null;
  is_active_item?: boolean;
  activation?: string | null;
  shopable?: boolean;
  disabled?: boolean;
  description?: { desc?: string | null; desc2?: string | null; active?: string | null; passive?: string | null } | null;
  shop_image_webp?: string | null;
  image_webp?: string | null;
  component_items?: string[] | null;
  properties?: RawProperties | null;
  tooltip_sections?: { section_type?: string | null; section_attributes?: { loc_string?: string | null; properties?: string[] | null; important_properties?: string[] | null; elevated_properties?: string[] | null }[] | null }[] | null;
}
interface RawAbility {
  id: number;
  name: string;
  hero?: number | null;
  ability_type?: string | null;
  image_webp?: string | null;
  description?: { desc?: string | null } | null;
  properties?: RawProperties | null;
  upgrades?: { property_upgrades?: { name: string; bonus?: string | number | null }[] | null }[] | null;
}

/** Text without its tags and inline icons. */
function plain(html: string | null | undefined): string | null {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(html.replace(/<svg[\s\S]*?<\/svg>/gi, "").replace(/<br\s*\/?>/gi, " "), "text/html");
  return doc.body.textContent?.replace(/\s+/g, " ").trim() || null;
}
/** Values carry the game's own marks, "(s:sign)10" for a signed number. */
const valueOf = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v).replace(/\(s:[a-z_]+\)/g, "").trim());

/** Once per visit, and again after a failure. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | null = null;
  return () =>
    (kept ??= load().catch((e: unknown) => {
      kept = null;
      throw e;
    }));
}

const rawItems = async () => (await assets()).items as unknown as RawItem[];

export const loadItems = once(async (): Promise<Map<number, Item>> => {
  const describe = ({ description: d }: RawItem) => [plain(d?.desc), plain(d?.desc2), d?.active && `Active: ${plain(d.active)}`, d?.passive && `Passive: ${plain(d.passive)}`].filter(Boolean).join(" ") || null;
  return new Map((await rawItems()).map((i) => [i.id, {
    id: i.id, name: i.name, slot: i.item_slot_type, tier: i.item_tier, cost: i.cost ?? null,
    active: !!i.is_active_item || (!!i.activation && i.activation !== "passive"),
    in_shop: i.shopable !== false && !i.disabled,
    description: describe(i), image_url: i.shop_image_webp ?? i.image_webp ?? null,
  }]));
});

export const loadItemDetails = once(async (): Promise<Map<number, ItemDetails>> => {
  const list = await rawItems();
  const byClass = new Map(list.map((i) => [i.class_name, { id: i.id, name: i.name }]));
  const into = new Map<string, { id: number; name: string }[]>();
  for (const i of list) if (i.shopable !== false && !i.disabled) for (const c of i.component_items ?? []) into.set(c, [...(into.get(c) ?? []), { id: i.id, name: i.name }]);
  return new Map(list.map((i) => {
    const sections = (i.tooltip_sections ?? []).flatMap((s) => (s.section_attributes ?? []).map((a) => ({ type: s.section_type ?? "innate", text: plain(a.loc_string), properties: a.properties ?? [], important: a.important_properties ?? [], elevated: a.elevated_properties ?? [] })));
    const shown = new Set(sections.flatMap((s) => [...s.properties, ...s.important, ...s.elevated]));
    const properties: Record<string, ItemProperty> = {};
    for (const [name, p] of Object.entries(i.properties ?? {})) {
      const value = valueOf(p.value);
      if (shown.has(name) || (p.label && value && value !== "0")) properties[name] = { label: p.label || name, value, postfix: p.postfix ?? null, prefix: p.prefix ?? null };
    }
    return [i.id, { properties, sections, components: (i.component_items ?? []).flatMap((c) => byClass.get(c) ?? []), upgrades_into: into.get(i.class_name) ?? [] }];
  }));
});

/** Every hero's four. Asked of deadlock-api by the page itself, which keeps the answer as long as the API says to. */
export const loadAbilities = once(async (): Promise<Map<number, HeroAbility>> => {
  const response = await fetch("https://api.deadlock-api.com/v1/assets/items/by-type/ability");
  if (!response.ok) throw new Error(`The Deadlock API answered ${response.status}.`);
  const list = ((await response.json()) as RawAbility[]).filter((a) => typeof a.hero === "number" && (a.ability_type === "signature" || a.ability_type === "ultimate"));
  const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  return new Map(
    list
      .map((a): HeroAbility => {
        const properties: Record<string, ItemProperty> = {};
        for (const [name, p] of Object.entries(a.properties ?? {})) {
          const value = valueOf(p.value);
          if (p.label && value && value !== "0" && value !== "0.0") properties[name] = { label: p.label, value, postfix: p.postfix ?? null, prefix: p.prefix ?? null };
        }
        const upgrades = (a.upgrades ?? []).map((u) =>
          (u.property_upgrades ?? []).filter((x) => x.bonus !== null && x.bonus !== undefined && x.bonus !== "").map((x) => ({ name: x.name, label: a.properties?.[x.name]?.label || spaced(x.name), bonus: String(x.bonus).replace(/\.0$/, ""), postfix: a.properties?.[x.name]?.postfix ?? null })),
        );
        return { id: a.id, hero_id: a.hero!, name: a.name, kind: a.ability_type as HeroAbility["kind"], image_url: a.image_webp ?? null, details: { description: plain(a.description?.desc), properties, upgrades } };
      })
      .sort((a, b) => a.hero_id - b.hero_id || Number(a.kind === "ultimate") - Number(b.kind === "ultimate") || a.id - b.id)
      .map((a) => [a.id, a]),
  );
});
