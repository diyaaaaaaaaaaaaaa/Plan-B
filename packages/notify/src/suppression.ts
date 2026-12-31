/**
 * 3.1: SES bounce and complaint handling. SES publishes events for our configuration set to an SNS topic; the
 * ses-feedback Lambda turns permanent bounces and complaints into SUPPRESS#<email> items, and the email notifier
 * skips those addresses. Transient (soft) bounces are not suppressed: the mailbox may simply be full today.
 */
export interface Suppression {
  email: string;
  reason: 'bounce' | 'complaint';
  /** e.g. "Permanent/General" or the complaint feedback type. */
  detail?: string;
}

interface Recipient {
  emailAddress?: string;
}

interface SesEvent {
  /** Event publishing (configuration set) uses eventType; identity notifications use notificationType. */
  eventType?: string;
  notificationType?: string;
  bounce?: { bounceType?: string; bounceSubType?: string; bouncedRecipients?: Recipient[] };
  complaint?: { complaintFeedbackType?: string; complainedRecipients?: Recipient[] };
}

export function parseSesFeedback(message: string): Suppression[] {
  let e: SesEvent;
  try {
    e = JSON.parse(message) as SesEvent;
  } catch {
    return [];
  }
  const type = e.eventType ?? e.notificationType;
  const emails = (rs: Recipient[] | undefined) =>
    (rs ?? [])
      .map((r) => r.emailAddress?.trim().toLowerCase())
      .filter((x): x is string => Boolean(x && x.includes('@')));
  if (type === 'Bounce' && e.bounce?.bounceType === 'Permanent')
    return emails(e.bounce.bouncedRecipients).map((email) => ({
      email,
      reason: 'bounce' as const,
      detail: `Permanent/${e.bounce?.bounceSubType ?? 'General'}`,
    }));
  if (type === 'Complaint')
    return emails(e.complaint?.complainedRecipients).map((email) => ({
      email,
      reason: 'complaint' as const,
      detail: e.complaint?.complaintFeedbackType,
    }));
  return [];
}
