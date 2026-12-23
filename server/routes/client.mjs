import express from 'express';
import { all, get, insert, run } from '../db.mjs';
import { asyncRoute, fail, ok } from '../http.mjs';
import { nowIso, uid, clientIp } from '../util.mjs';
import { requireAuth } from '../auth.mjs';
import { normalizeAttachments } from '../attachments.mjs';
import { derivedStatus, licenseHistory } from '../licensing.mjs';
import { notifyStaff, notifyUser, notifyNewTicket } from '../notify.mjs';
import { publicOrder } from './shop.mjs';
import { audit } from '../audit.mjs';
import { can } from '../rbac.mjs';

const router = express.Router();
router.use(requireAuth);

export const TICKET_CATEGORIES = ['payment', 'license', 'activation', 'fortnite_product', 'login', 'refund', 'other'];
export const TICKET_CATEGORY_LABELS = {
  payment: 'Problème de paiement',
  license: 'Problème de licence',
  activation: "Problème d'activation",
  fortnite_product: 'Problème avec un produit Fortnite',
  login: 'Problème de connexion',
  refund: 'Remboursement',
  other: 'Autre demande',
};
export const TICKET_STATUSES = ['open', 'pending', 'in_progress', 'resolved', 'closed'];
export const TICKET_STATUS_LABELS = {
  open: 'Ouvert',
  pending: 'En attente',
  in_progress: 'En cours',
  resolved: 'Résolu',
  closed: 'Fermé',
};
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'];

// ---------- Espace client ----------
router.get(
  '/me/summary',
  asyncRoute(async (req, res) => {
    const userId = req.ctx.user.id;
    const [licenses, orders, unread, tickets] = await Promise.all([
      all(
        `SELECT l.*, p.name AS product_name, p.slug AS product_slug
         FROM licenses l LEFT JOIN products p ON p.id = l.product_id
         WHERE l.user_id = ? ORDER BY l.created_at DESC`,
        [userId],
      ),
      all('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [userId]),
      get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId]),
      get('SELECT COUNT(*) AS n FROM tickets WHERE user_id = ?', [userId]),
    ]);
    ok(res, {
      licenses: licenses.map((l) => ({ ...l, derived_status: derivedStatus(l), product_name: l.product_name, product_slug: l.product_slug })),
      orders: orders.map(publicOrder),
      unreadNotifications: Number(unread?.n || 0),
      ticketCount: Number(tickets?.n || 0),
    });
  }),
);

router.get(
  '/me/licenses/:id/history',
  asyncRoute(async (req, res) => {
    const license = await get('SELECT * FROM licenses WHERE id = ? AND user_id = ?', [req.params.id, req.ctx.user.id]);
    if (!license) return fail(res, 404, 'not_found', 'Licence introuvable.');
    ok(res, { history: await licenseHistory(license.id, 50), license });
  }),
);

// ---------- Notifications ----------
router.get(
  '/notifications',
  asyncRoute(async (req, res) => {
    const rows = await all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60', [req.ctx.user.id]);
    ok(res, { notifications: rows });
  }),
);

router.post(
  '/notifications/:id/read',
  asyncRoute(async (req, res) => {
    await run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?', [nowIso(), req.params.id, req.ctx.user.id]);
    ok(res, {});
  }),
);

router.post(
  '/notifications/read-all',
  asyncRoute(async (req, res) => {
    await run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [nowIso(), req.ctx.user.id]);
    ok(res, {});
  }),
);

// ---------- Tickets (client) ----------
async function ticketVisibleTo(ticket, ctx) {
  if (!ticket) return false;
  if (ticket.user_id === ctx.user.id) return true;
  return can(ctx.role, 'tickets.view');
}

