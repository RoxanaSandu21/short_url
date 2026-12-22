import net from "node:net";
import { domainToASCII } from "node:url";

export function normalizeHostname(value) {
  if (typeof value !== "string") return null;
  let hostname = value.trim().toLowerCase();
  if (!hostname) return null;

  if (hostname.includes("://")) {
    try {
      hostname = new URL(hostname).hostname;
    } catch {
      return null;
    }
  }

  hostname = domainToASCII(hostname.replace(/\.+$/, ""));
  if (!hostname || hostname.length > 253 || net.isIP(hostname)) return null;

  const labels = hostname.split(".");
  if (labels.length < 2) return null;
  const valid = labels.every(label =>
    label.length >= 1 &&
    label.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
  );
  return valid ? hostname : null;
}

export function parseHostfile(content) {
  const domains = new Set();

  for (const rawLine of String(content || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const fields = line.split(/\s+/);
    let candidates = fields;

    // Support standard hosts-file entries such as "0.0.0.0 malware.example".
    if (net.isIP(fields[0])) {
      candidates = fields.slice(1);
    }

    for (const candidate of candidates) {
      if (!candidate || candidate.startsWith("#")) continue;
      const hostname = normalizeHostname(candidate);
      if (hostname) domains.add(hostname);
    }
  }

  return domains;
}

export function findBlockedDomain(hostname, blockedDomains) {
  const normalized = normalizeHostname(hostname);
  if (!normalized || !(blockedDomains instanceof Set)) return null;

  let current = normalized;
  while (current.includes(".")) {
    if (blockedDomains.has(current)) return current;
    current = current.slice(current.indexOf(".") + 1);
  }
  return null;
}
