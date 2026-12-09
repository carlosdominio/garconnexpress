/**
 * Utilitário compartilhado de classificação e cronômetro por setor (Cozinha, Churrasqueiro e Bar/Bebidas).
 * Centraliza as regras usadas no backend, notificações e API de mesas para evitar divergências.
 */

const { getCachedSistemaConfigMap } = require('./cache');

const BEBIDAS_OU_BAR_KEYWORDS = [
  'BEBIDA', 'CERVEJA', 'REFRIGERANTE', 'SUCO', 'DRINK',
  'AGUA', 'ÁGUA', 'DOSE', 'BAR', 'VINHO', 'WHISKY',
  'VODKA', 'CACHAÇA', 'CACHACA', 'CHOPP', 'ENERGÉTICO',
  'ENERGETICO', 'SOBREMESA'
];

const CHURRASCO_FALLBACK_KEYWORDS = ['CHURRASCO', 'ESPET', 'CARNE', 'GRELH'];

function normalizarCategoria(categoria) {
  return String(categoria || '').trim().toUpperCase();
}

function parseBoolOverride(val) {
  if (val === 1 || val === true || val === '1' || val === 'true') return true;
  if (val === 0 || val === false || val === '0' || val === 'false') return false;
  return null;
}

function parseCategoriasJson(rawValor) {
  if (rawValor === null || rawValor === undefined || rawValor === '') {
    return { hasConfig: false, categorias: [] };
  }
  try {
    const parsed = typeof rawValor === 'string' ? JSON.parse(rawValor) : rawValor;
    if (!Array.isArray(parsed)) return { hasConfig: false, categorias: [] };
    return {
      hasConfig: true,
      categorias: parsed.map(c => normalizarCategoria(c)).filter(Boolean)
    };
  } catch (e) {
    return { hasConfig: false, categorias: [] };
  }
}

async function carregarConfigSetores(queryFn) {
  const map = await getCachedSistemaConfigMap(
    queryFn,
    'setores',
    "SELECT chave, valor FROM sistema_config WHERE chave IN ('categorias_cozinha', 'categorias_churrasco')",
    [],
    60
  );
  const rawCozinha = map && map.categorias_cozinha !== undefined ? map.categorias_cozinha : null;
  const rawChurrasco = map && map.categorias_churrasco !== undefined ? map.categorias_churrasco : null;

  const parsedCozinha = parseCategoriasJson(rawCozinha);
  const parsedChurrasco = parseCategoriasJson(rawChurrasco);

  return {
    hasCozinhaConfig: parsedCozinha.hasConfig,
    categoriasCozinha: parsedCozinha.categorias,
    hasChurrascoConfig: parsedChurrasco.hasConfig,
    categoriasChurrasco: parsedChurrasco.categorias
  };
}

function isItemParaChurrasco(item, config = {}) {
  if (!item) return false;
  const overrideChurr = parseBoolOverride(item.enviar_churrasco);
  if (overrideChurr !== null) return overrideChurr;

  const cat = normalizarCategoria(item.categoria);
  if (!cat) return false;

  if (config.hasChurrascoConfig) {
    return Array.isArray(config.categoriasChurrasco) && config.categoriasChurrasco.includes(cat);
  }
  return CHURRASCO_FALLBACK_KEYWORDS.some(k => cat.includes(k));
}

function isItemParaCozinha(item, config = {}) {
  if (!item) return false;
  if (isItemParaChurrasco(item, config)) return false;

  const overrideCozinha = parseBoolOverride(item.enviar_cozinha);
  if (overrideCozinha !== null) return overrideCozinha;

  const cat = normalizarCategoria(item.categoria);
  if (config.hasCozinhaConfig) {
    return Array.isArray(config.categoriasCozinha) && config.categoriasCozinha.includes(cat);
  }

  return !BEBIDAS_OU_BAR_KEYWORDS.some(k => cat.includes(k));
}

function classificarSetorItem(item, config = {}) {
  if (isItemParaChurrasco(item, config)) return 'churrasco';
  if (isItemParaCozinha(item, config)) return 'cozinha';
  return 'bar';
}

