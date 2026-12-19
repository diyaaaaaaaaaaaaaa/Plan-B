/**
 * Normalise a phone number to E.164. Numbers without a country code get `defaultCountry` (+91).
 * Returns null if it can't be a valid number. Indian mobiles are 10 digits starting 6-9.
 */
export function normalizePhone(input: string, defaultCountry = '+91'): string | null {
  const raw = input.trim().replace(/[\s\-().]/g, '');
  if (raw === '') return null;
  let e164: string;
  if (raw.startsWith('+')) e164 = raw;
  else if (raw.startsWith('00')) e164 = `+${raw.slice(2)}`;
  else {
    const national = raw.replace(/^0/, '');
    e164 = `${defaultCountry}${national}`;
  }
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) return null;
  if (e164.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(e164)) return null;
  return e164;
}
