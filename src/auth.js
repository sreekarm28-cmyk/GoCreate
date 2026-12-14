import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const hashPassword = promisify(scrypt);
const passwordOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const sessionSeconds = 7 * 24 * 60 * 60;
const cookieName = 'gocreate_session';
const cookieOptions = 'Path=/; HttpOnly; SameSite=Strict';
const attempts = [];

function sessionHash(request) {
  const cookie = request.headers.cookie?.match(/(?:^|;\s*)gocreate_session=([a-f\d]{64})(?:;|$)/);
  return cookie ? createHash('sha256').update(cookie[1]).digest('hex') : null;
}

export function currentProfile(database, request) {
  return database.prepare(`
    SELECT sessions.profile_id AS id, profiles.display_name AS displayName, accounts.email
    FROM sessions
    JOIN profiles ON profiles.id = sessions.profile_id
    JOIN accounts ON accounts.profile_id = sessions.profile_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(sessionHash(request), Date.now());
}

export function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  return origin === `http://${request.headers.host}` || origin === `https://${request.headers.host}`;
}

export async function handleAuth(database, request, response, action, sendJson) {
  if (!sameOrigin(request)) return sendJson(response, 403, { error: 'Request origin is not allowed.' });
  if (action === 'logout') {
    database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sessionHash(request));
    response.setHeader('Set-Cookie', `${cookieName}=; ${cookieOptions}; Max-Age=0`);
    return sendJson(response, 200, { ok: true });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    request.resume();
    return sendJson(response, 415, { error: 'Send account details as JSON.' });
  }
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    body += chunk;
    if (body.length > 4096) {
      request.resume();
      return sendJson(response, 413, { error: 'Account details are too large.' });
    }
  }
  let fields;
  try {
    fields = JSON.parse(body);
  } catch {
    return sendJson(response, 400, { error: 'Account details could not be read.' });
  }
  const email = typeof fields?.email === 'string' ? fields.email.trim().toLowerCase() : '';
  const password = fields?.password;
  const displayName = typeof fields?.displayName === 'string' ? fields.displayName.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return sendJson(response, 400, { error: 'Enter a valid email and a password of 12 to 128 characters.' });
  }
  if (action === 'signup' && (!displayName || displayName.length > 60)) {
    return sendJson(response, 400, { error: 'Enter a display name of up to 60 characters.' });
  }

  const now = Date.now();
  while (attempts.length && attempts[0] <= now - 60_000) attempts.shift();
  if (attempts.length >= 12) return sendJson(response, 429, { error: 'Too many attempts. Try again in a minute.' });
  attempts.push(now);
  const account = database.prepare('SELECT * FROM accounts WHERE email = ?').get(email);
  const salt = account?.password_salt ?? randomBytes(16).toString('hex');
  const hash = await hashPassword(password, salt, 64, passwordOptions);
  let profileId = account?.profile_id;

  if (action === 'signup') {
    database.exec('BEGIN IMMEDIATE;');
    try {
      if (database.prepare('SELECT 1 FROM accounts WHERE email = ?').get(email)) {
        database.exec('ROLLBACK;');
        return sendJson(response, 409, { error: 'An account already uses this email.' });
      }
      profileId = database.prepare('INSERT INTO profiles (display_name, email) VALUES (?, ?)')
        .run(displayName, email).lastInsertRowid;
      database.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?)')
        .run(profileId, email, salt, hash.toString('hex'));
      database.exec('COMMIT;');
    } catch (error) {
      database.exec('ROLLBACK;');
      throw error;
    }
  } else if (!account || !timingSafeEqual(hash, Buffer.from(account.password_hash, 'hex'))) {
    return sendJson(response, 401, { error: 'Email or password is incorrect.' });
  }
  const token = randomBytes(32).toString('hex');
  database.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?')
    .run(now, sessionHash(request));
  database.prepare('INSERT INTO sessions VALUES (?, ?, ?)')
    .run(createHash('sha256').update(token).digest('hex'), profileId, now + sessionSeconds * 1000);
  response.setHeader('Set-Cookie', `${cookieName}=${token}; ${cookieOptions}; Max-Age=${sessionSeconds}`);
  return sendJson(response, 200, { ok: true });
}
