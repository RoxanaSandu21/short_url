import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { createAuthService } from "../services/authService.js";
import { createLinkService } from "../services/linkService.js";

const JWT_SECRET = "service-layer-tests-only";

test("auth service rejects invalid registration fields", async () => {
  const service = createAuthService({ users: {}, jwtSecret: JWT_SECRET });
  await assert.rejects(service.register({ name: "A", email: "valid@example.com", password: "password123" }), {
    status: 400
  });
  await assert.rejects(service.register({ name: "Valid Name", email: "bad-email", password: "password123" }), {
    status: 400
  });
  await assert.rejects(service.register({ name: "Valid Name", email: "valid@example.com", password: "short" }), {
    status: 400
  });
});

test("auth service normalizes email, hashes password and returns a signed token", async () => {
  let createdUser;
  const users = {
    existsByEmail: async () => false,
    create: async data => {
      createdUser = data;
      return { _id: "user-123", ...data };
    }
  };
  const service = createAuthService({ users, jwtSecret: JWT_SECRET });

  const result = await service.register({
    name: " Test User ",
    email: "  TEST@Example.com ",
    password: "correct horse battery"
  });

  assert.equal(createdUser.name, "Test User");
  assert.equal(createdUser.email, "test@example.com");
  assert.notEqual(createdUser.passwordHash, "correct horse battery");
  assert.equal(result.user.email, "test@example.com");
  assert.equal(result.user.role, "user");
  assert.equal(jwt.verify(result.token, JWT_SECRET).userId, "user-123");
});

test("auth service rejects an already registered email", async () => {
  const service = createAuthService({
    users: { existsByEmail: async () => true },
    jwtSecret: JWT_SECRET
  });

  await assert.rejects(
    service.register({ name: "Test User", email: "test@example.com", password: "password123" }),
    { status: 409 }
  );
});

test("auth service rejects malformed login data before accessing the repository", async () => {
  const service = createAuthService({ users: {}, jwtSecret: JWT_SECRET });
  await assert.rejects(service.login({ email: "bad-email", password: "password123" }), {
    status: 400
  });
});

function createLinkServiceFixture(overrides = {}) {
  const timestamp = new Date("2026-12-22T10:00:00.000Z");
  const defaultLink = {
    _id: { toString: () => "link-123", equals: other => String(other) === "link-123" },
    code: "abc1234",
    longUrl: "https://example.com/",
    normalizedUrl: "https://example.com/",
    ownerId: "browser-owner-123",
    clicks: 0,
    expiresAt: null,
    createdAt: timestamp,
    sharedUserIds: [],
    sharedOwnerIds: []
  };

  const links = {
    findExpiredDuplicateCandidates: async () => [],
    findActiveByDedupeKey: async () => null,
    findEarliestActiveByNormalizedUrl: async () => null,
    existsByCode: async () => false,
    create: async data => ({ ...defaultLink, ...data }),
    updateSharing: async () => ({}),
    findByIdWithOwner: async () => defaultLink,
    findVisible: async () => [],
    findByCode: async () => null,
    deleteOwnedByCode: async () => null,
    ...overrides.links
  };
  const expiredCodes = {
    existsByCode: async () => false,
    saveForLink: async () => {},
    findExpiredByCode: async () => null,
    deleteByCode: async () => {},
    ...overrides.expiredCodes
  };
  const blocklist = {
    findBlockedHostname: () => null,
    ...overrides.blocklist
  };

  return {
    service: createLinkService({
      links,
      expiredCodes,
      blocklist,
      codeGenerator: () => "abc1234",
      now: () => timestamp
    }),
    links,
    expiredCodes,
    defaultLink
  };
}

test("link service rejects non-HTTP destinations", async () => {
  const { service } = createLinkServiceFixture();
  await assert.rejects(
    service.create({ longUrl: "ftp://example.com/file", ownerId: "browser-owner-123" }),
    { status: 400 }
  );
});

test("link service requires browser ownership for anonymous shortening", async () => {
  const { service } = createLinkServiceFixture();
  await assert.rejects(service.create({ longUrl: "https://example.com" }), {
    status: 400
  });
});

test("link service blocks destinations present in the domain blocklist", async () => {
  const { service } = createLinkServiceFixture({
    blocklist: { findBlockedHostname: () => "malware.example" }
  });
  await assert.rejects(
    service.create({ longUrl: "https://malware.example/path", ownerId: "browser-owner-123" }),
    { status: 422 }
  );
});

test("link service creates a new anonymous short link through the repository", async () => {
  let createdData;
  const { service } = createLinkServiceFixture({
    links: {
      create: async data => {
        createdData = data;
        return {
          _id: "link-456",
          ...data,
          createdAt: new Date("2026-12-22T10:00:00.000Z"),
          sharedUserIds: [],
          sharedOwnerIds: []
        };
      }
    }
  });

  const result = await service.create(
    { longUrl: "https://example.com", ownerId: "browser-owner-123" },
    {},
    "http://localhost:5000"
  );

  assert.equal(createdData.code, "abc1234");
  assert.equal(createdData.ownerId, "browser-owner-123");
  assert.equal(createdData.normalizedUrl, "https://example.com/");
  assert.equal(result.shortUrl, "http://localhost:5000/abc1234");
  assert.equal(result.reused, false);
  assert.equal(result.canManage, true);
});

test("link service reuses a matching active link instead of creating another one", async () => {
  const sharedLink = {
    _id: { equals: other => String(other) === "existing-link" },
    code: "share123",
    longUrl: "https://example.com/",
    ownerId: "different-browser-owner",
    userId: undefined,
    clicks: 5,
    expiresAt: null,
    createdAt: new Date("2026-12-22T10:00:00.000Z"),
    sharedUserIds: [],
    sharedOwnerIds: []
  };
  let created = false;
  const { service } = createLinkServiceFixture({
    links: {
      findActiveByDedupeKey: async () => sharedLink,
      findByIdWithOwner: async () => sharedLink,
      create: async () => { created = true; }
    }
  });

  const result = await service.create(
    { longUrl: "https://example.com", ownerId: "browser-owner-123" },
    {},
    "http://localhost:5000"
  );

  assert.equal(result.code, "share123");
  assert.equal(result.reused, true);
  assert.equal(created, false);
});

test("link service rejects listing anonymous links with a malformed owner ID", async () => {
  const { service } = createLinkServiceFixture();
  await assert.rejects(service.list({ ownerId: "x" }), { status: 400 });
});

test("link service returns an expired-link tombstone in the stats response", async () => {
  const expiration = new Date("2026-12-01T10:00:00.000Z");
  const { service } = createLinkServiceFixture({
    expiredCodes: {
      findExpiredByCode: async () => ({
        code: "old1234",
        longUrl: "https://example.com/",
        clicks: 9,
        expiresAt: expiration,
        linkCreatedAt: new Date("2026-11-01T10:00:00.000Z")
      })
    }
  });

  const stats = await service.getStats("old1234", "http://localhost:5000");
  assert.equal(stats.isExpired, true);
  assert.equal(stats.shortUrl, "http://localhost:5000/old1234");
  assert.equal(stats.clicks, 9);
});

test("link service returns 404 when a link is not owned by the requesting browser", async () => {
  const { service } = createLinkServiceFixture();
  await assert.rejects(
    service.remove("abc1234", { ownerId: "browser-owner-123" }),
    { status: 404 }
  );
});
