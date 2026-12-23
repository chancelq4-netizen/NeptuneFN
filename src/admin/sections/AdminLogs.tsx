import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Empty, ErrorBanner, Modal, Spinner } from '../../lib/ui';

type LogRow = {
  id: string;
  admin_id?: string;
  admin_label?: string;
  action: string;
  target_type?: string;
  target_id?: string;
  target_label?: string;
  old_value?: string | null;
  new_value?: string | null;
  ip?: string | null;
  created_at: string;
};

function pretty(v?: string | null) {
  if (!v) return '—';
  try {
    return JSON.stringify(JSON.parse(v), null, 2);
  } catch {
    return v;
  }
}

export default function AdminLogs() {
  const [logs, setLogs] = useState<LogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [selected, setSelected] = useState<LogRow | null>(null);

  const load = useCallback(
    (q = search, a = action) => {
      const params = new URLSearchParams({ limit: '200' });
      if (q.trim()) params.set('search', q.trim());
      if (a.trim()) params.set('action', a.trim());
      api<{ logs: LogRow[] }>(`/admin/logs?${params}`)
        .then((d) => {
          setLogs(d.logs || []);
          setError(null);
        })
        .catch((err) => setError(errorMessage(err)));
    },
    [search, action],
  );

  useEffect(() => {
    const t = setTimeout(() => load(search, action), 300);
    return () => clearTimeout(t);
  }, [search, action, load]);

  if (error) return <ErrorBanner message={error} />;

  const short = (s?: string | null) => {
    if (!s) return '—';
    const flat = s.replace(/\s+/g, ' ');
    return flat.length > 90 ? `${flat.slice(0, 90)}…` : flat;
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Admin Logs</h1>
          <p className="muted small">Journal administratif complet : responsable, action, cible, ancienne et nouvelle valeur.</p>
        </div>
        <button className="btn sm" onClick={() => load(search, action)}>
          Rafraîchir
        </button>
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Rechercher (admin, action, cible…)" value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className="input" style={{ maxWidth: 220 }} placeholder="Filtrer par action (ex. license., product.)" value={action} onChange={(e) => setAction(e.target.value)} />
      </div>

      {!logs ? (
        <Spinner />
      ) : logs.length === 0 ? (
        <Empty>Aucune entrée du journal.</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Administrateur</th>
                <th>Action</th>
                <th>Cible</th>
                <th>Ancienne valeur</th>
                <th>Nouvelle valeur</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="clickable" onClick={() => setSelected(l)}>
                  <td className="small muted">{fmtDateTime(l.created_at)}</td>
                  <td>
                    {l.admin_label || l.admin_id || 'système'}
                  </td>
                  <td>
                    <span className="badge">{l.action}</span>
                  </td>
                  <td className="small">
                    {l.target_label || l.target_type || '—'}
                    {l.target_id && <div className="small muted">{l.target_id}</div>}
                  </td>
                  <td className="small muted">{short(l.old_value)}</td>
                  <td className="small muted">{short(l.new_value)}</td>
                  <td className="small muted">{l.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <Modal title={`Action ${selected.action}`} onClose={() => setSelected(null)} wide>
          <div className="stack" style={{ gap: 12 }}>
            <div className="grid cols-2">
              <div className="stack small" style={{ gap: 2 }}>
                <span className="muted">Administrateur responsable</span>
                <b>{selected.admin_label || selected.admin_id || 'système'}</b>
              </div>
              <div className="stack small" style={{ gap: 2 }}>
                <span className="muted">Date et heure</span>
                <b>{fmtDateTime(selected.created_at)}</b>
              </div>
              <div className="stack small" style={{ gap: 2 }}>
                <span className="muted">Cible</span>
                <b>
                  {selected.target_type || '—'} {selected.target_id ? `· ${selected.target_id}` : ''}
                </b>
                {selected.target_label && <span className="small muted">{selected.target_label}</span>}
              </div>
              <div className="stack small" style={{ gap: 2 }}>
                <span className="muted">Adresse IP</span>
                <b>{selected.ip || '—'}</b>
              </div>
            </div>
            <div className="grid cols-2">
              <div className="stack" style={{ gap: 6 }}>
                <span className="small muted">Ancienne valeur</span>
                <pre className="json-box">{pretty(selected.old_value)}</pre>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <span className="small muted">Nouvelle valeur</span>
                <pre className="json-box">{pretty(selected.new_value)}</pre>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
