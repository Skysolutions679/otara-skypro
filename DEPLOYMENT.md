# Otara SkyPro Cloudflare Pages Deployment

## Configure and deploy

Build the Pages asset directory and run the configuration preflight before
applying migrations or deploying:

```powershell
node scripts/build-pages.mjs
node scripts/deployment-preflight.mjs
```

It fails while the D1 database ID, Cloudflare Access team domain, or admin
email allowlist still contain placeholders. It cannot validate Cloudflare
secrets or Daraja merchant settings; verify those in the Pages project
environment settings before production.

This project is **Cloudflare Pages**, not a standalone Worker. Do not run
`npx wrangler deploy`; it expects a Worker entry point and causes the
“Missing entry-point” error. `wrangler.toml` sets `pages_build_output_dir` to
`./dist`; the build script copies only public site assets there. The Pages
`functions/` directory stays at the project root so the API routes and D1
binding are packaged as Pages Functions.

1. Install Node.js 24 or newer and authenticate Wrangler:

   ```powershell
   npx.cmd wrangler@latest login
   ```

2. Create the persistent D1 database:

   ```powershell
   npx.cmd wrangler@latest d1 create otara-skypro
   ```

   Copy the returned `database_id` into `wrangler.toml`, replacing
   `REPLACE_WITH_D1_DATABASE_ID`. Under `[vars]`, replace
   `REPLACE_WITH_ACCESS_TEAM_DOMAIN` with the Cloudflare Access team domain
   (for example, `my-team.cloudflareaccess.com`) and
   `REPLACE_WITH_ADMIN_EMAILS` with comma-separated admin email addresses.

3. Apply the schema and create the Pages project:

   ```powershell
   npx.cmd wrangler@latest d1 migrations apply otara-skypro --remote
   npx.cmd wrangler@latest pages project create otara-skypro
   ```

4. In Cloudflare Zero Trust, create Access self-hosted applications for
   `https://<your-domain>/admin.html` and `https://<your-domain>/api/admin/*`.
   Include both the `pages.dev` hostname and any custom domain as protected
   application domains. Allow only the intended host/admin identities. Do not
   apply Access to `/api/events` or `/api/messages`, which are used by the
   public site. Copy the audience tag for the `/api/admin/*` application and
   save it as a Pages secret:

   ```powershell
   npx.cmd wrangler@latest pages secret put ACCESS_AUD --project-name otara-skypro
   ```

   Paste the audience tag when Wrangler prompts. The API independently
   validates the Access JWT signature, audience, issuer, expiry, and email
   allowlist before serving the host portal or any admin event/inbox operation.

5. Run a local Pages preview after replacing the D1 ID:

   ```powershell
   npx.cmd wrangler@latest d1 migrations apply otara-skypro --local
   npx.cmd wrangler@latest pages dev dist
   ```

   Pages Dev uses local mode by default. The public pages and API can be
   previewed locally. The admin portal itself
   requires a valid Cloudflare Access assertion and remains unavailable in an
   unauthenticated local preview. Wrangler compiles the Pages Functions during
   preview and deploy; this static frontend has no separate package build step.

6. Build and deploy the Pages static assets and root-level Functions:

   ```powershell
   node scripts/build-pages.mjs
   node scripts/deployment-preflight.mjs
  npx.cmd wrangler@latest pages deploy dist --project-name=otara-skypro
   ```

   Add the resulting production hostname as a custom domain in Cloudflare
   Pages, then configure the Access applications for that hostname.
   The command is `pages deploy dist`, not `wrangler deploy`.

## GitHub production deployment

The workflow in `.github/workflows/cloudflare-pages.yml` checks pull requests
and deploys to Cloudflare Pages after each push to `main`. It builds the public
assets, runs the payment tests and deployment preflight, then publishes `dist`
and the root-level Pages Functions to the `otara-skypro` project on the
production `main` branch. This uses GitHub Actions as the Git-to-production
connection; do not also enable a Cloudflare Pages Git build for this repository,
or pushes could trigger duplicate deployments.

Before merging or pushing production changes:

1. Complete the one-time Cloudflare setup above, including creating the
  `otara-skypro` Pages project and configuring its D1 binding.
2. In the GitHub repository, open **Settings > Secrets and variables > Actions**.
  Add the `CLOUDFLARE_API_TOKEN` secret with Cloudflare Pages edit permission
  for the account, and the `CLOUDFLARE_ACCOUNT_ID` variable with that account's
  ID. Do not store the API token in the repository or workflow file.
