import express from 'express';
import { all, get, insert, run, getSetting } from '../db.mjs';
import { env, stripeEnabled, simulatedPaymentsEnabled, stripeFlags } from '../env.mjs';
import { asyncRoute, bad, fail, ok } from '../http.mjs';
import { nowIso, uid } from '../util.mjs';
import { issueLicenseForOrder, getCategories } from '../install.mjs';
import { notifyUser } from '../notify.mjs';
import { audit, auditIp } from '../audit.mjs';
import { requireAuth, publicBaseUrl } from '../auth.mjs';

const router = express.Router();

// Mode maintenance : la boutique publique est fermée (503) pour tout le monde.
// Le panneau d'administration passe par /api/admin et reste accessible.
router.use(
  asyncRoute(async (req, res, next) => {
    const maintenance = (await getSetting('maintenance', { enabled: false })) || {};
    if (!maintenance.enabled) return next();
    return res.status(503).json({
      ok: false,
      error: { code: 'maintenance', message: maintenance.message || 'La boutique est momentanément en maintenance.' },
    });
  }),
);

function publicProduct(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    description: row.description,
    category: row.category,
    priceCents: Number(row.price_cents || 0),
    currency: row.currency || 'EUR',
    imageUrl: row.image_url || (row.photos && row.photos[0]?.url) || null,
    gallery: [...(row.gallery ? JSON.parse(row.gallery) : []), ...((row.photos || []).map((p) => p.url))].filter(Boolean),
    photos: row.photos || [],
    videoUrl: row.video_url,
    model3dUrl: row.model3d_url,
    version: row.version,
    installInstructions: row.install_instructions,
    compatibility: row.compatibility,
    downloadUrl: row.download_url,
    licenseCount: Number(row.license_count || 0),
    licenseDurationDays: Number(row.license_duration_days || 0),
    maxActivations: Number(row.max_activations || 1),
    featured: Boolean(row.featured),
    badge: row.badge,
    stripePriceId: row.stripe_price_id || null,
  };
}

router.get(
  '/products',
  asyncRoute(async (req, res) => {
    const rows = await all('SELECT * FROM products WHERE active = 1 ORDER BY featured DESC, created_at DESC');
    const photos = await all('SELECT id, product_id, filename, data_url, position FROM product_photos ORDER BY position ASC, created_at ASC');
    const byProduct = {};
    for (const ph of photos) (byProduct[ph.product_id] ||= []).push({ id: ph.id, filename: ph.filename, url: ph.data_url });
    ok(res, { products: rows.map((r) => publicProduct({ ...r, photos: byProduct[r.id] || [] })), categories: await getCategories() });
  }),
);

router.get(
  '/products/:slug',
  asyncRoute(async (req, res) => {
    const row = await get('SELECT * FROM products WHERE slug = ? AND active = 1', [req.params.slug]);
    if (!row) return fail(res, 404, 'not_found', 'Produit introuvable.');
    const photos = await all('SELECT id, product_id, filename, data_url, position FROM product_photos WHERE product_id = ? ORDER BY position ASC, created_at ASC', [row.id]);
    ok(res, { product: publicProduct({ ...row, photos: photos.map((ph) => ({ id: ph.id, filename: ph.filename, url: ph.data_url })) }), categories: await getCategories() });
  }),
);

