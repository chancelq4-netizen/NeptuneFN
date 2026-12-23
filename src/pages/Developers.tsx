import { useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { Empty, ErrorBanner, Spinner, useToast } from '../lib/ui';

type Endpoint = {
  method: string;
  path: string;
  title?: string;
  description?: string;
  body?: Record<string, string>;
  query?: Record<string, string>;
  response?: Record<string, any>;
};

type ApiDocs = {
  title: string;
  version: string;
  baseUrl: string;
  authentication: { type: string; headers: string[]; note?: string };
  rateLimits: { perKeyPerMinute: number; perIpPerMinute: number; failedAttemptWindow?: string; headers?: string[] };
  licenseFormat?: string;
  endpoints: Endpoint[];
  errors?: { code: string; http?: number; status?: number; message?: string; description?: string }[];
  examples?: Record<string, any>;
};

function Json({ value }: { value: any }) {
  return <pre className="code">{JSON.stringify(value, null, 2)}</pre>;
}

export default function Developers() {
  const toast = useToast();
  const [docs, setDocs] = useState<ApiDocs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    setOrigin(window.location.origin);
    api<ApiDocs>('/docs')
      .then(setDocs)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!docs) return <Spinner />;

  const curl = (ep: Endpoint) => {
    const url = `${docs.baseUrl}${ep.path}`;
    const lines = [`curl -X ${ep.method} "${url}" \\`, `  -H "Authorization: Bearer $NEPTUNE_API_KEY" \\`, `  -H "Content-Type: application/json"`];
    if (ep.method !== 'GET') {
      const sample: Record<string, string> = {};
      if (ep.path.includes('revoke')) {
        sample.license_key = 'NEPTUNE-FN-XXXX-XXXX-XXXX';
        sample.reason = 'chargeback';
      } else if (ep.path.includes('status')) {
        sample.license_key = 'NEPTUNE-FN-XXXX-XXXX-XXXX';
      } else {
        sample.license_key = 'NEPTUNE-FN-XXXX-XXXX-XXXX';
        sample.machine_id = 'machine-fingerprint';
      }
      lines[2] = `  -H "Content-Type: application/json" \\`;
      lines.push(`  -d '${JSON.stringify(sample)}'`);
    } else {
      lines[1] = `  -H "Authorization: Bearer $NEPTUNE_API_KEY" \\`;
      lines[2] = `  -G --data-urlencode "license_key=NEPTUNE-FN-XXXX-XXXX-XXXX"`;
    }
    return lines.join('\n');
  };

  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.push('Copié.', 'ok'),
      () => toast.push('Copie impossible.', 'err'),
    );
  };

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <span className="pill">Developer API</span>
        <h1 style={{ marginTop: 12 }}>{docs.title}</h1>
        <p className="muted small">
          Documentation générée automatiquement depuis le serveur ({docs.version}). Toutes les requêtes doivent être émises côté serveur de
          votre application : la clé API n’est jamais exposée au navigateur.
        </p>
      </div>

      <div className="grid two">
        <section className="card stack" style={{ gap: 10 }}>
          <h3>URL de base</h3>
          <div className="row between wrap" style={{ gap: 8 }}>
            <code className="inline-code">{docs.baseUrl}</code>
            <button className="btn sm ghost" onClick={() => copy(docs.baseUrl)}>
              Copier
            </button>
          </div>
          {origin && docs.baseUrl.includes('api.neptunefn.com') && (
            <p className="small muted">
              En environnement local / déployé, l’API est aussi servie sur <code>{origin}/api/v1</code> (URL publique configurable depuis le
              panel Owner → API Management).
            </p>
          )}
          {docs.licenseFormat && (
            <p className="small muted">
              Format des clés de licence : <code>{docs.licenseFormat}</code>
            </p>
          )}
        </section>

        <section className="card stack" style={{ gap: 10 }}>
          <h3>Authentification</h3>
          <p className="small">
            Type : <b>{docs.authentication?.type}</b>
          </p>
          <ul className="list small">
            {(docs.authentication?.headers || []).map((h) => (
              <li key={h}>
                <code>{h}</code>
              </li>
            ))}
          </ul>
          {docs.authentication?.note && <p className="small muted">{docs.authentication.note}</p>}
        </section>
      </div>

      <section className="card stack" style={{ gap: 10 }}>
        <h3>Limites de requêtes</h3>
        <div className="specs">
          <div>
            <span className="muted small">Par clé API</span>
            <b>{docs.rateLimits?.perKeyPerMinute} req/min</b>
          </div>
          <div>
            <span className="muted small">Par IP</span>
            <b>{docs.rateLimits?.perIpPerMinute} req/min</b>
          </div>
          <div>
            <span className="muted small">Anti-bruteforce</span>
            <b>{docs.rateLimits?.failedAttemptWindow || '10 échecs / 5 min / licence'}</b>
          </div>
          <div>
            <span className="muted small">En-têtes</span>
            <b>{(docs.rateLimits?.headers || []).join(', ')}</b>
          </div>
        </div>
      </section>

      <section className="stack" style={{ gap: 14 }}>
        <h2>Endpoints</h2>
        {docs.endpoints.map((ep) => (
          <article key={`${ep.method} ${ep.path}`} className="card endpoint stack" style={{ gap: 10 }}>
            <div className="row wrap" style={{ gap: 10 }}>
              <span className={`method ${ep.method.toLowerCase()}`}>{ep.method}</span>
              <code className="inline-code">{ep.path}</code>
            </div>
            <p className="small">
              <b>{ep.title}</b>
              {ep.description ? ` — ${ep.description}` : ''}
            </p>
            {(ep.body || ep.query) && (
              <div className="grid two small">
                {ep.body && (
                  <div>
                    <div className="muted" style={{ marginBottom: 4 }}>
                      Body (JSON)
                    </div>
                    <Json value={ep.body} />
                  </div>
                )}
                {ep.query && (
                  <div>
                    <div className="muted" style={{ marginBottom: 4 }}>
                      Query
                    </div>
                    <Json value={ep.query} />
                  </div>
                )}
              </div>
            )}
            {ep.response && (
              <div>
                <div className="muted small" style={{ marginBottom: 4 }}>
                  Réponse 200
                </div>
                <Json value={ep.response} />
              </div>
            )}
            <div className="row between">
              <span className="small muted">Exemple cURL</span>
              <button className="btn sm ghost" onClick={() => copy(curl(ep))}>
                Copier
              </button>
            </div>
            <pre className="code">{curl(ep)}</pre>
          </article>
        ))}
      </section>

      {docs.errors && docs.errors.length > 0 && (
        <section className="card stack" style={{ gap: 10 }}>
          <h3>Codes d’erreur</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>HTTP</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {docs.errors.map((e) => (
                  <tr key={e.code}>
                    <td>
                      <code>{e.code}</code>
                    </td>
                    <td>{e.http ?? e.status ?? '—'}</td>
                    <td className="small muted">{e.message || e.description || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {docs.examples && (
        <section className="card stack" style={{ gap: 10 }}>
          <h3>Exemples d’intégration</h3>
          {Object.entries(docs.examples).map(([lang, code]) => (
            <div key={lang}>
              <div className="row between">
                <b className="small">{lang}</b>
                <button className="btn sm ghost" onClick={() => copy(typeof code === 'string' ? code : JSON.stringify(code, null, 2))}>
                  Copier
                </button>
              </div>
              <pre className="code">{typeof code === 'string' ? code : JSON.stringify(code, null, 2)}</pre>
            </div>
          ))}
        </section>
      )}

      {(!docs.endpoints || docs.endpoints.length === 0) && <Empty>Documentation indisponible.</Empty>}
    </div>
  );
}
