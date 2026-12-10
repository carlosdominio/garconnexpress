const crypto = require('crypto');
const NodeCache = require('node-cache');

const configCache = new NodeCache({ stdTTL: 60, checkperiod: 120, useClones: false });
const menuCache = new NodeCache({ stdTTL: 30, checkperiod: 60, useClones: false });
const menuImgMapCache = new NodeCache({ stdTTL: 120, checkperiod: 60, useClones: false });
const menuImgBufferCache = new NodeCache({ stdTTL: 3600, maxKeys: 150, checkperiod: 300, useClones: false });
const operationalCache = new NodeCache({ stdTTL: 30, checkperiod: 30, useClones: false });

const MENU_IMG_MAP_KEY = 'menu_img_map';

function invalidateSistemaConfigCache(...keys) {
  if (keys.length === 0) {
    configCache.flushAll();
    return;
  }
  const batchKeys = [
    'batch:setores',
    'batch:fcm_push',
    'batch:fcm_listar',
    'batch:toast_listar',
    'batch:versao_app',
    'batch:som_global',
    'batch:cardapio_horarios',
    'batch:frete',
    'batch:all_sistema_config'
  ];
  for (const k of [...keys, ...batchKeys]) {
    configCache.del(`cfg:${k}`);
    configCache.del(k);
  }
}

async function getCachedSistemaConfig(queryFn, chave, ttlSeconds = 60) {
  const key = `cfg:${chave}`;
  const cached = configCache.get(key);
  if (cached !== undefined) {
    return cached.found ? cached.valor : null;
  }
  const res = await queryFn('SELECT valor FROM sistema_config WHERE chave = ?', [chave]);
  const hasRow = Boolean(res && res.rows && res.rows.length > 0);
  const valor = hasRow ? res.rows[0].valor : null;
  configCache.set(key, { found: hasRow, valor }, ttlSeconds);
  return valor;
}

async function getCachedSistemaConfigMap(queryFn, batchName, sql, params = [], ttlSeconds = 60) {
  const key = `batch:${batchName}`;
  const cached = configCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const res = await queryFn(sql, params);
  const map = {};
  for (const r of (res && res.rows) ? res.rows : []) {
    map[r.chave] = r.valor;
  }
  configCache.set(key, map, ttlSeconds);
  return map;
}

function invalidateMenuCache(menuId = null) {
  menuCache.flushAll();
  menuImgMapCache.flushAll();
  if (menuId !== null && menuId !== undefined) {
    const prefix = `img:${String(menuId)}:`;
    for (const k of menuImgBufferCache.keys()) {
      if (k === `img:${String(menuId)}` || k.startsWith(prefix)) {
        menuImgBufferCache.del(k);
      }
    }
  } else {
    menuImgBufferCache.flushAll();
  }
}

async function getMenuImageMap(queryFn) {
  const cached = menuImgMapCache.get(MENU_IMG_MAP_KEY);
  if (cached !== undefined) return cached;

  const res = await queryFn(
    "SELECT id, CASE WHEN imagem LIKE 'data:%' THEN ('/api/menu/' || CAST(id AS TEXT) || '/imagem/' || CAST(LENGTH(imagem) AS TEXT)) ELSE imagem END AS imagem FROM menu WHERE imagem IS NOT NULL AND imagem != ''"
  );
  const map = new Map();
  for (const r of (res && res.rows) ? res.rows : []) {
    if (r && r.id !== undefined && r.imagem) {
      map.set(String(r.id), r.imagem);
    }
  }
  menuImgMapCache.set(MENU_IMG_MAP_KEY, map);
  return map;
}

function invalidatePushSubsCache() {
  for (const k of operationalCache.keys()) {
    if (k.startsWith('push_subs:')) {
      operationalCache.del(k);
    }
  }
}

function invalidateCaixaCache() {
  operationalCache.del('caixa_status');
}

function invalidateGarconsCache() {
  operationalCache.del('garcons_list');
  for (const k of operationalCache.keys()) {
    if (k.startsWith('garcom_auth:')) {
      operationalCache.del(k);
    }
  }
  invalidatePushSubsCache();
}

async function getGarcomAuthStatusCached(queryFn, garcomId) {
  if (garcomId === undefined || garcomId === null) return null;
  const cacheKey = `garcom_auth:${garcomId}`;
  const cached = operationalCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  let row = null;
  try {
    const r = await queryFn('SELECT id, ativo, session_id FROM garcons WHERE id = ?', [garcomId]);
    row = r && r.rows && r.rows[0] ? r.rows[0] : null;
  } catch (err) {
    try {
      const r2 = await queryFn('SELECT id, ativo FROM garcons WHERE id = ?', [garcomId]);
      row = r2 && r2.rows && r2.rows[0] ? r2.rows[0] : null;
    } catch (err2) {
      const r3 = await queryFn('SELECT id FROM garcons WHERE id = ?', [garcomId]);
      row = r3 && r3.rows && r3.rows[0] ? { ...r3.rows[0], ativo: true } : null;
    }
  }
  operationalCache.set(cacheKey, row, 15);
  return row;
}

function sendJsonWithEtag(req, res, payload, options = {}) {
  const { cacheControl = null } = options;
  const jsonBody = JSON.stringify(payload === undefined ? null : payload);
  const etag = `W/"${crypto.createHash('sha1').update(jsonBody).digest('base64url')}"`;

  if (cacheControl) {
    res.setHeader('Cache-Control', cacheControl);
  }
  res.setHeader('ETag', etag);

  const ifNoneMatch = req && req.headers ? req.headers['if-none-match'] : null;
  if (ifNoneMatch) {
    const candidates = String(ifNoneMatch).split(',').map(s => s.trim());
    if (candidates.includes(etag) || candidates.includes('*')) {
      return res.status(304).end();
    }
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(200).send(jsonBody);
}

function isTransientPgError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const nonTransientCodes = new Set([
    '42703', // undefined_column
    '42P01', // undefined_table
    '42601', // syntax_error
    '42883', // undefined_function
    '42804', // datatype_mismatch
    '22P02', // invalid_text_representation
    '23502', // not_null_violation
    '23503', // foreign_key_violation
    '23505', // unique_violation
    '23514', // check_violation
    '25P02'  // in_failed_sql_transaction
  ]);
  if (nonTransientCodes.has(code)) return false;

  const transientCodes = new Set([
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNREFUSED',
    'EPIPE',
    'ENOTFOUND',
    'EAI_AGAIN',
    '08000',
    '08001',
    '08003',
    '08004',
    '08006',
    '53300', // too_many_connections
    '53400',
    '57P01', // admin_shutdown
    '57P02', // crash_shutdown
    '57P03'  // cannot_connect_now
  ]);
  if (transientCodes.has(code)) return true;

  const msg = String(err.message || '');
  return /timeout|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|connection terminated|Connection ended|Client has encountered a connection error|terminating connection/i.test(msg);
}

module.exports = {
  configCache,
  menuCache,
  menuImgMapCache,
  menuImgBufferCache,
  operationalCache,
  invalidateSistemaConfigCache,
  getCachedSistemaConfig,
  getCachedSistemaConfigMap,
  invalidateMenuCache,
  getMenuImageMap,
  invalidatePushSubsCache,
  invalidateCaixaCache,
  invalidateGarconsCache,
  getGarcomAuthStatusCached,
  sendJsonWithEtag,
  isTransientPgError
};