router.post(
  '/checkout',
  requireAuth,
  asyncRoute(async (req, res) => {
    const product = await get('SELECT * FROM products WHERE id = ? AND active = 1', [String(req.body?.productId || '')]);
    if (!product) return fail(res, 404, 'not_found', 'Produit introuvable ou inactif.');
    if (Number(product.license_count || 0) <= 0) return fail(res, 409, 'out_of_stock', 'Stock de licences épuisé.');
    if (req.ctx.user.banned) return fail(res, 403, 'banned', 'Compte banni.');

    const order = {
      id: uid('ord'),
      ref: `NF-${Date.now().toString(36).toUpperCase().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`,
      user_id: req.ctx.user.id,
      product_id: product.id,
      quantity: 1,
      amount_cents: Number(product.price_cents || 0),
      currency: product.currency || 'EUR',
      provider: stripeEnabled() ? 'stripe' : 'simulation',
      stripe_session_id: null,
      stripe_payment_intent: null,
      status: 'pending',
      created_at: nowIso(),
      paid_at: null,
    };
    await insert('orders', order);

    if (stripeEnabled()) {
      const { default: Stripe } = await import('stripe');
      const stripe = new Stripe(env.stripeSecretKey);
      const base = publicBaseUrl(req);
      const lineItem = product.stripe_price_id
        ? { price: product.stripe_price_id, quantity: 1 }
        : {
            price_data: {
              currency: (product.currency || 'EUR').toLowerCase(),
              unit_amount: Number(product.price_cents || 0),
              product_data: { name: product.name },
            },
            quantity: 1,
          };
      try {
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          line_items: [lineItem],
          success_url: `${base}/account?paid=1&order=${order.ref}`,
          cancel_url: `${base}/product/${product.slug}?canceled=1`,
          customer_email: req.ctx.user.email || undefined,
          metadata: { order_id: order.id, order_ref: order.ref, product_id: product.id, user_id: req.ctx.user.id },
        });
        await run('UPDATE orders SET stripe_session_id = ? WHERE id = ?', [session.id, order.id]);
        return ok(res, { mode: 'stripe', checkoutUrl: session.url, orderId: order.id, orderRef: order.ref });
      } catch (err) {
        await run("UPDATE orders SET status = 'failed' WHERE id = ?", [order.id]);
        return fail(res, 502, 'stripe_error', `Stripe a refusé la session de paiement : ${err.message}`);
      }
    }

    if (!simulatedPaymentsEnabled()) {
      await run("UPDATE orders SET status = 'failed' WHERE id = ?", [order.id]);
      return fail(res, 503, 'stripe_not_configured', 'Stripe n\'est pas configuré et les paiements simulés sont désactivés.');
    }

    // Mode simulation explicite : aucune clé Stripe côté serveur.
    await run("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?", [nowIso(), order.id]);
    const license = await issueLicenseForOrder({ order, product });
    await run('UPDATE products SET license_count = license_count - 1 WHERE id = ? AND license_count > 0', [product.id]);
    await notifyUser(order.user_id, {
      kind: 'license',
      title: `Commande ${order.ref} validée (simulation)`,
      body: `Votre licence ${license.code} est disponible dans votre espace.`,
      link: '/account',
    });
    await audit(
      { user: { id: 'system', display_name: 'Paiement simulé' }, staff: null },
      {
        action: 'order.simulated_payment',
        targetType: 'order',
        targetId: order.id,
        targetLabel: order.ref,
        newValue: { status: 'paid', license: license.code, product: product.name },
        ip: auditIp(req),
      },
    );
    return ok(res, {
      mode: 'simulation',
      orderId: order.id,
      orderRef: order.ref,
      redirectUrl: `/account?paid=1&order=${order.ref}`,
      message: 'Stripe n\'est pas configuré : le paiement a été simulé côté serveur (mode test).',
    });
  }),
);

export function publicOrder(row) {
  return {
    id: row.id,
    ref: row.ref,
    productId: row.product_id,
    quantity: Number(row.quantity || 1),
    amountCents: Number(row.amount_cents || 0),
    currency: row.currency || 'EUR',
    provider: row.provider,
    status: row.status,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}

/** Webhook Stripe — monté avec le corps brut pour vérifier la signature. */
export async function stripeWebhookHandler(req, res) {
  if (!stripeEnabled() || !env.stripeWebhookSecret) {
    return fail(res, 503, 'stripe_not_configured', 'Webhook Stripe non configuré.');
  }
  let event;
  try {
    const { default: Stripe } = await import('stripe');
    const stripe = new Stripe(env.stripeSecretKey);
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], env.stripeWebhookSecret);
  } catch (err) {
    return fail(res, 400, 'invalid_signature', `Signature Stripe invalide : ${err.message}`);
  }

  if (event.type === 'checkout.session.completed' || event.type === 'payment_intent.succeeded') {
    const session = event.data.object;
    const orderId = session.metadata?.order_id;
    const order = orderId ? await get('SELECT * FROM orders WHERE id = ?', [orderId]) : await get('SELECT * FROM orders WHERE stripe_session_id = ?', [session.id]);
    if (!order) return ok(res, { received: true, ignored: 'order_not_found' });
    if (order.status === 'paid') return ok(res, { received: true, already: true });

    await run("UPDATE orders SET status = 'paid', paid_at = ?, stripe_payment_intent = ? WHERE id = ?", [
      nowIso(),
      session.payment_intent || null,
      order.id,
    ]);
    const product = await get('SELECT * FROM products WHERE id = ?', [order.product_id]);
    const license = await issueLicenseForOrder({ order, product });
    if (product) await syncProductStock(product.id);
    await notifyUser(order.user_id, {
      kind: 'license',
      title: `Paiement confirmé — commande ${order.ref}`,
      body: `Votre licence ${license.code} est disponible dans votre espace.`,
      link: '/account',
    });
    await audit(
      { user: { id: 'stripe', display_name: 'Webhook Stripe' }, staff: null },
      { action: 'order.paid_stripe', targetType: 'order', targetId: order.id, targetLabel: order.ref, newValue: { status: 'paid', license: license.code } },
    );
  }
  return ok(res, { received: true });
}

export default router;