function normalizarDataIsoUtc(rawVal) {
  if (!rawVal) return null;
  if (rawVal instanceof Date) {
    return isNaN(rawVal.getTime()) ? null : rawVal.toISOString();
  }
  let str = String(rawVal).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str) && !str.endsWith('Z') && !str.includes('+')) {
    str = str.replace(' ', 'T') + 'Z';
  }
  const ms = Date.parse(str);
  if (isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function normalizarTimestampsItens(rows) {
  return (rows || []).map(item => {
    if (!item) return item;
    const raw = item.created_str || item.created_at;
    if (raw) {
      item.created_at = normalizarDataIsoUtc(raw) || item.created_at;
    }
    if ('created_str' in item) delete item.created_str;
    return item;
  });
}

function pickMinIsoTimestamp(a, b) {
  const normA = normalizarDataIsoUtc(a);
  const normB = normalizarDataIsoUtc(b);
  if (!normA) return normB;
  if (!normB) return normA;
  return Date.parse(normA) <= Date.parse(normB) ? normA : normB;
}

function pickMaxIsoTimestamp(a, b) {
  const normA = normalizarDataIsoUtc(a);
  const normB = normalizarDataIsoUtc(b);
  if (!normA) return normB;
  if (!normB) return normA;
  return Date.parse(normA) >= Date.parse(normB) ? normA : normB;
}

function resumirSetoresItens(itensRows, config = {}, pedidoCreatedAt = null) {
  const setores = {
    cozinha: { pendentes: 0, prontos: 0, created_at: null },
    churrasco: { pendentes: 0, prontos: 0, created_at: null },
    bar: { pendentes: 0, prontos: 0, created_at: null }
  };

  const pedidoCreatedIso = normalizarDataIsoUtc(pedidoCreatedAt);

  for (const item of (itensRows || [])) {
    const status = String(item.status || 'pendente').trim().toLowerCase();
    if (status !== 'pendente' && status !== 'pronto') continue;

    const setor = classificarSetorItem(item, config);
    const bucket = setores[setor];
    if (!bucket) continue;

    if (status === 'pendente') {
      bucket.pendentes += 1;
      const itemCreatedIso = normalizarDataIsoUtc(item.created_at) || pedidoCreatedIso;
      bucket.created_at = pickMinIsoTimestamp(bucket.created_at, itemCreatedIso);
    } else if (status === 'pronto') {
      bucket.prontos += 1;
    }
  }

  return {
    tem_itens_churrasco: setores.churrasco.pendentes > 0 ? 1 : 0,
    tem_itens_cozinha: setores.cozinha.pendentes > 0 ? 1 : 0,
    tem_itens_bar: setores.bar.pendentes > 0 ? 1 : 0,
    setores
  };
}

/**
 * Preserva o created_at original dos itens existentes quando PUT /atualizar-itens recria as linhas.
 */
function mapearCreatedAtParaReinsercao(itensNovos, itensAtuais, fallbackIso) {
  const exatos = new Map();
  const porMenuStatus = new Map();

  for (const atual of (itensAtuais || [])) {
    const st = String(atual.status || 'pendente').trim().toLowerCase();
    const obs = String(atual.observacao || '').trim().toLowerCase();
    const ts = normalizarDataIsoUtc(atual.created_at) || normalizarDataIsoUtc(fallbackIso) || new Date().toISOString();
    const entry = { ts, quantidade: Number(atual.quantidade) || 0 };

    const chaveExata = `${atual.menu_id}_${st}_${obs}`;
    if (!exatos.has(chaveExata)) exatos.set(chaveExata, []);
    exatos.get(chaveExata).push(entry);

    const chaveMenuSt = `${atual.menu_id}_${st}`;
    if (!porMenuStatus.has(chaveMenuSt)) porMenuStatus.set(chaveMenuSt, []);
    porMenuStatus.get(chaveMenuSt).push(entry);
  }

  const padrao = normalizarDataIsoUtc(fallbackIso) || new Date().toISOString();

  return (itensNovos || []).map(item => {
    const st = String(item.status || 'pendente').trim().toLowerCase();
    const obs = String(item.observacao || '').trim().toLowerCase();
    const chaveExata = `${item.menu_id}_${st}_${obs}`;
    const chaveMenuSt = `${item.menu_id}_${st}`;

    let matched = null;
    if (exatos.has(chaveExata) && exatos.get(chaveExata).length > 0) {
      matched = exatos.get(chaveExata).shift();
      const listaMS = porMenuStatus.get(chaveMenuSt);
      if (listaMS) {
        const idx = listaMS.indexOf(matched);
        if (idx !== -1) listaMS.splice(idx, 1);
      }
    } else if (porMenuStatus.has(chaveMenuSt) && porMenuStatus.get(chaveMenuSt).length > 0) {
      matched = porMenuStatus.get(chaveMenuSt).shift();
    }

    if (matched) {
      return matched.ts;
    }

    // Itens novos/substituídos ou com novo status não devem herdar created_at antigo vindo do frontend
    return padrao;
  });
}

function isRegistroFuncionario(obj = {}) {
  if (!obj || typeof obj !== 'object') return false;
  const val = obj.is_funcionario;
  if (val === 1 || val === true || val === '1' || val === 'true' || val === 't') return true;
  const tipo = String(obj.mesa_tipo || obj.tipo || obj.m_tipo || '').trim().toLowerCase();
  if (tipo === 'funcionario') return true;
  const nome = String(obj.mesa_numero || obj.numero || '').trim();
  return /^(funcion[aá]rio|func|staff|f-)\b/i.test(nome);
}

function getWherePedidosSetorSql() {
  return `LOWER(pi.status) = 'pendente' AND (` +
    `LOWER(p.status) IN ('recebido', 'aguardando_fechamento', 'pronto')` +
    ` OR (LOWER(p.status) = 'servido' AND (` +
    `LOWER(CAST(p.is_funcionario AS TEXT)) IN ('1', 'true', 't')` +
    ` OR LOWER(COALESCE(mes.tipo, '')) = 'funcionario'` +
    ` OR LOWER(COALESCE(p.mesa_numero, mes.numero, '')) LIKE 'func%'` +
    `))` +
    `)`;
}

module.exports = {
  BEBIDAS_OU_BAR_KEYWORDS,
  CHURRASCO_FALLBACK_KEYWORDS,
  normalizarCategoria,
  parseBoolOverride,
  parseCategoriasJson,
  carregarConfigSetores,
  isItemParaChurrasco,
  isItemParaCozinha,
  classificarSetorItem,
  normalizarDataIsoUtc,
  normalizarTimestampsItens,
  pickMinIsoTimestamp,
  pickMaxIsoTimestamp,
  resumirSetoresItens,
  mapearCreatedAtParaReinsercao,
  isRegistroFuncionario,
  getWherePedidosSetorSql
};
