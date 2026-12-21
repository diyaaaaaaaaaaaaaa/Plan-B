# Fog Mode: roadmap from hackathon to launched product

Goal: real users watching real journeys, at close to ₹0 of our own money.
Setup: **web app on Vercel (free) + backend kept on AWS** (serverless, costs almost nothing when idle, paid from credits).
Owners: **P** = Prachi (data, engine, infra), **O** = Om (web, alerts, UX).

Timing matters: fog season peaks late December to January and ends around mid-February. The plan targets a **public beta in early January** and a **public launch by late January**, then widens the product to year-round "missed connection" protection so it survives after the fog.

---

## Phase 0: Foundations (Dec 22–24)

| # | Task | Owner | Done when |
|---|---|---|---|
| 0.1 | Separate **`prod` stack** (`samconfig` env `prod`, own table, topic, Cognito pool). `dev`/`dev2` stay for testing | P | `sam deploy --config-env prod` works; prod data never mixed with tests |
| 0.2 | **AWS Budgets** on the prod account at $5 / $20 / $50 with email alerts; tag all resources `app=fogmode` | P | Test alert email received |
| 0.3 | **Rotate secrets**: Twilio auth token (it was exposed in chat), provider keys; all in SSM SecureString | O | Old token revoked |
| 0.4 | **CI on GitHub Actions** (free): lint, typecheck, tests, `sam validate`, web build on every push and pull request | O | Red/green check on each PR |
| 0.5 | Work on short branches + pull requests into `main`; `main` is always deployable | both | Agreed |
| 0.6 | Domain (optional, about ₹800/year, the only real cost). Until then use `fogmode.vercel.app` | O | Domain points at Vercel |

## Phase 1: Public web app (Dec 24–31)

| # | Task | Owner | Done when |
|---|---|---|---|
| 1.1 | **Deploy `web/` to Vercel**: root `web`, build `npm run build`, env `VITE_API_URL`, `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID` | O | Opening the URL on a phone shows login |
| 1.2 | Add the Vercel URL to the API **`CorsOrigins`** parameter (`infra/template.yaml` → HttpApi `CorsConfiguration`) and redeploy | P | Journeys load from the hosted app |
| 1.3 | **Maps without cost**: swap Amazon Location style for **OpenFreeMap** (MapLibre style URL) in `RouteMap.tsx`; drop `MapsApiKey` | O | Route map shows; no map key needed |
| 1.4 | **Installable app (PWA)**: `vite-plugin-pwa`, manifest, Dhundhu app icons, offline shell | O | "Add to home screen" on Android and iOS |
| 1.5 | **Web push alerts (free)**: VAPID keys in SSM; `POST /push/subscribe`; new `notify-push` Lambda on the SNS alert topic | O | A replay alert pops up on the phone |
| 1.6 | **Legal pages**: `/privacy`, `/terms`, "not official Indian Railways data" notice, consent text for family contacts | O | Linked from login and footer |
| 1.7 | **Delete my account**: `DELETE /me` removes profile, journeys, schedules, voice notes (DPDP Act 2023) | P | Verified empty table rows after delete |
| 1.8 | Landing page **APP_URL** → hosted app | P | Buttons open the app |

## Phase 2: Data that scales (Dec 29 – Jan 7)

| # | Task | Owner | Done when |
|---|---|---|---|
| 2.1 | **Shared polling per train per day**: one schedule per `trainNo + date` writes a shared reading; every journey on that train evaluates its own risk from it | P | 100 journeys on 12006 = 1 poll, not 100 |
| 2.2 | **Provider quota guard**: daily counters in DynamoDB; stop before limits; UI shows "data may be old" instead of failing | P | Limits never exceeded in a load test |
| 2.3 | **Plan B cache** per corridor and time window, shared across users | P | Repeat Plan B requests cost no provider calls |
| 2.4 | **Provider layer stays swappable**; add a second paid-but-cheap source as backup (evaluate before paying) | P | Switching source = config change |
| 2.5 | **Reliability**: dead-letter queues on notifiers, CloudWatch alarms (errors, throttles, poller lag), free Sentry for web and Lambdas | O | Alarm fires on a forced error |

## Phase 3: Alerts at about ₹0 (Jan 2–10)

| # | Task | Owner | Done when |
|---|---|---|---|
| 3.1 | **SES production access**: verify domain (DKIM), bounce/complaint handling via SNS, request out of sandbox | O | Email to any address arrives |
| 3.2 | **Telegram bot (free)**: deep link `t.me/<bot>?start=<token>` links the account; `notify-telegram` Lambda | O | Alert and Plan B arrive on Telegram; reply 1–3 works |
| 3.3 | **WhatsApp via Meta Cloud API** instead of Twilio: business verification, approved *utility* templates (state change, Plan B), inbound webhook for replies 1–3. Put a `WhatsAppProvider` interface in `packages/notify` so Twilio stays as fallback | O | Template alert delivered to an unverified number |
| 3.4 | **Channel preferences** in the profile: push / email / Telegram / WhatsApp, per user and per family contact | O | Choices respected by all notifiers |

