import type { RiskState } from '@fogmode/core';

export type Mood = 'happy' | 'worried' | 'sad';

/** Map a journey state to Dhundhu's mood. */
export function moodFor(state: RiskState | string | undefined): Mood {
  if (state === 'LIKELY_MISSED' || state === 'CANCELLED') return 'sad';
  if (state === 'AT_RISK') return 'worried';
  return 'happy';
}

const LINES: Record<Mood, string> = {
  happy: 'All clear! I’m keeping watch.',
  worried: 'Hmm, the gap is shrinking…',
  sad: 'Don’t worry, I found you a Plan B!',
};

/** "Dhundhu", the little fog cloud in a station-master cap. */
export function Mascot({
  mood = 'happy',
  size = 56,
  speak = false,
}: {
  mood?: Mood;
  size?: number;
  speak?: boolean;
}) {
  const mouth =
    mood === 'happy'
      ? 'M40 58 Q48 66 56 58'
      : mood === 'worried'
        ? 'M41 61 Q48 58 55 61'
        : 'M41 63 Q48 56 55 63';
  return (
    <span className={`mascot mascot-${mood}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 96 96"
        role="img"
        aria-label={`Dhundhu the fog cloud, ${mood}`}
      >
        <g className="mascot-body">
          <ellipse cx="48" cy="82" rx="26" ry="4" fill="#000" opacity="0.08" />
          <path
            d="M22 70 Q8 70 10 56 Q12 44 25 45 Q26 28 44 28 Q58 26 63 40 Q78 36 83 50 Q90 66 74 70 Z"
            fill="#fff"
            stroke="#b9c7d6"
            strokeWidth="2"
          />
          {/* station-master cap */}
          <path d="M32 31 Q48 16 64 31 Z" fill="#1f5f8b" />
          <rect x="29" y="29" width="38" height="5" rx="2.5" fill="#16405e" />
          <circle cx="48" cy="24" r="3" fill="#f2b705" />
          {/* eyes */}
          <ellipse className="mascot-eye" cx="39" cy="49" rx="3.4" ry="4.2" fill="#16202a" />
          <ellipse className="mascot-eye" cx="57" cy="49" rx="3.4" ry="4.2" fill="#16202a" />
          <circle cx="40.2" cy="47.5" r="1.2" fill="#fff" />
          <circle cx="58.2" cy="47.5" r="1.2" fill="#fff" />
          {mood === 'worried' && (
            <path
              d="M34 41 L43 43 M62 41 L53 43"
              stroke="#16202a"
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}
          {/* cheeks */}
          <ellipse cx="32" cy="57" rx="4" ry="2.5" fill="#ff9eb1" opacity="0.7" />
          <ellipse cx="64" cy="57" rx="4" ry="2.5" fill="#ff9eb1" opacity="0.7" />
          <path d={mouth} stroke="#16202a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          {mood === 'sad' && <path d="M62 53 q2 5 0 7 q-2 -2 0 -7" fill="#7cc4ff" />}
        </g>
      </svg>
      {speak && <span className="mascot-bubble">{LINES[mood]}</span>}
    </span>
  );
}
