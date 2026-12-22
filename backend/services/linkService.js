import { ALIAS, isValidUrl, makeCode, normalizeUrl } from "./urlService.js";
import AppError from "../errors/AppError.js";
import { createLinkPresenter } from "./linkPresenter.js";
import { tombstoneExpiryDate } from "../utils/expiration.js";

const TOMBSTONE_DAYS = 30;
const OWNER_ID_PATTERN = /^[\s\S]{8,100}$/;

function safeBody(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function validateOwnerId(ownerId, message = "A valid browser ID is required.") {
  if (typeof ownerId !== "string" || !OWNER_ID_PATTERN.test(ownerId)) {
    throw new AppError(400, message);
  }
}

function validateCode(code) {
  if (typeof code !== "string" || !ALIAS.test(code)) {
    throw new AppError(400, "Invalid short code.");
  }
}

function validateExpiration(expiresAt) {
  if (expiresAt !== undefined && expiresAt !== null && expiresAt !== "" &&
      (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) ||
       new Date(expiresAt) <= new Date())) {
    throw new AppError(400, "Expiration must be a valid future date.");
  }
}

function ownerScope(userId, ownerId) {
  if (userId) {
    const clauses = [{ userId }];
    if (ownerId) clauses.push({ ownerId, userId: { $exists: false } });
    return { $or: clauses };
  }
  return { ownerId, userId: { $exists: false } };
}

