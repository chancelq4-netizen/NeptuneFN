import { all, get, insert, run, getSetting, setSetting } from './db.mjs';
import { env } from './env.mjs';
import { apiKeySecret, encryptSecret, nowIso, randomToken, sha256, uid, licenseCode, hashPassword } from './util.mjs';
import { audit } from './audit.mjs';

export const DEFAULT_CATEGORIES = [
  { id: 'fortnite-tools', label: 'Outils Fortnite', description: 'Utilitaires et overlays pour votre setup Fortnite.' },
  { id: 'software', label: 'Logiciels', description: 'Applications de bureau et optimiseurs.' },
  { id: 'apps', label: 'Applications', description: 'Applications compagnon Neptune FN.' },
  { id: 'services', label: 'Services', description: 'Accompagnement et prestations numériques.' },
  { id: 'subscriptions', label: 'Abonnements', description: 'Accès récurrents et mises à jour.' },
  { id: 'digital', label: 'Autres produits numériques', description: 'Packs, configs et ressources.' },
];

const SEED_PRODUCTS = [
  {
    slug: 'neptune-overlay-suite',
    name: 'Neptune Overlay Suite',
    tagline: 'Overlay HUD & statistiques pour votre configuration Fortnite',
    category: 'fortnite-tools',
    price_cents: 1999,
    version: '2.4.0',
    compatibility: 'Windows 10 / 11 — 64 bits',
    install_instructions:
      "1. Téléchargez l'archive depuis votre espace client.\n2. Lancez NeptuneOverlaySetup.exe.\n3. Collez votre licence NEPTUNE-FN au premier lancement.\n4. L'application se connecte à l'API Neptune FN pour valider la licence.",
    license_duration_days: 30,
    max_activations: 1,
    license_count: 250,
    featured: 1,
    badge: 'POPULAIRE',
    description:
      "Suite d'overlays personnalisable : compteurs de performance, chronomètre de partie, notes d'objectifs et widgets déplaçables. Interface noir & blanc premium, conçue pour rester légère pendant le jeu.",
  },
  {
    slug: 'neptune-fps-booster',
    name: 'Neptune FPS Booster',
    tagline: 'Optimisation système ciblée pour le gaming compétitif',
    category: 'software',
    price_cents: 1499,
    version: '1.9.2',
    compatibility: 'Windows 10 / 11 — DirectX 11 et 12',
    install_instructions:
      'Installez le logiciel, appliquez le profil recommandé puis redémarrez. Chaque profil peut être annulé en un clic.',
    license_duration_days: 90,
    max_activations: 2,
    license_count: 400,
    featured: 1,
    badge: 'NOUVEAU',
    description:
      "Profils d'optimisation testés : priorité GPU, gestion des services, réglages réseau et nettoyage des processus inutiles. Aucune modification permanente de votre système.",
  },
  {
    slug: 'neptune-config-vault',
    name: 'Neptune Config Vault',
    tagline: 'Packs de configurations et presets prêts à l\'emploi',
    category: 'fortnite-tools',
    price_cents: 999,
    version: '3.1.0',
    compatibility: 'Fortnite — toutes plates-formes',
    install_instructions:
      'Importez les fichiers .ini fournis dans votre dossier de configuration, puis sélectionnez le preset dans le launcher Neptune.',
    license_duration_days: 180,
    max_activations: 1,
    license_count: 999,
    featured: 0,
    badge: null,
    description:
      'Bibliothèque de presets graphiques, sensibilités, binds et réglages audio organisés par style de jeu. Mises à jour incluses pendant la durée de votre licence.',
  },
  {
    slug: 'neptune-priority-support',
    name: 'Neptune Priority Support',
    tagline: 'Support prioritaire 30 jours avec un technicien dédié',
    category: 'services',
    price_cents: 1299,
    version: '2026.1',
    compatibility: 'Tous produits Neptune FN',
    install_instructions: 'Un ticket prioritaire est ouvert automatiquement dans votre espace SUPPORT dès la validation de la commande.',
    license_duration_days: 30,
    max_activations: 1,
    license_count: 100,
    featured: 0,
    badge: 'SUPPORT',
    description:
      "File d'attente prioritaire, réponse sous 2 heures ouvrées, session de configuration guidée et suivi complet dans vos tickets.",
  },
];

