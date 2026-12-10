const net = require('net');
const { invalidateMenuCache } = require('./cache');

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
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

function isPrivateOrLocalIp(ip) {
  const cleanIp = String(ip || '').replace(/^\[|\]$/g, '').split('%')[0];
  const version = net.isIP(cleanIp);
  if (!version) return false;
  if (version === 4) {
    const parts = cleanIp.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  const lower = cleanIp.toLowerCase();
  if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  if (lower.startsWith('::ffff:')) {
    return isPrivateOrLocalIp(lower.slice(7));
  }
  return false;
}

/**
 * Valida se a URL é HTTP(S) pública segura (bloqueia localhost/IPs privados contra SSRF).
 */
function isSafePublicHttpUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = (parsed.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (isPrivateOrLocalIp(host)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Identifica URLs de imagem externas elegíveis para migração ao Vercel Blob.
 */
function isMigratableExternalImageUrl(urlStr) {
  if (!isSafePublicHttpUrl(urlStr)) return false;
  if (isVercelBlobUrl(urlStr)) return false;
  try {
    const parsed = new URL(urlStr.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === 'placehold.co' || host.endsWith('.placehold.co') || host === 'via.placeholder.com') {
      return false;
    }
    if (/\/api\/menu\/\d+\/imagem(?:\/[^/?#]*)?$/i.test(parsed.pathname)) {
      return false;
    }
    return true;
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

function guessMimeFromUrl(urlStr) {
  try {
    const p = new URL(urlStr).pathname.toLowerCase();
    if (p.endsWith('.png')) return 'image/png';
    if (p.endsWith('.webp')) return 'image/webp';
    if (p.endsWith('.gif')) return 'image/gif';
    if (p.endsWith('.svg')) return 'image/svg+xml';
    if (p.endsWith('.avif')) return 'image/avif';
  } catch (_) {}
  return 'image/jpeg';
}

async function downloadExternalImage(urlStr, { fetchImpl = null, maxBytes = 5 * 1024 * 1024, timeoutMs = 10000 } = {}) {
  if (!isSafePublicHttpUrl(urlStr)) {
    throw new Error('URL externa inválida ou não permitida.');
  }
  const doFetch = fetchImpl || global.fetch;
  if (typeof doFetch !== 'function') {
    throw new Error('fetch indisponível neste runtime Node.');
  }

  let lastErr = null;
  const delays = [0, 600, 1600];

  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt] > 0) {
      await new Promise(r => setTimeout(r, delays[attempt]));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(urlStr.trim(), {
        method: 'GET',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; GarcomExpressMenuMigrator/1.0)',
          'Accept': 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8'
        }
      });
      clearTimeout(timer);

      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Host externo retornou HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ao baixar imagem externa`);
      }

      const rawCt = String(res.headers && typeof res.headers.get === 'function' ? (res.headers.get('content-type') || '') : '').split(';')[0].trim().toLowerCase();
      if (rawCt && !rawCt.startsWith('image/')) {
        throw new Error(`Conteúdo inválido retornado pelo host (${rawCt})`);
      }

      const contentLen = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0);
      if (contentLen > maxBytes) {
        throw new Error(`Imagem externa excede o limite de ${(maxBytes / 1024 / 1024).toFixed(1)} MB`);
      }

      const arrBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrBuf);
      if (!buffer || buffer.length === 0) {
        throw new Error('Imagem externa vazia');
      }
      if (buffer.length > maxBytes) {
        throw new Error(`Imagem externa excede o limite de ${(maxBytes / 1024 / 1024).toFixed(1)} MB`);
      }

      const mimeType = rawCt && rawCt.startsWith('image/') ? rawCt : guessMimeFromUrl(urlStr);
      const ext = MIME_TO_EXT[mimeType] || mimeType.split('/')[1].replace(/[^a-z0-9]/g, '') || 'jpg';
      return {
        buffer,
        mimeType,
        ext,
        bytes: buffer.length
      };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      const isRetryable = err.name === 'AbortError' || /fetch failed|timeout|ECONNRESET|ETIMEDOUT|HTTP (429|5\d\d)/i.test(err.message);
      if (!isRetryable || attempt === delays.length - 1) {
        throw lastErr;
      }
    }
  }
  throw lastErr || new Error('Falha ao baixar imagem externa');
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
 * Faz download seguro de URL externa (ex.: postimg.cc) e sobe no Vercel Blob quando token ativo.
 */
async function uploadExternalUrlToBlobIfConfigured(imagemUrl, { itemId = null, nome = '', blobPut = null, fetchImpl = null } = {}) {
  if (!isMigratableExternalImageUrl(imagemUrl)) {
    return { url: imagemUrl, migrated: false };
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN && typeof blobPut !== 'function') {
    return { url: imagemUrl, migrated: false, skippedReason: 'NO_BLOB_TOKEN' };
  }

  const downloaded = await downloadExternalImage(imagemUrl, { fetchImpl });
  const sdk = await resolveBlobSdk({ blobPut });
  const idPart = itemId !== null && itemId !== undefined ? `item-${itemId}-` : '';
  const slug = sanitizeSlug(nome, 'menu');
  const pathname = `menu-itens/${idPart}${slug}-${Date.now()}.${downloaded.ext}`;

  const result = await sdk.blobPut(pathname, downloaded.buffer, {
    access: 'public',
    contentType: downloaded.mimeType,
    addRandomSuffix: true
  });

  if (!result || !result.url) {
    throw new Error('Vercel Blob não retornou URL após upload.');
  }

  return {
    url: result.url,
    migrated: true,
    bytesLiberados: downloaded.bytes,
    bufferBytes: downloaded.bytes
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
 * Consulta contagem de imagens Base64 e URLs externas elegíveis para migração ao Vercel Blob,
 * sem trafegar payloads Base64 na query.
 */
async function getBase64MenuImageStats(queryFn) {
  const res = await queryFn(
    `SELECT LENGTH(imagem) AS img_len,
            CASE WHEN imagem LIKE 'data:%' THEN '' ELSE imagem END AS img_url,
            CASE WHEN imagem LIKE 'data:%' THEN 1 ELSE 0 END AS is_data
     FROM menu
     WHERE imagem LIKE 'data:%'
        OR (
          (LOWER(imagem) LIKE 'http://%' OR LOWER(imagem) LIKE 'https://%')
          AND LOWER(imagem) NOT LIKE '%vercel-storage.com%'
          AND LOWER(imagem) NOT LIKE '%placehold.co%'
          AND LOWER(imagem) NOT LIKE '%via.placeholder.com%'
        )`
  );
  const rows = (res && res.rows) || [];
  let pendentesBase64 = 0;
  let bytesEstimados = 0;
  let pendentesExternas = 0;

  for (const r of rows) {
    if (Number(r.is_data) === 1) {
      pendentesBase64++;
      bytesEstimados += Number(r.img_len) || 0;
    } else if (isMigratableExternalImageUrl(r.img_url)) {
      pendentesExternas++;
    }
  }

  return {
    pendentes: pendentesBase64,
    pendentesBase64,
    pendentesExternas,
    pendentesTotal: pendentesBase64 + pendentesExternas,
    bytesEstimados,
    blobTokenConfigurado: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
  };
}

/**
 * Migra um lote pequeno de imagens (Base64 e/ou URLs externas como postimg.cc) para o Vercel Blob.
 */
async function migrarLoteImagensMenuParaBlob({
  queryFn,
  blobPut = null,
  fetchImpl = null,
  limit = 10,
  afterId = 0,
  incluirExternas = false,
  modo = null,
  dryRun = false,
  delayBetweenExternalMs = 200,
  onProgress = null
}) {
  const resolvedModo = modo || (incluirExternas ? 'todas' : 'base64');
  const maxBatch = resolvedModo === 'base64' ? 25 : 8;
  const safeLimit = Math.max(1, Math.min(maxBatch, parseInt(limit, 10) || (resolvedModo === 'base64' ? 10 : 5)));
  const minId = Math.max(0, parseInt(afterId, 10) || 0);
  const statsAntes = await getBase64MenuImageStats(queryFn);

  if (!dryRun && !process.env.BLOB_READ_WRITE_TOKEN && typeof blobPut !== 'function') {
    throw new Error('BLOB_READ_WRITE_TOKEN não configurado no servidor.');
  }

  let whereFilter = "imagem LIKE 'data:%'";
  if (resolvedModo === 'externas') {
    whereFilter = "(LOWER(imagem) LIKE 'http://%' OR LOWER(imagem) LIKE 'https://%') AND LOWER(imagem) NOT LIKE '%vercel-storage.com%' AND LOWER(imagem) NOT LIKE '%placehold.co%' AND LOWER(imagem) NOT LIKE '%via.placeholder.com%'";
  } else if (resolvedModo === 'todas') {
    whereFilter = "(imagem LIKE 'data:%' OR ((LOWER(imagem) LIKE 'http://%' OR LOWER(imagem) LIKE 'https://%') AND LOWER(imagem) NOT LIKE '%vercel-storage.com%' AND LOWER(imagem) NOT LIKE '%placehold.co%' AND LOWER(imagem) NOT LIKE '%via.placeholder.com%'))";
  }

  const batchRes = await queryFn(
    `SELECT id, nome, imagem FROM menu WHERE ${whereFilter} AND id > ? ORDER BY id ASC LIMIT ${safeLimit}`,
    [minId]
  );
  const rows = (batchRes && batchRes.rows) || [];

  let migrados = 0;
  let ignorados = 0;
  let bytesLiberados = 0;
  let lastId = minId;
  const erros = [];
  const itensMigrados = [];
  let externalHandled = 0;

  for (const row of rows) {
    if (Number(row.id) > lastId) lastId = Number(row.id);
    const imgVal = typeof row.imagem === 'string' ? row.imagem.trim() : '';
    const isData = imgVal.startsWith('data:');

    if (isData) {
      const parsed = parseDataUriImage(imgVal);
      if (!parsed) {
        ignorados++;
        erros.push({ id: row.id, nome: row.nome || '', error: 'Data URI não suportada ou inválida' });
        continue;
      }

      if (dryRun) {
        migrados++;
        bytesLiberados += parsed.rawBytes;
        itensMigrados.push({ id: row.id, nome: row.nome || '', tipo: 'base64', bytes: parsed.rawBytes, dryRun: true });
        continue;
      }

      try {
        const uploaded = await uploadDataUriToBlobIfConfigured(imgVal, {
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
          tipo: 'base64',
          url: uploaded.url,
          bytes: uploaded.bytesLiberados || parsed.rawBytes
        });
        if (typeof onProgress === 'function') {
          onProgress({ id: row.id, nome: row.nome, url: uploaded.url, bytes: uploaded.bytesLiberados || parsed.rawBytes });
        }
      } catch (err) {
        erros.push({ id: row.id, nome: row.nome || '', error: err.message });
      }
      continue;
    }

    // Caso URL externa (ex.: postimg.cc)
    if (!isMigratableExternalImageUrl(imgVal)) {
      ignorados++;
      continue;
    }

    if (dryRun) {
      migrados++;
      itensMigrados.push({ id: row.id, nome: row.nome || '', tipo: 'externa', urlOriginal: imgVal, dryRun: true });
      continue;
    }

    if (externalHandled > 0 && delayBetweenExternalMs > 0) {
      await new Promise(r => setTimeout(r, delayBetweenExternalMs));
    }
    externalHandled++;

    try {
      const uploaded = await uploadExternalUrlToBlobIfConfigured(imgVal, {
        itemId: row.id,
        nome: row.nome,
        blobPut,
        fetchImpl
      });
      if (!uploaded.migrated || !uploaded.url) {
        ignorados++;
        erros.push({ id: row.id, nome: row.nome || '', error: uploaded.skippedReason || 'Falha no upload externo' });
        continue;
      }

      await queryFn('UPDATE menu SET imagem = ? WHERE id = ?', [uploaded.url, row.id]);
      invalidateMenuCache(row.id);
      migrados++;
      itensMigrados.push({
        id: row.id,
        nome: row.nome || '',
        tipo: 'externa',
        urlOriginal: imgVal,
        url: uploaded.url,
        bytes: uploaded.bytesLiberados || 0
      });
      if (typeof onProgress === 'function') {
        onProgress({ id: row.id, nome: row.nome, url: uploaded.url, bytes: uploaded.bytesLiberados || 0 });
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
        pendentes: Math.max(0, statsAntes.pendentesBase64 - (resolvedModo === 'externas' ? 0 : migrados)),
        pendentesBase64: Math.max(0, statsAntes.pendentesBase64 - (resolvedModo === 'externas' ? 0 : migrados)),
        pendentesExternas: Math.max(0, statsAntes.pendentesExternas - (resolvedModo === 'base64' ? 0 : migrados)),
        pendentesTotal: Math.max(0, statsAntes.pendentesTotal - migrados),
        bytesEstimados: Math.max(0, statsAntes.bytesEstimados - bytesLiberados)
      }
    : await getBase64MenuImageStats(queryFn);

  const restantesParaModo = resolvedModo === 'externas'
    ? statsDepois.pendentesExternas
    : (resolvedModo === 'todas' ? statsDepois.pendentesTotal : statsDepois.pendentesBase64);

  return {
    success: erros.length === 0,
    dryRun: Boolean(dryRun),
    modo: resolvedModo,
    antes: statsAntes.pendentes,
    antesTotal: statsAntes.pendentesTotal,
    bytesAntes: statsAntes.bytesEstimados,
    verificados: rows.length,
    migrados,
    ignorados,
    lastId,
    restantes: restantesParaModo,
    restantesBase64: statsDepois.pendentesBase64,
    restantesExternas: statsDepois.pendentesExternas,
    restantesTotal: statsDepois.pendentesTotal,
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
  isSafePublicHttpUrl,
  isMigratableExternalImageUrl,
  downloadExternalImage,
  uploadDataUriToBlobIfConfigured,
  uploadExternalUrlToBlobIfConfigured,
  deleteVercelBlobIfConfigured,
  getBase64MenuImageStats,
  migrarLoteImagensMenuParaBlob
};
