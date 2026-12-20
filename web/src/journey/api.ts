import type {
  ChooseAlternativeResponse,
  CreateJourneyRequest,
  CreateJourneyResponse,
  GetJourneyResponse,
  ListJourneysResponse,
  ReplayAction,
  ReplaySpeed,
  RiskState,
  RouteResponse,
  SetReplayResponse,
} from '@fogmode/core';
import { idToken } from '../auth';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.VITE_API_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await idToken()}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Could not reach Fog Mode. Check your connection and try again.', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
  if (!res.ok)
    throw new ApiError(
      data.message ?? `Something went wrong (${res.status})`,
      res.status,
      data.code,
    );
  return data as T;
}

export const listJourneys = () => call<ListJourneysResponse>('GET', '/journeys');
export const getJourney = (id: string) =>
  call<GetJourneyResponse>('GET', `/journeys/${encodeURIComponent(id)}`);
export const createJourney = (r: CreateJourneyRequest) =>
  call<CreateJourneyResponse>('POST', '/journeys', r);
export const stopJourney = (id: string) =>
  call<void>('DELETE', `/journeys/${encodeURIComponent(id)}`);
export const getRoute = (id: string, trainNo: string) =>
  call<RouteResponse>(
    'GET',
    `/journeys/${encodeURIComponent(id)}/planb/${encodeURIComponent(trainNo)}/route`,
  );
export const chooseOption = (id: string, option: 1 | 2 | 3) =>
  call<ChooseAlternativeResponse>('POST', `/journeys/${encodeURIComponent(id)}/choose`, { option });
export interface VoiceNote {
  at: string;
  state: RiskState;
  url: string;
}
export const getVoiceNotes = (id: string) =>
  call<{ notes: VoiceNote[] }>('GET', `/journeys/${encodeURIComponent(id)}/voice`);
export const setReplay = (id: string, b: { action?: ReplayAction; speed?: ReplaySpeed }) =>
  call<SetReplayResponse>('POST', `/journeys/${encodeURIComponent(id)}/replay`, b);
