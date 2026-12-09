/**
 * Utilitário compartilhado de elegibilidade e limpeza de assinaturas Push (FCM / WebPush).
 * Garante que colaboradores deslogados, bloqueados ou fora de fila (em pausa) não recebam notificações.
 */

const { operationalCache, invalidatePushSubsCache } = require('./cache');

function isFlagTrue(val) {
  return val === true || val === 1 || val === '1' || val === 't' || val === 'true';
}

function isFlagFalse(val) {
  return val === false || val === 0 || val === '0' || val === 'f' || val === 'false';
}

function expandAppTypes(appType) {
  const input = Array.isArray(appType) ? appType : [appType];
  const result = new Set();
  for (const raw of input) {
    const t = String(raw || '').trim().toLowerCase();
    if (!t || t === 'todos') continue;
    if (t === 'churrasco' || t === 'churrasqueiro') {
      result.add('churrasqueiro');
      result.add('churrasco');
    } else if (t === 'cozinheiro' || t === 'cozinha') {
      result.add('cozinha');
    } else {
      result.add(t);
    }
  }
  return [...result];
}

function resolverIdentificadoresSubscribe(user) {
  if (!user) return { isAdminUser: false, garcomId: '', garcomUsuario: null };
  if (user.role === 'admin') {
    const adminRef = String(user.usuario || user.id || 'admin').trim();
    return {
      isAdminUser: true,
      garcomId: `admin:${adminRef}`,
      garcomUsuario: null
    };
  }
  return {
    isAdminUser: false,
    garcomId: String(user.id !== undefined && user.id !== null ? user.id : (user.usuario || '')),
    garcomUsuario: user.usuario ? String(user.usuario) : null
  };
}

async function verificarDisponibilidadeCadastroSubscribe(queryFn, user, reqPausado) {
  const pausedReq = isFlagTrue(reqPausado);
  if (!user || user.role === 'admin') {
    return { allowed: true, pausado: pausedReq ? 1 : 0 };
  }

  try {
    const idParam = String(user.id !== undefined && user.id !== null ? user.id : '');
    const userParam = String(user.usuario || '');
    const res = await queryFn(
      "SELECT id, usuario, ativo, is_online, pausado FROM garcons WHERE CAST(id AS TEXT) = ? OR LOWER(CAST(usuario AS TEXT)) = LOWER(?) LIMIT 1",
      [idParam, userParam]
    );
    const row = res && res.rows && res.rows[0];
    if (!row) {
      return { allowed: false, status: 403, reason: 'not_found' };
    }
    if (isFlagFalse(row.ativo)) {
      return { allowed: false, status: 403, reason: 'blocked' };
    }
    if (isFlagFalse(row.is_online)) {
      return { allowed: false, status: 200, reason: 'offline' };
    }
    return {
      allowed: true,
      pausado: (pausedReq || isFlagTrue(row.pausado)) ? 1 : 0
    };
  } catch (err) {
    // Fallback caso alguma coluna opcional não exista em banco legado
    return { allowed: true, pausado: pausedReq ? 1 : 0 };
  }
}

