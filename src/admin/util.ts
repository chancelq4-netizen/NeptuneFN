import { api } from '../lib/api';

/**
 * Mutation admin : envoie systématiquement `confirm: true`, exigé par le backend
 * pour toutes les opérations sensibles (428 confirmation_required sinon).
 */
export function mut<T = any>(method: string, path: string, body: Record<string, unknown> = {}): Promise<T> {
  return api<T>(path, { method, body: { ...body, confirm: true } });
}
