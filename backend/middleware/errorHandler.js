export function notFoundHandler(req, res) {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ success: false, message: "Route not found." });
  }
  return res.status(404).type("text/plain").send("Route not found.");
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = Number(error.status || error.statusCode) || 500;
  const safeStatus = status >= 400 && status < 600 ? status : 500;
  const message = safeStatus >= 500
    ? "Something went wrong on the server."
    : (error.message || "Request could not be processed.");
  if (safeStatus >= 500) console.error(error);
  if (req.path.startsWith("/api/")) {
    return res.status(safeStatus).json({ success: false, message });
  }
  return res.status(safeStatus).type("text/plain").send(message);
}
