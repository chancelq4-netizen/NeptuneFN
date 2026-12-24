import express from 'express';
import { all, get, insert, run, getSetting, setSetting } from '../db.mjs';
import { env, stripeFlags, discordFlags, stripeEnabled } from '../env.mjs';
import { asyncRoute, fail, ok } from '../http.mjs';
import { nowIso, uid, clientIp, randomToken, sha256, encryptSecret, decryptSecret, apiKeySecret, jsonSafe } from '../util.mjs';
import { requireAuth, requirePermission, publicBaseUrl } from '../auth.mjs';
import { audit } from '../audit.mjs';
import { can } from '../rbac.mjs';
import { normalizeAttachments } from '../attachments.mjs';
import { derivedStatus, licenseHistory, revokeLicense, resetActivations } from '../licensing.mjs';
import { issueLicenseForOrder, getCategories, syncProductStock, claimPoolCode } from '../install.mjs';
import { notifyUser, notifyStaff, discordWebhook } from '../notify.mjs';
import { publicOrder } from './shop.mjs';
import { TICKET_CATEGORIES, TICKET_CATEGORY_LABELS, TICKET_STATUS_LABELS, TICKET_PRIORITIES } from './client.mjs';

const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => {
  if (!req.ctx.staff) return fail(res, 403, 'staff_only', 'Accès réservé au personnel.');
  if (req.ctx.user.banned) return fail(res, 403, 'banned', 'Compte banni.');
  if (req.ctx.suspended) return fail(res, 403, 'suspended', 'Permissions suspendues.');
  return next();
});

function requireConfirm(req, res) {
  if (req.body?.confirm !== true) {
    fail(res, 428, 'confirmation_required', 'Opération sensible : confirmation explicite requise (confirm: true).');
    return false;
  }
  return true;
}

const slugify = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || `produit-${Date.now().toString(36)}`;

async function uniqueSlug(base, excludeId = null) {
  let slug = base;
  let i = 1;
  for (;;) {
    const clash = await get('SELECT id FROM products WHERE slug = ?', [slug]);
    if (!clash || clash.id === excludeId) return slug;
    i += 1;
    slug = `${base}-${i}`;
  }
}

// ==================== PRODUITS ====================
function mapProduct(p, catLabel = {}) {
  return {
        photos: p.photos || [],
        id: p.id,
        slug: p.slug,
        name: p.name,
        tagline: p.tagline,
        description: p.description,
        category: p.category,
        categoryLabel: catLabel[p.category] || p.category,
        priceCents: Number(p.price_cents || 0),
        currency: p.currency || 'EUR',
        stripePriceId: p.stripe_price_id || '',
        imageUrl: p.image_url || '',
        gallery: p.gallery ? JSON.parse(p.gallery) : [],
        videoUrl: p.video_url || '',
        model3dUrl: p.model3d_url || '',
        version: p.version || '',
        installInstructions: p.install_instructions || '',
        compatibility: p.compatibility || '',
        downloadUrl: p.download_url || '',
        licenseCount: Number(p.license_count || 0),
        licenseDurationDays: Number(p.license_duration_days || 30),
        maxActivations: Number(p.max_activations || 1),
        active: Boolean(p.active),
        featured: Boolean(p.featured),
        badge: p.badge || '',
        createdAt: p.created_at,
        updatedAt: p.updated_at,
  };
}

async function categoryLabels() {
  const categories = await getCategories();
  return Object.fromEntries(categories.map((c) => [c.id, c.label]));
}

router.get(
  '/products',
  requirePermission('products.view'),
  asyncRoute(async (_req, res) => {
    const rows = await all('SELECT * FROM products ORDER BY featured DESC, created_at DESC');
    const categories = await getCategories();
    const catLabel = Object.fromEntries(categories.map((c) => [c.id, c.label]));
    const photos = await all('SELECT id, product_id, filename, data_url, position FROM product_photos ORDER BY position ASC, created_at ASC');
    const byProduct = {};
    for (const ph of photos) {
      (byProduct[ph.product_id] ||= []).push({ id: ph.id, filename: ph.filename, url: ph.data_url });
    }
    ok(res, { products: rows.map((p) => mapProduct({ ...p, photos: byProduct[p.id] || [] }, catLabel)), categories });
  }),
);

function productFields(body) {
  const out = {};
  const map = {
    name: 'name',
    tagline: 'tagline',
    description: 'description',
    category: 'category',
    stripePriceId: 'stripe_price_id',
    imageUrl: 'image_url',
    videoUrl: 'video_url',
    model3dUrl: 'model3d_url',
    version: 'version',
    installInstructions: 'install_instructions',
    compatibility: 'compatibility',
    downloadUrl: 'download_url',
    badge: 'badge',
  };
  for (const [key, column] of Object.entries(map)) {
    if (body?.[key] !== undefined) out[column] = body[key] === null ? null : String(body[key]).slice(0, 6000);
  }
  if (body?.priceCents !== undefined) out.price_cents = Math.max(0, Math.round(Number(body.priceCents) || 0));
  if (body?.currency !== undefined) out.currency = String(body.currency || 'EUR').toUpperCase().slice(0, 3);
  if (body?.licenseCount !== undefined) out.license_count = Math.max(0, Math.round(Number(body.licenseCount) || 0));
  if (body?.licenseDurationDays !== undefined) out.license_duration_days = Math.max(1, Math.round(Number(body.licenseDurationDays) || 30));
  if (body?.maxActivations !== undefined) out.max_activations = Math.max(1, Math.min(20, Math.round(Number(body.maxActivations) || 1)));
  if (body?.active !== undefined) out.active = body.active ? 1 : 0;
  if (body?.featured !== undefined) out.featured = body.featured ? 1 : 0;
  if (Array.isArray(body?.gallery)) out.gallery = JSON.stringify(body.gallery.filter(Boolean).slice(0, 8));
  return out;
}

