- SAM esbuild build failed with "Cannot find esbuild": SAM only finds it on PATH or in the function dir. Fix: esbuild is a devDependency of `services/hello` (workspace) and `node_modules/.bin` is put on PATH for `sam build`. The HTTP API uses the `$default` stage, so URLs carry no stage segment.
- `sam deploy` shipped raw TS source (Cannot find module 'index'): `template_file` under deploy.parameters bypasses .aws-sam/build. Removed it; deploy now uses the built template.

## Decisions

- Persona: traveller is **Prachi** (not Neha). Her father is a **family contact** on the journey: receives all state-change alerts and Plan B on WhatsApp + email, after his own opt-in (sandbox join + START code; verified email). Replaces the "pickup contact" notion (F1.x/F3.3 to follow).
- Demo corridor: leg 1 = 12006 (CDG→NDLS), leg 2 = 15128 (NDLS→LKO); alternatives 12420, 12392, 12230, 12430 (F0.5 recorder list).
- Keys: SSM SecureString `/fogmode/dev/irctcdev/apiKey`, `/fogmode/dev/railradar/apiKey` (ap-south-1). Never print values.
- F0.3 probe (2026-12-19): irctc.dev auth is `x-api-key`; limits seen in `ratelimit-*` headers: search/cancelled 600/10min, `trains/:no` 60/10min, live/board/availability/fare/chart 10/min. RailRadar: 30/min, 500/month (`x-ratelimit-remaining-month`); 9 calls used by the probe.
- irctc.dev live status is weak: stops carry station NAMES not codes, `lastUpdated` has no timezone and was stale ("18 Dec 00:05" on 19 Dec), no `lastReportedStation`; 12006 returned 504/500 after arrival; 15128 returned 404 NO_LIVE_DATA because it was **cancelled** that day (RailRadar says so). Decision: RailRadar is primary for live status; irctc.dev for availability/fare/chart/search/board.
- irctc.dev availability needs a class valid for the train (12420 has CC, not 3A → 400 "Invalid Journey Class for this Route"); date is DD-MM-YYYY.
- RailRadar live has per-station platform and `lastUpdatedAt` (+05:30), `exceptions[]`, `delayMinutes`; `status` is `completed|cancelled|…`. 12006 is KLK→NDLS (starts at Kalka; "date" = Kalka departure day), CDG 06:53 → NDLS 10:15; 15128 NDLS 11:35 (gap 80 min). Not covered by either API: seat availability via RailRadar not probed (irctc.dev covers it).
- Recorder Lambda crashed at init: "Dynamic require of node:https is not supported" (AWS SDK v3 CJS deps bundled into ESM). Fix: esbuild Banner defines `require` via createRequire in the SAM BuildProperties.
- F0.4: app-side quota counters use `QUOTA#<provider>#<IST date>` / SK `APP`; the recorder's RailRadar cap uses the same PK with SK `COUNT`, so recorder and app budgets are separate. Default app budgets are set by the caller (not hard-coded).
- F0.4: irctc.dev live status can't be matched by station code (names only) and its `lastUpdated` has no timezone, so its `observedAt` is fetch time and it is only a fallback for live status.
