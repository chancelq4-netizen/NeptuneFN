import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage, post } from '../lib/api';
import { ErrorBanner, useToast } from '../lib/ui';
import { useAuth } from '../state/auth';

const ERROR_TEXT: Record<string, string> = {
  discord_not_configured: 'Discord OAuth2 n’est pas configuré sur ce serveur (variables DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET manquantes).',
  invalid_state: 'La session de connexion a expiré. Réessayez.',
  discord_failed: 'Discord a refusé la connexion. Réessayez.',
  banned: 'Ce compte est banni de la plateforme Neptune FN.',
  access_denied: 'Vous avez refusé l’autorisation Discord.',
  maintenance: 'La plateforme est en maintenance. Réessayez plus tard.',
};

export default function Login() {
  const { me, config, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const next = params.get('next') || '/account';
  const errorCode = params.get('error');
  const [token, setToken] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(errorCode ? ERROR_TEXT[errorCode] || 'Connexion impossible.' : null);

  const discordReady = Boolean(config?.discord?.enabled);
  const setupAvailable = Boolean(config?.ownerSetupAvailable);

  const adminLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      await post('/auth/admin-login', { email: email.trim(), password });
      await refresh();
      toast.push('Connexion administrateur réussie.', 'ok');
      navigate('/admin');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const activateOwner = async (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await post('/auth/owner-setup', { token: token.trim(), password: setupPassword });
      await refresh();
      toast.push('Compte Owner activé. Bienvenue dans le panel.', 'ok');
      navigate('/admin');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="card auth-card stack" style={{ gap: 18 }}>
        <div>
          <span className="pill">Espace membre</span>
          <h1 style={{ marginTop: 12 }}>Connexion</h1>
          <p className="muted small">Votre compte Neptune FN est lié à Discord : identifiant, avatar et pseudo sont synchronisés.</p>
        </div>

        <ErrorBanner message={error} />

        {me?.user ? (
          <div className="banner ok">
            Vous êtes connecté en tant que <b>{me.user.display_name || me.user.username}</b>
            {me.user.discord_id ? ` (${me.user.discord_id})` : ''}.
            <div className="row" style={{ marginTop: 12 }}>
              <Link to={next} className="btn primary sm">
                Continuer
              </Link>
              {me.role && (
                <Link to="/admin" className="btn sm">
                  Panel administrateur
                </Link>
              )}
            </div>
          </div>
        ) : (
          <>
            <form className="stack" style={{ gap: 10 }} onSubmit={adminLoginSubmit}>
              <h3>Connexion administrateur</h3>
              <p className="small muted">Accédez au panel avec votre email et mot de passe (sans Discord ni clé API).</p>
              <input
                className="input"
                type="email"
                placeholder="Email administrateur"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
              />
              <input
                className="input"
                type="password"
                placeholder="Mot de passe"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              <button className="btn primary" type="submit" disabled={busy || !email.trim() || !password}>
                {busy ? 'Connexion…' : 'Se connecter au panel admin'}
              </button>
            </form>
            {discordReady ? (
              <a className="btn primary lg discord" href={`/api/auth/discord?next=${encodeURIComponent(next)}`}>
                Se connecter avec Discord
              </a>
            ) : (
              <div className="banner warn small">
                Connexion Discord indisponible : renseignez <code>DISCORD_CLIENT_ID</code>, <code>DISCORD_CLIENT_SECRET</code> et{' '}
                <code>DISCORD_REDIRECT_URI</code> dans <b>Settings → Environment variables</b>. En attendant, l’Owner peut activer son
                compte avec le jeton ci-dessous.
              </div>
            )}
            <p className="small muted">
              Le bouton Discord redirige vers <code>/api/auth/discord</code> (OAuth2 complet côté serveur, jeton jamais exposé au
              navigateur).
            </p>
          </>
        )}

        {setupAvailable && !me?.user && (
          <form className="stack" style={{ gap: 10 }} onSubmit={activateOwner}>
            <h3>Activation Owner</h3>
            <p className="small muted">
              Aucun Owner n’est encore activé. Renseignez le jeton d’installation (<code>OWNER_SETUP_TOKEN</code>) pour lier le compte{' '}
              <b>{config?.site?.supportEmail || 'Owner'}</b> au rôle OWNER.
            </p>
            <input
              className="input"
              type="password"
              placeholder="OWNER_SETUP_TOKEN"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
            />
            <input
              className="input"
              type="password"
              placeholder="Mot de passe administrateur (8 caractères min.)"
              value={setupPassword}
              onChange={(e) => setSetupPassword(e.target.value)}
              autoComplete="new-password"
            />
            <button className="btn" type="submit" disabled={busy || !token.trim()}>
              {busy ? 'Activation…' : 'Activer le compte Owner'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
