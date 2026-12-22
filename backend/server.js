import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import crypto from "node:crypto";
import net from "node:net";
import { readFileSync } from "node:fs";
import bcrypt from "bcryptjs";
import { findBlockedDomain, normalizeHostname, parseHostfile } from "./blocklist.js";
import jwt from "jsonwebtoken";
import validator from "validator";
import { rateLimit } from "express-rate-limit";

const app = express();
app.set("trust proxy", 1);

function loadCuratedBlocklist() {
  try {
    const values = JSON.parse(readFileSync(new URL("./data/blocked-domains.json", import.meta.url), "utf8"));
    return new Set((Array.isArray(values) ? values : []).map(normalizeHostname).filter(Boolean));
  } catch (error) {
    console.warn("Could not load backend/data/blocked-domains.json:", error.message);
    return new Set();
  }
}

const curatedBlockedDomains = loadCuratedBlocklist();
let urlhausBlockedDomains = new Set();
let blockedDomains = new Set(curatedBlockedDomains);

async function refreshUrlhausBlocklist() {
  const feedUrl = process.env.URLHAUS_HOSTFILE_URL;
  if (!feedUrl) return;

  try {
    const response = await fetch(feedUrl, {
      headers: { Accept: "text/plain" },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`URLhaus feed returned HTTP ${response.status}`);

    const content = await response.text();
    const nextDomains = parseHostfile(content);
    if (!nextDomains.size) {
      throw new Error("The feed did not contain any valid hostnames; keeping the previous blocklist.");
    }

    urlhausBlockedDomains = nextDomains;
    blockedDomains = new Set([...curatedBlockedDomains, ...urlhausBlockedDomains]);
    console.log(`Malicious-domain blocklist refreshed: ${blockedDomains.size} domains.`);
  } catch (error) {
    // Preserve the last known-good feed if the provider is temporarily unavailable.
    console.warn("Could not refresh URLhaus blocklist:", error.message);
  }
}

function blockedDomainForUrl(value) {
  try {
    return findBlockedDomain(new URL(value).hostname, blockedDomains);
  } catch {
    return null;
  }
}
const allowedClientOrigins = new Set(
  (process.env.CLIENT_URL || "http://localhost:5173")
    .split(",")
    .map(origin => origin.trim())
    .filter(Boolean)
);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedClientOrigins.has(origin)) return callback(null, true);
    return callback(new Error("This frontend origin is not allowed by CORS."));
  }
}));
app.use(express.json({ limit: "10kb" }));

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error("JWT_SECRET is missing. Add it to backend/.env.");
  process.exit(1);
}

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["user", "admin"], default: "user" }
}, { timestamps: true });
const User = mongoose.model("User", userSchema);

const linkSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  longUrl: { type: String, required: true },
  normalizedUrl: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: false },
  ownerId: { type: String, select: false },
  // One canonical active short link per normalized destination, regardless of owner.
  dedupeKey: { type: String, select: false },
  // Additional accounts/browsers that have used the globally shared short link.
  sharedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  sharedOwnerIds: [{ type: String }],
  clicks: { type: Number, default: 0, min: 0 },
  expiresAt: { type: Date, default: null }
}, { timestamps: true });
linkSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
linkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const Link = mongoose.model("Link", linkSchema);

// A short-lived tombstone preserves HTTP 410 after MongoDB's TTL monitor removes an expired link.
const expiredCodeSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  deleteAt: { type: Date, required: true },
  longUrl: { type: String, default: "" },
  clicks: { type: Number, default: 0 },
  linkCreatedAt: { type: Date, default: null }
}, { timestamps: true });
expiredCodeSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });
const ExpiredCode = mongoose.model("ExpiredCode", expiredCodeSchema);

