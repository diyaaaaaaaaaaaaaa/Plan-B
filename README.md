# Fog Mode

Warns two-leg train travellers in North India's fog season when leg 1's delay will break leg 2, and hands them a ranked Plan B. Train data comes from third-party, unofficial APIs.

> Work in progress. Sections below are filled in as features land.

## Setup checklist (manual steps)

Nothing here is automated. Do these in order; steps marked _later_ need the deployed API URL (F0.2).

### 1. AWS account

1. Use region `ap-south-1` (Mumbai) for everything.
2. Install the AWS CLI and SAM CLI; run `aws configure` (or SSO) with a profile that can create IAM roles (including `iam:CreateServiceLinkedRole`, needed for Cognito email OTP).
3. Create a Budgets alert at $10 (the SAM stack also adds one in F0.2).

### 2. SES (email OTP and alerts)

1. SES console (region `ap-south-1`) > Identities > Create identity > Email address. Use the sender address, e.g. `alerts@<your-domain>` or a personal mailbox.
2. Open the verification email and click the link. Status must read **Verified**.
3. Repeat for **every test recipient** (your own login email, Neha demo email, the pickup contact email). In sandbox mode SES delivers only to verified addresses.
4. Note the identity ARN; the SAM template needs it for Cognito (`EmailSendingAccount = DEVELOPER`).
5. Production access (optional, may take 1+ days; start early): SES > Account dashboard > Request production access. Mail type: Transactional. Website URL: the Amplify URL (add when known). Describe: one-time login codes and journey alerts, sent only to users who sign up, with a one-click opt-out link and bounce/complaint handling.
6. Limits to remember in sandbox: 200 messages per 24 h, 1 per second.

### 3. Twilio WhatsApp ("Try out WhatsApp" flow)

We use the new Console "Try out WhatsApp" flow, not the legacy sandbox.

1. Create a Twilio account and verify your phone number.
2. Console > Messaging > Try it out > Send a WhatsApp message. Note the sender number **+1 737 250 8034** and the join phrase **`join twilio-trial`**.
3. From each test phone (traveller and family contact), send `join twilio-trial` to +1 737 250 8034 on WhatsApp. A message from the user opens a 24-hour window for free-form replies. We do not know whether the 3-day join expiry of the old sandbox applies here, so reminder emails always include the rejoin link.
4. Trial accounts send only to **verified numbers**: add each test phone (Prachi, her father) under Verified Caller IDs. Trial limits (messages per day, 1 message per 3 seconds) still apply; check the Console for current numbers.
5. Account SID and Auth Token are stored in SSM Parameter Store (SecureString) as `/fogmode/dev/twilio/accountSid` and `/fogmode/dev/twilio/authToken`. Never commit them.
6. _Later:_ on the Try out page, set the inbound webhook under **Inbound > Auto-Reply > Custom**: paste `<ApiUrl>/twilio/inbound` (the full URL, no stage segment), method POST. The URL must match exactly what the signature check uses.

### 4. Train data API keys (needed for F0.3)

1. irctc.dev: sign in with Google for the free credits; copy the API key.
2. RailRadar: create an account at railradar.in; free plan is 500 requests/month, 30/min, non-commercial; copy the key.
3. Store both in Secrets Manager or SSM Parameter Store; for local probing, put them in `.env.local` (git-ignored). Never commit keys, and strip auth headers from anything saved to `fixtures/`.

## Run the web app locally

```
cp web/.env.example web/.env.local   # fill from: sam list stack-outputs --stack-name fogmode-dev
npm run dev -w @fogmode/web          # http://localhost:5173 (allowed by the API's CORS)
```

Sign-up needs an SES-verified email while SES is in sandbox. Add the Amplify URL to `CorsOrigins` when hosting.

## Create a live journey (until the journey page exists)

1. Run the web app (`npm run dev -w @fogmode/web`), open http://localhost:5173 and sign in.
2. Open browser DevTools (F12), then the **Application** tab, then **Local Storage**, then `http://localhost:5173`.
3. Find the key that looks like `CognitoIdentityServiceProvider.<clientId>.<yourUserId>.idToken` and copy its **value** (a long `eyJ...` string). Use the **idToken**, not `accessToken`. It expires after about an hour; copy it again if you get 401.
4. Run (your profile needs an email and a mobile number first):

```
node scripts/create-journey.mjs --token <ID_TOKEN> --date 2026-12-20 --dad-name Papa --dad-phone +91XXXXXXXXXX --dad-email dad@example.com
```

Polling starts one hour before 12006 leaves Kalka. Follow it with
`aws logs tail /aws/lambda/fogmode-dev-poller --profile fogmode --region ap-south-1 --follow`.

## Credits and licences

See [CREDITS.md](CREDITS.md).

## Deploy (dev)

```
# from repo root, esbuild must be on PATH
export PATH="$PWD/node_modules/.bin:$PATH"   # PowerShell: $env:PATH = "$PWD\node_modules\.bin;$env:PATH"
npm run bundle                               # bundles functions that import @fogmode/* into .build/
cd infra
sam build --config-env dev
sam deploy --config-env dev --parameter-overrides Stage=dev CreateBudget=true BudgetEmail=<your-email> SesSenderEmail=<ses-verified-sender>
```