function visibleScope(userId, ownerId) {
  if (userId) {
    const clauses = [{ userId }, { sharedUserIds: userId }];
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

export function createLinkService({
  links,
  expiredCodes,
  blocklist,
  configuredBaseUrl = process.env.BASE_URL || "",
  codeGenerator = makeCode,
  now = () => new Date()
}) {
  const presentLink = createLinkPresenter({ configuredBaseUrl });

  function linkView(doc, actor, requestBaseUrl) {
    return presentLink(doc, {
      userId: actor.userId,
      ownerId: actor.ownerId,
      requestBaseUrl
    });
  }

  async function saveExpiredCode(code, expiresAt, linkData = {}) {
    await expiredCodes.saveForLink(
      code,
      expiresAt,
      linkData,
      expiresAt ? tombstoneExpiryDate(expiresAt) : null
    );
  }

  async function removeExpiredDuplicates(normalizedUrl) {
    const expired = await links.findExpiredDuplicateCandidates(normalizedUrl, now());
    if (!expired.length) return;

    await expiredCodes.saveMany(expired.map(link => ({
      code: link.code,
      expiresAt: link.expiresAt,
      deleteAt: tombstoneExpiryDate(link.expiresAt),
      longUrl: link.longUrl,
      clicks: link.clicks || 0,
      linkCreatedAt: link.createdAt || null
    })));
    await links.deleteByIds(expired.map(link => link._id));
  }

  // Reuse a canonical active destination and grant the current visitor visibility.
  async function findOrShareExistingLink(normalizedUrl, actor) {
    let link = await links.findActiveByDedupeKey(normalizedUrl, now());
    if (!link) link = await links.findEarliestActiveByNormalizedUrl(normalizedUrl, now());
    if (!link) return null;

    const update = { $set: { dedupeKey: normalizedUrl } };
    if (actor.userId) {
      if (link.userId?.toString() !== actor.userId) {
        update.$addToSet = { sharedUserIds: actor.userId };
      }
    } else if (link.userId || link.ownerId !== actor.ownerId) {
      update.$addToSet = { sharedOwnerIds: actor.ownerId };
    }

    try {
      await links.updateSharing(link._id, update);
    } catch (error) {
      if (error.code !== 11000) throw error;
      const winner = await links.findActiveByDedupeKey(normalizedUrl, now());
      if (!winner) throw error;
      if (!winner._id.equals(link._id)) {
        return findOrShareExistingLink(normalizedUrl, actor);
      }
      link = winner;
    }

    return (await links.findByIdWithOwner(link._id)) || link;
  }

  function validateDestination(longUrl) {
    if (!isValidUrl(longUrl)) {
      throw new AppError(400, "Enter a valid HTTP or HTTPS URL.");
    }
    const parsed = new URL(longUrl);
    const blockedDomain = blocklist.findBlockedHostname(parsed.hostname);
    if (blockedDomain) {
      throw new AppError(422, "This destination is blocked because its domain appears on the malicious-domain blocklist.");
    }
    return { parsed, normalizedUrl: normalizeUrl(longUrl) };
  }

  async function create(input, actor = {}, requestBaseUrl = "") {
    const body = safeBody(input);
    const { longUrl, customAlias, expiresAt } = body;
    const ownerId = body.ownerId || "";
    const currentActor = { userId: actor.userId || null, ownerId };

    const { parsed, normalizedUrl } = validateDestination(longUrl);
    if (!currentActor.userId) {
      validateOwnerId(ownerId, "A valid browser ID is required for anonymous links.");
    }
    validateExpiration(expiresAt);
    if (customAlias !== undefined && customAlias !== null && customAlias !== "" &&
        (typeof customAlias !== "string" || !ALIAS.test(customAlias))) {
      throw new AppError(400, "Alias must be 3–30 letters, numbers, hyphens or underscores.");
    }

    await removeExpiredDuplicates(normalizedUrl);
    const duplicate = await findOrShareExistingLink(normalizedUrl, currentActor);
    if (duplicate) {
      return { ...linkView(duplicate, currentActor, requestBaseUrl), reused: true };
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = customAlias || codeGenerator();
      const codeTaken = await links.existsByCode(code) || await expiredCodes.existsByCode(code);
      if (codeTaken) {
        if (customAlias) throw new AppError(409, "That alias is already in use.");
        continue;
      }

      try {
        const doc = await links.create({
          code,
          longUrl: parsed.toString(),
          normalizedUrl,
          dedupeKey: normalizedUrl,
          ...(currentActor.userId ? { userId: currentActor.userId } : { ownerId }),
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

        return { ...linkView(doc, currentActor, requestBaseUrl), reused: false };
      } catch (error) {
        if (error.code !== 11000) throw error;

        // A parallel request may have created the same destination first.
        const winner = await findOrShareExistingLink(normalizedUrl, currentActor);
        if (winner) {
          return { ...linkView(winner, currentActor, requestBaseUrl), reused: true };
        }
        if (customAlias) throw new AppError(409, "That alias is already in use.");
      }
    }

    throw new AppError(503, "Could not generate a unique code. Please try again.");
  }

  async function list({ userId = null, ownerId = "", requestBaseUrl = "" } = {}) {
    if (!userId) {
      validateOwnerId(ownerId, "A valid browser ID is required to list anonymous links.");
    }
    const docs = await links.findVisible(visibleScope(userId, ownerId));
    return docs.map(doc => linkView(doc, { userId, ownerId }, requestBaseUrl));
  }

  async function claimLegacy(ownerId, userId) {
    validateOwnerId(ownerId, "A valid previous browser ID is required.");
    if (!userId) throw new AppError(401, "Please log in to continue.");

    const legacyLinks = await links.findLegacyAnonymousLinks(ownerId);
    let claimed = 0;
    for (const link of legacyLinks) {
      const duplicate = await links.existsForUserDestination(link.normalizedUrl, userId);
      if (duplicate) continue;
      await links.claimLegacyLink(link._id, userId);
      claimed += 1;
    }
    return { claimed };
  }

  async function update(code, input, actor = {}, requestBaseUrl = "") {
    validateCode(code);
    const body = safeBody(input);
    const { longUrl, customAlias, expiresAt, ownerId = "" } = body;
    const currentActor = { userId: actor.userId || null, ownerId };

    const { parsed, normalizedUrl } = validateDestination(longUrl);
    validateExpiration(expiresAt);
    if (customAlias !== undefined && customAlias !== "" &&
        (typeof customAlias !== "string" || !ALIAS.test(customAlias))) {
      throw new AppError(400, "Alias must be 3–30 letters, numbers, hyphens or underscores.");
    }
    if (!currentActor.userId) validateOwnerId(ownerId);

    const existing = await links.findOwnedByCode(code, ownerScope(currentActor.userId, ownerId));
    if (!existing) throw new AppError(404, "Link not found or you do not own it.");

    await removeExpiredDuplicates(normalizedUrl);
    const duplicate = await links.findActiveDuplicate(normalizedUrl, existing.code, now());
    if (duplicate) {
      throw new AppError(409, "A shared short link already exists for this destination.");
    }

    let nextCode = existing.code;
    if (customAlias && customAlias !== existing.code) {
      if (await links.existsByCode(customAlias) || await expiredCodes.existsByCode(customAlias)) {
        throw new AppError(409, "That alias is already in use.");
      }
      nextCode = customAlias;
    }

    if (nextCode !== existing.code) await expiredCodes.deleteByCode(existing.code);
    let updated;
    try {
      updated = await links.updateById(existing._id, {
        code: nextCode,
        longUrl: parsed.toString(),
        normalizedUrl,
        dedupeKey: normalizedUrl,
        expiresAt: expiresAt ? new Date(expiresAt) : null
      });
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "That alias is already in use.");
      throw error;
    }

    await saveExpiredCode(updated.code, updated.expiresAt, {
      longUrl: updated.longUrl,
      clicks: updated.clicks,
      linkCreatedAt: updated.createdAt
    });
    return linkView(updated, currentActor, requestBaseUrl);
  }

  async function getStats(code, requestBaseUrl = "") {
    validateCode(code);
    const doc = await links.findByCode(code);
    if (!doc) {
      const expired = await expiredCodes.findExpiredByCode(code, now());
      if (!expired) throw new AppError(404, "Short link not found.");
      const baseUrl = (configuredBaseUrl || requestBaseUrl).replace(/\/$/, "");
      return {
        code: expired.code,
        shortUrl: `${baseUrl}/${expired.code}`,
        longUrl: expired.longUrl,
        clicks: expired.clicks || 0,
        expiresAt: expired.expiresAt,
        createdAt: expired.linkCreatedAt || expired.createdAt,
        isExpired: true
      };
    }

    return {
      ...linkView(doc, {}, requestBaseUrl),
      isExpired: Boolean(doc.expiresAt && doc.expiresAt <= now())
    };
  }

  async function remove(code, { userId = null, ownerId = "" } = {}) {
    validateCode(code);
    if (!userId) validateOwnerId(ownerId);
    const deleted = await links.deleteOwnedByCode(code, ownerScope(userId, ownerId));
    if (!deleted) throw new AppError(404, "Link not found or you do not own it.");
    await expiredCodes.deleteByCode(code);
  }

  return { create, list, claimLegacy, update, getStats, remove };
}
