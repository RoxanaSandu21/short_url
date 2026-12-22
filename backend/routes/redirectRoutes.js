import { Router } from "express";

export default function createRedirectRouter(handlers) {
  const router = Router();
  router.get("/:code", ...handlers.redirect);
  return router;
}
