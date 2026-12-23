export const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export const fmtRelative = (iso?: string | null) => {
  if (!iso) return 'jamais';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'jamais';
  const diff = Math.round((Date.now() - t) / 1000);
  if (diff < 60) return 'à l’instant';
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  return `il y a ${Math.floor(diff / 86400)} j`;
};

export const fmtMoney = (cents?: number | null, currency = 'EUR') => {
  const value = Number(cents || 0) / 100;
  return value.toLocaleString('fr-FR', { style: 'currency', currency });
};

export const fmtBytes = (n?: number | null) => {
  const v = Number(n || 0);
  if (v < 1024) return `${v} o`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} Ko`;
  return `${(v / (1024 * 1024)).toFixed(1)} Mo`;
};

export const isOnline = (iso?: string | null) => {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < 5 * 60 * 1000;
};

export const INITIALS = (name?: string | null) => {
  if (!name) return '??';
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || '??';
};

export const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  paid: 'Payé',
  fulfilled: 'Livré',
  cancelled: 'Annulé',
  refunded: 'Remboursé',
  failed: 'Échoué',
  simulated: 'Simulé (test)',
  active: 'Active',
  expired: 'Expirée',
  revoked: 'Révoquée',
  open: 'Ouvert',
  in_progress: 'En cours',
  resolved: 'Résolu',
  closed: 'Fermé',
};

export const TICKET_STATUS: Record<string, string> = {
  open: 'Ouvert',
  pending: 'En attente',
  in_progress: 'En cours',
  resolved: 'Résolu',
  closed: 'Fermé',
};

export const TICKET_PRIORITY: Record<string, string> = {
  low: 'Faible',
  normal: 'Normale',
  high: 'Haute',
  urgent: 'Urgente',
};

export const TICKET_CATEGORY: Record<string, string> = {
  payment: 'Problème de paiement',
  license: 'Problème de licence',
  activation: 'Problème d’activation',
  fortnite_product: 'Problème avec un produit Fortnite',
  login: 'Problème de connexion',
  refund: 'Remboursement',
  other: 'Autre demande',
};

export const ROLE_LABEL: Record<string, string> = {
  owner: 'OWNER',
  'co-owner': 'CO-OWNER',
  staff: 'STAFF',
  help: 'HELP',
};

export function fileToBase64(file: File): Promise<{ filename: string; mime: string; size: number; content: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const content = result.includes(',') ? result.split(',')[1] : '';
      resolve({ filename: file.name.slice(0, 120), mime: file.type || 'application/octet-stream', size: file.size, content });
    };
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });
}
