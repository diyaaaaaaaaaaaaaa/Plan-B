import { idToken } from './auth';

export interface Profile {
  email: string;
  phone: string;
  emailAlerts: boolean;
  whatsappAlerts: boolean;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${import.meta.env.VITE_API_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await idToken()}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error((data as { message?: string }).message ?? `Request failed (${res.status})`);
  return data as T;
}

export const getProfile = () => call<Profile>('GET', '/profile');
export const saveProfile = (p: Pick<Profile, 'emailAlerts' | 'whatsappAlerts'>) =>
  call<Profile>('PUT', '/profile', p);
