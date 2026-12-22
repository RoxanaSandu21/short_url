import { readFileSync } from "node:fs";
import { findBlockedDomain, normalizeHostname, parseHostfile } from "../blocklist.js";

function loadCuratedBlocklist() {
  try {
    const values = JSON.parse(
      readFileSync(new URL("../data/blocked-domains.json", import.meta.url), "utf8")
    );
    return new Set(
      (Array.isArray(values) ? values : [])
        .map(normalizeHostname)
        .filter(Boolean)
    );
  } catch (error) {
    console.warn("Could not load backend/data/blocked-domains.json:", error.message);
    return new Set();
  }
}

export function createBlocklistService({
  feedUrl = process.env.URLHAUS_HOSTFILE_URL || "",
  fetchImpl = fetch
} = {}) {
  const curatedDomains = loadCuratedBlocklist();
  let feedDomains = new Set();
  let blockedDomains = new Set(curatedDomains);

  function findBlockedHostname(hostname) {
    return findBlockedDomain(hostname, blockedDomains);
  }

  function findBlockedUrl(value) {
    try {
      return findBlockedHostname(new URL(value).hostname);
    } catch {
      return null;
    }
  }

  async function refresh() {
    if (!feedUrl) return;

    try {
      const response = await fetchImpl(feedUrl, {
        headers: { Accept: "text/plain" },
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) {
        throw new Error(`URLhaus feed returned HTTP ${response.status}`);
      }

      const content = await response.text();
      const nextDomains = parseHostfile(content);
      if (!nextDomains.size) {
        throw new Error("The feed did not contain any valid hostnames; keeping the previous blocklist.");
      }

      feedDomains = nextDomains;
      blockedDomains = new Set([...curatedDomains, ...feedDomains]);
      console.log(`Malicious-domain blocklist refreshed: ${blockedDomains.size} domains.`);
    } catch (error) {
      // Preserve the last known-good feed if the provider is temporarily unavailable.
      console.warn("Could not refresh URLhaus blocklist:", error.message);
    }
  }

  return {
    findBlockedHostname,
    findBlockedUrl,
    getCount: () => blockedDomains.size,
    refresh
  };
}
