import { PlanBPanel } from './PlanBPanel';
import { sampleRoutes, samplePlanB } from './planb.sample';
import './journey.css';

const NAMES: Record<string, string> = { NDLS: 'New Delhi', LKO: 'Lucknow Charbagh' };

/** Dev-only page (#/preview/planb): the Plan B panel on sample data, no login needed. */
export function PlanBPreview() {
  return (
    <div className="jshell jshell-wide">
      <main className="jmain preview-wide">
        <p className="preview-note">
          <strong>Dev preview, sample data.</strong> Times, seats, fares, platform, coach order and
          stops are real recorded API responses from 19 Dec (12420 seats were queried for 22 Dec),
          except the CC / 2A / 1A seat statuses on option 1, which are illustrative so every colour
          shows. Scores are placeholders. The three options are the three data cases of one
          template: 1 fares and seats, 2 fares only, 3 no data.
        </p>
        <PlanBPanel
          planB={samplePlanB}
          now={Date.parse('2026-12-19T07:30:00Z')}
          name={(c) => NAMES[c] ?? c}
          legArrival="2026-12-19T10:55:00+05:30"
          onChoose={async () => undefined}
          loadRoute={async (t) => {
            const r = sampleRoutes[t];
            if (!r) throw new Error(`no route recorded for ${t}`);
            return r;
          }}
        />
      </main>
    </div>
  );
}
