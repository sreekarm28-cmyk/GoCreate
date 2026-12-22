import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const hashPassword = promisify(scrypt);
const passwordOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const sessionSeconds = 7 * 24 * 60 * 60;
const cookieName = 'gocreate_session';
const cookieOptions = `Path=/; HttpOnly; SameSite=Strict${process.env.RENDER === 'true' ? '; Secure' : ''}`;
const attempts = [];

function sessionHash(request) {
  const cookie = request.headers.cookie?.match(/(?:^|;\s*)gocreate_session=([a-f\d]{64})(?:;|$)/);
  return cookie ? createHash('sha256').update(cookie[1]).digest('hex') : null;
}

export async function currentProfile(database, request) {
  const token = sessionHash(request);
  if (!token) return null;
  return database.get(`
    SELECT users.id, users.display_name AS "displayName", users.email
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `, token, Date.now());
}

export function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  return origin === `http://${request.headers.host}` || origin === `https://${request.headers.host}`;
}

export async function handleAuth(database, request, response, action, sendJson) {
  if (!sameOrigin(request)) return sendJson(response, 403, { error: 'Request origin is not allowed.' });
  if (action === 'logout') {
    await database.run('DELETE FROM sessions WHERE token_hash = ?', sessionHash(request));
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
  const account = await database.get('SELECT id, password_salt, password_hash FROM users WHERE email = ?', email);
  const salt = account?.password_salt ?? randomBytes(16).toString('hex');
  const hash = await hashPassword(password, salt, 64, passwordOptions);
  let userId = account?.id;

  if (action === 'signup') {
    const created = await database.get(`
      INSERT INTO users (display_name, email, password_salt, password_hash)
      VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING
      RETURNING id
    `, displayName, email, salt, hash.toString('hex'));
    if (!created) return sendJson(response, 409, { error: 'An account already uses this email.' });
    userId = created.id;
  } else if (!account || !timingSafeEqual(hash, Buffer.from(account.password_hash, 'hex'))) {
    return sendJson(response, 401, { error: 'Email or password is incorrect.' });
  }
  const token = randomBytes(32).toString('hex');
  await database.transaction(async db => {
    await db.run('DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?', now, sessionHash(request));
    await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      createHash('sha256').update(token).digest('hex'), userId, now + sessionSeconds * 1000);
  });
  response.setHeader('Set-Cookie', `${cookieName}=${token}; ${cookieOptions}; Max-Age=${sessionSeconds}`);
  return sendJson(response, 200, { ok: true });
}
