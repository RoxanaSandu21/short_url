import AppError from "../errors/AppError.js";
import { createLinkPresenter } from "./linkPresenter.js";

export function createAdminService({ links, users, visits, configuredBaseUrl = process.env.BASE_URL || "", ipinfoToken = process.env.IPINFO_TOKEN }) {
  const presentLink = createLinkPresenter({ configuredBaseUrl });

  async function getOverview(requestBaseUrl = "") {
    const currentTime = new Date();
    const thirtyDaysAgo = new Date(currentTime.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [totalLinks, totalUsers, topDocs, visitCount, dailyRows, locationRows] = await Promise.all([
      links.countActive(currentTime),
      users.count(),
      links.findTopActive(currentTime, 10),
      visits.countSince(thirtyDaysAgo),
      visits.getDailyCountsSince(thirtyDaysAgo),
      visits.getTopLocationsSince(thirtyDaysAgo, 10)
    ]);

    const dailyMap = new Map(dailyRows.map(row => [row._id, row.visits]));
    const dailyVisits = [];
    for (let offset = 29; offset >= 0; offset--) {
      const date = new Date(currentTime.getTime() - offset * 24 * 60 * 60 * 1000);
      const key = date.toISOString().slice(0, 10);
      dailyVisits.push({ date: key, visits: dailyMap.get(key) || 0 });
    }

    return {
      summary: {
        totalLinks,
        totalUsers,
        visitsLast30Days: visitCount,
        averageDailyVisits: Number((visitCount / 30).toFixed(1))
      },
      topLinks: topDocs.map(doc => ({
        ...presentLink(doc, { requestBaseUrl }),
        owner: doc.userId
          ? { name: doc.userId.name, email: doc.userId.email }
          : { name: "Anonymous visitor", email: "" }
      })),
      dailyVisits,
      locations: locationRows.map(row => ({
        country: row._id,
        countryCode: row.countryCode || "",
        visits: row.visits
      })),
      geolocationEnabled: Boolean(ipinfoToken)
    };
  }

  async function getLinks(query = {}, requestBaseUrl = "") {
    const { page: rawPage, limit: rawLimit } = query;
    if ((rawPage !== undefined && !/^[1-9]\d*$/.test(rawPage)) ||
        (rawLimit !== undefined && !/^[1-9]\d*$/.test(rawLimit))) {
      throw new AppError(400, "Page and limit must be positive integers.");
    }

    const page = rawPage === undefined ? 1 : Number.parseInt(rawPage, 10);
    const limit = rawLimit === undefined ? 50 : Number.parseInt(rawLimit, 10);
    if (limit > 100) throw new AppError(400, "Limit cannot exceed 100.");

    const currentTime = new Date();
    const [total, docs] = await Promise.all([
      links.countActive(currentTime),
      links.findActivePage(currentTime, (page - 1) * limit, limit)
    ]);

    return {
      items: docs.map(doc => ({
        ...presentLink(doc, { requestBaseUrl }),
        owner: doc.userId
          ? { name: doc.userId.name, email: doc.userId.email }
          : { name: "Anonymous visitor", email: "" }
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit))
    };
  }

  return { getOverview, getLinks };
}
