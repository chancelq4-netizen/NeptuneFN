import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { fmtMoney, fmtRelative, STATUS_LABELS, TICKET_CATEGORY, TICKET_STATUS } from '../../lib/format';
import { Empty, ErrorBanner, Spinner } from '../../lib/ui';

type Stats = {
  revenueByDay: { day: string; orders: number; cents: number }[];
  topProducts: { id: string; name: string; sold: number; cents: number }[];
  ticketsByStatus: { status: string; count: number }[];
  ticketsByCategory: { category: string; count: number }[];
  licensesByStatus: { status: string; count: number }[];
  apiByEndpoint: { method: string; path: string; calls: number; errors: number }[];
  totals: { users: number; newUsers7d: number; revenue14dCents: number };
};

const LICENSE_LABEL: Record<string, string> = { active: 'Actives', expired: 'Expirées', revoked: 'Révoquées' };

function Bars({ rows, label }: { rows: { label: string; value: number; hint?: string }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) return <Empty>Aucune donnée.</Empty>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.map((r, i) => (
        <div key={`${r.label}-${i}`} className="stack" style={{ gap: 3 }}>
          <div className="row between small">
            <span>
              {r.label} {r.hint ? <span className="muted">· {r.hint}</span> : null}
            </span>
            <b>{r.value}</b>
          </div>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${Math.round((r.value / max) * 100)}%` }} aria-label={label} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AdminStats() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Stats>('/admin/statistics')
      .then(setStats)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!stats) return <Spinner />;

  const maxDay = Math.max(1, ...stats.revenueByDay.map((d) => d.cents));

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 style={{ fontSize: 24 }}>Statistics</h1>
        <p className="muted small">Revenus, produits, tickets, licences et usage de l’API.</p>
      </div>

      <div className="grid cols-3">
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Revenus (14 derniers jours)</span>
          <b style={{ fontSize: 24 }}>{fmtMoney(stats.totals.revenue14dCents)}</b>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Utilisateurs</span>
          <b style={{ fontSize: 24 }}>{stats.totals.users}</b>
          <span className="small muted">+{stats.totals.newUsers7d} sur 7 jours</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="small muted">Tickets ouverts</span>
          <b style={{ fontSize: 24 }}>{stats.ticketsByStatus.filter((t) => t.status === 'open' || t.status === 'in_progress' || t.status === 'pending').reduce((a, t) => a + t.count, 0)}</b>
          <span className="small muted">tous statuts confondus : {stats.ticketsByStatus.reduce((a, t) => a + t.count, 0)}</span>
        </div>
      </div>

      <div className="card stack" style={{ gap: 12 }}>
        <h2 style={{ fontSize: 18 }}>Revenus par jour</h2>
        {stats.revenueByDay.length === 0 ? (
          <Empty>Aucun paiement sur les 14 derniers jours.</Empty>
        ) : (
          <div className="bars-row">
            {stats.revenueByDay.map((d) => (
              <div key={d.day} className="bars-col" title={`${d.day} · ${fmtMoney(d.cents)} · ${d.orders} commande(s)`}>
                <div className="bars-bar" style={{ height: `${Math.max(4, Math.round((d.cents / maxDay) * 120))}px` }} />
                <span className="small muted">{d.day.slice(8)}/{d.day.slice(5, 7)}</span>
                <span className="small muted">{fmtMoney(d.cents)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid cols-2">
        <div className="card stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 18 }}>Top produits</h2>
          {stats.topProducts.length === 0 ? (
            <Empty>Aucune vente enregistrée.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th>Ventes</th>
                    <th>Revenu</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.topProducts.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{p.sold}</td>
                      <td>{fmtMoney(p.cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 18 }}>Licences par statut</h2>
          <Bars rows={stats.licensesByStatus.map((l) => ({ label: LICENSE_LABEL[l.status] || l.status, value: l.count }))} label="licences" />
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 18 }}>Tickets par statut</h2>
          <Bars rows={stats.ticketsByStatus.map((t) => ({ label: TICKET_STATUS[t.status] || t.status, value: t.count }))} label="tickets" />
        </div>
        <div className="card stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: 18 }}>Tickets par catégorie</h2>
          <Bars rows={stats.ticketsByCategory.map((t) => ({ label: TICKET_CATEGORY[t.category] || t.category, value: t.count }))} label="tickets" />
        </div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18 }}>Usage de l’API</h2>
        {stats.apiByEndpoint.length === 0 ? (
          <Empty>Aucun appel API enregistré.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Méthode</th>
                  <th>Endpoint</th>
                  <th>Appels</th>
                  <th>Erreurs</th>
                </tr>
              </thead>
              <tbody>
                {stats.apiByEndpoint.map((e, i) => (
                  <tr key={`${e.method}-${e.path}-${i}`}>
                    <td>
                      <span className="badge">{e.method}</span>
                    </td>
                    <td>
                      <code className="small">{e.path}</code>
                    </td>
                    <td>{e.calls}</td>
                    <td>
                      <span className={`badge ${e.errors > 0 ? 'warn' : ''}`}>{e.errors}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
