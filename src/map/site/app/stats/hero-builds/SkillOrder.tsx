import type { ReactNode } from "react";
import type { HeroAbility } from "../../../../assets";
import { cn } from "../../../lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/ui/tooltip";

export const tierLabel = (tier: number) => (tier === 0 ? "Unlock" : `Tier ${tier}`);

/** "+20 Damage Per Second", "-12s Cooldown". */
const upgradeLine = (u: { label: string; bonus: string; postfix: string | null }) => `${u.bonus.startsWith("-") ? "" : "+"}${u.bonus}${u.postfix ?? ""} ${u.label}`;

/** An ability's icon from deadlock-api in a muted square, with an optional corner badge (unlock order, tier). */
export function AbilityIcon({ id, abilities, badge, size = "md", className }: { id: number; abilities: Map<number, Pick<HeroAbility, "name" | "image_url">>; badge?: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const a = abilities.get(id);
  const label = a?.name ?? `Ability #${id}`;
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-muted font-semibold text-muted-foreground",
        size === "lg" ? "size-12 rounded-md text-[11px]" : size === "md" ? "size-9 rounded-[5px] text-[10px]" : "size-7 rounded-[4px] text-[9px]",
        className,
      )}
      aria-label={label}
    >
      {a?.image_url ? <img src={a.image_url} alt="" className="size-full object-contain p-[12%] brightness-[0.3] dark:brightness-100" loading="lazy" draggable={false} /> : label.slice(0, 2).toUpperCase()}
      {badge && <span className="absolute right-0 bottom-0 rounded-tl-[3px] bg-foreground/80 px-1 text-[8px] leading-[1.5] font-bold text-background">{badge}</span>}
    </span>
  );
}

/** The ability's card: what it does, its numbers, its upgrades; `tier` picks out the one a point buys (0 = the unlock). */
export function AbilityCard({ ability, id, tier, note }: { ability: HeroAbility | undefined; id: number; tier?: number; note?: string | null }) {
  if (!ability) return <div className="px-3 py-2 text-sm">Ability #{id}</div>;
  const d = ability.details;
  const numbers = d ? Object.values(d.properties).map((p) => `${p.label} ${p.prefix ?? ""}${p.value}${p.postfix ?? ""}`) : [];
  return (
    <div className="w-72 max-w-[calc(100vw-2rem)] text-left text-sm">
      <div className="flex items-center gap-2 border-b border-white/15 px-3 py-2">
        <AbilityIcon id={id} abilities={new Map([[id, ability]])} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{ability.name}</p>
          <p className="text-[11px] opacity-70">
            {ability.kind === "ultimate" ? "Ultimate" : "Signature"}
            {tier !== undefined ? ` · this point: ${tierLabel(tier)}` : ""}
          </p>
        </div>
      </div>
      <div className="space-y-2 px-3 py-2">
        {d?.description && <p className="line-clamp-5 text-[12px] leading-snug opacity-90">{d.description}</p>}
        {numbers.length > 0 && <p className="text-[11px] opacity-70">{numbers.join(" · ")}</p>}
        {d && d.upgrades.length > 0 && (
          <ol className="space-y-1">
            {d.upgrades.map((lines, i) => {
              const t = i + 1;
              const picked = tier === t;
              return (
                <li key={i} className={cn("flex gap-2 rounded-sm px-1.5 py-0.5 text-[12px]", picked ? "bg-primary/25 font-medium ring-1 ring-primary/60" : tier !== undefined && "opacity-70")}>
                  <span className="w-10 shrink-0 text-[10px] font-semibold tracking-wide uppercase opacity-80">Tier {t}</span>
                  <span>{lines.length ? lines.map(upgradeLine).join(", ") : "—"}</span>
                </li>
              );
            })}
          </ol>
        )}
        {!d && <p className="text-[11px] opacity-70">No details yet.</p>}
        {note && <p className="border-t border-white/15 pt-1.5 text-[11px] opacity-80">{note}</p>}
      </div>
    </div>
  );
}

/** Wraps `children` in a tooltip showing the ability's card. */
export function AbilityTip({ id, abilities, tier, note, children, side = "top" }: { id: number; abilities: Map<number, HeroAbility>; tier?: number; note?: string | null; children: ReactNode; side?: "top" | "bottom" }) {
  return (
    <TooltipProvider delayDuration={120}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} className="p-0">
          <AbilityCard ability={abilities.get(id)} id={id} tier={tier} note={note} />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

