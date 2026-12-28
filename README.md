# Free Cloudflare Worker + KV Web Push Backend

Connects directly to `CONFIG.push` in `app.js` for rainout alerts and Thursday "Racing Near You" notifications (stays within Cloudflare Workers & KV free tiers for small-to-medium subscriber lists).

## Setup (5 minutes)

1. Install dependencies & generate VAPID keys:
   ```bash
   cd workers
   npm install
   npx web-push generate-vapid-keys
   ```
2. Create the KV namespace and copy the returned `id` into `wrangler.toml`:
   ```bash
   npx wrangler kv namespace create SUBS_KV
   ```
3. Store secrets securely (never commit them to GitHub):
   ```bash
   npx wrangler secret put VAPID_PUBLIC_KEY
   npx wrangler secret put VAPID_PRIVATE_KEY
   npx wrangler secret put ADMIN_SECRET
   ```
4. Deploy:
   ```bash
   npx wrangler deploy
   ```
5. Update `CONFIG.push` in `app.js` (and bump `sw.js` cache):
   ```js
   push: {
     vapidPublicKey: "YOUR_VAPID_PUBLIC_KEY",
     subscribeUrl: "https://american-dirt-push.YOUR-SUBDOMAIN.workers.dev/subscribe"
   }
   ```
   *(Add your Worker URL to `connect-src` in the CSP meta tag of `index.html`.)*

## Send a Test Push Alert

```bash
curl -X POST https://american-dirt-push.YOUR-SUBDOMAIN.workers.dev/send \
  -H "Authorization: Bearer YOUR_ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"title":"Rainout Alert","body":"Check Friday updates inside American Dirt","url":"./?tab=races"}'
```

## iOS Note
Apple Safari only delivers Web Push after a user adds American Dirt to their iPhone/iPad Home Screen (iOS 16.4+). Pair Web Push with a free email newsletter (e.g., MailerLite) in `CONFIG.alertSignupUrl` so browser-only iPhone visitors still receive alerts.
