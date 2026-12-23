import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { Empty, ErrorBanner, Spinner, StatusBadge } from '../../lib/ui';

type Payment = {
  id: string;
  ref: string;
  userName?: string;
  productName?: string;
  amountCents?: number;
  amount_cents?: number;
  currency?: string;
  provider?: string;
  status: string;
  createdAt?: string;
  created_at?: string;
  paidAt?: string | null;
  paid_at?: string | null;
  stripePaymentIntent?: string | null;
};

type Bundle = {
  payments: Payment[];
  totals: { paidCount: number; paidCents: number; refundedCount: number; refundedCents: number };
  byProvider: { provider: string; count: number; cents: number }[];
  stripe: { configured?: boolean; secretKey?: boolean; webhookSecret?: boolean; [k: string]: unknown };
  webhookUrl: string;
};

const cents = (p: Payment) => Number(p.amountCents ?? p.amount_cents ?? 0);
const created = (p: Payment) => p.createdAt || p.created_at;

export default function AdminPayments() {
  const [data, setData] = useState<Bundle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Bundle>('/admin/payments')
      .then((d) => setData(d))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!data) return <Spinner />;

  const stripeConfigured = data.stripe?.configured ?? Boolean(data.stripe?.secretKey);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 24 }}>Payments</h1>
        <p className="muted small">Revenus, remboursements et configuration du webhook Stripe.</p>
      </div>

      <div className="grid cols-4">
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Encaissé</span>
          <b style={{ fontSize: 22 }}>{fmtMoney(data.totals.paidCents)}</b>
          <span className="small muted">{data.totals.paidCount} paiement(s)</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Remboursé</span>
          <b style={{ fontSize: 22 }}>{fmtMoney(data.totals.refundedCents)}</b>
          <span className="small muted">{data.totals.refundedCount} remboursement(s)</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Net</span>
          <b style={{ fontSize: 22 }}>{fmtMoney(data.totals.paidCents - data.totals.refundedCents)}</b>
          <span className="small muted">hors frais Stripe</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Stripe</span>
          <StatusBadge status={stripeConfigured ? 'active' : 'pending'} label={stripeConfigured ? 'Configuré' : 'Non configuré'} />
          <span className="small muted">{stripeConfigured ? 'Paiements réels actifs' : 'Mode simulation (aucun STRIPE_SECRET_KEY)'}</span>
        </div>
      </div>

      <div className="card stack" style={{ gap: 6 }}>
        <span className="small muted">URL du webhook Stripe à déclarer dans le dashboard Stripe :</span>
        <code className="api-url">{data.webhookUrl}</code>
        <span className="small muted">Événements : checkout.session.completed, payment_intent.succeeded (la signature est vérifiée avec STRIPE_WEBHOOK_SECRET).</span>
      </div>

      {data.byProvider.length > 0 && (
        <div className="row wrap" style={{ gap: 8 }}>
          {data.byProvider.map((b) => (
            <span key={b.provider || 'n/a'} className="badge">
              {b.provider || 'inconnu'} · {b.count} · {fmtMoney(b.cents)}
            </span>
          ))}
        </div>
      )}

      {data.payments.length === 0 ? (
        <Empty>Aucun paiement enregistré.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Référence</th>
                <th>Client</th>
                <th>Produit</th>
                <th>Montant</th>
                <th>Fournisseur</th>
                <th>Statut</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td>
                    <code>{p.ref}</code>
                    {p.stripePaymentIntent && <div className="small muted">{p.stripePaymentIntent}</div>}
                  </td>
                  <td>{p.userName || '—'}</td>
                  <td>{p.productName || '—'}</td>
                  <td>{fmtMoney(cents(p), p.currency || 'EUR')}</td>
                  <td>
                    <span className="badge">{p.provider || 'simulated'}</span>
                  </td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="small muted">{fmtDateTime(p.paidAt || p.paid_at || created(p))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
