function requestBaseUrl(req) {
  return `${req.protocol}://${req.get("host")}`;
}

export function createAdminController({ adminService }) {
  return {
    overview: async (req, res) => {
      const result = await adminService.getOverview(requestBaseUrl(req));
      return res.json(result);
    },

    links: async (req, res) => {
      const result = await adminService.getLinks(req.query, requestBaseUrl(req));
      return res.json(result);
    }
  };
}
