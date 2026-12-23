import { METRIC_BY_KEY, type AirRun, type GsStat } from "@dsm/shared";
import { useMemo, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { formatMetric, formatValue } from "../stats/format";
import { innateTotals, ItemButton, useAbilities, useItemDetails } from "../stats/hero-builds/ItemCard";
import { AbilityIcon, AbilityTip } from "../stats/hero-builds/SkillOrder";
import { ItemIcon, itemName, SLOT_META, SLOTS, souls, useItems } from "../stats/items";
import { Panel, PanelHeader } from "../tiles";
import { heldAt, itemNote, worth } from "./build";
import { clockOf, clockText, statAt, type MapPlayer, type MapState } from "./state";

// A player's build at a moment of the match: what they hold by shop slot, what is imbued on what, their abilities
// point by point, what their items add up to, and every purchase in order with what became of it.

export function PlayerBuild({ state, player: p, tick, run }: { state: MapState; player: MapPlayer; tick: number; run: AirRun }) {
  const items = useItems();
  const abilities = useAbilities();
  const details = useItemDetails();
  const held = heldAt(p, tick);
  const ids = held.map((i) => i[2]);
  const totals = useMemo(() => innateTotals(ids, details), [ids.join(), details]);
  const at = (t: number) => clockText(clockOf(state, t));
  const imbued = (item: number) => p.imbues.filter((i) => i[1] === item && i[0] <= tick).at(-1)?.[2];
  const skills = p.skills.filter((s) => s[0] <= tick && abilities.has(s[1]));
  // The hero's four, in the shop's order, points or not yet.
  const four = [...abilities.values()].filter((a) => a.hero_id === p.hero_id);
  const bought = p.items.filter((i) => i[0] <= tick);
  const post = run.post(tick)[p.slot];
  const air = run.at(tick)?.[p.slot];
  const stat = (key: GsStat) => statAt(state, p, key, tick);
  const whole = (v: number) => formatValue("int", v);

  return (
    <Panel>
      <PanelHeader title="Build" sub={`at ${at(tick)} · ${souls(worth(held, items))} in items · ${whole(stat("unspent"))} unspent`} />
      <div className="grid gap-x-8 gap-y-6 px-5 pb-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          {SLOTS.map((slot) => {
            const of = held.filter((i) => items.get(i[2])?.slot === slot);
            return (
              <section key={slot}>
                <h3 className="mb-1.5 flex items-baseline justify-between text-xs font-medium" style={{ color: SLOT_META[slot].var }}>
                  {SLOT_META[slot].label}
                  <span className="text-muted-foreground tabular-nums">{souls(worth(of, items))}</span>
                </h3>
                <ul className="flex min-h-9 flex-wrap gap-x-2 gap-y-2">
                  {of.map((i) => {
                    const on = imbued(i[2]);
                    return (
                      <li key={i[2]} className="flex flex-col items-center gap-0.5">
                        <span className="relative">
                          <ItemButton id={i[2]} items={items} size="md" />
                          {on !== undefined && abilities.has(on) && (
                            <span className="pointer-events-none absolute -top-1.5 -right-1.5" title={`On ${abilities.get(on)!.name}`}>
                              <AbilityIcon id={on} abilities={abilities} size="sm" className="size-4 rounded-full ring-2 ring-card" />
                            </span>
                          )}
                        </span>
                        <span className="text-[10px] text-muted-foreground tabular-nums">{at(i[0])}</span>
                      </li>
                    );
                  })}
                  {!of.length && <li className="self-center text-xs text-muted-foreground">None</li>}
                </ul>
              </section>
            );
          })}
        </div>

        <div className="flex flex-col gap-5">
          <Part title="Abilities">
            <ul className="grid grid-cols-4 gap-2">
              {four.map((a) => {
                const points = skills.filter((s) => s[1] === a.id);
                const tier = Math.max(-1, ...points.map((s) => s[2]));
                return (
                  <li key={a.id} className={cn("flex flex-col items-center gap-1.5", tier < 0 && "opacity-35")}>
                    <AbilityTip id={a.id} abilities={abilities} note={points.map((s) => `${s[2] ? `T${s[2]}` : "Unlock"} ${at(s[0])}`).join(" · ") || null}>
                      <span>
                        <AbilityIcon id={a.id} abilities={abilities} />
                      </span>
                    </AbilityTip>
                    <span className="flex gap-0.5" aria-label={tier < 0 ? "Locked" : `Tier ${tier}`}>
                      {[1, 2, 3].map((n) => (
                        <span key={n} className={cn("h-1 w-2.5 rounded-full", n <= tier ? "bg-foreground" : "bg-muted-foreground/30")} />
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Part>
          {skills.length > 0 && (
            <Part title="Points in order">
              <ol className="flex flex-wrap gap-x-1 gap-y-1.5">
                {skills.map((s) => (
                  <li key={`${s[1]}-${s[2]}`} className="flex w-8 flex-col items-center gap-0.5">
                    <AbilityTip id={s[1]} abilities={abilities} tier={s[2]} note={at(s[0])}>
                      <span>
                        <AbilityIcon id={s[1]} abilities={abilities} size="sm" badge={s[2] ? `+${s[2]}` : "U"} />
                      </span>
                    </AbilityTip>
                    <span className="text-[9px] text-muted-foreground tabular-nums">{at(s[0])}</span>
                  </li>
                ))}
              </ol>
            </Part>
          )}
          <Part title="Player">
            <Pairs
              rows={[
                ["Level", whole(stat("level"))],
                ["Max health", whole(stat("max_hp"))],
                ...(post ? ([["Weapon power", `+${whole(post.weapon_power)}%`], ["Spirit power", whole(post.spirit_power)]] as [string, string][]) : []),
                ...(air ? (["air", "rating_vs_team", "fight_plus", "farm_plus", "alive_plus", "efficiency"] as const).map((key): [string, string] => [METRIC_BY_KEY.get(key)!.label, formatMetric(key, air[key])]) : []),
              ]}
            />
          </Part>
          {totals.length > 0 && (
            <Part title="From items">
              <Pairs rows={totals.map((t) => [t.label, t.text])} />
            </Part>
          )}
        </div>

        <Part title="Purchases">
          <ol className="max-h-[26rem] overflow-y-auto text-xs tabular-nums">
            {bought.map((i) => {
              const gone = i[1] !== null && i[1] <= tick;
              return (
                <li key={`${i[0]}-${i[2]}`} className="grid grid-cols-[2.5rem_1.25rem_minmax(0,1fr)_auto] items-center gap-2 border-b border-border/50 py-1 last:border-b-0" title={itemNote(state, i, items, tick)}>
                  <span className="text-right text-muted-foreground">{at(i[0])}</span>
                  <ItemIcon id={i[2]} items={items} size="xs" tip={false} dim={gone} />
                  <span className={cn("truncate", gone && "text-muted-foreground")}>
                    {itemName(items, i[2])}
                    {gone && <span className="text-[11px]"> → {i[3] ? itemName(items, i[3]) : "sold"}</span>}
                  </span>
                  <span className="text-muted-foreground">{souls(items.get(i[2])?.cost)}</span>
                </li>
              );
            })}
            {!bought.length && <li className="text-muted-foreground">Nothing yet</li>}
          </ol>
        </Part>
      </div>
    </Panel>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Pairs({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-5 text-xs tabular-nums">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-2 border-b border-border/50 py-1">
          <dt className="truncate text-muted-foreground" title={label}>
            {label}
          </dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
