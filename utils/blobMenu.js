const { invalidateMenuCache } = require('./cache');

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg'
};

function sanitizeSlug(text, fallback = 'item') {
  const cleaned = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * Converte uma Data URI base64 (ex.: data:image/png;base64,...) em Buffer + MIME + extensão.
 */
function parseDataUriImage(dataUri) {
  if (typeof dataUri !== 'string') return null;
  const trimmed = dataUri.trim();
  const match = trimmed.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;

  const mimeType = match[1].toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  if (!cleanB64) return null;

  const buffer = Buffer.from(cleanB64, 'base64');
  if (!buffer || buffer.length === 0) return null;

  const ext = MIME_TO_EXT[mimeType] || mimeType.split('/')[1].replace(/[^a-z0-9]/g, '') || 'bin';
  return {
    buffer,
    mimeType,
    ext,
    rawBytes: trimmed.length
  };
}

function isVercelBlobUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr.trim());
    return parsed.hostname === 'vercel-storage.com' || parsed.hostname.endsWith('.vercel-storage.com');
  } catch (_) {
    return false;
  }
}

async function resolveBlobSdk(overrides = {}) {
  let blobPut = overrides.blobPut || null;
  let blobDel = overrides.blobDel || null;
  if (!blobPut || !blobDel) {
    const sdk = require('@vercel/blob');
    blobPut = blobPut || sdk.put;
    blobDel = blobDel || sdk.del;
  }
  return { blobPut, blobDel };
}

/**
 * Faz upload de uma imagem data:image/...;base64 para o Vercel Blob quando houver token configurado.
 */
async function uploadDataUriToBlobIfConfigured(imagem, { itemId = null, nome = '', blobPut = null } = {}) {
  if (typeof imagem !== 'string' || !imagem.trim().startsWith('data:image/')) {
    return { url: imagem, migrated: false };
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN && typeof blobPut !== 'function') {
    return { url: imagem, migrated: false, skippedReason: 'NO_BLOB_TOKEN' };
  }

  const parsed = parseDataUriImage(imagem);
  if (!parsed) {
    return { url: imagem, migrated: false, skippedReason: 'INVALID_DATA_URI' };
  }

  const sdk = await resolveBlobSdk({ blobPut });
  const idPart = itemId !== null && itemId !== undefined ? `item-${itemId}-` : '';
  const slug = sanitizeSlug(nome, 'menu');
  const pathname = `menu-itens/${idPart}${slug}-${Date.now()}.${parsed.ext}`;

  const result = await sdk.blobPut(pathname, parsed.buffer, {
    access: 'public',
    contentType: parsed.mimeType,
    addRandomSuffix: true
  });

  if (!result || !result.url) {
    throw new Error('Vercel Blob não retornou URL após upload.');
  }

  return {
    url: result.url,
    migrated: true,
    bytesLiberados: parsed.rawBytes,
    bufferBytes: parsed.buffer.length
  };
}

/**
 * Remove em melhor esforço um blob antigo hospedado no Vercel Blob.
 */
async function deleteVercelBlobIfConfigured(url, { blobDel = null } = {}) {
  if (!isVercelBlobUrl(url)) return false;
  if (!process.env.BLOB_READ_WRITE_TOKEN && typeof blobDel !== 'function') return false;
  try {
    const sdk = await resolveBlobSdk({ blobDel });
    await sdk.blobDel(url.trim());
    return true;
  } catch (err) {
    console.warn('⚠️ Falha ao remover blob antigo do cardápio:', err.message);
    return false;
  }
}

/**
 * Consulta contagem e tamanho estimado das imagens ainda armazenadas como Base64 no menu.
 */
async function getBase64MenuImageStats(queryFn) {
  const res = await queryFn(
    "SELECT COUNT(*) AS pendentes, COALESCE(SUM(LENGTH(imagem)), 0) AS bytes_estimados FROM menu WHERE imagem LIKE 'data:%'"
  );
  const row = (res && res.rows && res.rows[0]) || {};
  return {
    pendentes: Number(row.pendentes) || 0,
    bytesEstimados: Number(row.bytes_estimados) || 0,
    blobTokenConfigurado: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
  };
}

