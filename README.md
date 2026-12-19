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

### 3. Twilio WhatsApp Sandbox

1. Create a Twilio account and verify your phone number.
2. Console > Messaging > Try it out > Send a WhatsApp message. Activate the sandbox.
3. Note the sandbox join code (`join <two-words>`). The sandbox number is **+1 415 523 8886**.
4. From each test phone, send `join <code>` to that number on WhatsApp. The sandbox session lasts 3 days, then each phone must rejoin. Opening a chat also opens a 24-hour window for free-form replies.
5. Trial accounts send only to **verified numbers** (up to 5): Console > Phone Numbers > Verified Caller IDs > add each test phone (Neha, pickup contact).
6. Trial limits: 50 sandbox messages per day, 1 message per 3 seconds.
7. Copy Account SID and Auth Token (Console home) into AWS Secrets Manager when F1.2 asks. Never commit them.
8. _Later:_ Sandbox settings > "When a message comes in" > paste `https://<api-id>.execute-api.ap-south-1.amazonaws.com/twilio/inbound`, method POST. The URL must match exactly what the signature check uses.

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

## Credits and licences

See [CREDITS.md](CREDITS.md).

## Deploy (dev)

```
# from repo root, esbuild must be on PATH
export PATH="$PWD/node_modules/.bin:$PATH"   # PowerShell: $env:PATH = "$PWD\node_modules\.bin;$env:PATH"
cd infra
sam build --config-env dev
sam deploy --config-env dev --parameter-overrides Stage=dev CreateBudget=true BudgetEmail=<your-email> SesSenderEmail=<ses-verified-sender>
```

## Teammate setup (dev2 stack)

The teammate deploys their own stack, `fogmode-dev2`, into the same AWS account. It gets its own table, bucket and functions, reads the existing `/fogmode/dev/*` SSM keys (`SsmPrefix`), creates no second budget, and keeps the recorder schedule off so the RailRadar monthly quota (500) is not spent twice.

1. Get the access-key `.csv` for IAM user `fogmode-dev-teammate` privately from the account owner.
2. Install Node 24+, AWS CLI v2 and SAM CLI. Check with `node -v`, `aws --version`, `sam --version`.
3. `aws configure --profile fogmode` → paste the key ID and secret, region `ap-south-1`, output `json`. Check with `aws sts get-caller-identity --profile fogmode`.
4. Clone the repo, then from its root run `npm install` and `npm test` (all tests should pass).
5. Check the shared keys are readable without printing them:
   `aws ssm get-parameters-by-path --path /fogmode/dev --recursive --profile fogmode --region ap-south-1 --query "Parameters[].Name"`
6. Verify your own email in SES (Console > SES > Identities, region ap-south-1) and your phone in Twilio (Verified Caller IDs). Join the WhatsApp sandbox by sending the join code to the sandbox number shown in the Twilio console.
7. Deploy your stack:

```
export PATH="$PWD/node_modules/.bin:$PATH"
npx tsc -b   # workspace packages are bundled from dist/
cd infra
sam build --config-env dev2
sam deploy --config-env dev2
```

Do not pass `--parameter-overrides` on the command line for dev2: it replaces every override in `samconfig.toml`, which would turn the recorder back on.

After the first dev2 deploy, copy the `TwilioWebhookUrl` stack output into Twilio Console > Try out WhatsApp > Inbound > Auto-Reply > Custom (method POST). Only one stack can receive WhatsApp replies at a time.
