import { useEffect, useState } from "react";
import { assets } from "../../../../app/backend";
import { cn } from "../../lib/utils";

// Hero names and portraits, from the app's own copy of deadlock-api's.

export interface Hero {
  id: number;
  name: string;
  small_url: string | null;
}

async function loadHeroes(): Promise<Map<number, Hero>> {
  const { heroes } = await assets();
  return new Map(heroes.map((h) => [h.id, { id: h.id, name: h.name, small_url: h.images.icon_image_small_webp ?? null }]));
}

/** Hero id -> hero; an empty map until loaded (names fall back to "Hero #id"). */
export function useHeroes(): Map<number, Hero> {
  const [heroes, setHeroes] = useState<Map<number, Hero>>(() => new Map());
  useEffect(() => {
    let live = true;
    loadHeroes().then((m) => live && setHeroes(m), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return heroes;
}

export const heroName = (heroes: Map<number, Hero>, id: number | null | undefined) =>
  id === null || id === undefined ? "—" : (heroes.get(id)?.name ?? `Hero #${id}`);

const SIZES = { xs: "size-5 text-[8px]", sm: "size-7 text-[10px]", md: "size-9 text-xs", lg: "size-14 text-sm", xl: "size-20 text-base" } as const;

/** A hero portrait, square with tight corners; initials when the portrait isn't here yet. */
export function HeroIcon({
  id,
  heroes,
  size = "sm",
  className,
  title,
}: {
  id: number | null | undefined;
  heroes: Map<number, Hero>;
  size?: keyof typeof SIZES;
  className?: string;
  title?: string;
}) {
  const hero = id === null || id === undefined ? undefined : heroes.get(id);
  const name = heroName(heroes, id);
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted font-semibold text-muted-foreground", SIZES[size], className)}
      title={title ?? name}
      aria-label={name}
    >
      {hero?.small_url ? (
        <img src={hero.small_url} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        name
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0])
          .join("")
      )}
    </span>
  );
}