## Phase 4: Smooth onboarding (Jan 6–18)

| # | Task | Owner | Done when |
|---|---|---|---|
| 4.1 | **Add trip from PNR**: enter a PNR, both legs fill in. First check which provider offers PNR lookup legally and within limits | P + O | PNR → filled form in one tap |
| 4.2 | **Any route, not just CDG–NDLS–LKO**: station search with autocomplete, interchange detected from the two trains, Plan B for any pair | P | Works on 5 test corridors |
| 4.3 | **Family pickup flow (A9)** on DynamoDB + EventBridge Scheduler (no Step Functions cost): send new train + ETA, wait for "OK", resend after 10 min, then mark unacknowledged | O | Father gets message, taps OK, traveller sees "Papa knows" |
| 4.4 | **Hinglish explanations** from templates (free); Bedrock only later for Pro, temperature ≤ 0.3, numbers checked against facts | O | Every alert has a one-line Hinglish reason |
| 4.5 | **First-run tour with Dhundhu**, better empty and error states, journey sharing link for family | O | New user adds a trip in under 60 seconds |

## Phase 5: Beta → public launch (Jan 10–31)

| # | Task | Owner | Done when |
|---|---|---|---|
| 5.1 | **Closed beta**: 20–50 real travellers from hostels and college groups; in-app feedback button | both | 50 real journeys watched |
| 5.2 | Fix top issues from beta; check alert timing vs what actually happened | both | Alerts arrive before the traveller notices |
| 5.3 | **Launch**: demo video, r/india, r/delhi, r/lucknow, LinkedIn, X, Product Hunt, college WhatsApp groups | both | Launch posts live |
| 5.4 | **Metrics page** (admin-only): journeys, alerts sent, alert lead time, Plan B choices, returning users | P | Numbers visible daily |
| 5.5 | Apply for **AWS Activate Founders** (up to $1,000 credits) with the live product | P | Application sent |

## Phase 6: Revenue (Feb–Mar)

| # | Task | Owner | Done when |
|---|---|---|---|
| 6.1 | **Plans**. Free: 1 live journey, push + email + Telegram. **Pro** (about ₹49 per trip or ₹149 per month): WhatsApp for you and family, Hindi voice notes, faster polling, several journeys | both | Pricing page |
| 6.2 | **Razorpay** (no setup fee, about 2% per payment): checkout, webhook Lambda, `plan` on the profile, feature gates in API and notifiers | O | Test payment unlocks Pro |
| 6.3 | Simple refunds and support email | O | Documented |

## Phase 7: After fog season (Mar onward)

- **Year-round value**: any late train with a connection (monsoon, festivals, general delays), plus single-train "will I reach on time" alerts.
- **Data partnerships**: talk to paid railway-data providers and partners (for example RailYatri, ConfirmTkt, IRCTC partner programmes). Never scrape.
- **B2B**: travel agents, corporate travel desks, hostels and colleges sending students home.
- **Android app**: wrap the PWA as a Trusted Web Activity (Play Store fee is a one-time $25, only when it is worth it).

---

## Monthly cost at launch (about 1,000 journeys)

| Item | Estimate |
|---|---|
| Lambda, API Gateway, DynamoDB, Scheduler, SNS, S3 | Free tier / a few cents |
| Cognito | Free (about 10k monthly users) |
| SES | About ₹10 per 1,000 emails |
| Polly | A few dollars after free tier (notes cached) |
| Maps | ₹0 (OpenFreeMap) |
| Vercel, Telegram, web push, GitHub Actions, Sentry | ₹0 |
| WhatsApp (Pro only) | About ₹0.12 per utility alert, paid by Pro revenue |
| Domain | About ₹800 per year |

Runway: $160 existing credits + student credits + Activate Founders. Budgets alerts at $5 / $20 / $50.

## Main risks

| Risk | Plan |
|---|---|
| Unofficial train data gets limited or shut | Shared polling, quota guard, second source, partnerships (2.1–2.4, Phase 7) |
| AWS bill surprise (no hard cap) | Budgets alerts, rate limits, shared polling, review costs weekly |
| WhatsApp costs grow | WhatsApp only for Pro; push and Telegram free for everyone |
| Product is seasonal | Widen to all delays after February (Phase 7) |
| Privacy (phone numbers, family contacts) | Consent, delete-account, minimal data, DPDP basics (1.6–1.7) |

## Success numbers

- Beta: 50 journeys, alerts at least 30 minutes before the traveller would have noticed.
- Launch month: 1,000 journeys, 30% of users add a second trip.
- First paying users by end of February.
