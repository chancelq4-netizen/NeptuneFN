import express from 'express';
import { get, insert, run, all } from '../db.mjs';
import { env, discordEnabled, discordFlags, stripeFlags } from '../env.mjs';
import {
  attachContext,
  clearCookie,
  createSession,
  destroySession,
  discordAuthorizeUrl,
  discordExchangeCode,
  ownerSetupAvailable,
  publicBaseUrl,
  tryOwnerSetup,
  verifyStateCookie,
  verifyAdminLogin,
  setAdminPassword,
} from '../auth.mjs';
import { permissionsForRole, ROLE_LABELS } from '../rbac.mjs';
import { asyncRoute, fail, ok } from '../http.mjs';
import { nowIso, uid, rateLimit } from '../util.mjs';
import { audit } from '../audit.mjs';
import { getCategories } from '../install.mjs';
import { getSetting } from '../db.mjs';

const router = express.Router();
router.use(attachContext);

export function publicUser(ctx) {
  if (!ctx?.user) return null;
  return {
    id: ctx.user.id,
    discordId: ctx.user.discord_id,
    username: ctx.user.username,
    displayName: ctx.user.display_name,
    avatar: ctx.user.avatar,
    email: ctx.user.email,
    banned: Boolean(ctx.user.banned),
    createdAt: ctx.user.created_at,
  };
}

router.get(
  '/me',
  asyncRoute(async (req, res) => {
    const ctx = req.ctx;
    ok(res, {
      user: publicUser(ctx),
      role: ctx?.role || null,
      roleLabel: ctx?.role ? ROLE_LABELS[ctx.role] : null,
      permissions: ctx?.role ? permissionsForRole(ctx.role) : [],
      suspended: Boolean(ctx?.suspended),
      discord: discordFlags(),
      stripe: stripeFlags(),
      ownerSetupAvailable: await ownerSetupAvailable(),
    });
  }),
);

router.get('/discord', (req, res) => discordAuthorizeUrl(req, res));
router.get('/discord/start', (req, res) => discordAuthorizeUrl(req, res));

router.get(
  '/discord/callback',
  asyncRoute(async (req, res) => {
    if (!discordEnabled()) return res.redirect('/login?error=discord_not_configured');
    const { code, state } = req.query;
    if (!code || !verifyStateCookie(req, String(state || ''))) return res.redirect('/login?error=invalid_state');
    clearCookie(req, res, 'nf_oauth_state');

    try {
      const profile = await discordExchangeCode(req, String(code));
      const discordId = String(profile.id);
      const avatar = profile.avatar ? `https://cdn.discordapp.com/avatars/${discordId}/${profile.avatar}.png?size=128` : null;

      let user = await get('SELECT * FROM users WHERE discord_id = ?', [discordId]);
      if (!user && profile.email) user = await get('SELECT * FROM users WHERE email = ?', [String(profile.email).toLowerCase()]);
      if (user) {
        await run('UPDATE users SET discord_id = ?, username = ?, display_name = ?, avatar = ?, email = COALESCE(?, email), last_login_at = ? WHERE id = ?', [
          discordId,
          profile.username || user.username,
          profile.global_name || profile.username || user.display_name,
          avatar,
          profile.email ? String(profile.email).toLowerCase() : null,
          nowIso(),
          user.id,
        ]);
      } else {
        const row = {
          id: uid('usr'),
          discord_id: discordId,
          username: profile.username || `discord_${discordId}`,
          display_name: profile.global_name || profile.username || `Discord ${discordId}`,
          avatar,
          email: profile.email ? String(profile.email).toLowerCase() : null,
          created_at: nowIso(),
          last_login_at: nowIso(),
          last_seen_at: nowIso(),
          banned: 0,
          ban_reason: null,
        };
        await insert('users', row);
        user = row;
      }

      if (user.banned) return res.redirect('/login?error=banned');
      await createSession(req, res, user.id);
      await audit({ user, staff: null }, { action: 'auth.login_discord', targetType: 'user', targetId: user.id, targetLabel: user.display_name || user.username });
      return res.redirect('/');
    } catch (err) {
      return res.redirect(`/login?error=${encodeURIComponent(String(err.message || 'discord_error'))}`);
    }
  }),
);

router.post(
  '/admin-login',
  asyncRoute(async (req, res) => {
    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket?.remoteAddress || 'local';
    const lim = rateLimit(`admin-login:${ip}`, { limit: 10, windowMs: 60_000 });
    if (!lim.allowed) return fail(res, 429, 'rate_limited', 'Trop de tentatives de connexion. Réessayez dans une minute.');
    const result = await verifyAdminLogin(req.body?.email, String(req.body?.password || ''));
    if (!result.ok) return fail(res, 401, 'invalid_credentials', result.reason);
    const user = result.user;
    await run('UPDATE users SET last_login_at = ? WHERE id = ?', [nowIso(), user.id]);
    await createSession(req, res, user.id);
    await audit({ user, staff: result.staff }, { action: 'auth.login_password', targetType: 'user', targetId: user.id, targetLabel: user.email || user.display_name });
    ok(res, { user: publicUser({ user }), role: result.staff.role });
  }),
);

