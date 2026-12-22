function requestBaseUrl(req) {
  return `${req.protocol}://${req.get("host")}`;
}

export function createLinkController({ linkService }) {
  return {
    claimLegacy: async (req, res) => {
      const result = await linkService.claimLegacy(req.body?.ownerId, req.userId);
      return res.json(result);
    },

    create: async (req, res) => {
      const result = await linkService.create(
        req.body,
        { userId: req.userId || null },
        requestBaseUrl(req)
      );
      return res.status(result.reused ? 200 : 201).json(result);
    },

    list: async (req, res) => {
      const result = await linkService.list({
        userId: req.userId || null,
        ownerId: req.query.ownerId || "",
        requestBaseUrl: requestBaseUrl(req)
      });
      return res.json(result);
    },

    update: async (req, res) => {
      const result = await linkService.update(
        req.params.code,
        req.body,
        { userId: req.userId || null },
        requestBaseUrl(req)
      );
      return res.json(result);
    },

    stats: async (req, res) => {
      const result = await linkService.getStats(req.params.code, requestBaseUrl(req));
      return res.json(result);
    },

    remove: async (req, res) => {
      await linkService.remove(req.params.code, {
        userId: req.userId || null,
        ownerId: req.query.ownerId || ""
      });
      return res.status(204).end();
    }
  };
}
