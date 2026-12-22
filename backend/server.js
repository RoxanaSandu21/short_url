import "dotenv/config";
import mongoose from "mongoose";
import app, { blocklistService, getBlockedDomainCount } from "./app.js";
import { userRepository } from "./repositories/userRepository.js";
import { linkRepository } from "./repositories/linkRepository.js";
import { expiredCodeRepository } from "./repositories/expiredCodeRepository.js";
import { visitRepository } from "./repositories/visitRepository.js";
import { initializeDatabase } from "./services/bootstrapService.js";

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is missing. Add it to the backend environment.");
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is missing. Add it to the backend environment.");
  process.exit(1);
}

const port = process.env.PORT || 5000;

mongoose.connect(process.env.MONGODB_URI, { autoIndex: false })
  .then(async () => {
    await initializeDatabase({
      users: userRepository,
      links: linkRepository,
      expiredCodes: expiredCodeRepository,
      visits: visitRepository,
      adminEmail: process.env.ADMIN_EMAIL || ""
    });

    // Load the optional remote feed before accepting requests.
    if (process.env.URLHAUS_HOSTFILE_URL) {
      await blocklistService.refresh();
    } else {
      console.log(
        `Curated malicious-domain blocklist loaded: ${getBlockedDomainCount()} domains. Configure URLHAUS_HOSTFILE_URL to enable feed updates.`
      );
    }

    app.listen(port, "0.0.0.0", () => console.log(`Shortly API listening on ${port}`));

    if (process.env.URLHAUS_HOSTFILE_URL) {
      const intervalMs = Math.max(
        5 * 60 * 1000,
        Number(process.env.BLOCKLIST_REFRESH_INTERVAL_MS) || 6 * 60 * 60 * 1000
      );
      const refreshTimer = setInterval(() => blocklistService.refresh(), intervalMs);
      refreshTimer.unref?.();
    }
  })
  .catch(error => {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  });