router.post(
  '/products',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const fields = productFields(req.body);
    if (!fields.name || fields.name.trim().length < 2) return fail(res, 400, 'invalid_name', 'Nom du produit requis.');
    const categories = await getCategories();
    if (fields.category && !categories.some((c) => c.id === fields.category)) {
      return fail(res, 400, 'invalid_category', 'Catégorie inconnue.');
    }
    const row = {
      id: uid('prd'),
      slug: await uniqueSlug(slugify(fields.name)),
      name: fields.name.trim(),
      tagline: fields.tagline || '',
      description: fields.description || '',
      category: fields.category || categories[0]?.id || 'digital',
      price_cents: fields.price_cents ?? 0,
      currency: fields.currency || 'EUR',
      stripe_price_id: fields.stripe_price_id || null,
      image_url: fields.image_url || null,
      gallery: fields.gallery || null,
      video_url: fields.video_url || null,
      model3d_url: fields.model3d_url || null,
      version: fields.version || '1.0.0',
      install_instructions: fields.install_instructions || '',
      compatibility: fields.compatibility || '',
      download_url: fields.download_url || null,
      license_count: fields.license_count ?? 0,
      license_duration_days: fields.license_duration_days ?? 30,
      max_activations: fields.max_activations ?? 1,
      active: fields.active ?? 1,
      featured: fields.featured ?? 0,
      badge: fields.badge || null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    await insert('products', row);
    await audit(req.ctx, {
      action: 'product.create',
      targetType: 'product',
      targetId: row.id,
      targetLabel: row.name,
      oldValue: null,
      newValue: { name: row.name, price_cents: row.price_cents, category: row.category },
      ip: clientIp(req),
    });
    ok(res, { product: mapProduct(row, await categoryLabels()) }, 201);
  }),
);

