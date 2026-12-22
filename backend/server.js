import "dotenv/config";
import mongoose from "mongoose";
import app, { refreshUrlhausBlocklist, tombstoneExpiryDate, getBlockedDomainCount } from "./app.js";
import { User, Link, ExpiredCode, LinkVisit } from "./models/index.js";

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
    await User.syncIndexes();

    // Remove legacy owner-scoped indexes from earlier versions.
    await Link.collection.dropIndex("ownerId_1_normalizedUrl_1").catch(() => {});
    await Link.collection.dropIndex("userId_1_normalizedUrl_1").catch(() => {});
    await ExpiredCode.syncIndexes();
    await LinkVisit.syncIndexes();

    // Preserve 410 responses before creating the TTL index that removes expired links.
    const oldExpiringLinks = await Link.find({ expiresAt: { $type: "date" } }).select("code expiresAt longUrl clicks createdAt").lean();
    if (oldExpiringLinks.length) {
      await ExpiredCode.bulkWrite(oldExpiringLinks.map(link => ({
        updateOne: {
          filter: { code: link.code },
          update: {
            $set: {
              expiresAt: link.expiresAt,
              deleteAt: tombstoneExpiryDate(link.expiresAt),
              longUrl: link.longUrl,
              clicks: link.clicks || 0,
              linkCreatedAt: link.createdAt || null
            }
          },
          upsert: true
        }
      })));
    }

    // Promote exactly the configured existing account; never grant admin by signup order.
    const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    if (adminEmail) {
      await User.updateMany({ role: "admin", email: { $ne: adminEmail } }, { $set: { role: "user" } });
      await User.updateOne({ email: adminEmail }, { $set: { role: "admin" } });
    }

    await Link.syncIndexes();

    // Load the optional remote feed before accepting requests so the first
    // shortening/redirect request sees the latest successfully fetched list.
    if (process.env.URLHAUS_HOSTFILE_URL) {
      await refreshUrlhausBlocklist();
    } else {
      console.log(`Curated malicious-domain blocklist loaded: ${getBlockedDomainCount()} domains. Configure URLHAUS_HOSTFILE_URL to enable feed updates.`);
    }

    app.listen(port, () => console.log(`Shortly API listening on ${port}`));

    if (process.env.URLHAUS_HOSTFILE_URL) {
      const intervalMs = Math.max(5 * 60 * 1000, Number(process.env.BLOCKLIST_REFRESH_INTERVAL_MS) || 6 * 60 * 60 * 1000);
      const refreshTimer = setInterval(refreshUrlhausBlocklist, intervalMs);
      refreshTimer.unref?.();
    }
  })
  .catch(error => {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  });