export async function runInstall({ silent = false } = {}) {
  const created = { owner: false, apiKey: false, products: 0 };

  // 1. Secret d'installation (chiffrement des clés API révélables + signature d'état OAuth)
  let secret = await getSetting('install_secret');
  if (!secret) {
    secret = randomToken(32);
    await setSetting('install_secret', secret, 'install');
  }

  // 2. Paramètres par défaut
  if ((await getSetting('shop_categories')) === null) {
    await setSetting('shop_categories', DEFAULT_CATEGORIES, 'install');
  }
  if ((await getSetting('site_settings')) === null) {
    await setSetting(
      'site_settings',
      {
        shopName: 'NEPTUNE FN',
        tagline: 'Boutique spécialisée Fortnite — outils, logiciels et services numériques.',
        discordInvite: '',
        currency: 'EUR',
        supportEmail: env.ownerEmail,
        legalNotice:
          'NEPTUNE FN est une boutique indépendante. Aucune affiliation, association ou approbation avec Epic Games ou Fortnite n\'est revendiquée. Toutes les marques appartiennent à leurs propriétaires respectifs.',
      },
      'install',
    );
  }
  if ((await getSetting('maintenance')) === null) {
    await setSetting('maintenance', { enabled: false, message: 'Maintenance en cours. Retour prévu très prochainement.', until: null }, 'install');
  }
  if ((await getSetting('api_settings')) === null) {
    await setSetting(
      'api_settings',
      { publicBaseUrl: '', rateLimitPerMinute: 120, defaultMaxActivations: 1, allowRevokeFromApi: true },
      'install',
    );
  }

  // 3. Compte OWNER initial (email configuré, sans identifiant Discord tant que la liaison n'est pas faite)
  const ownerEmail = env.ownerEmail;
  let owner = await get('SELECT * FROM users WHERE email = ?', [ownerEmail]);
  if (!owner) {
    owner = {
      id: uid('usr'),
      discord_id: null,
      username: 'NeptuneOwner',
      display_name: 'Owner Neptune FN',
      avatar: null,
      email: ownerEmail,
      created_at: nowIso(),
      last_login_at: null,
      last_seen_at: null,
      banned: 0,
      ban_reason: null,
    };
    await insert('users', owner);
    created.owner = true;
  }
  // 3bis. Mot de passe admin initial si OWNER_PASSWORD est fourni dans Settings.
  if (env.ownerPassword) {
    const cred = await get('SELECT user_id FROM admin_credentials WHERE user_id = ?', [owner.id]);
    const ownerPwd = (await import('./auth.mjs')).setAdminPassword;
    if (!cred) await ownerPwd(owner, env.ownerPassword).catch(() => {});
  }
  const ownerStaff = await get('SELECT user_id FROM staff WHERE user_id = ?', [owner.id]);
  if (!ownerStaff) {
    await insert('staff', {
      user_id: owner.id,
      role: 'owner',
      suspended: 0,
      added_at: nowIso(),
      added_by: 'install',
      tickets_handled: 0,
      last_activity_at: null,
      notes: 'Compte propriétaire créé à l\'installation.',
    });
  }

  // 4. Clé API par défaut générée à l'installation (révélable une seule fois par l'Owner)
  const existingKey = await get('SELECT id FROM api_keys LIMIT 1');
  if (!existingKey) {
    const { prefix, secret: plain } = apiKeySecret();
    const cipher = encryptSecret(plain, env.appSecret || secret);
    await insert('api_keys', {
      id: uid('key'),
      label: "Clé d'installation Owner",
      prefix,
      key_hash: sha256(plain),
      key_cipher: cipher.data,
      key_iv: cipher.iv,
      key_tag: cipher.tag,
      revealed: 0,
      status: 'active',
      created_at: nowIso(),
      created_by: 'install',
      last_used_at: null,
      request_count: 0,
      revoked_at: null,
      expires_at: null,
      rotated_from: null,
    });
    created.apiKey = true;
  }

  // 5. Catalogue de démonstration (modifiable/supprimable depuis le panel)
  const productCount = await get('SELECT COUNT(*) AS n FROM products');
  if (!productCount || Number(productCount.n) === 0) {
    for (const product of SEED_PRODUCTS) {
      await insert('products', {
        id: uid('prd'),
        slug: product.slug,
        name: product.name,
        tagline: product.tagline,
        description: product.description,
        category: product.category,
        price_cents: product.price_cents,
        currency: 'EUR',
        stripe_price_id: null,
        image_url: null,
        gallery: null,
        video_url: null,
        model3d_url: null,
        version: product.version,
        install_instructions: product.install_instructions,
        compatibility: product.compatibility,
        download_url: null,
        license_count: product.license_count,
        license_duration_days: product.license_duration_days,
        max_activations: product.max_activations,
        active: 1,
        featured: product.featured,
        badge: product.badge,
        created_at: nowIso(),
        updated_at: nowIso(),
      });
      created.products += 1;
    }
  }

  if (created.owner || created.apiKey) {
    await audit(
      { user: { id: 'install', display_name: 'Installation' }, staff: { role: 'owner' } },
      {
        action: 'install.bootstrap',
        targetType: 'platform',
        targetLabel: 'Installation Neptune FN',
        newValue: { owner_email: ownerEmail, api_key_created: created.apiKey, products_seeded: created.products },
      },
    );
  }

  if (!silent) {
    console.log(
      `[install] owner=${created.owner ? 'créé' : 'existant'} apiKey=${created.apiKey ? 'générée' : 'existante'} produits=${created.products}`,
    );
  }
  return created;
}

