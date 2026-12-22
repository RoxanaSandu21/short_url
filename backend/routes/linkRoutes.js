import { Router } from "express";

export default function createLinkRouter(handlers) {
  const router = Router();
  router.post("/api/links/claim-legacy", ...handlers.claimLegacy);
  router.post("/api/links", ...handlers.create);
  router.get("/api/links", ...handlers.list);
  router.put("/api/links/:code", ...handlers.update);
  router.get("/api/links/:code/stats", ...handlers.stats);
  router.delete("/api/links/:code", ...handlers.remove);
  return router;
}
