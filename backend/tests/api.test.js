import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";

process.env.JWT_SECRET = "test-secret-for-api-tests-only";
process.env.CLIENT_URL = "http://localhost:5173";

const { default: app } = await import("../app.js");

test("health endpoint returns the standard success envelope", async () => {
  const response = await supertest(app).get("/api/health").expect(200);
  assert.equal(response.body.success, true);
  assert.deepEqual(response.body.data, { status: "ok" });
});

test("unknown API routes return a standard 404 envelope", async () => {
  const response = await supertest(app).get("/api/not-a-route").expect(404);
  assert.equal(response.body.success, false);
  assert.equal(response.body.message, "Route not found.");
});

test("registration rejects names shorter than two characters", async () => {
  const response = await supertest(app).post("/api/auth/register")
    .send({ name: "A", email: "valid@example.com", password: "password123" }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /name/i);
});

test("registration rejects malformed email addresses", async () => {
  const response = await supertest(app).post("/api/auth/register")
    .send({ name: "Test User", email: "not-an-email", password: "password123" }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /email/i);
});

test("registration rejects passwords shorter than eight characters", async () => {
  const response = await supertest(app).post("/api/auth/register")
    .send({ name: "Test User", email: "valid@example.com", password: "short" }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /password/i);
});

test("login rejects a malformed email before querying MongoDB", async () => {
  const response = await supertest(app).post("/api/auth/login")
    .send({ email: "bad-email", password: "password123" }).expect(400);
  assert.equal(response.body.success, false);
});

test("protected account endpoint rejects missing authentication", async () => {
  const response = await supertest(app).get("/api/auth/me").expect(401);
  assert.equal(response.body.success, false);
});

test("shortening rejects non-HTTP protocols", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "ftp://example.com/file", ownerId: "browser-owner-123" }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /http/i);
});

test("shortening rejects malformed URL strings", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "not a url", ownerId: "browser-owner-123" }).expect(400);
  assert.equal(response.body.success, false);
});

test("anonymous shortening requires a browser owner ID", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com" }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /browser id/i);
});

test("anonymous shortening rejects browser IDs outside the allowed length", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "x" }).expect(400);
  assert.equal(response.body.success, false);
});

test("shortening rejects aliases shorter than three characters", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "browser-owner-123", customAlias: "ab" }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /alias/i);
});

test("shortening rejects aliases containing unsupported characters", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "browser-owner-123", customAlias: "bad alias!" }).expect(400);
  assert.equal(response.body.success, false);
});

test("shortening rejects an invalid expiration date", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "browser-owner-123", expiresAt: "not-a-date" }).expect(400);
  assert.equal(response.body.success, false);
});

test("shortening rejects an expiration date in the past", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "browser-owner-123", expiresAt: "2000-01-01T00:00:00.000Z" }).expect(400);
  assert.equal(response.body.success, false);
});

test("link listing validates ownerId query parameters", async () => {
  const response = await supertest(app).get("/api/links?ownerId=x").expect(400);
  assert.equal(response.body.success, false);
});

test("statistics endpoint rejects malformed short-code parameters", async () => {
  const response = await supertest(app).get("/api/links/x/stats").expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /short code/i);
});

test("admin endpoints reject requests without authentication", async () => {
  const response = await supertest(app).get("/api/admin/overview").expect(401);
  assert.equal(response.body.success, false);
});

test("malformed JSON receives HTTP 400 and a standard error body", async () => {
  const response = await supertest(app).post("/api/links")
    .set("Content-Type", "application/json").send('{"longUrl":').expect(400);
  assert.equal(response.body.success, false);
});

test("JSON bodies larger than the configured limit receive HTTP 413", async () => {
  const response = await supertest(app).post("/api/links")
    .set("Content-Type", "application/json")
    .send(JSON.stringify({ longUrl: "https://example.com", padding: "x".repeat(12_000) }))
    .expect(413);
  assert.equal(response.body.success, false);
});

test("shortening rejects non-string custom alias values", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "browser-owner-123", customAlias: 123 }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /alias/i);
});

test("shortening rejects non-string expiration values", async () => {
  const response = await supertest(app).post("/api/links")
    .send({ longUrl: "https://example.com", ownerId: "browser-owner-123", expiresAt: 123 }).expect(400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /expiration/i);
});
