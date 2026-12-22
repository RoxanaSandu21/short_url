import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["user", "admin"], default: "user" }
}, { timestamps: true });
export const User = mongoose.model("User", userSchema);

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
export const Link = mongoose.model("Link", linkSchema);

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
export const ExpiredCode = mongoose.model("ExpiredCode", expiredCodeSchema);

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
export const LinkVisit = mongoose.model("LinkVisit", visitSchema);

