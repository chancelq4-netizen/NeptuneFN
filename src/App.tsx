import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './state/auth';
import { Avatar } from './lib/ui';
import Shop from './pages/Shop';
import ProductPage from './pages/Product';
import Login from './pages/Login';
import Account from './pages/Account';
import Developers from './pages/Developers';
import AdminApp from './admin/AdminApp';

function PublicLayout() {
  const { me, config, logout } = useAuth();
  const location = useLocation();
  const maintenance = config?.maintenance;

  return (
    <div className="shell">
      <div className="bg-glow" aria-hidden="true" />
      <header className="topbar">
        <div className="container row between">
          <Link to="/" className="brand">
            <span className="brand-mark">N</span>
            <span className="brand-text">
              NEPTUNE <b>FN</b>
            </span>
          </Link>
          <nav className="nav">
            <NavLink to="/" end>
              Boutique
            </NavLink>
            <NavLink to="/developers">Developer API</NavLink>
            {me?.user && <NavLink to="/account">Mon espace</NavLink>}
            {me?.role && <NavLink to="/admin">Panel</NavLink>}
          </nav>
          <div className="row" style={{ gap: 10 }}>
            {me?.user ? (
              <>
                <Link to="/account" className="row" style={{ gap: 8 }} title={me.user.display_name || me.user.username}>
                  <Avatar name={me.user.display_name || me.user.username} src={me.user.avatar} size="sm" />
                  <span className="small hide-sm">{me.user.display_name || me.user.username}</span>
                </Link>
                <button className="btn sm ghost" onClick={() => logout()}>
                  Déconnexion
                </button>
              </>
            ) : (
              <Link to="/login" className="btn sm">
                Connexion
              </Link>
            )}
          </div>
        </div>
      </header>

      {maintenance?.enabled && !location.pathname.startsWith('/admin') && me?.role !== 'owner' && (
        <div className="container" style={{ paddingTop: 16 }}>
          <div className="banner warn">
            <b>Maintenance en cours.</b> {maintenance.message || 'Certaines fonctionnalités peuvent être indisponibles.'}
          </div>
        </div>
      )}

      <main className="container" style={{ padding: '26px 0 60px', flex: 1 }}>
        <Outlet />
      </main>

      <footer className="footer">
        <div className="container row between wrap" style={{ gap: 16 }}>
          <div className="small muted">
            © {new Date().getFullYear()} {config?.site?.shopName || 'NEPTUNE FN'} — boutique numérique indépendante.
            <br />
            {config?.site?.legalNotice ||
              'NEPTUNE FN n’est ni affilié, ni sponsorisé, ni approuvé par Epic Games. Les marques citées appartiennent à leurs détenteurs.'}
          </div>
          <div className="row wrap" style={{ gap: 16 }}>
            <Link to="/developers" className="small muted">
              API
            </Link>
            <a href="/api/docs" target="_blank" rel="noreferrer" className="small muted">
              Documentation JSON
            </a>
            <a href={`mailto:${config?.site?.supportEmail || 'support@neptunefn.com'}`} className="small muted">
              Support
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Shop />} />
        <Route path="/product/:slug" element={<ProductPage />} />
        <Route path="/login" element={<Login />} />
        <Route path="/developers" element={<Developers />} />
        <Route path="/account" element={<Account />} />
        <Route path="/support/:id" element={<Account />} />
      </Route>
      <Route path="/admin/*" element={<AdminApp />} />
      <Route
        path="*"
        element={
          <div className="shell">
            <div className="container" style={{ padding: '80px 0', textAlign: 'center' }}>
              <h1>404</h1>
              <p className="muted" style={{ margin: '10px 0 20px' }}>
                Cette page n’existe pas.
              </p>
              <Link to="/" className="btn primary">
                Retour à la boutique
              </Link>
            </div>
          </div>
        }
      />
    </Routes>
  );
}
