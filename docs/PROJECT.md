# Project 5 — Shortly: project documentation

## 1. Overview

Source code: [GitHub repository](https://github.com/RoxanaSandu21/short_url).

Shortly is a MERN web application: React 19 + Vite + React Router on the client, Node.js 24 + Express 5 on the server, and MongoDB Atlas with Mongoose for persistent data. The client uses Axios to communicate with the Express REST API. The backend owns all authoritative link, account, analytics and redirect data. IndexedDB is an additional client-side queue/cache for offline use, not the primary data store.

## 2. Architecture

```mermaid
flowchart LR
  U[Browser / React 19 + Vite] -->|Axios / JSON| API[Express 5 REST API]
  U <--> IDB[(IndexedDB offline queue/cache)]
  U --> SW[Service Worker]
  API --> DB[(MongoDB Atlas / Mongoose)]
  API --> IP[IPinfo API]
  API --> URLH[URLhaus hostfile feed]
  API -->|HTTP 302 redirect| V[Destination website]
```

- React Router handles shortening, My links, login/register, statistics and administration pages.
- `routes/` defines endpoint-to-controller mappings. `controllers/` translates HTTP requests and responses, without querying MongoDB.
- `services/` implements authentication, link lifecycle, deduplication/sharing, redirect analytics, administration and blocklist workflows.
- `repositories/` is the only layer that imports Mongoose models and performs database reads/writes. `models/` contains schema definitions.
- Express exposes JSON resources under `/api` and the public redirect route `GET /:code`.
- The backend is split into four layers: routes/controllers handle HTTP, services contain application workflows and rules, repositories encapsulate Mongoose queries, and models define the MongoDB schemas.
- `app.js` composes these dependencies without opening a database connection. `server.js` connects to MongoDB and calls the bootstrap service for index setup, expiration migration and configured administrator promotion.
- MongoDB stores users, links, expired-code tombstones and redirect visit events.
- IPinfo is called only by the backend; raw visitor IP addresses are not persisted.
- The malicious-domain feed is loaded on the server and the previous feed is retained if refresh fails.
- IndexedDB stores pending offline requests and cached link lists. A real short URL is assigned only after the backend confirms creation.

## 3. Data model

### User
| Field | Type | Notes |
|---|---|---|
| `name` | String | Required, 2–60 characters |
| `email` | String | Required, unique, normalized to lowercase |
| `passwordHash` | String | bcrypt hash; excluded from API responses |
| `role` | String | `user` or `admin` |

### Link
| Field | Type | Notes |
|---|---|---|
| `code` | String | Unique short code or custom alias |
| `longUrl` | String | Redirect destination |
| `normalizedUrl` | String | Canonicalized destination |
| `dedupeKey` | String | Sparse unique key for global active URL reuse |
| `userId` | ObjectId | Original account owner, optional |
| `ownerId` | String | Original anonymous browser owner, optional |
| `sharedUserIds` | ObjectId[] | Accounts granted visibility to a shared URL |
| `sharedOwnerIds` | String[] | Browsers granted visibility to a shared URL |
| `clicks` | Number | Redirect count |
| `expiresAt` | Date/null | TTL expiration date |

### ExpiredCode
Stores a short-code tombstone for 30 days after expiration so redirects can return HTTP 410 instead of immediately returning 404.

### LinkVisit
Stores `linkId`, `code`, `city`, `region`, `country` and `countryCode` with timestamps. The raw visitor IP address is not stored.

## 4. API endpoints

All JSON API success responses use `{ "success": true, "data": ... }`. JSON API errors use `{ "success": false, "message": "..." }`. The redirect route returns a redirect or plain-text error rather than JSON.

| Method | Path | Request body / query | Success codes | Main error codes |
|---|---|---|---|---|
| GET | `/api/health` | — | 200 | — |
| POST | `/api/auth/register` | `{ name, email, password }` | 201 | 400, 409 |
| POST | `/api/auth/login` | `{ email, password }` | 200 | 400, 401 |
| GET | `/api/auth/me` | Bearer JWT | 200 | 401 |
| POST | `/api/links` | `{ longUrl, ownerId?, customAlias?, expiresAt? }` | 201 new; 200 reused | 400, 401, 409, 422, 503 |
| GET | `/api/links` | `ownerId` query or Bearer JWT | 200 | 400, 401 |
| POST | `/api/links/claim-legacy` | `{ ownerId }`, Bearer JWT | 200 | 400, 401 |
| PUT | `/api/links/:code` | `{ longUrl, ownerId?, customAlias?, expiresAt? }` | 200 | 400, 401, 404, 409, 422 |
| GET | `/api/links/:code/stats` | — | 200 | 400, 404 |
| DELETE | `/api/links/:code` | `ownerId` query or Bearer JWT | 204 | 400, 401, 404 |
| GET | `/api/admin/overview` | Admin Bearer JWT | 200 | 401, 403 |
| GET | `/api/admin/links?page=&limit=` | Admin Bearer JWT | 200 | 400, 401, 403 |
| GET | `/:code` | Short code in path | 302 | 400, 404, 410, 451 |

Status meanings: 200 OK, 201 Created, 204 No Content, 302 Found/redirect, 400 invalid input, 401 unauthenticated, 403 unauthorized, 404 not found, 409 conflict, 410 expired, 422 blocked destination, 451 blocked destination at redirect time, 500 unexpected server error.

## 5. Installation and local development

Requirements: Node.js 24 LTS, npm, and a MongoDB Atlas database.

1. Clone the repository.
2. Copy `backend/.env.example` to `backend/.env`.
3. Configure the required backend variables below.
4. In `backend/`, run `npm install`, then `npm run dev`.
5. In a second terminal, enter `frontend/`, run `npm install`, then `npm run dev`.
6. Open `http://localhost:5173`.

Run backend tests with `cd backend && npm test`; run frontend component tests with `cd frontend && npm test`; build the frontend with `cd frontend && npm run build`.

## 6. Environment variables

### Backend — `backend/.env`

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No | API port; Render supplies this in production |
| `MONGODB_URI` | Yes | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | Long random secret for JWT signing |
| `CLIENT_URL` | Yes in production | Comma-separated allowed frontend origins |
| `BASE_URL` | Yes in production | Public backend origin used to construct short URLs |
| `ADMIN_EMAIL` | No | Existing account promoted to administrator |
| `IPINFO_TOKEN` | No | Server-side geolocation token |
| `IPINFO_PLAN` | No | `lite` or `core`, according to token access |
| `URLHAUS_HOSTFILE_URL` | No | Authenticated hostfile feed URL; keep the key private |
| `BLOCKLIST_REFRESH_INTERVAL_MS` | No | Feed refresh interval; defaults to six hours |
| `NODE_ENV` | No | Set to `production` when hosted |

### Frontend — build environment

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | Public origin of the Express API, without a trailing slash |

Never put backend secrets in a `VITE_` variable or commit real `.env` files.

## 7. Hosting

- Backend: Render Web Service connected to this repository's `main` branch, root directory `backend`, Node.js `24.24.0`, build command `npm ci`, start command `npm start`, and health-check path `/api/health`.
- Frontend: Netlify connected to this repository's `main` branch, base directory `frontend`, build command `npm run build`, and publish directory `dist`. The Netlify configuration includes the SPA fallback needed by React Router.
- Database: MongoDB Atlas. Add the Render service's outbound IP ranges to the Atlas IP access list where practical. Avoid `0.0.0.0/0` unless necessary for a temporary student deployment; it permits connections from any IP and should be paired with a strong, unique database password.
- Set Render environment variables `MONGODB_URI`, `JWT_SECRET`, `NODE_VERSION=24.24.0`, `NODE_ENV=production`, `BASE_URL` (the Render service's public origin), and `CLIENT_URL` (the Netlify site's exact origin). Add `ADMIN_EMAIL` after registering the intended administrator account, then redeploy.
- Set Netlify's `VITE_API_URL` to the Render service's public origin, without a trailing slash. After the Netlify site is created, update Render's `CLIENT_URL` to the Netlify origin and redeploy the backend.
- Render provides `PORT` automatically. Do not hard-code it in the production environment.
- Verify `https://<render-service>.onrender.com/api/health` returns HTTP 200 before testing the frontend.

## 8. Testing

The backend suite uses Node's test runner with Supertest to exercise API validation, authentication guards, health checks and centralized error handling. Service-layer tests use repository doubles to verify application rules without requiring a live MongoDB instance.

The frontend suite uses Vitest and React Testing Library. Axios is mocked so component behavior can be tested without a running API.
