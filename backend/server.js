import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import validator from "validator";
import { rateLimit } from "express-rate-limit";

const app = express();
app.set("trust proxy", 1);
app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173" }));
app.use(express.json({ limit: "10kb" }));

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error("JWT_SECRET is missing. Add it to backend/.env.");
  process.exit(1);
}

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false }
}, { timestamps: true });
const User = mongoose.model("User", userSchema);

const linkSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  longUrl: { type: String, required: true },
  normalizedUrl: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  // Kept only so existing pre-account links can continue redirecting.
  ownerId: { type: String, select: false },
  clicks: { type: Number, default: 0, min: 0 },
  expiresAt: { type: Date, default: null }
}, { timestamps: true });
linkSchema.index(
  { userId: 1, normalizedUrl: 1 },
  { unique: true, partialFilterExpression: { userId: { $exists: true } } }
);
const Link = mongoose.model("Link", linkSchema);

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
const makeCode = () => crypto.randomBytes(5).toString("base64url");
const isValidUrl = value => typeof value === "string" &&
  validator.isURL(value, { protocols: ["http", "https"], require_protocol: true, require_valid_protocol: true });
const makeToken = user => jwt.sign({ userId: user._id.toString() }, JWT_SECRET, { expiresIn: "7d" });
const publicUser = user => ({ id: user._id.toString(), name: user.name, email: user.email });
const output = (doc, req) => ({
  code: doc.code,
  shortUrl: `${(process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "")}/${doc.code}`,
  longUrl: doc.longUrl,
  clicks: doc.clicks,
  expiresAt: doc.expiresAt,
  createdAt: doc.createdAt
});

function requireAuth(req, res, next) {
  const header = req.get("authorization") || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({ message: "Please log in to continue." });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.userId;
    next();
  } catch {
    return res.status(401).json({ message: "Your session has expired. Please log in again." });
  }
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
    const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash });
    const token = makeToken(user);
    return res.status(201).json({ token, user: publicUser(user) });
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