// Visit events are used for the admin dashboard. Raw visitor IP addresses are never stored.
const visitSchema = new mongoose.Schema({
  linkId: { type: mongoose.Schema.Types.ObjectId, ref: "Link", required: true },
  code: { type: String, required: true },
  city: { type: String, default: "Unknown" },
  region: { type: String, default: "Unknown" },
  country: { type: String, default: "Unknown" },
  countryCode: { type: String, default: "" }
}, { timestamps: true });
visitSchema.index({ createdAt: 1 });
visitSchema.index({ country: 1, createdAt: 1 });
const LinkVisit = mongoose.model("LinkVisit", visitSchema);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many authentication attempts. Try again later." }
});
const createLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many links created. Try again later." }
});
app.use("/api/auth", authLimiter);
app.use("/api/links", (req, res, next) => req.method === "POST" ? createLimiter(req, res, next) : next());

const ALIAS = /^[a-zA-Z0-9_-]{3,30}$/;
const TOMBSTONE_DAYS = 30;
const makeCode = () => crypto.randomBytes(5).toString("base64url");
const isValidUrl = value => typeof value === "string" &&
  validator.isURL(value, { protocols: ["http", "https"], require_protocol: true, require_valid_protocol: true });
const makeToken = user => jwt.sign({ userId: user._id.toString() }, JWT_SECRET, { expiresIn: "7d" });
const publicUser = user => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role || "user"
});
const output = (doc, req, ownerId = "") => ({
  code: doc.code,
  shortUrl: `${(process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "")}/${doc.code}`,
  longUrl: doc.longUrl,
  isShared: Boolean(doc.sharedUserIds?.length || doc.sharedOwnerIds?.length),
  canManage: Boolean(
    (req.userId && doc.userId?.toString() === req.userId) ||
    (!doc.userId && ownerId && doc.ownerId === ownerId)
  ),
  clicks: doc.clicks,
  expiresAt: doc.expiresAt,
  createdAt: doc.createdAt
});

function readToken(req) {
  const header = req.get("authorization") || "";
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) throw new Error("INVALID_TOKEN");
  return jwt.verify(token, JWT_SECRET).userId;
}

function requireAuth(req, res, next) {
  try {
    const userId = readToken(req);
    if (!userId) return res.status(401).json({ message: "Please log in to continue." });
    req.userId = userId;
    next();
  } catch {
    return res.status(401).json({ message: "Your session has expired. Please log in again." });
  }
}

function optionalAuth(req, res, next) {
  try {
    req.userId = readToken(req);
    next();
  } catch {
    return res.status(401).json({ message: "Your session has expired. Please log in again." });
  }
}

async function requireAdmin(req, res, next) {
  try {
    const user = await User.findById(req.userId).select("role");
    if (!user || user.role !== "admin") {
      return res.status(403).json({ message: "Administrator access is required." });
    }
    next();
  } catch (error) {
    next(error);
  }
}

// Management is reserved for the original owner. Sharing a destination grants
// visibility, not permission to change or delete another person's short link.
function ownerScope(req, ownerId) {
  if (req.userId) {
    const clauses = [{ userId: req.userId }];
    if (ownerId) clauses.push({ ownerId, userId: { $exists: false } });
    return { $or: clauses };
  }
  return { ownerId, userId: { $exists: false } };
}

function visibleScope(req, ownerId) {
  if (req.userId) {
    const clauses = [
      { userId: req.userId },
      { sharedUserIds: req.userId }
    ];
    if (ownerId) {
      clauses.push(
        { ownerId, userId: { $exists: false } },
        { sharedOwnerIds: ownerId }
      );
    }
    return { $or: clauses };
  }
  return {
    $or: [
      { ownerId, userId: { $exists: false } },
      { sharedOwnerIds: ownerId }
    ]
  };
}

