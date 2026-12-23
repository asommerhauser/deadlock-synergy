import { METRIC_BY_KEY, type MetricFormat } from "@dsm/shared";

// Formatting shared by the map's parts.

const int = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const MINUS = "−";

/** A metric value as its format says; "—" when missing. */
export function formatValue(format: MetricFormat, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  switch (format) {
    case "int":
      return int.format(v);
    case "dec1":
      return v.toFixed(1);
    case "dec2":
      return v.toFixed(2);
    case "pct":
      return `${(v * 100).toFixed(v * 100 >= 99.95 || v === 0 ? 0 : 1)}%`;
    case "index": {
      const d = Math.round((v - 1) * 100);
      return `${d < 0 ? MINUS : d > 0 ? "+" : "±"}${Math.abs(d)}%`;
    }
    case "signed": {
      // Rounded first, so a tiny negative reads ±0.0 rather than −0.0.
      const r = Math.round(v * 10) / 10;
      return `${r < 0 ? MINUS : r > 0 ? "+" : "±"}${Math.abs(r).toFixed(1)}`;
    }
    case "signed_int":
      return `${v < 0 ? MINUS : v > 0 ? "+" : "±"}${int.format(Math.abs(v))}`;
  }
}

export const formatMetric = (key: string, v: number | null | undefined) =>
  formatValue(METRIC_BY_KEY.get(key)?.format ?? "int", v);

/** 12,345 -> 12.3k, 1,234,567 -> 1.23M. For tight spaces. */
export function compact(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return int.format(v);
}

/**
 * Deadlock's two sides as the bot names them, with the colour each wears
 * everywhere. `title` is the game's own wordmark for the side (deadlock-api
 * assets, images/hud/core/team{1,2}_patron_logo, trimmed into public/teams),
 * white on transparent so TeamTitle can tint it.
 */
export const TEAMS = [
  {
    name: "Hidden King",
    short: "HK",
    title: "/teams/hidden-king.webp",
    titleAspect: "503 / 160",
    color: "var(--chart-4)",
    text: "text-chart-4",
    bg: "bg-chart-4",
    soft: "bg-chart-4/15",
    border: "border-chart-4/40",
    solid: "border-chart-4",
    ring: "ring-chart-4/40",
  },
  {
    name: "Archmother",
    short: "AM",
    title: "/teams/archmother.webp",
    titleAspect: "552 / 160",
    color: "var(--chart-2)",
    text: "text-chart-2",
    bg: "bg-chart-2",
    soft: "bg-chart-2/15",
    border: "border-chart-2/40",
    solid: "border-chart-2",
    ring: "ring-chart-2/40",
  },
] as const;

export type Team = (typeof TEAMS)[number];

/** mm:ss from seconds into the game. */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

