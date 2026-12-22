export function createRedirectController({ redirectService }) {
  return {
    redirect: async (req, res) => {
      const result = await redirectService.resolve(
        req.params.code,
        req.ip || req.socket?.remoteAddress || ""
      );

      if (result.status === 302) return res.redirect(302, result.location);
      return res.status(result.status).send(result.message);
    }
  };
}
