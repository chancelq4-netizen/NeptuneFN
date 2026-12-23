import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtDate, fmtDateTime, fmtMoney, fmtRelative, ROLE_LABEL, STATUS_LABELS } from '../../lib/format';
import { Avatar, Empty, ErrorBanner, Modal, RoleBadge, Spinner, StatusBadge, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type User = {
  id: string;
  discordId?: string;
  username?: string;
  displayName?: string;
  avatar?: string;
  email?: string;
  createdAt?: string;
  lastLoginAt?: string | null;
  lastSeenAt?: string | null;
  banned?: boolean;
  banReason?: string | null;
  licenseCount?: number;
  orderCount?: number;
  staffRole?: string | null;
  staffSuspended?: boolean;
  online?: boolean;
};

export default function AdminUsers() {
  const { can } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const [banTarget, setBanTarget] = useState<User | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banDays, setBanDays] = useState(0);

  const load = useCallback(
    (s = search) => {
      api<{ users: User[] }>(`/admin/users${s.trim() ? `?search=${encodeURIComponent(s.trim())}` : ''}`)
        .then((d) => {
          setUsers(d.users || []);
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

  const canBan = can('bans.manage');

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Users</h1>
          <p className="muted small">Tous les comptes Discord de la plateforme, leurs licences, commandes et statut.</p>
        </div>
        <button className="btn sm" onClick={() => load(search)}>
          Rafraîchir
        </button>
      </div>

      <input className="input" style={{ maxWidth: 360 }} placeholder="Rechercher (pseudo, Discord ID, email…)" value={search} onChange={(e) => setSearch(e.target.value)} />

      <ErrorBanner message={error} />

      {!users ? (
        <Spinner />
      ) : users.length === 0 ? (
        <Empty>Aucun utilisateur trouvé.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Utilisateur</th>
                <th>Discord ID</th>
                <th>Rôle staff</th>
                <th>Commandes</th>
                <th>Licences</th>
                <th>Inscription</th>
                <th>Vu</th>
                <th>Statut</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="row" style={{ gap: 8 }}>
                      <Avatar name={u.displayName || u.username || 'Utilisateur'} src={u.avatar} size="sm" />
                      <div className="stack" style={{ gap: 0 }}>
                        <b>{u.displayName || u.username || '—'}</b>
                        <span className="small muted">@{u.username || '—'}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <code className="small">{u.discordId || '—'}</code>
                  </td>
                  <td>{u.staffRole ? <RoleBadge role={u.staffRole} /> : <span className="small muted">Client</span>}</td>
                  <td>{u.orderCount ?? 0}</td>
                  <td>{u.licenseCount ?? 0}</td>
                  <td className="small muted">{fmtDate(u.createdAt)}</td>
                  <td className="small muted">{u.lastSeenAt ? fmtRelative(u.lastSeenAt) : 'jamais'}</td>
                  <td>
                    <div className="row wrap" style={{ gap: 4 }}>
                      <span className={`badge ${u.online ? 'good' : ''}`}>{u.online ? 'En ligne' : 'Hors ligne'}</span>
                      {u.banned && <StatusBadge status="closed" label="Banni" />}
                    </div>
                  </td>
                  <td>
                    <div className="row wrap" style={{ gap: 4 }}>
                      <button className="btn sm ghost" onClick={() => setDetail(u.id)}>
                        Fiche
                      </button>
                      {canBan &&
                        (u.banned ? (
                          <button className="btn sm" onClick={() => run(() => mut('POST', `/admin/users/${u.id}/unban`), 'Utilisateur débanni.')}>
                            Débannir
                          </button>
                        ) : (
                          <button className="btn sm danger" onClick={() => { setBanTarget(u); setBanReason(''); setBanDays(0); }}>
                            Bannir
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detail && <UserDetail id={detail} onClose={() => setDetail(null)} />}

      {banTarget && (
        <Modal title={`Bannir ${banTarget.displayName || banTarget.username}`} onClose={() => setBanTarget(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <label className="field">
              <span>Motif (obligatoire)</span>
              <textarea className="textarea" rows={2} value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Fraude, contournement de licence, comportement abusif…" />
            </label>
            <label className="field">
              <span>Durée (jours, 0 = permanent)</span>
              <input className="input" type="number" min={0} max={3650} value={banDays} onChange={(e) => setBanDays(Number(e.target.value) || 0)} />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setBanTarget(null)}>
                Annuler
              </button>
              <button
                className="btn danger"
                disabled={banReason.trim().length < 3}
                onClick={() => {
                  const target = banTarget;
                  setBanTarget(null);
                  run(() => mut('POST', `/admin/users/${target.id}/ban`, { reason: banReason.trim(), durationDays: banDays || null }), 'Utilisateur banni.');
                }}
              >
                Confirmer le bannissement
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function UserDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<any>(`/admin/users/${id}`)
      .then((d) => setData(d))
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  return (
    <Modal title="Fiche utilisateur" onClose={onClose} wide>
      {error ? (
        <ErrorBanner message={error} />
      ) : !data ? (
        <Spinner />
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          <div className="row" style={{ gap: 10 }}>
            <Avatar name={data.user.displayName || data.user.username} src={data.user.avatar} />
            <div className="stack" style={{ gap: 2 }}>
              <b>{data.user.displayName || data.user.username}</b>
              <span className="small muted">
                @{data.user.username} · Discord {data.user.discordId || '—'}
                {data.user.email ? ` · ${data.user.email}` : ''}
              </span>
              <span className="small muted">Inscrit le {fmtDateTime(data.user.createdAt)}</span>
            </div>
            {data.staff && <RoleBadge role={data.staff.role} />}
          </div>

          {data.user.banned && <div className="banner bad small">Compte banni — {data.user.banReason || 'sans motif'}</div>}

          <div className="grid cols-3">
            <div className="card stack small" style={{ gap: 2 }}>
              <span className="muted">Commandes</span>
              <b>{data.orders?.length || 0}</b>
            </div>
            <div className="card stack small" style={{ gap: 2 }}>
              <span className="muted">Licences</span>
              <b>{data.licenses?.length || 0}</b>
            </div>
            <div className="card stack small" style={{ gap: 2 }}>
              <span className="muted">Tickets</span>
              <b>{data.tickets?.length || 0}</b>
            </div>
          </div>

          {data.licenses?.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <h4>Licences récentes</h4>
              <div className="table-wrap" style={{ maxHeight: 160, overflow: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Produit</th>
                      <th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.licenses.slice(0, 8).map((l: any) => (
                      <tr key={l.id}>
                        <td>
                          <code className="small">{l.code}</code>
                        </td>
                        <td className="small">{l.product_name || l.productName || '—'}</td>
                        <td>
                          <StatusBadge status={l.status || 'active'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data.orders?.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <h4>Commandes</h4>
              <div className="table-wrap" style={{ maxHeight: 160, overflow: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Réf.</th>
                      <th>Produit</th>
                      <th>Montant</th>
                      <th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orders.slice(0, 8).map((o: any) => (
                      <tr key={o.id}>
                        <td>
                          <code className="small">{o.ref}</code>
                        </td>
                        <td className="small">{o.product_name || o.productName || '—'}</td>
                        <td className="small">{fmtMoney(Number(o.amount_cents ?? o.amountCents ?? 0), o.currency || 'EUR')}</td>
                        <td>
                          <StatusBadge status={o.status} label={STATUS_LABELS[o.status] || o.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
