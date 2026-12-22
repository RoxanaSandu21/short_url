
export function createRedirectController({ redirectService }) {
  return {
    redirect: async (req, res) => {
      const cloudflareIp = req.get("cf-connecting-ip");
      const clientIp =
        cloudflareIp ||
        req.ip ||
        req.socket?.remoteAddress ||
        "";

      // Log the source, but never expose the actual visitor IP.
      console.info("[visitor-geo] Redirect request:", {
        code: req.params.code,
        ipSource: cloudflareIp
          ? "cf-connecting-ip"
          : req.ip
            ? "express-req-ip"
            : "none"
      });

      const result = await redirectService.resolve(
        req.params.code,
        clientIp
      );

      if (result.status === 302) {
        return res.redirect(302, result.location);
      }

      return res.status(result.status).send(result.message);
    }
  };
}
