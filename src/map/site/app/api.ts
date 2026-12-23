import { useEffect, useState } from "react";
import type { AirNorms } from "@dsm/shared";
import { airNorms } from "../../norms";

// In the site's place: the only answer of its API that the map asks for here is what AIR is measured against.

export function useApi<T>(path: string | null): { data: T | undefined; error: string | null } {
  const [data, setData] = useState<T>();
  useEffect(() => {
    setData(undefined);
    const norms = path?.match(/^\/game-states\/(\d+)\/norms\?length=([\d.]+)$/);
    if (!norms) return;
    let live = true;
    // Not signed in, or a match the site doesn't have: AIR stays blank.
    airNorms(Number(norms[1]), Number(norms[2])).then((n: AirNorms | null) => live && setData({ norms: n } as T), () => undefined);
    return () => {
      live = false;
    };
  }, [path]);
  return { data, error: null };
}
