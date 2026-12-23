import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtDateTime, fmtRelative } from '../../lib/format';
import { Empty, ErrorBanner, Spinner, StatusBadge, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type Ban = {
  id: string;
  user_id: string;
  display_name?: string;
  username?: string;
  discord_id?: string;
  reason?: string;
  banned_by?: string;
  expires_at?: string | null;
  active: boolean | number;
  created_at?: string;
};

export default function AdminBans() {
  const { can } = useAuth();
  const toast = useToast();
  const [bans, setBans] = useState<Ban[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    api<{ bans: Ban[] }>('/admin/bans')
      .then((d) => {
        setBans(d.bans || []);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  };

  useEffect(load, []);

  const lift = async (b: Ban) => {
    if (!window.confirm(`Lever le bannissement de ${b.display_name || b.username || b.user_id} ?`)) return;
    try {
      await mut('POST', `/admin/bans/${b.id}/lift`);
      toast.push('Bannissement levé.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const canManage = can('bans.manage');

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Bans</h1>
          <p className="muted small">Historique des bannissements et levées. Les utilisateurs sont bannis depuis la rubrique Users.</p>
        </div>
        <button className="btn sm" onClick={load}>
          Rafraîchir
        </button>
      </div>

      <ErrorBanner message={error} />

      {!bans ? (
        <Spinner />
      ) : bans.length === 0 ? (
        <Empty>Aucun bannissement enregistré.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Utilisateur</th>
                <th>Discord ID</th>
                <th>Motif</th>
                <th>Début</th>
                <th>Expiration</th>
                <th>Statut</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {bans.map((b) => {
                const active = Boolean(b.active);
                const expired = b.expires_at ? new Date(b.expires_at).getTime() < Date.now() : false;
                return (
                  <tr key={b.id}>
                    <td>
                      <b>{b.display_name || b.username || '—'}</b>
                      {b.username && <div className="small muted">@{b.username}</div>}
                    </td>
                    <td>
                      <code className="small">{b.discord_id || '—'}</code>
                    </td>
                    <td className="small">{b.reason || '—'}</td>
                    <td className="small muted">{b.created_at ? fmtDateTime(b.created_at) : '—'}</td>
                    <td className="small muted">{b.expires_at ? `${fmtDateTime(b.expires_at)} (${fmtRelative(b.expires_at)})` : 'Permanent'}</td>
                    <td>{active ? <StatusBadge status="closed" label={expired ? 'Expiré' : 'Actif'} /> : <span className="badge">Levé</span>}</td>
                    <td>
                      {canManage && active && (
                        <button className="btn sm" onClick={() => lift(b)}>
                          Lever
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
