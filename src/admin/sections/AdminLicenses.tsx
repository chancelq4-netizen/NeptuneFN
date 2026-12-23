import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtDate, fmtDateTime, STATUS_LABELS } from '../../lib/format';
import { Empty, ErrorBanner, Modal, Spinner, StatusBadge, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type License = {
  id: string;
  code: string;
  productId: string;
  productName?: string;
  userId?: string;
  userName?: string;
  discordId?: string;
  orderId?: string | null;
  orderRef?: string | null;
  createdAt: string;
  expiresAt?: string | null;
  status: string;
  storedStatus?: string;
  machineId?: string | null;
  maxActivations: number;
  activationsCount: number;
  lastValidatedAt?: string | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
};

export default function AdminLicenses() {
  const { can } = useAuth();
  const toast = useToast();
  const [licenses, setLicenses] = useState<License[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [historyOf, setHistoryOf] = useState<License | null>(null);
  const [history, setHistory] = useState<any[] | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<License | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [extendTarget, setExtendTarget] = useState<License | null>(null);
  const [extendDays, setExtendDays] = useState(30);

  const load = useCallback(
    (s = search) => {
      api<{ licenses: License[] }>(`/admin/licenses${s.trim() ? `?search=${encodeURIComponent(s.trim())}` : ''}`)
        .then((d) => {
          setLicenses(d.licenses || []);
          setError(null);
        })
        .catch((err) => setError(errorMessage(err)));
    },
    [search],
  );

  useEffect(() => {
    const t = setTimeout(() => load(search), 250);
    return () => clearTimeout(t);
  }, [search, load]);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast.push(msg, 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const openHistory = async (lic: License) => {
    setHistoryOf(lic);
    setHistory(null);
    try {
      const d = await api<{ history: any[] }>(`/admin/licenses/${lic.id}/history`);
      setHistory(d.history || []);
    } catch (err) {
      toast.push(errorMessage(err), 'err');
      setHistory([]);
    }
  };

  const copy = (code: string) => navigator.clipboard?.writeText(code).then(() => toast.push('Code copié.', 'ok'));

  const canRevoke = can('licenses.revoke');
  const canManage = can('licenses.manage');

  const rows = (licenses || []).filter((l) => !statusFilter || l.status === statusFilter);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Licences</h1>
          <p className="muted small">Toutes les licences générées par la boutique et l’API.</p>
        </div>
        <button className="btn sm" onClick={() => load(search)}>
          Rafraîchir
        </button>
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" style={{ maxWidth: 300 }} placeholder="Rechercher (code, client, Discord…)" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="select" style={{ maxWidth: 170 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Tous les statuts</option>
          {['active', 'expired', 'revoked'].map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s] || s}
            </option>
          ))}
        </select>
      </div>

      <ErrorBanner message={error} />

      {!licenses ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty>Aucune licence trouvée.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Produit</th>
                <th>Client</th>
                <th>Statut</th>
                <th>Expiration</th>
                <th>Activations</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}>
                  <td>
                    <code className="license-code sm">{l.code}</code>
                    <div>
                      <button className="btn sm ghost" onClick={() => copy(l.code)}>
                        Copier
                      </button>
                    </div>
                  </td>
                  <td>
                    {l.productName || '—'}
                    {l.orderRef ? <div className="small muted">{l.orderRef}</div> : null}
                  </td>
                  <td>
                    {l.userName || '—'}
                    <div className="small muted">{l.discordId || ''}</div>
                  </td>
                  <td>
                    <StatusBadge status={l.status} />
                    {l.revokedReason && <div className="small muted">{l.revokedReason}</div>}
                  </td>
                  <td className="small">{l.expiresAt ? fmtDate(l.expiresAt) : 'À vie'}</td>
                  <td className="small">
                    {l.activationsCount}/{l.maxActivations}
                    {l.machineId ? <div className="small muted">machine {l.machineId}</div> : null}
                  </td>
                  <td>
                    <div className="row wrap" style={{ gap: 4 }}>
                      <button className="btn sm ghost" onClick={() => openHistory(l)}>
                        Historique
                      </button>
                      {canManage && l.status === 'active' && (
                        <>
                          <button className="btn sm ghost" onClick={() => { setExtendTarget(l); setExtendDays(30); }}>
                            Prolonger
                          </button>
                          <button className="btn sm ghost" onClick={() => run(() => mut('POST', `/admin/licenses/${l.id}/reset-activations`), 'Activations réinitialisées.')}>
                            Reset activations
                          </button>
                        </>
                      )}
                      {canRevoke && l.status !== 'revoked' && (
                        <button className="btn sm danger" onClick={() => { setRevokeTarget(l); setRevokeReason(''); }}>
                          Révoquer
                        </button>
                      )}
                      {canManage && l.status === 'revoked' && (
                        <button className="btn sm" onClick={() => run(() => mut('POST', `/admin/licenses/${l.id}/restore`), 'Licence restaurée.')}>
                          Restaurer
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {historyOf && (
        <Modal title={`Historique — ${historyOf.code}`} onClose={() => setHistoryOf(null)} wide>
          {!history ? (
            <Spinner />
          ) : history.length === 0 ? (
            <Empty>Aucun événement.</Empty>
          ) : (
            <div className="table-wrap" style={{ maxHeight: 420, overflow: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Événement</th>
                    <th>Détail</th>
                    <th>Machine</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h, i) => (
                    <tr key={h.id || i}>
                      <td className="small muted">{fmtDateTime(h.created_at)}</td>
                      <td>
                        <span className="badge">{h.type || h.action}</span>
                      </td>
                      <td className="small">{h.detail || h.reason || '—'}</td>
                      <td className="small muted">{h.machine_id || '—'}</td>
                      <td className="small muted">{h.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}

      {revokeTarget && (
        <Modal title={`Révoquer ${revokeTarget.code}`} onClose={() => setRevokeTarget(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <p className="small muted">La révocation est immédiate : les applications externes recevront une licence invalide. Action journalisée.</p>
            <label className="field">
              <span>Motif</span>
              <input className="input" value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} placeholder="Remboursement, fraude, demande client…" />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setRevokeTarget(null)}>
                Annuler
              </button>
              <button
                className="btn danger"
                disabled={revokeReason.trim().length < 3}
                onClick={() => {
                  const target = revokeTarget;
                  setRevokeTarget(null);
                  run(() => mut('POST', `/admin/licenses/${target.id}/revoke`, { reason: revokeReason.trim() }), 'Licence révoquée.');
                }}
              >
                Confirmer la révocation
              </button>
            </div>
          </div>
        </Modal>
      )}

      {extendTarget && (
        <Modal title={`Prolonger ${extendTarget.code}`} onClose={() => setExtendTarget(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <p className="small muted">Ajoute des jours à la date d’expiration (ou crée une expiration depuis maintenant si la licence était à vie).</p>
            <label className="field">
              <span>Nombre de jours</span>
              <input className="input" type="number" min={1} max={3650} value={extendDays} onChange={(e) => setExtendDays(Number(e.target.value) || 1)} />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setExtendTarget(null)}>
                Annuler
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  const target = extendTarget;
                  setExtendTarget(null);
                  run(() => mut('POST', `/admin/licenses/${target.id}/extend`, { days: extendDays }), 'Licence prolongée.');
                }}
              >
                Prolonger
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
