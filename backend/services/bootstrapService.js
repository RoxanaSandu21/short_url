import { tombstoneExpiryDate } from "../utils/expiration.js";

export async function initializeDatabase({ users, links, expiredCodes, visits, adminEmail = "" }) {
  await users.syncIndexes();
  await links.dropLegacyIndexes();
  await expiredCodes.syncIndexes();
  await visits.syncIndexes();

  // Preserve 410 responses before MongoDB's TTL monitor removes expired links.
  const expiringLinks = await links.findLinksWithExpiration();
  await expiredCodes.saveMany(expiringLinks.map(link => ({
    code: link.code,
    expiresAt: link.expiresAt,
    deleteAt: tombstoneExpiryDate(link.expiresAt),
    longUrl: link.longUrl,
    clicks: link.clicks || 0,
    linkCreatedAt: link.createdAt || null
  })));

  // Promote only the configured existing account; never use signup order.
  await users.configureAdministrator(adminEmail.trim().toLowerCase());
  await links.syncIndexes();
}
