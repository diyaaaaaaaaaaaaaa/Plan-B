import type { RiskSnapshot, RiskState } from '@fogmode/core';

/**
 * Dhundhu, a little line-art owl in a station-master's cap. Owls see through the dark and the fog,
 * so it keeps watch on your connection while you sleep on the first train.
 */
export type Mood =
  | 'happy' // connection is safe
  | 'thinking' // checking trains, data is old or held
  | 'worried' // at risk
  | 'frustrated' // the connecting train is about to leave and it's tight or lost
  | 'sad' // likely missed / missed (with a Plan B ready)
  | 'shocked' // a train is cancelled
  | 'celebrating' // made the connection
  | 'sleepy' // nothing to watch yet / journey over
  | 'waving'; // hello

export const MOODS: Mood[] = [
  'waving',
  'happy',
  'thinking',
  'worried',
  'frustrated',
  'sad',
  'shocked',
  'celebrating',
  'sleepy',
];

export const MOOD_LABEL: Record<Mood, string> = {
  waving: 'saying hi',
  happy: 'all clear',
  thinking: 'checking',
  worried: 'gap shrinking',
  frustrated: 'train leaving!',
  sad: 'plan B time',
  shocked: 'cancelled?!',
  celebrating: 'made it',
  sleepy: 'off duty',
};

const LINES: Record<Mood, string> = {
  waving: 'Namaste! I’ll keep an eye on your trains.',
  happy: 'All clear! I’m keeping watch.',
  thinking: 'Hmm, let me check the latest on your trains…',
  worried: 'The gap is shrinking. I’m watching closely.',
  frustrated: 'Your connecting train is about to leave. Look at Plan B now!',
  sad: 'This one won’t work, but I found you a Plan B.',
  shocked: 'A train was cancelled! Plan B options are below.',
  celebrating: 'You made it! Have a safe trip.',
  sleepy: 'Nothing to watch right now. Wake me with a new trip.',
};

/** Map a risk state alone (list view) to a mood. */
export function moodFor(state: RiskState | string | undefined): Mood {
  if (state === 'CANCELLED') return 'shocked';
  if (state === 'LIKELY_MISSED') return 'sad';
  if (state === 'AT_RISK') return 'worried';
  return 'happy';
}

/** Minutes before the connecting train leaves when a tight connection turns into "frustrated". */
export const FRUSTRATED_WITHIN_MIN = 45;

/** Mood for a journey's latest snapshot: takes the time left before the connecting train into account. */
export function moodForSnapshot(
  s: RiskSnapshot,
  nowMs: number,
  final?: { kind: 'made' | 'missed' } | null,
): Mood {
  if (final) return final.kind === 'made' ? 'celebrating' : 'sad';
  if (s.state === 'CANCELLED') return 'shocked';
  const minsLeft = (Date.parse(s.leg2.projected) - nowMs) / 60_000;
  const leavingSoon = minsLeft >= 0 && minsLeft <= FRUSTRATED_WITHIN_MIN;
  if (s.state !== 'SAFE' && leavingSoon) return 'frustrated';
  if (s.state === 'LIKELY_MISSED') return 'sad';
  if (s.state === 'AT_RISK') return 'worried';
  if (s.reasons.some((r) => r.code === 'DATA_LIMITED' || r.code.startsWith('HELD_')))
    return 'thinking';
  return 'happy';
}

const INK = '#262422';
const BLUE = '#1462ff';
const BLUSH = '#ff9fb2';
const BEAK = '#ffb020';
const WATER = '#7cb3ff';
const HOT = '#ff5a3c';
const PAPER = '#fffdf8';

// ---- eyes ----------------------------------------------------------------------------------
const EYE_L = { x: 45, y: 57 };
const EYE_R = { x: 75, y: 57 };

