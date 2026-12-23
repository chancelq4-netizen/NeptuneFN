import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtDateTime, fmtRelative } from '../../lib/format';
import { Empty, ErrorBanner, Modal, Spinner, StatusBadge, useToast } from '../../lib/ui';

type ApiKey = {
  id: string;
  label?: string;
  prefix: string;
  masked: string;
  status: string;
  createdAt: string;
  createdBy?: string;
  lastUsedAt?: string | null;
  requestCount: number;
  revealed: boolean;
  revokedAt?: string | null;
  expiresAt?: string | null;
  rotatedFrom?: string | null;
};

type Settings = {
  publicBaseUrl?: string | null;
  rateLimitPerMinute?: number;
  defaultMaxActivations?: number;
  allowRevokeFromApi?: boolean;
};

type Bundle = {
  keys: ApiKey[];
  baseUrl: string;
  documentationUrl?: string;
  stats: { totalCalls: number; calls24h: number };
  settings: Settings;
  canRevealAny?: boolean;
};

const ENDPOINTS = [
  { method: 'POST', path: '/v1/licenses/validate', desc: 'Vérifie la validité d’une licence (lecture seule).' },
  { method: 'POST', path: '/v1/licenses/activate', desc: 'Active une licence et l’associe à une machine.' },
  { method: 'POST', path: '/v1/licenses/deactivate', desc: 'Désactive l’association machine.' },
  { method: 'GET', path: '/v1/licenses/status', desc: 'Statut détaillé d’une licence.' },
  { method: 'POST', path: '/v1/licenses/revoke', desc: 'Révoque une licence (si autorisé).' },
];

