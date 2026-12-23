const ALLOWED_MIME = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed',
];

export const MAX_FILES = 4;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Valide et normalise les pièces jointes envoyées en base64. */
export function normalizeAttachments(list) {
  if (!Array.isArray(list) || list.length === 0) return { files: [], error: null };
  if (list.length > MAX_FILES) return { files: [], error: `Maximum ${MAX_FILES} pièces jointes par message.` };
  const files = [];
  for (const item of list) {
    const mime = String(item?.mime || '').toLowerCase();
    const filename = String(item?.filename || 'piece-jointe').slice(0, 120);
    const base64 = String(item?.content || '').replace(/^data:[^;]+;base64,/, '');
    if (!ALLOWED_MIME.includes(mime)) return { files: [], error: `Type de fichier non autorisé : ${mime || 'inconnu'} (images, PDF, TXT ou ZIP).` };
    const buffer = Buffer.from(base64, 'base64');
    if (!buffer.length) return { files: [], error: `Fichier vide : ${filename}.` };
    if (buffer.length > MAX_FILE_BYTES) return { files: [], error: `Fichier trop lourd (max 4 Mo) : ${filename}.` };
    files.push({ filename, mime, size: buffer.length, content: base64 });
  }
  return { files, error: null };
}
