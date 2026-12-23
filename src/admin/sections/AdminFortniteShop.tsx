import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../lib/api';
import { mut } from '../util';
import { Empty, ErrorBanner, Modal, Spinner, useToast } from '../../lib/ui';

type Category = { id: string; label: string; description?: string };
type ShopProduct = { id: string; name: string; category?: string; categoryLabel?: string; priceCents?: number; active?: boolean | number; featured?: boolean | number; badge?: string | null };

export default function AdminFortniteShop() {
  const toast = useToast();
  const [products, setProducts] = useState<ShopProduct[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ index: number; cat: Category } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  const load = useCallback(() => {
    Promise.all([api<{ products: ShopProduct[]; categories?: Category[] }>('/admin/products'), api<{ categories?: Category[] }>('/admin/settings').catch(() => ({ categories: undefined as Category[] | undefined }))])
      .then(([p, s]) => {
        setProducts(p.products || []);
        setCategories(p.categories?.length ? p.categories : s.categories || []);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(load, [load]);

  const saveCategories = async (next: Category[], msg: string) => {
    try {
      await mut('PUT', '/admin/settings/categories', { categories: next });
      toast.push(msg, 'ok');
      load();
    } catch (err) {
      toast.push(errorMessage(err), 'err');
    }
  };

  const submitCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const next = [...categories];
    const cat = editing.cat;
    if (editing.index < 0) next.push(cat);
    else next[editing.index] = cat;
    setEditing(null);
    await saveCategories(next, editing.index < 0 ? 'Catégorie ajoutée.' : 'Catégorie mise à jour.');
  };

  const removeCategory = async () => {
    if (deleting === null) return;
    const next = categories.filter((_, i) => i !== deleting);
    setDeleting(null);
    await saveCategories(next, 'Catégorie supprimée.');
  };

  const featured = (products || []).filter((p) => p.featured);
  const activeCount = (products || []).filter((p) => p.active).length;

  if (error) return <ErrorBanner message={error} />;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row between wrap" style={{ gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24 }}>Fortnite Shop</h1>
          <p className="muted small">Identité de la boutique spécialisée Fortnite, catégories configurables et vitrine.</p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link to="/shop" className="btn sm ghost">
            Voir la boutique
          </Link>
          <Link to="/admin/products" className="btn sm ghost">
            Gérer les produits
          </Link>
        </div>
      </div>

      <div className="banner small">
        Boutique indépendante spécialisée dans l’univers Fortnite. Aucun logo ou élément officiel Epic Games / Fortnite n’est utilisé sans autorisation, et
        NEPTUNE FN ne revendique aucune affiliation avec Epic Games.
      </div>

      {!products ? (
        <Spinner />
      ) : (
        <>
          <div className="grid cols-3">
            <div className="card stack" style={{ gap: 4 }}>
              <span className="small muted">Produits actifs en boutique</span>
              <b style={{ fontSize: 24 }}>{activeCount}</b>
              <span className="small muted">sur {products.length} produits au catalogue</span>
            </div>
            <div className="card stack" style={{ gap: 4 }}>
              <span className="small muted">Mise à la une</span>
              <b style={{ fontSize: 24 }}>{featured.length}</b>
              <span className="small muted">présentés en vitrine</span>
            </div>
            <div className="card stack" style={{ gap: 4 }}>
              <span className="small muted">Catégories</span>
              <b style={{ fontSize: 24 }}>{categories.length}</b>
              <span className="small muted">configurables</span>
            </div>
          </div>

          <div className="card stack" style={{ gap: 10 }}>
            <div className="row between wrap" style={{ gap: 8 }}>
              <h2 style={{ fontSize: 18 }}>Catégories Fortnite</h2>
              <button
                className="btn sm primary"
                onClick={() => setEditing({ index: -1, cat: { id: '', label: '', description: '' } })}
                disabled={categories.length >= 12}
              >
                + Ajouter une catégorie
              </button>
            </div>
            {categories.length === 0 ? (
              <Empty>Aucune catégorie définie.</Empty>
            ) : (
              <div className="grid cols-2">
                {categories.map((c, i) => (
                  <div key={`${c.id}-${i}`} className="card row between" style={{ gap: 10 }}>
                    <div className="stack" style={{ gap: 2 }}>
                      <b>{c.label}</b>
                      <code className="small muted">{c.id}</code>
                      {c.description && <span className="small muted">{c.description}</span>}
                    </div>
                    <div className="row wrap" style={{ gap: 4 }}>
                      <button className="btn sm ghost" onClick={() => setEditing({ index: i, cat: { ...c } })}>
                        Modifier
                      </button>
                      <button className="btn sm danger" onClick={() => setDeleting(i)} disabled={categories.length <= 1}>
                        Supprimer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="small muted">
              Exemples recommandés : Outils Fortnite, Logiciels, Applications, Services, Abonnements, Autres produits numériques. Les produits utilisent ces
              catégories dans la boutique publique.
            </p>
          </div>

          <div className="card stack" style={{ gap: 10 }}>
            <h2 style={{ fontSize: 18 }}>Produits mis à la une</h2>
            {featured.length === 0 ? (
              <Empty>Aucun produit mis à la une. Activez « Mettre à la une » depuis la rubrique Products.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th>Catégorie</th>
                      <th>Badge</th>
                      <th>Statut</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {featured.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <b>{p.name}</b>
                        </td>
                        <td className="small muted">{p.categoryLabel || p.category || '—'}</td>
                        <td>{p.badge ? <span className="badge">{p.badge}</span> : <span className="small muted">—</span>}</td>
                        <td>
                          <span className={`badge ${p.active ? 'good' : ''}`}>{p.active ? 'Actif' : 'Brouillon'}</span>
                        </td>
                        <td>
                          <button
                            className="btn sm ghost"
                            onClick={() =>
                              mut('PATCH', `/admin/products/${p.id}`, { featured: 0 })
                                .then(() => {
                                  toast.push('Retiré de la vitrine.', 'ok');
                                  load();
                                })
                                .catch((err) => toast.push(errorMessage(err), 'err'))
                            }
                          >
                            Retirer de la une
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {editing && (
        <Modal title={editing.index < 0 ? 'Nouvelle catégorie' : 'Modifier la catégorie'} onClose={() => setEditing(null)}>
          <form className="stack" style={{ gap: 12 }} onSubmit={submitCategory}>
            <label className="field">
              <span>Libellé *</span>
              <input className="input" required value={editing.cat.label} onChange={(e) => setEditing({ ...editing, cat: { ...editing.cat, label: e.target.value } })} />
            </label>
            <label className="field">
              <span>Identifiant (optionnel, généré depuis le libellé)</span>
              <input className="input" value={editing.cat.id} onChange={(e) => setEditing({ ...editing, cat: { ...editing.cat, id: e.target.value } })} disabled={editing.index >= 0} placeholder="fortnite-tools" />
            </label>
            <label className="field">
              <span>Description</span>
              <input className="input" value={editing.cat.description || ''} onChange={(e) => setEditing({ ...editing, cat: { ...editing.cat, description: e.target.value } })} />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn ghost" onClick={() => setEditing(null)}>
                Annuler
              </button>
              <button type="submit" className="btn primary">
                Enregistrer
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleting !== null && (
        <Modal title="Supprimer la catégorie ?" onClose={() => setDeleting(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <p className="small muted">
              La catégorie « {categories[deleting]?.label} » sera retirée de la boutique. Les produits existants de cette catégorie restent enregistrés et
              pourront être reclassés depuis Products.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setDeleting(null)}>
                Annuler
              </button>
              <button className="btn danger" onClick={removeCategory}>
                Supprimer
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
