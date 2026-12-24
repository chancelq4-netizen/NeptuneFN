import { get, insert, run, getSetting, setSetting } from './db.mjs';
import { env, discordEnabled } from './env.mjs';
import { sha256, randomToken, safeEqual, hashPassword, verifyPassword } from './util.mjs';
import { can } from './rbac.mjs';

const SESSION_COOKIE = 'nf_session';
const STATE_COOKIE = 'nf_oauth_state';
const SESSION_DAYS = 30;

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isSecureRequest(req) {
  return Boolean(req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https'));
}

export function setCookie(req, res, name, value, { maxAge, httpOnly = true, sameSite = 'Lax' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (isSecureRequest(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearCookie(req, res, name) {
  setCookie(req, res, name, '', { maxAge: 0 });
}

export async function createSession(req, res, userId) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  const { insert } = await import('./db.mjs');
  await insert('sessions', {
    token_hash: sha256(token),
    user_id: userId,
    created_at: new Date().toISOString(),
    expires_at: expiresAt,
    ip: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').slice(0, 120),
    user_agent: String(req.headers['user-agent'] || '').slice(0, 250),
  });
  setCookie(req, res, SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 86400 });
  return token;
}

export async function destroySession(req, res) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (token) {
    const { run } = await import('./db.mjs');
    await run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  }
  clearCookie(req, res, SESSION_COOKIE);
}

/** Contexte d'authentification : utilisateur + rôle RBAC venant de la base. */
export async function resolveContext(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = await get('SELECT * FROM sessions WHERE token_hash = ?', [sha256(token)]);
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) return null;
  const user = await get('SELECT * FROM users WHERE id = ?', [session.user_id]);
  if (!user) return null;
  const staff = await get('SELECT * FROM staff WHERE user_id = ?', [user.id]);
  return {
    user,
    staff: staff || null,
    role: staff && !staff.suspended ? staff.role : null,
    suspended: Boolean(staff?.suspended),
  };
}

export async function attachContext(req, _res, next) {
  try {
    req.ctx = await resolveContext(req);
    const user = req.ctx?.user;
    if (user) {
      req.ctx.lastSeenAt = new Date().toISOString();
      get('UPDATE users SET last_seen_at = ? WHERE id = ?', [req.ctx.lastSeenAt, user.id]).catch(() => {});
      if (req.ctx.staff) {
        get('UPDATE staff SET last_activity_at = ? WHERE user_id = ?', [req.ctx.lastSeenAt, user.id]).catch(() => {});
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, res, next) {
  if (!req.ctx) {
    return res.status(401).json({ ok: false, error: { code: 'unauthorized', message: 'Connexion requise.' } });
  }
  return next();
}

export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.ctx) {
      return res.status(401).json({ ok: false, error: { code: 'unauthorized', message: 'Connexion requise.' } });
    }
    if (req.ctx.user.banned) {
      return res.status(403).json({ ok: false, error: { code: 'banned', message: 'Compte banni.' } });
    }
    // Le rôle est relu depuis la base à chaque requête : jamais depuis le navigateur.
    if (!can(req.ctx.role, permission)) {
      return res.status(403).json({
        ok: false,
        error: { code: 'forbidden', message: 'Permission insuffisante.', details: { required: permission } },
      });
    }
    return next();
  };
}

// ---- Discord OAuth2 ----
export function discordAuthorizeUrl(req, res) {
  if (!discordEnabled()) {
    return res.status(503).json({
      ok: false,
      error: { code: 'discord_not_configured', message: 'Discord OAuth2 non configuré côté serveur.' },
    });
  }
  const redirectUri = env.discordRedirectUri || `${publicBaseUrl(req)}/api/auth/discord/callback`;
  const state = randomToken(18);
  setCookie(req, res, STATE_COOKIE, state, { maxAge: 600 });
  const params = new URLSearchParams({
    client_id: env.discordClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'identify email',
    state,
    prompt: 'consent',
  });
  return res.redirect(`https://discord.com/api/oauth2/authorize?${params.toString()}`);
}

export function publicBaseUrl(req) {
  if (env.publicUrl) return env.publicUrl;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

export async function discordExchangeCode(req, code) {
  const redirectUri = env.discordRedirectUri || `${publicBaseUrl(req)}/api/auth/discord/callback`;
  const body = new URLSearchParams({
    client_id: env.discordClientId,
    client_secret: env.discordClientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!tokenRes.ok) throw new Error(`Discord token exchange failed (${tokenRes.status})`);
  const tokenJson = await tokenRes.json();
  const profileRes = await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!profileRes.ok) throw new Error(`Discord profile fetch failed (${profileRes.status})`);
  return profileRes.json();
}

export function verifyStateCookie(req, state) {
  const cookies = parseCookies(req);
  return Boolean(state && cookies[STATE_COOKIE] && safeEqual(cookies[STATE_COOKIE], state));
}

/** Identifiants de connexion du panel admin (email + mot de passe haché scrypt). */
export async function setAdminPassword(user, password) {
  if (String(password || '').length < 8) throw new Error('Mot de passe trop court (8 caractères minimum).');
  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();
  const existing = await get('SELECT user_id FROM admin_credentials WHERE user_id = ?', [user.id]);
  if (existing) {
    await run('UPDATE admin_credentials SET email = ?, password_hash = ?, password_salt = ?, updated_at = ? WHERE user_id = ?', [String(user.email || '').toLowerCase(), hash, salt, now, user.id]);
  } else {
    await insert('admin_credentials', {
      user_id: user.id,
      email: String(user.email || '').toLowerCase(),
      password_hash: hash,
      password_salt: salt,
      created_at: now,
      updated_at: now,
    });
  }
}

export async function verifyAdminLogin(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) return { ok: false, reason: 'Identifiants requis.' };
  const cred = await get('SELECT * FROM admin_credentials WHERE LOWER(email) = ?', [cleanEmail]);
  if (!cred) return { ok: false, reason: 'Identifiants invalides.' };
  if (!verifyPassword(password, cred.password_hash, cred.password_salt)) return { ok: false, reason: 'Identifiants invalides.' };
  const user = await get('SELECT * FROM users WHERE id = ?', [cred.user_id]);
  if (!user) return { ok: false, reason: 'Compte introuvable.' };
  if (user.banned) return { ok: false, reason: 'Compte banni.' };
  const staff = await get('SELECT * FROM staff WHERE user_id = ?', [user.id]);
  if (!staff) return { ok: false, reason: 'Ce compte n’a pas accès au panel administrateur.' };
  return { ok: true, user, staff };
}

/** Activation du compte OWNER sans Discord (premier accès) via OWNER_SETUP_TOKEN. */
export async function ownerSetupAvailable() {
  const done = await getSetting('owner_setup_completed', false);
  return Boolean(env.ownerSetupToken) && !done;
}

export async function tryOwnerSetup(token) {
  if (!(await ownerSetupAvailable())) return { ok: false, reason: 'Un compte Owner est déjà activé ou aucun jeton d\'installation n\'est configuré.' };
  if (!safeEqual(token || '', env.ownerSetupToken)) return { ok: false, reason: 'Jeton d\'installation invalide.' };
  const owner = await get('SELECT * FROM users WHERE email = ?', [env.ownerEmail]);
  if (!owner) return { ok: false, reason: 'Compte Owner introuvable.' };
  await setSetting('owner_setup_completed', { at: new Date().toISOString(), email: env.ownerEmail }, owner.id);
  return { ok: true, user: owner };
}
