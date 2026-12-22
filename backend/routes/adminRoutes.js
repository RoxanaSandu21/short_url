import { Router } from "express";

export default function createAdminRouter({ requireAuth, requireAdmin, handlers }) {
  const router = Router();
  router.get("/api/admin/overview", requireAuth, requireAdmin, handlers.overview);
  router.get("/api/admin/links", requireAuth, requireAdmin, handlers.links);
  return router;
}
