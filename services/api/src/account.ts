/**
 * Phase 1.7 "Delete my account" (DPDP Act 2023): removes everything stored about the user.
 * Order matters: data first, the sign-in last, so a failure part-way can simply be retried by signing in again.
 *
 * Removed: every journey (META, readings, states, Plan Bs, notification records), its polling schedule and its voice
 * notes in S3; the USER# partition (profile, family contact, WhatsApp/Telegram state, push subscriptions); the PHONE#
 * links of the traveller's and family contact's numbers; the TGCHAT# links of their Telegram chats; the Cognito user.
 * Left to expire on their own TTL: one-time WhatsApp START codes (1 day) and email opt-out tokens (60 days). They hold
 * only the opaque user id, which no longer resolves to anything.
 * Not ours to delete: messages already delivered by Twilio/SES/push services.
 */
export interface AccountDeps {
  journeyIds(sub: string): Promise<string[]>;
  /** Deletes every item in JOURNEY#<id>; returns how many. */
  deleteJourneyItems(journeyId: string): Promise<number>;
  deleteSchedule(journeyId: string): Promise<void>;
  /** Deletes voice/<id>/ in S3; returns how many objects. */
  deleteVoiceNotes(journeyId: string): Promise<number>;
  getProfile(sub: string): Promise<
    | {
        phone?: string;
        telegram?: { chatId?: string };
        familyContact?: { phone?: string; telegram?: { chatId?: string } };
      }
    | undefined
  >;
  /** PHONE#<phone>/USER only if it still points at this user; PHONE#<phone>/FAMILY#<sub> always. */
  deletePhoneLinks(sub: string, phones: { self?: string; family?: string }): Promise<void>;
  /** TGCHAT#<chatId>/LINK#<sub>#self|family (3.2). */
  deleteTelegramLinks(sub: string, chats: { self?: string; family?: string }): Promise<void>;
  /** Deletes every item in USER#<sub>; returns how many. */
  deleteUserItems(sub: string): Promise<number>;
  deleteLogin(username: string): Promise<void>;
}

export interface DeletionSummary {
  journeys: number;
  items: number;
  voiceNotes: number;
}

export async function deleteAccount(
  sub: string,
  username: string,
  d: AccountDeps,
): Promise<DeletionSummary> {
  const out: DeletionSummary = { journeys: 0, items: 0, voiceNotes: 0 };
  for (const id of await d.journeyIds(sub)) {
    await d.deleteSchedule(id); // first, so no poll recreates items while we delete
    out.voiceNotes += await d.deleteVoiceNotes(id);
    out.items += await d.deleteJourneyItems(id);
    out.journeys++;
  }
  const p = await d.getProfile(sub);
  await d.deletePhoneLinks(sub, {
    self: p?.phone || undefined,
    family: p?.familyContact?.phone || undefined,
  });
  await d.deleteTelegramLinks(sub, {
    self: p?.telegram?.chatId || undefined,
    family: p?.familyContact?.telegram?.chatId || undefined,
  });
  out.items += await d.deleteUserItems(sub);
  await d.deleteLogin(username);
  return out;
}