router.patch(
  '/products/:id',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const fields = productFields(req.body);
    if (fields.category) {
      const categories = await getCategories();
      if (!categories.some((c) => c.id === fields.category)) return fail(res, 400, 'invalid_category', 'Catégorie inconnue.');
    }
    const keys = Object.keys(fields);
    if (keys.length === 0) return ok(res, { product });
    await run(`UPDATE products SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
      ...keys.map((k) => fields[k]),
      nowIso(),
      product.id,
    ]);
    const updated = await get('SELECT * FROM products WHERE id = ?', [product.id]);
    await audit(req.ctx, {
      action: 'product.update',
      targetType: 'product',
      targetId: product.id,
      targetLabel: updated.name,
      oldValue: jsonSafe(Object.fromEntries(keys.map((k) => [k, product[k]]))),
      newValue: jsonSafe(Object.fromEntries(keys.map((k) => [k, fields[k]]))),
      ip: clientIp(req),
    });
    ok(res, { product: mapProduct(updated, await categoryLabels()) });
  }),
);

router.delete(
  '/products/:id',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    if (!requireConfirm(req, res)) return;
    const linked = await get('SELECT COUNT(*) AS n FROM orders WHERE product_id = ?', [product.id]);
    const linkedLic = await get('SELECT COUNT(*) AS n FROM licenses WHERE product_id = ?', [product.id]);
    if (Number(linked?.n || 0) > 0 || Number(linkedLic?.n || 0) > 0) {
      await run('UPDATE products SET active = 0, updated_at = ? WHERE id = ?', [nowIso(), product.id]);
      await audit(req.ctx, {
        action: 'product.deactivate',
        targetType: 'product',
        targetId: product.id,
        targetLabel: product.name,
        oldValue: { active: Boolean(product.active) },
        newValue: { active: false, reason: 'produit lié à des commandes/licences' },
        ip: clientIp(req),
      });
      return ok(res, { deactivated: true, message: 'Produit désactivé (des commandes ou licences y sont rattachées).' });
    }
    await run('DELETE FROM products WHERE id = ?', [product.id]);
    await audit(req.ctx, {
      action: 'product.delete',
      targetType: 'product',
      targetId: product.id,
      targetLabel: product.name,
      oldValue: { name: product.name },
      newValue: null,
      ip: clientIp(req),
    });
    ok(res, { deleted: true });
  }),
);

// ==================== COMMANDES ====================
router.get(
  '/orders',
  requirePermission('orders.view'),
  asyncRoute(async (req, res) => {
    const status = req.query.status ? String(req.query.status) : null;
    const search = req.query.search ? `%${String(req.query.search).toLowerCase()}%` : null;
    let rows;
    const base = `SELECT o.*, u.display_name, u.username, u.discord_id, p.name AS product_name
      FROM orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN products p ON p.id = o.product_id`;
    if (status && search) {
      rows = await all(`${base} WHERE o.status = ? AND (LOWER(o.ref) LIKE ? OR LOWER(COALESCE(u.display_name,'')) LIKE ?) ORDER BY o.created_at DESC LIMIT 200`, [status, search, search]);
    } else if (status) {
      rows = await all(`${base} WHERE o.status = ? ORDER BY o.created_at DESC LIMIT 200`, [status]);
    } else if (search) {
      rows = await all(`${base} WHERE LOWER(o.ref) LIKE ? OR LOWER(COALESCE(u.display_name,'')) LIKE ? ORDER BY o.created_at DESC LIMIT 200`, [search, search]);
    } else {
      rows = await all(`${base} ORDER BY o.created_at DESC LIMIT 200`);
    }
    ok(res, {
      orders: rows.map((r) => ({
        ...publicOrder(r),
        userName: r.display_name || r.username,
        discordId: r.discord_id,
        productName: r.product_name,
        userId: r.user_id,
        productId: r.product_id,
        stripeSessionId: r.stripe_session_id,
      })),
    });
  }),
);

router.post(
  '/orders/:id/status',
  requirePermission('orders.manage'),
  asyncRoute(async (req, res) => {
    const order = await get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return fail(res, 404, 'not_found', 'Commande introuvable.');
    const status = String(req.body?.status || '');
    if (!['pending', 'paid', 'cancelled', 'refunded', 'failed'].includes(status)) return fail(res, 400, 'invalid_status', 'Statut inconnu.');
    if (!requireConfirm(req, res)) return;
    const product = await get('SELECT * FROM products WHERE id = ?', [order.product_id]);
    let issued = null;
    if (status === 'paid' && order.status !== 'paid') {
      await run("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?", [nowIso(), order.id]);
      const existing = await get('SELECT * FROM licenses WHERE order_id = ?', [order.id]);
      if (!existing) {
        issued = await issueLicenseForOrder({ order, product });
        await notifyUser(order.user_id, {
          kind: 'license',
          title: `Commande ${order.ref} validée`,
          body: `Votre licence ${issued.code} est disponible dans votre espace.`,
          link: '/account',
        });
      }
    } else if (status === 'refunded' && order.status === 'paid') {
      const license = await get('SELECT * FROM licenses WHERE order_id = ?', [order.id]);
      if (license && can(req.ctx.role, 'licenses.revoke')) {
        await revokeLicense(license.code, `Remboursement commande ${order.ref}`, { by: `staff:${req.ctx.user.id}`, ip: clientIp(req) });
      }
      await run("UPDATE orders SET status = 'refunded' WHERE id = ?", [order.id]);
    } else {
      await run('UPDATE orders SET status = ? WHERE id = ?', [status, order.id]);
    }
    await audit(req.ctx, {
      action: 'order.status',
      targetType: 'order',
      targetId: order.id,
      targetLabel: order.ref,
      oldValue: { status: order.status },
      newValue: { status, license: issued?.code || null },
      ip: clientIp(req),
    });
    ok(res, { status, license: issued ? { id: issued.id, code: issued.code } : null });
  }),
);

router.post(
  '/orders/:id/refund',
  requirePermission('orders.manage'),
  asyncRoute(async (req, res) => {
    const order = await get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return fail(res, 404, 'not_found', 'Commande introuvable.');
    if (order.status !== 'paid') return fail(res, 409, 'not_refundable', 'Seule une commande payée peut être remboursée.');
    if (!requireConfirm(req, res)) return;
    let stripeResult = null;
    if (order.provider === 'stripe' && stripeEnabled() && order.stripe_payment_intent) {
      try {
        const { default: Stripe } = await import('stripe');
        const stripe = new Stripe(env.stripeSecretKey);
        const refund = await stripe.refunds.create({ payment_intent: order.stripe_payment_intent });
        stripeResult = { id: refund.id, status: refund.status };
      } catch (err) {
        return fail(res, 502, 'stripe_refund_failed', `Remboursement Stripe refusé : ${err.message}`);
      }
    }
    await run("UPDATE orders SET status = 'refunded' WHERE id = ?", [order.id]);
    const license = await get('SELECT * FROM licenses WHERE order_id = ?', [order.id]);
    if (license) await revokeLicense(license.code, `Remboursement commande ${order.ref}`, { by: `staff:${req.ctx.user.id}`, ip: clientIp(req) });
    await notifyUser(order.user_id, {
      kind: 'payment',
      title: `Remboursement de la commande ${order.ref}`,
      body: 'Votre commande a été remboursée et la licence associée a été révoquée.',
      link: '/account',
    });
    await audit(req.ctx, {
      action: 'order.refund',
      targetType: 'order',
      targetId: order.id,
      targetLabel: order.ref,
      oldValue: { status: order.status },
      newValue: { status: 'refunded', licenseRevoked: license?.code || null, stripe: stripeResult, simulated: !stripeResult },
      ip: clientIp(req),
    });
    ok(res, { refunded: true, stripe: stripeResult, simulated: !stripeResult });
  }),
);

router.post(
  '/orders/issue',
  requirePermission('orders.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const { userId, discordId, productId, durationDays } = req.body || {};
    const product = await get('SELECT * FROM products WHERE id = ?', [String(productId || '')]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    let user = userId ? await get('SELECT * FROM users WHERE id = ?', [String(userId)]) : null;
    if (!user && discordId) user = await get('SELECT * FROM users WHERE discord_id = ?', [String(discordId)]);
    if (!user) return fail(res, 404, 'user_not_found', 'Utilisateur introuvable.');
    const order = {
      id: uid('ord'),
      ref: `NF-M${Math.floor(Math.random() * 900000 + 100000)}`,
      user_id: user.id,
      product_id: product.id,
      quantity: 1,
      amount_cents: 0,
      currency: product.currency || 'EUR',
      provider: 'manual',
      stripe_session_id: null,
      stripe_payment_intent: null,
      status: 'paid',
      created_at: nowIso(),
      paid_at: nowIso(),
    };
    await insert('orders', order);
    const license = await issueLicenseForOrder({ order, product, durationDaysOverride: durationDays ? Number(durationDays) : null });
    await notifyUser(user.id, {
      kind: 'license',
      title: 'Une licence vous a été attribuée',
      body: `${product.name} — ${license.code}`,
      link: '/account',
    });
    await audit(req.ctx, {
      action: 'license.issue_manual',
      targetType: 'license',
      targetId: license.id,
      targetLabel: license.code,
      oldValue: null,
      newValue: { user: user.display_name || user.username, product: product.name, expires_at: license.expires_at },
      ip: clientIp(req),
    });
    ok(res, { order, license }, 201);
  }),
);

router.delete(
  '/orders/:id',
  requirePermission('orders.manage'),
  asyncRoute(async (req, res) => {
    const order = await get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return fail(res, 404, 'not_found', 'Commande introuvable.');
    if (order.status === 'paid') return fail(res, 409, 'paid_order', 'Une commande payée ne peut pas être supprimée (utilisez le remboursement).');
    if (!requireConfirm(req, res)) return;
    await run('DELETE FROM orders WHERE id = ?', [order.id]);
    await audit(req.ctx, {
      action: 'order.delete',
      targetType: 'order',
      targetId: order.id,
      targetLabel: order.ref,
      oldValue: { status: order.status, amount_cents: order.amount_cents },
      newValue: null,
      ip: clientIp(req),
    });
    ok(res, { deleted: true });
  }),
);

// ==================== PAIEMENTS ====================
router.get(
  '/payments',
  requirePermission('payments.view'),
  asyncRoute(async (req, res) => {
    const [rows, totals, byProvider] = await Promise.all([
      all(
        `SELECT o.*, u.display_name, p.name AS product_name FROM orders o
         LEFT JOIN users u ON u.id = o.user_id LEFT JOIN products p ON p.id = o.product_id
         WHERE o.status IN ('paid','refunded') ORDER BY COALESCE(o.paid_at, o.created_at) DESC LIMIT 200`,
      ),
      get("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS s FROM orders WHERE status = 'paid'"),
      all("SELECT provider, COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS s FROM orders WHERE status = 'paid' GROUP BY provider"),
    ]);
    const refunded = await get("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS s FROM orders WHERE status = 'refunded'");
    ok(res, {
      payments: rows.map((r) => ({
        ...publicOrder(r),
        userName: r.display_name,
        productName: r.product_name,
        stripePaymentIntent: r.stripe_payment_intent,
      })),
      totals: {
        paidCount: Number(totals?.n || 0),
        paidCents: Number(totals?.s || 0),
        refundedCount: Number(refunded?.n || 0),
        refundedCents: Number(refunded?.s || 0),
      },
      byProvider: byProvider.map((r) => ({ provider: r.provider, count: Number(r.n), cents: Number(r.s) })),
      stripe: stripeFlags(),
      webhookUrl: `${publicBaseUrl(req)}/api/webhooks/stripe`,
    });
  }),
);

// ==================== LICENCES ====================
router.get(
  '/licenses',
  requirePermission('licenses.view'),
  asyncRoute(async (req, res) => {
    const search = req.query.search ? `%${String(req.query.search).toUpperCase()}%` : null;
    const base = `SELECT l.*, p.name AS product_name, u.display_name, u.username, u.discord_id, o.ref AS order_ref
      FROM licenses l LEFT JOIN products p ON p.id = l.product_id
      LEFT JOIN users u ON u.id = l.user_id LEFT JOIN orders o ON o.id = l.order_id`;
    const rows = search
      ? await all(`${base} WHERE UPPER(l.code) LIKE ? OR UPPER(COALESCE(u.display_name,'')) LIKE ? OR UPPER(COALESCE(u.discord_id,'')) LIKE ? ORDER BY l.created_at DESC LIMIT 300`, [search, search, search])
      : await all(`${base} ORDER BY l.created_at DESC LIMIT 300`);
    ok(res, {
      licenses: rows.map((l) => ({
        id: l.id,
        code: l.code,
        productId: l.product_id,
        productName: l.product_name,
        userId: l.user_id,
        userName: l.display_name || l.username,
        discordId: l.discord_id,
        orderId: l.order_id,
        orderRef: l.order_ref,
        createdAt: l.created_at,
        expiresAt: l.expires_at,
        status: derivedStatus(l),
        storedStatus: l.status,
        machineId: l.machine_id,
        maxActivations: Number(l.max_activations || 1),
        activationsCount: Number(l.activations_count || 0),
        lastValidatedAt: l.last_validated_at,
        revokedAt: l.revoked_at,
        revokedReason: l.revoked_reason,
      })),
    });
  }),
);

router.get(
  '/licenses/:id/history',
  requirePermission('licenses.view'),
  asyncRoute(async (req, res) => {
    const license = await get('SELECT * FROM licenses WHERE id = ?', [req.params.id]);
    if (!license) return fail(res, 404, 'not_found', 'Licence introuvable.');
    ok(res, { license, history: await licenseHistory(license.id, 100) });
  }),
);

router.post(
  '/licenses/:id/revoke',
  requirePermission('licenses.revoke'),
  asyncRoute(async (req, res) => {
    const license = await get('SELECT * FROM licenses WHERE id = ?', [req.params.id]);
    if (!license) return fail(res, 404, 'not_found', 'Licence introuvable.');
    if (!requireConfirm(req, res)) return;
    const reason = String(req.body?.reason || 'Révoquée par le staff').slice(0, 300);
    await revokeLicense(license.code, reason, { by: `staff:${req.ctx.user.id}`, ip: clientIp(req) });
    await notifyUser(license.user_id, { kind: 'license', title: 'Licence révoquée', body: `${license.code} — ${reason}`, link: '/account' });
    await audit(req.ctx, {
      action: 'license.revoke',
      targetType: 'license',
      targetId: license.id,
      targetLabel: license.code,
      oldValue: { status: license.status },
      newValue: { status: 'revoked', reason },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

router.post(
  '/licenses/:id/restore',
  requirePermission('licenses.manage'),
  asyncRoute(async (req, res) => {
    const license = await get('SELECT * FROM licenses WHERE id = ?', [req.params.id]);
    if (!license) return fail(res, 404, 'not_found', 'Licence introuvable.');
    if (!requireConfirm(req, res)) return;
    if (license.expires_at && new Date(license.expires_at).getTime() <= Date.now()) {
      return fail(res, 409, 'expired', 'Licence expirée : prolongez-la avant de la restaurer.');
    }
    await run("UPDATE licenses SET status = 'active', revoked_at = NULL, revoked_reason = NULL WHERE id = ?", [license.id]);
    await notifyUser(license.user_id, { kind: 'license', title: 'Licence restaurée', body: `${license.code} est de nouveau active.`, link: '/account' });
    await audit(req.ctx, {
      action: 'license.restore',
      targetType: 'license',
      targetId: license.id,
      targetLabel: license.code,
      oldValue: { status: license.status },
      newValue: { status: 'active' },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

router.post(
  '/licenses/:id/reset-activations',
  requirePermission('licenses.manage'),
  asyncRoute(async (req, res) => {
    const license = await get('SELECT * FROM licenses WHERE id = ?', [req.params.id]);
    if (!license) return fail(res, 404, 'not_found', 'Licence introuvable.');
    if (!requireConfirm(req, res)) return;
    await resetActivations(license.id);
    await audit(req.ctx, {
      action: 'license.reset_activations',
      targetType: 'license',
      targetId: license.id,
      targetLabel: license.code,
      oldValue: { activations: Number(license.activations_count || 0), machine: license.machine_id },
      newValue: { activations: 0, machine: null },
      ip: clientIp(req),
    });
    ok(res, {});
  }),
);

router.post(
  '/licenses/:id/extend',
  requirePermission('licenses.manage'),
  asyncRoute(async (req, res) => {
    const license = await get('SELECT * FROM licenses WHERE id = ?', [req.params.id]);
    if (!license) return fail(res, 404, 'not_found', 'Licence introuvable.');
    const days = Math.max(1, Math.min(3650, Number(req.body?.days || 0)));
    if (!days) return fail(res, 400, 'invalid_days', 'Nombre de jours invalide.');
    if (!requireConfirm(req, res)) return;
    const base = Math.max(Date.now(), new Date(license.expires_at || Date.now()).getTime());
    const next = new Date(base + days * 86400_000).toISOString();
    await run("UPDATE licenses SET expires_at = ?, status = CASE WHEN status = 'expired' THEN 'active' ELSE status END WHERE id = ?", [next, license.id]);
    await audit(req.ctx, {
      action: 'license.extend',
      targetType: 'license',
      targetId: license.id,
      targetLabel: license.code,
      oldValue: { expires_at: license.expires_at },
      newValue: { expires_at: next, days },
      ip: clientIp(req),
    });
    ok(res, { expiresAt: next });
  }),
);

// ==================== TICKETS (STAFF) ====================
router.get(
  '/tickets',
  requirePermission('tickets.view'),
  asyncRoute(async (req, res) => {
    const rows = await all(
      `SELECT t.*, u.display_name, u.username, u.avatar, u.discord_id,
              p.name AS product_name, s.display_name AS assignee_name,
              (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id) AS message_count,
              (SELECT COUNT(*) FROM ticket_attachments a WHERE a.ticket_id = t.id) AS attachment_count
       FROM tickets t LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN products p ON p.id = t.product_id
       LEFT JOIN users s ON s.id = t.assigned_to
       ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'resolved' THEN 3 ELSE 4 END,
                CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                t.updated_at DESC
       LIMIT 300`,
    );
    ok(res, {
      tickets: rows.map((t) => ({
        id: t.id,
        ref: t.ref,
        subject: t.subject,
        category: t.category,
        categoryLabel: TICKET_CATEGORY_LABELS[t.category] || t.category,
        status: t.status,
        priority: t.priority,
        productId: t.product_id,
        productName: t.product_name,
        orderRef: t.order_ref,
        userId: t.user_id,
        userName: t.display_name || t.username,
        userAvatar: t.avatar,
        discordId: t.discord_id,
        assignedTo: t.assigned_to,
        assigneeName: t.assignee_name,
        messageCount: Number(t.message_count || 0),
        attachmentCount: Number(t.attachment_count || 0),
        lastAuthor: t.last_author,
        createdAt: t.created_at,
        updatedAt: t.updated_at,
        lastMessageAt: t.last_message_at,
        closedAt: t.closed_at,
      })),
      categories: TICKET_CATEGORY_LABELS,
      statuses: TICKET_STATUS_LABELS,
      priorities: TICKET_PRIORITIES,
      me: req.ctx.user.id,
      canAssign: can(req.ctx.role, 'tickets.assign'),
    });
  }),
);

router.get(
  '/tickets/:id',
  requirePermission('tickets.view'),
  asyncRoute(async (req, res) => {
    const ticket = await get(
      `SELECT t.*, u.display_name, u.username, u.avatar, u.discord_id, u.email,
              p.name AS product_name, s.display_name AS assignee_name
       FROM tickets t LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN products p ON p.id = t.product_id
       LEFT JOIN users s ON s.id = t.assigned_to WHERE t.id = ?`,
      [req.params.id],
    );
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    const messages = await all(
      `SELECT m.*, u.display_name, u.username, u.avatar FROM ticket_messages m
       LEFT JOIN users u ON u.id = m.author_id WHERE m.ticket_id = ? ORDER BY m.created_at ASC`,
      [ticket.id],
    );
    const attachments = await all(
      'SELECT id, ticket_id, message_id, filename, mime, size, created_at FROM ticket_attachments WHERE ticket_id = ?',
      [ticket.id],
    );
    ok(res, { ticket, messages, attachments, categories: TICKET_CATEGORY_LABELS, statuses: TICKET_STATUS_LABELS, priorities: TICKET_PRIORITIES });
  }),
);

router.post(
  '/tickets/:id/messages',
  requirePermission('tickets.manage'),
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    const internal = Boolean(req.body?.internal);
    const body = String(req.body?.body || '').trim();
    if (body.length < 1) return fail(res, 400, 'empty_message', 'Message vide.');
    if (internal && !can(req.ctx.role, 'tickets.internal')) return fail(res, 403, 'forbidden', 'Notes internes non autorisées.');
    const { files, error } = normalizeAttachments(req.body?.attachments);
    if (error) return fail(res, 400, 'invalid_attachment', error);

    const stamp = nowIso();
    const messageId = uid('msg');
    await insert('ticket_messages', {
      id: messageId,
      ticket_id: ticket.id,
      author_id: req.ctx.user.id,
      author_role: req.ctx.role,
      kind: internal ? 'internal_note' : 'staff',
      body: body.slice(0, 6000),
      created_at: stamp,
    });
    for (const file of files) {
      await insert('ticket_attachments', {
        id: uid('att'),
        ticket_id: ticket.id,
        message_id: messageId,
        filename: file.filename,
        mime: file.mime,
        size: file.size,
        content: file.content,
        created_at: stamp,
      });
    }

    let assignedTo = ticket.assigned_to;
    if (!assignedTo && !internal && can(req.ctx.role, 'tickets.assign')) assignedTo = req.ctx.user.id;
    let nextStatus = ticket.status;
    if (!internal) {
      if (ticket.status === 'open') nextStatus = 'in_progress';
      if (ticket.status === 'pending') nextStatus = 'in_progress';
      if (ticket.status === 'resolved') nextStatus = 'open';
    }
    await run('UPDATE tickets SET assigned_to = ?, status = ?, updated_at = ?, last_message_at = ?, last_author = ? WHERE id = ?', [
      assignedTo,
      nextStatus,
      stamp,
      stamp,
      req.ctx.user.id,
      ticket.id,
    ]);
    if (!internal) {
      await notifyUser(ticket.user_id, {
        kind: 'ticket',
        title: `Réponse du support — ${ticket.ref}`,
        body: body.slice(0, 160),
        link: `/support/${ticket.id}`,
      });
    }
    await audit(req.ctx, {
      action: internal ? 'ticket.internal_note' : 'ticket.reply',
      targetType: 'ticket',
      targetId: ticket.id,
      targetLabel: ticket.ref,
      oldValue: { status: ticket.status, assigned_to: ticket.assigned_to },
      newValue: { status: nextStatus, assigned_to: assignedTo, internal },
      ip: clientIp(req),
    });
    ok(res, { messageId, status: nextStatus, assignedTo });
  }),
);

router.post(
  '/tickets/:id/claim',
  requirePermission('tickets.assign'),
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    if (ticket.assigned_to && ticket.assigned_to !== req.ctx.user.id && !requireConfirm(req, res)) return;
    const stamp = nowIso();
    const nextStatus = ticket.status === 'open' ? 'in_progress' : ticket.status;
    await run('UPDATE tickets SET assigned_to = ?, status = ?, updated_at = ? WHERE id = ?', [req.ctx.user.id, nextStatus, stamp, ticket.id]);
    await audit(req.ctx, {
      action: 'ticket.claim',
      targetType: 'ticket',
      targetId: ticket.id,
      targetLabel: ticket.ref,
      oldValue: { assigned_to: ticket.assigned_to, status: ticket.status },
      newValue: { assigned_to: req.ctx.user.id, status: nextStatus },
      ip: clientIp(req),
    });
    ok(res, { assignedTo: req.ctx.user.id, status: nextStatus });
  }),
);

router.post(
  '/tickets/:id/assign',
  requirePermission('tickets.assign'),
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    const assigneeId = req.body?.userId ? String(req.body.userId) : req.body?.userId === null ? null : req.ctx.user.id;
    if (assigneeId) {
      const staffRow = await get('SELECT * FROM staff WHERE user_id = ?', [assigneeId]);
      if (!staffRow) return fail(res, 404, 'not_found', 'Membre du staff introuvable.');
      if (!can(staffRow.role, 'tickets.view')) return fail(res, 400, 'invalid_assignee', 'Ce membre n’a pas accès aux tickets.');
    }
    if (!requireConfirm(req, res)) return;
    await run('UPDATE tickets SET assigned_to = ?, updated_at = ? WHERE id = ?', [assigneeId, nowIso(), ticket.id]);
    if (assigneeId) {
      await notifyUser(assigneeId, { kind: 'ticket', title: `Ticket ${ticket.ref} attribué`, body: ticket.subject, link: `/admin/tickets?ticket=${ticket.id}` });
    }
    await audit(req.ctx, {
      action: 'ticket.assign',
      targetType: 'ticket',
      targetId: ticket.id,
      targetLabel: ticket.ref,
      oldValue: { assigned_to: ticket.assigned_to },
      newValue: { assigned_to: assigneeId },
      ip: clientIp(req),
    });
    ok(res, { assignedTo: assigneeId });
  }),
);

router.patch(
  '/tickets/:id',
  requirePermission('tickets.manage'),
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    const updates = {};
    if (req.body?.priority !== undefined) {
      if (!TICKET_PRIORITIES.includes(req.body.priority)) return fail(res, 400, 'invalid_priority', 'Priorité inconnue.');
      updates.priority = req.body.priority;
    }
    if (req.body?.category !== undefined) {
      if (!TICKET_CATEGORIES.includes(req.body.category)) return fail(res, 400, 'invalid_category', 'Catégorie inconnue.');
      updates.category = req.body.category;
    }
    if (req.body?.subject !== undefined && String(req.body.subject).trim().length >= 4) updates.subject = String(req.body.subject).trim().slice(0, 160);
    if (req.body?.orderRef !== undefined) updates.order_ref = req.body.orderRef ? String(req.body.orderRef).slice(0, 60) : null;
    if (req.body?.status !== undefined) {
      if (!Object.keys(TICKET_STATUS_LABELS).includes(req.body.status)) return fail(res, 400, 'invalid_status', 'Statut inconnu.');
      if (req.body.status === 'closed' && !requireConfirm(req, res)) return;
      updates.status = req.body.status;
      updates.closed_at = req.body.status === 'closed' ? nowIso() : null;
    }
    if (Object.keys(updates).length === 0) return ok(res, { ticket });
    const keys = Object.keys(updates);
    await run(`UPDATE tickets SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
      ...keys.map((k) => updates[k]),
      nowIso(),
      ticket.id,
    ]);
    if (updates.status && updates.status !== ticket.status) {
      await notifyUser(ticket.user_id, {
        kind: 'ticket',
        title: `Ticket ${ticket.ref} — statut : ${TICKET_STATUS_LABELS[updates.status]}`,
        body: ticket.subject,
        link: `/support/${ticket.id}`,
      });
    }
    await audit(req.ctx, {
      action: 'ticket.update',
      targetType: 'ticket',
      targetId: ticket.id,
      targetLabel: ticket.ref,
      oldValue: jsonSafe(Object.fromEntries(keys.map((k) => [k, ticket[k]]))),
      newValue: jsonSafe(updates),
      ip: clientIp(req),
    });
    ok(res, { ticket: await get('SELECT * FROM tickets WHERE id = ?', [ticket.id]) });
  }),
);

