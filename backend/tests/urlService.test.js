import test from "node:test";
import assert from "node:assert/strict";
import { ALIAS, isValidUrl, makeCode, normalizeUrl } from "../services/urlService.js";

test("accepts absolute HTTP and HTTPS URLs only", () => {
  assert.equal(isValidUrl("https://example.com/path?q=1"), true);
  assert.equal(isValidUrl("http://example.com"), true);
  assert.equal(isValidUrl("ftp://example.com/file"), false);
  assert.equal(isValidUrl("example.com"), false);
  assert.equal(isValidUrl("not a url"), false);
  assert.equal(isValidUrl(null), false);
});

test("validates custom aliases using the documented 3 to 30 character rule", () => {
  assert.equal(ALIAS.test("abc"), true);
  assert.equal(ALIAS.test("campus-2026"), true);
  assert.equal(ALIAS.test("under_score"), true);
  assert.equal(ALIAS.test("ab"), false);
  assert.equal(ALIAS.test("this-alias-is-definitely-longer-than-thirty"), false);
  assert.equal(ALIAS.test("not valid"), false);
});

test("normalizes equivalent URL string forms", () => {
  assert.equal(normalizeUrl("https://EXAMPLE.com"), "https://example.com/");
  assert.equal(normalizeUrl("https://example.com/a/../b"), "https://example.com/b");
  assert.throws(() => normalizeUrl("javascript:alert(1)"), /HTTP and HTTPS/i);
});

test("generates a URL-safe seven-character short code", () => {
  for (let index = 0; index < 25; index += 1) {
    const code = makeCode();
    assert.match(code, /^[A-Za-z0-9_-]{7}$/);
  }
});
