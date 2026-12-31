// Shared contracts between Track A (backend/data) and Track B (notifiers, Twilio inbound, web, mobile).
// Types, constants and DynamoDB key builders only: no I/O, no logic. Change with care; both tracks compile against this.
//
// Conventions
// - Times are ISO 8601 strings with offset (+05:30 for IST); durations are minutes.
// - Stations are codes (NDLS). Train numbers are strings ('12006').
// - Every live value carries `source` and `observedAt` (via Sourced / SourceAge) so the UI can say "as of 21:02".
// - Replayed data has mode 'replay' and must always be labelled REPLAY by every consumer.
//
// Alert transport (decided here, built by Track A in F1.4)
// - The poller publishes one JSON `AlertEvent` per state change (and hourly while LIKELY_MISSED) to the SNS
//   topic `AlertTopic`. Its ARN is a stack output `AlertTopicArn` and SSM parameter `/fogmode/<stage>/alerts/topicArn`.
//   Track B's notifier Lambdas subscribe, one per channel, and write `NotifyRecord` items.
// - "I chose option 1/2/3" (web or WhatsApp reply) goes through `ChooseAlternativeCommand`: Track A's planb
//   service exposes it; transport (Lambda invoke vs HTTP) is fixed in A7. Until then Track B may stub it.

import type { GeoJsonFeature, SourceName } from './provider.js';
import type { Reason, RiskState } from './risk.js';

export type IsoTime = string;
export type E164 = string;

export type Mode = 'live' | 'replay';
export type JourneyStatus = 'active' | 'completed' | 'cancelled'; // 'cancelled' = user stopped monitoring
export type ReplaySpeed = 1 | 10 | 60;
export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [1, 10, 60];
export type Channel = 'whatsapp' | 'email';
export const CHANNELS: readonly Channel[] = ['whatsapp', 'email'];
/**
 * Channels a NOTIFY# record can be for. Push (1.5) and Telegram (3.2) are linked from the profile, not by the
 * journey's opt-in codes, so they are not a Channel.
 */
export type NotifyChannel = Channel | 'push' | 'telegram';
export type OptInStatus = 'not-requested' | 'pending' | 'verified' | 'opted-out';
export const DEFAULT_MIN_TRANSFER_MIN = 30;

// ---------- People ----------

export interface Traveller {
  userSub: string;
  name?: string;
  email: string;
  phone: E164;
}

/** Created with the journey (at least one of phone/email). Opt-in is the contact's own, never assumed. */
export interface FamilyContactInput {
  name: string;
  phone?: E164;
  email?: string;
}

/** The family contact (e.g. Prachi's father) gets every state-change alert and Plan B after opting in. */
export interface FamilyContact extends FamilyContactInput {
  id: string;
  /** whatsapp: sandbox join + START code from the contact's own phone. email: verified link click. */
  optIn: Record<Channel, OptInStatus>;
  optInUpdatedAt?: IsoTime;
}

// ---------- Journey ----------

export interface LegSpec {
  trainNo: string;
  from: string;
  to: string;
  /** Date the train left its SOURCE station (YYYY-MM-DD), not the traveller's boarding date. */
  startDate: string;
}

export interface ReplayConfig {
  /** Recorded run date whose S3 recordings are replayed (YYYY-MM-DD). */
  recordedDate: string;
  speed: ReplaySpeed;
}

export interface ReplayClock extends ReplayConfig {
  /** The virtual "now" all consumers must show next to the REPLAY banner. */
  virtualNow: IsoTime;
  running: boolean;
  finished: boolean;
}

export interface ChosenAlternative {
  /** The Plan B option's rank (web: any option; a WhatsApp reply only 1, 2 or 3). */
  option: number;
  trainNo: string;
  chosenAt: IsoTime;
  via: 'web' | 'whatsapp' | 'telegram';
}

