import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtDateTime, fmtMoney, STATUS_LABELS } from '../../lib/format';
import { ConfirmDialog, Empty, ErrorBanner, Modal, Spinner, StatusBadge, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type Order = {
  id: string;
  ref: string;
  userId?: string;
  userName?: string;
  discordId?: string;
  productId?: string;
  productName?: string;
  amountCents?: number;
  currency?: string;
  provider?: string;
  status: string;
  licenseId?: string | null;
  createdAt?: string;
  paidAt?: string | null;
  stripeSessionId?: string | null;
  stripePaymentIntent?: string | null;
};

const ORDER_STATUSES = ['pending', 'paid', 'fulfilled', 'cancelled', 'refunded'];

type Product = { id: string; name: string; priceCents?: number; active?: boolean | number };

export default function AdminOrders() {
  const { can } = useAuth();
  const toast = useToast();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [refundTarget, setRefundTarget] = useState<Order | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Order | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [issue, setIssue] = useState({ discordId: '', productId: '', durationDays: '' });

  const load = useCallback(
    (s = status, q = search) => {
      const params = new URLSearchParams();
      if (s) params.set('status', s);
      if (q.trim()) params.set('search', q.trim());
      api<{ orders: Order[] }>(`/admin/orders${params.toString() ? `?${params}` : ''}`)
        .then((d) => {
          setOrders(d.orders || []);
          setError(null);
        })
        .catch((err) => setError(errorMessage(err)));
    },
    [status, search],
  );

  useEffect(() => {
    const t = setTimeout(() => load(status, search), 250);
    return () => clearTimeout(t);
  }, [status, search, load]);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast.push(msg, 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const canManage = can('orders.manage');

  const openIssue = () => {
    setIssue({ discordId: '', productId: '', durationDays: '' });
    setIssueOpen(true);
    api<{ products: Product[] }>('/admin/products')
      .then((d) => setProducts((d.products || []).filter((p) => p.active !== 0)))
      .catch(() => setProducts([]));
  };

  const submitIssue = async () => {
    if (issue.discordId.trim().length < 5 || !issue.productId) {
      toast.push('Identifiant Discord et produit requis.', 'err');
      return;
    }
    try {
      await mut('POST', '/admin/orders/issue', {
        discordId: issue.discordId.trim(),
        productId: issue.productId,
        durationDays: issue.durationDays ? Number(issue.durationDays) : undefined,
      });
      setIssueOpen(false);
      toast.push('Commande et licence attribuées.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const release = async () => {
    const target = refundTarget;
    if (!target) return;
    setRefundTarget(null);
    try {
      const res: any = await mut('POST', `/admin/orders/${target.id}/refund`);
      toast.push(res?.stripeRefund ? 'Remboursement Stripe effectué et accès révoqué.' : 'Commande remboursée (simulation) et licences révoquées.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const remove = async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteTarget(null);
    try {
      await mut('DELETE', `/admin/orders/${target.id}`);
      toast.push('Commande supprimée.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const o of orders || []) map[o.status] = (map[o.status] || 0) + 1;
    return map;
  }, [orders]);

  if (error) return <ErrorBanner message={error} />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Orders</h1>
          <p className="muted small">Commandes, statuts, remboursements et attribution manuelle de licences.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm ghost" onClick={() => load(status, search)}>
            Rafraîchir
          </button>
          {canManage && (
            <button className="btn sm primary" onClick={openIssue}>
              + Attribuer une licence manuelle
            </button>
          )}
        </div>
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Rechercher (réf., client…)" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="select" style={{ maxWidth: 190 }} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tous les statuts</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s] || s} {counts[s] ? `(${counts[s]})` : ''}
            </option>
          ))}
        </select>
      </div>

      {!orders ? (
        <Spinner />
      ) : orders.length === 0 ? (
        <Empty>Aucune commande trouvée.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Référence</th>
                <th>Client</th>
                <th>Produit</th>
                <th>Montant</th>
                <th>Paiement</th>
                <th>Statut</th>
                <th>Date</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td>
                    <code>{o.ref}</code>
                    {o.licenseId && <div className="small muted">licence liée</div>}
                  </td>
                  <td>
                    {o.userName || '—'}
                    <div className="small muted">{o.discordId || ''}</div>
                  </td>
                  <td>{o.productName || '—'}</td>
                  <td>{fmtMoney(Number(o.amountCents || 0), o.currency || 'EUR')}</td>
                  <td>
                    <span className="badge">{o.provider || 'simulated'}</span>
                  </td>
                  <td>
                    {canManage ? (
                      <select
                        className="select sm"
                        value={o.status}
                        onChange={(e) =>
                          run(() => mut('POST', `/admin/orders/${o.id}/status`, { status: e.target.value }), 'Statut de la commande mis à jour.')
                        }
                      >
                        {ORDER_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s] || s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <StatusBadge status={o.status} />
                    )}
                  </td>
                  <td className="small muted">{fmtDateTime(o.paidAt || o.createdAt)}</td>
                  <td>
                    {canManage && (
                      <div className="row wrap" style={{ gap: 4 }}>
                        {o.status === 'paid' && (
                          <button className="btn sm danger" onClick={() => setRefundTarget(o)}>
                            Rembourser
                          </button>
                        )}
                        <button className="btn sm ghost" onClick={() => setDeleteTarget(o)}>
                          Supprimer
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {issueOpen && (
        <Modal title="Attribuer une licence manuellement" onClose={() => setIssueOpen(false)}>
          <div className="stack" style={{ gap: 12 }}>
            <p className="small muted">Crée une commande manuelle à 0 € pour un utilisateur existant et génère immédiatement la licence du produit. Action journalisée.</p>
            <label className="field">
              <span>Identifiant Discord du client *</span>
              <input className="input" value={issue.discordId} onChange={(e) => setIssue({ ...issue, discordId: e.target.value })} placeholder="ex. 123456789012345678" />
            </label>
            <label className="field">
              <span>Produit *</span>
              <select className="select" value={issue.productId} onChange={(e) => setIssue({ ...issue, productId: e.target.value })}>
                <option value="">— Choisir —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Durée personnalisée (jours, vide = durée du produit)</span>
              <input className="input" type="number" min={1} value={issue.durationDays} onChange={(e) => setIssue({ ...issue, durationDays: e.target.value })} />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setIssueOpen(false)}>
                Annuler
              </button>
              <button className="btn primary" onClick={submitIssue}>
                Attribuer la licence
              </button>
            </div>
          </div>
        </Modal>
      )}

      {refundTarget && (
        <ConfirmDialog
          title={`Rembourser ${refundTarget.ref} ?`}
          message="Le remboursement est effectué via Stripe si la commande est liée à un paiement réel ; toutes les licences associées sont révoquées immédiatement. Action irréversible et journalisée."
          confirmLabel="Rembourser et révoquer"
          danger
          onCancel={() => setRefundTarget(null)}
          onConfirm={release}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={`Supprimer la commande ${deleteTarget.ref} ?`}
          message="La commande est retirée de l’historique. Les licences déjà émises restent gérées dans la rubrique Licenses. Action journalisée."
          confirmLabel="Supprimer"
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={remove}
        />
      )}
    </div>
  );
}
