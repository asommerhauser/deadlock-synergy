import { LANES, SEER_PARTS, laneName, seerFull, seerOver, seerText, timeUpEach, timeUpShare, type GsTeam, type MapStats, type SeerPart } from "@dsm/shared";
import { useState } from "react";
import { compact } from "../stats/format";
import { HeadPanelBody, HeadRow, type HeadSide } from "../stats/HeadRows";
import { Panel } from "../tiles";
import { clockText } from "./state";

// What a match's map says of the two sides, head to head: SEER, lane priority and how long farm stood. On a game's own page they are
// rows of its team stats (stats/TeamStats.tsx), from its map summary (MatchReplay.tsx), so none of it needs
// the map open; the map's Farm view has the two in a panel of their own, up to the clock (Farm.tsx). The waves
// each side dropped are a menu on the map itself (DroppedWaves.tsx).

type Farm = NonNullable<MapStats["farm"]>;

const PART_NAME: Record<SeerPart, string> = { waves: "Waves", camp1: "Small camps", camp2: "Medium camps", camp3: "Large camps", sinner: "Sinner's Sacrifice", crate: "Crates", tough_crate: "Heavy crates" };
const laneColor = (lane: number) => LANES.find((l) => l.id === lane)?.color ?? "var(--muted-foreground)";
const share = (part: number | null) => (part === null ? "—" : `${Math.round(part * 100)}%`);
const whole = (n: number) => compact(Math.round(n));

export function HeadToHead({ farm, sides }: { farm: Farm; sides: readonly [HeadSide, HeadSide] }) {
  return (
    <Panel className="overflow-hidden">
      <HeadPanelBody sides={sides}>
        <SeerRow farm={farm} />
        <PriorityRow farm={farm} />
        <TimeUpRows farm={farm} />
      </HeadPanelBody>
    </Panel>
  );
}

/** SEER for each side; it opens to each part of the farm, where switching parts off leaves the rest's own ratio in the row over them. */
export function SeerRow({ farm: { seer } }: { farm: Farm }) {
  const full = [seerFull(seer, 0), seerFull(seer, 1)] as const;
  const of = (s: { souls: number; available: number }) => `${whole(s.souls)} of ${whole(s.available)}`;
  const long = (s: { souls: number; available: number }) => `${whole(s.souls)} souls earned, ${whole(s.available)} there to farm`;
  return (
    <HeadRow
      label="SEER"
      title="Soul Extraction Efficiency Rating: every soul a side earned, over the farm there was on its own half of the map and in the enemy's waves. There to farm: every camp, vault and crate taken the moment it is up, all match, and every enemy trooper last hit with its orb caught. Each part's own number is souls from that part over what that part held."
      values={[full[0].ratio, full[1].ratio]}
      text={seerText}
      bar="each"
      notes={[of(full[0]), of(full[1])]}
      titles={[long(full[0]), long(full[1])]}
      more={<SeerParts seer={seer} />}
    />
  );
}

function SeerParts({ seer }: { seer: Farm["seer"] }) {
  const [parts, setParts] = useState<readonly SeerPart[]>(SEER_PARTS);
  const toggle = (part: SeerPart) => setParts(parts.includes(part) ? parts.filter((p) => p !== part) : SEER_PARTS.filter((p) => p === part || parts.includes(p)));
  const all = parts.length === SEER_PARTS.length;
  return (
    <div className="border-b border-border/50 bg-muted/20 px-4">
      <HeadRow
        label={
          <button type="button" className="font-medium text-foreground hover:underline" title={all ? "Leave every part out" : "Every part"} onClick={() => setParts(all ? [] : SEER_PARTS)}>
            {all ? "Farm alone" : "Farm picked"}
          </button>
        }
        values={[seerOver(seer, 0, parts).ratio, seerOver(seer, 1, parts).ratio]}
        text={seerText}
      />
      {SEER_PARTS.map((part) => {
        const on = parts.includes(part);
        const cell = (team: GsTeam) => seer.parts[part][team];
        const ratio = (team: GsTeam) => (cell(team).available ? (cell(team).taken + cell(team).stolen) / cell(team).available : null);
        const title = (team: GsTeam) => {
          const c = cell(team);
          return `${whole(c.taken)} souls from their own half${c.stolen ? ` + ${whole(c.stolen)} from the other` : ""}, ${whole(c.available)} there to farm`;
        };
        return (
          <HeadRow
            key={part}
            className={on ? undefined : "opacity-40"}
            label={
              <label className="flex w-36 cursor-pointer items-center gap-2">
                <input type="checkbox" checked={on} onChange={() => toggle(part)} className="accent-foreground" />
                {PART_NAME[part]}
              </label>
            }
            values={[ratio(0), ratio(1)]}
            text={seerText}
            titles={[title(0), title(1)]}
          />
        );
      })}
    </div>
  );
}

const UP_ROWS = [
  ["camp1", "Small camps up"],
  ["camp2", "Medium camps up"],
  ["camp3", "Large camps up"],
  ["tough_crate", "Heavy crates up"],
] as const;

/** How long the camps of each size and the heavy crates on each side's own half stood before they were taken. Nothing for stats kept before it was worked out. */
export function TimeUpRows({ farm: { up } }: { farm: Farm }) {
  if (!up) return null;
  return UP_ROWS.map(([kind, label]) => {
    const sides = up[kind];
    const values = [timeUpEach(sides[0]), timeUpEach(sides[1])] as const;
    if (values[0] === null && values[1] === null) return null;
    const of = (side: GsTeam) => (sides[side].most ? `up ${share(timeUpShare(sides[side]))} of the time` : null);
    return (
      <HeadRow
        key={kind}
        label={label}
        title="How long one stood on average each time it came up on the side's own half, whoever took it. One still up at the end counts for as long as it had stood"
        values={values}
        text={(v) => (v === null ? "—" : clockText(v))}
        notes={[of(0), of(1)]}
        better={-1}
      />
    );
  });
}

/** How much of the lane time each side had pushed; it opens to each lane. */
export function PriorityRow({ farm: { priority } }: { farm: Farm }) {
  return (
    <HeadRow
      label="Priority"
      title="Share of the match each side's waves were pushed past the middle of the lane, into the other half"
      values={priority.share}
      text={share}
      bar="split"
      more={
        <div className="border-b border-border/50 bg-muted/20 px-4">
          {priority.lanes.map((l) => {
            const all = l.seconds[0] + l.seconds[1] || 1;
            const pushed = (side: 0 | 1) => `${clockText(l.seconds[side])} pushed past the middle`;
            return (
              <HeadRow
                key={l.lane}
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: laneColor(l.lane) }} />
                    {laneName(l.lane) ?? `Lane ${l.lane}`}
                  </span>
                }
                values={[l.seconds[0] / all, l.seconds[1] / all]}
                text={share}
                titles={[pushed(0), pushed(1)]}
              />
            );
          })}
        </div>
      }
    />
  );
}
