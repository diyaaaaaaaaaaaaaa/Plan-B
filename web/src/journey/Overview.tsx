import type { RiskSnapshot, RiskState } from '@fogmode/core';
import { delayLabel, istTime, STATE_LABEL } from './format';

const COLOR: Record<string, string> = {
  SAFE: '#0f8a4b',
  AT_RISK: '#d97706',
  LIKELY_MISSED: '#d92d20',
  CANCELLED: '#7c3aed',
  NONE: '#94a3b8',
};

/** CDG ●── 12006 ──● NDLS ●── 15128 ──● LKO */
export function RouteStrip({
  from,
  via,
  to,
  t1,
  t2,
  state,
}: {
  from: string;
  via: string;
  to: string;
  t1: string;
  t2: string;
  state?: RiskState;
}) {
  return (
    <div className="routestrip">
      <div className="rs-stn">
        <span className="rs-dot" />
        <b>{from}</b>
      </div>
      <div className="rs-seg">
        <span className="rs-train">🚆 {t1}</span>
      </div>
      <div className="rs-stn rs-via">
        <span className="rs-dot" style={{ background: COLOR[state ?? 'NONE'] }} />
        <b>{via}</b>
        <small>change</small>
      </div>
      <div className="rs-seg">
        <span className="rs-train">🚆 {t2}</span>
      </div>
      <div className="rs-stn">
        <span className="rs-dot" />
        <b>{to}</b>
      </div>
    </div>
  );
}

/** Ring that fills with the gap against the time needed to change. */
export function GapGauge({ gap, need, state }: { gap: number; need: number; state: RiskState }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, gap / Math.max(need * 2, 1)));
  const needFrac = Math.min(1, need / Math.max(need * 2, 1));
  const col = COLOR[state] ?? COLOR.NONE;
  return (
    <div className="gauge" role="img" aria-label={`Gap ${Math.round(gap)} minutes, ${need} needed`}>
      <svg viewBox="0 0 120 120" width="132" height="132">
        <circle cx="60" cy="60" r={r} fill="none" stroke="#e8edf5" strokeWidth="12" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={col}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${frac * c} ${c}`}
          transform="rotate(-90 60 60)"
          className="gauge-arc"
        />
        {/* tick: the minimum you need */}
        <line
          x1="60"
          y1="6"
          x2="60"
          y2="20"
          stroke="#0f172a"
          strokeWidth="2.5"
          strokeLinecap="round"
          transform={`rotate(${needFrac * 360} 60 60)`}
        />
      </svg>
      <div className="gauge-mid">
        <b style={{ color: col }}>{Math.round(gap)}</b>
        <small>min gap</small>
      </div>
    </div>
  );
}

export function StatTiles({
  s,
  need,
  stationCode,
}: {
  s: RiskSnapshot;
  need: number;
  stationCode: string;
}) {
  return (
    <div className="stats">
      <div className="stat">
        <span className="stat-ico">⬇</span>
        <small>{s.leg1.trainNo} arrives</small>
        <b>{istTime(s.leg1.projected)}</b>
        <em className={s.leg1.delayMin > 0 ? 'late' : 'ok'}>{delayLabel(s.leg1.delayMin)}</em>
      </div>
      <div className="stat">
        <span className="stat-ico">⏱</span>
        <small>needed at {stationCode}</small>
        <b>{need} min</b>
        <em className="muted">±{Math.round(s.uncertaintyMin.total)} min</em>
      </div>
      <div className="stat">
        <span className="stat-ico">⬆</span>
        <small>{s.leg2.trainNo} leaves</small>
        <b>{istTime(s.leg2.projected)}</b>
        <em className={s.leg2.delayMin > 0 ? 'late' : 'ok'}>{delayLabel(s.leg2.delayMin)}</em>
      </div>
    </div>
  );
}

/** Gap over time with the "need" line; dots coloured by state. */
export function GapChart({ history, need }: { history: RiskSnapshot[]; need: number }) {
  const pts = [...history].sort((a, b) => a.at.localeCompare(b.at));
  if (pts.length < 1) return null;
  const W = 320;
  const H = 120;
  const P = 22;
  const ts = pts.map((p) => Date.parse(p.at));
  const t0 = Math.min(...ts);
  const t1 = Math.max(...ts, t0 + 1);
  const vals = pts.map((p) => p.bufferMin);
  const hi = Math.max(...vals, need * 1.5, 10);
  const lo = Math.min(...vals, 0, -10);
  const x = (t: number) => P + ((t - t0) / (t1 - t0)) * (W - 2 * P);
  const y = (v: number) => P / 2 + ((hi - v) / (hi - lo)) * (H - P * 1.5);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(ts[i]!)},${y(p.bufferMin)}`).join(' ');
  const area = `${line} L${x(ts[ts.length - 1]!)},${y(lo)} L${x(ts[0]!)},${y(lo)} Z`;
  return (
    <figure className="gapchart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Gap over time"
      >
        <defs>
          <linearGradient id="gc-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#3b82f6" stopOpacity="0.28" />
            <stop offset="1" stopColor="#3b82f6" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect
          x={P}
          y={y(need)}
          width={W - 2 * P}
          height={Math.max(0, y(lo) - y(need))}
          fill="#fee2e2"
          opacity="0.55"
        />
        <line
          x1={P}
          x2={W - P}
          y1={y(need)}
          y2={y(need)}
          stroke="#d92d20"
          strokeDasharray="4 4"
          strokeWidth="1.5"
        />
        <text x={W - P} y={y(need) - 4} textAnchor="end" className="gc-lbl">
          need {need}m
        </text>
        {pts.length > 1 && <path d={area} fill="url(#gc-fill)" />}
        {pts.length > 1 && (
          <path d={line} fill="none" stroke="#1a56db" strokeWidth="2.5" strokeLinejoin="round" />
        )}
        {pts.map((p, i) => (
          <circle
            key={p.at}
            cx={x(ts[i]!)}
            cy={y(p.bufferMin)}
            r="4"
            fill={COLOR[p.state]}
            stroke="#fff"
            strokeWidth="1.5"
          >
            <title>
              {istTime(p.at)} · {STATE_LABEL[p.state]} · {Math.round(p.bufferMin)} min
            </title>
          </circle>
        ))}
      </svg>
      <figcaption>
        <span>{istTime(pts[0]!.at)}</span>
        <span>{istTime(pts[pts.length - 1]!.at)}</span>
      </figcaption>
    </figure>
  );
}

export function AlertChips({
  family,
}: {
  family?: { name: string; optIn: { whatsapp: string; email: string } };
}) {
  const ok = (s: string) => s === 'verified';
  return (
    <div className="alertchips">
      <span className="achip on">👤 You · 💬 WhatsApp · ✉️ Email</span>
      {family && (
        <span className="achip">
          👨‍👧 {family.name} ·{' '}
          <i className={ok(family.optIn.whatsapp) ? 'y' : 'n'}>
            💬 {ok(family.optIn.whatsapp) ? '✓' : '–'}
          </i>{' '}
          <i className={ok(family.optIn.email) ? 'y' : 'n'}>
            ✉️ {ok(family.optIn.email) ? '✓' : '–'}
          </i>
        </span>
      )}
    </div>
  );
}