function Eyes({ mood }: { mood: Mood }) {
  const ring = mood === 'shocked' ? 15.5 : 13;
  const pupil = mood === 'shocked' ? 3.4 : mood === 'frustrated' ? 5 : mood === 'worried' ? 5.6 : 6;
  const look = {
    thinking: { dx: 3.5, dy: -4 },
    worried: { dx: 0, dy: 2.5 },
    sad: { dx: 0, dy: 3.5 },
    frustrated: { dx: 0, dy: 1 },
  }[mood as string] ?? { dx: 0, dy: 0 };
  return (
    <g>
      {[EYE_L, EYE_R].map((e, i) => (
        <g key={i}>
          <circle cx={e.x} cy={e.y} r={ring} fill="#fff" />
          {mood === 'celebrating' || mood === 'happy' ? (
            // happy: smiling closed eyes for celebrating, open sparkly eyes for happy
            mood === 'celebrating' ? (
              <path d={`M${e.x - 7} ${e.y + 2} Q${e.x} ${e.y - 7} ${e.x + 7} ${e.y + 2}`} />
            ) : (
              <g className="mascot-eye">
                <circle cx={e.x} cy={e.y} r={pupil} fill={INK} stroke="none" />
                <circle cx={e.x + 2.2} cy={e.y - 2.3} r={2} fill="#fff" stroke="none" />
              </g>
            )
          ) : mood === 'sleepy' ? (
            <path d={`M${e.x - 7} ${e.y} Q${e.x} ${e.y + 6} ${e.x + 7} ${e.y}`} />
          ) : (
            <g className={mood === 'shocked' ? '' : 'mascot-eye'}>
              <circle cx={e.x + look.dx} cy={e.y + look.dy} r={pupil} fill={INK} stroke="none" />
              <circle
                cx={e.x + look.dx + 2}
                cy={e.y + look.dy - 2.1}
                r={mood === 'shocked' ? 1.2 : 1.8}
                fill="#fff"
                stroke="none"
              />
            </g>
          )}
          <circle cx={e.x} cy={e.y} r={ring} />
        </g>
      ))}
      {/* brows / lids */}
      {mood === 'frustrated' && (
        <>
          <path d="M31 41 L55 49" strokeWidth={3.6} />
          <path d="M89 41 L65 49" strokeWidth={3.6} />
        </>
      )}
      {(mood === 'worried' || mood === 'sad') && (
        <>
          <path d="M34 46 Q42 40 53 41" />
          <path d="M86 46 Q78 40 67 41" />
        </>
      )}
      {mood === 'thinking' && <path d="M66 40 Q75 35 85 40" />}
      {mood === 'sleepy' && (
        <>
          <path d="M33 52 Q45 47 57 52" opacity={0.55} />
          <path d="M63 52 Q75 47 87 52" opacity={0.55} />
        </>
      )}
    </g>
  );
}

// ---- wings ---------------------------------------------------------------------------------
const WING_REST_L = 'M29 64 C17 71 17 86 29 93';
const WING_REST_R = 'M91 64 C103 71 103 86 91 93';

function Wings({ mood }: { mood: Mood }) {
  switch (mood) {
    case 'waving':
      return (
        <>
          <path d={WING_REST_L} />
          <g className="mascot-wave">
            <path d="M91 66 C104 60 110 47 106 36 C100 42 95 52 90 60" fill={PAPER} />
            <path d="M110 30 q4 4 3 9 M114 24 q6 6 5 14" strokeWidth={2.2} opacity={0.6} />
          </g>
        </>
      );
    case 'celebrating':
      return (
        <>
          <path d="M29 66 C16 60 10 46 15 34 C21 40 26 50 30 58" fill={PAPER} />
          <path d="M91 66 C104 60 110 46 105 34 C99 40 94 50 90 58" fill={PAPER} />
        </>
      );
    case 'thinking':
      // the right wing is drawn in front of the body (ThinkingWing)
      return <path d={WING_REST_L} />;
    case 'shocked':
      return (
        <>
          <path d="M29 64 C17 61 9 53 7 44 C15 47 22 52 28 57" fill={PAPER} />
          <path d="M91 64 C103 61 111 53 113 44 C105 47 98 52 92 57" fill={PAPER} />
        </>
      );
    case 'frustrated':
      // wings on hips
      return (
        <>
          <path d="M29 64 C15 70 15 84 26 86 C30 87 33 84 34 81" fill={PAPER} />
          <path d="M91 64 C105 70 105 84 94 86 C90 87 87 84 86 81" fill={PAPER} />
        </>
      );
    case 'sad':
      // drooping wings are drawn in front of the body (DroopWings)
      return null;
    case 'sleepy':
      return (
        <>
          <path d="M30 66 C24 78 25 92 34 99" />
          <path d="M90 66 C96 78 95 92 86 99" />
        </>
      );
    default:
      return (
        <>
          <path d={WING_REST_L} />
          <path d={WING_REST_R} />
        </>
      );
  }
}

