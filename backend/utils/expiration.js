const TOMBSTONE_DAYS = 30;

export function tombstoneExpiryDate(expiresAt) {
  return new Date(new Date(expiresAt).getTime() + TOMBSTONE_DAYS * 24 * 60 * 60 * 1000);
}
