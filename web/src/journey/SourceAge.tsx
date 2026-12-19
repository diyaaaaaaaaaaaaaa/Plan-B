import type { SourceName } from '@fogmode/core';
import { ageLabel, SOURCE_LABEL } from './format';

/** Where a value came from and how old it is. Shown next to every number that came from a train data service. */
export function SourceAge({ source, at, now }: { source: SourceName; at: string; now: number }) {
  return (
    <span className={`src src-${source}`} title={`Source: ${SOURCE_LABEL[source]}, observed ${at}`}>
      {SOURCE_LABEL[source]} · {ageLabel(at, now)}
    </span>
  );
}