// ==================== API MANAGEMENT (OWNER) ====================
function publicKey(row) {
  const expired = row.expires_at && new Date(row.expires_at).getTime() <= Date.now();
  const status = row.status === 'revoked' ? 'revoked' : expired ? 'expired' : row.status;
  return {
    id: row.id,
    label: row.label,
    prefix: row.prefix,
    masked: `${row.prefix}${'•'.repeat(18)}`,
    status,
    createdAt: row.created_at,
    createdBy: row.created_by,
    lastUsedAt: row.last_used_at,
    requestCount: Number(row.request_count || 0),
    revealed: Boolean(row.revealed),
    revokedAt: row.revoked_at,
    expiresAt: row.expires_at,
    rotatedFrom: row.rotated_from,
  };
}

async function installSecret() {
  return env.appSecret || (await getSetting('install_secret'));
}

router.get(
  '/api/keys',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    const rows = await all('SELECT * FROM api_keys ORDER BY created_at DESC');
    const calls = await get('SELECT COUNT(*) AS n FROM api_calls');
    const today = await get('SELECT COUNT(*) AS n FROM api_calls WHERE created_at >= ?', [new Date(Date.now() - 86400_000).toISOString()]);
    const settings = (await getSetting('api_settings', {})) || {};
    const baseOverride = settings.publicBaseUrl || env.publicUrl || '';
    ok(res, {
      keys: rows.map(publicKey),
      baseUrl: `${baseOverride || publicBaseUrl(req)}/v1`,
      documentationUrl: `${baseOverride || publicBaseUrl(req)}/developers`,
      stats: { totalCalls: Number(calls?.n || 0), calls24h: Number(today?.n || 0) },
      settings,
      canRevealAny: rows.some((r) => !r.revealed && r.status === 'active'),
    });
  }),
);

