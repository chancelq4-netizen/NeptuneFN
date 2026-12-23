import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { Empty, ErrorBanner, Spinner, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type Site = {
  shopName?: string;
  tagline?: string;
  discordInvite?: string;
  currency?: string;
  supportEmail?: string;
  legalNotice?: string;
};

type ApiSettings = { simulatedPayments?: boolean; rateLimitPerMinute?: number; publicBaseUrl?: string };

type Bundle = {
  site?: Site;
  categories?: { id: string; label: string; description?: string }[];
  apiSettings?: ApiSettings;
  maintenance?: { enabled: boolean; message?: string; until?: string | null };
  integrations?: {
    stripe?: { configured?: boolean; publishableKey?: boolean; webhookSecret?: boolean; mode?: string };
    discord?: { oauthConfigured?: boolean; webhookConfigured?: boolean; redirectUri?: string };
    simulatedPayments?: boolean;
    databasePersistent?: boolean;
  };
  owner?: { email?: string; setupAvailable?: boolean; webhookCalls24h?: number };
  permissions?: { canManageSensitive?: boolean; canManageMaintenance?: boolean };
};

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD'];

export default function AdminSettings() {
  const { can, refresh } = useAuth();
  const toast = useToast();
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [site, setSite] = useState<Site>({});
  const [apiSet, setApiSet] = useState<ApiSettings>({});
  const [error, setError] = useState<string | null>(null);
  const [savingSite, setSavingSite] = useState(false);
  const [savingApi, setSavingApi] = useState(false);
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);

  const load = () => {
    api<Bundle>('/admin/settings')
      .then((d) => {
        setBundle(d);
        setSite(d.site || {});
        setApiSet(d.apiSettings || {});
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  };

  useEffect(load, []);

  const canSensitive = bundle?.permissions?.canManageSensitive ?? can('settings.manage');

  const saveSite = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSite(true);
    try {
      await mut('PUT', '/admin/settings/site', site);
      toast.push('Paramètres du site enregistrés.', 'ok');
      load();
      refresh();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setSavingSite(false);
    }
  };

  const saveApiSet = async (e: FormEvent) => {
    e.preventDefault();
    setSavingApi(true);
    try {
      await mut('PUT', '/admin/settings/api', apiSet);
      toast.push('Paramètres API enregistrés.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setSavingApi(false);
    }
  };

  const generateSetup = async () => {
    if (!window.confirm('Générer un nouveau jeton de configuration Owner ? Un jeton précédent non utilisé sera remplacé. Le jeton sera affiché une seule fois.')) return;
    setTokenBusy(true);
    try {
      const res: any = await mut('POST', '/admin/settings/owner-setup-token', { confirm: true });
      const token = res?.token || res?.setupToken || res?.value || null;
      setSetupToken(token);
      if (token) {
        toast.push('Jeton de configuration généré.', 'ok');
        load();
      } else {
        toast.push('Jeton généré (non renvoyé par le serveur).', 'warn');
      }
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setTokenBusy(false);
    }
  };

  if (error) return <ErrorBanner message={error} />;
  if (!bundle) return <Spinner />;

  const integ = bundle.integrations || {};
  const owner = bundle.owner || {};
  const setupUrl = `${window.location.origin}/owner-setup`;

  const Status = ({ ok, label, detail }: { ok?: boolean; label: string; detail?: string }) => (
    <div className="card row between wrap" style={{ gap: 8 }}>
      <div className="stack" style={{ gap: 2 }}>
        <b>{label}</b>
        {detail && <span className="small muted">{detail}</span>}
      </div>
      <span className={`badge ${ok ? 'good' : 'warn'}`}>{ok ? 'Configuré' : 'Non configuré'}</span>
    </div>
  );

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 style={{ fontSize: 24 }}>Settings</h1>
        <p className="muted small">Paramètres du site, intégrations, paiements et configuration Owner.</p>
      </div>

      <form className="card stack" style={{ gap: 12 }} onSubmit={saveSite}>
        <h2 style={{ fontSize: 18 }}>Identité du site</h2>
        {!canSensitive && <div className="banner warn small">Votre rôle permet de consulter ces paramètres mais pas de les modifier.</div>}
        <div className="grid cols-2">
          <label className="field">
            <span>Nom de la boutique</span>
            <input className="input" disabled={!canSensitive} maxLength={80} value={site.shopName || ''} onChange={(e) => setSite({ ...site, shopName: e.target.value })} />
          </label>
          <label className="field">
            <span>Devise</span>
            <select className="select" disabled={!canSensitive} value={site.currency || 'EUR'} onChange={(e) => setSite({ ...site, currency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Accroche (tagline)</span>
          <input className="input" disabled={!canSensitive} maxLength={160} value={site.tagline || ''} onChange={(e) => setSite({ ...site, tagline: e.target.value })} />
        </label>
        <div className="grid cols-2">
          <label className="field">
            <span>Invitation Discord</span>
            <input className="input" disabled={!canSensitive} value={site.discordInvite || ''} onChange={(e) => setSite({ ...site, discordInvite: e.target.value })} placeholder="https://discord.gg/…" />
          </label>
          <label className="field">
            <span>Email de support</span>
            <input className="input" type="email" disabled={!canSensitive} value={site.supportEmail || ''} onChange={(e) => setSite({ ...site, supportEmail: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>Mention légale (pied de page)</span>
          <textarea className="textarea" rows={3} maxLength={500} disabled={!canSensitive} value={site.legalNotice || ''} onChange={(e) => setSite({ ...site, legalNotice: e.target.value })} />
        </label>
        {canSensitive && (
          <button type="submit" className="btn primary" disabled={savingSite} style={{ alignSelf: 'flex-start' }}>
            {savingSite ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        )}
      </form>

      <form className="card stack" style={{ gap: 12 }} onSubmit={saveApiSet}>
        <h2 style={{ fontSize: 18 }}>Paramètres API & paiements</h2>
        {!canSensitive && <div className="banner warn small">Modification réservée aux Owners.</div>}
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" disabled={!canSensitive} checked={Boolean(apiSet.simulatedPayments)} onChange={(e) => setApiSet({ ...apiSet, simulatedPayments: e.target.checked })} />
          Mode paiement simulé (sans Stripe) — à désactiver en production
        </label>
        <div className="grid cols-2">
          <label className="field">
            <span>Limite API par minute (par clé)</span>
            <input
              className="input"
              type="number"
              min={10}
              max={10000}
              disabled={!canSensitive}
              value={apiSet.rateLimitPerMinute ?? 120}
              onChange={(e) => setApiSet({ ...apiSet, rateLimitPerMinute: Number(e.target.value) || 120 })}
            />
          </label>
          <label className="field">
            <span>URL publique de l’API (affichage documentation)</span>
            <input className="input" disabled={!canSensitive} value={apiSet.publicBaseUrl || `${window.location.origin}/v1`} onChange={(e) => setApiSet({ ...apiSet, publicBaseUrl: e.target.value })} />
          </label>
        </div>
        {canSensitive && (
          <button type="submit" className="btn primary" disabled={savingApi} style={{ alignSelf: 'flex-start' }}>
            {savingApi ? 'Enregistrement…' : 'Enregistrer les paramètres API'}
          </button>
        )}
      </form>

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18 }}>Intégrations & environnement</h2>
        <div className="grid cols-2">
          <Status ok={integ.stripe?.configured} label="Stripe (checkout & webhook)" detail={integ.stripe?.configured ? `Clé publiable ${integ.stripe?.publishableKey ? 'présente' : 'absente'} · webhook ${integ.stripe?.webhookSecret ? 'secret configuré' : 'secret absent'}` : 'STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET manquants'} />
          <Status ok={integ.discord?.oauthConfigured} label="Discord OAuth2" detail={integ.discord?.oauthConfigured ? integ.discord?.redirectUri || undefined : 'DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET manquants'} />
          <Status ok={integ.discord?.webhookConfigured} label="Webhook Discord (notifications staff)" detail={integ.discord?.webhookConfigured ? 'DISCORD_WEBHOOK_URL présent' : 'DISCORD_WEBHOOK_URL manquant (facultatif)'} />
          <Status ok={!integ.simulatedPayments} label="Paiements réels" detail={integ.simulatedPayments ? 'Mode simulé actif — les commandes ne sont pas réellement débitées' : 'Stripe actif pour le checkout'} />
        </div>
        <div className="banner small">
          Les secrets sont stockés uniquement dans les variables d’environnement de l’hébergement (Settings → Environment variables) : <code>STRIPE_SECRET_KEY</code>,{' '}
          <code>STRIPE_WEBHOOK_SECRET</code>, <code>STRIPE_PUBLISHABLE_KEY</code>, <code>DISCORD_CLIENT_ID</code>, <code>DISCORD_CLIENT_SECRET</code>,{' '}
          <code>DISCORD_REDIRECT_URI</code>, <code>DISCORD_WEBHOOK_URL</code>, <code>OWNER_EMAIL</code>, <code>OWNER_SETUP_TOKEN</code>.
        </div>
      </div>

      <div className="card stack" style={{ gap: 12 }}>
        <h2 style={{ fontSize: 18 }}>Configuration Owner</h2>
        <div className="stack small" style={{ gap: 4 }}>
          <span>
            Email Owner configuré : <b>{owner.email || 'OWNER_EMAIL non défini'}</b>
          </span>
          <span>
            Appels webhook Stripe (24 h) : <b>{owner.webhookCalls24h ?? 0}</b>
          </span>
        </div>
        {owner.setupAvailable ? (
          <div className="banner warn small">
            Aucun Owner n’est encore attaché à la plateforme. Générez un jeton de configuration et ouvrez <code>{setupUrl}</code> en étant connecté avec le compte
            Discord dont l’email correspond à OWNER_EMAIL.
          </div>
        ) : (
          <div className="banner small">L’Owner est déjà configuré. Un nouveau jeton permet de rattacher un compte Owner de secours.</div>
        )}
        {canSensitive ? (
          <>
            <button className="btn" disabled={tokenBusy} onClick={generateSetup} style={{ alignSelf: 'flex-start' }}>
              {tokenBusy ? 'Génération…' : 'Générer un jeton de configuration Owner'}
            </button>
            {setupToken && (
              <div className="stack" style={{ gap: 6 }}>
                <div className="banner warn small">Copiez ce jeton maintenant : il ne sera plus jamais affiché.</div>
                <div className="row wrap" style={{ gap: 8 }}>
                  <code className="secret-box">{setupToken}</code>
                  <button
                    className="btn sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(setupToken).then(() => toast.push('Jeton copié.', 'ok')).catch(() => toast.push('Copie impossible.', 'err'));
                    }}
                  >
                    Copier
                  </button>
                </div>
                <span className="small muted">
                  Utilisation : <code>{setupUrl}?token=…</code> (ou coller le jeton dans le champ prévu).
                </span>
              </div>
            )}
          </>
        ) : (
          <Empty>La génération de jeton est réservée aux Owners.</Empty>
        )}
      </div>
    </div>
  );
}
