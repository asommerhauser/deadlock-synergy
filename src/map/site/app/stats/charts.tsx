import { useMemo, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { ChartContainer } from "../components/ui/chart";
import { clock, compact, TEAMS } from "./format";

const AXIS = { tickLine: false, axisLine: false, tickMargin: 6, tick: { fontSize: 11 } } as const;
const GRID = { vertical: false, strokeOpacity: 0.6 } as const;
const noConfig = {};

/** The tooltip box every chart uses. */
export function TipBox({ title, rows }: { title?: ReactNode; rows: { label: ReactNode; value: ReactNode; color?: string }[] }) {
  return (
    <div className="min-w-32 rounded-md border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-xl">
      {title && <div className="mb-1 font-medium">{title}</div>}
      <div className="grid gap-1">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {r.color && <span className="size-2 rounded-[2px]" style={{ background: r.color }} />}
              {r.label}
            </span>
            <span className="font-medium tabular-nums">{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The souls lead through a game: Hidden King's net worth minus Archmother's,
 * filled in whichever side's colour is ahead.
 */
export function LeadChart({ points, height = 220, names = [TEAMS[0].name, TEAMS[1].name] }: { points: { t: number; lead: number }[]; height?: number; /** What the two sides are called. */ names?: readonly [string, string] }) {
  const { off, max } = useMemo(() => {
    const vals = points.map((p) => p.lead);
    const hi = Math.max(0, ...vals);
    const lo = Math.min(0, ...vals);
    // A round number each way, so the axis reads the same above and below even.
    const peak = Math.max(hi, -lo, 1);
    const unit = 10 ** Math.floor(Math.log10(peak));
    const m = [1, 2, 3, 4, 6, 8, 10].find((n) => n * unit >= peak)! * unit;
    return { off: hi + -lo === 0 ? 0.5 : hi / (hi - lo), max: m };
  }, [points]);
  return (
    <ChartContainer config={noConfig} className="aspect-auto w-full" style={{ height }}>
      <AreaChart data={points} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
        <defs>
          <linearGradient id="lead-split" x1="0" y1="0" x2="0" y2="1">
            <stop offset={off} stopColor={TEAMS[0].color} stopOpacity={0.55} />
            <stop offset={off} stopColor={TEAMS[1].color} stopOpacity={0.55} />
          </linearGradient>
          <linearGradient id="lead-stroke" x1="0" y1="0" x2="0" y2="1">
            <stop offset={off} stopColor={TEAMS[0].color} />
            <stop offset={off} stopColor={TEAMS[1].color} />
          </linearGradient>
        </defs>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="t" {...AXIS} type="number" domain={[0, "dataMax"]} tickFormatter={clock} minTickGap={40} />
        <YAxis {...AXIS} width={44} domain={[-max, max]} ticks={[-max, -max / 2, 0, max / 2, max]} tickFormatter={(v: number) => compact(Math.abs(v))} />
        <ReferenceLine y={0} stroke="var(--border)" />
        <Tooltip
          cursor={{ stroke: "var(--border)" }}
          content={({ active, payload }) => {
            const p = payload?.[0]?.payload as { t: number; lead: number } | undefined;
            if (!active || !p) return null;
            const ahead = p.lead >= 0 ? 0 : 1;
            const side = TEAMS[ahead];
            return <TipBox title={clock(p.t)} rows={[{ label: `${names[ahead]} ahead by`, value: compact(Math.abs(p.lead)), color: side.color }]} />;
          }}
        />
        <Area type="monotone" dataKey="lead" stroke="url(#lead-stroke)" strokeWidth={2} fill="url(#lead-split)" isAnimationActive={false} baseValue={0} />
      </AreaChart>
    </ChartContainer>
  );
}

export interface Series {
  key: string;
  name: string;
  team: number;
  points: { t: number; v: number }[];
}

/** One line per player over the game, in their side's colour; `focus` dims the rest. */
export function LinesChart({
  series,
  focus,
  onFocus,
  format = (v: number) => compact(v),
  height = 260,
}: {
  series: Series[];
  focus?: string | null;
  onFocus?: (key: string | null) => void;
  format?: (v: number) => string;
  height?: number;
}) {
  const data = useMemo(() => {
    const byT = new Map<number, Record<string, number>>();
    for (const s of series)
      for (const p of s.points) {
        const row = byT.get(p.t) ?? { t: p.t };
        row[s.key] = p.v;
        byT.set(p.t, row);
      }
    return [...byT.values()].sort((a, b) => a.t! - b.t!);
  }, [series]);
  const names = new Map(series.map((s) => [s.key, s]));
  return (
    <ChartContainer config={noConfig} className="aspect-auto w-full" style={{ height }}>
      <LineChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 0 }} onMouseLeave={() => onFocus?.(null)}>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="t" {...AXIS} type="number" domain={[0, "dataMax"]} tickFormatter={clock} minTickGap={40} />
        <YAxis {...AXIS} width={44} tickFormatter={(v: number) => compact(v)} />
        <Tooltip
          cursor={{ stroke: "var(--border)" }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const rows = [...payload]
              .filter((p) => typeof p.value === "number")
              .sort((a, b) => Number(b.value) - Number(a.value))
              .map((p) => {
                const s = names.get(String(p.dataKey));
                return { label: s?.name ?? String(p.dataKey), value: format(Number(p.value)), color: TEAMS[s?.team === 1 ? 1 : 0].color };
              });
            return <TipBox title={clock(Number(label))} rows={rows} />;
          }}
        />
        {series.map((s) => {
          const dim = focus && focus !== s.key;
          return (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              stroke={TEAMS[s.team === 1 ? 1 : 0].color}
              strokeWidth={focus === s.key ? 3 : 1.5}
              strokeOpacity={dim ? 0.18 : 0.95}
              dot={false}
              connectNulls
              isAnimationActive={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
              onMouseEnter={() => onFocus?.(s.key)}
            />
          );
        })}
      </LineChart>
    </ChartContainer>
  );
}
