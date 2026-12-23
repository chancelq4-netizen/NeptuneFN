import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, del, errorMessage, patch, post, sensitive } from '../../lib/api';
import { fmtDate, fmtRelative, ROLE_LABEL } from '../../lib/format';
import { Avatar, ConfirmDialog, Empty, ErrorBanner, Modal, RoleBadge, Spinner, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type Member = {
  userId?: string;
  user_id?: string;
  id?: string;
  discordId?: string;
  discord_id?: string;
  username?: string;
  displayName?: string;
  display_name?: string;
  avatar?: string;
  email?: string;
  role: string;
  roleLabel?: string;
  suspended?: boolean | number;
  addedAt?: string;
  added_at?: string;
  online?: boolean;
  ticketsHandled?: number;
  tickets_handled?: number;
  lastActivity?: string | null;
  last_activity?: string | null;
  notes?: string;
};

const ROLES = ['owner', 'co-owner', 'staff', 'help'];

export default function AdminTeam() {
  const { me, can } = useAuth();
  const toast = useToast();
  const [team, setTeam] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [activityOf, setActivityOf] = useState<Member | null>(null);
  const [activity, setActivity] = useState<any[] | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Member | null>(null);
  const canManage = can('team.manage');

  const load = useCallback(() => {
    setLoading(true);
    api<{ team: Member[] }>('/admin/team')
      .then((d) => {
        setTeam(d.team || []);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const idOf = (m: Member) => m.userId || m.user_id || m.id || '';
  const isSelf = (m: Member) => idOf(m) === (me?.user?.id || '');

  const act = async (fn: () => Promise<any>, successMsg: string) => {
    try {
      await fn();
      toast.push(successMsg, 'ok');
      load();
      return true;
    } catch (err) {
      toast.push(errorMessage(err), 'err');
      return false;
    }
  };

  const openActivity = async (m: Member) => {
    setActivityOf(m);
    setActivity(null);
    try {
      const res = await api<{ activities?: any[]; staff?: any; logs?: any[] }>(`/admin/team/${idOf(m)}/activity`);
      setActivity(res.activities || res.logs || (res.staff ? [res.staff] : []));
    } catch (err) {
      toast.push(errorMessage(err), 'err');
      setActivity([]);
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row between wrap">
        <div>
          <h1>Admin Team</h1>
          <p className="muted small">Rôles vérifiés côté serveur (RBAC) — personne ne peut modifier ses propres permissions.</p>
        </div>
        {canManage && (
          <button className="btn primary" onClick={() => setShowAdd(true)}>
            + Ajouter au staff
          </button>
        )}
      </div>

      <ErrorBanner message={error} />

      {loading ? (
        <Spinner />
      ) : team.length === 0 ? (
        <Empty>Aucun membre du staff. Ajoutez un membre avec son identifiant Discord.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Membre</th>
                <th>Rôle</th>
                <th>Ajouté le</th>
                <th>Statut</th>
                <th>Tickets</th>
                <th>Dernière activité</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {team.map((m) => {
                const self = isSelf(m);
                const suspended = Boolean(m.suspended);
                return (
                  <tr key={idOf(m)}>
                    <td>
                      <div className="row" style={{ gap: 10 }}>
                        <Avatar name={m.displayName || m.display_name || m.username || 'Staff'} src={m.avatar} size="sm" />
                        <div className="stack" style={{ gap: 0 }}>
                          <b>
                            {m.displayName || m.display_name || m.username || 'Membre'} {self && <span className="badge">vous</span>}
                          </b>
                          <span className="small muted">
                            {m.discordId || m.discord_id || '—'} {m.email ? `· ${m.email}` : ''}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <RoleBadge role={m.role} />
                    </td>
                    <td className="small muted">{fmtDate(m.addedAt || m.added_at)}</td>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {m.online ? <span className="badge good">En ligne</span> : <span className="badge">Hors ligne</span>}
                        {suspended && <span className="badge warn">Suspendu</span>}
                      </div>
                    </td>
                    <td>{m.ticketsHandled ?? m.tickets_handled ?? 0}</td>
                    <td className="small muted">
                      {m.lastActivity || m.last_activity ? fmtRelative(m.lastActivity || m.last_activity) : '—'}
                    </td>
                    <td>
                      <div className="row actions" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        <button className="btn sm ghost" onClick={() => openActivity(m)}>
                          Activités
                        </button>
                        {canManage && !self && (
                          <>
                            <button className="btn sm" onClick={() => setEditing(m)}>
                              Modifier
                            </button>
                            <button
                              className="btn sm ghost"
                              onClick={() => act(() => post(`/admin/team/${idOf(m)}/suspend`, { suspended: !suspended }), suspended ? 'Permissions réactivées.' : 'Permissions suspendues.')}
                            >
                              {suspended ? 'Réactiver' : 'Suspendre'}
                            </button>
                            <button className="btn sm danger" onClick={() => setConfirmRemove(m)}>
                              Retirer
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showAdd && <AddMemberModal onClose={() => setShowAdd(false)} onDone={load} />}
      {editing && <EditRoleModal member={editing} onClose={() => setEditing(null)} onDone={load} />}

      {activityOf && (
        <Modal title={`Activités — ${activityOf.displayName || activityOf.display_name || activityOf.username}`} onClose={() => setActivityOf(null)}>
          {!activity ? (
            <Spinner />
          ) : activity.length === 0 ? (
            <Empty>Aucune activité enregistrée.</Empty>
          ) : (
            <div className="stack" style={{ gap: 8, maxHeight: 420, overflow: 'auto' }}>
              {activity.map((a, i) => (
                <div key={a.id || i} className="card" style={{ padding: 12 }}>
                  <div className="row between wrap">
                    <b className="small">{a.action || a.event || a.kind || 'Action'}</b>
                    <span className="small muted">{fmtRelative(a.created_at || a.at || a.createdAt)}</span>
                  </div>
                  {(a.details || a.message || a.target_type) && (
                    <p className="small muted" style={{ marginTop: 4 }}>
                      {a.details || a.message || `${a.target_type}${a.target_id ? ` · ${a.target_id}` : ''}`}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {confirmRemove && (
        <ConfirmDialog
          title="Retirer du staff"
          danger
          message={`Confirmez-vous le retrait de ${confirmRemove.displayName || confirmRemove.display_name || confirmRemove.username} ?`}
          onCancel={() => setConfirmRemove(null)}
          onConfirm={async () => {
            await act(() => sensitive('DELETE', `/admin/team/${idOf(confirmRemove)}`, undefined, 'team.remove'), 'Membre retiré du staff.');
            setConfirmRemove(null);
          }}
        />
      )}
    </div>
  );
}

function AddMemberModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [discordId, setDiscordId] = useState('');
  const [role, setRole] = useState('help');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/admin/team', { discordId: discordId.trim(), role, notes: notes.trim() || undefined });
      toast.push('Membre ajouté au staff.', 'ok');
      onDone();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Ajouter au staff" onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <ErrorBanner message={error} />
        <label className="field">
          <span>Identifiant Discord</span>
          <input className="input" value={discordId} onChange={(e) => setDiscordId(e.target.value)} placeholder="123456789012345678" required autoFocus />
        </label>
        <label className="field">
          <span>Rôle</span>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r] || r}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Notes (optionnel)</span>
          <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </label>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={busy || !discordId.trim()}>
            {busy ? 'Ajout…' : 'Ajouter'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditRoleModal({ member, onClose, onDone }: { member: Member; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [role, setRole] = useState(member.role);
  const [notes, setNotes] = useState(member.notes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = member.userId || member.user_id || member.id || '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await patch(`/admin/team/${id}`, { role, notes: notes.trim() || undefined });
      toast.push('Rôle mis à jour.', 'ok');
      onDone();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Modifier — ${member.displayName || member.display_name || member.username}`} onClose={onClose}>
      <form className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <ErrorBanner message={error} />
        <label className="field">
          <span>Rôle</span>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r] || r}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Notes</span>
          <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </label>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// évite un import inutilisé si del() n'est pas employé directement
void del;
