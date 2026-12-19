// Wire types for api.railradar.in/v1, derived from fixtures/railradar/*.json (captured 2026-12-19).
// Auth: `Authorization: Bearer <key>`. Envelope: { success, data, meta }.

export interface RrMeta {
  timestamp: string; // ISO with +05:30
  traceId: string;
  source: string; // seen: 'hybrid'
  executionTime: number;
}
export interface RrEnvelope<T> {
  success: boolean;
  data: T;
  meta: RrMeta;
}

export interface RrStationRef {
  code: string;
  name: string;
  lat?: number;
  lng?: number;
}

// GET /trains/{n}/live?date=YYYY-MM-DD
export interface RrLiveRouteStop {
  sequence: number;
  stationCode: string;
  stationName: string;
  isHalt: boolean;
  status: string; // seen: 'departed'
  coachPosition?: string;
  scheduledArrival?: string; // ISO +05:30
  scheduledDeparture?: string;
  actualArrival?: string;
  actualDeparture?: string;
  delayArrival?: number;
  delayDeparture?: number;
  provenance?: string; // seen: 'observed'
  arrivalDay?: number;
  departureDay?: number;
  platform?: string;
  distance: number;
  speedToNextStationKmph?: number;
}
export interface RrLiveData {
  trainNumber: string;
  trainName: string;
  startDate: string;
  lastUpdatedAt: string; // ISO +05:30 = freshness of the report
  status: string; // seen: 'completed', 'cancelled'
  train: {
    number: string;
    name: string;
    type: string;
    category: string;
    source: RrStationRef;
    destination: RrStationRef;
    runDays: string[]; // lowercase 'mon'..
    distance: number;
    duration: number;
    avgSpeed: number;
    maxSpeed: number;
    totalHalts: number;
    returnTrain: string;
    coachPosition: string;
  };
  isLive: boolean;
  trackingMode: string; // seen: 'real-time', 'none'
  previousHalt?: { stationCode: string; stationName: string; sequence: number; distance: number };
  delayMinutes?: number; // absent when cancelled
  currentLocation?: {
    stationCode: string;
    stationName: string;
    sequence: number;
    status: string; // seen: 'at-station'
    isHalt: boolean;
    distanceFromOriginKm: number;
    distanceFromLastStationKm: number;
    speedKmh: number;
    bearingDegrees: number;
    delayMinutes: number;
  };
  route: RrLiveRouteStop[]; // empty when cancelled
  exceptions: { type: string; message: string }[]; // e.g. CANCELLED
}

// GET /trains/{n}  -> { train, route }
export interface RrScheduleStop {
  sequence: number;
  station: RrStationRef;
  isHalt: boolean;
  platform?: string;
  speedToNextStationKmph?: number;
  arrival?: string; // HH:mm
  arrivalDay?: number;
  departure?: string;
  departureDay?: number;
  distance: number;
  isReversal: boolean;
  isReversed: boolean;
  legIndex: number;
  coachPosition?: string;
}

// GET /stations/{code}/live?hours=
export interface RrBoardTrain {
  train: {
    number: string;
    name: string;
    type: string;
    source: string;
    destination: string;
    runDays: string[];
  };
  stop: {
    sequence: number;
    arrival: string | null;
    departure: string | null;
    day: number;
    departureDay: number;
    distance: number;
    isHalt: boolean;
    platform?: string;
  };
  live: { type: string; startDate: string; expectedDepartureTime?: string; delayMinutes: number }; // type: at-station|upcoming|not-started|departed|cancelled|scheduled
}
export interface RrBoardData {
  station: {
    code: string;
    name: string;
    city: string;
    elevation_m: number;
    lat: number;
    lng: number;
  };
  window: { from: string; to: string; hoursBack: number; hoursAhead: number };
  trains: RrBoardTrain[];
  count: number;
}

// GET /trains/between/{from}/{to}?date=
export interface RrBetweenTrain {
  train: {
    number: string;
    name: string;
    type: string;
    runDays: string[];
    runningDaysBitmap: number;
  };
  from: {
    code: string;
    name: string;
    city: string;
    departure: string;
    day: number;
    sequence: number;
  };
  to: { code: string; name: string; city: string; arrival: string; day: number; sequence: number };
  distance: number;
  duration: number;
  totalHaltsBetween: number;
}
export interface RrBetweenData {
  from: { code: string; name: string };
  to: { code: string; name: string };
  trains: RrBetweenTrain[];
  count: number;
}

// GET /trains/{n}/route?stops=true
export interface RrRouteData {
  trainNumber: string;
  format: string;
  stops: { sequence: number; code: string; name: string; lat: number; lng: number }[];
  geojson: {
    type: 'Feature';
    properties: { trainNumber: string };
    geometry: { type: 'LineString'; coordinates: [number, number][] }; // lng,lat per GeoJSON
  };
}

// GET /trains/{n}/coaches/{station}
export interface RrCoachPositionData {
  trainNumber: string;
  trainName: string;
  station: { code: string; name: string; platform: string };
  reversal: boolean;
  totalCoaches: number;
  formation: string;
  rake: {
    position: number;
    code: string;
    classType: string;
    className: string;
    category: string;
    totalBerths: number;
    hasSeats: boolean;
  }[];
  blueprints: Record<
    string,
    {
      classCode: string;
      className: string;
      totalBerths: number;
      hasSeats: boolean;
      cabins: unknown[];
    }
  >;
}

// GET /trains/exceptions?type=
export interface RrExceptionTrain {
  trainNumber: string;
  trainName: string;
  trainType: string;
  startDate: string; // YYYY-MM-DD
  sourceStation: { code: string; name: string };
  destinationStation: { code: string; name: string };
  status: string;
  primaryType: string; // CANCELLED|...|MULTIPLE
  message: string;
  exceptions: { type: string; message: string }[];
  lastUpdatedAt: string;
}
export interface RrExceptionsData {
  summary: {
    total: number;
    cancelled: number;
    partiallyCancelled: number;
    partialSource: number;
    partialDestination: number;
    diverted: number;
    rescheduled: number;
    updatedAt: string;
  };
  trains: RrExceptionTrain[];
}