router.post(
  '/api/keys',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const { prefix, secret } = apiKeySecret();
    const installKey = await get("SELECT id, prefix FROM api_keys WHERE status = 'active' ORDER BY created_at ASC LIMIT 1");
    const row = {
      id: uid('key'),
      label: String(req.body?.label || 'Clé API').slice(0, 80),
      prefix,
      key_hash: sha256(secret),
      // Le secret est affiché à cet instant uniquement : on ne conserve ni
      // le secret chiffré ni la possibilité de le ré-afficher ensuite.
      key_cipher: null,
      key_iv: null,
      key_tag: null,
      revealed: 1,
      status: 'active',
      created_at: nowIso(),
      created_by: req.ctx.user.id,
      last_used_at: null,
      request_count: 0,
      revoked_at: null,
      expires_at: null,
      rotated_from: null,
    };
    await insert('api_keys', row);
    await audit(req.ctx, {
      action: 'api.key_create',
      targetType: 'api_key',
      targetId: row.id,
      targetLabel: row.prefix,
      oldValue: null,
      newValue: { label: row.label, prefix: row.prefix, previousKey: installKey?.prefix || null },
      ip: clientIp(req),
    });
    // La clé en clair n'est renvoyée qu'à cet instant, jamais relisible ensuite.
    ok(res, { key: publicKey(row), secret, revealOnce: true }, 201);
  }),
);

