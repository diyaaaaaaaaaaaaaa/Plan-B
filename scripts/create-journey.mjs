// Creates the real demo journey (12006 CDG->NDLS, then 15128 NDLS->LKO) through the deployed API.
// Usage:
//   node scripts/create-journey.mjs --token <ID_TOKEN> --date 2026-12-20 --dad-name Papa [--dad-phone +91...] [--dad-email x@y.z]
// Env alternatives: FOGMODE_ID_TOKEN, FOGMODE_API_URL. The token is never printed or saved.
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > -1 ? process.argv[i + 1] : d;
};
const token = arg('token', process.env.FOGMODE_ID_TOKEN);
const api = (
  arg('api', process.env.FOGMODE_API_URL) ??
  'https://h4k0m91cdh.execute-api.ap-south-1.amazonaws.com'
).replace(/\/$/, '');
const date = arg('date', '2026-12-20');
const dadPhone = arg('dad-phone');
const dadEmail = arg('dad-email');
if (!token) {
  console.error('Missing --token (your Cognito ID token; see README "Create a live journey").');
  process.exit(1);
}
if (!dadPhone && !dadEmail) {
  console.error('Pass --dad-phone and/or --dad-email for the family contact.');
  process.exit(1);
}
const body = {
  leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: date },
  leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: date },
  mode: 'live',
  familyContact: {
    name: arg('dad-name', 'Papa'),
    ...(dadPhone && { phone: dadPhone }),
    ...(dadEmail && { email: dadEmail }),
  },
};
const res = await fetch(`${api}/journeys`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: JSON.stringify(body),
});
const text = await res.text();
let j;
try {
  j = JSON.parse(text);
} catch {
  j = { raw: text };
}
if (!res.ok) {
  console.error(`HTTP ${res.status}:`, j.message ?? text);
  if (res.status === 401)
    console.error(
      'Token expired or wrong one: ID tokens last ~1 h. Copy the idToken again (not accessToken).',
    );
  process.exit(1);
}
const x = j.journey;
console.log(
  `Created journey ${x.id} (${x.leg1.trainNo} ${x.leg1.from}->${x.leg1.to}, then ${x.leg2.trainNo} ${x.leg2.from}->${x.leg2.to}) on ${date}`,
);
console.log(
  `Family contact: ${x.familyContact?.name} (opt-in: whatsapp ${x.familyContact?.optIn.whatsapp}, email ${x.familyContact?.optIn.email})`,
);
console.log(
  `Polling starts 1 h before 12006 leaves Kalka (about 05:15 IST). Watch: aws logs tail /aws/lambda/fogmode-dev-poller --profile fogmode --region ap-south-1 --follow`,
);
