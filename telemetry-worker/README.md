# Portfolio Telemetry Worker (Option B)

A cookieless Cloudflare Worker collector for `aakashs-dev.github.io`. The site's footer tells visitors what it records; keep that notice (`src/app/components/footer/footer.html`) in line with this list.

## What it records (and what it discards)

- **Recorded (auto-expires after 90 days):**
  - Timestamp, route path (query string stripped), referrer hostname, coarse viewport bucket (`mobile` / `tablet` / `desktop` / `ultrawide`), light/dark scheme, browser & OS family.
  - Edge-resolved location (`city`, `region`, `country`, `timezone`) and network (`asn`, `asOrganization`) from Cloudflare `request.cf`. The network name can be a visitor's employer.
  - Interaction events (`section_click` for nav and hero links, `dossier_open`) and field Core Web Vitals (`LCP`, `CLS`).
  - A pseudonymous 12-hex SHA-256 hash of IP and User-Agent, for unique daily visitor counts.
- **Never stored:** raw visitor IP addresses, cookies, cross-day user IDs, form inputs or query strings. Honours `navigator.globalPrivacyControl`.

## The daily salt

The visitor hash is salted with a random value created on the first visit of each UTC day and stored in KV as `salt:<day>`, set to expire one minute after that day ends. Once it is gone, nobody, including the site owner, can recompute that day's hashes from a guessed IP address. While the day lasts, anyone with access to the KV namespace can read the salt.

Each isolate re-reads the salt every five minutes. If two isolates both create a salt at the start of a day, KV keeps one, and until the other isolate re-reads it, one visitor can be counted twice.

## Abuse limits

- A collect request must carry `Origin: https://aakashs-dev.github.io` (`ALLOWED_ORIGIN`). Browsers always send it on this cross-origin POST; a script can forge it.
- Each isolate allows 10 writes per visitor hash per minute. The count is per isolate and per Cloudflare location, so it is approximate. It stops one script in one place from using up the Free plan's KV writes (1,000 a day, per Cloudflare's [KV limits](https://developers.cloudflare.com/kv/platform/limits/), checked 2026-12-02).
- When KV refuses a write, the worker answers 503, and the site ignores it.

## Deploy (Cloudflare free tier)

The worker is deployed by hand; pushing to `main` deploys only the site. Run from `telemetry-worker/`:

1. Sign in to Cloudflare:
   ```bash
   npx wrangler login
   ```
2. Create the KV namespace and copy the returned `id` into `wrangler.toml`:
   ```bash
   npx wrangler kv namespace create TELEMETRY_KV
   ```
3. Set the private secret (never commit it):
   ```bash
   npx wrangler secret put STATS_TOKEN
   ```
4. Deploy the worker:
   ```bash
   npx wrangler deploy
   ```
5. Paste the deployed `https://portfolio-telemetry.<subdomain>.workers.dev/v1/events` URL into `src/app/telemetry.config.ts` and deploy the portfolio site.

## Tests

From the repository root: `npm run test:worker`.

## Query your visit stats

```bash
curl -H "Authorization: Bearer <YOUR_STATS_TOKEN>" "https://portfolio-telemetry.<subdomain>.workers.dev/stats?days=7"
```
