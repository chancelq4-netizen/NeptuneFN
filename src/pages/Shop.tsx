import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { Empty, ErrorBanner, Spinner} from '../lib/ui';
import { useAuth } from '../state/auth';

type Product = {
  id: string;
  slug: string;
  name: string;
  tagline?: string;
  description?: string;
  category: string;
  priceCents: number;
  currency: string;
  imageUrl?: string;
  badge?: string;
  licenseCount: number;
  licenseDurationDays: number;
  featured?: boolean;
  hasDownload?: boolean;
};

export default function Shop() {
  const { config } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<{ id: string; label: string; description?: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('featured');

  useEffect(() => {
    let cancelled = false;
    api<{ products: Product[]; categories: any[] }>('/shop/products')
      .then((data) => {
        if (cancelled) return;
        setProducts(data.products || []);
        setCategories(data.categories || []);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    let list = products.filter((p) => {
      if (category !== 'all' && p.category !== category) return false;
      if (!needle) return true;
      return `${p.name} ${p.tagline || ''} ${p.description || ''}`.toLowerCase().includes(needle);
    });
    if (sort === 'price_asc') list = [...list].sort((a, b) => a.priceCents - b.priceCents);
    if (sort === 'price_desc') list = [...list].sort((a, b) => b.priceCents - a.priceCents);
    if (sort === 'new') list = [...list].sort((a, b) => (a.featured === b.featured ? 0 : a.featured ? -1 : 1));
    return list;
  }, [products, category, search, sort]);

  return (
    <div className="stack" style={{ gap: 30 }}>
      <section className="hero card">
        <div className="hero-inner">
          <span className="pill">Boutique spécialisée · univers Fortnite</span>
          <h1 className="hero-title">
            Des outils <span className="grad">nouvelle génération</span> pour votre setup Fortnite.
          </h1>
          <p className="muted hero-sub">
            {config?.site?.tagline ||
              'Outils, logiciels, applications et services numériques sélectionnés. Paiement sécurisé, licence instantanée, activation sur votre application Neptune FN.'}
          </p>
          <div className="row wrap" style={{ gap: 12, marginTop: 20 }}>
            <a href="#catalogue" className="btn primary">
              Découvrir la boutique
            </a>
            <Link to="/developers" className="btn">
              API Neptune FN
            </Link>
          </div>
          <div className="row wrap hero-facts">
            <div>
              <b>Livraison instantanée</b>
              <span className="small muted">Licence générée dès le paiement</span>
            </div>
            <div>
              <b>Licence vérifiée en ligne</b>
              <span className="small muted">API v1 · activation par machine</span>
            </div>
            <div>
              <b>Support humain</b>
              <span className="small muted">Tickets suivis par l’équipe</span>
            </div>
          </div>
        </div>
      </section>

      <section id="catalogue" className="stack" style={{ gap: 16 }}>
        <div className="row between wrap" style={{ gap: 12 }}>
          <div>
            <h2>Catalogue</h2>
            <p className="muted small">Produits numériques indépendants — aucun logo officiel n’est utilisé.</p>
          </div>
          <div className="row wrap" style={{ gap: 10 }}>
            <input
              className="input"
              placeholder="Rechercher un produit…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 220 }}
              aria-label="Rechercher"
            />
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Trier">
              <option value="featured">Sélection Neptune</option>
              <option value="price_asc">Prix croissant</option>
              <option value="price_desc">Prix décroissant</option>
            </select>
          </div>
        </div>

        <div className="tabs wrap">
          <button className={`tab ${category === 'all' ? 'active' : ''}`} onClick={() => setCategory('all')}>
            Tout
          </button>
          {categories.map((c) => (
            <button key={c.id} className={`tab ${category === c.id ? 'active' : ''}`} onClick={() => setCategory(c.id)}>
              {c.label}
            </button>
          ))}
        </div>

        <ErrorBanner message={error} />

        {loading ? (
          <Spinner />
        ) : visible.length === 0 ? (
          <Empty>Aucun produit ne correspond à votre recherche.</Empty>
        ) : (
          <div className="grid products">
            {visible.map((p) => (
              <article key={p.id} className="card product-card">
                <div className="product-media">
                  {p.imageUrl ? (
                    <img src={p.imageUrl} alt={p.name} loading="lazy" />
                  ) : (
                    <span className="product-glyph">{p.name.slice(0, 1)}</span>
                  )}
                  <div className="product-tags">
                    {p.badge && <span className="badge ice">{p.badge}</span>}
                    {p.featured && <span className="badge violet">Sélection</span>}
                  </div>
                </div>
                <div className="product-body">
                  <div className="row between">
                    <h3>{p.name}</h3>
                    <span className="price">{fmtMoney(p.priceCents, p.currency)}</span>
                  </div>
                  <p className="muted small">{p.tagline || p.description?.slice(0, 90) || 'Produit numérique Neptune FN'}</p>
                  <div className="row between" style={{ marginTop: 'auto' }}>
                    <span className="small muted">
                      {p.licenseCount > 0 ? `${p.licenseCount} licence${p.licenseCount > 1 ? 's' : ''} disponible${p.licenseCount > 1 ? 's' : ''}` : 'Rupture de stock'}
                      {p.licenseDurationDays ? ` · ${p.licenseDurationDays} j` : ' · à vie'}
                    </span>
                    <Link to={`/product/${p.slug}`} className="btn sm">
                      Voir
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="card independent">
        <div>
          <h3>Une boutique indépendante</h3>
          <p className="muted small">
            {config?.site?.legalNotice ||
              'NEPTUNE FN est un projet indépendant. Nous ne sommes ni affiliés, ni sponsorisés, ni approuvés par Epic Games, et n’utilisons aucun logo ou élément officiel sans autorisation.'}
          </p>
        </div>
      </section>
    </div>
  );
}
