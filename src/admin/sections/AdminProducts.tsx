import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { fmtMoney, TICKET_CATEGORY } from '../../lib/format';
import { ConfirmDialog, Empty, ErrorBanner, Modal, Spinner, useToast } from '../../lib/ui';
import { useAuth } from '../../state/auth';

export type AdminProduct = {
  id: string;
  slug: string;
  name: string;
  tagline?: string;
  description?: string;
  category: string;
  categoryLabel?: string;
  priceCents: number;
  currency?: string;
  stripePriceId?: string | null;
  imageUrl?: string | null;
  gallery?: string[] | null;
  videoUrl?: string | null;
  model3dUrl?: string | null;
  version?: string;
  installInstructions?: string;
  compatibility?: string;
  downloadUrl?: string | null;
  licenseCount?: number;
  licenseDurationDays?: number;
  maxActivations?: number;
  active: boolean | number;
  featured: boolean | number;
  badge?: string | null;
};

type Category = { id: string; label: string; description?: string };
type FormState = Record<string, any>;

const EMPTY: FormState = {
  name: '',
  tagline: '',
  description: '',
  category: '',
  price: '',
  currency: 'EUR',
  stripePriceId: '',
  imageUrl: '',
  gallery: '',
  videoUrl: '',
  model3dUrl: '',
  version: '1.0.0',
  installInstructions: '',
  compatibility: '',
  downloadUrl: '',
  licenseCount: 10,
  licenseDurationDays: 30,
  maxActivations: 1,
  active: true,
  featured: false,
  badge: '',
};

function toForm(p: AdminProduct): FormState {
  return {
    name: p.name,
    tagline: p.tagline || '',
    description: p.description || '',
    category: p.category,
    price: (Number(p.priceCents || 0) / 100).toFixed(2),
    currency: p.currency || 'EUR',
    stripePriceId: p.stripePriceId || '',
    imageUrl: p.imageUrl || '',
    gallery: Array.isArray(p.gallery) ? p.gallery.join('\n') : '',
    videoUrl: p.videoUrl || '',
    model3dUrl: p.model3dUrl || '',
    version: p.version || '1.0.0',
    installInstructions: p.installInstructions || '',
    compatibility: p.compatibility || '',
    downloadUrl: p.downloadUrl || '',
    licenseCount: Number(p.licenseCount || 0),
    licenseDurationDays: Number(p.licenseDurationDays ?? 30),
    maxActivations: Number(p.maxActivations || 1),
    active: Boolean(p.active),
    featured: Boolean(p.featured),
    badge: p.badge || '',
  };
}