function getClientIp(req) {
  const raw = String(req.ip || req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  return net.isIP(raw) ? raw : "";
}

async function lookupLocation(ip) {
  if (!ip || !process.env.IPINFO_TOKEN || ip === "127.0.0.1" || ip === "::1") {
    return { city: "Unknown", region: "Unknown", country: "Unknown", countryCode: "" };
  }
  try {
    const plan = (process.env.IPINFO_PLAN || "lite").toLowerCase();
    const endpoint = plan === "core" ? "lookup" : "lite";
    const url = new URL(`https://api.ipinfo.io/${endpoint}/${encodeURIComponent(ip)}`);
    url.searchParams.set("token", process.env.IPINFO_TOKEN);
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error(`IPinfo returned ${response.status}`);
    const data = await response.json();
    const geo = data.geo || data;
    return {
      city: geo.city || "Unknown",
      region: geo.region || "Unknown",
      country: geo.country || geo.country_name || "Unknown",
      countryCode: geo.country_code || ""
    };
  } catch (error) {
    console.warn("Visitor geolocation lookup failed:", error.message);
    return { city: "Unknown", region: "Unknown", country: "Unknown", countryCode: "" };
  }
}

function tombstoneExpiryDate(expiresAt) {
  return new Date(new Date(expiresAt).getTime() + TOMBSTONE_DAYS * 24 * 60 * 60 * 1000);
}

async function saveExpiredCode(code, expiresAt, linkData = {}) {
  if (!expiresAt) {
    await ExpiredCode.deleteOne({ code });
    return;
  }
  await ExpiredCode.updateOne(
    { code },
    {
      $set: {
        expiresAt,
        deleteAt: tombstoneExpiryDate(expiresAt),
        ...linkData
      }
    },
    { upsert: true }
  );
}

async function recordVisit(link, req) {
  const location = await lookupLocation(getClientIp(req));
  await LinkVisit.create({ linkId: link._id, code: link.code, ...location });
}

async function removeExpiredDuplicates(scope, normalizedUrl) {
  const now = new Date();
  const expired = await Link.find({
    ...scope,
    normalizedUrl,
    expiresAt: { $ne: null, $lte: now }
  }).select("_id code expiresAt longUrl clicks createdAt").lean();

  if (!expired.length) return;
  await ExpiredCode.bulkWrite(expired.map(link => ({
    updateOne: {
      filter: { code: link.code },
      update: {
        $set: {
          expiresAt: link.expiresAt,
          deleteAt: tombstoneExpiryDate(link.expiresAt),
          longUrl: link.longUrl,
          clicks: link.clicks || 0,
          linkCreatedAt: link.createdAt || null
        }
      },
      upsert: true
    }
  })));
  await Link.deleteMany({ _id: { $in: expired.map(link => link._id) } });
}

// Reuse the canonical active link globally and grant the current account/browser
// access to it. The sparse unique dedupeKey index also protects concurrent creates.
async function findOrShareExistingLink(normalizedUrl, req, ownerId) {
  const active = {
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  };
  let link = await Link.findOne({ dedupeKey: normalizedUrl, ...active }).select("+ownerId");
  if (!link) {
    link = await Link.findOne({ normalizedUrl, ...active })
      .sort({ createdAt: 1 })
      .select("+ownerId");
  }
  if (!link) return null;

  const update = { $set: { dedupeKey: normalizedUrl } };
  if (req.userId) {
    if (link.userId?.toString() !== req.userId) {
      update.$addToSet = { sharedUserIds: req.userId };
    }
  } else if (link.userId || link.ownerId !== ownerId) {
    update.$addToSet = { sharedOwnerIds: ownerId };
  }

  try {
    await Link.updateOne({ _id: link._id }, update);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const winner = await Link.findOne({ dedupeKey: normalizedUrl, ...active }).select("+ownerId");
    if (!winner) throw error;
    if (!winner._id.equals(link._id)) {
      return findOrShareExistingLink(normalizedUrl, req, ownerId);
    }
  }

  return (await Link.findById(link._id).select("+ownerId")) || link;
}

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

app.post("/api/auth/register", async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 60) {
      return res.status(400).json({ message: "Name must contain between 2 and 60 characters." });
    }
    if (typeof email !== "string" || !validator.isEmail(email)) {
      return res.status(400).json({ message: "Enter a valid email address." });
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 72) {
      return res.status(400).json({ message: "Password must contain between 8 and 72 characters." });
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (await User.exists({ email: normalizedEmail })) {
      return res.status(409).json({ message: "An account with this email already exists." });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    // Public registration never grants admin rights. ADMIN_EMAIL only promotes
    // an already-existing account during server startup.
    const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash, role: "user" });
    return res.status(201).json({ token: makeToken(user), user: publicUser(user) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "An account with this email already exists." });
    next(error);
  }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== "string" || typeof password !== "string") {
      return res.status(400).json({ message: "Enter your email and password." });
    }
    const user = await User.findOne({ email: email.trim().toLowerCase() }).select("+passwordHash");
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ message: "Incorrect email or password." });
    }
    return res.json({ token: makeToken(user), user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/me", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(401).json({ message: "Account not found. Please log in again." });
    res.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

// Anonymous links made in the current browser can be claimed when its owner signs in.
app.post("/api/links/claim-legacy", requireAuth, async (req, res, next) => {
  try {
    const { ownerId } = req.body;
    if (typeof ownerId !== "string" || ownerId.length < 8 || ownerId.length > 100) {
      return res.status(400).json({ message: "A valid previous browser ID is required." });
    }
    const legacyLinks = await Link.find({ ownerId, userId: { $exists: false } }).select("_id normalizedUrl");
    let claimed = 0;
    for (const link of legacyLinks) {
      const duplicate = await Link.exists({
        normalizedUrl: link.normalizedUrl,
        $or: [{ userId: req.userId }, { sharedUserIds: req.userId }]
      });
      if (duplicate) continue;
      await Link.updateOne(
        { _id: link._id, userId: { $exists: false } },
        { $set: { userId: req.userId }, $unset: { ownerId: "" } }
      );
      claimed += 1;
    }
    res.json({ claimed });
  } catch (error) {
    next(error);
  }
});

// Link creation is intentionally public. Signed-in users get account ownership;
// anonymous visitors get browser ownership through ownerId.
app.post("/api/links", optionalAuth, async (req, res, next) => {
  try {
    const { longUrl, customAlias, expiresAt } = req.body;
    const ownerId = req.body.ownerId;
    if (!isValidUrl(longUrl)) return res.status(400).json({ message: "Enter a valid HTTP or HTTPS URL." });
    if (!req.userId && (typeof ownerId !== "string" || ownerId.length < 8 || ownerId.length > 100)) {
      return res.status(400).json({ message: "A valid browser ID is required for anonymous links." });
    }
    if (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || new Date(expiresAt) <= new Date())) {
      return res.status(400).json({ message: "Expiration must be a future date." });
    }
    if (customAlias && (typeof customAlias !== "string" || !ALIAS.test(customAlias))) {
      return res.status(400).json({ message: "Alias must be 3–30 letters, numbers, hyphens or underscores." });
    }

    const parsed = new URL(longUrl);
    const blockedDomain = findBlockedDomain(parsed.hostname, blockedDomains);
    if (blockedDomain) {
      return res.status(422).json({
        message: "This destination is blocked because its domain appears on the malicious-domain blocklist."
      });
    }
    const normalizedUrl = parsed.toString();
    await removeExpiredDuplicates({}, normalizedUrl);
    const duplicate = await findOrShareExistingLink(normalizedUrl, req, ownerId);
    if (duplicate) return res.json({ ...output(duplicate, req, ownerId), reused: true });

    let doc = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      let code = customAlias || makeCode();
      const codeTaken = await Link.exists({ code }) || await ExpiredCode.exists({ code });
      if (codeTaken) {
        if (customAlias) return res.status(409).json({ message: "That alias is already in use." });
        continue;
      }

      try {
        doc = await Link.create({
          code,
          longUrl: parsed.toString(),
          normalizedUrl,
          dedupeKey: normalizedUrl,
          ...(req.userId ? { userId: req.userId } : { ownerId }),
          clicks: 0,
          expiresAt: expiresAt ? new Date(expiresAt) : null
        });
        if (doc.expiresAt) {
          await saveExpiredCode(doc.code, doc.expiresAt, {
            longUrl: doc.longUrl,
            clicks: doc.clicks,
            linkCreatedAt: doc.createdAt
          });
        }
        break;
      } catch (error) {
        if (error.code === 11000) {
          // A parallel request may have created this destination first.
          const winner = await findOrShareExistingLink(normalizedUrl, req, ownerId);
          if (winner) return res.json({ ...output(winner, req, ownerId), reused: true });
          if (customAlias) return res.status(409).json({ message: "That alias is already in use." });
          continue;
        }
        throw error;
      }
    }

    if (!doc) return res.status(503).json({ message: "Could not generate a unique code. Please try again." });
    return res.status(201).json({ ...output(doc, req, ownerId), reused: false });
  } catch (error) {
    next(error);
  }
});

