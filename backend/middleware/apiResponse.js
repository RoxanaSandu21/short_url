export function apiResponseEnvelope(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = body => {
    if (!req.path.startsWith("/api/")) return originalJson(body);
    if (body && typeof body === "object" && body.success === false) return originalJson(body);
    if (res.statusCode >= 400) {
      return originalJson({
        success: false,
        message: body && typeof body.message === "string" ? body.message : "Request failed."
      });
    }
    if (body && typeof body === "object" && body.success === true) return originalJson(body);
    return originalJson({ success: true, data: body });
  };
  next();
}