router.post(
  '/api/keys/:id/reveal',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const row = await get('SELECT * FROM api_keys WHERE id = ?', [req.params.id]);
    if (!row) return fail(res, 404, 'not_found', 'Clé introuvable.');
    if (row.revealed) return fail(res, 409, 'already_revealed', 'Cette clé a déjà été affichée une fois : elle n’est plus révélable.');
    if (row.status !== 'active') return fail(res, 409, 'inactive_key', 'Clé inactive.');
    const secretKey = await installSecret();
    let plain = null;
    if (row.key_cipher && row.key_iv && row.key_tag) {
      plain = decryptSecret({ data: row.key_cipher, iv: row.key_iv, tag: row.key_tag }, secretKey);
    }
    if (!plain) {
      // Clé générée avant/avec un autre secret : on la régénère de façon transactionnelle.
      secretKey;
      return fail(res, 409, 'unrecoverable', 'Clé non récupérable (secret serveur différent). Générez une nouvelle clé.');
    }
    await run('UPDATE api_keys SET revealed = 1, key_cipher = NULL, key_iv = NULL, key_tag = NULL WHERE id = ?', [row.id]);
    await audit(req.ctx, {
      action: 'api.key_reveal_once',
      targetType: 'api_key',
      targetId: row.id,
      targetLabel: row.prefix,
      oldValue: { revealed: false },
      newValue: { revealed: true },
      ip: clientIp(req),
    });
    ok(res, { key: publicKey({ ...row, revealed: 1 }), secret: plain, revealOnce: true });
  }),
);

