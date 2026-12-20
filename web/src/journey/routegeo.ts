import type { RouteResponse } from '@fogmode/core';

export const MAP_REGION = 'ap-south-1';

/** Amazon Location Maps (v2) style descriptor for MapLibre; the API key is browser-side by design. */
export function styleUrl(apiKey: string, style = 'Standard', region = MAP_REGION): string {
  return `https://maps.geo.${region}.amazonaws.com/v2/styles/${style}/descriptor?key=${encodeURIComponent(apiKey)}`;
}

/** [[west, south], [east, north]] around a line, or null for an empty line. */
export function lineBounds(
  coords: [number, number][],
): [[number, number], [number, number]] | null {
  if (coords.length === 0) return null;
  let [w, s] = coords[0]!;
  let [e, n] = coords[0]!;
  for (const [lng, lat] of coords) {
    w = Math.min(w, lng);
    e = Math.max(e, lng);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

export interface Pin {
  role: 'board' | 'alight';
  name: string;
  lng: number;
  lat: number;
}

/** Boarding and alighting stations that have coordinates; nothing is placed where the data has none. */
export function routePins(r: RouteResponse, boardAt: string, alightAt: string): Pin[] {
  const pin = (role: Pin['role'], code: string): Pin[] => {
    const s = r.stops.find((x) => x.code === code);
    return s && s.lat !== undefined && s.lng !== undefined
      ? [{ role, name: s.name, lng: s.lng, lat: s.lat }]
      : [];
  };
  return [...pin('board', boardAt), ...pin('alight', alightAt)];
}
