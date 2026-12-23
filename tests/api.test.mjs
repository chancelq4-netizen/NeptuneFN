// Test d'intégration de bout en bout : serveur réel (SQLite temporaire, sans Stripe/Discord).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 40000 + Math.floor(Math.random() * 9000);
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_EMAIL = 'owner@neptune.test';
const SETUP_TOKEN = 'setup-token-de-test-1234567890';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'neptunefn-test-'));

let child;
let cookie = '';
let logs = '';

async function api(pathname, { method = 'GET', body, withCookie = true, headers = {} } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(withCookie && cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* réponse non JSON */
  }
  return { status: res.status, json, headers: res.headers };
}

async function waitForServer() {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* pas encore prêt */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Le serveur n'a pas démarré.\n${logs}`);
}

before(async () => {
  const env = { ...process.env };
  for (const key of ['DATABASE_URL', 'SUPABASE_DB_CA_CERT', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_WEBHOOK_URL']) {
    delete env[key];
  }
  Object.assign(env, {
    PORT: String(PORT),
    DATA_DIR: TMP,
    OWNER_EMAIL,
    OWNER_SETUP_TOKEN: SETUP_TOKEN,
    APP_SECRET: 'secret-de-test-uniquement-0123456789abcdef',
    ALLOW_SIMULATED_PAYMENTS: 'true',
    NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['server/index.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  await waitForServer();
});

after(() => {
  if (child && !child.killed) child.kill('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('santé, configuration publique et protection du setup Owner', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);

  const config = await api('/api/auth/config');
  assert.equal(config.status, 200);
  assert.equal(config.json.data.ownerSetupAvailable, true);
  assert.equal(config.json.data.discord.enabled, false);
  assert.equal(config.json.data.stripe.enabled, false);

  const wrong = await api('/api/auth/owner-setup', { method: 'POST', body: { token: 'mauvais-jeton' } });
  assert.equal(wrong.status, 403);

  const unavailable = await api('/api/admin/dashboard');
  assert.equal(unavailable.status, 401);
});

test('activation Owner : session + permissions serveur complètes, jeton non rejouable', async () => {
  const res = await fetch(`${BASE}/api/auth/owner-setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: SETUP_TOKEN }),
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'cookie de session attendu');
  cookie = setCookie.split(';')[0];

  const again = await api('/api/auth/owner-setup', { method: 'POST', body: { token: SETUP_TOKEN }, withCookie: false });
  assert.equal(again.status, 403, 'le jeton de setup doit être à usage unique');

  const me = await api('/api/admin/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.data.role, 'owner');
  assert.ok(me.json.data.permissions.includes('api.manage'));
  assert.ok(me.json.data.permissions.includes('settings.manage'));
});

test('gestion du staff : ajout par identifiant Discord, protection contre l’auto-modification et dernier OWNER', async () => {
  const me = await api('/api/admin/me');
  const ownerId = me.json.data.user.id;

  const add = await api('/api/admin/team', { method: 'POST', body: { discordId: '123456789012345678', role: 'co-owner' } });
  assert.ok([200, 201].includes(add.status), `ajout staff: ${add.status} ${JSON.stringify(add.json)}`);

  const team = await api('/api/admin/team');
  assert.equal(team.status, 200);
  const owner = team.json.data.team.find((m) => m.userId === ownerId);
  const coOwner = team.json.data.team.find((m) => m.discordId === '123456789012345678');
  assert.ok(owner && coOwner);
  assert.equal(owner.role, 'owner');
  assert.equal(coOwner.role, 'co-owner');
  assert.equal(coOwner.manageable, true);
  assert.equal(owner.manageable, false);

  const selfEdit = await api(`/api/admin/team/${ownerId}`, { method: 'PATCH', body: { role: 'staff', confirm: true } });
  assert.equal(selfEdit.status, 403);
  assert.equal(selfEdit.json.error.code, 'self_action');

  const selfRemove = await api(`/api/admin/team/${ownerId}`, { method: 'DELETE', body: { confirm: true } });
  assert.equal(selfRemove.status, 403);

  const invalidId = await api('/api/admin/team', { method: 'POST', body: { discordId: 'abc', role: 'help' } });
  assert.equal(invalidId.status, 400);

  const invalidRole = await api('/api/admin/team', { method: 'POST', body: { discordId: '999999999999999999', role: 'root' } });
  assert.equal(invalidRole.status, 400);

  // Rôle promu avec confirmation explicite
  const promote = await api(`/api/admin/team/${coOwner.userId}`, { method: 'PATCH', body: { role: 'staff' } });
  assert.equal(promote.status, 428, 'changement de rôle sans confirm doit être refusé');
  const promoted = await api(`/api/admin/team/${coOwner.userId}`, { method: 'PATCH', body: { role: 'staff', confirm: true } });
  assert.equal(promoted.status, 200);
});

test('produit Fortnite, achat (paiement simulé) et licence générée dans l’espace client', async () => {
  const config = await api('/api/auth/config');
  const categories = config.json.data.categories;
  assert.ok(categories.length >= 5, 'catégories Fortnite configurables attendues');

  const created = await api('/api/admin/products', {
    method: 'POST',
    body: {
      name: 'Neptune Test Pack',
      description: 'Produit de test automatisé.',
      category: categories[0].id,
      priceCents: 1990,
      licenseCount: 10,
      licenseDurationDays: 30,
      maxActivations: 1,
      version: '1.2.0',
    },
  });
  assert.ok([200, 201].includes(created.status), `création produit: ${created.status} ${JSON.stringify(created.json)}`);
  const product = created.json.data.product;
  assert.equal(product.priceCents, 1990);
  assert.equal(product.licenseCount, 10);

  const shop = await api('/api/shop/products');
  assert.equal(shop.status, 200);
  assert.ok(shop.json.data.products.some((p) => p.id === product.id));

  const checkout = await api('/api/shop/checkout', { method: 'POST', body: { productId: product.id } });
  assert.equal(checkout.status, 200, JSON.stringify(checkout.json));
  assert.equal(checkout.json.data.mode, 'simulation');

  const summary = await api('/api/me/summary');
  assert.equal(summary.status, 200);
  const license = summary.json.data.licenses.find((l) => l.product_id === product.id);
  assert.ok(license, 'licence attendue dans l’espace client');
  assert.match(license.code, /^NEPTUNE-FN(-[A-Z0-9]{4}){3}$/);
  assert.equal(summary.json.data.orders.some((o) => o.id === checkout.json.data.orderId), true);
});

test('API publique /v1 : clé secrète affichée une fois, validations, activation, révocation, anti-bruteforce', async () => {
  const noConfirm = await api('/api/admin/api/keys', { method: 'POST', body: { label: 'Sans confirmation' } });
  assert.equal(noConfirm.status, 428);

  const created = await api('/api/admin/api/keys', { method: 'POST', body: { label: 'Clé test', confirm: true } });
  assert.ok([200, 201].includes(created.status), JSON.stringify(created.json));
  const secret = created.json.data.secret;
  assert.ok(secret && secret.length > 20);
  assert.equal(created.json.data.revealOnce, true);

  const keysList = await api('/api/admin/api/keys');
  assert.equal(keysList.status, 200);
  const stored = keysList.json.data.keys.find((k) => k.id === created.json.data.key.id);
  assert.ok(stored);
  assert.equal(JSON.stringify(keysList.json.data).includes(secret), false, 'la clé en clair ne doit jamais être relisible');

  const reveal = await api(`/api/admin/api/keys/${created.json.data.key.id}/reveal`, { method: 'POST', body: { confirm: true } });
  assert.equal(reveal.status, 409, 'une clé déjà révélée ne doit pas être relisible');

  const summary = await api('/api/me/summary');
  const code = summary.json.data.licenses[0].code;

  const refused = await api('/v1/licenses/validate', { method: 'POST', body: { license_key: code } });
  assert.equal(refused.status, 401, 'sans clé API la route /v1 doit refuser');

  const hdr = { Authorization: `Bearer ${secret}` };
  const validate = await api('/v1/licenses/validate', { method: 'POST', body: { license_key: code }, headers: hdr, withCookie: false });
  assert.equal(validate.status, 200, JSON.stringify(validate.json));
  assert.equal(validate.json.valid, true);
  assert.equal(validate.json.status, 'active');

  const activate = await api('/v1/licenses/activate', {
    method: 'POST',
    body: { license_key: code, machine_id: 'MACHINE-TEST-001' },
    headers: hdr,
    withCookie: false,
  });
  assert.equal(activate.status, 200, JSON.stringify(activate.json));
  assert.equal(activate.json.activated, true);

  const secondMachine = await api('/v1/licenses/activate', {
    method: 'POST',
    body: { license_key: code, machine_id: 'MACHINE-TEST-002' },
    headers: hdr,
    withCookie: false,
  });
  assert.ok([403, 409].includes(secondMachine.status), 'la limite d’activations doit être appliquée');
  assert.equal(secondMachine.json.error.code, 'activation_limit_reached');

  const status = await api(`/v1/licenses/status?license_key=${encodeURIComponent(code)}`, { headers: hdr, withCookie: false });
  assert.equal(status.status, 200);
  assert.equal(status.json.valid, true);

  const machineStatus = await api(
    `/v1/licenses/status?license_key=${encodeURIComponent(code)}&machine_id=MACHINE-TEST-001`,
    { headers: hdr, withCookie: false },
  );
  assert.equal(machineStatus.json.machine?.activated, true);

  for (let i = 0; i < 14; i += 1) {
    await api('/v1/licenses/validate', {
      method: 'POST',
      body: { license_key: 'NEPTUNE-FN-AAAA-BBBB-CCCC' },
      headers: { 'X-API-Key': secret, 'X-Forwarded-For': '198.51.100.7' },
      withCookie: false,
    });
  }
  const limited = await api('/v1/licenses/validate', {
    method: 'POST',
    body: { license_key: 'NEPTUNE-FN-AAAA-BBBB-CCCC' },
    headers: { 'X-API-Key': secret, 'X-Forwarded-For': '198.51.100.7' },
    withCookie: false,
  });
  assert.equal(limited.status, 429, 'les tentatives répétées doivent être limitées');

  const revoke = await api('/v1/licenses/revoke', {
    method: 'POST',
    body: { license_key: code, reason: 'Test de révocation' },
    headers: hdr,
    withCookie: false,
  });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.json));

  const afterRevoke = await api('/v1/licenses/validate', { method: 'POST', body: { license_key: code }, headers: hdr, withCookie: false });
  assert.equal(afterRevoke.json.valid, false);

  const deact = await api('/v1/licenses/deactivate', {
    method: 'POST',
    body: { license_key: code, machine_id: 'MACHINE-TEST-001' },
    headers: hdr,
    withCookie: false,
  });
  assert.ok([200, 403, 404, 409].includes(deact.status));
});

test('tickets : création client avec pièce jointe, prise en charge staff, note interne, résolution et réouverture', async () => {
  const me = await api('/api/admin/me');
  const ownerId = me.json.data.user.id;

  const tinyPng =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wH+NwAAAABJRU5ErkJggg==';
  const created = await api('/api/tickets', {
    method: 'POST',
    body: {
      subject: 'Problème de licence',
      category: 'license',
      priority: 'high',
      description: 'La licence ne s’active pas sur mon second poste de travail.',
      attachments: [{ filename: 'capture.png', mime: 'image/png', content: tinyPng }],
    },
  });
  assert.ok([200, 201].includes(created.status), JSON.stringify(created.json));
  const ticket = created.json.data.ticket;
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.priority, 'high');

  const clientView = await api(`/api/tickets/${ticket.id}`);
  assert.equal(clientView.status, 200);
  assert.equal(clientView.json.data.messages.length, 1);
  assert.equal(clientView.json.data.attachments.length, 1);
  assert.equal(clientView.json.data.attachments[0].filename, 'capture.png');

  const attach = await api(`/api/attachments/${clientView.json.data.attachments[0].id}`);
  assert.equal(attach.status, 200);

  const claimed = await api(`/api/admin/tickets/${ticket.id}/claim`, { method: 'POST', body: {} });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.json));

  const reply = await api(`/api/admin/tickets/${ticket.id}/messages`, {
    method: 'POST',
    body: { body: 'Merci pour votre retour, nous vérifions votre licence.', internal: false },
  });
  assert.ok([200, 201].includes(reply.status), JSON.stringify(reply.json));

  const internal = await api(`/api/admin/tickets/${ticket.id}/messages`, {
    method: 'POST',
    body: { body: 'Note interne : vérifier l’activation machine.', internal: true },
  });
  assert.ok([200, 201].includes(internal.status), JSON.stringify(internal.json));

  const staffView = await api(`/api/admin/tickets/${ticket.id}`);
  assert.equal(staffView.status, 200);
  assert.equal(staffView.json.data.messages.some((m) => m.kind === 'internal_note'), true);

  const clientView2 = await api(`/api/tickets/${ticket.id}`);
  assert.equal(clientView2.json.data.messages.some((m) => m.kind === 'internal_note'), false, 'les notes internes doivent rester invisibles du client');

  const assigned = await api(`/api/admin/tickets/${ticket.id}`, { method: 'PATCH', body: { assignedTo: ownerId } });
  assert.equal(assigned.status, 200);

  const resolved = await api(`/api/admin/tickets/${ticket.id}`, { method: 'PATCH', body: { status: 'resolved' } });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.json.data.ticket?.status ?? resolved.json.data.status, 'resolved');

  const closed = await api(`/api/tickets/${ticket.id}/close`, { method: 'POST', body: {} });
  assert.equal(closed.status, 200);
  const reopened = await api(`/api/tickets/${ticket.id}/reopen`, { method: 'POST', body: {} });
  assert.equal(reopened.status, 200);

  const awaiting = await api('/api/admin/tickets?status=open');
  assert.equal(awaiting.status, 200);
  assert.ok(awaiting.json.data.tickets.some((t) => t.id === ticket.id));
});

test('journal d’administration : actions tracées avec admin, cible et ancienne/nouvelle valeur', async () => {
  const logs = await api('/api/admin/logs?limit=200');
  assert.equal(logs.status, 200);
  const actions = logs.json.data.logs.map((l) => l.action);
  for (const expected of ['auth.owner_setup', 'product.create', 'team.add', 'api.key_create', 'ticket.reply', 'order.simulated_payment']) {
    assert.ok(
      actions.some((a) => a === expected || a.startsWith(expected.replace(/_.*$/, ''))),
      `action ${expected} attendue dans le journal (présentes: ${[...new Set(actions)].join(', ')})`,
    );
  }
  const productLog = logs.json.data.logs.find((l) => l.action === 'product.create');
  assert.ok(productLog.new_value || productLog.newValue);
});

test('réglages admin, maintenance et bannissement : confirmations et effets', async () => {
  const maintenance = await api('/api/admin/maintenance', { method: 'PUT', body: { enabled: true, message: 'Maintenance de test' } });
  assert.equal(maintenance.status, 428);
  const enabled = await api('/api/admin/maintenance', { method: 'PUT', body: { enabled: true, message: 'Maintenance de test', confirm: true } });
  assert.equal(enabled.status, 200);

  const pub = await api('/api/shop/products');
  assert.equal(pub.status, 503, 'la boutique doit être fermée pendant la maintenance');
  const disabled = await api('/api/admin/maintenance', { method: 'PUT', body: { enabled: false } });
  assert.equal(disabled.status, 200);
  assert.equal((await api('/api/shop/products')).status, 200);

  const team = await api('/api/admin/team');
  const target = team.json.data.team.find((m) => m.discordId === '123456789012345678');
  const ban = await api(`/api/admin/users/${target.userId}/ban`, { method: 'POST', body: { reason: 'Test de bannissement', confirm: true } });
  assert.equal(ban.status, 200);
  const bans = await api('/api/admin/bans');
  assert.equal(bans.status, 200);
  assert.ok(bans.json.data.bans.some((b) => b.user_id === target.userId));
  const unban = await api(`/api/admin/users/${target.userId}/unban`, { method: 'POST', body: { confirm: true } });
  assert.equal(unban.status, 200);

  const stats = await api('/api/admin/statistics');
  assert.equal(stats.status, 200);
  const dash = await api('/api/admin/dashboard');
  assert.equal(dash.status, 200);

  const docs = await api('/api/docs', { withCookie: false });
  assert.equal(docs.status, 200);
});