router.post(
  '/api/keys/:id/rotate',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const old = await get('SELECT * FROM api_keys WHERE id = ?', [req.params.id]);
    if (!old) return fail(res, 404, 'not_found', 'Clé introuvable.');
    if (old.status !== 'active') return fail(res, 409, 'inactive_key', 'Seule une clé active peut être renouvelée.');
    const graceMinutes = Math.max(0, Math.min(7 * 24 * 60, Number(req.body?.graceMinutes ?? 60)));
    const expiresAt = graceMinutes > 0 ? new Date(Date.now() + graceMinutes * 60_000).toISOString() : nowIso();
    const { prefix, secret } = apiKeySecret();
    const row = {
      id: uid('key'),
      label: old.label,
      prefix,
      key_hash: sha256(secret),
      // Affiche une seule fois lors de la rotation : jamais relisible ensuite.
      key_cipher: null,
      key_iv: null,
      key_tag: null,
      revealed: 1,
      status: 'active',
      created_at: nowIso(),
      created_by: req.ctx.user.id,
      last_used_at: null,
      request_count: 0,
      revoked_at: null,
      expires_at: null,
      rotated_from: old.id,
    };
    await insert('api_keys', row);
    await run('UPDATE api_keys SET expires_at = ? WHERE id = ?', [expiresAt, old.id]);
    await audit(req.ctx, {
      action: 'api.key_rotate',
      targetType: 'api_key',
      targetId: row.id,
      targetLabel: row.prefix,
      oldValue: { key: old.prefix, expiresAt: old.expires_at },
      newValue: { key: row.prefix, previousExpiresAt: expiresAt, graceMinutes },
      ip: clientIp(req),
    });
    ok(res, { key: publicKey(row), secret, previousKeyExpiresAt: expiresAt, revealOnce: true }, 201);
  }),
);

router.post(
  '/api/keys/:id/revoke',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    if (!requireConfirm(req, res)) return;
    const row = await get('SELECT * FROM api_keys WHERE id = ?', [req.params.id]);
    if (!row) return fail(res, 404, 'not_found', 'Clé introuvable.');
    const stamp = nowIso();
    await run("UPDATE api_keys SET status = 'revoked', revoked_at = ?, expires_at = ? WHERE id = ?", [stamp, stamp, row.id]);
    const remaining = await get("SELECT COUNT(*) AS n FROM api_keys WHERE status = 'active' AND id <> ?", [row.id]);
    await audit(req.ctx, {
      action: 'api.key_revoke',
      targetType: 'api_key',
      targetId: row.id,
      targetLabel: row.prefix,
      oldValue: { status: row.status },
      newValue: { status: 'revoked' },
      ip: clientIp(req),
    });
    ok(res, { warning: Number(remaining?.n || 0) === 0 ? 'Aucune clé active ne subsiste : l’API publique est inutilisable tant qu’une nouvelle clé n’est pas générée.' : null });
  }),
);

router.get(
  '/api/calls',
  requirePermission('api.manage'),
  asyncRoute(async (req, res) => {
    const limit = Math.min(300, Math.max(1, Number(req.query.limit || 120)));
    const keyId = req.query.keyId ? String(req.query.keyId) : null;
    const rows = keyId
      ? await all('SELECT c.*, k.prefix FROM api_calls c LEFT JOIN api_keys k ON k.id = c.key_id WHERE c.key_id = ? ORDER BY c.created_at DESC LIMIT ?', [keyId, limit])
      : await all('SELECT c.*, k.prefix FROM api_calls c LEFT JOIN api_keys k ON k.id = c.key_id ORDER BY c.created_at DESC LIMIT ?', [limit]);
    ok(res, { calls: rows });
  }),
);

// ==================== PACKS : PHOTOS ET CODES ====================
const PHOTO_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

function validatePhoto(item) {
  const dataUrl = String(item?.dataUrl || item?.url || '');
  if (!PHOTO_RE.test(dataUrl)) return { error: 'Format d’image non pris en charge (PNG, JPEG, WEBP ou GIF).' };
  if (dataUrl.length > MAX_PHOTO_BYTES * 1.4) return { error: 'Image trop lourde (4 Mo max).' };
  return {
    filename: String(item?.filename || 'photo').slice(0, 120),
    dataUrl,
  };
}

router.get(
  '/products/:id/photos',
  requirePermission('products.view'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT id FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const rows = await all('SELECT id, product_id, filename, data_url, position, created_at FROM product_photos WHERE product_id = ? ORDER BY position ASC, created_at ASC', [product.id]);
    ok(res, { photos: rows.map((p) => ({ id: p.id, filename: p.filename, url: p.data_url, position: Number(p.position || 0), createdAt: p.created_at })) });
  }),
);

router.post(
  '/products/:id/photos',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const incoming = Array.isArray(req.body?.photos) ? req.body.photos : req.body?.dataUrl ? [req.body] : [];
    if (!incoming.length) return fail(res, 400, 'no_photo', 'Aucune image fournie.');
    if (incoming.length > 12) return fail(res, 400, 'too_many_photos', 'Maximum 12 photos par envoi.');
    const existing = await get('SELECT COUNT(*) AS n FROM product_photos WHERE product_id = ?', [product.id]);
    let position = Number(existing?.n || 0);
    const added = [];
    for (const item of incoming) {
      const v = validatePhoto(item);
      if (v.error) return fail(res, 400, 'invalid_photo', v.error);
      const row = { id: uid('pho'), product_id: product.id, filename: v.filename, data_url: v.dataUrl, position, created_at: nowIso() };
      await insert('product_photos', row);
      added.push({ id: row.id, filename: row.filename, url: row.data_url });
      position += 1;
    }
    if (!product.image_url && added[0]) await run('UPDATE products SET image_url = ?, updated_at = ? WHERE id = ?', [added[0].url, nowIso(), product.id]);
    await audit(req.ctx, { action: 'product.photos_add', targetType: 'product', targetId: product.id, targetLabel: product.name, newValue: { added: added.length }, ip: clientIp(req) });
    ok(res, { photos: added, added: added.length }, 201);
  }),
);

router.delete(
  '/products/:id/photos/:photoId',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const photo = await get('SELECT * FROM product_photos WHERE id = ? AND product_id = ?', [req.params.photoId, req.params.id]);
    if (!photo) return fail(res, 404, 'not_found', 'Photo introuvable.');
    await run('DELETE FROM product_photos WHERE id = ?', [photo.id]);
    await audit(req.ctx, { action: 'product.photo_remove', targetType: 'product', targetId: req.params.id, targetLabel: photo.filename, oldValue: { id: photo.id }, ip: clientIp(req) });
    ok(res, { deleted: true });
  }),
);

