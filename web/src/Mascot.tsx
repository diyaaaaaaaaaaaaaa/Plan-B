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
          <defs>
            <radialGradient id="fm-cloud" cx="40%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#dde9f7" />
            </radialGradient>
          </defs>
          <ellipse cx="48" cy="86" rx="24" ry="3.5" fill="#0f172a" opacity="0.1" />
          {/* little arms waving */}
          <ellipse
            className="mascot-arm"
            cx="13"
            cy="62"
            rx="5"
            ry="4"
            fill="#eaf1fb"
            stroke="#b9c7d6"
            strokeWidth="1.5"
          />
          <ellipse
            cx="83"
            cy="64"
            rx="5"
            ry="4"
            fill="#eaf1fb"
            stroke="#b9c7d6"
            strokeWidth="1.5"
          />
          {/* round fluffy cloud body */}
          <path
            d="M24 78 Q10 78 11 64 Q12 52 23 51 Q22 34 40 31 Q50 22 61 31 Q77 33 76 50 Q87 53 86 65 Q85 78 72 78 Z"
            fill="url(#fm-cloud)"
            stroke="#b9c7d6"
            strokeWidth="2"
          />
          {/* station-master cap, tilted */}
          <g transform="rotate(-8 50 28)">
            <path d="M35 30 Q50 14 65 30 Z" fill="#1a56db" />
            <rect x="32" y="28" width="36" height="5" rx="2.5" fill="#0f3a9c" />
            <circle cx="50" cy="22" r="3" fill="#fbbf24" />
          </g>
          {/* big shiny eyes */}
          <g className="mascot-eye">
            <ellipse cx="39" cy="54" rx="5.2" ry="6.2" fill="#0f172a" />
            <ellipse cx="59" cy="54" rx="5.2" ry="6.2" fill="#0f172a" />
            <circle cx="41" cy="51.5" r="2" fill="#fff" />
            <circle cx="61" cy="51.5" r="2" fill="#fff" />
            <circle cx="37.6" cy="57" r="0.9" fill="#fff" />
            <circle cx="57.6" cy="57" r="0.9" fill="#fff" />
          </g>
          {mood === 'worried' && (
            <path
              d="M32 44 L43 46 M66 44 L55 46"
              stroke="#0f172a"
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}
          {/* rosy cheeks */}
          <ellipse cx="30" cy="63" rx="5" ry="3" fill="#ff8fab" opacity="0.65" />
          <ellipse cx="68" cy="63" rx="5" ry="3" fill="#ff8fab" opacity="0.65" />
          <path
            d={mouth}
            transform="translate(1 4)"
            stroke="#0f172a"
            strokeWidth="2.4"
            fill="none"
            strokeLinecap="round"
          />
          {mood === 'sad' && <path d="M66 58 q2.5 6 0 8 q-2.5 -2 0 -8" fill="#60a5fa" />}
          {mood === 'happy' && (
            <path
              className="mascot-spark"
              d="M84 30 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z"
              fill="#fbbf24"
            />
          )}
        </g>
      </svg>
      {speak && <span className="mascot-bubble">{LINES[mood]}</span>}
    </span>
  );
}