async function loadTicketBundle(ticketId, { includeInternal = true } = {}) {
  const ticket = await get(
    `SELECT t.*, u.display_name, u.username, u.avatar, u.discord_id, u.email,
            p.name AS product_name, s.display_name AS assignee_name
     FROM tickets t
     LEFT JOIN users u ON u.id = t.user_id
     LEFT JOIN products p ON p.id = t.product_id
     LEFT JOIN users s ON s.id = t.assigned_to
     WHERE t.id = ?`,
    [ticketId],
  );
  if (!ticket) return null;
  const allMessages = await all(
    `SELECT m.*, u.display_name, u.username, u.avatar
     FROM ticket_messages m LEFT JOIN users u ON u.id = m.author_id
     WHERE m.ticket_id = ? ORDER BY m.created_at ASC`,
    [ticketId],
  );
  const internalIds = new Set(allMessages.filter((m) => m.kind === 'internal_note').map((m) => m.id));
  const messages = includeInternal ? allMessages : allMessages.filter((m) => m.kind !== 'internal_note');
  const allAttachments = await all('SELECT id, ticket_id, message_id, filename, mime, size, created_at FROM ticket_attachments WHERE ticket_id = ?', [ticketId]);
  // Pièces jointes liées à une note interne : jamais exposées au client.
  const attachments = includeInternal ? allAttachments : allAttachments.filter((a) => !internalIds.has(a.message_id));
  return { ticket, messages, attachments };
}

router.get(
  '/tickets',
  asyncRoute(async (req, res) => {
    const rows = await all(
      'SELECT id, ref, subject, category, status, priority, created_at, updated_at, last_message_at FROM tickets WHERE user_id = ? ORDER BY updated_at DESC',
      [req.ctx.user.id],
    );
    ok(res, { tickets: rows, categories: TICKET_CATEGORY_LABELS, statuses: TICKET_STATUS_LABELS, priorities: TICKET_PRIORITIES });
  }),
);

router.post(
  '/tickets',
  asyncRoute(async (req, res) => {
    const { subject, category = 'other', priority = 'normal', productId, orderRef, description } = req.body || {};
    if (!subject || String(subject).trim().length < 4) return fail(res, 400, 'invalid_subject', 'Sujet trop court (4 caractères minimum).');
    if (!TICKET_CATEGORIES.includes(category)) return fail(res, 400, 'invalid_category', 'Catégorie inconnue.');
    if (!TICKET_PRIORITIES.includes(priority)) return fail(res, 400, 'invalid_priority', 'Priorité inconnue.');
    if (!description || String(description).trim().length < 10) return fail(res, 400, 'invalid_description', 'Description détaillée requise (10 caractères minimum).');
    const { files, error } = normalizeAttachments(req.body?.attachments);
    if (error) return fail(res, 400, 'invalid_attachment', error);

    const product = productId ? await get('SELECT * FROM products WHERE id = ?', [String(productId)]) : null;
    const ref = `NF-T${Math.floor(Math.random() * 900000 + 100000)}`;
    const stamp = nowIso();
    const ticket = {
      id: uid('tkt'),
      ref,
      user_id: req.ctx.user.id,
      subject: String(subject).trim().slice(0, 160),
      category,
      status: 'open',
      priority,
      product_id: product?.id || null,
      order_ref: orderRef ? String(orderRef).trim().slice(0, 60) : null,
      assigned_to: null,
      created_at: stamp,
      updated_at: stamp,
      closed_at: null,
      last_message_at: stamp,
      last_author: req.ctx.user.id,
    };
    await insert('tickets', ticket);

    const messageId = uid('msg');
    await insert('ticket_messages', {
      id: messageId,
      ticket_id: ticket.id,
      author_id: req.ctx.user.id,
      author_role: 'client',
      kind: 'client',
      body: String(description).trim().slice(0, 6000),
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

    await notifyNewTicket(ticket, req.ctx.user, product);
    await notifyUser(req.ctx.user.id, {
      kind: 'ticket',
      title: `Ticket ${ticket.ref} ouvert`,
      body:
        priority === 'urgent'
          ? 'Ticket urgent'
          : 'Retrouvez les réponses dans votre ticket.',
      link: `/support/${ticket.id}`,
    });
    ok(res, { ticket }, 201);
  }),
);

router.get(
  '/tickets/:id',
  asyncRoute(async (req, res) => {
    // Les notes internes ne sont visibles que par le staff : filtre appliqué dès la lecture.
    const isStaff = can(req.ctx.role, 'tickets.internal');
    const bundle = await loadTicketBundle(req.params.id, { includeInternal: isStaff });
    if (!bundle) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    if (!(await ticketVisibleTo(bundle.ticket, req.ctx))) return fail(res, 403, 'forbidden', 'Accès refusé.');
    return ok(res, {
      ...bundle,
      messages: bundle.messages,
      categories: TICKET_CATEGORY_LABELS,
      statuses: TICKET_STATUS_LABELS,
      priorities: TICKET_PRIORITIES,
    });
  }),
);

router.post(
  '/tickets/:id/messages',
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    if (ticket.user_id !== req.ctx.user.id) return fail(res, 403, 'forbidden', 'Accès refusé.');
    if (ticket.status === 'closed') return fail(res, 409, 'ticket_closed', 'Ce ticket est fermé. Réouvrez-le pour répondre.');
    const body = String(req.body?.body || '').trim();
    if (body.length < 1) return fail(res, 400, 'empty_message', 'Message vide.');
    const { files, error } = normalizeAttachments(req.body?.attachments);
    if (error) return fail(res, 400, 'invalid_attachment', error);

    const stamp = nowIso();
    const messageId = uid('msg');
    await insert('ticket_messages', {
      id: messageId,
      ticket_id: ticket.id,
      author_id: req.ctx.user.id,
      author_role: 'client',
      kind: 'client',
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
    const nextStatus = ticket.status === 'resolved' || ticket.status === 'pending' ? 'open' : ticket.status;
    await run('UPDATE tickets SET updated_at = ?, last_message_at = ?, last_author = ?, status = ? WHERE id = ?', [
      stamp,
      stamp,
      req.ctx.user.id,
      nextStatus,
      ticket.id,
    ]);
    if (ticket.assigned_to) {
      await notifyUser(ticket.assigned_to, {
        kind: 'ticket',
        title: `Nouvelle réponse client — ${ticket.ref}`,
        body: ticket.subject,
        link: `/admin/tickets?ticket=${ticket.id}`,
      });
    } else {
      await notifyStaff('tickets.view', {
        kind: 'ticket',
        title: `Réponse client en attente — ${ticket.ref}`,
        body: ticket.subject,
        link: `/admin/tickets?ticket=${ticket.id}`,
      });
    }
    ok(res, { messageId });
  }),
);

router.post(
  '/tickets/:id/close',
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    if (ticket.user_id !== req.ctx.user.id) return fail(res, 403, 'forbidden', 'Accès refusé.');
    const stamp = nowIso();
    await run("UPDATE tickets SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?", [stamp, stamp, ticket.id]);
    await audit({ user: req.ctx.user, staff: null }, { action: 'ticket.client_close', targetType: 'ticket', targetId: ticket.id, targetLabel: ticket.ref, oldValue: { status: ticket.status }, newValue: { status: 'closed' }, ip: clientIp(req) });
    ok(res, {});
  }),
);

