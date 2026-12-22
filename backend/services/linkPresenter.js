export function createLinkPresenter({ configuredBaseUrl = process.env.BASE_URL || "" } = {}) {
  return function presentLink(doc, {
    userId = null,
    ownerId = "",
    requestBaseUrl = ""
  } = {}) {
    const baseUrl = (configuredBaseUrl || requestBaseUrl).replace(/\/$/, "");
    return {
      code: doc.code,
      shortUrl: `${baseUrl}/${doc.code}`,
      longUrl: doc.longUrl,
      isShared: Boolean(doc.sharedUserIds?.length || doc.sharedOwnerIds?.length),
      canManage: Boolean(
        (userId && doc.userId?.toString() === userId) ||
        (!doc.userId && ownerId && doc.ownerId === ownerId)
      ),
      clicks: doc.clicks,
      expiresAt: doc.expiresAt,
      createdAt: doc.createdAt
    };
  };
}