function toPayload(f: FormState) {
  return {
    name: String(f.name || '').trim(),
    tagline: f.tagline || '',
    description: f.description || '',
    category: f.category || undefined,
    price_cents: Math.round((Number(f.price) || 0) * 100),
    currency: f.currency || 'EUR',
    stripe_price_id: f.stripePriceId || null,
    image_url: f.imageUrl || null,
    gallery: String(f.gallery || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    video_url: f.videoUrl || null,
    model3d_url: f.model3dUrl || null,
    version: f.version || '1.0.0',
    install_instructions: f.installInstructions || '',
    compatibility: f.compatibility || '',
    download_url: f.downloadUrl || null,
    license_count: Number(f.licenseCount) || 0,
    license_duration_days: Number(f.licenseDurationDays) || 0,
    max_activations: Number(f.maxActivations) || 1,
    active: f.active ? 1 : 0,
    featured: f.featured ? 1 : 0,
    badge: f.badge || null,
  };
}

export default function AdminProducts() {
  const { can } = useAuth();
  const toast = useToast();
  const [products, setProducts] = useState<AdminProduct[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [editing, setEditing] = useState<AdminProduct | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<AdminProduct | null>(null);

  const load = useCallback(() => {
    api<{ products: AdminProduct[]; categories?: Category[] }>('/admin/products')
      .then((d) => {
        setProducts(d.products || []);
        if (d.categories) setCategories(d.categories);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
    api<{ categories?: Category[] }>('/config')
      .then((d) => {
        if (d.categories?.length) setCategories((c) => (c.length ? c : d.categories!));
      })
      .catch(() => {});
    api<{ categories?: Category[] }>('/admin/settings')
      .then((d: any) => {
        if (Array.isArray(d.categories) && d.categories.length) setCategories(d.categories);
      })
      .catch(() => {});
  }, []);

  useEffect(load, [load]);

  const openNew = () => {
    setForm({ ...EMPTY, category: categories[0]?.id || '' });
    setEditing('new');
  };
  const openEdit = (p: AdminProduct) => {
    setForm(toForm(p));
    setEditing(p);
  };

  const canManage = can('products.manage');

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing === 'new') await mut('POST', '/admin/products', toPayload(form));
      else if (editing) await mut('PATCH', `/admin/products/${(editing as AdminProduct).id}`, toPayload(form));
      toast.push(editing === 'new' ? 'Produit créé.' : 'Produit mis à jour.', 'ok');
      setEditing(null);
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    } finally {
      setSaving(false);
    }
  };

  const toggle = (p: AdminProduct, field: 'active' | 'featured') =>
    mut('PATCH', `/admin/products/${p.id}`, { [field]: p[field] ? 0 : 1 })
      .then(() => {
        toast.push('Produit mis à jour.', 'ok');
        load();
      })
      .catch((err) => toast.push(errorMessage(err), 'err'));

  const remove = async () => {
    const target = deleting;
    if (!target) return;
    setDeleting(null);
    try {
      await mut('DELETE', `/admin/products/${target.id}`);
      toast.push('Produit supprimé.', 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (products || []).filter((p) => {
      if (cat && p.category !== cat) return false;
      if (!term) return true;
      return [p.name, p.slug, p.tagline, p.categoryLabel, p.category].some((v) => String(v || '').toLowerCase().includes(term));
    });
  }, [products, q, cat]);

  const catLabel = (id: string) => categories.find((c) => c.id === id)?.label || TICKET_CATEGORY[id] || id;

  if (error) return <ErrorBanner message={error} />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Products</h1>
          <p className="muted small">Catalogue complet : prix Stripe, images, vidéo, 3D, instructions, licences et téléchargement.</p>
        </div>
        {canManage && (
          <button className="btn primary" onClick={openNew}>
            + Nouveau produit
          </button>
        )}
      </div>

      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Rechercher un produit…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ maxWidth: 220 }} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Toutes les catégories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <button className="btn sm ghost" onClick={load}>
          Rafraîchir
        </button>
      </div>

      {!products ? (
        <Spinner />
      ) : filtered.length === 0 ? (
        <Empty>{products.length === 0 ? 'Aucun produit. Créez le premier produit Neptune FN.' : 'Aucun produit ne correspond à la recherche.'}</Empty>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Produit</th>
                <th>Catégorie</th>
                <th>Prix</th>
                <th>Licences</th>
                <th>Durée</th>
                <th>État</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b>
                    <div className="small muted">
                      {p.slug} · v{p.version || '1.0.0'}
                      {p.badge ? ` · ${p.badge}` : ''}
                    </div>
                  </td>
                  <td>
                    <span className="badge">{p.categoryLabel || catLabel(p.category)}</span>
                  </td>
                  <td>{fmtMoney(Number(p.priceCents || 0), p.currency)}</td>
                  <td>
                    {p.licenseCount || 0}
                    <div className="small muted">{p.maxActivations || 1} activation(s) max</div>
                  </td>
                  <td>{Number(p.licenseDurationDays || 0)} j</td>
                  <td>
                    <div className="row wrap" style={{ gap: 4 }}>
                      <span className={`badge ${p.active ? 'good' : ''}`}>{p.active ? 'Actif' : 'Brouillon'}</span>
                      {p.featured ? <span className="badge ice">À la une</span> : null}
                    </div>
                  </td>
                  <td>
                    <div className="row wrap" style={{ gap: 4 }}>
                      {canManage && (
                        <>
                          <button className="btn sm ghost" onClick={() => openEdit(p)}>
                            Modifier
                          </button>
                          <button className="btn sm ghost" onClick={() => toggle(p, 'active')}>
                            {p.active ? 'Dépublier' : 'Publier'}
                          </button>
                          <button className="btn sm ghost" onClick={() => toggle(p, 'featured')}>
                            {p.featured ? 'Retirer vedette' : 'Mettre à la une'}
                          </button>
                          <button className="btn sm danger" onClick={() => setDeleting(p)}>
                            Supprimer
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <Modal title={editing === 'new' ? 'Nouveau produit' : `Modifier — ${(editing as AdminProduct).name}`} onClose={() => setEditing(null)} wide>
          <form className="stack" style={{ gap: 12 }} onSubmit={save}>
            <div className="grid cols-2">
              <label className="field">
                <span>Nom *</span>
                <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="field">
                <span>Catégorie</span>
                <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {categories.length === 0 && <option value="">—</option>}
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="field">
              <span>Accroche</span>
              <input className="input" value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} />
            </label>
            <label className="field">
              <span>Description</span>
              <textarea className="textarea" rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>

            <div className="grid cols-3">
              <label className="field">
                <span>Prix (EUR) *</span>
                <input className="input" type="number" step="0.01" min={0} required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
              </label>
              <label className="field">
                <span>Devise</span>
                <input className="input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} />
              </label>
              <label className="field">
                <span>Tarif Stripe (price_id)</span>
                <input className="input" value={form.stripePriceId} onChange={(e) => setForm({ ...form, stripePriceId: e.target.value })} placeholder="price_…" />
              </label>
            </div>

            <div className="grid cols-3">
              <label className="field">
                <span>Version</span>
                <input className="input" value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} />
              </label>
              <label className="field">
                <span>Licences disponibles</span>
                <input className="input" type="number" min={0} value={form.licenseCount} onChange={(e) => setForm({ ...form, licenseCount: e.target.value })} />
              </label>
              <label className="field">
                <span>Durée de validité (jours)</span>
                <input className="input" type="number" min={0} value={form.licenseDurationDays} onChange={(e) => setForm({ ...form, licenseDurationDays: e.target.value })} />
              </label>
            </div>

            <label className="field">
              <span>Comptible</span>
              <input className="input" value={form.compatibility} onChange={(e) => setForm({ ...form, compatibility: e.target.value })} placeholder="Windows 10/11, Android…" />
            </label>

            <div className="grid cols-2">
              <label className="field">
                <span>Image principale (URL)</span>
                <input className="input" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} />
              </label>
              <label className="field">
                <span>Vidéo de présentation (URL)</span>
                <input className="input" value={form.videoUrl} onChange={(e) => setForm({ ...form, videoUrl: e.target.value })} />
              </label>
            </div>
            <div className="grid cols-2">
              <label className="field">
                <span>Galerie (une URL par ligne)</span>
                <textarea className="textarea" rows={2} value={form.gallery} onChange={(e) => setForm({ ...form, gallery: e.target.value })} />
              </label>
              <label className="field">
                <span>Présentation 3D (URL .glb / .gltf)</span>
                <input className="input" value={form.model3dUrl} onChange={(e) => setForm({ ...form, model3dUrl: e.target.value })} />
              </label>
            </div>

            <label className="field">
              <span>Instructions d’installation</span>
              <textarea className="textarea" rows={3} value={form.installInstructions} onChange={(e) => setForm({ ...form, installInstructions: e.target.value })} />
            </label>
            <label className="field">
              <span>Lien de téléchargement sécurisé</span>
              <input className="input" value={form.downloadUrl} onChange={(e) => setForm({ ...form, downloadUrl: e.target.value })} placeholder="https://…" />
            </label>

            <div className="grid cols-3">
              <label className="field">
                <span>Max activations</span>
                <input className="input" type="number" min={1} max={50} value={form.maxActivations} onChange={(e) => setForm({ ...form, maxActivations: e.target.value })} />
              </label>
              <label className="field">
                <span>Badge (ex. NOUVEAU)</span>
                <input className="input" value={form.badge} onChange={(e) => setForm({ ...form, badge: e.target.value })} />
              </label>
              <div className="stack" style={{ gap: 6, justifyContent: 'flex-end' }}>
                <label className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={Boolean(form.active)} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Actif (visible en boutique)
                </label>
                <label className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={Boolean(form.featured)} onChange={(e) => setForm({ ...form, featured: e.target.checked })} /> Mettre à la une
                </label>
              </div>
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn ghost" onClick={() => setEditing(null)}>
                Annuler
              </button>
              <button type="submit" className="btn primary" disabled={saving}>
                {saving ? 'Enregistrement…' : editing === 'new' ? 'Créer le produit' : 'Enregistrer les modifications'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title={`Supprimer « ${deleting.name} » ?`}
          message="Le produit et ses licences ne seront plus accessibles. Les commandes existantes sont conservées. Action journalisée et irréversible."
          confirmLabel="Supprimer définitivement"
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={remove}
        />
      )}
    </div>
  );
}

export type { AdminProduct as Product };