router.post(
  '/tickets/:id/reopen',
  asyncRoute(async (req, res) => {
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [req.params.id]);
    if (!ticket) return fail(res, 404, 'not_found', 'Ticket introuvable.');
    if (ticket.user_id !== req.ctx.user.id) return fail(res, 403, 'forbidden', 'Accès refusé.');
    const stamp = nowIso();
    await run("UPDATE tickets SET status = 'open', closed_at = NULL, updated_at = ? WHERE id = ?", [stamp, ticket.id]);
    await audit({ user: req.ctx.user, staff: null }, { action: 'ticket.client_reopen', targetType: 'ticket', targetId: ticket.id, targetLabel: ticket.ref, oldValue: { status: ticket.status }, newValue: { status: 'open' }, ip: clientIp(req) });
    ok(res, {});
  }),
);

router.get(
  '/attachments/:id',
  asyncRoute(async (req, res) => {
    const attachment = await get('SELECT * FROM ticket_attachments WHERE id = ?', [req.params.id]);
    if (!attachment) return fail(res, 404, 'not_found', 'Pièce jointe introuvable.');
    const ticket = await get('SELECT * FROM tickets WHERE id = ?', [attachment.ticket_id]);
    if (!(await ticketVisibleTo(ticket, req.ctx))) return fail(res, 403, 'forbidden', 'Accès refusé.');
    const buffer = Buffer.from(attachment.content, 'base64');
    res.setHeader('Content-Type', attachment.mime);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `inline; filename="${attachment.filename.replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.end(buffer);
  }),
);

router.get(
  '/tickets-meta',
  asyncRoute(async (req, res) => {
    const products = await all('SELECT id, name, slug FROM products WHERE active = 1 ORDER BY name');
    ok(res, { categories: TICKET_CATEGORY_LABELS, priorities: TICKET_PRIORITIES, products });
  }),
);

export default router;
