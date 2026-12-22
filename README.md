# Shortly — MERN URL Shortener

Source code: [GitHub repository](https://github.com/RoxanaSandu21/short_url).

React + Vite + Tailwind CSS frontend, Express 5 API and MongoDB Atlas persistence.

## Project documentation

The full architecture, data model, API endpoint/status-code reference, installation steps, environment variables and deployment notes are documented in [docs/PROJECT.md](docs/PROJECT.md).

## Run locally

1. Install Node.js 24 LTS and create a MongoDB Atlas database.
2. In `backend`, run `npm install`, copy `.env.example` to `.env`, set `MONGODB_URI` and a long random `JWT_SECRET`, then run `npm run dev`.
3. In `frontend`, run `npm install` and `npm run dev`.
4. Open http://localhost:5173.

Backend defaults to port 5000. The frontend Vite proxy forwards API and short-code requests to Express.

## Using Shortly

- Anyone can shorten a valid HTTP or HTTPS URL without creating an account.
- Anonymous links are associated with a random ID kept in that browser. The public **My links** page lists links created in that browser.
- Users can register and log in. Authenticated links are associated with their account and available after logging in from another device.
- When someone signs in from a browser that already has anonymous links, those existing links are transferred to that account.
- A destination is deduplicated globally: accounts and anonymous browsers that shorten the same active URL reuse one short code.
- The shared short link is listed in each account/browser that has used it. Everyone can view and copy it, but only its original owner can edit or delete it. Changes or deletion by the original owner affect everyone using that code.
- The administrator has a separate dashboard that can view link activity across all users.

## Administrator setup

Admin rights are not granted to the first user automatically.

1. Register the account that should be the administrator.
2. Set `ADMIN_EMAIL` in `backend/.env` to that account's exact email address (lowercase is fine).
3. Restart the backend. On startup, the existing account with that email is promoted to the `admin` role.
4. Refresh the browser or log out and back in. The **Admin dashboard** navigation link will appear.

Only the account configured through the server environment receives the admin role. Never put `ADMIN_EMAIL` or `JWT_SECRET` in the frontend.

## Visitor geolocation

Set `IPINFO_TOKEN` in the backend environment to enable geographic analytics. IPinfo Lite can provide country-level information. To display city and region, use an IPinfo plan/token that includes detailed geolocation and set `IPINFO_PLAN=core`.

The application stores the city/region/country returned by the provider but does not store raw visitor IP addresses. Localhost/private development traffic may have an unknown location. Geo and daily-visit analytics are collected for redirects after this feature is enabled; older click totals remain on active links, but historical visit dates and locations cannot be reconstructed.

## Expiration and duplicate handling

Expired links are removed from the links collection using MongoDB's TTL index. Before removing an expired link, the app keeps a small tombstone containing its short code and expiry date. This allows the redirect endpoint to keep returning **410 Gone** for 30 days after expiration even after the original link record has been deleted; after that retention period, the old code returns **404 Not Found**.

When the same normalized destination is shortened by any account or browser, the active short link is reused globally. Each additional account/browser is granted read access to that shared link, so it appears in their **My links** list. Only the original account/browser owner can edit or delete it. A sparse unique database index on the canonical destination key protects global reuse when requests arrive at nearly the same time. Changes or deletion by the original owner affect all users who use that code. An expired link does not block creation of a new short link.

## Offline shortening and synchronization

Shortly caches its app shell and static frontend assets through a service worker. After the app has been opened once while online, the interface can load while offline. The **My links** page also uses an IndexedDB cache to display links previously loaded on that browser/device.

When a shortening request cannot reach the API because of a network failure, Shortly stores the request in IndexedDB. It appears under **Pending offline requests** and does not receive a fake short URL. When the browser is online again, or the app is opened, the client sends the queued requests to the API. A real short URL is shown only after the backend confirms creation or reuse. HTTP validation conflicts (for example, an alias already in use or a blocked domain) are marked **Needs attention**. Discard the item and submit a corrected request from the home page, or retry it after the underlying issue is resolved.

Offline requests are stored locally on the device and scoped to the current account or anonymous browser. When an anonymous user signs in, pending requests are moved to that account's queue. The app does not currently use Background Sync; it retries on the browser's online event, on app startup, or when the user selects **Sync now**.

To test this feature locally, keep the backend running and temporarily configure `backend/.env` with `CLIENT_URL=http://localhost:5173,http://localhost:4173` and `BASE_URL=http://localhost:5000`, then restart the backend. In a frontend PowerShell terminal, run:

```powershell
$env:VITE_API_URL = "http://localhost:5000"
npm run build
Remove-Item Env:VITE_API_URL
npm run preview
```

Open the preview URL (normally `http://localhost:4173`) once while online, then use the browser's developer tools to switch the Network profile to **Offline**. Submit a URL and confirm that it appears under **Pending offline requests**. Restore the connection and select **Sync now** (or wait for the online event). A real short URL should appear only after the backend accepts it. The service worker is enabled for production builds, not the Vite development server.

## Malicious-domain blocklist

The backend checks destination hostnames when a link is created or edited. It also checks again before redirecting, so a link created before a domain was listed can be blocked later. Exact hostnames and their subdomains are matched after case and IDN normalization. A blocked create/update receives HTTP **422**; an existing link whose destination is later blocked responds with HTTP **451**.

The curated list is maintained in `backend/data/blocked-domains.json`. Add one base hostname per entry, without a scheme, path or wildcard. The two `.invalid` entries included in the repository are **test-only examples**, not real malicious domains; replace them with reviewed indicators before relying on the list.

For automatic updates, obtain an authenticated hostfile feed URL from URLhaus and set `URLHAUS_HOSTFILE_URL` in the backend environment. URLhaus requires an Auth-Key to download its datasets. The backend refreshes the feed every six hours by default and retains the last successfully loaded list when a refresh fails. Keep the feed URL private and never commit it. The URLhaus hostfile focuses on malware-distribution hostnames; it is not a comprehensive phishing or malicious-site detector.

A blocklist can have false positives and false negatives. It reduces exposure to known threats but does not guarantee that every destination is safe. For URLhaus documentation and access, see https://urlhaus.abuse.ch/api/.

## API

### Authentication
- `POST /api/auth/register` — create an account with name, email and password.
- `POST /api/auth/login` — log in and receive a JWT.
- `GET /api/auth/me` — get the current account (Bearer token required).

Passwords are hashed with bcryptjs. Authenticated endpoints require an `Authorization: Bearer <token>` header. Tokens expire after seven days.

### Links
- `POST /api/links` — create/reuse a link; public, accepts `longUrl`, `ownerId` for anonymous browser ownership, optional `customAlias` and optional `expiresAt`.
- `GET /api/links?ownerId=...` — list anonymous browser links or the authenticated user's links.
- `PUT /api/links/:code` — update destination, alias and expiration (original owner only).
- `GET /api/links/:code/stats` — public link details and hit count.
- `DELETE /api/links/:code` — delete a link (original owner only; deleting a shared link removes it for everyone).
- `GET /:code` — atomically increments hits and responds with HTTP 302; expired links return HTTP 410.

### Admin
- `GET /api/admin/overview` — total active links/users, top accessed links, last-30-day daily visits and visitor countries (admin only).
- `GET /api/admin/links?page=1&limit=50` — paginated list of all active shortened links across users and anonymous browsers (admin only).

## Deployment

Deploy the API to Render and frontend to Netlify. Set `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`, `BASE_URL`, and `ADMIN_EMAIL` on the API. Add `IPINFO_TOKEN` if geographic analytics are needed. Set `VITE_API_URL` on the frontend. The short-link domain must route `/:code` requests to Express for redirects. Never commit `.env` or expose secrets in the frontend.
