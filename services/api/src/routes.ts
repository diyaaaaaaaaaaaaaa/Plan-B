import { defaultProfile, parseProfileUpdate, type Claims, type Profile } from './profile.js';

export interface Store {
  getProfile(sub: string): Promise<Profile | undefined>;
  /** Create only if absent; returns the stored item. */
  createProfile(sub: string, profile: Profile): Promise<Profile>;
  updateProfile(sub: string, patch: Partial<Profile>): Promise<Profile>;
}

export interface Req {
  routeKey: string;
  /** Verified JWT claims from the API Gateway authorizer. */
  claims: (Claims & Record<string, unknown>) | undefined;
  body: string | undefined;
}
export interface Res {
  statusCode: number;
  body: string;
}

const json = (statusCode: number, data: unknown): Res => ({
  statusCode,
  body: JSON.stringify(data),
});

/** Every route is keyed by the caller's own `sub`: users can only reach their own data. */
export async function route(req: Req, store: Store, nowIso: string): Promise<Res> {
  const sub = req.claims?.sub;
  if (!sub) return json(401, { message: 'Unauthorized' });

  if (req.routeKey === 'GET /profile') {
    const existing = await store.getProfile(sub);
    return json(
      200,
      existing ?? (await store.createProfile(sub, defaultProfile(req.claims!, nowIso))),
    );
  }

  if (req.routeKey === 'PUT /profile') {
    let body: unknown;
    try {
      body = req.body ? JSON.parse(req.body) : undefined;
    } catch {
      return json(400, { message: 'Body is not valid JSON' });
    }
    const parsed = parseProfileUpdate(body);
    if (!parsed.ok) return json(400, { message: parsed.error });
    if (!(await store.getProfile(sub)))
      await store.createProfile(sub, defaultProfile(req.claims!, nowIso));
    return json(200, await store.updateProfile(sub, { ...parsed.value, updatedAt: nowIso }));
  }

  return json(404, { message: 'Not found' });
}
