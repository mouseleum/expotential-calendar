// Shared-secret write protection for the KV-backed endpoints.
//
// If the WRITE_TOKEN env var is set, mutating requests must carry it in the
// x-write-token header; GETs stay open. When it's unset (local dev, or before
// the var is configured) writes are allowed so nothing breaks.
//
// `mandatory: true` is for endpoints that spend money or reach other systems
// (exhibitor-jobs): there an unset WRITE_TOKEN refuses the request instead of
// allowing it, so a missing env var can never leave them open.

import { timingSafeEqual } from 'node:crypto';

export function requireWriteAuth(req, res, { mandatory = false } = {}) {
  const expected = process.env.WRITE_TOKEN;
  if (!expected) {
    if (!mandatory) return true;
    res.status(503).json({ error: 'WRITE_TOKEN is not configured on the server' });
    return false;
  }
  const got = String(req.headers['x-write-token'] || '');
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  const ok = a.length === b.length && timingSafeEqual(a, b);
  if (!ok) res.status(401).json({ error: 'invalid or missing write token' });
  return ok;
}
