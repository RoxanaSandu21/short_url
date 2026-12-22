import { Router } from "express";

export default function createSystemRouter(handlers) {
  const router = Router();
  router.get("/api/health", ...handlers.health);
  return router;
}
