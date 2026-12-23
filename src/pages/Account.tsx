import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, errorMessage, post } from '../lib/api';
import {
  fileToBase64,
  fmtBytes,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtRelative,
  TICKET_CATEGORY,
  TICKET_PRIORITY,
  TICKET_STATUS,
} from '../lib/format';
import { Avatar, Empty, ErrorBanner, Modal, Spinner, StatusBadge, useToast } from '../lib/ui';
import { useAuth } from '../state/auth';

type License = {
  id: string;
  code: string;
  product_id: string;
  product_name?: string;
  product_slug?: string;
  product_download_url?: string;
  download_url?: string;
  status: string;
  derived_status?: string;
  created_at: string;
  expires_at?: string | null;
  max_activations?: number;
  activations_count?: number;
  machine_id?: string | null;
};

type Order = {
  id: string;
  ref: string;
  product_id?: string;
  product_name?: string;
  quantity?: number;
  amount_cents?: number;
  currency?: string;
  status: string;
  created_at?: string;
  paid_at?: string | null;
};

type Ticket = {
  id: string;
  ref: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  created_at: string;
  updated_at?: string;
  last_message_at?: string;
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

type Attachment = {
  id: string;
  ticket_id: string;
  message_id?: string | null;
  filename: string;
  mime?: string;
  size?: number;
  created_at?: string;
};

type TicketBundle = {
  ticket: Ticket & { display_name?: string; username?: string; avatar?: string; discord_id?: string; product_name?: string; assignee_name?: string; order_ref?: string };
  messages: Message[];
  attachments: Attachment[];
};

const TABS = [
  { id: 'licenses', label: 'Mes licences' },
  { id: 'orders', label: 'Commandes' },
  { id: 'support', label: 'Support' },
  { id: 'notifications', label: 'Notifications' },
];

export default function Account() {
  const { me, loading } = useAuth();
  const params = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const [tab, setTab] = useState(search.get('tab') || 'licenses');

  useEffect(() => {
    const t = search.get('tab');
    if (t) setTab(t);
  }, [search]);

  if (loading) return <Spinner />;
  if (!me?.user)
    return (
      <div className="stack" style={{ gap: 14, alignItems: 'center', padding: '60px 0' }}>
        <h1>Connexion requise</h1>
        <p className="muted small">Connectez-vous avec Discord pour accéder à votre espace client.</p>
        <Link to="/login?next=/account" className="btn primary">
          Se connecter
        </Link>
      </div>
    );

  if (params.id) return <TicketThread id={params.id} onBack={() => navigate('/account?tab=support')} />;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="card row between wrap" style={{ gap: 14 }}>
        <div className="row" style={{ gap: 12 }}>
          <Avatar name={me.user.display_name || me.user.username} src={me.user.avatar} size="lg" />
          <div className="stack" style={{ gap: 2 }}>
            <h1 style={{ fontSize: 24 }}>{me.user.display_name || me.user.username || 'Membre'}</h1>
            <span className="small muted">
              {me.user.discord_id ? `Discord ${me.user.discord_id}` : 'Compte Neptune FN'}
              {me.user.email ? ` · ${me.user.email}` : ''}
            </span>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link to="/" className="btn sm">
            Boutique
          </Link>
          {me.role && (
            <Link to="/admin" className="btn sm">
              Panel administrateur
            </Link>
          )}
        </div>
      </div>

      <div className="tabs wrap">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'licenses' && <LicensesTab />}
      {tab === 'orders' && <OrdersTab />}
      {tab === 'support' && <SupportTab />}
      {tab === 'notifications' && <NotificationsTab />}
    </div>
  );
}

/* ---------------- Licences ---------------- */

