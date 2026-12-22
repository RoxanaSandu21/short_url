# Shortly — MERN URL Shortener

React + Vite + Tailwind CSS frontend, Express 5 API and MongoDB persistence.

## Run locally
1. Install Node.js 20.19+ and create a MongoDB Atlas database.
2. In `backend`, run `npm install`, copy `.env.example` to `.env`, set `MONGODB_URI`, then run `npm run dev`.
3. In `frontend`, run `npm install` and `npm run dev`.
4. Open http://localhost:5173.

Backend defaults to port 5000. The frontend Vite proxy forwards API and short-code requests to Express.

## API
- `POST /api/links` — create/reuse a link; accepts `longUrl`, `ownerId`, optional `customAlias`, optional `expiresAt`.
- `GET /api/links?ownerId=...` — links created by this browser.
- `GET /api/links/:code/stats` — link details and hit count.
- `DELETE /api/links/:code?ownerId=...` — delete a browser-owned link.
- `GET /:code` — atomic hit increment and HTTP 302 redirect (410 if expired).

Browser ownership uses a generated localStorage ID, not authentication. Deploy the API to Render and frontend to Netlify; set `MONGODB_URI`, `CLIENT_URL`, `BASE_URL` on the API and `VITE_API_URL` on the frontend. The short-link domain must route `/:code` requests to Express for redirects.
