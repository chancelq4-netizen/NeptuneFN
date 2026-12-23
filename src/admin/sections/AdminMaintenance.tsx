import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { Empty, ErrorBanner, Spinner, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

type Maintenance = { enabled: boolean; message?: string; until?: string | null };

export default function AdminMaintenance() {
  const { can } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<Maintenance>({ enabled: false, message: '', until: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () => {
    api<{ maintenance: Maintenance }>('/admin/maintenance')
      .then((d) => {
        setState(d.maintenance || { enabled: false, message: '', until: null });
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const canManage = can('maintenance.manage');

  const save = async (next: Maintenance) => {
    setSaving(true);
    try {
      const res = await mut<{ maintenance: Maintenance }>('PUT', '/admin/maintenance', next);
      setState(res.maintenance || next);
      toast.push(next.enabled ? 'Mode maintenance activé.' : 'Mode maintenance désactivé.', 'ok');
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Spinner />;
  if (error) return <ErrorBanner message={error} />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 24 }}>Maintenance</h1>
        <p className="muted small">Met la boutique en page de maintenance pour les visiteurs et clients pendant une intervention.</p>
      </div>

      <div className={`banner small ${state.enabled ? 'warn' : ''}`}>
        {state.enabled ? (
          <>
            <b>Maintenance en cours.</b> Les clients voient un message d’indisponibilité. Le panel admin et l’API restent accessibles.
          </>
        ) : (
          'La boutique est en ligne. Activez le mode maintenance pour suspendre temporairement l’accès public.'
        )}
      </div>

      <div className="card stack" style={{ gap: 12 }}>
        <label className="field">
          <span>Message affiché aux visiteurs</span>
          <textarea
            className="textarea"
            rows={3}
            disabled={!canManage}
            value={state.message || ''}
            onChange={(e) => setState({ ...state, message: e.target.value })}
            placeholder="NEPTUNE FN revient dans quelques minutes…"
          />
        </label>
        <label className="field" style={{ maxWidth: 300 }}>
          <span>Fin estimée (optionnel)</span>
          <input
            className="input"
            type="datetime-local"
            disabled={!canManage}
            value={state.until ? state.until.slice(0, 16) : ''}
            onChange={(e) => setState({ ...state, until: e.target.value ? new Date(e.target.value).toISOString() : null })}
          />
        </label>
        {canManage ? (
          <div className="row wrap" style={{ gap: 8 }}>
            {!state.enabled ? (
              <>
                <button
                  className="btn ghost"
                  disabled={saving}
                  onClick={() => {
                    if (window.confirm('Enregistrer le message de maintenance sans activer le mode ?')) save({ ...state, enabled: false });
                  }}
                >
                  Enregistrer le message
                </button>
                <button
                  className="btn danger"
                  disabled={saving}
                  onClick={() => {
                    if (!window.confirm('Activer la maintenance ? La boutique publique deviendra inaccessible aux visiteurs. Action journalisée.')) return;
                    save({ ...state, enabled: true });
                  }}
                >
                  Activer la maintenance
                </button>
              </>
            ) : (
              <>
                <button
                  className="btn ghost"
                  disabled={saving}
                  onClick={() => save({ ...state, enabled: true, message: state.message, until: state.until })}
                >
                  Mettre à jour
                </button>
                <button className="btn primary" disabled={saving} onClick={() => save({ ...state, enabled: false })}>
                  Désactiver la maintenance
                </button>
              </>
            )}
          </div>
        ) : (
          <Empty>Votre rôle ne permet pas de modifier la maintenance.</Empty>
        )}
      </div>
    </div>
  );
}
