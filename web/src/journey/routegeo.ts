import type { RouteResponse } from '@fogmode/core';

/**
 * OpenFreeMap vector style for MapLibre (Phase 1.3): free, no API key, no usage limits; OpenStreetMap data.
 * Styles: liberty, bright, positron.
 */
export function styleUrl(style: 'liberty' | 'bright' | 'positron' = 'liberty'): string {
  return `https://tiles.openfreemap.org/styles/${style}`;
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
