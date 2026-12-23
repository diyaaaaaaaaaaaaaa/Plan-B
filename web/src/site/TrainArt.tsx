import { Mascot } from '../Mascot';

// Line-art railway pieces in the same style as Dhundhu: ink outlines, white fills, one accent stripe.
const INK = '#262422';
const PAPER = '#fffdf8';
const BLUE = '#1462ff';
const CORAL = '#ff6a4d';
const BOARD = '#ffd23f';

const line = {
  fill: 'none',
  stroke: INK,
  strokeWidth: 3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

/** Electric locomotive facing right (pantograph on the roof). 142 × 70. */
function Loco({ stripe }: { stripe: string }) {
  return (
    <g {...line}>
      <path d="M26 14 L37 3 L48 14 M31 3 H43" strokeWidth={2.4} />
      <path d="M0 14 H104 Q132 14 140 40 V58 H0 Z" fill={PAPER} />
      <path d="M109 21 H121 Q129 23 132 36 H109 Z" fill="#eaf1ff" />
      <rect x="14" y="22" width="16" height="11" rx="3" />
      <rect x="40" y="22" width="16" height="11" rx="3" />
      <rect x="66" y="22" width="16" height="11" rx="3" />
      <path d="M2 45 H139" stroke={stripe} strokeWidth={4.5} />
      <circle cx="135" cy="51" r="2.6" fill="#ffc247" stroke="none" />
      <circle cx="20" cy="64" r="6" fill={PAPER} />
      <circle cx="38" cy="64" r="6" fill={PAPER} />
      <circle cx="100" cy="64" r="6" fill={PAPER} />
      <circle cx="118" cy="64" r="6" fill={PAPER} />
    </g>
  );
}

/** Passenger coach. 150 × 70. */
function Coach({ stripe }: { stripe: string }) {
  return (
    <g {...line}>
      <rect x="0" y="14" width="146" height="44" rx="8" fill={PAPER} />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={12 + i * 21} y="22" width="13" height="11" rx="2.5" />
      ))}
      <rect x="122" y="21" width="13" height="30" rx="2.5" />
      <path d="M2 45 H120 M137 45 H144" stroke={stripe} strokeWidth={4.5} />
      <path d="M146 50 H154" strokeWidth={2.4} />
      <circle cx="18" cy="64" r="6" fill={PAPER} />
      <circle cx="34" cy="64" r="6" fill={PAPER} />
      <circle cx="112" cy="64" r="6" fill={PAPER} />
      <circle cx="128" cy="64" r="6" fill={PAPER} />
    </g>
  );
}

/** Two coaches and a locomotive, facing right. 450 × 70. */
export function Train({ stripe = BLUE, coaches = 2 }: { stripe?: string; coaches?: number }) {
  return (
    <g>
      {Array.from({ length: coaches }, (_, i) => (
        <g key={i} transform={`translate(${i * 154} 0)`}>
          <Coach stripe={stripe} />
        </g>
      ))}
      <g transform={`translate(${coaches * 154} 0)`}>
        <Loco stripe={stripe} />
      </g>
    </g>
  );
}

/** Two rails with sleepers, `width` long, rails at y = 0. */
function Track({ width, y }: { width: number; y: number }) {
  const sleepers = Array.from({ length: Math.ceil(width / 18) }, (_, i) => i * 18 + 4);
  return (
    <g {...line} strokeWidth={2.2} transform={`translate(0 ${y})`}>
      <path d={sleepers.map((x) => `M${x} 2 v8`).join(' ')} opacity={0.45} />
      <path d={`M0 0 H${width} M0 6 H${width}`} />
    </g>
  );
}

/** Yellow Indian station name board on two posts. 170 × 120. */
function StationBoard() {
  return (
    <g>
      <g {...line}>
        <path d="M22 62 V120 M148 62 V120" strokeWidth={3.4} />
        <rect x="0" y="0" width="170" height="64" rx="5" fill={BOARD} />
      </g>
      <text
        x="85"
        y="27"
        textAnchor="middle"
        fontSize="21"
        fontWeight="700"
        fill={INK}
        fontFamily="'Noto Sans Devanagari', 'Mangal', system-ui, sans-serif"
      >
        नई दिल्ली
      </text>
      <text
        x="85"
        y="52"
        textAnchor="middle"
        fontSize="17"
        fontWeight="800"
        letterSpacing="1.5"
        fill={INK}
        fontFamily="'Inter Tight Variable', system-ui, sans-serif"
      >
        NEW DELHI
      </text>
    </g>
  );
}

