import { Router } from "express";

export default function createAdminRouter(handlers) {
  const router = Router();
  router.get("/api/admin/overview", ...handlers.overview);
  router.get("/api/admin/links", ...handlers.links);
  return router;
}
