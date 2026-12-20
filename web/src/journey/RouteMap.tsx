import { useEffect, useRef, useState } from 'react';
import type { RouteResponse } from '@fogmode/core';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { lineBounds, routePins, styleUrl } from './routegeo';

/** MapLibre map of one train's route on Amazon Location tiles. Loaded only when opened. */
export function RouteMap({
  route,
  boardAt,
  alightAt,
  apiKey,
}: {
  route: RouteResponse;
  boardAt: string;
  alightAt: string;
  apiKey: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const coords = route.geometry?.geometry.coordinates ?? [];
    const bounds = lineBounds(coords);
    if (!box.current || !bounds) return;
    let map: import('maplibre-gl').Map | undefined;
    let gone = false;
    void (async () => {
      const maplibre = await import('maplibre-gl');
      await import('maplibre-gl/dist/maplibre-gl.css');
      // Vite pre-bundles MapLibre, so its default worker path (next to the library file) does not exist;
      // point it at the real, self-contained worker file instead.
      maplibre.setWorkerUrl(workerUrl);
      if (gone || !box.current) return;
      map = new maplibre.Map({
        container: box.current,
        style: styleUrl(apiKey),
        bounds,
        fitBoundsOptions: { padding: 32 },
        attributionControl: { compact: true },
      });
      map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
      map.on('error', (e) => setError(e.error?.message ?? 'Map failed to load'));
      map.on('load', () => {
        map!.addSource('route', { type: 'geojson', data: route.geometry! });
        map!.addLayer({
          id: 'route-line',
          type: 'line',
          source: 'route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#1b4f8a', 'line-width': 4 },
        });
        for (const p of routePins(route, boardAt, alightAt)) {
          const el = document.createElement('div');
          el.className = `rm-pin rm-${p.role}`;
          el.title = `${p.role === 'board' ? 'Board at' : 'Get off at'} ${p.name}`;
          new maplibre.Marker({ element: el })
            .setLngLat([p.lng, p.lat])
            .setPopup(new maplibre.Popup({ offset: 12 }).setText(el.title))
            .addTo(map!);
        }
      });
    })().catch((e) => setError((e as Error).message));
    return () => {
      gone = true;
      map?.remove();
    };
  }, [route, boardAt, alightAt, apiKey]);

  if (!route.geometry)
    return <p className="muted small">No route shape available for {route.trainNo}.</p>;
  return (
    <div className="rm">
      <div
        ref={box}
        className="rm-map"
        role="img"
        aria-label={`Map of train ${route.trainNo}'s route; board and get-off stations marked`}
      />
      {error && (
        <p role="alert" className="error small">
          Map: {error}
        </p>
      )}
      <p className="muted small">
        Route shape from RailRadar. Map © Amazon Location Service and its data providers.
      </p>
    </div>
  );
}
