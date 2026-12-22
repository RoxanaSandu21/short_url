import { Link } from "../models/index.js";

function activeFilter(now) {
  return { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
}

export const linkRepository = {
  existsByCode(code) {
    return Link.exists({ code });
  },

  create(linkData) {
    return Link.create(linkData);
  },

  findActiveByDedupeKey(normalizedUrl, now = new Date()) {
    return Link.findOne({
      dedupeKey: normalizedUrl,
      ...activeFilter(now)
    }).select("+ownerId");
  },

  findEarliestActiveByNormalizedUrl(normalizedUrl, now = new Date()) {
    return Link.findOne({
      normalizedUrl,
      ...activeFilter(now)
    }).sort({ createdAt: 1 }).select("+ownerId");
  },

  updateSharing(linkId, update) {
    return Link.updateOne({ _id: linkId }, update);
  },

  findByIdWithOwner(id) {
    return Link.findById(id).select("+ownerId");
  },

  findExpiredDuplicateCandidates(normalizedUrl, now = new Date()) {
    return Link.find({
      normalizedUrl,
      expiresAt: { $ne: null, $lte: now }
    }).select("_id code expiresAt longUrl clicks createdAt").lean();
  },

  deleteByIds(ids) {
    return Link.deleteMany({ _id: { $in: ids } });
  },

  findVisible(scope) {
    return Link.find(scope).select("+ownerId").sort({ createdAt: -1 }).lean();
  },

  findOwnedByCode(code, ownerScope) {
    return Link.findOne({ code, ...ownerScope }).select("+ownerId");
  },

  findByCode(code) {
    return Link.findOne({ code }).lean();
  },

  findActiveDuplicate(normalizedUrl, excludedCode, now = new Date()) {
    return Link.findOne({
      normalizedUrl,
      code: { $ne: excludedCode },
      ...activeFilter(now)
    }).lean();
  },

  findLegacyAnonymousLinks(ownerId) {
    return Link.find({
      ownerId,
      userId: { $exists: false }
    }).select("_id normalizedUrl").lean();
  },

  existsForUserDestination(normalizedUrl, userId) {
    return Link.exists({
      normalizedUrl,
      $or: [{ userId }, { sharedUserIds: userId }]
    });
  },

  claimLegacyLink(id, userId) {
    return Link.updateOne(
      { _id: id, userId: { $exists: false } },
      { $set: { userId }, $unset: { ownerId: "" } }
    );
  },

  updateById(id, changes) {
    return Link.findByIdAndUpdate(
      id,
      { $set: changes },
      { new: true, runValidators: true }
    ).select("+ownerId");
  },

  deleteOwnedByCode(code, ownerScope) {
    return Link.findOneAndDelete({ code, ...ownerScope });
  },

  incrementClicksForActiveCode(code, now = new Date()) {
    return Link.findOneAndUpdate(
      { code, ...activeFilter(now) },
      { $inc: { clicks: 1 } },
      { new: true }
    );
  },

  countActive(now = new Date()) {
    return Link.countDocuments(activeFilter(now));
  },

  findTopActive(now = new Date(), limit = 10) {
    return Link.find(activeFilter(now))
      .sort({ clicks: -1, createdAt: -1 })
      .limit(limit)
      .populate("userId", "name email")
      .lean();
  },

  findActivePage(now = new Date(), skip = 0, limit = 50) {
    return Link.find(activeFilter(now))
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("userId", "name email")
      .lean();
  },

  countActiveForFilter(now = new Date()) {
    return Link.countDocuments(activeFilter(now));
  },

  findLinksWithExpiration() {
    return Link.find({ expiresAt: { $type: "date" } })
      .select("code expiresAt longUrl clicks createdAt")
      .lean();
  },

  dropLegacyIndexes() {
    return Promise.all([
      Link.collection.dropIndex("ownerId_1_normalizedUrl_1").catch(() => {}),
      Link.collection.dropIndex("userId_1_normalizedUrl_1").catch(() => {})
    ]);
  },

  syncIndexes() {
    return Link.syncIndexes();
  }
};