3. Replace the D1, Access team domain, and admin email placeholders in
  `wrangler.toml`. The workflow preflight intentionally fails until these
  production values are valid. Configure `ACCESS_AUD` and the M-Pesa values
  separately as Pages project secrets/environment variables, as described
  below.
4. Apply D1 migrations to the remote database manually before deploying a
  change that depends on a new schema. The workflow does not apply migrations.

Pull requests targeting `main` run the build and tests without deploying.
Pushes to `main` additionally require a passing deployment preflight and
configured Cloudflare credentials before production deploy.

## Guest checkout with M-Pesa Daraja

Guests book without an account. The current site is Cloudflare Pages Functions
with D1; the payment integration is Safaricom Daraja for Kenya/KES. The
checkout requests an STK Push; guests approve or decline it on their phone.
Only a server-side Daraja status query can change a booking to paid.

### Configuration

Apply migrations before deploying:

```powershell
npx.cmd wrangler@latest d1 migrations apply otara-skypro --remote
```

The migrations create the server-priced event catalog, guest bookings,
idempotent payment intents, attempts, and audit records. Migration 0004
anonymizes guest name, email, phone, and notes in legacy D1 bookings. Migration
0005 refreshes the sample catalogue to future 2027 dates. New guest names,
emails, notes, and phone numbers are AES-GCM-encrypted in D1; phone numbers
are masked in booking records and browser storage.
The built-in catalogue is sample content: confirm its dates, venues, prices,
and availability with the event host and update listings in the protected
portal before accepting real guest bookings.

Create a Safaricom Daraja app and obtain its sandbox merchant credentials.
Set these Cloudflare Pages **secrets**, never browser files or `wrangler.toml`:

- `MPESA_CONSUMER_KEY`
- `MPESA_CONSUMER_SECRET`
- `MPESA_PASSKEY`
- `MPESA_SHORTCODE`
- `BOOKING_ENCRYPTION_KEY` — base64 encoding of 32 random bytes
- `MPESA_CALLBACK_TOKEN` — at least 32 random characters

Configure these Pages environment variables using the exact URLs and
transaction settings shown in your Daraja app/API documentation for that
environment. Endpoint URLs are intentionally not hard-coded:

- `MPESA_ENV` — `sandbox` or `production`; defaults to `sandbox`
- `MPESA_OAUTH_URL`
- `MPESA_STK_PUSH_URL`
- `MPESA_STK_QUERY_URL`
- `MPESA_TRANSACTION_TYPE` — defaults to `CustomerPayBillOnline`; use the
  Daraja-documented value for your merchant type
- `MPESA_CALLBACK_URL` — public HTTPS
  `https://<your-domain>/api/payments/mpesa/callback?token=<MPESA_CALLBACK_TOKEN>`
- `MPESA_CALLBACK_ALLOWED_IPS` — optional comma-separated Safaricom callback
  source IPs, only if Safaricom publishes stable ranges for your product.

Use the same callback URL registered with Daraja and the same token value
stored as a secret. Do not paste credentials into chat, source control, or
deployment logs.

### API contract

- `POST /api/bookings` — `Idempotency-Key` and `X-Booking-Token` headers;
  JSON guest details, event/seats/meals, E.164 Kenya phone, and
  `paymentConsent: true`. Server-calculates amount, inserts booking/intent/
  attempt atomically, encrypts guest PII, then requests STK Push.
- `GET /api/bookings/status?reference=<uuid>` — requires the same
  `X-Booking-Token`; returns pending/paid/failed/timed_out/review/unknown,
  masked phone, and retry eligibility. Provider status queries are throttled.
- `GET /api/bookings/details?reference=<uuid>` — requires the booking recovery
  code in `X-Booking-Token`; returns the guest's booking, order, masked phone,
  and payment-attempt details. Guests can enter the reference and code in the
  dashboard to recover the booking without an account.
- `POST /api/bookings/retry` — same booking token, a **new**
  `Idempotency-Key`, a newly entered phone, and fresh consent. Only a
  provider-confirmed failure/timeout can be retried; there is a 60-second
  cooldown and a maximum of three attempts.
- `POST /api/payments/mpesa/callback?token=...` — Daraja callback. The handler
  validates the high-entropy callback token, correlates the provider request
  ID, checks callback amount/phone, then verifies status with Daraja before
  updating D1. Replayed callbacks are idempotent.