async function fetchPushSubscriptionsWithStatus(queryFn, appTargets = null) {
  const types = appTargets ? expandAppTypes(appTargets) : [];
  const cacheKey = `push_subs:${types.join(',') || 'all'}`;
  const cached = operationalCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  let whereSql = '';
  const params = [];
  if (types.length > 0) {
    whereSql = `WHERE LOWER(COALESCE(ps.app_type, '')) IN (${types.map(() => '?').join(', ')})`;
    params.push(...types);
  }

  try {
    const res = await queryFn(
      `SELECT ps.id, ps.garcom_id, ps.endpoint, ps.p256dh, ps.auth, ps.app_type, ps.is_native, ps.pausado, ps.created_at,
              g.id AS garcom_row_id,
              g.is_online AS garcom_is_online,
              g.ativo AS garcom_ativo,
              g.pausado AS garcom_pausado
       FROM push_subscriptions ps
       LEFT JOIN garcons g
         ON COALESCE(ps.garcom_id, '') NOT LIKE 'admin:%'
        AND (CAST(ps.garcom_id AS TEXT) = CAST(g.id AS TEXT) OR LOWER(CAST(ps.garcom_id AS TEXT)) = LOWER(CAST(g.usuario AS TEXT)))
       ${whereSql}`,
      params
    );
    const rows = (res && res.rows) ? res.rows : [];
    operationalCache.set(cacheKey, rows, 30);
    return rows;
  } catch (eJoin) {
    let subsSql = 'SELECT id, garcom_id, endpoint, p256dh, auth, app_type, is_native, pausado, created_at FROM push_subscriptions';
    if (types.length > 0) {
      subsSql += ` WHERE LOWER(COALESCE(app_type, '')) IN (${types.map(() => '?').join(', ')})`;
    }
    const subsRes = await queryFn(subsSql, params);
    const subs = (subsRes && subsRes.rows) ? subsRes.rows : [];
    if (subs.length === 0) {
      operationalCache.set(cacheKey, [], 30);
      return [];
    }

    let garcons = [];
    try {
      const gRes = await queryFn('SELECT id, usuario, is_online, ativo, pausado FROM garcons');
      garcons = (gRes && gRes.rows) ? gRes.rows : [];
    } catch (eG) {
      garcons = [];
    }

    const byKey = new Map();
    for (const g of garcons) {
      byKey.set(`id:${String(g.id)}`, g);
      if (g.usuario) byKey.set(`user:${String(g.usuario).trim().toLowerCase()}`, g);
    }

    const rows = subs.map((sub) => {
      const gId = String(sub.garcom_id || '').trim();
      if (!gId || gId.startsWith('admin:')) return sub;
      const g = byKey.get(`id:${gId}`) || byKey.get(`user:${gId.toLowerCase()}`) || null;
      if (!g) return sub;
      return {
        ...sub,
        garcom_row_id: g.id,
        garcom_is_online: g.is_online,
        garcom_ativo: g.ativo,
        garcom_pausado: g.pausado
      };
    });
    operationalCache.set(cacheKey, rows, 30);
    return rows;
  }
}

/**
 * Retorna true apenas se a inscrição push estiver apta a receber notificações:
 * usuário logado (is_online), ativo (não bloqueado) e na fila (não pausado).
 */
function isPushSubscriptionElegivel(sub, options = {}) {
  if (!sub || !sub.endpoint) return false;
  const ignorePaused = Boolean(options && options.ignorePaused);

  if (!ignorePaused && (isFlagTrue(sub.pausado) || isFlagTrue(sub.garcom_pausado))) {
    return false;
  }

  if (sub.garcom_row_id !== undefined && sub.garcom_row_id !== null) {
    if (isFlagFalse(sub.garcom_ativo)) return false;
    if (isFlagFalse(sub.garcom_is_online)) return false;
  }

  return true;
}

async function removerPushSubscriptionsUsuario(queryFn, { endpoint = null, garcomId = null, usuario = null, appType = null } = {}) {
  const cleanEndpoint = endpoint ? String(endpoint).trim() : '';
  if (cleanEndpoint) {
    await queryFn('DELETE FROM push_subscriptions WHERE endpoint = ?', [cleanEndpoint]).catch(() => {});
  }

  const rawIds = [garcomId, usuario]
    .filter(v => v !== undefined && v !== null && String(v).trim() !== '')
    .map(v => String(v).trim());
  const uniqueIds = [...new Set(rawIds)];
  if (uniqueIds.length === 0) {
    if (cleanEndpoint) invalidatePushSubsCache();
    return;
  }

  const exactPlaceholders = uniqueIds.map(() => '?').join(', ');
  const lowerIds = [...new Set(uniqueIds.map(v => v.toLowerCase()))];
  const lowerPlaceholders = lowerIds.map(() => '?').join(', ');
  const params = [...uniqueIds, ...lowerIds];

  const appTypes = appType ? expandAppTypes(appType) : [];
  if (appTypes.length > 0) {
    const appPlaceholders = appTypes.map(() => '?').join(', ');
    await queryFn(
      `DELETE FROM push_subscriptions
       WHERE (CAST(garcom_id AS TEXT) IN (${exactPlaceholders}) OR LOWER(CAST(garcom_id AS TEXT)) IN (${lowerPlaceholders}))
         AND LOWER(COALESCE(app_type, '')) IN (${appPlaceholders})`,
      [...params, ...appTypes]
    ).catch(() => {});
  } else {
    await queryFn(
      `DELETE FROM push_subscriptions
       WHERE CAST(garcom_id AS TEXT) IN (${exactPlaceholders}) OR LOWER(CAST(garcom_id AS TEXT)) IN (${lowerPlaceholders})`,
      params
    ).catch(() => {});
  }
  invalidatePushSubsCache();
}

module.exports = {
  isFlagTrue,
  isFlagFalse,
  expandAppTypes,
  resolverIdentificadoresSubscribe,
  verificarDisponibilidadeCadastroSubscribe,
  fetchPushSubscriptionsWithStatus,
  isPushSubscriptionElegivel,
  removerPushSubscriptionsUsuario
};
