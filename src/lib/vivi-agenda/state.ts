import { createHmac, timingSafeEqual } from 'crypto';

/** state firmado del OAuth (evita CSRF): admin + hora, valido 15 min */
const TTL_MS = 15 * 60 * 1000;

function sign(payload: string): string {
  return createHmac('sha256', process.env.GOOGLE_CLIENT_SECRET || '').update(`agenda:${payload}`).digest('hex');
}

export function makeAgendaState(adminId: string, now = Date.now()): string {
  const payload = `${adminId}:${now}`;
  return Buffer.from(`${payload}:${sign(payload)}`).toString('base64url');
}

export function verifyAgendaState(state: string, adminId: string, now = Date.now()): boolean {
  const [id, ts, mac] = Buffer.from(state, 'base64url').toString().split(':');
  if (!id || !ts || !mac || id !== adminId) return false;
  if (now - Number(ts) > TTL_MS || Number(ts) > now + 60_000) return false;
  const expected = Buffer.from(sign(`${id}:${ts}`));
  const got = Buffer.from(mac);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
