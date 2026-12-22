import { ExpiredCode } from "../models/index.js";

export const expiredCodeRepository = {
  existsByCode(code) {
    return ExpiredCode.exists({ code });
  },

  existsExpiredByCode(code, now = new Date()) {
    return ExpiredCode.exists({ code, expiresAt: { $lte: now } });
  },

  findExpiredByCode(code, now = new Date()) {
    return ExpiredCode.findOne({
      code,
      expiresAt: { $lte: now }
    }).lean();
  },

  async saveForLink(code, expiresAt, linkData = {}, deleteAt) {
    if (!expiresAt) {
      await ExpiredCode.deleteOne({ code });
      return;
    }

    await ExpiredCode.updateOne(
      { code },
      {
        $set: {
          expiresAt,
          deleteAt,
          ...linkData
        }
      },
      { upsert: true }
    );
  },

  async saveMany(records) {
    if (!records.length) return;
    await ExpiredCode.bulkWrite(records.map(record => ({
      updateOne: {
        filter: { code: record.code },
        update: {
          $set: {
            expiresAt: record.expiresAt,
            deleteAt: record.deleteAt,
            longUrl: record.longUrl,
            clicks: record.clicks || 0,
            linkCreatedAt: record.linkCreatedAt || null
          }
        },
        upsert: true
      }
    })));
  },

  deleteByCode(code) {
    return ExpiredCode.deleteOne({ code });
  },

  syncIndexes() {
    return ExpiredCode.syncIndexes();
  }
};
