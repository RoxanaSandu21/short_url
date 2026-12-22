import { Router } from "express";

export default function createLinkRouter({ requireAuth, optionalAuth, handlers }) {
  const router = Router();
  router.post("/api/links/claim-legacy", requireAuth, handlers.claimLegacy);
  router.post("/api/links", optionalAuth, handlers.create);
  router.get("/api/links", optionalAuth, handlers.list);
  router.put("/api/links/:code", optionalAuth, handlers.update);
  router.get("/api/links/:code/stats", handlers.stats);
  router.delete("/api/links/:code", optionalAuth, handlers.remove);
  return router;
}