router.post(
  '/password',
  asyncRoute(async (req, res) => {
    if (!req.ctx?.user) return fail(res, 401, 'unauthorized', 'Connexion requise.');
    if (!req.ctx.role || !['owner', 'co-owner'].includes(req.ctx.role)) return fail(res, 403, 'forbidden', 'Permission insuffisante.');
    const current = String(req.body?.currentPassword || '');
    const next = String(req.body?.newPassword || '');
    const existing = await get('SELECT * FROM admin_credentials WHERE user_id = ?', [req.ctx.user.id]);
    if (existing) {
      if (!verifyPassword(current, existing.password_hash, existing.password_salt)) return fail(res, 400, 'invalid_password', 'Mot de passe actuel incorrect.');
    } else if (String(req.body?.setupToken || '') !== String(env.ownerSetupToken || '') || !env.ownerSetupToken) {
      return fail(res, 400, 'setup_required', 'Jeton d’installation requis pour définir le premier mot de passe.');
    }
    try {
      await setAdminPassword(req.ctx.user, next);
    } catch (err) {
      return fail(res, 400, 'weak_password', err.message);
    }
    await audit(req.ctx, { action: 'auth.password_changed', targetType: 'user', targetId: req.ctx.user.id, targetLabel: req.ctx.user.email, ip: req.socket?.remoteAddress || null });
    ok(res, {});
  }),
);

router.post(
  '/owner-setup',
  asyncRoute(async (req, res) => {
    const result = await tryOwnerSetup(String(req.body?.token || ''));
    if (!result.ok) return fail(res, 403, 'owner_setup_rejected', result.reason);
    const user = result.user;
    const password = String(req.body?.password || '');
    if (password) {
      try {
        await setAdminPassword(user, password);
      } catch (err) {
        return fail(res, 400, 'weak_password', err.message);
      }
    }
    await run('UPDATE users SET last_login_at = ? WHERE id = ?', [nowIso(), user.id]);
    await createSession(req, res, user.id);
    const staff = await get('SELECT * FROM staff WHERE user_id = ?', [user.id]);
    await audit({ user, staff }, { action: 'auth.owner_setup', targetType: 'staff', targetId: user.id, targetLabel: user.email, newValue: { role: 'owner' } });
    ok(res, { user: publicUser({ user }) });
  }),
);

router.post(
  '/logout',
  asyncRoute(async (req, res) => {
    await destroySession(req, res);
    ok(res, {});
  }),
);

router.get(
  '/config',
  asyncRoute(async (req, res) => {
    const maintenance = await getSetting('maintenance', { enabled: false });
    const site = await getSetting('site_settings', {});
    const api = await getSetting('api_settings', {});
    ok(res, {
      site: {
        shopName: site.shopName || 'NEPTUNE FN',
        tagline: site.tagline || '',
        legalNotice: site.legalNotice || '',
        discordInvite: site.discordInvite || '',
        supportEmail: site.supportEmail || env.ownerEmail,
        currency: site.currency || 'EUR',
      },
      categories: await getCategories(),
      maintenance,
      discord: discordFlags(),
      stripe: stripeFlags(),
      apiBaseUrl: api.publicBaseUrl || `${publicBaseUrl(req)}/v1`,
      ownerSetupAvailable: await ownerSetupAvailable(),
      databasePersistent: Boolean(process.env.DATABASE_URL),
    });
  }),
);

router.post(
  '/presence',
  asyncRoute(async (req, res) => {
    if (req.ctx?.user) {
      const stamp = nowIso();
      await run('UPDATE users SET last_seen_at = ? WHERE id = ?', [stamp, req.ctx.user.id]);
      if (req.ctx.staff) await run('UPDATE staff SET last_activity_at = ? WHERE user_id = ?', [stamp, req.ctx.user.id]);
    }
    ok(res, { at: nowIso() });
  }),
);

router.get(
  '/discord/members',
  asyncRoute(async (req, res) => {
    // Annuaire du staff (utilisé par le sélecteur d'assignation des tickets).
    if (!req.ctx?.role) return fail(res, 401, 'unauthorized', 'Connexion requise.');
    const rows = await all('SELECT s.user_id, s.role, u.display_name, u.username, u.avatar FROM staff s JOIN users u ON u.id = s.user_id WHERE COALESCE(s.suspended, 0) = 0');
    ok(res, { members: rows });
  }),
);

export default router;