function LicensesTab() {
  const toast = useToast();
  const [licenses, setLicenses] = useState<License[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyOf, setHistoryOf] = useState<License | null>(null);
  const [history, setHistory] = useState<any[] | null>(null);

  useEffect(() => {
    api<{ licenses: License[] }>('/me/summary')
      .then((d) => setLicenses(d.licenses || []))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const openHistory = async (lic: License) => {
    setHistoryOf(lic);
    setHistory(null);
    try {
      const res = await api<{ history: any[] }>(`/me/licenses/${lic.id}/history`);
      setHistory(res.history || []);
    } catch (err) {
      toast.push(errorMessage(err), 'err');
      setHistory([]);
    }
  };

  const copy = (code: string) => {
    navigator.clipboard?.writeText(code).then(
      () => toast.push('Code copié.', 'ok'),
      () => toast.push('Copie impossible.', 'err'),
    );
  };

  if (error) return <ErrorBanner message={error} />;
  if (!licenses) return <Spinner />;
  if (licenses.length === 0)
    return (
      <Empty>
        Aucune licence pour le moment. <Link to="/">Découvrir la boutique</Link>
      </Empty>
    );

  return (
    <div className="stack" style={{ gap: 12 }}>
      {licenses.map((lic) => {
        const status = lic.derived_status || lic.status;
        const download = lic.product_download_url || lic.download_url;
        return (
          <article key={lic.id} className="card license-card stack" style={{ gap: 10 }}>
            <div className="row between wrap" style={{ gap: 10 }}>
              <div className="stack" style={{ gap: 4 }}>
                <div className="row wrap" style={{ gap: 8 }}>
                  <b>{lic.product_name || 'Produit Neptune FN'}</b>
                  <StatusBadge status={status} />
                </div>
                <div className="row wrap" style={{ gap: 8 }}>
                  <code className="license-code">{lic.code}</code>
                  <button className="btn sm ghost" onClick={() => copy(lic.code)}>
                    Copier
                  </button>
                </div>
              </div>
              <div className="stack right" style={{ gap: 4 }}>
                <span className="small muted">Émise le {fmtDate(lic.created_at)}</span>
                <span className="small muted">
                  {lic.expires_at ? `Expire le ${fmtDate(lic.expires_at)}` : 'Licence à vie'}
                </span>
              </div>
            </div>

            <div className="row between wrap" style={{ gap: 10 }}>
              <span className="small muted">
                Activations : <b>{lic.activations_count ?? 0}</b> / {lic.max_activations ?? 1}
                {lic.machine_id ? ` · machine ${lic.machine_id}` : ''}
              </span>
              <div className="row wrap" style={{ gap: 8 }}>
                {download && status === 'active' && (
                  <a className="btn sm primary" href={download} target="_blank" rel="noreferrer">
                    Télécharger
                  </a>
                )}
                {lic.product_slug && (
                  <Link to={`/product/${lic.product_slug}`} className="btn sm ghost">
                    Produit
                  </Link>
                )}
                <button className="btn sm ghost" onClick={() => openHistory(lic)}>
                  Historique
                </button>
              </div>
            </div>
          </article>
        );
      })}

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
                  </tr>
                </thead>
                <tbody>
                  {history.map((h, i) => (
                    <tr key={h.id || i}>
                      <td className="small muted">{fmtDateTime(h.created_at)}</td>
                      <td>
                        <span className="badge">{h.type}</span>
                      </td>
                      <td className="small">{h.detail || '—'}</td>
                      <td className="small muted">{h.machine_id || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Commandes ---------------- */

function OrdersTab() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ orders: Order[] }>('/me/summary')
      .then((d) => setOrders(d.orders || []))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!orders) return <Spinner />;
  if (orders.length === 0) return <Empty>Aucune commande enregistrée.</Empty>;

  return (
    <div className="card table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Référence</th>
            <th>Produit</th>
            <th>Montant</th>
            <th>Statut</th>
            <th>Date</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td>
                <code>{o.ref}</code>
              </td>
              <td>{o.product_name || o.product_id || '—'}</td>
              <td>{fmtMoney(o.amount_cents, o.currency || 'EUR')}</td>
              <td>
                <StatusBadge status={o.status} />
              </td>
              <td className="small muted">{fmtDateTime(o.paid_at || o.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Support ---------------- */

function SupportTab() {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  const load = useCallback(() => {
    api<{ tickets: Ticket[] }>('/tickets')
      .then((d) => {
        setTickets(d.tickets || []);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(load, [load]);

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between wrap">
        <div>
          <h2>Tickets de support</h2>
          <p className="muted small">Réponse par l’équipe Neptune FN dans votre espace client.</p>
        </div>
        <button className="btn primary" onClick={() => setShowNew(true)}>
          + Nouveau ticket
        </button>
      </div>

      <ErrorBanner message={error} />

      {!tickets ? (
        <Spinner />
      ) : tickets.length === 0 ? (
        <Empty>Aucun ticket. Ouvrez-en un si vous avez besoin d’aide.</Empty>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {tickets.map((t) => (
            <Link key={t.id} to={`/support/${t.id}`} className="card ticket-row">
              <div className="row between wrap" style={{ gap: 8 }}>
                <div className="stack" style={{ gap: 2 }}>
                  <b>
                    <span className="muted small">{t.ref}</span> · {t.subject}
                  </b>
                  <span className="small muted">
                    {TICKET_CATEGORY[t.category] || t.category} · mis à jour {fmtRelative(t.last_message_at || t.updated_at)}
                  </span>
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className={`badge ${t.priority === 'urgent' ? 'bad' : t.priority === 'high' ? 'warn' : ''}`}>
                    {TICKET_PRIORITY[t.priority] || t.priority}
                  </span>
                  <StatusBadge status={t.status} label={TICKET_STATUS[t.status] || t.status} />
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {showNew && <NewTicketModal onClose={() => setShowNew(false)} />}
    </div>
  );
}

function NewTicketModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [meta, setMeta] = useState<{ categories: Record<string, string>; priorities: string[]; products: { id: string; name: string }[] } | null>(null);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('payment');
  const [priority, setPriority] = useState('normal');
  const [productId, setProductId] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api('/tickets-meta')
      .then((d) => setMeta({ categories: d.categories || TICKET_CATEGORY, priorities: d.priorities || ['low', 'normal', 'high', 'urgent'], products: d.products || [] }))
      .catch(() => setMeta({ categories: TICKET_CATEGORY, priorities: ['low', 'normal', 'high', 'urgent'], products: [] }));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const attachments = await Promise.all(files.map((f) => fileToBase64(f)));
      const res = await post<{ ticket: Ticket }>('/tickets', {
        subject: subject.trim(),
        category,
        priority,
        productId: productId || undefined,
        orderRef: orderRef.trim() || undefined,
        description: description.trim(),
        attachments,
      });
      toast.push('Ticket créé. Un email de confirmation est disponible dans vos notifications.', 'ok');
      onClose();
      navigate(`/support/${res.ticket.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cats = meta?.categories || TICKET_CATEGORY;

  return (
    <Modal title="Nouveau ticket" onClose={onClose} wide>
      <form className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <ErrorBanner message={error} />
        <label className="field">
          <span>Sujet</span>
          <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Ex. Ma licence ne s’active pas" required minLength={4} />
        </label>
        <div className="grid two">
          <label className="field">
            <span>Catégorie</span>
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {Object.entries(cats).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Priorité</span>
            <select className="select" value={priority} onChange={(e) => setPriority(e.target.value)}>
              {(meta?.priorities || ['low', 'normal', 'high', 'urgent']).map((p) => (
                <option key={p} value={p}>
                  {TICKET_PRIORITY[p] || p}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Produit concerné</span>
            <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">— Aucun —</option>
              {(meta?.products || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Numéro de commande</span>
            <input className="input" value={orderRef} onChange={(e) => setOrderRef(e.target.value)} placeholder="NF-XXXXXX" />
          </label>
        </div>
        <label className="field">
          <span>Description détaillée</span>
          <textarea className="textarea" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} required minLength={10} placeholder="Décrivez votre problème, les étapes, le message d’erreur…" />
        </label>
        <label className="field">
          <span>Pièces jointes / captures d’écran (max 5)</span>
          <input
            className="input"
            type="file"
            multiple
            accept="image/*,.pdf,.txt,.log,.json"
            onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 5))}
          />
        </label>
        {files.length > 0 && (
          <div className="row wrap" style={{ gap: 6 }}>
            {files.map((f) => (
              <span key={f.name} className="badge">
                {f.name} · {fmtBytes(f.size)}
              </span>
            ))}
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Envoi…' : 'Créer le ticket'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function TicketThread({ id, onBack }: { id: string; onBack: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const [bundle, setBundle] = useState<TicketBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<TicketBundle>(`/tickets/${id}`)
      .then((d) => {
        setBundle(d);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  useEffect(load, [load]);

  const attachmentsByMessage = useMemo(() => {
    const map = new Map<string, Attachment[]>();
    for (const a of bundle?.attachments || []) {
      const key = a.message_id || '';
      map.set(key, [...(map.get(key) || []), a]);
    }
    return map;
  }, [bundle]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    try {
      const attachments = await Promise.all(files.map((f) => fileToBase64(f)));
      await post(`/tickets/${id}/messages`, { body: reply.trim(), attachments });
      setReply('');
      setFiles([]);
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (action: 'close' | 'reopen') => {
    try {
      await post(`/tickets/${id}/${action}`);
      toast.push(action === 'close' ? 'Ticket fermé.' : 'Ticket réouvert.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  if (error) return <ErrorBanner message={error} />;
  if (!bundle) return <Spinner />;
  const t = bundle.ticket;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <button className="btn sm ghost" onClick={onBack} style={{ alignSelf: 'flex-start' }}>
        ← Retour aux tickets
      </button>

      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between wrap" style={{ gap: 10 }}>
          <div className="stack" style={{ gap: 2 }}>
            <h1 style={{ fontSize: 22 }}>{t.subject}</h1>
            <span className="small muted">
              <code>{t.ref}</code> · {TICKET_CATEGORY[t.category] || t.category} · ouvert le {fmtDateTime(t.created_at)}
              {t.order_ref ? ` · commande ${t.order_ref}` : ''}
              {t.product_name ? ` · ${t.product_name}` : ''}
            </span>
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            <StatusBadge status={t.status} label={TICKET_STATUS[t.status] || t.status} />
            {t.status === 'closed' ? (
              <button className="btn sm" onClick={() => changeStatus('reopen')}>
                Réouvrir
              </button>
            ) : (
              <button className="btn sm ghost" onClick={() => changeStatus('close')}>
                Fermer le ticket
              </button>
            )}
          </div>
        </div>
        {t.assignee_name && <span className="small muted">Pris en charge par {t.assignee_name}</span>}
      </div>

      <div className="thread stack" style={{ gap: 12 }}>
        {bundle.messages.map((m) => {
          const mine = m.author_id === me?.user?.id;
          const isStaff = !mine && m.kind !== 'client';
          const atts = attachmentsByMessage.get(m.id) || [];
          return (
            <div key={m.id} className={`msg ${mine ? 'mine' : ''} ${isStaff ? 'staff' : ''}`}>
              <div className="row" style={{ gap: 8 }}>
                <Avatar name={m.display_name || m.username || (isStaff ? 'Support Neptune FN' : 'Client')} src={m.avatar} size="sm" />
                <div className="stack" style={{ gap: 0 }}>
                  <b className="small">{mine ? 'Vous' : isStaff ? `${m.display_name || m.username || 'Support'} · Support Neptune FN` : m.display_name || m.username || 'Client'}</b>
                  <span className="small muted">{fmtDateTime(m.created_at)}</span>
                </div>
              </div>
              <p className="msg-body" style={{ whiteSpace: 'pre-wrap' }}>
                {m.body}
              </p>
              {atts.length > 0 && (
                <div className="row wrap" style={{ gap: 6 }}>
                  {atts.map((a) => (
                    <a key={a.id} className="badge attach" href={`/api/tickets/${t.id}/attachments/${a.id}`} target="_blank" rel="noreferrer">
                      📎 {a.filename} {a.size ? `· ${fmtBytes(a.size)}` : ''}
                    </a>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {t.status === 'closed' ? (
        <div className="banner warn small">Ce ticket est fermé. Réouvrez-le pour envoyer un nouveau message.</div>
      ) : (
        <form className="card stack" style={{ gap: 10 }} onSubmit={send}>
          <label className="field">
            <span>Votre réponse</span>
            <textarea className="textarea" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Écrivez votre message…" />
          </label>
          <div className="row between wrap" style={{ gap: 8 }}>
            <input
              className="input"
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.log,.json"
              onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 5))}
              style={{ maxWidth: 320 }}
            />
            <button type="submit" className="btn primary" disabled={busy || !reply.trim()}>
              {busy ? 'Envoi…' : 'Envoyer'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/* ---------------- Notifications ---------------- */

function NotificationsTab() {
  const toast = useToast();
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ notifications: any[] }>('/notifications')
      .then((d) => setItems(d.notifications || []))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(load, [load]);

  const readAll = async () => {
    try {
      await post('/notifications/read-all');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const readOne = async (n: any) => {
    if (n.read_at) return;
    await post(`/notifications/${n.id}/read`).catch(() => {});
    load();
  };

  if (error) return <ErrorBanner message={error} />;
  if (!items) return <Spinner />;

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row between">
        <h2>Notifications</h2>
        {items.some((n) => !n.read_at) && (
          <button className="btn sm ghost" onClick={readAll}>
            Tout marquer comme lu
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <Empty>Aucune notification.</Empty>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {items.map((n) => (
            <div key={n.id} className={`card notif ${n.read_at ? '' : 'unread'}`} onClick={() => readOne(n)}>
              <div className="row between wrap" style={{ gap: 8 }}>
                <b className="small">{n.title}</b>
                <span className="small muted">{fmtRelative(n.created_at)}</span>
              </div>
              <p className="small muted" style={{ marginTop: 4 }}>
                {n.body}
              </p>
              {n.link && (
                <Link to={n.link} className="small" style={{ display: 'inline-block', marginTop: 6 }}>
                  Ouvrir →
                </Link>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
