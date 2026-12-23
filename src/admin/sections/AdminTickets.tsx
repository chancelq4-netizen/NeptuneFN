import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage, post } from '../../lib/api';
import { mut } from '../util';
import { fileToBase64, fmtBytes, fmtDateTime, fmtRelative, TICKET_CATEGORY, TICKET_PRIORITY, TICKET_STATUS } from '../../lib/format';
import { Avatar, Empty, ErrorBanner, Spinner, StatusBadge, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

export type AdminTicket = {
  id: string;
  ref: string;
  subject: string;
  category: string;
  categoryLabel?: string;
  status: string;
  priority: string;
  productId?: string | null;
  productName?: string | null;
  orderRef?: string | null;
  userId?: string;
  userName?: string | null;
  userAvatar?: string | null;
  discordId?: string | null;
  assignedTo?: string | null;
  assigneeName?: string | null;
  messageCount?: number;
  attachmentCount?: number;
  lastAuthor?: string | null;
  createdAt: string;
  updatedAt?: string;
  lastMessageAt?: string | null;
  closedAt?: string | null;
};

type Message = {
  id: string;
  ticket_id: string;
  author_id: string;
  author_role?: string;
  kind: string;
  body: string;
  created_at: string;
  display_name?: string;
  username?: string;
  avatar?: string;
};

type Attachment = { id: string; ticket_id: string; message_id?: string | null; filename: string; mime?: string; size?: number; created_at?: string };
type StaffMember = { userId: string; username?: string; displayName?: string; role?: string; avatar?: string };

const COLUMNS: { status: string; title: string; hint: string }[] = [
  { status: 'open', title: 'Nouveaux tickets', hint: 'À prendre en charge' },
  { status: 'in_progress', title: 'Tickets en cours', hint: 'En traitement' },
  { status: 'pending', title: 'Tickets en attente', hint: 'Attente client' },
  { status: 'resolved', title: 'Tickets résolus', hint: 'À clôturer' },
  { status: 'closed', title: 'Fermés', hint: 'Archivés' },
];

export default function AdminTickets() {
  const params = useParams();
  const navigate = useNavigate();
  if (params.id) return <TicketDetail id={params.id} onBack={() => navigate('/admin/tickets')} />;
  return <TicketBoard onOpen={(id) => navigate(`/admin/tickets/${id}`)} />;
}

function TicketBoard({ onOpen }: { onOpen: (id: string) => void }) {
  const { can } = useAuth();
  const [tickets, setTickets] = useState<AdminTicket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ categories: Record<string, string>; priorities: string[] }>({
    categories: TICKET_CATEGORY,
    priorities: ['low', 'normal', 'high', 'urgent'],
  });
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [prioFilter, setPrioFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');

  const load = useCallback(() => {
    api<{ tickets: AdminTicket[]; categories?: Record<string, string>; priorities?: string[] }>('/admin/tickets')
      .then((d) => {
        setTickets(d.tickets || []);
        if (d.categories) setMeta((m) => ({ ...m, categories: d.categories! }));
        if (d.priorities) setMeta((m) => ({ ...m, priorities: d.priorities! }));
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(load, [load]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (tickets || []).filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (prioFilter && t.priority !== prioFilter) return false;
      if (catFilter && t.category !== catFilter) return false;
      if (!term) return true;
      return [t.ref, t.subject, t.userName, t.discordId, t.orderRef, t.productName].some((v) => String(v || '').toLowerCase().includes(term));
    });
  }, [tickets, q, statusFilter, prioFilter, catFilter]);

  if (error) return <ErrorBanner message={error} />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Tickets</h1>
          <p className="muted small">Prise en charge, réponses, notes internes et suivi des tickets clients.</p>
        </div>
        <button className="btn sm" onClick={load}>
          Rafraîchir
        </button>
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Rechercher (sujet, réf., client…)" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ maxWidth: 170 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Tous les statuts</option>
          {Object.entries(TICKET_STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select className="select" style={{ maxWidth: 160 }} value={prioFilter} onChange={(e) => setPrioFilter(e.target.value)}>
          <option value="">Toutes priorités</option>
          {(meta.priorities || []).map((p) => (
            <option key={p} value={p}>
              {TICKET_PRIORITY[p] || p}
            </option>
          ))}
        </select>
        <select className="select" style={{ maxWidth: 210 }} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
          <option value="">Toutes catégories</option>
          {Object.entries(meta.categories).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {!tickets ? (
        <Spinner />
      ) : (
        <div className="kanban">
          {COLUMNS.map((col) => {
            const items = filtered.filter((t) => t.status === col.status);
            return (
              <div key={col.status} className="kanban-col">
                <h4 className="row between">
                  <span>
                    {col.title} <span className="muted small">({items.length})</span>
                  </span>
                  <span className="muted small" style={{ fontWeight: 400 }}>
                    {col.hint}
                  </span>
                </h4>
                {items.length === 0 && <div className="small muted">Aucun ticket.</div>}
                {items.map((t) => (
                  <button key={t.id} className="card ticket-card stack" style={{ gap: 6, textAlign: 'left' }} onClick={() => onOpen(t.id)}>
                    <div className="row between" style={{ gap: 6 }}>
                      <code className="small muted">{t.ref}</code>
                      <span className={`badge ${t.priority === 'urgent' ? 'bad' : t.priority === 'high' ? 'warn' : ''}`}>
                        {TICKET_PRIORITY[t.priority] || t.priority}
                      </span>
                    </div>
                    <b className="small">{t.subject}</b>
                    <span className="small muted">
                      {t.categoryLabel || TICKET_CATEGORY[t.category] || t.category}
                      {t.productName ? ` · ${t.productName}` : ''}
                    </span>
                    <div className="row" style={{ gap: 6 }}>
                      <Avatar name={t.userName || 'Client'} src={t.userAvatar} size="sm" />
                      <span className="small muted" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.userName || 'Client'}
                        {t.assigneeName ? ` · ${t.assigneeName}` : ' · non assigné'}
                      </span>
                    </div>
                    <div className="row between small muted">
                      <span>{t.messageCount ?? 0} msg · {t.attachmentCount ?? 0} fichier(s)</span>
                      <span>{fmtRelative(t.lastMessageAt || t.updatedAt || t.createdAt)}</span>
                    </div>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {tickets && tickets.length === 0 && <Empty>Aucun ticket pour le moment.</Empty>}

      {can('tickets.manage') && (
        <p className="small muted">Les notes internes sont ajoutées depuis la fiche ticket et ne sont jamais visibles par le client.</p>
      )}
    </div>
  );
}

function TicketDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { me, can } = useAuth();
  const toast = useToast();
  const [bundle, setBundle] = useState<{ ticket: AdminTicket & { display_name?: string; username?: string; avatar?: string; email?: string }; messages: Message[]; attachments: Attachment[]; categories: Record<string, string>; statuses: Record<string, string>; priorities: string[] } | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    api<any>(`/admin/tickets/${id}`)
      .then((d) => {
        setBundle(d);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  useEffect(load, [load]);

  useEffect(() => {
    if (can('team.view')) api<{ team: StaffMember[] }>('/admin/team').then((d) => setStaff(d.team || [])).catch(() => {});
  }, [can]);

  const attsByMessage = useMemo(() => {
    const map = new Map<string, Attachment[]>();
    for (const a of bundle?.attachments || []) map.set(a.message_id || '', [...(map.get(a.message_id || '') || []), a]);
    return map;
  }, [bundle]);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      toast.push(okMsg, 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    try {
      const attachments = await Promise.all(files.map((f) => fileToBase64(f)));
      await mut('POST', `/admin/tickets/${id}/messages`, { body: reply.trim(), internal, attachments });
      setReply('');
      setFiles([]);
      setInternal(false);
      if (fileRef.current) fileRef.current.value = '';
      toast.push(internal ? 'Note interne ajoutée.' : 'Réponse envoyée au client.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorBanner message={error} />;
  if (!bundle) return <Spinner />;
  const t = bundle.ticket;
  const canManage = can('tickets.manage');
  const canAssign = can('tickets.assign');
  const canInternal = can('tickets.internal');

  return (
    <div className="stack" style={{ gap: 16 }}>
      <button className="btn sm ghost" onClick={onBack} style={{ alignSelf: 'flex-start' }}>
        ← Retour au panneau des tickets
      </button>

      <div className="card stack" style={{ gap: 10 }}>
        <div className="row between wrap" style={{ gap: 10 }}>
          <div className="stack" style={{ gap: 4 }}>
            <h1 style={{ fontSize: 22 }}>
              <span className="muted small">{t.ref}</span> · {t.subject}
            </h1>
            <span className="small muted">
              {t.categoryLabel || bundle.categories[t.category] || t.category} · ouvert le {fmtDateTime(t.createdAt)}
              {t.orderRef ? ` · commande ${t.orderRef}` : ''}
              {t.productName ? ` · ${t.productName}` : ''}
            </span>
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            <StatusBadge status={t.status} label={bundle.statuses[t.status] || TICKET_STATUS[t.status] || t.status} />
            {t.assignedTo !== me?.user?.id && canAssign && (
              <button className="btn sm primary" onClick={() => run(() => mut('POST', `/admin/tickets/${id}/claim`), 'Ticket pris en charge.')}>
                Prendre le ticket
              </button>
            )}
          </div>
        </div>

        <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
          <div className="row" style={{ gap: 8 }}>
            <Avatar name={t.userName || t.display_name || t.username || 'Client'} src={t.avatar} size="sm" />
            <div className="stack" style={{ gap: 0 }}>
              <b className="small">{t.userName || t.display_name || t.username || 'Client'}</b>
              <span className="small muted">
                {t.discordId ? `Discord ${t.discordId}` : ''}
                {t.email ? ` · ${t.email}` : ''}
              </span>
            </div>
          </div>

          {canManage && (
            <div className="row wrap" style={{ gap: 8 }}>
              <label className="field inline">
                <span className="small muted">Statut</span>
                <select
                  className="select"
                  value={t.status}
                  onChange={(e) => run(() => mut('PATCH', `/admin/tickets/${id}`, { status: e.target.value }), 'Statut mis à jour.')}
                >
                  {Object.entries(bundle.statuses).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field inline">
                <span className="small muted">Priorité</span>
                <select
                  className="select"
                  value={t.priority}
                  onChange={(e) => run(() => mut('PATCH', `/admin/tickets/${id}`, { priority: e.target.value }), 'Priorité mise à jour.')}
                >
                  {(bundle.priorities || []).map((p) => (
                    <option key={p} value={p}>
                      {TICKET_PRIORITY[p] || p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field inline">
                <span className="small muted">Catégorie</span>
                <select
                  className="select"
                  value={t.category}
                  onChange={(e) => run(() => mut('PATCH', `/admin/tickets/${id}`, { category: e.target.value }), 'Catégorie mise à jour.')}
                >
                  {Object.entries(bundle.categories).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>

        {canAssign && (
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <span className="small muted">Assigné à :</span>
            <select
              className="select"
              style={{ maxWidth: 260 }}
              value={t.assignedTo || ''}
              onChange={(e) => run(() => mut('POST', `/admin/tickets/${id}/assign`, { userId: e.target.value }), 'Ticket assigné.')}
            >
              <option value="">— Non assigné —</option>
              {t.assignedTo && !staff.some((s) => s.userId === t.assignedTo) && <option value={t.assignedTo}>{t.assigneeName || t.assignedTo}</option>}
              {staff.map((s) => (
                <option key={s.userId} value={s.userId}>
                  {s.displayName || s.username || s.userId}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="thread stack" style={{ gap: 12 }}>
        {(bundle.messages || []).map((m) => {
          const mine = m.author_id === me?.user?.id;
          const isInternal = m.kind === 'internal_note';
          const isStaff = m.kind === 'staff';
          const atts = attsByMessage.get(m.id) || [];
          return (
            <div key={m.id} className={`msg ${mine ? 'mine' : ''} ${isInternal ? 'internal' : ''}`}>
              <div className="bubble">
                <div className="meta row wrap" style={{ gap: 6 }}>
                  <b>{mine ? 'Vous' : isInternal ? `${m.display_name || m.username || 'Staff'} · Note interne` : isStaff ? `${m.display_name || m.username || 'Staff'} · Support` : `${m.display_name || m.username || 'Client'} · Client`}</b>
                  <span>{fmtDateTime(m.created_at)}</span>
                  {isInternal && <span className="badge warn">Note interne — invisible client</span>}
                  {!isInternal && !isStaff && m.kind === 'client' && <span className="badge ice">Client</span>}
                </div>
                <p style={{ whiteSpace: 'pre-wrap' }}>{m.body}</p>
                {atts.length > 0 && (
                  <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                    {atts.map((a) => (
                      <a key={a.id} className="badge attach" href={`/api/tickets/${t.id}/attachments/${a.id}`} target="_blank" rel="noreferrer">
                        📎 {a.filename} {a.size ? `· ${fmtBytes(a.size)}` : ''}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {canManage ? (
        <form className="card stack" style={{ gap: 10 }} onSubmit={send}>
          <label className="field">
            <span>{internal ? 'Note interne (invisible pour le client)' : 'Réponse envoyée au client'}</span>
            <textarea
              className="textarea"
              rows={3}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder={internal ? 'Contexte interne, diagnostic, transmission à un supérieur…' : 'Réponse au client…'}
            />
          </label>
          <div className="row between wrap" style={{ gap: 8 }}>
            <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
              {canInternal && (
                <label className="row small" style={{ gap: 6 }}>
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Note interne
                </label>
              )}
              <input ref={fileRef} className="input" type="file" multiple accept="image/*,.pdf,.txt,.log,.json" onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 5))} style={{ maxWidth: 280 }} />
            </div>
            <button type="submit" className="btn primary" disabled={busy || !reply.trim()}>
              {busy ? 'Envoi…' : internal ? 'Enregistrer la note' : 'Répondre'}
            </button>
          </div>
        </form>
      ) : (
        <div className="banner warn small">Votre rôle ({me?.roleLabel || me?.role}) permet la consultation et la réponse via les tickets sans modification du statut.</div>
      )}
    </div>
  );
}
