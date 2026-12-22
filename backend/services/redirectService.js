import net from "node:net";
import { ALIAS } from "./urlService.js";
import AppError from "../errors/AppError.js";

function getClientIp(rawIp) {
  const raw = String(rawIp || "").replace(/^::ffff:/, "");
  return net.isIP(raw) ? raw : "";
}

async function lookupLocation(ip, { token, plan }) {
  if (!ip || !token || ip === "127.0.0.1" || ip === "::1") {
    return { city: "Unknown", region: "Unknown", country: "Unknown", countryCode: "" };
  }

  try {
    const endpoint = String(plan || "lite").toLowerCase() === "core" ? "lookup" : "lite";
    const url = new URL(`https://api.ipinfo.io/${endpoint}/${encodeURIComponent(ip)}`);
    url.searchParams.set("token", token);
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error(`IPinfo returned ${response.status}`);

    const data = await response.json();
    const geo = data.geo || data;
    return {
      city: geo.city || "Unknown",
      region: geo.region || "Unknown",
      country: geo.country || geo.country_name || "Unknown",
      countryCode: geo.country_code || ""
    };
  } catch (error) {
    console.warn("Visitor geolocation lookup failed:", error.message);
    return { city: "Unknown", region: "Unknown", country: "Unknown", countryCode: "" };
  }
}

export function createRedirectService({
  links,
  expiredCodes,
  visits,
  blocklist,
  ipinfoToken = process.env.IPINFO_TOKEN || "",
  ipinfoPlan = process.env.IPINFO_PLAN || "lite"
}) {
  async function resolve(code, rawIp = "") {
    if (typeof code !== "string" || !ALIAS.test(code)) {
      throw new AppError(400, "Invalid short code.");
    }

    const currentTime = new Date();
    const link = await links.incrementClicksForActiveCode(code, currentTime);
    if (!link) {
      const expired = await expiredCodes.existsExpiredByCode(code, currentTime);
      return {
        status: expired ? 410 : 404,
        message: expired ? "This short link has expired." : "Short link not found."
      };
    }

    if (blocklist.findBlockedUrl(link.longUrl)) {
      return {
        status: 451,
        message: "This destination has been blocked because its domain appears on the malicious-domain blocklist."
      };
    }

    const ip = getClientIp(rawIp);

void lookupLocation(ip, { token: ipinfoToken, plan: ipinfoPlan })
  .then(async location => {
    console.info("[visitor-geo] IPinfo lookup completed:", {
      countryKnown: location.country !== "Unknown",
      countryCode: location.countryCode || null
    });

    await visits.create({
      linkId: link._id,
      code: link.code,
      ...location
    });

    console.info("[visitor-geo] Visit saved:", {
      code: link.code,
      countryKnown: location.country !== "Unknown"
    });
  })
  .catch(error => {
    console.error("[visitor-geo] Could not record visit:", error.message);
  });


    return { status: 302, location: link.longUrl };
  }

  return { resolve };
}
