import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtDateTime } from '../../lib/format';
import { Empty, ErrorBanner, Spinner, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type Notification = { id: string; kind?: string; audience?: string; title: string; body?: string | null; link?: string | null; created_at?: string; read_at?: string | null };

export default function AdminNotifications() {
  const { can } = useAuth();
  const toast = useToast();
  const [mine, setMine] = useState<Notification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [audience, setAudience] = useState('all');
  const [role, setRole] = useState('staff');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [discord, setDiscord] = useState(true);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string | null>(null);

  const load = () => {
    api<{ notifications: Notification[] }>('/admin/notifications')
      .then((d) => {
        setMine(d.notifications || []);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  };

  useEffect(load, []);

  const canManage = can('notifications.manage');

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      toast.push('Titre requis (3 caractères minimum).', 'err');
      return;
    }
    setBusy(true);
    try {
      const res: any = await mut('POST', '/admin/notifications/broadcast', {
        audience,
        role: audience === 'role' ? role : null,
        title: title.trim(),
        body: body.trim() || null,
        link: link.trim() || null,
        discord,
      });
      const count = typeof res?.recipients === 'number' ? res.recipients : res?.recipients?.length ?? res?.sent ?? '?';
      const hook = res?.discord || res?.hook || res?.webhook;
      const hookNote = hook?.sent ? ' Webhook Discord envoyé.' : discord ? ` Webhook Discord non envoyé (${hook?.reason || 'non configuré'}).` : '';
      setLast(`Notification envoyée à ${count} destinataire(s).${hookNote}`);
      toast.push('Notification envoyée.', 'ok');
      setTitle('');
      setBody('');
      setLink('');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorBanner message={error} />;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 style={{ fontSize: 24 }}>Notifications</h1>
        <p className="muted small">Diffusion de notifications aux clients et au staff, avec webhook Discord facultatif.</p>
      </div>

      <div className="card stack" style={{ gap: 12 }}>
        <h2 style={{ fontSize: 18 }}>Nouvelle diffusion</h2>
        {!canManage ? (
          <Empty>Votre rôle peut consulter les notifications mais pas les diffuser.</Empty>
        ) : (
          <form className="stack" style={{ gap: 12 }} onSubmit={send}>
            <div className="grid cols-2">
              <label className="field">
                <span>Audience</span>
                <select className="select" value={audience} onChange={(e) => setAudience(e.target.value)}>
                  <option value="all">Tous les utilisateurs</option>
                  <option value="customers">Clients ayant commandé</option>
                  <option value="staff">Tout le staff</option>
                  <option value="role">Membres d’un rôle précis</option>
                </select>
              </label>
              {audience === 'role' && (
                <label className="field">
                  <span>Rôle</span>
                  <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="owner">Owner</option>
                    <option value="co_owner">Co-Owner</option>
                    <option value="staff">Staff</option>
                    <option value="help">Help</option>
                  </select>
                </label>
              )}
            </div>
            <label className="field">
              <span>Titre *</span>
              <input className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nouvelle mise à jour disponible" />
            </label>
            <label className="field">
              <span>Message</span>
              <textarea className="textarea" rows={3} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            <div className="grid cols-2">
              <label className="field">
                <span>Lien (optionnel)</span>
                <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="/account ou /shop" />
              </label>
              <div className="stack" style={{ gap: 6, justifyContent: 'flex-end' }}>
                <label className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={discord} onChange={(e) => setDiscord(e.target.checked)} /> Prévenir le staff sur Discord (webhook facultatif)
                </label>
              </div>
            </div>
            <button type="submit" className="btn primary" disabled={busy} style={{ alignSelf: 'flex-start' }}>
              {busy ? 'Envoi…' : 'Envoyer la notification'}
            </button>
            {last && <div className="banner small">{last}</div>}
          </form>
        )}
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18 }}>Mes notifications</h2>
        {!mine ? (
          <Spinner />
        ) : mine.length === 0 ? (
          <Empty>Aucune notification reçue.</Empty>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {mine.map((n) => (
              <div key={n.id} className="card row between wrap" style={{ gap: 8 }}>
                <div className="stack" style={{ gap: 2 }}>
                  <b>{n.title}</b>
                  {n.body && <span className="small muted">{n.body}</span>}
                  <span className="small muted">
                    {fmtDateTime(n.created_at)} · {n.audience || n.kind || 'info'}
                  </span>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {n.link && (
                    <a className="btn sm ghost" href={n.link}>
                      Ouvrir
                    </a>
                  )}
                  {!n.read_at && (
                    <button
                      className="btn sm ghost"
                      onClick={() =>
                        mut('POST', `/notifications/${n.id}/read`)
                          .then(load)
                          .catch((err) => toast.push(errorMessage(err), 'err'))
                      }
                    >
                      Marquer lue
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