export async function syncProductStock(productId) {
  const row = await get("SELECT COUNT(*) AS n FROM code_pool WHERE product_id = ? AND status = 'available'", [productId]);
  const count = Number(row?.n || 0);
  await run('UPDATE products SET license_count = ?, updated_at = ? WHERE id = ?', [count, nowIso(), productId]);
  return count;
}

/** Consomme atomiquement un code disponible du pack ; le code utilisé sort de la liste des disponibles. */
export async function claimPoolCode({ productId, orderId = null, userId = null, usedBy = 'purchase' }) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = await get(
      "SELECT * FROM code_pool WHERE product_id = ? AND status = 'available' ORDER BY created_at ASC, id ASC LIMIT 1",
      [productId],
    );
    if (!candidate) return null;
    const res = await run(
      "UPDATE code_pool SET status = 'used', order_id = ?, user_id = ?, used_by = ?, used_at = ? WHERE id = ? AND status = 'available'",
      [orderId, userId, usedBy, nowIso(), candidate.id],
    );
    if (res.changes > 0) {
      await syncProductStock(productId);
      return candidate.code;
    }
  }
  return null;
}

export async function issueLicenseForOrder({ order, product, durationDaysOverride = null, codeOverride = null }) {
  const days = durationDaysOverride ?? product?.license_duration_days ?? 30;
  const now = nowIso();
  const expires = new Date(Date.now() + Math.max(1, days) * 86400_000).toISOString();
  let code = codeOverride;
  if (!code && product) {
    code = await claimPoolCode({ productId: product.id, orderId: order.id, userId: order.user_id, usedBy: order.provider === 'admin_gift' ? 'admin_gift' : 'purchase' });
  }
  if (!code) code = licenseCode();
  for (let i = 0; i < 5; i += 1) {
    const clash = await get('SELECT id FROM licenses WHERE code = ?', [code]);
    const poolClash = await get('SELECT id FROM code_pool WHERE code = ? AND status = ?', [code, 'available']);
    if (!clash && !poolClash) break;
    code = licenseCode();
  }
  const license = {
    id: uid('lic'),
    code,
    product_id: order.product_id,
    user_id: order.user_id,
    order_id: order.id,
    created_at: now,
    expires_at: expires,
    status: 'active',
    machine_id: null,
    max_activations: product?.max_activations ?? 1,
    activations_count: 0,
    last_validated_at: null,
    revoked_at: null,
    revoked_reason: null,
  };
  await insert('licenses', license);
  await insert('license_events', {
    id: uid('lev'),
    license_id: license.id,
    type: 'created',
    detail: `Licence générée pour la commande ${order.ref} (${product?.name || 'produit'})`,
    machine_id: null,
    ip: null,
    created_at: now,
  });
  return license;
}

export async function getCategories() {
  return (await getSetting('shop_categories', DEFAULT_CATEGORIES)) || DEFAULT_CATEGORIES;
}

export async function fingerprintCounts() {
  const [u, t, l, o] = await Promise.all([
    get('SELECT COUNT(*) AS n FROM users'),
    get('SELECT COUNT(*) AS n FROM tickets'),
    get('SELECT COUNT(*) AS n FROM licenses'),
    get('SELECT COUNT(*) AS n FROM orders'),
  ]);
  return { users: Number(u?.n || 0), tickets: Number(t?.n || 0), licenses: Number(l?.n || 0), orders: Number(o?.n || 0) };
}

export async function ensureSessionsClean() {
  await run('DELETE FROM sessions WHERE expires_at < ?', [nowIso()]);
}
