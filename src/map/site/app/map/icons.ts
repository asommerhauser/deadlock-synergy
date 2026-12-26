// The game's own minimap and HUD marks (public/maps/icons), ready to stamp on the map's canvas: tinted
// where the game tints them, with an edge in the page colour so they read on top of anything.

export const mapIcon = (name: MapIconName) => `/maps/icons/${name}`;

export const MAP_ICONS = [
  "camp1.svg",
  "camp2.svg",
  "camp3.svg",
  "vault.svg",
  "heavy-crate.svg",
  "mid-boss.webp",
  "rejuv.webp",
  "urn.webp",
  "rift.webp",
  "guardian.webp",
  "walker.webp",
  "patron-0.webp",
  "patron-1.webp",
  "buff-gun.webp",
  "buff-casting.webp",
  "buff-survival.webp",
  "buff-movement.webp",
  "soul.webp",
] as const;
export type MapIconName = (typeof MAP_ICONS)[number];

/** The bridge buffs, by the game's own name. */
export const BUFFS: Record<string, { name: string; icon: MapIconName }> = {
  gun: { name: "Weapon buff", icon: "buff-gun.webp" },
  casting: { name: "Spirit buff", icon: "buff-casting.webp" },
  survival: { name: "Survival buff", icon: "buff-survival.webp" },
  movement: { name: "Movement buff", icon: "buff-movement.webp" },
};

/** Side of a stamp's picture and the room left around it for the edge, in its own pixels. */
const SIZE = 96;
const PAD = 8;

/** One canvas's icons. `stamp` answers null until the picture has loaded; `clear` drops the tints (the theme changed). */
export function iconSet() {
  const images = new Map<string, HTMLImageElement>();
  const stamps = new Map<string, HTMLCanvasElement>();

  const layer = (img: CanvasImageSource, color: string | null) => {
    const c = document.createElement("canvas");
    c.width = c.height = SIZE + PAD * 2;
    const g = c.getContext("2d")!;
    g.drawImage(img, PAD, PAD, SIZE, SIZE);
    if (color) {
      g.globalCompositeOperation = "source-in";
      g.fillStyle = color;
      g.fillRect(0, 0, c.width, c.height);
    }
    return c;
  };

  return {
    clear: () => stamps.clear(),
    stamp(name: MapIconName, color: string | null, edge: string): HTMLCanvasElement | null {
      const key = `${name}|${color}`;
      const had = stamps.get(key);
      if (had) return had;
      let img = images.get(name);
      if (!img) {
        img = new Image();
        img.src = mapIcon(name);
        images.set(name, img);
      }
      if (!img.complete || !img.naturalWidth) return null;
      const out = document.createElement("canvas");
      out.width = out.height = SIZE + PAD * 2;
      const g = out.getContext("2d")!;
      const shade = layer(img, edge);
      for (let i = 0; i < 12; i++) g.drawImage(shade, Math.cos((i * Math.PI) / 6) * 6, Math.sin((i * Math.PI) / 6) * 6);
      g.drawImage(color ? layer(img, color) : layer(img, null), 0, 0);
      stamps.set(key, out);
      return out;
    },
    /** How much bigger a stamp is drawn than the picture inside it. */
    scale: (SIZE + PAD * 2) / SIZE,
  };
}