/** Wavy fog lines drifting past the late train. */
function Fog() {
  return (
    <g className="ts-fog" {...line} strokeWidth={2.4} stroke="#b9b2a8">
      <path d="M10 150 q20 -10 40 0 t40 0 t40 0" />
      <path d="M60 182 q20 -10 40 0 t40 0 t40 0 t40 0" />
      <path d="M0 236 q20 -10 40 0 t40 0 t40 0" />
      <path d="M150 120 q20 -10 40 0 t40 0" />
    </g>
  );
}

/**
 * The whole story in one picture: the late first train in the fog, the change station with its
 * yellow board, Dhundhu on the platform, and the connecting train about to leave.
 */
export function StationScene() {
  return (
    <figure
      className="ts-scene"
      aria-label="Illustration: a late train arriving at New Delhi while the connecting train waits to leave"
    >
      <div className="ts-stage">
        <svg viewBox="0 0 1200 300" role="img" aria-hidden="true">
          <Fog />
          {/* platform between the tracks */}
          <g {...line}>
            <path d="M470 178 H1196 V200 H470 Z" fill="#efece7" />
            <path d="M470 182 H1196" stroke={BOARD} strokeWidth={3} />
          </g>
          <Track width={1200} y={171} />
          <Track width={1200} y={271} />
          <g transform="translate(466 58)">
            <StationBoard />
          </g>
          {/* connecting train, waiting at the platform */}
          <g transform="translate(742 101)" className="ts-waiting">
            <Train stripe={BLUE} />
          </g>
          {/* first train, late, coming through the fog */}
          <g transform="translate(20 201)" className="ts-arriving">
            <Train stripe={CORAL} />
          </g>
        </svg>
        <span className="ts-owl">
          <Mascot mood="frustrated" size={84} />
        </span>
        <span className="ts-tag ts-tag-late" style={{ left: '6%', top: '56%' }}>
          <b>12006</b> running 52 min late
        </span>
        <span className="ts-tag ts-tag-wait" style={{ left: '70%', top: '20%' }}>
          <b>15128</b> leaves 11:35
        </span>
        <span className="ts-tag ts-tag-gap" style={{ left: '52%', top: '80%' }}>
          Change at <b>NDLS</b> · 28 min to make it
        </span>
      </div>
    </figure>
  );
}

/** Thin track along the top of the search card with a little train running across. */
export function TrackStrip() {
  return (
    <div className="ts-strip" aria-hidden="true">
      <span className="ts-strip-rails" />
      <svg className="ts-strip-train" viewBox="0 0 450 72">
        <Train stripe={BLUE} />
      </svg>
    </div>
  );
}

/** Station-style departure board for one connection. */
export function DepartureBoard() {
  return (
    <div className="ts-board" role="table" aria-label="Example connection on a departure board">
      <div className="ts-board-head" role="row">
        <span>Your connection</span>
        <span className="ts-live">
          <i /> live
        </span>
      </div>
      <div className="ts-board-cols" role="row">
        <span role="columnheader">Train</span>
        <span role="columnheader">Route</span>
        <span role="columnheader">Sch</span>
        <span role="columnheader">Exp</span>
        <span role="columnheader">Status</span>
      </div>
      <div className="ts-board-row" role="row">
        <span role="cell">12006</span>
        <span role="cell">CDG-NDLS</span>
        <span role="cell">10:15</span>
        <span role="cell" className="amber">
          11:07
        </span>
        <span role="cell" className="late">
          +52m
        </span>
      </div>
      <div className="ts-board-row" role="row">
        <span role="cell">15128</span>
        <span role="cell">NDLS-LKO</span>
        <span role="cell">11:35</span>
        <span role="cell">11:35</span>
        <span role="cell" className="ok">
          ON TIME
        </span>
      </div>
      <div className="ts-board-foot" role="row">
        <span>
          Change at NDLS · gap <b>28 min</b> · need 30
        </span>
        <span className="ts-risk">At risk</span>
      </div>
    </div>
  );
}