app.post("/api/links/claim-legacy", requireAuth, async (req, res, next) => {
  try {
    const { ownerId } = req.body;
    if (typeof ownerId !== "string" || ownerId.length < 8 || ownerId.length > 100) {
      return res.status(400).json({ message: "A valid previous browser ID is required." });
    }

    const legacyLinks = await Link.find({ ownerId, userId: { $exists: false } }).select("_id normalizedUrl");
    let claimed = 0;
    for (const link of legacyLinks) {
      const alreadyOwned = await Link.exists({
        userId: req.userId,
        normalizedUrl: link.normalizedUrl
      });
      if (alreadyOwned) continue;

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

app.post("/api/links", requireAuth, async (req, res, next) => {
  try {
    const { longUrl, customAlias, expiresAt } = req.body;
    if (!isValidUrl(longUrl)) return res.status(400).json({ message: "Enter a valid HTTP or HTTPS URL." });
    if (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || new Date(expiresAt) <= new Date())) {
      return res.status(400).json({ message: "Expiration must be a future date." });
    }
    if (customAlias && (typeof customAlias !== "string" || !ALIAS.test(customAlias))) {
      return res.status(400).json({ message: "Alias must be 3–30 letters, numbers, hyphens or underscores." });
    }

    const parsed = new URL(longUrl);
    const normalizedUrl = parsed.toString();
    const duplicate = await Link.findOne({ userId: req.userId, normalizedUrl });
    if (duplicate) return res.json({ ...output(duplicate, req), reused: true });

    let code;
    if (customAlias) {
      if (await Link.exists({ code: customAlias })) return res.status(409).json({ message: "That alias is already in use." });
      code = customAlias;
    } else {
      for (let i = 0; i < 5; i++) {
        const candidate = makeCode();
        if (!await Link.exists({ code: candidate })) { code = candidate; break; }
      }
      if (!code) return res.status(503).json({ message: "Could not generate a unique code. Try again." });
    }

    try {
      const doc = await Link.create({
        code, longUrl: parsed.toString(), normalizedUrl,
        userId: req.userId, expiresAt: expiresAt ? new Date(expiresAt) : null
      });
      return res.status(201).json({ ...output(doc, req), reused: false });
    } catch (error) {
      if (error.code === 11000) {
        const same = await Link.findOne({ userId: req.userId, normalizedUrl });
        if (same) return res.json({ ...output(same, req), reused: true });
        if (customAlias) return res.status(409).json({ message: "That alias is already in use." });
      }
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

app.get("/api/links", requireAuth, async (req, res, next) => {
  try {
    const docs = await Link.find({ userId: req.userId }).sort({ createdAt: -1 }).lean();
    res.json(docs.map(doc => output(doc, req)));
  } catch (error) {
    next(error);
  }
});

app.put("/api/links/:code", requireAuth, async (req, res, next) => {
  try {
    const { longUrl, customAlias, expiresAt } = req.body;
    if (!isValidUrl(longUrl)) return res.status(400).json({ message: "Enter a valid HTTP or HTTPS URL." });
    if (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || new Date(expiresAt) <= new Date())) {
      return res.status(400).json({ message: "Expiration must be a future date." });
    }
    if (customAlias !== undefined && customAlias !== "" &&
        (typeof customAlias !== "string" || !ALIAS.test(customAlias))) {
      return res.status(400).json({ message: "Alias must be 3–30 letters, numbers, hyphens or underscores." });
    }

    const existing = await Link.findOne({ code: req.params.code, userId: req.userId });
    if (!existing) return res.status(404).json({ message: "Link not found." });

    const parsed = new URL(longUrl);
    const normalizedUrl = parsed.toString();
    const duplicate = await Link.findOne({
      userId: req.userId, normalizedUrl, code: { $ne: existing.code }
    });
    if (duplicate) return res.status(409).json({ message: "You already have a short link for this destination." });

    let nextCode = existing.code;
    if (customAlias && customAlias !== existing.code) {
      if (await Link.exists({ code: customAlias })) return res.status(409).json({ message: "That alias is already in use." });
      nextCode = customAlias;
    }

    existing.code = nextCode;
    existing.longUrl = parsed.toString();
    existing.normalizedUrl = normalizedUrl;
    existing.expiresAt = expiresAt ? new Date(expiresAt) : null;
    await existing.save();
    res.json(output(existing, req));
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "That alias is already in use." });
    next(error);
  }
});

app.get("/api/links/:code/stats", async (req, res, next) => {
  try {
    const doc = await Link.findOne({ code: req.params.code }).lean();
    if (!doc) return res.status(404).json({ message: "Short link not found." });
    res.json({ ...output(doc, req), isExpired: Boolean(doc.expiresAt && doc.expiresAt <= new Date()) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/links/:code", requireAuth, async (req, res, next) => {
  try {
    const deleted = await Link.findOneAndDelete({ code: req.params.code, userId: req.userId });
    if (!deleted) return res.status(404).json({ message: "Link not found." });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get("/:code", async (req, res, next) => {
  try {
    const doc = await Link.findOneAndUpdate(
      { code: req.params.code, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] },
      { $inc: { clicks: 1 } }, { new: true }
    );
    if (!doc) {
      const expired = await Link.exists({ code: req.params.code, expiresAt: { $ne: null, $lte: new Date() } });
      return res.status(expired ? 410 : 404).send(expired ? "This short link has expired." : "Short link not found.");
    }
    res.redirect(302, doc.longUrl);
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
mongoose.connect(process.env.MONGODB_URI)
  .then(async () => {
    // Remove the unique index from the old browser-owner model. New links use userId instead.
    await Link.collection.dropIndex("ownerId_1_normalizedUrl_1").catch(() => {});
    await Link.syncIndexes();
    app.listen(port, () => console.log(`Shortly API listening on ${port}`));
  })
  .catch(error => {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  });
