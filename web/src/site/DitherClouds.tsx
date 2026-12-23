import { useId } from 'react';

type Rgb = [number, number, number];

const PALETTES: Record<'dusk' | 'sky' | 'mist', [Rgb, Rgb]> = {
  // [background colour, cloud colour], 0..1
  dusk: [
    [0.29, 0.18, 0.82],
    [0.96, 0.53, 0.45],
  ],
  sky: [
    [0.965, 0.961, 0.949],
    [0.55, 0.63, 0.94],
  ],
  mist: [
    [0.11, 0.3, 0.95],
    [0.86, 0.9, 1],
  ],
};

/**
 * Stippled, dithered clouds drawn with SVG filters: large soft noise for the cloud shapes plus fine
 * grain, thresholded to two colours. No image files, scales to any size.
 */
export function DitherClouds({
  palette = 'dusk',
  seed = 4,
  density = 0.5,
  className = '',
}: {
  palette?: keyof typeof PALETTES;
  seed?: number;
  /** 0..1: how much of the area is cloud. */
  density?: number;
  className?: string;
}) {
  const id = `dither-${useId().replace(/:/g, '')}`;
  const [[r0, g0, b0], [r1, g1, b1]] = PALETTES[palette];
  // Noise is ~0.5 ± 0.1, so stretch it hard; density shifts the threshold.
  const offset = -1.3 + (density - 0.5) * 1.4;
  return (
    <svg className={`s-dither ${className}`} aria-hidden="true" preserveAspectRatio="none">
      <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.0035 0.006" numOctaves="5" seed={seed} />
        {/* turbulence has partial alpha; make it opaque so the maths below sees the full value */}
        <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1" result="clouds" />
        <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="1" seed={seed + 7} />
        <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1" result="grain" />
        <feComposite
          in="clouds"
          in2="grain"
          operator="arithmetic"
          k1="0"
          k2="3"
          k3="0.6"
          k4={offset}
          result="mixed"
        />
        <feColorMatrix
          in="mixed"
          type="matrix"
          values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1"
        />
        <feComponentTransfer>
          <feFuncR type="discrete" tableValues="0 1" />
          <feFuncG type="discrete" tableValues="0 1" />
          <feFuncB type="discrete" tableValues="0 1" />
        </feComponentTransfer>
        <feColorMatrix
          type="matrix"
          values={`${r1 - r0} 0 0 0 ${r0}  0 ${g1 - g0} 0 0 ${g0}  0 0 ${b1 - b0} 0 ${b0}  0 0 0 0 1`}
        />
      </filter>
      <rect width="100%" height="100%" filter={`url(#${id})`} />
    </svg>
  );
}