export interface Journey {
  id: string;
  traveller: Traveller;
  familyContact?: FamilyContact;
  leg1: LegSpec;
  leg2: LegSpec;
  /** Derived: leg1.to, which must equal leg2.from. */
  interchange: string;
  /** Display names for every station code used by the journey and its Plan B. */
  stationNames: Record<string, string>;
  minTransferMin: number;
  status: JourneyStatus;
  mode: Mode;
  replay?: ReplayConfig;
  chosenAlternative?: ChosenAlternative;
  /** Denormalised from the latest state for list views. */
  currentState?: RiskState;
  currentStateAt?: IsoTime;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

// ---------- Risk, as the UI/notifiers see it ----------

export interface SourceAge {
  source: SourceName;
  observedAt: IsoTime;
}

export interface LegSnapshot extends SourceAge {
  trainNo: string;
  /** Timetable time at the interchange (arrival for leg 1, departure for leg 2). */
  scheduled: IsoTime;
  /** What the risk engine projects (leg 1 includes the trend term). */
  projected: IsoTime;
  delayMin: number;
  lastReportedAt?: IsoTime;
  lastReportedStation?: string;
}

/** Serialisable view of a RiskAssessment, stored as STATE# items (the audit trail the UI shows). */
export interface RiskSnapshot {
  at: IsoTime;
  state: RiskState;
  rawState: RiskState;
  changed: boolean;
  bufferMin: number;
  transferMin: number;
  uncertaintyMin: { leg1: number; leg2: number; total: number };
  leg1: LegSnapshot;
  leg2: LegSnapshot;
  reasons: Reason[];
}

// ---------- Plan B ----------

export interface SeatInfo extends SourceAge {
  class: string;
  /** e.g. 'AVAILABLE-0042', 'GNWL 30/WL 24' */
  status: string;
  type: string;
}

export interface FareInfo extends SourceAge {
  class: string;
  totalFare: number;
  tatkal: boolean;
}

export interface ScoreBreakdown {
  total: number;
  /** Each 0..1 before weighting; arrival counts most, then seats, fare, transfer feasibility. */
  arrival: number;
  seats: number;
  fare: number;
  transfer: number;
}

export interface PlanBOption {
  /** 1-based; this is what "Reply 1, 2 or 3" refers to. */
  rank: number;
  trainNo: string;
  trainName: string;
  boardAt: string;
  alightAt: string;
  departure: { scheduled: IsoTime; projected: IsoTime; delayMin: number } & SourceAge;
  arrival: { scheduled: IsoTime; projected: IsoTime };
  durationMin: number;
  seats: SeatInfo[];
  vacantBerths?: { total: number; byClass: Record<string, number>; phase: string } & SourceAge;
  fares: FareInfo[];
  /** Expected platform at the interchange; always tentative. */
  platform?: { number: string; tentative: true } & SourceAge;
  coach?: { formation: string; platform?: string } & SourceAge;
  stops: { code: string; name: string }[];
  bookUrl: string;
  score: ScoreBreakdown;
  /** Short plain-language reasons, built from the score only (F3.1 may add Hinglish). */
  why: string[];
  warnings: string[];
  hinglish?: string;
}

export interface PlanB {
  generatedAt: IsoTime;
  /** The state and buffer that triggered it. */
  trigger: { state: RiskState; at: IsoTime };
  options: PlanBOption[];
}

// ---------- Alerts and notifications ----------

export type AlertKind =
  | 'STATE_CHANGE'
  | 'LIKELY_MISSED_REMINDER' // hourly while LIKELY_MISSED, with a fresh Plan B
  | 'WINDOW_REMINDER' // keep the WhatsApp 24 h window open (email with wa.me link)
  | 'ALTERNATIVE_CHOSEN'; // traveller picked an option: tell the family contact the new plan and ETA

export interface AlertRecipient {
  role: 'traveller' | 'family';
  name?: string;
  /** Present for the traveller (WhatsApp window and phone mapping live under this user). */
  userSub?: string;
  email?: string;
  phone?: E164;
  /** Preference AND verified opt-in as Track A sees it. Notifiers must re-check opt-in and the WA window. */
  channels: Record<Channel, boolean>;
}

export interface AlertEvent {
  id: string;
  kind: AlertKind;
  journeyId: string;
  createdAt: IsoTime;
  mode: Mode;
  /** Present when mode === 'replay': the alert text must carry the REPLAY label and the virtual time. */
  replay?: { recordedDate: string; virtualNow: IsoTime; speed: ReplaySpeed };
  previousState: RiskState | null;
  state: RiskState;
  snapshot: RiskSnapshot;
  planB?: PlanB;
  chosen?: ChosenAlternative;
  recipients: AlertRecipient[];
  /** Link to the journey page. */
  journeyUrl: string;
  /** Set by F3.4 when a Polly voice note exists (presigned, short-lived). */
  voiceNoteUrl?: string;
}

export type NotifyStatus = 'sent' | 'skipped' | 'failed';
export type SkipReason =
  | 'whatsapp_skipped_window_closed'
  | 'not_opted_in'
  | 'channel_disabled'
  | 'no_address'
  | 'rate_limited'
  /** Push: the traveller has no browser subscribed. */
  | 'no_subscription'
  /** Email: the address bounced permanently or marked us as spam (3.1). */
  | 'suppressed';

/** One NOTIFY# item per attempted send. A skipped WhatsApp alert must be followed by an email. */
export interface NotifyRecord {
  journeyId: string;
  alertId: string;
  channel: NotifyChannel;
  recipientRole: 'traveller' | 'family';
  status: NotifyStatus;
  skipReason?: SkipReason;
  providerMessageId?: string;
  error?: string;
  at: IsoTime;
}

// ---------- Choosing a Plan B option ----------

export interface ChooseAlternativeCommand {
  /** Omit to mean "the user's active journey that currently has a Plan B" (WhatsApp replies don't name one). */
  journeyId?: string;
  userSub: string;
  option: number;
  via: 'web' | 'whatsapp' | 'telegram';
}

export interface ChooseAlternativeResult {
  ok: boolean;
  journeyId?: string;
  chosen?: ChosenAlternative;
  /** Set when ok is false, e.g. 'no_plan_b', 'invalid_option', 'journey_not_found'. */
  reason?: string;
}

// ---------- HTTP API (all routes use the Cognito JWT authorizer; users only see their own data) ----------

export interface ErrorResponse {
  message: string;
  code?: string;
}

/** POST /journeys */
export interface CreateJourneyRequest {
  leg1: LegSpec;
  leg2: LegSpec;
  familyContact?: FamilyContactInput;
  minTransferMin?: number;
  mode?: Mode;
  /** Required when mode is 'replay'. */
  replay?: { recordedDate: string; speed?: ReplaySpeed };
}
export interface CreateJourneyResponse {
  journey: Journey;
}

export interface JourneySummary {
  id: string;
  leg1: LegSpec;
  leg2: LegSpec;
  interchange: string;
  mode: Mode;
  status: JourneyStatus;
  currentState?: RiskState;
  currentStateAt?: IsoTime;
  familyContactName?: string;
  createdAt: IsoTime;
}
/** GET /journeys */
export interface ListJourneysResponse {
  journeys: JourneySummary[];
}

/** GET /journeys/{id} */
export interface GetJourneyResponse {
  journey: Journey;
  /** Latest assessment; null until the first poll. */
  latest: RiskSnapshot | null;
  /** State history, newest first, each with its inputs (audit trail). */
  history: RiskSnapshot[];
  planB: PlanB | null;
  notifications: NotifyRecord[];
  /** Present for replay journeys. */
  replayClock?: ReplayClock;
}

/** POST /journeys/{id}/replay */
export interface SetReplayRequest {
  speed?: ReplaySpeed;
  action?: 'start' | 'pause' | 'reset';
}
export interface SetReplayResponse {
  replayClock: ReplayClock;
}

/** POST /journeys/{id}/choose */
export interface ChooseAlternativeRequest {
  option: number;
}
export interface ChooseAlternativeResponse {
  chosen: ChosenAlternative;
}

/** GET /journeys/{id}/planb/{trainNo}/route */
export interface RouteResponse {
  trainNo: string;
  geometry: GeoJsonFeature | null;
  stops: { code: string; name: string; lat?: number; lng?: number }[];
}

export const ApiRoutes = {
  createJourney: 'POST /journeys',
  listJourneys: 'GET /journeys',
  getJourney: 'GET /journeys/{id}',
  deleteJourney: 'DELETE /journeys/{id}', // stops monitoring; 204
  setReplay: 'POST /journeys/{id}/replay',
  choose: 'POST /journeys/{id}/choose',
  route: 'GET /journeys/{id}/planb/{trainNo}/route',
} as const;

// ---------- DynamoDB keys (single table `fogmode-<stage>`, TTL attribute `ttl`, GSI1 = GSI1PK/GSI1SK) ----------

export interface Key {
  PK: string;
  SK: string;
}

/** ISO timestamps sort lexicographically, so READING#/STATE#/PLANB#/NOTIFY# list newest-last by SK. */
export const Keys = {
  userProfile: (sub: string): Key => ({ PK: `USER#${sub}`, SK: 'PROFILE' }),
  /** Maps an inbound WhatsApp number to the user. */
  phone: (e164: E164): Key => ({ PK: `PHONE#${e164}`, SK: 'USER' }),
  /** Pending START <code> -> user or family contact; TTL 1 day. */
  waOptIn: (code: string): Key => ({ PK: `WAOPTIN#${code}`, SK: 'PENDING' }),

  journeyMeta: (id: string): Key => ({ PK: `JOURNEY#${id}`, SK: 'META' }),
  reading: (id: string, at: IsoTime): Key => ({ PK: `JOURNEY#${id}`, SK: `READING#${at}` }),
  state: (id: string, at: IsoTime): Key => ({ PK: `JOURNEY#${id}`, SK: `STATE#${at}` }),
  planB: (id: string, at: IsoTime): Key => ({ PK: `JOURNEY#${id}`, SK: `PLANB#${at}` }),
  notify: (id: string, at: IsoTime, channel: NotifyChannel, role: 'traveller' | 'family'): Key => ({
    PK: `JOURNEY#${id}`,
    SK: `NOTIFY#${at}#${channel}#${role}`,
  }),

  /** Journey META also carries these so a user's journeys are one GSI query. */
  journeyByUser: (sub: string, createdAt: IsoTime) => ({
    GSI1PK: `USER#${sub}`,
    GSI1SK: `JOURNEY#${createdAt}`,
  }),
  /** Shared live reading of one train run from one source, used by every journey on that train (Phase 2.1). */
  trainLive: (trainNo: string, startDate: string, source: string): Key => ({
    PK: `TRAIN#${trainNo}#${startDate}`,
    SK: `LIVE#${source}`,
  }),
  /** One browser's web-push subscription (1.5); id = hash of the endpoint. */
  pushSubscription: (sub: string, id: string): Key => ({ PK: `USER#${sub}`, SK: `PUSH#${id}` }),
  /** One-time Telegram deep-link token -> user or family contact (3.2); TTL 1 day. */
  telegramLink: (token: string): Key => ({ PK: `TGLINK#${token}`, SK: 'PENDING' }),
  /** Maps a Telegram chat to an account it is linked for (as traveller or family contact). */
  telegramChat: (chatId: string, sub: string, who: 'self' | 'family'): Key => ({
    PK: `TGCHAT#${chatId}`,
    SK: `LINK#${sub}#${who}`,
  }),
  /** An email address SES reported as a permanent bounce or a complaint (3.1). Lower-cased. */
  emailSuppression: (email: string): Key => ({
    PK: `SUPPRESS#${email.trim().toLowerCase()}`,
    SK: 'EMAIL',
  }),
  /** Prefix of every item of one journey (Query PK = this). */
  journeyPartition: (id: string): string => `JOURNEY#${id}`,
} as const;

/** SK prefixes for begins_with queries within a journey partition. */
/** SK prefix of a user's web-push subscriptions in the USER#<sub> partition. */
export const PUSH_SK_PREFIX = 'PUSH#';

export const SkPrefix = {
  reading: 'READING#',
  state: 'STATE#',
  planB: 'PLANB#',
  notify: 'NOTIFY#',
} as const;
