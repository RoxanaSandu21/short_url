# Shortly — MERN URL Shortener

React + Vite + Tailwind CSS frontend, Express 5 API and MongoDB persistence.

## Run locally

1. Install Node.js 20.19+ and create a MongoDB Atlas database.
2. In `backend`, run `npm install`, copy `.env.example` to `.env`, set `MONGODB_URI` and a long random `JWT_SECRET`, then run `npm run dev`.
3. In `frontend`, run `npm install` and `npm run dev`.
4. Open http://localhost:5173.

Backend defaults to port 5000. The frontend Vite proxy forwards API and short-code requests to Express.

## Accounts and authentication

- `POST /api/auth/register` — create an account with name, email and password.
- `POST /api/auth/login` — log in and receive a JWT.
- `GET /api/auth/me` — get the current account (Bearer token required).

Passwords are hashed with bcryptjs. Protected endpoints require an `Authorization: Bearer <token>` header. Tokens expire after seven days.

## Links API

- `POST /api/links` — create/reuse a link (authenticated); accepts `longUrl`, optional `customAlias`, optional `expiresAt`.
- `GET /api/links` — list the logged-in user's links.
- `PUT /api/links/:code` — update destination, alias and expiration (owner only).
- `GET /api/links/:code/stats` — public link details and hit count.
- `DELETE /api/links/:code` — delete a link (owner only).
- `GET /:code` — atomic hit increment and HTTP 302 redirect (410 if expired).

Each link is associated with a MongoDB user ID. Ownership is checked by the backend on every list, update and delete operation. When a user signs in from the browser that previously created links, the app attempts to transfer those links to the account using that browser's existing random owner ID. Links from other browsers are not automatically transferred, but they continue to redirect.

## Deployment

Deploy the API to Render and frontend to Netlify. Set `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL` and `BASE_URL` on the API, and `VITE_API_URL` on the frontend. The short-link domain must route `/:code` requests to Express for redirects. Never commit `.env` or expose `JWT_SECRET` in the frontend.