- `GET /api/admin/bookings?limit=50&before=<cursor>` — Cloudflare Access and
  the admin email allowlist required. Returns paginated booking/order/payment
  records, decrypting guest contact details only for authorized hosts.

The client creates the booking idempotency key and unguessable booking token
once per checkout and keeps them in `sessionStorage` for retries after a
network interruption. The token hash is stored server-side; it is required for
polling and retry. The phone is normalized to Kenyan E.164, encrypted with
AES-GCM using `BOOKING_ENCRYPTION_KEY`, and never logged. Guest name, email,
and notes are also encrypted before D1 storage. Daraja performs the
authoritative M-Pesa/network eligibility check; local prefixes cannot reliably
identify a ported number's current network.
The checkout confirmation reveals a recovery code once; guests must keep it
with the booking reference to recover details on another device. Treat it
like a password. The host portal's booking list is protected by Cloudflare
Access and returns decrypted contact details only to allowlisted admins.

Daraja callbacks are not treated as signed payment evidence. This integration
uses the callback token as an endpoint credential and confirms every state
change with Daraja's authenticated STK status query. If Safaricom documents
signature verification or stable callback IP ranges for your account, add
that verification or set `MPESA_CALLBACK_ALLOWED_IPS` before production; IP
checks use Cloudflare's `CF-Connecting-IP`, not client-sent forwarded-IP
headers. The callback query token should be high entropy, and callback URL
access logs must redact its query string.

### Sequence

```text
Guest browser       Pages Function       D1              Daraja
     | POST booking + idempotency + consent |                 |
     |------------------>| insert booking, intent, attempt   |
     |                   |---------------->|                 |
     |                   | STK Push (server-priced KES)      |
     |                   |---------------------------------->|
     |                   |<---------------- request ID -------|
     |<-- masked prompt status / reference -------------------|
     |                   |                 |                 |
     |                   |<---- token-authenticated callback --|
     |                   | query authoritative status ------->|
     |                   |<---------------- result ------------|
     |                   | update attempt, audit, booking ---->|
     | GET status + booking token (poll fallback)              |
     |------------------>| query if due; return status         |
```

### Error handling and test cases

Invalid/non-Kenyan numbers are rejected before booking creation; Daraja decides
actual M-Pesa/network eligibility. Known provider failure descriptions map to
safe user messages for insufficient funds, cancellation, timeout, invalid
number/network, duplicate request, or generic failure. Raw provider messages,
PINs, and full phone numbers are not returned to users or logged. An ambiguous
network timeout is marked `unknown`; the UI tells the guest not to resend until
support or provider status confirms the outcome.

Run `node --test tests/payment-flow.test.mjs`. Coverage includes:

- Happy path: prompt, callback verification, status polling, paid booking.
- Duplicate initial request and webhook replay: no second charge/state change.
- Invalid country/number and missing consent: rejected before booking creation.
- Provider timeout/cancellation/failure and allowed retry with changed number.
- Callback with mismatched amount/phone or bad callback token: never marked paid.

### Rollout checklist

1. Confirm Daraja app, shortcode, account type, supported networks, callback
   behavior, and official endpoint URLs; configure sandbox values.
2. Configure all listed secrets/environment values and ensure URL query-token
   redaction; apply D1 migrations.
3. Deploy Pages Functions and verify the callback URL is publicly reachable.
4. Run mocked tests and a sandbox checkout in a new incognito session; verify
   amount, prompt, callback, status query, replay, timeout, and retry throttle.
5. Add Cloudflare WAF limits to `POST /api/bookings` and
   `POST /api/bookings/retry`; monitor payment audit outcomes without PII.
6. Complete local privacy/legal review (Kenya data-protection requirements,
   retention, consent wording, encryption-key rotation, and access controls).
7. Switch URLs/credentials to production only after Safaricom approval and
   successful end-to-end sandbox checks.

“Stop waiting” closes the status window but cannot cancel an STK Push already
sent; guests can ignore the prompt on their phone. A new prompt is blocked
until Daraja confirms the previous attempt failed or timed out.

## Operational notes

- Event listings and guest messages are stored in Cloudflare D1. Event images
  uploaded in the host portal are resized/compressed to WebP before storage.
- Guest booking records and payment state are stored in D1; profile autofill
  and reminder preferences remain in the guest's browser storage.
- Add a Cloudflare WAF rate-limit rule for `POST /api/messages` before exposing
  the public contact form at scale.
- The built-in event catalogue remains available if the API is unavailable;
  hosted event changes are merged into that catalogue.
