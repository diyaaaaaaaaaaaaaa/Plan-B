import { describe, expect, it } from 'vitest';
import type { RouteResponse } from '@fogmode/core';
import { lineBounds, routePins, styleUrl } from './routemap';

describe('route map helpers', () => {
  it('builds the Amazon Location style URL for Mumbai', () => {
    expect(styleUrl('v1.public.abc')).toBe(
      'https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Standard/descriptor?key=v1.public.abc',
    );
  });
  it('fits the whole line', () => {
    expect(
      lineBounds([
        [77.2, 28.6],
        [80.9, 26.8],
        [79.0, 27.5],
      ]),
    ).toEqual([
      [77.2, 26.8],
      [80.9, 28.6],
    ]);
    expect(lineBounds([])).toBeNull();
  });
  it('pins only stations that have coordinates', () => {
    const r: RouteResponse = {
      trainNo: '12420',
      geometry: null,
      stops: [
        { code: 'NDLS', name: 'New Delhi', lat: 28.64, lng: 77.22 },
        { code: 'CNB', name: 'Kanpur Central' },
        { code: 'LKO', name: 'Lucknow Charbagh', lat: 26.83, lng: 80.92 },
      ],
    };
    expect(routePins(r, 'NDLS', 'LKO').map((p) => [p.role, p.name])).toEqual([
      ['board', 'New Delhi'],
      ['alight', 'Lucknow Charbagh'],
    ]);
    expect(routePins(r, 'CNB', 'LKO').map((p) => p.role)).toEqual(['alight']);
  });
});
