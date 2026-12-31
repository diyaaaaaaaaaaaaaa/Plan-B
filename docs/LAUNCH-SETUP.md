# Phase 0 + 1: what the owners do by hand

The code for Phase 0 and Phase 1 is in the repo. These steps need your accounts, so they can't be automated from here.
Do them roughly in this order. Commands assume `AWS_PROFILE=fogmode` and region `ap-south-1`.

## 1. Rotate the leaked Twilio token (0.3), today

1. Twilio Console → Account → API keys & tokens → **Auth tokens** → create a secondary token, then **promote** it.
   Promoting revokes the old token.
2. Store the new token (the value is never echoed):
   ```bash
   read -s TOKEN && aws ssm put-parameter --name /fogmode/dev/twilio/authToken --type SecureString --overwrite --value "$TOKEN" && unset TOKEN
   ```
3. If irctc.dev or RailRadar keys were ever pasted anywhere public, regenerate them in each provider's dashboard and
   overwrite `/fogmode/dev/irctcdev/apiKey` and `/fogmode/dev/railradar/apiKey` the same way.

## 2. Budget alerts and cost tags (0.2)

1. Redeploy dev with your email, so the account-wide budget (alerts at $5 / $20 / $50) is created or updated:
   ```bash
   npm run bundle && cd infra && sam build --config-env dev && sam deploy --config-env dev --parameter-overrides "Stage=dev SsmPrefix=/fogmode/dev CreateBudget=true RecorderEnabled=true BudgetEmail=YOU@example.com SesSenderEmail=SENDER@example.com"
   ```
2. Billing console → **Cost allocation tags** → activate `app` and `stage` (they show up about 24 h after the first
   tagged deploy).
3. Done when the test email arrives. To force one, temporarily set a $0.01 threshold in the Budgets console.

## 3. Prod stack (0.1)

1. Copy the provider keys and the Twilio values into the prod prefix (or create new prod keys):
   `/fogmode/prod/irctcdev/apiKey`, `/fogmode/prod/railradar/apiKey`, `/fogmode/prod/twilio/accountSid`,
   `/fogmode/prod/twilio/authToken` (all SecureString).
2. Create the web-push keys for prod (1.5). The private key is never printed:
   ```bash
   AWS_PROFILE=fogmode node scripts/vapid-keys.mjs --prefix /fogmode/prod --subject mailto:YOU@example.com
   ```
   (Do the same with `--prefix /fogmode/dev` to test push on dev.)
3. Deploy prod. The prod parameters are in `infra/samconfig.toml`; add the personal ones on the command line:
   ```bash
   npm run bundle && cd infra && sam build --config-env prod && sam deploy --config-env prod --parameter-overrides "Stage=prod SsmPrefix=/fogmode/prod CreateBudget=false RecorderEnabled=false CorsOrigins=https://fogmode.vercel.app WebBaseUrl=https://fogmode.vercel.app SesSenderEmail=SENDER@example.com AlarmEmail=YOU@example.com"
   ```
4. Confirm the "AWS Notification - Subscription Confirmation" email for the ops alarms.
5. Note the outputs (`sam list stack-outputs --stack-name fogmode-prod`): `ApiUrl`, `UserPoolId`, `UserPoolClientId`.
6. SES: the prod sender must be verified in SES (ap-south-1). While SES is in sandbox, every recipient must be verified
   too; production access is Phase 3.1.

## 4. Vercel (1.1, 1.2)

1. vercel.com → Add New → Project → import `diyaaaaaaaaaaaaaa/Plan-B`.
2. **Root Directory: `web`**. Framework preset Vite (`web/vercel.json` already sets build, output, rewrites and
   headers). Keep "Include files outside the root directory" on: the app builds `packages/core` from source.
3. Environment variables (Production):
   - `VITE_API_URL` = prod `ApiUrl`
   - `VITE_COGNITO_USER_POOL_ID` = prod `UserPoolId`
   - `VITE_COGNITO_CLIENT_ID` = prod `UserPoolClientId`
   - `VITE_CONTACT_EMAIL` = the address for privacy requests (shown on /privacy and /terms)
4. Deploy. If the project name `fogmode` is taken, Vercel gives another URL. Put that exact origin in `CorsOrigins` and
   `WebBaseUrl` in `infra/samconfig.toml` and redeploy prod.
5. Done when the URL opens on a phone and shows the sign-in screen, and journeys load after signing in.

## 5. CI and branches (0.4, 0.5)

1. CI runs on every push and pull request (`.github/workflows/ci.yml`). Check the first run under the repo's
   **Actions** tab.