/** Wings hanging limp at the sides, drawn over the body. */
function DroopWings() {
  return (
    <>
      <path d="M27 68 C20 80 22 94 32 101 C33 91 32 79 33 71" fill={PAPER} />
      <path d="M93 68 C100 80 98 94 88 101 C87 91 88 79 87 71" fill={PAPER} />
    </>
  );
}

/** Wing raised to the chin, drawn over the body. */
function ThinkingWing() {
  return <path d="M92 66 C103 75 97 84 84 82 C77 81 71 78 67 74" fill={PAPER} />;
}

// ---- extras around the owl -----------------------------------------------------------------
function Extras({ mood }: { mood: Mood }) {
  switch (mood) {
    case 'happy':
      return (
        <g className="mascot-twinkle" stroke={BEAK} strokeWidth={2.4}>
          <path d="M100 26 v8 M96 30 h8" />
          <path d="M16 36 v6 M13 39 h6" />
        </g>
      );
    case 'thinking':
      return (
        <g className="mascot-dots">
          <circle cx="98" cy="34" r="2.4" />
          <circle cx="105" cy="24" r="3.4" />
          <circle cx="112" cy="12" r="4.4" />
        </g>
      );
    case 'worried':
      return (
        <path
          className="mascot-drop"
          d="M96 30 q7 9 0 14 q-7 -5 0 -14 z"
          stroke={WATER}
          fill="#e3efff"
          strokeWidth={2.4}
        />
      );
    case 'frustrated':
      return (
        <g>
          {/* steam from the ear tufts */}
          <g className="mascot-steam" stroke={HOT} strokeWidth={2.4}>
            <path d="M24 16 q-4 -4 0 -8 q4 -4 0 -8" />
            <path d="M96 16 q4 -4 0 -8 q-4 -4 0 -8" />
          </g>
          {/* ticking clock: the connecting train is leaving */}
          <g className="mascot-clock" strokeWidth={2.4}>
            <circle cx="104" cy="96" r="10" fill="#fff" />
            <path d="M104 89 v7 l5 3" stroke={HOT} />
            <path d="M98 84 l-3 -3 M110 84 l3 -3" />
          </g>
        </g>
      );
    case 'sad':
      return (
        <path
          className="mascot-tear"
          d="M40 71 q6 8 0 12 q-6 -4 0 -12 z"
          stroke={WATER}
          fill="#e3efff"
          strokeWidth={2}
        />
      );
    case 'shocked':
      return (
        <g className="mascot-pop" strokeWidth={3}>
          <path d="M60 4 v9" />
          <path d="M44 8 l3 7" />
          <path d="M76 8 l-3 7" />
        </g>
      );
    case 'celebrating':
      return (
        <g className="mascot-confetti" strokeWidth={2.6}>
          <path d="M8 18 l6 4" stroke={BLUE} />
          <path d="M110 14 l-5 6" stroke={HOT} />
          <path d="M14 58 l-6 2" stroke={BEAK} />
          <path d="M112 56 l6 -1" stroke={BLUE} />
          <circle cx="24" cy="10" r="2" fill={BEAK} stroke="none" />
          <circle cx="98" cy="6" r="2" fill={BLUE} stroke="none" />
          <path d="M60 2 v6 M57 5 h6" stroke={BEAK} />
        </g>
      );
    case 'sleepy':
      return (
        <g className="mascot-zzz" strokeWidth={2.4}>
          <path d="M94 30 h7 l-7 8 h7" />
          <path d="M104 14 h10 l-10 11 h10" />
        </g>
      );
    default:
      return null;
  }
}

