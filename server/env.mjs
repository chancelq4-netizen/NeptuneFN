// Configuration centrale — toutes les valeurs sensibles restent côté serveur.
const bool = (v, fallback = false) => {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
};

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  dataDir: process.env.DATA_DIR || 'data',

  ownerEmail: (process.env.OWNER_EMAIL || 'quentin.chancel@icloud.com').toLowerCase(),
  ownerPassword: process.env.OWNER_PASSWORD || '',
  ownerSetupToken: process.env.OWNER_SETUP_TOKEN || '',

  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',

  discordClientId: process.env.DISCORD_CLIENT_ID || '',
  discordClientSecret: process.env.DISCORD_CLIENT_SECRET || '',
  discordRedirectUri: process.env.DISCORD_REDIRECT_URI || '',
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || '',

  publicUrl: (process.env.PUBLIC_APP_URL || '').replace(/\/$/, ''),
  appSecret: process.env.APP_SECRET || '',
  // Sécurité : jamais de livraison de code sans paiement réel sauf activation explicite (tests/dev).
  allowSimulatedPayments: bool(process.env.ALLOW_SIMULATED_PAYMENTS, false),
};

export const stripeEnabled = () => Boolean(env.stripeSecretKey);
export const discordEnabled = () => Boolean(env.discordClientId && env.discordClientSecret);
export const simulatedPaymentsEnabled = () => !stripeEnabled() && env.allowSimulatedPayments;

export function stripeFlags() {
  return {
    enabled: stripeEnabled(),
    publishableKey: env.stripePublishableKey || null,
    webhookConfigured: Boolean(env.stripeWebhookSecret),
    simulated: simulatedPaymentsEnabled(),
  };
}

export function discordFlags() {
  return {
    enabled: discordEnabled(),
    redirectUri: env.discordRedirectUri || null,
    webhook: Boolean(env.discordWebhookUrl),
  };
}
