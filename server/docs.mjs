// Documentation publique de l'API NEPTUNE FN (source unique pour la page DEVELOPER API et /api/docs).
export const API_VERSION = 'v1';

export function apiDocs(baseUrl) {
  const base = `${baseUrl}/v1`;
  return {
    title: 'NEPTUNE FN — API publique de licences',
    version: API_VERSION,
    baseUrl: base,
    authentication: {
      type: 'API key (Bearer)',
      headers: ['Authorization: Bearer <NEPTUNE_API_KEY>', 'X-API-Key: <NEPTUNE_API_KEY> (alternative)'],
      note:
        "La clé est générée côté serveur et affichée une seule fois à l'Owner. Elle n'est jamais exposée au frontend public. Toutes les requêtes doivent être envoyées côté serveur de votre application.",
    },
    rateLimits: {
      perKeyPerMinute: 120,
      perIpPerMinute: 240,
      failedAttemptWindow: '10 tentatives échouées / 5 minutes / licence → blocage temporaire',
      headers: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
    },
    licenseFormat: 'NEPTUNE-FN-XXXX-XXXX-XXXX',
    endpoints: [
      {
        method: 'POST',
        path: '/licenses/validate',
        title: 'Valider une licence',
        description: "Vérifie qu'une licence existe, est active et non expirée. Ne consomme pas d'activation.",
        body: { license_key: 'NEPTUNE-FN-XXXX-XXXX-XXXX', machine_id: 'optional-machine-id' },
        response: {
          valid: true,
          status: 'active',
          license: {
            code: 'NEPTUNE-FN-XXXX-XXXX-XXXX',
            product_id: 'prd_…',
            product_slug: 'neptune-overlay',
            expires_at: '2026-12-31T23:59:59.000Z',
            max_activations: 1,
            activations: 0,
          },
        },
      },
      {
        method: 'POST',
        path: '/licenses/activate',
        title: 'Activer une licence sur une machine',
        description: 'Réserve un emplacement d’activation pour la machine fournie. Idempotent pour la même machine.',
        body: { license_key: 'NEPTUNE-FN-XXXX-XXXX-XXXX', machine_id: 'machine-fingerprint' },
        response: {
          valid: true,
          status: 'active',
          activated: true,
          already_activated: false,
          activation: { machine_id: 'machine-fingerprint', activations: 1, max_activations: 1 },
        },
      },
      {
        method: 'POST',
        path: '/licenses/deactivate',
        title: 'Désactiver une licence',
        description: 'Libère l’activation de la machine indiquée (ou toutes les activations si machine_id est omis).',
        body: { license_key: 'NEPTUNE-FN-XXXX-XXXX-XXXX', machine_id: 'machine-fingerprint' },
        response: { valid: true, status: 'active', released: 1, activations: 0 },
      },
      {
        method: 'GET',
        path: '/licenses/status',
        title: 'Statut d’une licence',
        description: 'Renvoie l’état courant de la licence, ses dates, son produit et ses activations.',
        query: { license_key: 'NEPTUNE-FN-XXXX-XXXX-XXXX' },
        response: {
          valid: true,
          status: 'active',
          license: { code: 'NEPTUNE-FN-XXXX-XXXX-XXXX', expires_at: '2026-12-31T23:59:59.000Z', activations: 1, max_activations: 1 },
        },
      },
      {
        method: 'POST',
        path: '/licenses/revoke',
        title: 'Révoquer une licence',
        description: 'Révoque définitivement une licence (libère ses activations).',
        body: { license_key: 'NEPTUNE-FN-XXXX-XXXX-XXXX', reason: 'Remboursement' },
        response: { valid: true, status: 'revoked' },
      },
    ],
    errors: [
      { status: 400, code: 'invalid_request', message: 'Paramètre requis manquant ou mal formé.' },
      { status: 401, code: 'missing_api_key', message: 'En-tête Authorization ou X-API-Key absent.' },
      { status: 401, code: 'invalid_api_key', message: 'Clé API inconnue, révoquée ou expirée.' },
      { status: 403, code: 'license_revoked', message: 'Licence révoquée.' },
      { status: 403, code: 'license_expired', message: 'Licence expirée.' },
      { status: 403, code: 'machine_mismatch', message: 'Machine non autorisée pour cette licence.' },
      { status: 404, code: 'license_not_found', message: 'Code de licence inconnu.' },
      { status: 409, code: 'activation_limit_reached', message: 'Nombre maximal d’activations atteint.' },
      { status: 409, code: 'not_activated', message: 'Aucune activation active à désactiver.' },
      { status: 429, code: 'rate_limited', message: 'Limite de requêtes atteinte.' },
      { status: 429, code: 'too_many_failed_attempts', message: 'Trop de tentatives échouées, réessayez plus tard.' },
      { status: 500, code: 'internal_error', message: 'Erreur interne.' },
    ],
    examples: {
      curl: `curl -X POST "${base}/licenses/validate" \\
  -H "Authorization: Bearer $NEPTUNE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"license_key":"NEPTUNE-FN-XXXX-XXXX-XXXX","machine_id":"pc-001"}'`,
      javascript: `const res = await fetch("${base}/licenses/activate", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.NEPTUNE_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ license_key: code, machine_id: machineId }),
});
const data = await res.json();
if (!res.ok || !data.valid) throw new Error(data.error?.message || "Licence invalide");`,
      python: `import os, requests

r = requests.post(
    "${base}/licenses/validate",
    headers={"Authorization": f"Bearer {os.environ['NEPTUNE_API_KEY']}"},
    json={"license_key": code, "machine_id": machine_id},
    timeout=10,
)
print(r.json())`,
    },
  };
}
