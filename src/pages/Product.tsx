import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage, post } from '../lib/api';
import { fmtMoney } from '../lib/format';
import { Empty, ErrorBanner, Spinner, useToast } from '../lib/ui';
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
  gallery?: string[];
  videoUrl?: string;
  model3dUrl?: string;
  version?: string;
  installInstructions?: string;
  compatibility?: string;
  licenseCount: number;
  licenseDurationDays: number;
  maxActivations: number;
  badge?: string;
  featured?: boolean;
  stripePriceId?: string | null;
  hasDownload?: boolean;
};

export default function ProductPage() {
  const { slug } = useParams();
  const { me, config } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [buying, setBuying] = useState(false);
  const [activeImage, setActiveImage] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    api<{ product: Product }>(`/shop/products/${slug}`)
      .then((d) => setProduct(d.product))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [slug]);

  const buy = async () => {
    if (!product) return;
    if (!me?.user) {
      navigate(`/login?next=/product/${product.slug}`);
      return;
    }
    setBuying(true);
    setError(null);
    try {
      const res = await post<{ mode: string; checkoutUrl?: string; orderRef?: string; message?: string }>('/shop/checkout', {
        productId: product.id,
      });
      if (res.mode === 'stripe' && res.checkoutUrl) {
        window.location.href = res.checkoutUrl;
        return;
      }
      toast.push(
        res.mode === 'simulation'
          ? `Paiement simulé (Stripe non configuré). Licence émise pour ${res.orderRef}.`
          : 'Commande enregistrée.',
        'ok',
      );
      navigate('/account?tab=licenses');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBuying(false);
    }
  };

  if (loading) return <Spinner />;
  if (!product) return <Empty>{error || 'Produit introuvable.'}</Empty>;

  const images = [product.imageUrl, ...(product.gallery || [])].filter(Boolean) as string[];
  const shown = activeImage || images[0] || null;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <Link to="/" className="small muted">
        ← Retour à la boutique
      </Link>
      <ErrorBanner message={error} />

      <div className="grid product-layout">
        <div className="stack" style={{ gap: 14 }}>
          <div className="card product-hero-media">
            {shown ? <img src={shown} alt={product.name} /> : <span className="product-glyph xl">{product.name.slice(0, 1)}</span>}
            {product.videoUrl && (
              <a className="btn sm ghost" href={product.videoUrl} target="_blank" rel="noreferrer">
                ▶ Vidéo de présentation
              </a>
            )}
          </div>
          {images.length > 1 && (
            <div className="row wrap" style={{ gap: 8 }}>
              {images.map((src) => (
                <button key={src} className={`thumb ${shown === src ? 'active' : ''}`} onClick={() => setActiveImage(src)}>
                  <img src={src} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card product-panel stack" style={{ gap: 14 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            {product.badge && <span className="badge ice">{product.badge}</span>}
            {product.featured && <span className="badge violet">Sélection Neptune</span>}
            {product.version && <span className="badge">v{product.version}</span>}
          </div>
          <h1>{product.name}</h1>
          {product.tagline && <p className="muted">{product.tagline}</p>}
          <div className="row between" style={{ marginTop: 6 }}>
            <span className="price lg">{fmtMoney(product.priceCents, product.currency)}</span>
            <span className={`badge ${product.licenseCount > 0 ? 'good' : 'bad'}`}>
              {product.licenseCount > 0 ? `${product.licenseCount} en stock` : 'Épuisé'}
            </span>
          </div>

          <div className="specs">
            <div>
              <span className="muted small">Durée de licence</span>
              <b>{product.licenseDurationDays ? `${product.licenseDurationDays} jours` : 'À vie'}</b>
            </div>
            <div>
              <span className="muted small">Activations max.</span>
              <b>{product.maxActivations}</b>
            </div>
            <div>
              <span className="muted small">Compatibilité</span>
              <b>{product.compatibility || 'Windows'}</b>
            </div>
            <div>
              <span className="muted small">Tarif Stripe</span>
              <b>{product.stripePriceId ? product.stripePriceId : 'Prix dynamique'}</b>
            </div>
          </div>

          <button className="btn primary lg" onClick={buy} disabled={buying || product.licenseCount <= 0}>
            {buying ? 'Préparation du paiement…' : product.licenseCount <= 0 ? 'Stock épuisé' : me?.user ? 'Acheter maintenant' : 'Se connecter pour acheter'}
          </button>
          <p className="small muted" style={{ marginTop: -4 }}>
            {config?.stripe?.enabled
              ? 'Paiement sécurisé via Stripe. La licence est générée automatiquement après confirmation du webhook.'
              : 'Stripe n’est pas encore configuré : les achats sont enregistrés en mode simulation explicite et la licence est émise immédiatement.'}
          </p>
        </div>
      </div>

      <div className="grid two">
        <section className="card stack" style={{ gap: 12 }}>
          <h3>Description</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{product.description || 'Aucune description fournie.'}</p>
        </section>

        <section className="card stack" style={{ gap: 12 }}>
          <h3>Installation & activation</h3>
          <p style={{ whiteSpace: 'pre-wrap' }} className="small">
            {product.installInstructions || 'Instructions d’installation communiquées après l’achat dans votre espace client.'}
          </p>
          <div className="notice">
            <b>Téléchargement sécurisé :</b> le lien d’installation est débloqué dans votre espace client dès que votre licence est active.
          </div>
          {product.model3dUrl && (
            <a className="btn sm" href={product.model3dUrl} target="_blank" rel="noreferrer">
              Présentation 3D
            </a>
          )}
        </section>
      </div>

      <div className="card independent">
        <p className="small muted">
          {config?.site?.legalNotice ||
            'NEPTUNE FN est une boutique indépendante, non affiliée à Epic Games. Les produits proposés ne contiennent aucun élément officiel Fortnite.'}
        </p>
      </div>
    </div>
  );
}