function parseCodeList(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const out = [];
  const invalid = [];
  const seen = new Set();
  for (const item of raw) {
    const code = String(item || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!code) continue;
    if (!/^[A-Z0-9][A-Z0-9._-]{2,79}$/.test(code)) {
      if (invalid.length < 10) invalid.push(code.slice(0, 80));
      continue;
    }
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return { codes: out, invalid };
}

async function insertCodesChunked(productId, codes, source) {
  let added = 0;
  const stamp = nowIso();
  for (let i = 0; i < codes.length; i += 120) {
    const chunk = codes.slice(i, i + 120);
    const placeholders = chunk.map(() => '?').join(',');
    const existing = await all(`SELECT code FROM code_pool WHERE code IN (${placeholders})`, chunk);
    const taken = new Set(existing.map((r) => r.code));
    const fresh = chunk.filter((c) => !taken.has(c));
    if (!fresh.length) continue;
    const values = [];
    const params = [];
    for (const code of fresh) {
      values.push('(?,?,?,?,?,?,?)');
      params.push(uid('cod'), productId, code, 'available', source, stamp, null);
    }
    const res = await run(`INSERT INTO code_pool (id, product_id, code, status, source, created_at, used_at) VALUES ${values.join(',')}`, params);
    added += Number(res?.changes ?? fresh.length);
  }
  return added;
}

router.get(
  '/products/:id/codes',
  requirePermission('products.view'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const rows = await all('SELECT id, code, status, source, order_id, user_id, used_by, created_at, used_at FROM code_pool WHERE product_id = ? ORDER BY CASE status WHEN \'available\' THEN 0 ELSE 1 END, created_at DESC LIMIT 2000', [product.id]);
    const available = rows.filter((r) => r.status === 'available');
    const used = rows.filter((r) => r.status !== 'available');
    ok(res, {
      availableCount: available.length,
      usedCount: used.length,
      codes: available.map((r) => ({ id: r.id, code: r.code, createdAt: r.created_at, source: r.source })),
      used: used.slice(0, 100).map((r) => ({ id: r.id, code: r.code, usedAt: r.used_at, usedBy: r.used_by, orderId: r.order_id })),
      product: mapProduct(product, await categoryLabels()),
    });
  }),
);

router.post(
  '/products/:id/codes',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const { codes, invalid } = parseCodeList(req.body?.codes);
    if (!codes.length) return fail(res, 400, 'no_codes', 'Aucun code valide fourni.');
    if (codes.length > 10000) return fail(res, 400, 'too_many_codes', 'Maximum 10 000 codes par import.');
    const unique = [];
    const seen = new Set();
    for (const code of codes) if (!seen.has(code)) { seen.add(code); unique.push(code); }
    const inserted = await insertCodesChunked(product.id, unique, 'import');
    const stock = await syncProductStock(product.id);
    await audit(req.ctx, {
      action: 'product.codes_import',
      targetType: 'product',
      targetId: product.id,
      targetLabel: product.name,
      newValue: { submitted: codes.length, added: inserted, skipped: codes.length - inserted, invalid: invalid.length, stock },
      ip: clientIp(req),
    });
    ok(res, { added: inserted, skipped: codes.length - inserted, invalid, stock }, 201);
  }),
);

router.post(
  '/products/:id/codes/generate',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const count = Math.max(1, Math.min(1000, Math.round(Number(req.body?.count || 1))));
    const generated = [];
    let guard = 0;
    while (generated.length < count && guard < count * 10) {
      guard += 1;
      const code = (await import('../util.mjs')).licenseCode();
      const clash = await get('SELECT id FROM code_pool WHERE code = ?', [code]);
      const lic = await get('SELECT id FROM licenses WHERE code = ?', [code]);
      if (!clash && !lic) generated.push(code);
    }
    const added = await insertCodesChunked(product.id, generated, 'generated');
    const stock = await syncProductStock(product.id);
    await audit(req.ctx, { action: 'product.codes_generate', targetType: 'product', targetId: product.id, targetLabel: product.name, newValue: { requested: count, added, stock }, ip: clientIp(req) });
    ok(res, { added, generated: generated.slice(0, 20), stock }, 201);
  }),
);

router.delete(
  '/products/:id/codes/:codeId',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const row = await get('SELECT * FROM code_pool WHERE id = ? AND product_id = ?', [req.params.codeId, req.params.id]);
    if (!row) return fail(res, 404, 'not_found', 'Code introuvable.');
    if (row.status !== 'available') return fail(res, 409, 'code_used', 'Ce code a déjà été utilisé.');
    await run('DELETE FROM code_pool WHERE id = ?', [row.id]);
    const stock = await syncProductStock(req.params.id);
    await audit(req.ctx, { action: 'product.code_delete', targetType: 'product', targetId: req.params.id, targetLabel: row.code, oldValue: { code: row.code }, newValue: { stock }, ip: clientIp(req) });
    ok(res, { deleted: true, stock });
  }),
);

router.post(
  '/products/:id/codes/claim',
  requirePermission('products.manage'),
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const available = await get("SELECT COUNT(*) AS n FROM code_pool WHERE product_id = ? AND status = 'available'", [product.id]);
    if (Number(available?.n || 0) <= 0) return fail(res, 409, 'out_of_stock', 'Aucun code disponible dans ce pack. Importez ou générez un code d’abord.');
    const order = {
      id: uid('ord'),
      ref: `NF-ADM${Date.now().toString(36).toUpperCase().slice(-5)}`,
      user_id: req.ctx.user.id,
      product_id: product.id,
      quantity: 1,
      amount_cents: 0,
      currency: product.currency || 'EUR',
      provider: 'admin_gift',
      stripe_session_id: null,
      stripe_payment_intent: null,
      status: 'paid',
      created_at: nowIso(),
      paid_at: nowIso(),
    };
    await insert('orders', order);
    const license = await issueLicenseForOrder({ order, product });
    await notifyUser(order.user_id, {
      kind: 'license',
      title: 'Code récupéré gratuitement (admin)',
      body: `Votre licence ${license.code} pour ${product.name} est disponible dans votre espace.`,
      link: '/account',
    });
    await audit(req.ctx, { action: 'product.code_claim_admin', targetType: 'order', targetId: order.id, targetLabel: order.ref, newValue: { product: product.name, license: license.code, free: true }, ip: clientIp(req) });
    const stock = await syncProductStock(product.id);
    ok(res, { orderId: order.id, orderRef: order.ref, license: { id: license.id, code: license.code }, stock }, 201);
  }),
);

export { publicKey };
export default router;
