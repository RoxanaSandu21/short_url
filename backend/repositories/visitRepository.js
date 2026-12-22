import { LinkVisit } from "../models/index.js";

export const visitRepository = {
  create(visit) {
    return LinkVisit.create(visit);
  },

  countSince(startDate) {
    return LinkVisit.countDocuments({ createdAt: { $gte: startDate } });
  },

  getDailyCountsSince(startDate) {
    return LinkVisit.aggregate([
      { $match: { createdAt: { $gte: startDate } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          visits: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]);
  },

  getTopLocationsSince(startDate, limit = 10) {
    return LinkVisit.aggregate([
      {
        $match: {
          createdAt: { $gte: startDate },
          country: { $ne: "Unknown" }
        }
      },
      {
        $group: {
          _id: "$country",
          countryCode: { $first: "$countryCode" },
          visits: { $sum: 1 }
        }
      },
      { $sort: { visits: -1 } },
      { $limit: limit }
    ]);
  },

  syncIndexes() {
    return LinkVisit.syncIndexes();
  }
};