2. Repo Settings → Branches → add a rule for `main`: require a pull request, and require the `CI / check` status.
3. Agree with Prachi: short branches, pull requests into `main`, and `main` always deployable.

## 6. Domain (0.6, optional)

Buy the domain, add it in Vercel → Project → Domains, and follow the DNS records Vercel shows. Then update
`CorsOrigins` / `WebBaseUrl` and redeploy prod. A domain is also needed for SES DKIM in Phase 3.1.

## 7. Check on a real phone

- Android Chrome: menu → **Install app**. iPhone (iOS 16.4+): Share → **Add to Home Screen**, then open it from the
  home screen.
- Profile → **Phone notifications** → Turn on. Start a replay journey: the alert should pop up as a notification (1.5).
- Profile → **Delete my account** on a test account. Then check DynamoDB has no `USER#<sub>` or `JOURNEY#<id>` items
  left, and the user is gone from Cognito (1.7).

## 8. Landing page (1.8), Prachi

The landing page isn't in this repo. Point its `APP_URL` at the Vercel URL, or the domain once it exists.

## 9. Before the public launch

Have someone review `/privacy` and `/terms` (`web/src/Legal.tsx`). They are plain-language first drafts for the beta,
not legal advice.

## 10. Phase 3: alerts at about ₹0

Everything below is optional and off until you do it; nothing changes for users before that.

### 3.1 Email for everyone (SES)

1. Buy the domain (step 6). Deploy with `EmailDomain=yourdomain.in`, then add the three CNAMEs from the stack outputs
   `DkimRecord1..3` at your DNS provider. SES shows the domain as verified within about an hour.
2. Set `SesSenderEmail` to an address on that domain (e.g. `alerts@yourdomain.in`) and redeploy.
3. SES console (ap-south-1) → **Account dashboard** → **Request production access**. Use case: transactional alerts
   for users who signed up; bounces and complaints are handled automatically (configuration set
   `fogmode-<stage>`). AWS usually answers within a day.
4. Done when an alert reaches an address you never verified.

### 3.2 Telegram bot (free)

1. In Telegram, open **@BotFather** → `/newbot`, pick a name and a username ending in `bot`.
2. Store the token (never echoed):
   ```bash
   read -s TOKEN && aws ssm put-parameter --name /fogmode/dev/telegram/botToken --type SecureString --overwrite --value "$TOKEN" && unset TOKEN
   ```
3. Deploy once, then register the webhook with the `TelegramWebhookUrl` output:
   ```bash
   AWS_PROFILE=fogmode node scripts/telegram-setup.mjs --prefix /fogmode/dev --webhook https://<api>/telegram/webhook
   ```
4. Redeploy with `TelegramBotUsername=<the username it printed>`. Account → **Telegram** → **Connect Telegram**.
5. Done when an alert arrives in Telegram and tapping "Take option 1" saves the choice.

### 3.3 WhatsApp through Meta (instead of Twilio)

1. business.facebook.com: create the business, then **Business verification** (takes several days; start early).
2. developers.facebook.com → create an app → add **WhatsApp**. Add and verify the sending number. Note the
   **Phone number ID**.
3. Create a **utility** template named `fogmode_alert`, language English. Meta does not allow a variable at the
   very start or end, so for example: `Fog Mode update: {{1}}. {{2}} Reply here if you need help.` Meta asks for
   sample values; use a real alert's headline and details. Wait for approval.
4. Store the secrets (each never echoed; the access token should be a **System User** permanent token):
   ```bash
   read -s V && aws ssm put-parameter --name /fogmode/dev/meta/accessToken --type SecureString --overwrite --value "$V" && unset V
   read -s V && aws ssm put-parameter --name /fogmode/dev/meta/appSecret --type SecureString --overwrite --value "$V" && unset V
   read -s V && aws ssm put-parameter --name /fogmode/dev/meta/verifyToken --type SecureString --overwrite --value "$V" && unset V
   ```
   The verify token is any random string you choose; you type the same one in the Meta dashboard.
5. Meta app → WhatsApp → **Configuration** → Webhook: callback URL = the `MetaWebhookUrl` output, verify token =
   the one above; subscribe to **messages**.
6. Deploy with `WhatsAppProvider=meta MetaPhoneNumberId=<id>`. To go back to Twilio, deploy with
   `WhatsAppProvider=twilio`; nothing else changes.
7. Done when a template alert reaches a number that never joined the Twilio sandbox, and replying `1` works.

### 3.4 Channel preferences

Nothing to set up. Account → Journey alerts has Email / WhatsApp / Telegram, and the family contact has its own
switches.