app.get("/api/links", optionalAuth, async (req, res, next) => {
  try {
    const { ownerId } = req.query;
    if (!req.userId && (typeof ownerId !== "string" || ownerId.length < 8)) {
      return res.status(400).json({ message: "A valid browser ID is required to list anonymous links." });
    }
    const docs = await Link.find(visibleScope(req, ownerId))
      .select("+ownerId")
      .sort({ createdAt: -1 })
      .lean();
    res.json(docs.map(doc => output(doc, req, ownerId)));
  } catch (error) {
    next(error);
  }
});

app.put("/api/links/:code", optionalAuth, async (req, res, next) => {
  try {
    const { longUrl, customAlias, expiresAt, ownerId } = req.body;
    if (!isValidUrl(longUrl)) return res.status(400).json({ message: "Enter a valid HTTP or HTTPS URL." });
    if (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || new Date(expiresAt) <= new Date())) {
      return res.status(400).json({ message: "Expiration must be a future date." });
    }
    if (customAlias !== undefined && customAlias !== "" &&
        (typeof customAlias !== "string" || !ALIAS.test(customAlias))) {
      return res.status(400).json({ message: "Alias must be 3–30 letters, numbers, hyphens or underscores." });
    }
    if (!req.userId && (typeof ownerId !== "string" || ownerId.length < 8 || ownerId.length > 100)) {
      return res.status(400).json({ message: "A valid browser ID is required." });
    }

    const existing = await Link.findOne({ code: req.params.code, ...ownerScope(req, ownerId) }).select("+ownerId");
    if (!existing) return res.status(404).json({ message: "Link not found or you do not own it." });

    const parsed = new URL(longUrl);
    const blockedDomain = findBlockedDomain(parsed.hostname, blockedDomains);
    if (blockedDomain) {
      return res.status(422).json({
        message: "This destination is blocked because its domain appears on the malicious-domain blocklist."
      });
    }
    const normalizedUrl = parsed.toString();
    await removeExpiredDuplicates({}, normalizedUrl);
    const duplicate = await Link.findOne({
      normalizedUrl,
      code: { $ne: existing.code },
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
    });
    if (duplicate) {
      return res.status(409).json({ message: "A shared short link already exists for this destination." });
    }

    let nextCode = existing.code;
    if (customAlias && customAlias !== existing.code) {
      if (await Link.exists({ code: customAlias }) || await ExpiredCode.exists({ code: customAlias })) {
        return res.status(409).json({ message: "That alias is already in use." });
      }
      nextCode = customAlias;
    }

    if (nextCode !== existing.code) await ExpiredCode.deleteOne({ code: existing.code });
    existing.code = nextCode;
    existing.longUrl = parsed.toString();
    existing.normalizedUrl = normalizedUrl;
    existing.dedupeKey = normalizedUrl;
    existing.expiresAt = expiresAt ? new Date(expiresAt) : null;
    await existing.save();
    await saveExpiredCode(existing.code, existing.expiresAt, {
      longUrl: existing.longUrl,
      clicks: existing.clicks,
      linkCreatedAt: existing.createdAt
    });
    res.json(output(existing, req, ownerId));
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "That alias is already in use." });
    next(error);
  }
});

