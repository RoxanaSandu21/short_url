import crypto from "node:crypto";
import validator from "validator";

export const ALIAS = /^[a-zA-Z0-9_-]{3,30}$/;

export function makeCode() {
  return crypto.randomBytes(5).toString("base64url");
}

export function isValidUrl(value) {
  return typeof value === "string" &&
    validator.isURL(value, {
      protocols: ["http", "https"],
      require_protocol: true,
      require_valid_protocol: true
    });
}

export function normalizeUrl(value) {
  if (!isValidUrl(value)) {
    throw new TypeError("Only valid HTTP and HTTPS URLs can be normalized.");
  }
  return new URL(value).toString();
}
