import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../lib/api';
import { fmtMoney, fmtRelative } from '../../lib/format';
import { Avatar, Empty, ErrorBanner, RoleBadge, Spinner } from '../../lib/ui';

type Dash = {
  counts?: Record<string, number>;
  users?: number;
  orders?: number;
  revenueCents?: number;
  openTickets?: number;
  unassignedTickets?: number;
  activeLicenses?: number;
  staff?: any[];
};

export default function AdminDashboard() {
  const [data, setData] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Dash>('/admin/dashboard')
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!data) return <Spinner />;

  const cards = [
    { label: 'Membres', value: data.users ?? data.counts?.users ?? 0, to: '/admin/users' },
    { label: 'Revenus', value: fmtMoney(data.revenueCents || 0), to: '/admin/payments' },
    { label: 'Commandes', value: data.orders ?? data.counts?.orders ?? 0, to: '/admin/orders' },
    { label: 'Licences actives', value: data.activeLicenses ?? data.counts?.licenses ?? 0, to: '/admin/licenses' },
    { label: 'Tickets ouverts', value: data.openTickets ?? data.counts?.tickets ?? 0, to: '/admin/tickets' },
    { label: 'Tickets non attribués', value: data.unassignedTickets ?? 0, to: '/admin/tickets' },
  ];

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1>Dashboard</h1>
        <p className="muted small">Vue d’ensemble de la plateforme Neptune FN.</p>
      </div>

      <div className="grid stats">
        {cards.map((c) => (
          <Link key={c.label} to={c.to} className="card stat-card">
            <span className="small muted">{c.label}</span>
            <b className="stat-value">{c.value}</b>
          </Link>
        ))}
      </div>

      <section className="card stack" style={{ gap: 12 }}>
        <h3>Équipe staff</h3>
        {!data.staff || data.staff.length === 0 ? (
          <Empty>Aucun membre du staff enregistré.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Membre</th>
                  <th>Rôle</th>
                  <th>Statut</th>
                  <th>Dernière activité</th>
                </tr>
              </thead>
              <tbody>
                {data.staff.map((m) => (
                  <tr key={m.user_id || m.userId || m.id}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <Avatar name={m.display_name || m.displayName || m.username} src={m.avatar} size="sm" />
                        <div className="stack" style={{ gap: 0 }}>
                          <b>{m.display_name || m.displayName || m.username}</b>
                          <span className="small muted">{m.discord_id || m.discordId}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <RoleBadge role={m.role} />
                    </td>
                    <td>{m.online ? <span className="badge good">En ligne</span> : <span className="badge">Hors ligne</span>}</td>
                    <td className="small muted">{m.last_activity || m.lastActivity ? fmtRelative(m.last_activity || m.lastActivity) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
