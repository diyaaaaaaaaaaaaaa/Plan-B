import { deleteAccount, type AccountDeps } from './account.js';
import { defaultProfile, parseProfileUpdate, type Claims, type Profile } from './profile.js';
import { parseSubscription, subscriptionId, type PushSubscriptionInput } from './push.js';

export interface Store {
  getProfile(sub: string): Promise<Profile | undefined>;
  /** Create only if absent; returns the stored item. */
  createProfile(sub: string, profile: Profile): Promise<Profile>;
  updateProfile(sub: string, patch: Partial<Profile>): Promise<Profile>;
}

/** Web push (1.5) and account deletion (1.7). Separate from Store so the profile routes stay as they were. */
export interface MoreDeps {
  pushPublicKey(): Promise<string>;
  savePush(sub: string, id: string, s: PushSubscriptionInput, nowIso: string): Promise<void>;
  deletePush(sub: string, id: string): Promise<void>;
  account: AccountDeps;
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
export async function route(req: Req, store: Store, nowIso: string, more?: MoreDeps): Promise<Res> {
  const sub = req.claims?.sub;
  if (!sub) return json(401, { message: 'Unauthorized' });
  const body = (): { ok: true; v: unknown } | { ok: false } => {
    try {
      return { ok: true, v: req.body ? JSON.parse(req.body) : undefined };
    } catch {
      return { ok: false };
    }
  };

  if (more && req.routeKey === 'GET /push/key')
    return json(200, { publicKey: await more.pushPublicKey() });

  if (
    more &&
    (req.routeKey === 'POST /push/subscribe' || req.routeKey === 'DELETE /push/subscribe')
  ) {
    const b = body();
    if (!b.ok) return json(400, { message: 'Body is not valid JSON' });
    if (req.routeKey === 'DELETE /push/subscribe') {
      const endpoint = (b.v as { endpoint?: unknown } | undefined)?.endpoint;
      if (typeof endpoint !== 'string') return json(400, { message: 'endpoint is required' });
      await more.deletePush(sub, subscriptionId(endpoint));
      return json(200, { ok: true });
    }
    const parsed = parseSubscription(b.v);
    if (!parsed.ok) return json(400, { message: parsed.error });
    await more.savePush(sub, subscriptionId(parsed.value.endpoint), parsed.value, nowIso);
    return json(201, { ok: true });
  }

  if (more && req.routeKey === 'DELETE /me') {
    // Asking for the word in the body guards against a stray or replayed DELETE.
    const b = body();
    if (!b.ok || (b.v as { confirm?: unknown } | undefined)?.confirm !== 'DELETE')
      return json(400, { message: 'Send {"confirm":"DELETE"} to delete your account' });
    const username = req.claims?.['cognito:username'];
    if (typeof username !== 'string' || !username)
      return json(400, { message: 'No user name in token' });
    return json(200, { deleted: await deleteAccount(sub, username, more.account) });
  }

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
