export function createAuthMiddleware({ authService }) {
  function readToken(req) {
    const header = req.get("authorization") || "";
    if (!header) return null;
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) throw new Error("INVALID_TOKEN");
    return authService.verifyToken(token);
  }

  function requireAuth(req, res, next) {
    try {
      const userId = readToken(req);
      if (!userId) {
        return res.status(401).json({ message: "Please log in to continue." });
      }
      req.userId = userId;
      return next();
    } catch {
      return res.status(401).json({
        message: "Your session has expired. Please log in again."
      });
    }
  }

  function optionalAuth(req, res, next) {
    try {
      req.userId = readToken(req);
      return next();
    } catch {
      return res.status(401).json({
        message: "Your session has expired. Please log in again."
      });
    }
  }

  async function requireAdmin(req, res, next) {
    const role = await authService.getRole(req.userId);
    if (role !== "admin") {
      return res.status(403).json({
        message: "Administrator access is required."
      });
    }
    return next();
  }

  return { requireAuth, optionalAuth, requireAdmin };
}
