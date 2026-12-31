export interface Profile {
  email: string;
  phone: string;
  emailAlerts: boolean;
  /** Preference only; WhatsApp consent/verification arrives in F1.2. */
  whatsappAlerts: boolean;
  /** Web push to this user's subscribed browsers (1.5). Absent on older profiles = on. */
  pushAlerts?: boolean;
  /** 3.4: alerts to the linked Telegram chat. Absent = on. */
  telegramAlerts?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Claims {
  sub?: string;
  email?: string;
  phone_number?: string;
}

export function defaultProfile(claims: Claims, nowIso: string): Profile {
  return {
    email: claims.email ?? '',
    phone: claims.phone_number ?? '',
    emailAlerts: true,
    whatsappAlerts: false,
    pushAlerts: true,
    telegramAlerts: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

const EDITABLE = ['emailAlerts', 'whatsappAlerts', 'pushAlerts', 'telegramAlerts'] as const;
type Editable = (typeof EDITABLE)[number];
export type ProfileUpdate = Partial<Pick<Profile, Editable>>;

/** Only the channel preferences are editable; anything else is rejected, not ignored. */
export function parseProfileUpdate(
  body: unknown,
): { ok: true; value: ProfileUpdate } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { ok: false, error: 'Body must be a JSON object' };
  const value: ProfileUpdate = {};
  for (const [k, v] of Object.entries(body)) {
    if (!(EDITABLE as readonly string[]).includes(k))
      return { ok: false, error: `Unknown field: ${k}` };
    if (typeof v !== 'boolean') return { ok: false, error: `${k} must be true or false` };
    value[k as Editable] = v;
  }
  if (Object.keys(value).length === 0) return { ok: false, error: 'Nothing to update' };
  return { ok: true, value };
}