app.get("/api/links/:code/stats", async (req, res, next) => {
  try {
    const doc = await Link.findOne({ code: req.params.code }).lean();
    if (!doc) {
      const expired = await ExpiredCode.findOne({
        code: req.params.code,
        expiresAt: { $lte: new Date() }
      }).lean();
      if (!expired) return res.status(404).json({ message: "Short link not found." });
      return res.json({
        code: expired.code,
        shortUrl: `${(process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "")}/${expired.code}`,
        longUrl: expired.longUrl,
        clicks: expired.clicks || 0,
        expiresAt: expired.expiresAt,
        createdAt: expired.linkCreatedAt || expired.createdAt,
        isExpired: true
      });
    }
    res.json({ ...output(doc, req), isExpired: Boolean(doc.expiresAt && doc.expiresAt <= new Date()) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/links/:code", optionalAuth, async (req, res, next) => {
  try {
    const ownerId = req.query.ownerId;
    if (!req.userId && (typeof ownerId !== "string" || ownerId.length < 8)) {
      return res.status(400).json({ message: "A valid browser ID is required." });
    }
    const deleted = await Link.findOneAndDelete({ code: req.params.code, ...ownerScope(req, ownerId) });
    if (!deleted) return res.status(404).json({ message: "Link not found or you do not own it." });
    await ExpiredCode.deleteOne({ code: req.params.code });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/overview", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const activeFilter = { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
    const [totalLinks, totalUsers, topDocs, visitCount, dailyRows, locationRows] = await Promise.all([
      Link.countDocuments(activeFilter),
      User.countDocuments(),
      Link.find(activeFilter).sort({ clicks: -1, createdAt: -1 }).limit(10).populate("userId", "name email").lean(),
      LinkVisit.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
      LinkVisit.aggregate([
        { $match: { createdAt: { $gte: thirtyDaysAgo } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, visits: { $sum: 1 } } },
        { $sort: { _id: 1 } }
      ]),
      LinkVisit.aggregate([
        { $match: { createdAt: { $gte: thirtyDaysAgo }, country: { $ne: "Unknown" } } },
        { $group: { _id: "$country", countryCode: { $first: "$countryCode" }, visits: { $sum: 1 } } },
        { $sort: { visits: -1 } },
        { $limit: 10 }
      ])
    ]);

    const dailyMap = new Map(dailyRows.map(row => [row._id, row.visits]));
    const dailyVisits = [];
    for (let offset = 29; offset >= 0; offset--) {
      const date = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
      const key = date.toISOString().slice(0, 10);
      dailyVisits.push({ date: key, visits: dailyMap.get(key) || 0 });
    }

    const topLinks = topDocs.map(doc => ({
      ...output(doc, req),
      owner: doc.userId ? { name: doc.userId.name, email: doc.userId.email } : { name: "Anonymous visitor", email: "" }
    }));

    res.json({
      summary: {
        totalLinks,
        totalUsers,
        visitsLast30Days: visitCount,
        averageDailyVisits: Number((visitCount / 30).toFixed(1))
      },
      topLinks,
      dailyVisits,
      locations: locationRows.map(row => ({
        country: row._id,
        countryCode: row.countryCode || "",
        visits: row.visits
      })),
      geolocationEnabled: Boolean(process.env.IPINFO_TOKEN)
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/links", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const now = new Date();
    const filter = { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
    const [total, docs] = await Promise.all([
      Link.countDocuments(filter),
      Link.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("userId", "name email")
        .lean()
    ]);

    res.json({
      items: docs.map(doc => ({
        ...output(doc, req),
        owner: doc.userId
          ? { name: doc.userId.name, email: doc.userId.email }
          : { name: "Anonymous visitor", email: "" }
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (error) {
    next(error);
  }
});

app.get("/:code", async (req, res, next) => {
  try {
    const now = new Date();
    const doc = await Link.findOneAndUpdate(
      { code: req.params.code, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
      { $inc: { clicks: 1 } },
      { new: true }
    );
    if (!doc) {
      const expired = await ExpiredCode.exists({ code: req.params.code, expiresAt: { $lte: now } });
      return res.status(expired ? 410 : 404).send(expired ? "This short link has expired." : "Short link not found.");
    }
    if (blockedDomainForUrl(doc.longUrl)) {
      return res.status(451).send("This destination has been blocked because its domain appears on the malicious-domain blocklist.");
    }
    void recordVisit(doc, req).catch(error => console.error("Could not record visit:", error.message));
    return res.redirect(302, doc.longUrl);
  } catch (error) {
    next(error);
  }
});

app.use((req, res) => res.status(404).json({ message: "Route not found." }));
app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({ message: "Something went wrong on the server." });
});

const port = process.env.PORT || 5000;
mongoose.connect(process.env.MONGODB_URI, { autoIndex: false })
  .then(async () => {
    await User.syncIndexes();

    // Drop the former unique indexes; duplicates are checked only among active links per owner.
    await Link.collection.dropIndex("ownerId_1_normalizedUrl_1").catch(() => {});
    await Link.collection.dropIndex("userId_1_normalizedUrl_1").catch(() => {});
    await ExpiredCode.syncIndexes();
    await LinkVisit.syncIndexes();

    // Preserve 410 responses before creating the TTL index that removes expired links.
    const oldExpiringLinks = await Link.find({ expiresAt: { $type: "date" } }).select("code expiresAt longUrl clicks createdAt").lean();
    if (oldExpiringLinks.length) {
      await ExpiredCode.bulkWrite(oldExpiringLinks.map(link => ({
        updateOne: {
          filter: { code: link.code },
          update: {
            $set: {
              expiresAt: link.expiresAt,
              deleteAt: tombstoneExpiryDate(link.expiresAt),
              longUrl: link.longUrl,
              clicks: link.clicks || 0,
              linkCreatedAt: link.createdAt || null
            }
          },
          upsert: true
        }
      })));
    }

    // Promote exactly the configured existing account; never grant admin by signup order.
    const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    if (adminEmail) {
      await User.updateMany({ role: "admin", email: { $ne: adminEmail } }, { $set: { role: "user" } });
      await User.updateOne({ email: adminEmail }, { $set: { role: "admin" } });
    }

    await Link.syncIndexes();

    // Load the optional remote feed before accepting requests so the first
    // shortening/redirect request sees the latest successfully fetched list.
    if (process.env.URLHAUS_HOSTFILE_URL) {
      await refreshUrlhausBlocklist();
    } else {
      console.log(`Curated malicious-domain blocklist loaded: ${blockedDomains.size} domains. Configure URLHAUS_HOSTFILE_URL to enable feed updates.`);
    }

    app.listen(port, () => console.log(`Shortly API listening on ${port}`));

    if (process.env.URLHAUS_HOSTFILE_URL) {
      const intervalMs = Math.max(5 * 60 * 1000, Number(process.env.BLOCKLIST_REFRESH_INTERVAL_MS) || 6 * 60 * 60 * 1000);
      const refreshTimer = setInterval(refreshUrlhausBlocklist, intervalMs);
      refreshTimer.unref?.();
    }
  })
  .catch(error => {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  });
