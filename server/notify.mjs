import { all, insert } from './db.mjs';
import { env } from './env.mjs';
import { nowIso, uid } from './util.mjs';
import { PERMISSIONS } from './rbac.mjs';

export async function notifyUser(userId, { kind = 'info', title, body = null, link = null }) {
  if (!userId) return;
  await insert('notifications', {
    id: uid('ntf'),
    user_id: userId,
    audience: 'user',
    kind,
    title,
    body,
    link,
    created_at: nowIso(),
    read_at: null,
  });
}

export async function notifyStaff(permission, payload, { audience = 'staff' } = {}) {
  const roles = PERMISSIONS[permission] || [];
  if (roles.length === 0) return;
  const placeholders = roles.map(() => '?').join(',');
  const rows = await all(
    `SELECT s.user_id FROM staff s WHERE s.role IN (${placeholders}) AND COALESCE(s.suspended, 0) = 0`,
    roles,
  );
  for (const row of rows) {
    await insert('notifications', {
      id: uid('ntf'),
      user_id: row.user_id,
      audience,
      kind: payload.kind || 'info',
      title: payload.title,
      body: payload.body || null,
      link: payload.link || null,
      created_at: nowIso(),
      read_at: null,
    });
  }
}

/** Notification Discord facultative via webhook (jamais bloquante). */
export async function discordWebhook(content, embeds = []) {
  if (!env.discordWebhookUrl) return { sent: false, reason: 'not_configured' };
  try {
    const res = await fetch(env.discordWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'NEPTUNE FN', content, embeds }),
    });
    return { sent: res.ok, status: res.status };
  } catch (err) {
    return { sent: false, reason: String(err?.message || err) };
  }
}

export async function notifyNewTicket(ticket, user, product) {
  const categoryLabels = {
    payment: 'Problème de paiement',
    license: 'Problème de licence',
    activation: "Problème d'activation",
    fortnite_product: 'Problème avec un produit Fortnite',
    login: 'Problème de connexion',
    refund: 'Remboursement',
    other: 'Autre demande',
  };
  await notifyStaff('tickets.view', {
    kind: 'ticket',
    title: `Nouveau ticket ${ticket.ref} — ${categoryLabels[ticket.category] || ticket.category}`,
    body: ticket.subject,
    link: `/admin/tickets?ticket=${ticket.id}`,
  });
  await discordWebhook('', [
    {
      title: `🎫 Nouveau ticket ${ticket.ref}`,
      description: ticket.subject,
      color: 0x111111,
      fields: [
        { name: 'Catégorie', value: categoryLabels[ticket.category] || ticket.category, inline: true },
        { name: 'Priorité', value: ticket.priority, inline: true },
        { name: 'Client', value: user?.display_name || user?.username || 'Inconnu', inline: true },
        { name: 'Produit', value: product?.name || '—', inline: true },
        { name: 'Commande', value: ticket.order_ref || '—', inline: true },
      ],
      timestamp: ticket.created_at,
    },
  ]);
}
