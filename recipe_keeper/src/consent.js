import { randomBytes, timingSafeEqual } from 'node:crypto';

export function createConsentStore({ ttlMs = 300000, maxEntries = 50, now = () => Date.now() } = {}) {
  const grants = new Map();

  function prune() {
    for (const [token, grant] of grants) {
      if (now() >= grant.expiresAt) grants.delete(token);
    }
    while (grants.size >= maxEntries) {
      grants.delete(grants.keys().next().value);
    }
  }

  return {
    prepare(hash) {
      prune();
      const token = randomBytes(24).toString('hex');
      grants.set(token, { hash, expiresAt: now() + ttlMs });
      return { token, expiresIn: Math.floor(ttlMs / 1000) };
    },
    consume(token, hash) {
      const grant = grants.get(token);
      grants.delete(token); // Every attempt consumes the grant, even on mismatch or timeout.
      if (!grant || now() >= grant.expiresAt) return false;
      const expected = Buffer.from(String(grant.hash));
      const actual = Buffer.from(String(hash));
      if (expected.length !== actual.length) return false;
      return timingSafeEqual(expected, actual);
    },
    cancel(token) {
      grants.delete(token);
    },
  };
}
