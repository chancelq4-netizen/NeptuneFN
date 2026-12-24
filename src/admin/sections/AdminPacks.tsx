import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { ErrorBanner, Spinner, useToast } from '../../lib/ui';
import { mut } from '../util';

type Pack = { id: string; name: string; licenseCount: number; imageUrl?: string | null };
type Photo = { id: string; filename: string; url: string };
type CodeRow = { id: string; code: string; createdAt?: string; source?: string };

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture de l’image impossible.'));
    reader.readAsDataURL(file);
  });
}

export default function AdminPacks() {
  const toast = useToast();
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [packId, setPackId] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [codes, setCodes] = useState<CodeRow[]>([]);
  const [availableCount, setAvailableCount] = useState(0);
  const [usedCount, setUsedCount] = useState(0);
  const [importText, setImportText] = useState('');
  const [genCount, setGenCount] = useState('10');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ products: Pack[] }>('/admin/products')
      .then((d) => {
        const list = d.products || [];
        setPacks(list);
        if (list.length && !packId) setPackId(list[0].id);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const loadPack = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const [ph, cd] = await Promise.all([
        api<{ photos: Photo[] }>(`/admin/products/${id}/photos`),
        api<{ codes: CodeRow[]; availableCount: number; usedCount: number }>(`/admin/products/${id}/codes`),
      ]);
      setPhotos(ph.photos || []);
      setCodes(cd.codes || []);
      setAvailableCount(cd.availableCount || 0);
      setUsedCount(cd.usedCount || 0);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (packId) loadPack(packId);
  }, [packId, loadPack]);

  const uploadPhotos = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !packId) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await Promise.all(
        files.slice(0, 12).map(async (f) => ({ filename: f.name, dataUrl: await fileToDataUrl(f) })),
      );
      await mut('POST', `/admin/products/${packId}/photos`, { photos: payload });
      toast.push(`${payload.length} photo(s) ajoutée(s).`, 'ok');
      await loadPack(packId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removePhoto = async (id: string) => {
    setBusy(true);
    try {
      await mut('DELETE', `/admin/products/${packId}/photos/${id}`);
      await loadPack(packId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const importCodes = async () => {
    if (!packId || !importText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await mut<{ added: number; skipped: number; stock: number }>('POST', `/admin/products/${packId}/codes`, {
        codes: importText,
      });
      toast.push(`${res.added} code(s) ajouté(s), ${res.skipped} doublon(s) ignoré(s).`, 'ok');
      setImportText('');
      await loadPack(packId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const generateCodes = async () => {
    if (!packId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await mut<{ added: number; stock: number }>('POST', `/admin/products/${packId}/codes/generate`, {
        count: Number(genCount) || 1,
      });
      toast.push(`${res.added} code(s) généré(s) gratuitement.`, 'ok');
      await loadPack(packId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const claimCode = async () => {
    if (!packId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await mut<{ license: { code: string }; orderRef: string }>('POST', `/admin/products/${packId}/codes/claim`, {});
      toast.push(`Code gratuit obtenu : ${res.license.code}. Il est aussi dans votre espace.`, 'ok');
      await loadPack(packId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteCode = async (id: string) => {
    setBusy(true);
    try {
      await mut('DELETE', `/admin/products/${packId}/codes/${id}`);
      await loadPack(packId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (packs === null) return <Spinner />;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row between wrap" style={{ gap: 12 }}>
        <div>
          <h1>Packs &amp; codes</h1>
          <p className="muted small">Photos du pack, import de codes par milliers, codes disponibles retirés automatiquement après paiement.</p>
        </div>
        <select className="input" style={{ maxWidth: 320 }} value={packId} onChange={(e) => setPackId(e.target.value)}>
          {packs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.licenseCount} en stock)
            </option>
          ))}
        </select>
      </div>

      <ErrorBanner message={error} />

      {!packs.length && <div className="card">Créez d’abord un produit dans Products.</div>}

      {packId && (
        <>
          <div className="grid two">
            <section className="card stack" style={{ gap: 12 }}>
              <h3>Photos du pack</h3>
              <div className="row wrap" style={{ gap: 8 }}>
                {photos.map((p) => (
                  <div key={p.id} className="stack" style={{ gap: 4, width: 120 }}>
                    <img src={p.url} alt={p.filename} style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 8 }} />
                    <button className="btn sm ghost" disabled={busy} onClick={() => removePhoto(p.id)}>
                      Retirer
                    </button>
                  </div>
                ))}
                {!photos.length && <span className="small muted">Aucune photo pour ce pack.</span>}
              </div>
              <input type="file" accept="image/*" multiple disabled={busy} onChange={uploadPhotos} />
              <p className="small muted">Formats images (JPG, PNG, WebP). Maximum 12 photos par envoi, visibles sur la boutique.</p>
            </section>

            <section className="card stack" style={{ gap: 12 }}>
              <h3>Génération &amp; prise gratuite (admin)</h3>
              <div className="row wrap" style={{ gap: 8 }}>
                <input className="input" style={{ width: 110 }} type="number" min={1} max={1000} value={genCount} onChange={(e) => setGenCount(e.target.value)} />
                <button className="btn" disabled={busy} onClick={generateCodes}>
                  Générer gratuitement
                </button>
                <button className="btn primary" disabled={busy || availableCount === 0} onClick={claimCode}>
                  Prendre un code gratuitement
                </button>
              </div>
              <p className="small muted">
                Disponibles : <b>{availableCount}</b> · Utilisés : <b>{usedCount}</b>. Un code pris gratuitement est retiré de la liste et ajouté à votre espace.
              </p>
            </section>
          </div>

          <section className="card stack" style={{ gap: 12 }}>
            <h3>Importer des codes (jusqu’à 10 000)</h3>
            <p className="small muted">Un code par ligne (ou séparés par virgules / espaces). Les doublons sont ignorés.</p>
            <textarea
              className="input"
              rows={5}
              placeholder={'NEPTUNE-FN-AAAA-BBBB-CCCC\nNEPTUNE-FN-DDDD-EEEE-FFFF'}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div className="row">
              <button className="btn primary" disabled={busy || !importText.trim()} onClick={importCodes}>
                {busy ? 'Import…' : 'Importer les codes'}
              </button>
            </div>
          </section>

          <section className="card stack" style={{ gap: 12 }}>
            <div className="row between">
              <h3>Codes disponibles ({availableCount})</h3>
              <span className="small muted">Seuls les codes non utilisés apparaissent ici.</span>
            </div>
            <div className="stack" style={{ gap: 6, maxHeight: 360, overflow: 'auto' }}>
              {codes.map((c) => (
                <div key={c.id} className="row between" style={{ gap: 8 }}>
                  <code>{c.code}</code>
                  <button className="btn sm ghost" disabled={busy} onClick={() => deleteCode(c.id)}>
                    Supprimer
                  </button>
                </div>
              ))}
              {!codes.length && <span className="small muted">Aucun code disponible. Importez ou générez des codes.</span>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
