import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { INITIALS, STATUS_LABELS } from './format';

/* ---------- Toasts ---------- */
type Toast = { id: number; text: string; kind: 'ok' | 'err' | 'info' };
const ToastCtx = createContext<{ push: (text: string, kind?: Toast['kind']) => void }>({ push: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = ++seq.current;
    setItems((prev) => [...prev, { id, text, kind }]);
    window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 4600);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toast-wrap" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'ok' ? 'ok' : t.kind === 'err' ? 'err' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/* ---------- Avatar ---------- */
export function Avatar({ name, src, size = '' }: { name?: string | null; src?: string | null; size?: '' | 'sm' | 'lg' }) {
  return (
    <span className={`avatar ${size}`} title={name || ''}>
      {src ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : INITIALS(name)}
    </span>
  );
}

/* ---------- Status badge ---------- */
const GOOD = ['paid', 'fulfilled', 'active', 'resolved', 'open'];
const WARN = ['pending', 'in_progress', 'simulated', 'expired', 'warning'];
const BAD_ = ['revoked', 'failed', 'cancelled', 'banned', 'urgent'];

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const cls = GOOD.includes(status) ? 'good' : WARN.includes(status) ? 'warn' : BAD_.includes(status) ? 'bad' : '';
  return <span className={`badge ${cls}`}>{label || STATUS_LABELS[status] || status}</span>;
}

export function RoleBadge({ role }: { role?: string | null }) {
  if (!role) return null;
  const cls = role === 'owner' ? 'violet' : role === 'co-owner' ? 'ice' : role === 'staff' ? 'good' : '';
  return <span className={`badge ${cls}`}>{role.toUpperCase()}</span>;
}

/* ---------- Modal ---------- */
export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" style={wide ? { width: 'min(900px, 100%)' } : undefined} onClick={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: 14 }}>
          <h3>{title}</h3>
          <button className="btn sm ghost" onClick={onClose} aria-label="Fermer">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- Confirm ---------- */
export function ConfirmDialog({
  title,
  body,
  confirmLabel = 'Confirmer',
  danger,
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  body?: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      {body && <p style={{ marginBottom: 14 }}>{body}</p>}
      {children}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 18 }}>
        <button className="btn ghost" onClick={onCancel} disabled={busy}>
          Annuler
        </button>
        <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Traitement…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/* ---------- Misc ---------- */
export function Spinner({ label }: { label?: string }) {
  return (
    <div className="row center" style={{ justifyContent: 'center', padding: 30, gap: 10 }}>
      <span className="spinner" /> <span className="muted small">{label || 'Chargement…'}</span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function ErrorBanner({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="banner danger" style={{ marginBottom: 14 }}>
      {message}
    </div>
  );
}