/**
 * Migra um lote pequeno de itens com imagem Base64 no Postgres/SQLite para o Vercel Blob.
 */
async function migrarLoteImagensMenuParaBlob({
  queryFn,
  blobPut = null,
  limit = 10,
  afterId = 0,
  dryRun = false,
  onProgress = null
}) {
  const safeLimit = Math.max(1, Math.min(25, parseInt(limit, 10) || 10));
  const minId = Math.max(0, parseInt(afterId, 10) || 0);
  const statsAntes = await getBase64MenuImageStats(queryFn);

  if (!dryRun && !process.env.BLOB_READ_WRITE_TOKEN && typeof blobPut !== 'function') {
    throw new Error('BLOB_READ_WRITE_TOKEN não configurado no servidor.');
  }

  const batchRes = await queryFn(
    `SELECT id, nome, imagem FROM menu WHERE imagem LIKE 'data:%' AND id > ? ORDER BY id ASC LIMIT ${safeLimit}`,
    [minId]
  );
  const rows = (batchRes && batchRes.rows) || [];

  let migrados = 0;
  let ignorados = 0;
  let bytesLiberados = 0;
  let lastId = minId;
  const erros = [];
  const itensMigrados = [];

  for (const row of rows) {
    if (Number(row.id) > lastId) lastId = Number(row.id);
    const parsed = parseDataUriImage(row.imagem);
    if (!parsed) {
      ignorados++;
      erros.push({ id: row.id, nome: row.nome || '', error: 'Data URI não suportada ou inválida' });
      continue;
    }

    if (dryRun) {
      migrados++;
      bytesLiberados += parsed.rawBytes;
      itensMigrados.push({ id: row.id, nome: row.nome || '', bytes: parsed.rawBytes, dryRun: true });
      continue;
    }

    try {
      const uploaded = await uploadDataUriToBlobIfConfigured(row.imagem, {
        itemId: row.id,
        nome: row.nome,
        blobPut
      });
      if (!uploaded.migrated || !uploaded.url) {
        ignorados++;
        erros.push({ id: row.id, nome: row.nome || '', error: uploaded.skippedReason || 'Falha no upload' });
        continue;
      }

      await queryFn('UPDATE menu SET imagem = ? WHERE id = ?', [uploaded.url, row.id]);
      invalidateMenuCache(row.id);
      migrados++;
      bytesLiberados += uploaded.bytesLiberados || parsed.rawBytes;
      itensMigrados.push({
        id: row.id,
        nome: row.nome || '',
        url: uploaded.url,
        bytes: uploaded.bytesLiberados || parsed.rawBytes
      });
      if (typeof onProgress === 'function') {
        onProgress({ id: row.id, nome: row.nome, url: uploaded.url, bytes: uploaded.bytesLiberados || parsed.rawBytes });
      }
    } catch (err) {
      erros.push({ id: row.id, nome: row.nome || '', error: err.message });
    }
  }

  if (migrados > 0 && !dryRun) {
    invalidateMenuCache();
  }

  const statsDepois = dryRun
    ? {
        pendentes: Math.max(0, statsAntes.pendentes - migrados),
        bytesEstimados: Math.max(0, statsAntes.bytesEstimados - bytesLiberados)
      }
    : await getBase64MenuImageStats(queryFn);

  return {
    success: erros.length === 0,
    dryRun: Boolean(dryRun),
    antes: statsAntes.pendentes,
    bytesAntes: statsAntes.bytesEstimados,
    verificados: rows.length,
    migrados,
    ignorados,
    lastId,
    restantes: statsDepois.pendentes,
    bytesRestantes: statsDepois.bytesEstimados,
    bytesLiberados,
    itensMigrados,
    erros
  };
}

module.exports = {
  sanitizeSlug,
  parseDataUriImage,
  isVercelBlobUrl,
  uploadDataUriToBlobIfConfigured,
  deleteVercelBlobIfConfigured,
  getBase64MenuImageStats,
  migrarLoteImagensMenuParaBlob
};