export default function AdminApi() {
  const toast = useToast();
  const [data, setData] = useState<Bundle | null>(null);
  const [calls, setCalls] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [secretModal, setSecretModal] = useState<{ title: string; secret: string; prefix?: string; note?: string } | null>(null);
  const [createLabel, setCreateLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [rotateTarget, setRotateTarget] = useState<ApiKey | null>(null);
  const [grace, setGrace] = useState(60);
  const [form, setForm] = useState<Settings>({});

  const load = useCallback(() => {
    api<Bundle>('/admin/api/keys')
      .then((d) => {
        setData(d);
        setForm(d.settings || {});
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
    api<{ calls: any[] }>('/admin/api/calls?limit=100')
      .then((d) => setCalls(d.calls || []))
      .catch(() => setCalls([]));
  }, []);

  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast.push(msg, 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const create = async () => {
    setBusy(true);
    try {
      const res = await mut<{ key: ApiKey; secret: string; revealOnce: boolean }>('POST', '/admin/api/keys', { label: createLabel.trim() || 'Clé API' });
      setCreateLabel('');
      setSecretModal({
        title: `Nouvelle clé API — ${res.key.label || res.key.prefix}`,
        secret: res.secret,
        prefix: res.key.prefix,
        note: 'Affichée une seule fois : copiez-la maintenant et stockez-la dans votre gestionnaire de secrets. Le backend ne conserve que son empreinte chiffrée.',
      });
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (k: ApiKey) => {
    try {
      const res = await mut<{ key: ApiKey; secret: string }>('POST', `/admin/api/keys/${k.id}/reveal`);
      if (res.secret) setSecretModal({ title: `Clé révélée — ${k.label || k.prefix}`, secret: res.secret, prefix: k.prefix });
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const rotate = async () => {
    const target = rotateTarget;
    if (!target) return;
    setRotateTarget(null);
    try {
      const res = await mut<{ key: ApiKey; secret: string; previousKeyExpiresAt?: string }>('POST', `/admin/api/keys/${target.id}/rotate`, { graceMinutes: grace });
      setSecretModal({
        title: `Clé renouvelée — ${target.label || target.prefix}`,
        secret: res.secret,
        prefix: res.key.prefix,
        note: res.previousKeyExpiresAt ? `L’ancienne clé reste valide jusqu’au ${fmtDateTime(res.previousKeyExpiresAt)} pour laisser le temps aux applications de se mettre à jour.` : 'L’ancienne clé est invalidée immédiatement.',
      });
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const saveSettings = () =>
    run(
      () =>
        mut('PUT', '/admin/settings/api', {
          publicBaseUrl: form.publicBaseUrl || '',
          rateLimitPerMinute: Number(form.rateLimitPerMinute) || 120,
          defaultMaxActivations: Number(form.defaultMaxActivations) || 1,
          allowRevokeFromApi: Boolean(form.allowRevokeFromApi),
        }),
      'Paramètres API enregistrés.',
    );

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toast.push('Copié.', 'ok'), () => toast.push('Copie impossible.', 'err'));

  if (error) return <ErrorBanner message={error} />;
  if (!data) return <Spinner />;

  const activeKeys = data.keys.filter((k) => k.status === 'active');

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>API Management</h1>
          <p className="muted small">Espace réservé à l’Owner : clés privées, statistiques, documentation et historique des appels.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link to="/developers" className="btn sm ghost">
            Documentation
          </Link>
          <button className="btn sm" onClick={load}>
            Rafraîchir
          </button>
        </div>
      </div>

      <div className="grid cols-3">
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Base URL publique</span>
          <code className="api-url">{data.baseUrl}</code>
          <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => copy(data.baseUrl)}>
            Copier
          </button>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Requêtes API</span>
          <b style={{ fontSize: 26 }}>{data.stats.totalCalls}</b>
          <span className="small muted">{data.stats.calls24h} sur les dernières 24 h</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Clés actives</span>
          <b style={{ fontSize: 26 }}>{activeKeys.length}</b>
          <span className="small muted">{data.keys.length} clé(s) au total</span>
        </div>
      </div>

      {activeKeys.length === 0 && (
        <div className="banner warn small">Aucune clé active : l’API publique est inutilisable. Générez une clé ci-dessous.</div>
      )}

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18 }}>Générer une clé API</h2>
        <div className="row wrap" style={{ gap: 8 }}>
          <input className="input" style={{ maxWidth: 320 }} placeholder="Libellé (ex. Neptune FN Desktop)" value={createLabel} onChange={(e) => setCreateLabel(e.target.value)} />
          <button className="btn primary" disabled={busy} onClick={create}>
            {busy ? 'Génération…' : 'Générer une nouvelle clé'}
          </button>
        </div>
        <p className="small muted">La clé secrète est affichée une seule fois. Elle est stockée chiffrée côté serveur et n’apparaît jamais dans le code frontend.</p>
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Clé (masquée)</th>
              <th>Libellé</th>
              <th>Statut</th>
              <th>Créée</th>
              <th>Dernière utilisation</th>
              <th>Requêtes</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.keys.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <Empty>Aucune clé API. Générez la première clé Owner.</Empty>
                </td>
              </tr>
            )}
            {data.keys.map((k) => (
              <tr key={k.id}>
                <td>
                  <code className="small">{k.masked}</code>
                  {k.rotatedFrom && <div className="small muted">rotation de {k.rotatedFrom}</div>}
                </td>
                <td>{k.label || '—'}</td>
                <td>
                  <StatusBadge status={k.status} />
                  {k.expiresAt && k.status === 'active' && <div className="small muted">expire {fmtDateTime(k.expiresAt)}</div>}
                </td>
                <td className="small muted">{fmtDateTime(k.createdAt)}</td>
                <td className="small muted">{k.lastUsedAt ? fmtRelative(k.lastUsedAt) : 'jamais'}</td>
                <td>{k.requestCount}</td>
                <td>
                  <div className="row wrap" style={{ gap: 4 }}>
                    {!k.revealed && k.status === 'active' && (
                      <button className="btn sm ghost" onClick={() => reveal(k)}>
                        Révéler (1×)
                      </button>
                    )}
                    {k.status === 'active' && (
                      <>
                        <button className="btn sm ghost" onClick={() => { setRotateTarget(k); setGrace(60); }}>
                          Renouveler
                        </button>
                        <button
                          className="btn sm danger"
                          onClick={() => {
                            if (!window.confirm(`Révoquer la clé « ${k.label || k.prefix} » ? Les applications qui l’utilisent cesseront de fonctionner immédiatement.`)) return;
                            const id = k.id;
                            mut<{ warning?: string | null }>('POST', `/admin/api/keys/${id}/revoke`)
                              .then((r) => {
                                toast.push(r.warning || 'Clé révoquée.', r.warning ? 'info' : 'ok');
                                load();
                              })
                              .catch((err) => toast.push(errorMessage(err), 'err'));
                          }}
                        >
                          Révoquer
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid cols-2">
        <div className="card stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 18 }}>Endpoints disponibles</h2>
          <div className="stack" style={{ gap: 6 }}>
            {ENDPOINTS.map((e) => (
              <div key={e.path} className="row wrap" style={{ gap: 8, alignItems: 'baseline' }}>
                <span className={`badge ${e.method === 'GET' ? 'ice' : 'good'}`}>{e.method}</span>
                <code className="small">{e.path}</code>
                <span className="small muted">{e.desc}</span>
              </div>
            ))}
          </div>
          <p className="small muted">
            Authentification : en-tête <code>x-api-key</code>. Documentation complète sur la page{' '}
            <Link to="/developers">Developer API</Link>.
          </p>
        </div>

        <div className="card stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 18 }}>Paramètres API</h2>
          <label className="field">
            <span>URL publique de base (vide = détection automatique)</span>
            <input className="input" value={form.publicBaseUrl || ''} onChange={(e) => setForm({ ...form, publicBaseUrl: e.target.value })} placeholder="https://api.neptunefn.com" />
          </label>
          <div className="grid cols-2">
            <label className="field">
              <span>Limite requêtes / minute</span>
              <input className="input" type="number" min={10} max={5000} value={form.rateLimitPerMinute ?? 120} onChange={(e) => setForm({ ...form, rateLimitPerMinute: Number(e.target.value) || 120 })} />
            </label>
            <label className="field">
              <span>Activations max par défaut</span>
              <input className="input" type="number" min={1} max={20} value={form.defaultMaxActivations ?? 1} onChange={(e) => setForm({ ...form, defaultMaxActivations: Number(e.target.value) || 1 })} />
            </label>
          </div>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={Boolean(form.allowRevokeFromApi)} onChange={(e) => setForm({ ...form, allowRevokeFromApi: e.target.checked })} />
            Autoriser POST /licenses/revoke depuis l’API publique
          </label>
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={saveSettings}>
            Enregistrer
          </button>
        </div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18 }}>Historique des appels</h2>
        {calls.length === 0 ? (
          <Empty>Aucun appel enregistré pour le moment.</Empty>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 420, overflow: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Méthode</th>
                  <th>Endpoint</th>
                  <th>Statut</th>
                  <th>IP</th>
                  <th>Clé</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((c, i) => (
                  <tr key={c.id || i}>
                    <td className="small muted">{fmtDateTime(c.created_at || c.createdAt)}</td>
                    <td>
                      <span className="badge">{c.method}</span>
                    </td>
                    <td>
                      <code className="small">{c.endpoint || c.path}</code>
                    </td>
                    <td>
                      <span className={`badge ${Number(c.status_code ?? c.statusCode) >= 400 ? 'bad' : 'good'}`}>{c.status_code ?? c.statusCode ?? '—'}</span>
                    </td>
                    <td className="small muted">{c.ip || '—'}</td>
                    <td className="small muted">{c.key_id || c.keyId || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {secretModal && (
        <Modal title={secretModal.title} onClose={() => setSecretModal(null)} wide>
          <div className="stack" style={{ gap: 12 }}>
            <div className="banner warn small">
              Clé secrète affichée <b>une seule fois</b>. {secretModal.note || 'Copiez-la maintenant et conservez-la en lieu sûr.'}
            </div>
            <div className="secret-box">
              <code>{secretModal.secret}</code>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <button
                className="btn primary"
                onClick={() => {
                  navigator.clipboard?.writeText(secretModal.secret).then(() => toast.push('Clé copiée.', 'ok'), () => toast.push('Copie impossible.', 'err'));
                }}
              >
                Copier la clé
              </button>
              <button className="btn ghost" onClick={() => setSecretModal(null)}>
                J’ai sauvegardé, fermer
              </button>
            </div>
            <div className="stack small muted" style={{ gap: 4 }}>
              <span>Exemple d’appel :</span>
              <code className="small">
                curl -X POST {data.baseUrl}/licenses/validate -H "x-api-key: {secretModal.secret}" -H "Content-Type: application/json" -d '{'{'}"code":"NEPTUNE-FN-XXXX-XXXX-XXXX" {'}'}'
              </code>
            </div>
          </div>
        </Modal>
      )}

      {rotateTarget && (
        <Modal title={`Renouveler la clé — ${rotateTarget.label || rotateTarget.prefix}`} onClose={() => setRotateTarget(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <p className="small muted">Une nouvelle clé est générée immédiatement. L’ancienne clé reste valide pendant la période de grâce choisie pour ne pas interrompre les applications existantes.</p>
            <label className="field">
              <span>Période de grâce (minutes)</span>
              <input className="input" type="number" min={0} max={10080} value={grace} onChange={(e) => setGrace(Number(e.target.value) || 0)} />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setRotateTarget(null)}>
                Annuler
              </button>
              <button className="btn primary" onClick={rotate}>
                Renouveler la clé
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
