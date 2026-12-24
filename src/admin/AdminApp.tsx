import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../state/auth';
import { Avatar, RoleBadge, Spinner } from '../lib/ui';
import AdminDashboard from './sections/AdminDashboard';
import AdminFortniteShop from './sections/AdminFortniteShop';
import AdminTeam from './sections/AdminTeam';
import AdminTickets from './sections/AdminTickets';
import AdminUsers from './sections/AdminUsers';
import AdminProducts from './sections/AdminProducts';
import AdminPacks from './sections/AdminPacks';
import AdminOrders from './sections/AdminOrders';
import AdminPayments from './sections/AdminPayments';
import AdminLicenses from './sections/AdminLicenses';
import AdminApi from './sections/AdminApi';
import AdminBans from './sections/AdminBans';
import AdminMaintenance from './sections/AdminMaintenance';
import AdminNotifications from './sections/AdminNotifications';
import AdminStats from './sections/AdminStats';
import AdminLogs from './sections/AdminLogs';
import AdminSettings from './sections/AdminSettings';

type NavItem = { to: string; label: string; perm: string; end?: boolean };

const NAV: NavItem[] = [
  { to: '', label: 'Dashboard', perm: 'dashboard.view', end: true },
  { to: 'users', label: 'Users', perm: 'users.view' },
  { to: 'team', label: 'Admin Team', perm: 'team.view' },
  { to: 'products', label: 'Products', perm: 'products.view' },
  { to: 'packs', label: 'Packs', perm: 'products.view' },
  { to: 'shop', label: 'Fortnite Shop', perm: 'products.manage' },
  { to: 'orders', label: 'Orders', perm: 'orders.view' },
  { to: 'payments', label: 'Payments', perm: 'payments.view' },
  { to: 'licenses', label: 'Licenses', perm: 'licenses.view' },
  { to: 'api', label: 'API Management', perm: 'api.manage' },
  { to: 'tickets', label: 'Tickets', perm: 'tickets.view' },
  { to: 'bans', label: 'Bans', perm: 'bans.view' },
  { to: 'maintenance', label: 'Maintenance', perm: 'maintenance.view' },
  { to: 'notifications', label: 'Notifications', perm: 'notifications.view' },
  { to: 'statistics', label: 'Statistics', perm: 'statistics.view' },
  { to: 'logs', label: 'Admin Logs', perm: 'logs.view' },
  { to: 'settings', label: 'Settings', perm: 'settings.view' },
];

export default function AdminApp() {
  const { me, loading, can, logout } = useAuth();

  if (loading) return <Spinner label="Vérification de l’accès…" />;

  if (!me?.user) {
    return (
      <div className="shell auth-gate">
        <div className="card stack" style={{ gap: 14, maxWidth: 420 }}>
          <h1>Panel administrateur</h1>
          <p className="muted small">Connectez-vous avec votre email et mot de passe administrateur pour accéder au panel NEPTUNE FN.</p>
          <Link to="/login?next=/admin" className="btn primary">
            Se connecter
          </Link>
        </div>
      </div>
    );
  }

  if (!me.role) {
    return (
      <div className="shell auth-gate">
        <div className="card stack" style={{ gap: 14, maxWidth: 480 }}>
          <h1>Accès refusé</h1>
          <p className="muted small">
            Votre compte Discord n’est pas membre du staff. Demandez à un Owner de vous ajouter via <b>Admin Team</b>.
          </p>
          <Link to="/" className="btn">
            Retour à la boutique
          </Link>
        </div>
      </div>
    );
  }

  const items = NAV.filter((item) => can(item.perm));

  return (
    <div className="admin-shell">
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-mark">N</span>
          <span className="brand-text">
            NEPTUNE <b>FN</b>
          </span>
        </Link>
        <div className="sidebar-section small muted">Administration</div>
        <nav className="side-nav">
          {items.map((item) => (
            <NavLink key={item.label} to={item.to ? `/admin/${item.to}` : '/admin'} end={item.end}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="row" style={{ gap: 8 }}>
            <Avatar name={me.user.display_name || me.user.username} src={me.user.avatar} size="sm" />
            <div className="stack" style={{ gap: 2 }}>
              <b className="small">{me.user.display_name || me.user.username}</b>
              <RoleBadge role={me.role} />
            </div>
          </div>
          {me.suspended && <div className="banner warn small">Permissions suspendues</div>}
          <div className="row" style={{ gap: 8 }}>
            <Link to="/" className="btn sm ghost">
              Site
            </Link>
            <button className="btn sm ghost" onClick={() => logout()}>
              Déconnexion
            </button>
          </div>
        </div>
      </aside>

      <div className="admin-main">
        <Routes>
          <Route index element={can('dashboard.view') ? <AdminDashboard /> : <Navigate to={`/admin/${items[0]?.to || 'settings'}`} replace />} />
          <Route path="users" element={can('users.view') ? <AdminUsers /> : <Navigate to="/admin" replace />} />
          <Route path="team" element={can('team.view') ? <AdminTeam /> : <Navigate to="/admin" replace />} />
          <Route path="products" element={can('products.view') ? <AdminProducts /> : <Navigate to="/admin" replace />} />
          <Route path="packs" element={can('products.view') ? <AdminPacks /> : <Navigate to="/admin" replace />} />
          <Route path="shop" element={can('products.manage') ? <AdminFortniteShop /> : <Navigate to="/admin" replace />} />
          <Route path="orders" element={can('orders.view') ? <AdminOrders /> : <Navigate to="/admin" replace />} />
          <Route path="payments" element={can('payments.view') ? <AdminPayments /> : <Navigate to="/admin" replace />} />
          <Route path="licenses" element={can('licenses.view') ? <AdminLicenses /> : <Navigate to="/admin" replace />} />
          <Route path="api" element={can('api.manage') ? <AdminApi /> : <Navigate to="/admin" replace />} />
          <Route path="tickets" element={can('tickets.view') ? <AdminTickets /> : <Navigate to="/admin" replace />} />
          <Route path="tickets/:id" element={can('tickets.view') ? <AdminTickets /> : <Navigate to="/admin" replace />} />
          <Route path="bans" element={can('bans.view') ? <AdminBans /> : <Navigate to="/admin" replace />} />
          <Route path="maintenance" element={can('maintenance.view') ? <AdminMaintenance /> : <Navigate to="/admin" replace />} />
          <Route path="notifications" element={can('notifications.view') ? <AdminNotifications /> : <Navigate to="/admin" replace />} />
          <Route path="statistics" element={can('statistics.view') ? <AdminStats /> : <Navigate to="/admin" replace />} />
          <Route path="logs" element={can('logs.view') ? <AdminLogs /> : <Navigate to="/admin" replace />} />
          <Route path="settings" element={can('settings.view') ? <AdminSettings /> : <Navigate to="/admin" replace />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </div>
    </div>
  );
}