export function Mascot({
  mood = 'happy',
  size = 56,
  speak = false,
  label = false,
}: {
  mood?: Mood;
  size?: number;
  /** Show Dhundhu's line in a speech bubble next to it. */
  speak?: boolean;
  /** Show the short mood label under it. */
  label?: boolean;
}) {
  const tilt = mood === 'sleepy' ? -16 : mood === 'frustrated' ? 6 : -8;
  const beakOpen = mood === 'celebrating' || mood === 'shocked' || mood === 'frustrated';
  return (
    <span className={`mascot mascot-${mood}${label ? ' mascot-labelled' : ''}`}>
      <span className="mascot-fig">
        <svg
          width={size}
          height={size}
          viewBox="0 0 120 120"
          role="img"
          aria-label={`Dhundhu the owl, ${MOOD_LABEL[mood]}`}
        >
          <g
            className="mascot-body"
            fill="none"
            stroke={INK}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <ellipse cx="60" cy="110" rx="26" ry="3" fill={INK} stroke="none" opacity={0.08} />
            <Wings mood={mood} />
            {/* body with ear tufts */}
            <path
              d={
                mood === 'shocked'
                  ? 'M33 14 Q44 30 60 30 Q76 30 87 14 C97 36 99 60 95 78 C91 96 77 105 60 105 C43 105 29 96 25 78 C21 60 23 36 33 14 Z'
                  : 'M34 20 Q44 31 60 31 Q76 31 86 20 C96 38 99 60 95 78 C91 96 77 105 60 105 C43 105 29 96 25 78 C21 60 24 38 34 20 Z'
              }
              fill={PAPER}
            />
            {/* belly feathers */}
            <path d="M50 86 q3 3 6 0 M64 86 q3 3 6 0 M57 93 q3 3 6 0" strokeWidth={2.2} />
            {/* feet */}
            <path d="M48 105 v4 M44 106 l-2 3 M52 106 l2 3" strokeWidth={2.4} />
            <path d="M72 105 v4 M68 106 l-2 3 M76 106 l2 3" strokeWidth={2.4} />
            {/* cheeks */}
            <ellipse cx="33" cy="72" rx="5.5" ry="3.2" fill={BLUSH} stroke="none" opacity={0.75} />
            <ellipse cx="87" cy="72" rx="5.5" ry="3.2" fill={BLUSH} stroke="none" opacity={0.75} />
            <Eyes mood={mood} />
            {mood === 'thinking' && <ThinkingWing />}
            {mood === 'sad' && <DroopWings />}
            {/* beak */}
            {beakOpen ? (
              <path d="M54 68 L60 66 L66 68 L60 77 Z M54 68 L66 68" fill={BEAK} strokeWidth={2.4} />
            ) : (
              <path d="M54 67 Q60 64 66 67 L60 75 Z" fill={BEAK} strokeWidth={2.4} />
            )}
            {/* station-master's cap */}
            <g transform={`rotate(${tilt} 60 26)`}>
              <path d="M46 29 C45 18 52 13 60 13 C68 13 75 18 74 29" fill="#fff" />
              <path d="M42 29.5 H78" strokeWidth={3.4} />
              <path d="M47 24 H73" stroke={BLUE} strokeWidth={3} />
              <circle cx="60" cy="18.5" r="2.4" fill={BLUE} stroke="none" />
            </g>
            <Extras mood={mood} />
          </g>
        </svg>
        {label && <span className="mascot-label">{MOOD_LABEL[mood]}</span>}
      </span>
      {speak && <span className="mascot-bubble">{LINES[mood]}</span>}
    </span>
  );
}
