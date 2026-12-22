import test from "node:test";
import assert from "node:assert/strict";
import {
  findBlockedDomain,
  normalizeHostname,
  parseHostfile
} from "../blocklist.js";

test("normalizes hostnames, case, trailing dots and internationalized domains", () => {
  assert.equal(normalizeHostname("  EXAMPLE.COM. "), "example.com");
  assert.equal(normalizeHostname("https://Sub.Example.com/path"), "sub.example.com");
  assert.equal(normalizeHostname("bücher.example"), "xn--bcher-kva.example");
  assert.equal(normalizeHostname("127.0.0.1"), null);
  assert.equal(normalizeHostname("localhost"), null);
  assert.equal(normalizeHostname("not a hostname"), null);
});

test("blocks exact hostnames and their subdomains only", () => {
  const blocked = new Set(["malware.example", "phishing.example"]);

  assert.equal(findBlockedDomain("malware.example", blocked), "malware.example");
  assert.equal(findBlockedDomain("login.malware.example", blocked), "malware.example");
  assert.equal(findBlockedDomain("deep.login.malware.example", blocked), "malware.example");
  assert.equal(findBlockedDomain("notmalware.example", blocked), null);
  assert.equal(findBlockedDomain("malware-example", blocked), null);
  assert.equal(findBlockedDomain("safe.example", blocked), null);
});

test("parses hosts-file feeds, URLs and ignores comments/IP addresses", () => {
  const feed = [
    "# URLhaus-style host file",
    "0.0.0.0 malware.example",
    "127.0.0.1 phishing.example",
    "https://download.bad.example/path/file",
    "",
    "::1 localhost"
  ].join("\n");

  assert.deepEqual(
    [...parseHostfile(feed)].sort(),
    ["download.bad.example", "malware.example", "phishing.example"].sort()
  );
});
