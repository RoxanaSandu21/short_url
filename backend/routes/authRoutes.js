import { Router } from "express";

export default function createAuthRouter({ requireAuth, handlers }) {
  const router = Router();
  router.post("/api/auth/register", handlers.register);
  router.post("/api/auth/login", handlers.login);
  router.get("/api/auth/me", requireAuth, handlers.me);
  return router;
}
