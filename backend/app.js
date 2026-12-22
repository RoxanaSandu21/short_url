import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";

import { userRepository } from "./repositories/userRepository.js";
import { linkRepository } from "./repositories/linkRepository.js";
import { expiredCodeRepository } from "./repositories/expiredCodeRepository.js";
import { visitRepository } from "./repositories/visitRepository.js";

import { createAuthService } from "./services/authService.js";
import { createLinkService } from "./services/linkService.js";
import { createAdminService } from "./services/adminService.js";
import { createRedirectService } from "./services/redirectService.js";
import { createBlocklistService } from "./services/blocklistService.js";

import { createAuthMiddleware } from "./middleware/auth.js";
import { apiResponseEnvelope } from "./middleware/apiResponse.js";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler.js";

import { createAuthController } from "./controllers/authController.js";
import { createLinkController } from "./controllers/linkController.js";
import { createAdminController } from "./controllers/adminController.js";
import { createRedirectController } from "./controllers/redirectController.js";
import { createSystemController } from "./controllers/systemController.js";

import createAuthRouter from "./routes/authRoutes.js";
import createLinkRouter from "./routes/linkRoutes.js";
import createAdminRouter from "./routes/adminRoutes.js";
import createRedirectRouter from "./routes/redirectRoutes.js";
import createSystemRouter from "./routes/systemRoutes.js";

const app = express();
app.set("trust proxy", 1);
app.use(helmet());

const allowedClientOrigins = new Set(
  (process.env.CLIENT_URL || "http://localhost:5173")
    .split(",")
    .map(origin => origin.trim())
    .filter(Boolean)
);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedClientOrigins.has(origin)) return callback(null, true);
    const error = new Error("This frontend origin is not allowed by CORS.");
    error.status = 403;
    return callback(error);
  }
}));

app.use(express.json({ limit: "10kb" }));
app.use((req, res, next) => {
  if (["POST", "PUT", "PATCH"].includes(req.method) && req.body === undefined) {
    req.body = {};
  }
  next();
});
app.use(apiResponseEnvelope);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many authentication attempts. Try again later." }
});
const createLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many links created. Try again later." }
});
app.use("/api/auth", authLimiter);
app.use("/api/links", (req, res, next) =>
  req.method === "POST" ? createLimiter(req, res, next) : next()
);

// Dependency composition: controllers depend on services; services depend on repositories.
const blocklistService = createBlocklistService();
const authService = createAuthService({
  users: userRepository,
  jwtSecret: process.env.JWT_SECRET || "test-only-secret-do-not-use-in-production"
});
const linkService = createLinkService({
  links: linkRepository,
  expiredCodes: expiredCodeRepository,
  blocklist: blocklistService
});
const adminService = createAdminService({
  links: linkRepository,
  users: userRepository,
  visits: visitRepository
});
const redirectService = createRedirectService({
  links: linkRepository,
  expiredCodes: expiredCodeRepository,
  visits: visitRepository,
  blocklist: blocklistService
});

const authMiddleware = createAuthMiddleware({ authService });
const authController = createAuthController({ authService });
const linkController = createLinkController({ linkService });
const adminController = createAdminController({ adminService });
const redirectController = createRedirectController({ redirectService });
const systemController = createSystemController();

app.use(createSystemRouter(systemController));
app.use(createAuthRouter({
  ...authMiddleware,
  handlers: authController
}));
app.use(createLinkRouter({
  ...authMiddleware,
  handlers: linkController
}));
app.use(createAdminRouter({
  ...authMiddleware,
  handlers: adminController
}));
app.use(createRedirectRouter(redirectController));

app.use(notFoundHandler);
app.use(errorHandler);

export const refreshUrlhausBlocklist = () => blocklistService.refresh();
export const getBlockedDomainCount = () => blocklistService.getCount();
export { blocklistService };
export default app;
