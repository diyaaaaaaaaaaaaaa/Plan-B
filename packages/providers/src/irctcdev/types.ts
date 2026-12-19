// Wire types for api.irctc.dev, derived from fixtures/irctcdev/*.json (captured 2026-12-19). Auth: `x-api-key` header.
// Only fields seen in real responses. Error bodies: { success:false, code, error, message }.

export interface IrctcError {
  success: false;
  code: string; // seen: NO_LIVE_DATA (404), INTERNAL_SERVER_ERROR (500), SEAT_AVAILABILITY_ERROR (400)
  error: string;
  message: string;
}

export interface IrctcTrainSummary {
  trainNo: string;
  trainName: string;
  trainType: string;
  fromStation: string;
  toStation: string;
  fromStationName: string;
  toStationName: string;
  trainSrc: string;
  trainDstn: string;
  departure: string; // HH:mm at fromStation
  arrival: string; // HH:mm at toStation
  durationMin: number;
  durationStr: string;
  runningDays: string[]; // 'Mon'..'Sun'
}
export interface IrctcSearchResponse {
  success: boolean;
  data: IrctcTrainSummary[];
  source: string;
  isLive: boolean;
}

export interface IrctcScheduleStop {
  seq: number;
  code: string;
  name: string;
  arrival: string | null; // HH:mm
  departure: string | null;
  arrivalMin: number | null;
  departureMin: number | null;
  dayOffset: number;
  arrivalDayOffset: number | null;
  haltMinutes: number;
  distanceKm: number;
  lat: number;
  lng: number;
}
export interface IrctcScheduleResponse {
  success: boolean;
  data: {
    trainNo: string;
    trainName: string;
    trainType: string;
    runningDays: string[];
    totalDistance: number;
    originCode: string;
    destinationCode: string;
    stationCodes: string[];
    stations: IrctcScheduleStop[];
    convertedAt: string;
    dataVersion: number;
    source: string;
  };
  source: string;
}

// GET /api/v1/live/:trainNo?date=YYYY-MM-DD  (date = day train left its source)
export interface IrctcLiveStop {
  stationName: string; // NOTE: no station code
  day: number;
  date: string; // 'DD-Mon'
  arrives: string | null;
  departs: string | null;
  delayMin: number;
  delayStr: string;
  isOnTime: boolean;
  status: string; // seen: 'upcoming'
  distanceKm: number;
}
export interface IrctcLiveResponse {
  success: boolean;
  data: {
    trainNumber: string;
    trainName: string;
    currentLocation: string; // station NAME
    locationStatus: string; // seen: 'yet to start'
    currentDelayMin: number | null;
    currentDelayStr: string | null;
    lastUpdated: string; // 'DD Mon YYYY HH:mm' (no timezone)
    totalDistanceKm: number;
    totalHalts: number;
    stops: IrctcLiveStop[];
    updatedAt: string;
  };
  source: string;
}

export interface IrctcBoardSide {
  isSource?: boolean;
  isDestination?: boolean;
  scheduled: string;
  actualOrEstimated: string;
  delay: string;
  delayMinutes: number;
  status: string; // seen: 'ON_TIME'
}
export interface IrctcBoardTrain {
  trainNo: string;
  trainName: string;
  route: string;
  trainType: string;
  platform: { number: string; isProvisional: boolean };
  hasCoachPosition: boolean;
  arrival: IrctcBoardSide;
  departure: IrctcBoardSide;
}
export interface IrctcBoardResponse {
  success: boolean;
  stationCode: string;
  stationName: string;
  totalTrains: number;
  trains: IrctcBoardTrain[];
  hours: number;
  toStation: string | null;
  queryTime: string;
}

export interface IrctcAvailabilityResponse {
  success: boolean;
  trainNumber: string;
  trainName: string;
  from: string;
  to: string;
  date: string; // DD-MM-YYYY (request format)
  class: string;
  quota: string;
  availability: {
    date: string; // YYYY-MM-DD
    status: string; // e.g. 'GNWL 30/WL 24'
    type: string; // e.g. 'WAITLIST'
    currentBooking: string;
    reason: string | null;
  }[];
  bookingConfig: { maxPassengers: number; applicableBerthTypes: string[] };
  source: string;
  syncedAt: string;
}

export interface IrctcChartVacantResponse {
  success: boolean;
  trainNumber: string;
  trainName: string;
  boardingStation: string;
  boardingDetails: { code: string; userBoardingDate: string; dayOffset: number };
  originStation: string;
  originJourneyDate: string;
  from: string;
  to: string;
  date: string;
  chartStatus: {
    isChartPrepared: boolean;
    phase: string; // seen: FIRST_CHART
    firstChartTime: string | null;
    currentChartTime: string | null;
    remoteStation: string;
    nextRemoteStation: string;
  };
  totalVacantBerths: number;
  summaryByClass: Record<string, number>;
  vacantBerths: {
    coach: string;
    class: string;
    berthNo: number;
    berthType: string;
    berthCode: string;
    cabin: string;
    from: string;
    to: string;
  }[];
  coaches: unknown[];
  source: string;
  syncedAt: string;
}

export interface IrctcFareResponse {
  success: boolean;
  trainNumber: string;
  trainName: string;
  from: string;
  to: string;
  quota: string;
  category: string;
  availableClasses: { code: string; name: string }[];
  availableQuotas: { code: string; name: string }[];
  totalClasses: number;
  fares: {
    class: string;
    className: string;
    totalFare: number;
    breakup: {
      baseFare: number;
      reservationCharge: number;
      superfastCharge: number;
      gst: number;
      cateringCharge: number;
      dynamicFare: number;
    };
  }[];
}

export interface IrctcCancelledResponse {
  success: boolean;
  date: string; // DD-MM-YYYY
  dateISO: string;
  total: number;
  fullyCancelledCount: number;
  partiallyCancelledCount: number;
  trains: {
    trainNumber: string;
    trainName: string;
    source: string; // station NAME
    destination: string;
    trainType: string;
    isPartial: boolean;
    cancellationType: string; // seen: PARTIALLY_CANCELLED
    cancelledFromStation?: string;
    cancelledToStation?: string;
    startDate: string; // DD-MM-YYYY
    railwayTimestamp: string;
  }[];
  syncedAt: string;
  isArchivedFallback: boolean;
}
