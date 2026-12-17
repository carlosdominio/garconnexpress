const express = require('express');
const {
  normalizarDataIsoUtc,
  normalizarTimestampsItens,
  pickMinIsoTimestamp,
  pickMaxIsoTimestamp,
  mapearCreatedAtParaReinsercao,
  getWherePedidosSetorSql
} = require('../utils/setores');
const {
  getMenuImageMap,
  invalidateMenuCache,
  sendJsonWithEtag
} = require('../utils/cache');

module.exports = (ctx) => {
  const {
    query,
    runInTransaction,
    ensureDbInitialized,
    isAuthenticated,
    isAdmin,
    statusLimiter,
    orderLimiter,
    safePusherTrigger,
    notifyStatus,
    checkAndNotifyDelayedOrders,
    sendPushToGarcons,
    notifyDeliveryStatusToBot,
    formatarNomeMesaOuComanda,
    formatarNumeroBalcaoComanda,
    formatarDetalhesItensEntregues,
    normalizarItensParaNotificacao: ctxNormalizarItensParaNotificacao,
    buscarItensPedidoParaNotificacao: ctxBuscarItensPedidoParaNotificacao,
    calcularDetalhesEdicaoPedido,
    obterMetaPedidoParaPusher,
    getTaxaServicoMultiplicador,
    abaterEstoquePorFichaTecnica,
    retornarEstoquePorFichaTecnica,
    verificarEstoqueDisponivel,
    checkTemItemCozinha,
    checkTemItemChurrasco,
    getFilterCozinha,
    getFilterChurrasco,
    getFilterPreparo,
    sendWhatsAppMessage,
    isPostgres,
    getWhatsappSocket,
    consolidarItensPedido: ctxConsolidarItensPedido,
    getSqlMenuImagemExpr,
    normalizarUrlImagemMenu,
    emitirAtualizacaoEstoqueSeNecessario
  } = ctx;
  const buildImgExpr = getSqlMenuImagemExpr || ((col = 'm.imagem', idCol = 'm.id') => `CASE WHEN ${col} LIKE 'data:%' THEN ('/api/menu/' || CAST(${idCol} AS TEXT) || '/imagem/' || CAST(LENGTH(${col}) AS TEXT)) ELSE ${col} END`);
  const emitirEstoque = async (changedIds) => {
    if (Array.isArray(changedIds) && changedIds.length > 0) {
      invalidateMenuCache();
    }
    if (typeof emitirAtualizacaoEstoqueSeNecessario === 'function') {
      return emitirAtualizacaoEstoqueSeNecessario(changedIds);
    }
    if (Array.isArray(changedIds) && changedIds.length > 0) {
      return safePusherTrigger('garconnexpress', 'menu-atualizado', {});
    }
    return false;
  };

  const normalizarItensParaNotificacao = ctxNormalizarItensParaNotificacao || ((itensRows) => {
    if (!Array.isArray(itensRows) || itensRows.length === 0) return [];
    const naoCancelados = itensRows.filter(i => i && String(i.status || '').toLowerCase() !== 'cancelado');
    const fonte = naoCancelados.length > 0 ? naoCancelados : itensRows;
    return fonte
      .filter(i => i && (Number(i.qtd !== undefined ? i.qtd : i.quantidade) || 0) > 0)
      .map(i => ({
        menu_id: i.menu_id || null,
        nome: i.nome || `Item #${i.menu_id || ''}`,
        qtd: Number(i.qtd !== undefined ? i.qtd : i.quantidade) || 1
      }));
  });

  const buscarItensPedidoParaNotificacao = ctxBuscarItensPedidoParaNotificacao || (async (pedidoId) => {
    if (!pedidoId) return [];
    const res = await query(
      "SELECT pi.menu_id, pi.quantidade, pi.status, COALESCE(m.nome, 'Item') as nome FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? AND LOWER(COALESCE(pi.status, 'pendente')) != 'cancelado'",
      [pedidoId]
    );
    return normalizarItensParaNotificacao(res.rows || []);
  });

  const router = express.Router();
  const marcarEntregueLocks = new Set();

  async function executarUpdateAberturaMesa(queryFn, sqlComAbertura, sqlSemAbertura, paramsComAbertura, paramsSemAbertura) {
    try {
      return await queryFn(sqlComAbertura, paramsComAbertura);
    } catch (err) {
      if (String(err.message || '').includes('abertura_mesa')) {
        try {
          if (isPostgres) {
            await queryFn("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS abertura_mesa TIMESTAMP");
          } else {
            await queryFn("ALTER TABLE pedidos ADD COLUMN abertura_mesa TIMESTAMP");
          }
          return await queryFn(sqlComAbertura, paramsComAbertura);
        } catch (innerErr) {
          console.warn("⚠️ Fallback para query sem abertura_mesa:", innerErr.message);
          return await queryFn(sqlSemAbertura, paramsSemAbertura);
        }
      }
      throw err;
    }
  }

  // Consolidação de itens idênticos (mesmo produto, observação, status e preço)
  const consolidarItensPedido = ctxConsolidarItensPedido || (async (pedidoId, customQuery = query) => {
    if (!pedidoId) return;
    try {
      let itensRes;
      try {
        itensRes = await customQuery(`
          SELECT pi.id, pi.menu_id, pi.quantidade, pi.observacao, pi.status, pi.created_at, COALESCE(pi.preco, m.preco) as preco
          FROM pedido_itens pi
          LEFT JOIN menu m ON pi.menu_id = m.id
          WHERE (pi.pedido_id = ? OR CAST(pi.pedido_id AS TEXT) = ?)
          ORDER BY pi.id ASC
        `, [pedidoId, String(pedidoId)]);
      } catch (errCreatedCol) {
        itensRes = await customQuery(`
          SELECT pi.id, pi.menu_id, pi.quantidade, pi.observacao, pi.status, COALESCE(pi.preco, m.preco) as preco
          FROM pedido_itens pi
          LEFT JOIN menu m ON pi.menu_id = m.id
          WHERE (pi.pedido_id = ? OR CAST(pi.pedido_id AS TEXT) = ?)
          ORDER BY pi.id ASC
        `, [pedidoId, String(pedidoId)]);
      }
      const itens = itensRes.rows || [];

      if (itens.length <= 1) return;

      const vistos = {};
      let houveMesclagem = false;

      for (const item of itens) {
        if (item.status && item.status.toLowerCase() === 'cancelado') continue;

        const obsNorm = (item.observacao || '').trim().toLowerCase();
        const statusNorm = (item.status || 'pendente').trim().toLowerCase();
        const precoUnit = parseFloat(item.preco || 0).toFixed(2);
        const chave = `${item.menu_id}_${obsNorm}_${statusNorm}_${precoUnit}`;

        if (vistos[chave]) {
          houveMesclagem = true;
          const novaQtd = Number(vistos[chave].quantidade) + Number(item.quantidade);
          const targetCreatedAt = pickMinIsoTimestamp(vistos[chave].created_at, item.created_at);
          try {
            await customQuery("UPDATE pedido_itens SET quantidade = ?, preco = COALESCE(preco, ?), created_at = COALESCE(?, created_at) WHERE id = ?", [
              novaQtd,
              parseFloat(item.preco || 0),
              targetCreatedAt,
              vistos[chave].id
            ]);
          } catch (errUpdCol) {
            await customQuery("UPDATE pedido_itens SET quantidade = ?, preco = COALESCE(preco, ?) WHERE id = ?", [
              novaQtd,
              parseFloat(item.preco || 0),
              vistos[chave].id
            ]);
          }
          await customQuery("DELETE FROM pedido_itens WHERE id = ?", [item.id]);
          vistos[chave].quantidade = novaQtd;
          vistos[chave].created_at = targetCreatedAt;
        } else {
          vistos[chave] = { id: item.id, quantidade: Number(item.quantidade), created_at: item.created_at || null };
        }
      }

      if (houveMesclagem) {
        const todosItens = (await customQuery(`
          SELECT i.quantidade, COALESCE(i.preco, m.preco) as preco 
          FROM pedido_itens i 
          LEFT JOIN menu m ON i.menu_id = m.id 
          WHERE (i.pedido_id = ? OR CAST(i.pedido_id AS TEXT) = ?) 
            AND (i.status IS NULL OR LOWER(i.status) != 'cancelado')
        `, [pedidoId, String(pedidoId)])).rows || [];

        const subtotal = todosItens.reduce((sum, i) => sum + ((parseFloat(i.preco) || 0) * (Number(i.quantidade) || 0)), 0);
        const ped = (await customQuery("SELECT cobrar_taxa FROM pedidos WHERE (id = ? OR CAST(id AS TEXT) = ?)", [pedidoId, String(pedidoId)])).rows?.[0];
        const cobrarTaxa = ped ? (ped.cobrar_taxa == 1 || ped.cobrar_taxa === true) : false;
        const taxaMultiplicador = cobrarTaxa ? (await getTaxaServicoMultiplicador()) : 1;
        const total = Math.round(subtotal * taxaMultiplicador * 100) / 100;

        await customQuery("UPDATE pedidos SET total = ? WHERE (id = ? OR CAST(id AS TEXT) = ?)", [total, pedidoId, String(pedidoId)]);
      }
    } catch (err) {
      console.warn(`⚠️ [CONSOLIDAR_ITENS] Erro ao consolidar pedido #${pedidoId}:`, err.message);
    }
  });

  function getColPagamento(forma) {
    const formasValidas = {
      'Cartão': 'total_cartao',
      'Pix': 'total_pix',
      'Dinheiro': 'total_dinheiro',
      'Credito': 'total_cartao',
      'Debito': 'total_cartao',
      'Crédito': 'total_cartao',
      'Débito': 'total_cartao',
    };
    return formasValidas[forma] || 'total_dinheiro';
  }

  // GET /api/pedidos/ativos-detalhado
  router.get('/ativos-detalhado', ensureDbInitialized, isAuthenticated, async (req, res) => {
    try {
      const filtroDeliverySql = req.query.delivery === 'true' ? " AND p.garcom_id = 'DELIVERY'" : '';
      let pedidosRes;
      try {
        pedidosRes = await query(`
          SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, COALESCE(m.tipo, CASE WHEN UPPER(COALESCE(p.mesa_numero, '')) LIKE '%BALC%' THEN 'balcao' WHEN p.mesa_id IS NULL AND (p.garcom_id IS NULL OR p.garcom_id != 'DELIVERY') THEN 'balcao' ELSE NULL END) as mesa_tipo, (CASE WHEN COALESCE(p.is_comanda, 0) = 1 OR COALESCE(m.is_comanda, 0) = 1 THEN 1 ELSE 0 END) as is_comanda, (CASE WHEN CAST(p.is_funcionario AS TEXT) IN ('1', 'true', 't') OR CAST(m.is_funcionario AS TEXT) IN ('1', 'true', 't') THEN 1 ELSE 0 END) as is_funcionario, COALESCE(p.funcionario_nome, m.funcionario_nome) as funcionario_nome, g.nome as garcom_nome 
          FROM pedidos p 
          LEFT JOIN mesas m ON (
            CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
            OR (
              NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
              AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
            )
          )
          LEFT JOIN garcons g ON p.garcom_id = g.usuario
          WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho')${filtroDeliverySql}
          ORDER BY p.created_at DESC
        `);
      } catch (e) {
        console.warn("Query com fallback em ativos-detalhado:", e.message);
        try {
          if (isPostgres) {
            await query("ALTER TABLE mesas ADD COLUMN IF NOT EXISTS tipo TEXT DEFAULT 'mesa'; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_numero TEXT; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_funcionario BOOLEAN DEFAULT FALSE; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS funcionario_nome TEXT;");
          }
        } catch (migErr) {}
        
        try {
          pedidosRes = await query(`
            SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, CASE WHEN UPPER(COALESCE(p.mesa_numero, m.numero, '')) LIKE '%BALC%' THEN 'balcao' WHEN p.mesa_id IS NULL AND (p.garcom_id IS NULL OR p.garcom_id != 'DELIVERY') THEN 'balcao' ELSE 'mesa' END as mesa_tipo, (CASE WHEN CAST(p.is_funcionario AS TEXT) IN ('1', 'true', 't') OR CAST(m.is_funcionario AS TEXT) IN ('1', 'true', 't') THEN 1 ELSE 0 END) as is_funcionario, COALESCE(p.funcionario_nome, m.funcionario_nome) as funcionario_nome, g.nome as garcom_nome 
            FROM pedidos p 
            LEFT JOIN mesas m ON (
              CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
              OR (
                NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
                AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
              )
            )
            LEFT JOIN garcons g ON p.garcom_id = g.usuario
            WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho')${filtroDeliverySql}
            ORDER BY p.created_at DESC
          `);
        } catch (finalErr) {
          pedidosRes = await query(`
            SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, m.numero as mesa_numero, g.nome as garcom_nome 
            FROM pedidos p 
            LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
            LEFT JOIN garcons g ON p.garcom_id = g.usuario
            WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho')${filtroDeliverySql}
            ORDER BY p.created_at DESC
          `);
        }
      }
      
      const pedidos = pedidosRes.rows.map(p => {
        if (p.created_str) {
          let dateStr = p.created_str;
          if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
          p.created_at = dateStr;
        }
        if (p.fechamento_str) {
          let dateStr = p.fechamento_str;
          if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
          p.fechamento_solicitado_em = dateStr;
        }
        return p;
      });
      if (pedidos.length === 0) return sendJsonWithEtag(req, res, [], { cacheControl: 'private, no-cache' });

      const pedidoIds = pedidos.map(p => p.id);
      const placeholders = pedidoIds.map(() => '?').join(',');
      const itensRes = await query(`
        SELECT pi.*, CAST(pi.created_at AS TEXT) as created_str, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco
        FROM pedido_itens pi
        LEFT JOIN menu m ON pi.menu_id = m.id
        WHERE pi.pedido_id IN (${placeholders})
      `, pedidoIds).catch(() => query(`
        SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco
        FROM pedido_itens pi
        LEFT JOIN menu m ON pi.menu_id = m.id
        WHERE pi.pedido_id IN (${placeholders})
      `, pedidoIds));

      const itensMap = {};
      normalizarTimestampsItens(itensRes.rows).forEach(item => {
        if (!itensMap[item.pedido_id]) itensMap[item.pedido_id] = [];
        itensMap[item.pedido_id].push(item);
      });

      const resultado = pedidos.map(p => ({
        ...p,
        itens: itensMap[p.id] || []
      }));

      return sendJsonWithEtag(req, res, resultado, { cacheControl: 'private, no-cache' });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos
  router.get('/', ensureDbInitialized, isAuthenticated, async (req, res) => {
    if (req.query.ping === '1') {
      return res.json({ ok: true });
    }
    try {
      let result;
      try {
        result = await query(`
          SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, g.nome as garcom_nome 
          FROM pedidos p 
          LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) 
          LEFT JOIN garcons g ON p.garcom_id = g.usuario 
          WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho') 
          ORDER BY p.created_at DESC
        `);
      } catch(e) {
        try {
          if (isPostgres) {
            await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_numero TEXT; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0;");
          }
        } catch(migErr) {}
        try {
          result = await query(`
            SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, m.tipo as mesa_tipo, g.nome as garcom_nome 
            FROM pedidos p 
            LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) 
            LEFT JOIN garcons g ON p.garcom_id = g.usuario 
            WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho') 
            ORDER BY p.created_at DESC
          `);
        } catch(finalErr) {
          result = await query(`
            SELECT p.*, COALESCE(p.mesa_numero, m.numero) as mesa_numero, m.tipo as mesa_tipo, g.nome as garcom_nome 
            FROM pedidos p 
            LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) 
            LEFT JOIN garcons g ON p.garcom_id = g.usuario 
            WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho') 
            ORDER BY p.created_at DESC
          `);
        }
      }
      res.json(result.rows || []);
    } catch (error) {
      console.error('❌ Erro em router.get /api/pedidos:', error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos/cozinha
  router.get('/cozinha', ensureDbInitialized, isAuthenticated, async (req, res) => {
    res.setHeader('X-Debug-Version', '1.0.3');
    try {
      const filterCozinha = await getFilterCozinha();
      const whereClause = getWherePedidosSetorSql();

      const result = await query(`
        SELECT 
          pi.id as item_id, 
          pi.quantidade, 
          pi.observacao, 
          pi.status as item_status,
          m.nome as item_nome, 
          m.categoria, 
          p.id as pedido_id, 
          p.status as pedido_status,
          p.created_at,
          p.observacao as pedido_observacao,
          p.garcom_id,
          COALESCE(g.nome, p.garcom_id) as garcom_nome,
          COALESCE(NULLIF(p.mesa_numero, ''), mes.numero) as mesa_numero,
          p.is_comanda,
          mes.tipo as mesa_tipo,
          p.is_funcionario,
          p.funcionario_nome
        FROM pedido_itens pi
        JOIN menu m ON pi.menu_id = m.id 
        JOIN pedidos p ON pi.pedido_id = p.id 
        LEFT JOIN mesas mes ON (CAST(p.mesa_id AS TEXT) = CAST(mes.id AS TEXT) OR p.mesa_id = mes.numero) 
        LEFT JOIN garcons g ON p.garcom_id = g.usuario
        WHERE (${whereClause}) AND ${filterCozinha}
        ORDER BY p.created_at ASC
      `);
      
      res.json(result.rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos/churrasco
  router.get('/churrasco', ensureDbInitialized, isAuthenticated, async (req, res) => {
    try {
      const filterChurrasco = await getFilterChurrasco();
      const whereClause = getWherePedidosSetorSql();

      const result = await query(`
        SELECT 
          pi.id as item_id, 
          pi.quantidade, 
          pi.observacao, 
          pi.status as item_status,
          m.nome as item_nome, 
          m.categoria, 
          p.id as pedido_id, 
          p.status as pedido_status,
          p.created_at,
          p.observacao as pedido_observacao,
          p.garcom_id,
          COALESCE(g.nome, p.garcom_id) as garcom_nome,
          COALESCE(NULLIF(p.mesa_numero, ''), mes.numero) as mesa_numero,
          p.is_comanda,
          mes.tipo as mesa_tipo,
          p.is_funcionario,
          p.funcionario_nome
        FROM pedido_itens pi
        JOIN menu m ON pi.menu_id = m.id 
        JOIN pedidos p ON pi.pedido_id = p.id 
        LEFT JOIN mesas mes ON (CAST(p.mesa_id AS TEXT) = CAST(mes.id AS TEXT) OR p.mesa_id = mes.numero) 
        LEFT JOIN garcons g ON p.garcom_id = g.usuario
        WHERE (${whereClause}) AND ${filterChurrasco}
        ORDER BY p.created_at ASC
      `);
      
      res.json(result.rows);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos/:id/pagamentos
  router.get('/:id/pagamentos', isAuthenticated, async (req, res) => {
    try {
      const { id } = req.params;
      try {
        const pagamentos = (await query("SELECT * FROM pagamentos WHERE pedido_id = ? ORDER BY data ASC", [id])).rows;
        res.json(pagamentos || []);
      } catch (e) {
        res.json([]);
      }
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // GET /api/pedidos/historico-detalhado
  router.get('/historico-detalhado', ensureDbInitialized, isAuthenticated, async (req, res) => {
    try {
      let pedidosRes;
      const joinMesaHist = `(
        CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
        OR (
          NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
          AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
        )
      )`;
      try {
        pedidosRes = await query(`
          SELECT p.*, 
            COALESCE(p.mesa_numero, m.numero) as mesa_numero, 
            COALESCE(p.is_comanda, m.is_comanda) as is_comanda, 
            g.nome as garcom_nome 
          FROM pedidos p 
          LEFT JOIN mesas m ON ${joinMesaHist} 
          LEFT JOIN garcons g ON p.garcom_id = g.usuario 
          WHERE p.status IN ('entregue', 'cancelado') 
          ORDER BY p.created_at DESC 
          LIMIT 50
        `);
      } catch (errCol) {
        if (isPostgres) {
          try {
            await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_numero TEXT; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0;");
          } catch(e) {}
        }
        pedidosRes = await query(`
          SELECT p.*, 
            m.numero as mesa_numero, 
            m.is_comanda as is_comanda, 
            g.nome as garcom_nome 
          FROM pedidos p 
          LEFT JOIN mesas m ON ${joinMesaHist} 
          LEFT JOIN garcons g ON p.garcom_id = g.usuario 
          WHERE p.status IN ('entregue', 'cancelado') 
          ORDER BY p.created_at DESC 
          LIMIT 50
        `);
      }
      
      const vistosHistIds = new Set();
      const pedidos = (pedidosRes.rows || []).filter(p => {
        const k = String(p.id);
        if (vistosHistIds.has(k)) return false;
        vistosHistIds.add(k);
        return true;
      });
      if (pedidos.length === 0) return sendJsonWithEtag(req, res, [], { cacheControl: 'private, no-cache' });

      const ids = pedidos.map(p => p.id);
      const idList = ids.join(',');

      const [itensRes, pagamentosRes] = await Promise.all([
        query(`SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id IN (${idList})`),
        query(`SELECT * FROM pagamentos WHERE pedido_id IN (${idList}) ORDER BY data ASC`)
      ]);

      const itensMap = {};
      itensRes.rows.forEach(it => {
        if (!itensMap[it.pedido_id]) itensMap[it.pedido_id] = [];
        itensMap[it.pedido_id].push(it);
      });

      const pagamentosMap = {};
      pagamentosRes.rows.forEach(pg => {
        if (!pagamentosMap[pg.pedido_id]) pagamentosMap[pg.pedido_id] = [];
        pagamentosMap[pg.pedido_id].push(pg);
      });

      const resultado = pedidos.map(p => ({
        ...p,
        itens: itensMap[p.id] || [],
        pagamentos: pagamentosMap[p.id] || []
      }));

      return sendJsonWithEtag(req, res, resultado, { cacheControl: 'private, no-cache' });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos/historico
  router.get('/historico', isAuthenticated, async (req, res) => {
    try {
      let result;
      const joinMesaHist = `(
        CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
        OR (
          NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
          AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
        )
      )`;
      try {
        result = await query(`SELECT p.*, COALESCE(p.mesa_numero, m.numero) as mesa_numero, COALESCE(p.is_comanda, m.is_comanda) as is_comanda, g.nome as garcom_nome FROM pedidos p LEFT JOIN mesas m ON ${joinMesaHist} LEFT JOIN garcons g ON p.garcom_id = g.usuario WHERE p.status IN ('entregue', 'cancelado') ORDER BY p.created_at DESC LIMIT 50`);
      } catch(e) {
        result = await query(`SELECT p.*, m.numero as mesa_numero, m.is_comanda as is_comanda, g.nome as garcom_nome FROM pedidos p LEFT JOIN mesas m ON ${joinMesaHist} LEFT JOIN garcons g ON p.garcom_id = g.usuario WHERE p.status IN ('entregue', 'cancelado') ORDER BY p.created_at DESC LIMIT 50`);
      }
      const vistosHist = new Set();
      res.json((result.rows || []).filter(p => {
        const k = String(p.id);
        if (vistosHist.has(k)) return false;
        vistosHist.add(k);
        return true;
      }));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // DELETE /api/pedidos/limpar
  router.delete('/limpar', isAdmin, async (req, res) => {
    try {
      const countRes = await query("SELECT COUNT(*) as qtd FROM pedidos WHERE status IN ('entregue', 'cancelado')");
      const quantidadeRemovida = Number(countRes.rows[0]?.qtd || 0);
      await query("DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE status IN ('entregue', 'cancelado'))");
      await query("DELETE FROM pagamentos WHERE pedido_id IN (SELECT id FROM pedidos WHERE status IN ('entregue', 'cancelado'))");
      await query("DELETE FROM pedidos WHERE status IN ('entregue', 'cancelado')");
      await safePusherTrigger('garconnexpress', 'historico-limpo', { quantidade_removida: quantidadeRemovida });
      res.json({ success: true, quantidade_removida: quantidadeRemovida });
    } catch (error) { res.status(500).json({ error: "Erro ao limpar: " + error.message }); }
  });

  // GET /api/pedidos/ativo-telefone/:telefone
  router.get('/ativo-telefone/:telefone', ensureDbInitialized, isAuthenticated, async (req, res) => {
    try {
      const { telefone } = req.params;
      const cleanPhone = telefone.replace(/\D/g, '');
      if (!cleanPhone) return res.status(400).json({ error: 'Telefone inválido' });
      const queryStr = `
        SELECT * FROM pedidos 
        WHERE garcom_id = 'DELIVERY' 
          AND status NOT IN ('entregue', 'cancelado') 
          AND (cliente_telefone = ? OR cliente_telefone LIKE ?)
        ORDER BY id DESC LIMIT 1
      `;
      const result = await query(queryStr, [cleanPhone, `%${cleanPhone}`]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'Nenhum pedido ativo encontrado' });
      res.json(result.rows[0]);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos/mesa/:mesaId
  router.get('/mesa/:mesaId', ensureDbInitialized, isAuthenticated, async (req, res) => { 
    try {
      const pedidoRes = await query(`SELECT p.*, CAST(p.created_at AS TEXT) as created_str FROM pedidos p WHERE mesa_id = ? AND status NOT IN ('entregue', 'cancelado', 'rascunho') ORDER BY created_at DESC LIMIT 1`, [req.params.mesaId]);
      const pedido = pedidoRes.rows[0] || null;
      if (pedido) {
        if (pedido.created_str || pedido.created_at) {
          pedido.created_at = normalizarDataIsoUtc(pedido.created_str || pedido.created_at) || pedido.created_at;
          delete pedido.created_str;
        }
        try {
          // FIX #4: LEFT JOIN para não esconder itens cujo menu foi removido
          const [itensRes, imgMap] = await Promise.all([
            query(`SELECT pi.*, CAST(pi.created_at AS TEXT) as created_str, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [pedido.id]).catch(() => query(`SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [pedido.id])),
            getMenuImageMap(query)
          ]);
          const itensNorm = normalizarTimestampsItens(itensRes.rows);
          itensNorm.forEach(r => {
            r.imagem = imgMap.get(String(r.menu_id)) || null;
            if (typeof normalizarUrlImagemMenu === 'function') {
              normalizarUrlImagemMenu(r, req, 'imagem');
            }
          });
          pedido.itens = itensNorm;
        } catch (itemErr) {
          // FIX #3: nunca mascarar falha de SQL com pedido.itens = [] quando há itens
          console.error('❌ Erro ao anexar itens ao pedido de mesa:', itemErr.message);
          throw itemErr;
        }
      }
      return sendJsonWithEtag(req, res, pedido, { cacheControl: 'private, no-cache' });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // GET /api/pedidos/rascunho/mesa/:mesaId
  router.get('/rascunho/mesa/:mesaId', isAuthenticated, async (req, res) => {
    const mesaId = req.params.mesaId;
    try {
      const rascunho = (await query("SELECT id, mesa_id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho' LIMIT 1", [mesaId])).rows[0];
      if (!rascunho) return res.status(404).json({ error: 'Nenhum rascunho encontrado para esta mesa.' });
      
      const itens = (await query(`
        SELECT pi.quantidade, COALESCE(m.id, pi.menu_id) as menu_id, COALESCE(m.nome, 'Item Removido') as nome
        FROM pedido_itens pi
        LEFT JOIN menu m ON pi.menu_id = m.id
        WHERE pi.pedido_id = ? AND pi.status = 'rascunho'
      `, [rascunho.id])).rows;
      
      const rm = await query("SELECT numero FROM mesas WHERE id = ?", [mesaId]);
      const mesa_numero = rm.rows[0] ? rm.rows[0].numero : mesaId;

      res.json({
        mesa_id: Number(mesaId),
        mesa_numero: mesa_numero,
        pedido_id: rascunho.id,
        itens: itens
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // GET /api/pedidos/:id
  router.get('/:id', ensureDbInitialized, isAuthenticated, async (req, res) => {
    try {
      let result;
      try {
        result = await query(`SELECT p.*, COALESCE(p.mesa_numero, m.numero) as mesa_numero, COALESCE(p.is_comanda, m.is_comanda) as is_comanda, g.nome as garcom_nome FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) LEFT JOIN garcons g ON p.garcom_id = g.usuario WHERE p.id = ?`, [req.params.id]);
      } catch(e) {
        result = await query(`SELECT p.*, m.numero as mesa_numero, m.is_comanda as is_comanda, g.nome as garcom_nome FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) LEFT JOIN garcons g ON p.garcom_id = g.usuario WHERE p.id = ?`, [req.params.id]);
      }
      if (result.rows.length === 0) return res.status(404).json({ error: 'Pedido não encontrado' });
      res.json(result.rows[0]);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/pedidos/:id/itens
  router.get('/:id/itens', ensureDbInitialized, isAuthenticated, async (req, res) => { 
    try {
      const pedidoRes = await query("SELECT garcom_id FROM pedidos WHERE id = ?", [req.params.id]);
      if (pedidoRes.rows.length === 0) return res.status(404).json({ error: 'Pedido não encontrado' });
      const [result, imgMap] = await Promise.all([
        query(`SELECT pi.*, CAST(pi.created_at AS TEXT) as created_str, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [req.params.id]).catch(() => query(`SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [req.params.id])),
        getMenuImageMap(query)
      ]);
      const rowsItens = normalizarTimestampsItens(result.rows);
      rowsItens.forEach(r => {
        r.imagem = imgMap.get(String(r.menu_id)) || null;
        if (typeof normalizarUrlImagemMenu === 'function') {
          normalizarUrlImagemMenu(r, req, 'imagem');
        }
      });
      return sendJsonWithEtag(req, res, rowsItens, { cacheControl: 'private, no-cache' });
    } catch (error) {
      console.error('Erro ao buscar itens do pedido:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // DELETE /api/pedidos/itens/:id
  router.delete('/itens/:id', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    try {
      const item = (await query("SELECT pi.pedido_id, pi.menu_id, pi.quantidade, pi.status, COALESCE(m.nome, 'Item') as nome FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.id = ?", [id])).rows[0];
      if (!item) return res.status(404).json({ error: 'Item não encontrado' });
      const itensCanceladosUnico = [{ menu_id: item.menu_id, nome: item.nome || `Item #${item.menu_id}`, qtd: Number(item.quantidade) || 1 }];
      const changedStockIdsDelItem = await retornarEstoquePorFichaTecnica(item.menu_id, item.quantidade);
      await query("DELETE FROM pedido_itens WHERE id = ?", [id]);
      const itensRestantes = (await query("SELECT status FROM pedido_itens WHERE pedido_id = ?", [item.pedido_id])).rows;
      const eraPendente = !['pronto', 'entregue', 'cancelado'].includes(String(item.status || '').toLowerCase());
      const temCozinha = eraPendente ? await checkTemItemCozinha([item.menu_id]) : false;
      const temChurrasco = eraPendente ? await checkTemItemChurrasco([item.menu_id]) : false;

      if (itensRestantes.length === 0) {
        const pedido = (await query("SELECT p.mesa_id, p.mesa_numero, p.is_comanda, p.observacao, m.numero, m.tipo, m.is_comanda as mesa_is_comanda, p.garcom_id FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT) OR CAST(p.mesa_numero AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [item.pedido_id])).rows[0];
        await query("DELETE FROM pedidos WHERE id = ?", [item.pedido_id]);
        const mesaRefId = pedido ? (pedido.mesa_id || null) : null;
        const mesaRefNum = pedido ? (pedido.numero || pedido.mesa_numero || null) : null;
        const ehComanda = pedido ? (
          (Number(pedido.is_comanda) === 1) ||
          (Number(pedido.mesa_is_comanda) === 1) ||
          (pedido.tipo && String(pedido.tipo).toLowerCase().includes('comanda')) ||
          String(mesaRefNum || '').toLowerCase().startsWith('comanda')
        ) : false;
        if (pedido && (mesaRefId || mesaRefNum)) {
          if (ehComanda) {
            await query("DELETE FROM mesas WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT))", [mesaRefId, mesaRefNum]);
          } else {
            await query("UPDATE mesas SET status = 'livre' WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT))", [mesaRefId, mesaRefNum]);
          }
          await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [mesaRefId, mesaRefNum]);
          
          await safePusherTrigger('garconnexpress', `deslogar-mesa-${pedido.mesa_id || mesaRefNum}`, { 
            status: 'cancelado',
            mensagem: "Seu pedido foi cancelado e a mesa liberada. O acesso foi encerrado." 
          });
        }

        const numRaw = pedido ? (pedido.numero || pedido.mesa_numero || 'BALCÃO') : 'BALCÃO';
        const isCom = ehComanda ? 1 : 0;
        const isBalcPed = pedido && (pedido.tipo === 'balcao' || /^comanda\s*balc[aã]o\b/i.test(String(numRaw)));
        const fmtFn = formatarNomeMesaOuComanda || ((n, c) => (Number(c) === 1 ? `Comanda ${n}` : `Mesa ${n}`));
        const mesaNum = pedido
          ? (pedido.garcom_id === 'DELIVERY'
              ? `DELIVERY #${item.pedido_id}`
              : (isBalcPed && formatarNumeroBalcaoComanda ? formatarNumeroBalcaoComanda(numRaw) : fmtFn(numRaw, isCom)))
          : 'BALCÃO';
        const localStr = mesaNum;
        await safePusherTrigger('garconnexpress', 'pedido-cancelado', { 
          id: item.pedido_id,
          pedido_id: item.pedido_id, 
          mesa_numero: mesaNum,
          mesa_tipo: pedido ? (pedido.tipo || (isBalcPed ? 'balcao' : null)) : null,
          is_comanda: isCom,
          itens: itensCanceladosUnico,
          para_cozinha: temCozinha,
          para_churrasco: temChurrasco,
          garcom_id: pedido ? pedido.garcom_id : null,
          mensagem: `🚨 O Pedido #${item.pedido_id} (${localStr}) foi CANCELADO.` 
        });

        await notifyStatus(item.pedido_id, pedido ? pedido.mesa_id : null, 'cancelado', mesaNum, null, null, null, {
          mesa_tipo: pedido ? (pedido.tipo || (isBalcPed ? 'balcao' : null)) : null,
          is_comanda: isCom,
          observacao: pedido ? (pedido.observacao || null) : null,
          itens: itensCanceladosUnico
        });
      } else {
        const metaRem = await obterMetaPedidoParaPusher(item.pedido_id);
        const isCom = metaRem ? metaRem.is_comanda : 0;
        const mesaNum = metaRem ? metaRem.mesa_numero : 'BALCÃO';
        const nomeItem = item.nome || `Item #${item.menu_id}`;
        const detalhesEdicao = `➖ ${item.quantidade}x ${nomeItem}`;

        if (metaRem && metaRem.mesa_id) {
          safePusherTrigger('garconnexpress', `item-removido-mesa-${metaRem.mesa_id}`, {
            pedido_id: item.pedido_id,
            item_id: id
          }).catch(console.error);
        }

        safePusherTrigger('garconnexpress', 'novo-pedido', {
          para_cozinha: temCozinha,
          para_churrasco: temChurrasco,
          is_addition: false,
          is_removal: true,
          tipo_edicao: 'remocao',
          detalhes_edicao: detalhesEdicao,
          itens: itensCanceladosUnico,
          itens_removidos: itensCanceladosUnico,
          mesa_tipo: metaRem.mesa_tipo,
          is_comanda: isCom,
          is_funcionario: metaRem.is_funcionario,
          funcionario_nome: metaRem.funcionario_nome,
          mesa_numero: mesaNum,
          garcom_id: metaRem.garcom_id || 'ADMIN',
          pedido: {
            id: item.pedido_id,
            mesa_id: metaRem.mesa_id,
            mesa_numero: mesaNum,
            mesa_tipo: metaRem.mesa_tipo,
            is_comanda: isCom,
            is_funcionario: metaRem.is_funcionario,
            funcionario_nome: metaRem.funcionario_nome,
            observacao: metaRem.observacao || '',
            status: 'recebido',
            garcom_id: metaRem.garcom_id || 'ADMIN'
          }
        }).catch(console.error);

        const temPendente = itensRestantes.some(i => i.status === 'pendente');
        if (!temPendente) {
          await query("UPDATE pedidos SET status = 'servido' WHERE id = ?", [item.pedido_id]);
          const itensRestServ = await buscarItensPedidoParaNotificacao(item.pedido_id);
          await notifyStatus(item.pedido_id, null, 'servido', null, null, null, null, { itens: itensRestServ });
        }
        else await notifyStatus(item.pedido_id, null, 'itens_atualizados', null, detalhesEdicao, temCozinha, temChurrasco, { itens_removidos: itensCanceladosUnico, suprimir_push_garcom: true });
      }
      await emitirEstoque(changedStockIdsDelItem);
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // DELETE /api/pedidos/:id
  router.delete('/:id', isAdmin, async (req, res) => {
    const { id } = req.params;
    try {
      const pedido = (await query("SELECT m.id as mesa_id, p.garcom_id, p.status, p.total, p.pago_parcial, m.numero, m.tipo, m.is_comanda, p.mesa_numero, p.is_comanda as pedido_is_comanda FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT) OR CAST(p.mesa_numero AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [id])).rows[0];
      const metaExcluido = (pedido && typeof obterMetaPedidoParaPusher === 'function') ? await obterMetaPedidoParaPusher(id) : null;
      const itens = (await query("SELECT i.menu_id, i.quantidade, i.status, COALESCE(m.nome, 'Item') as nome FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ?", [id])).rows;
      const itensCanceladosDel = normalizarItensParaNotificacao(itens);
      
      const changedStockIdsDelPed = [];
      if (pedido && pedido.status !== 'cancelado' && pedido.status !== 'entregue') {
        for (const item of itens) {
          const idsRet = await retornarEstoquePorFichaTecnica(item.menu_id, item.quantidade);
          changedStockIdsDelPed.push(...(idsRet || []));
        }
      }

      // Só envia cancelamento para cozinha ou churrasco se os itens AINDA estivessem pendentes (não prontos/entregues)
      const itensPendentes = itens.filter(i => !['pronto', 'entregue', 'cancelado'].includes(String(i.status || '').toLowerCase()));
      const temCozinha = itensPendentes.length > 0 ? await checkTemItemCozinha(itensPendentes.map(i => i.menu_id)) : false;
      const temChurrasco = itensPendentes.length > 0 ? await checkTemItemChurrasco(itensPendentes.map(i => i.menu_id)) : false;
      
      await query("DELETE FROM pedido_itens WHERE (pedido_id = ? OR CAST(pedido_id AS TEXT) = ?)", [id, String(id)]);
      await query("DELETE FROM pagamentos WHERE (pedido_id = ? OR CAST(pedido_id AS TEXT) = ?)", [id, String(id)]);
      await query("DELETE FROM pedidos WHERE (id = ? OR CAST(id AS TEXT) = ?)", [id, String(id)]);
      
      if (pedido) {
        const isHistorico = pedido.status === 'entregue' || pedido.status === 'cancelado';
        const mesaRefId = pedido.mesa_id || null;
        const mesaRefNum = pedido.numero || pedido.mesa_numero || null;
        const ehComanda = (Number(pedido.is_comanda) === 1) ||
                          (Number(pedido.pedido_is_comanda) === 1) ||
                          (pedido.tipo && String(pedido.tipo).toLowerCase().includes('comanda')) ||
                          String(mesaRefNum || '').toLowerCase().startsWith('comanda');

        if (!isHistorico && (mesaRefId || mesaRefNum)) {
          const checkAtivos = await query("SELECT id FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado', 'rascunho') AND id != ?", [mesaRefId, mesaRefNum, mesaRefNum, id]);
          if (checkAtivos.rows.length === 0) {
              if (ehComanda) {
                await query("DELETE FROM mesas WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT))", [mesaRefId, mesaRefNum]);
              } else {
                await query("UPDATE mesas SET status = 'livre' WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT))", [mesaRefId, mesaRefNum]);
              }
          }
          await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [mesaRefId, mesaRefNum]);

          await safePusherTrigger('garconnexpress', `deslogar-mesa-${pedido.mesa_id || mesaRefNum}`, { 
            status: 'cancelado',
            mensagem: "Este pedido foi removido pelo estabelecimento. Seu acesso foi encerrado." 
          });
        }
        const numRaw = pedido ? (pedido.numero || pedido.mesa_numero || 'BALCÃO') : 'BALCÃO';
        const isCom = ehComanda ? 1 : 0;
        const fmtFn = formatarNomeMesaOuComanda || ((n, c) => (Number(c) === 1 ? `Comanda ${n}` : `Mesa ${n}`));
        const mesaNum = pedido.garcom_id === 'DELIVERY' ? `DELIVERY #${id}` : fmtFn(numRaw, isCom);
        const localStr = mesaNum;
        if (isHistorico) {
          await safePusherTrigger('garconnexpress', 'historico-excluido', {
            id: id,
            pedido_id: id,
            mesa_id: metaExcluido ? metaExcluido.mesa_id : pedido.mesa_id,
            mesa_numero: (metaExcluido && metaExcluido.mesa_numero) || mesaNum,
            mesa_tipo: metaExcluido ? metaExcluido.mesa_tipo : (pedido.tipo || null),
            is_comanda: metaExcluido ? metaExcluido.is_comanda : isCom,
            is_funcionario: Boolean(metaExcluido && metaExcluido.is_funcionario),
            funcionario_nome: metaExcluido ? metaExcluido.funcionario_nome : null,
            observacao: metaExcluido ? metaExcluido.observacao : null,
            garcom_id: pedido.garcom_id,
            status_anterior: pedido.status,
            valor: Number(pedido.total || 0) + Number(pedido.pago_parcial || 0)
          });
        } else {
          await safePusherTrigger('garconnexpress', 'pedido-cancelado', { 
            id: id, 
            pedido_id: id, 
            mesa_numero: mesaNum,
            is_comanda: isCom,
            itens: itensCanceladosDel,
            para_cozinha: temCozinha,
            para_churrasco: temChurrasco,
            garcom_id: pedido.garcom_id,
            mensagem: `🚨 O Pedido #${id} (${localStr}) foi REMOVIDO pelo Admin.` 
          });
        }
      }

      await emitirEstoque(changedStockIdsDelPed);
      if (pedido && pedido.mesa_id) {
        await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
      }
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // POST /api/pedidos
  router.post('/', orderLimiter || ((req, res, next) => next()), async (req, res, next) => {
    if (req.body && req.body.garcom_id === 'DELIVERY') {
      if (req.body.mesa_id) {
        return res.status(403).json({ error: 'Operação não permitida. Pedidos de Delivery não podem especificar mesa_id.' });
      }
      try {
        const configRes = await query("SELECT valor FROM sistema_config WHERE chave = 'delivery_aberto'");
        const deliveryAberto = configRes.rows && configRes.rows[0] ? configRes.rows[0].valor === 'true' : false;
        if (!deliveryAberto) {
          return res.status(400).json({ error: 'DELIVERY_FECHADO', message: 'O canal de Delivery está temporariamente fechado.' });
        }
      } catch (err) {
        return res.status(500).json({ error: 'Erro ao validar status de abertura do delivery: ' + err.message });
      }
      return next();
    }
    return isAuthenticated(req, res, next);
  }, async (req, res) => {
    let { mesa_id, garcom_id, itens, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, metodo_pagamento, valor_recebido, troco, is_funcionario, funcionario_nome } = req.body;
    if (req.user && req.user.role === 'cliente') { mesa_id = req.user.mesa_id; garcom_id = null; }
    
    const isDelivery = garcom_id === 'DELIVERY';
    const maxObsLength = isDelivery ? 2000 : 500;
    if (observacao && observacao.length > maxObsLength) {
      return res.status(400).json({ error: `A observação é muito longa. Limite de ${maxObsLength} caracteres.` });
    }

    let deveCobrarTaxa = cobrar_taxa !== false;
    let isFuncionario = !!is_funcionario;
    let funcNome = funcionario_nome ? String(funcionario_nome).trim() : null;
    try {
      // ── PRÉ-VALIDAÇÕES (fora da transação — leitura rápida sem lock) ──
      const caixaAberto = (await query("SELECT id FROM fluxo_caixa WHERE status = 'aberto'")).rows[0];
      if (!caixaAberto) return res.status(400).json({ error: 'O CAIXA ESTÁ FECHADO!' });

      if (mesa_id) {
        const mesaObj = (await query("SELECT id, numero, status, garcom_id, tipo, is_funcionario, funcionario_nome FROM mesas WHERE id = ?", [mesa_id])).rows[0];
        if (mesaObj && (mesaObj.status === 'fechando' || mesaObj.status === 'aguardando_fechamento')) {
          return res.status(400).json({ 
            error: 'MESA_OCUPADA', 
            message: 'Esta mesa está em processo de fechamento de conta ou aguardando pagamento.' 
          });
        }

        if (mesaObj) {
          if (mesaObj.is_funcionario || mesaObj.tipo === 'funcionario' || /^(func|staff|f-)/i.test(mesaObj.numero || '')) {
            isFuncionario = true;
            if (!funcNome) funcNome = mesaObj.funcionario_nome || mesaObj.numero;
          }
        }

        if (mesaObj && mesaObj.status === 'ocupada' && mesaObj.garcom_id && !isDelivery) {
          const isAdminRole = req.user && req.user.role === 'admin';
          const isClient = req.user && req.user.role === 'cliente';
          if (!isAdminRole && !isClient && mesaObj.garcom_id !== garcom_id) {
              console.log(`🔒 [BLOQUEIO DE ACESSO] Garçom ${garcom_id} tentou acessar a mesa ${mesa_id} que está bloqueada para o garçom ${mesaObj.garcom_id}`);
              return res.status(403).json({
                  error: 'MESA_ATENDIDA_POR_OUTRO',
                  message: `MESA BLOQUEADA! O garçom selecionado na fila (${mesaObj.garcom_id}) deve atender esta mesa.`
              });
          }
        }
      }

      if (isFuncionario && cobrar_taxa === undefined) {
        deveCobrarTaxa = false;
      }

      // ── CÁLCULO DE FRETE (fora da transação — chamada externa Nominatim) ──
      let total;
      let taxaEntrega = 0;
      let distKm = 0;
      let subtotalReal = 0;

      if (garcom_id === 'DELIVERY') {
        const cfgMap = await (require('../utils/cache').getCachedSistemaConfigMap)(
          query,
          'frete',
          "SELECT chave, valor FROM sistema_config WHERE chave LIKE 'frete_%'",
          [],
          60
        );

        const taxaBase = parseFloat(cfgMap['frete_taxa_base']) || 5.00;
        const kmBaseIncluso = parseFloat(cfgMap['frete_km_base_incluso']) || 2.0;
        const valorKmAdicional = parseFloat(cfgMap['frete_valor_km_adicional']) || 1.50;
        const raioMaximo = parseFloat(cfgMap['frete_raio_maximo']) || 15.0;

        const latRestaurante = parseFloat(cfgMap['frete_lat_restaurante']) || -9.6600395;
        const lngRestaurante = parseFloat(cfgMap['frete_lng_restaurante']) || -35.7515460;
        let destLat = parseFloat(req.body.lat_cliente || req.body.lat);
        let destLng = parseFloat(req.body.lng_cliente || req.body.lng);

        if (req.body.tipo_entrega === 'retirada' || req.body.is_retirada) {
          taxaEntrega = 0;
          distKm = 0;
        } else {
          if ((isNaN(destLat) || isNaN(destLng)) && (req.body.endereco || req.body.cep)) {
            try {
              const queryStr = req.body.cep || req.body.endereco;
              const nomCtrl = new AbortController();
              const nomTimeout = setTimeout(() => nomCtrl.abort(), 5000);
              const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(queryStr)}&limit=1`, {
                headers: { 'User-Agent': 'GarcomExpress/2.0' },
                signal: nomCtrl.signal
              }).finally(() => clearTimeout(nomTimeout));
              if (nomRes.ok) {
                const nomData = await nomRes.json();
                if (nomData && nomData.length > 0) {
                  destLat = parseFloat(nomData[0].lat);
                  destLng = parseFloat(nomData[0].lon);
                }
              }
            } catch (errNom) {
              console.warn('⚠️ Erro ao geolocalizar endereço via Nominatim:', errNom.message);
            }
          }

          if (!isNaN(destLat) && !isNaN(destLng)) {
            const R = 6371;
            const dLat = (destLat - latRestaurante) * Math.PI / 180;
            const dLon = (destLng - lngRestaurante) * Math.PI / 180;
            const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                      Math.cos(latRestaurante * Math.PI / 180) * Math.cos(destLat * Math.PI / 180) *
                      Math.sin(dLon / 2) * Math.sin(dLon / 2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            distKm = Math.round((R * c * 1.3) * 100) / 100;

            if (distKm > raioMaximo && (!req.user || req.user.role !== 'admin')) {
              return res.status(400).json({ error: `Endereço a ${distKm}km excede o raio máximo de entrega (${raioMaximo} km).` });
            }

            taxaEntrega = taxaBase;
            if (distKm > kmBaseIncluso) {
              taxaEntrega += ((distKm - kmBaseIncluso) * valorKmAdicional);
            }
          } else {
            taxaEntrega = taxaBase;
          }
        }
        taxaEntrega = Math.round(taxaEntrega * 100) / 100;
      }

      // ── Calcula subtotal com preços do banco (pré-transação, não precisa de lock) ──
      const isAdminUser = req.user && (req.user.role === 'admin' || req.user.role === 'administrador');
      for (const item of (itens || [])) {
        if (!item.quantidade || item.quantidade <= 0) {
          return res.status(400).json({ error: `Quantidade inválida (menor ou igual a zero) detectada.` });
        }
        const p = (await query("SELECT nome, estoque, preco FROM menu WHERE id = ?", [item.menu_id])).rows[0];
        if (!p) return res.status(400).json({ error: `Produto não encontrado: ID ${item.menu_id}` });
        const precoOficial = parseFloat(p.preco) || 0;
        let precoFinal = precoOficial;
        if (isAdminUser && item.preco !== undefined && item.preco !== null && item.preco !== '') {
          const parsed = parseFloat(item.preco);
          if (!isNaN(parsed) && parsed >= 0) {
            precoFinal = Math.round(parsed * 100) / 100;
          }
        }
        item.preco_unitario = precoFinal;
        subtotalReal += (precoFinal * item.quantidade);
      }

      if (isDelivery) {
        total = subtotalReal + taxaEntrega;
      } else {
        const taxaMultiplicador = await getTaxaServicoMultiplicador();
        total = deveCobrarTaxa ? Math.round(subtotalReal * taxaMultiplicador * 100) / 100 : subtotalReal;
      }

      const fPag = forma_pagamento || metodo_pagamento || null;
      const vRec = valor_recebido || 0;
      const vTrc = troco || 0;

      // ── TRANSAÇÃO ATÔMICA: verificação de estoque + INSERT + abate ──
      const { pedidoId, changedStockIds } = await runInTransaction(async (tx) => {
        // 1. Re-verificar pedido ativo na mesa (dentro da transação para evitar duplicatas)
        if (mesa_id) {
          const pedidoAtivo = (await tx("SELECT id FROM pedidos WHERE mesa_id = ? AND status NOT IN ('entregue', 'cancelado', 'rascunho')", [mesa_id])).rows[0];
          if (pedidoAtivo) {
            console.log(`🚫 [BLOQUEIO] Tentativa de duplicar pedido na Mesa ${mesa_id}. Pedido ativo detectado: #${pedidoAtivo.id}`);
            throw Object.assign(new Error('Já existe um pedido em andamento para esta mesa. Use a função de adicionar itens.'), { statusCode: 400, errorCode: 'MESA_OCUPADA', pedido_id: pedidoAtivo.id });
          }
        }

        // 2. Verificar e reservar estoque atomicamente (dentro da transação)
        for (const item of (itens || [])) {
          const checagemEstoque = await verificarEstoqueDisponivel(item.menu_id, item.quantidade, tx);
          if (!checagemEstoque.disponivel) {
            throw Object.assign(new Error(checagemEstoque.erro), { statusCode: 400 });
          }
        }

        // 3. Limpar rascunhos
        if (mesa_id) {
          const mesaIdNum = Number(mesa_id);
          const rascunhos = (await tx("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesaIdNum])).rows;
          for (const r of rascunhos) {
            await tx("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
            await tx("DELETE FROM pedidos WHERE id = ?", [r.id]);
          }
        }

        // 4. INSERT do pedido
        let resPedido;
        const mesaIdNum = mesa_id ? Number(mesa_id) : null;
        const statusInicialPedido = isFuncionario ? 'servido' : 'recebido';
        if (isPostgres) {
          try {
            resPedido = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncionario ? true : false, funcNome]);
          } catch (errCol) {
            await tx("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS taxa_entrega REAL DEFAULT 0; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS distancia_km REAL DEFAULT 0; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_funcionario BOOLEAN DEFAULT FALSE; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS funcionario_nome TEXT;");
            resPedido = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncionario ? true : false, funcNome]);
          }
        } else {
          try {
            resPedido = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa ? 1 : 0, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncionario ? 1 : 0, funcNome]);
          } catch (errColSq) {
            try { await tx("ALTER TABLE pedidos ADD COLUMN is_funcionario INTEGER DEFAULT 0"); } catch(e){}
            try { await tx("ALTER TABLE pedidos ADD COLUMN funcionario_nome TEXT"); } catch(e){}
            try { await tx("ALTER TABLE pedidos ADD COLUMN taxa_entrega REAL DEFAULT 0"); } catch(e){}
            try { await tx("ALTER TABLE pedidos ADD COLUMN distancia_km REAL DEFAULT 0"); } catch(e){}
            resPedido = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa ? 1 : 0, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncionario ? 1 : 0, funcNome]);
          }
        }
        const txPedidoId = resPedido.rows && resPedido.rows[0] ? resPedido.rows[0].id : resPedido.lastInsertRowid;

        // 5. UPDATE mesa e código de acesso
        if (mesa_id) {
          if (isFuncionario) {
            await tx(`UPDATE mesas SET status = 'ocupada', garcom_id = ?, is_funcionario = ${isPostgres ? 'TRUE' : '1'}, funcionario_nome = COALESCE(funcionario_nome, ?) WHERE id = ?`, [garcom_id, funcNome, mesaIdNum]).catch(() => {});
          } else {
            await tx("UPDATE mesas SET status = 'ocupada', garcom_id = ? WHERE id = ?", [garcom_id, mesaIdNum]);
          }
          const acessoExistente = (await tx("SELECT id FROM codigos_acesso WHERE mesa_id = ? AND status = 'ativo' LIMIT 1", [mesaIdNum])).rows[0];
          if (!acessoExistente) {
            const caracteres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            let novoCodigo = '';
            for (let i = 0; i < 4; i++) novoCodigo += caracteres.charAt(Math.floor(Math.random() * caracteres.length));
            await tx("INSERT INTO codigos_acesso (mesa_id, codigo, status) VALUES (?, ?, 'ativo')", [mesaIdNum, novoCodigo]);
          }
        }

        // 6. INSERT dos itens do pedido
        const changedStockIds = [];
        if (itens && itens.length > 0) {
          const itemCreatedAt = new Date().toISOString();
          const placeholders = itens.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
          const values = [];
          for (const item of itens) {
            values.push(txPedidoId, item.menu_id, item.quantidade, item.observacao || '', 'pendente', item.preco_unitario || 0, itemCreatedAt);
          }
          await tx(`INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, preco, created_at) VALUES ${placeholders}`, values);

          // 7. Abate de estoque (dentro da transação — atômico com o INSERT)
          for (const item of itens) {
            const idsAbat = await abaterEstoquePorFichaTecnica(item.menu_id, item.quantidade, tx);
            changedStockIds.push(...(idsAbat || []));
          }
        }

        return { pedidoId: txPedidoId, changedStockIds };
      });

      // ── PÓS-TRANSAÇÃO: notificações e eventos (não precisam de atomicidade) ──
      const socket = getWhatsappSocket ? getWhatsappSocket() : null;
      if (garcom_id === 'DELIVERY' && cliente_telefone) {
        const numClean = cliente_telefone.replace(/\D/g, '');
        if (numClean && socket && socket.connected && notifyDeliveryStatusToBot) {
          notifyDeliveryStatusToBot(numClean, 'recebido', pedidoId).catch(console.error);
        }
      }
      if (mesa_id) {
        safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${Number(mesa_id)}`, { success: true }).catch(console.error);
      }

      let mesaNum = 'BALCÃO';
      let isComVal = 0;
      let mesaTipo = null;
      if (mesa_id) { 
        const rm = await query("SELECT numero, is_comanda, tipo FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT) ORDER BY CASE WHEN CAST(id AS TEXT) = CAST(? AS TEXT) THEN 0 ELSE 1 END LIMIT 1", [mesa_id, mesa_id, mesa_id]); 
        if (rm.rows[0]) {
          isComVal = rm.rows[0].is_comanda ? 1 : 0;
          mesaTipo = rm.rows[0].tipo || null;
          const rawNumStr = String(rm.rows[0].numero || '').trim();
          if (mesaTipo === 'balcao') {
            const numLimpoBalc = rawNumStr.replace(/^((comanda\s*balc[aã]o|balc[aã]o|balcao|comanda)\s*:?\s*)+/gi, '').trim();
            mesaNum = numLimpoBalc ? `Balcão ${numLimpoBalc}` : 'BALCÃO';
          } else {
            mesaNum = rawNumStr || 'BALCÃO';
          }
        }
      } else if (garcom_id === 'DELIVERY') {
        mesaNum = `DELIVERY #${pedidoId}`;
      }

      if (pedidoId) {
        await query("UPDATE pedidos SET mesa_numero = ?, is_comanda = ? WHERE id = ?", [mesaNum, isComVal, pedidoId]).catch(() => {});
      }

      const menuIds = [...new Set((itens || []).map(i => i.menu_id))];
      const menuItemsRes = await query(`SELECT id, nome, enviar_cozinha, enviar_churrasco, categoria FROM menu WHERE id IN (${menuIds.map(() => '?').join(',')})`, menuIds);
      const menuMap = {};
      menuItemsRes.rows.forEach(m => { menuMap[m.id] = m; });

      const itensCompletos = (itens || []).map(item => {
        const p = menuMap[item.menu_id];
        return {
          menu_id: item.menu_id,
          nome: p ? p.nome : 'Item',
          qtd: item.quantidade,
          categoria: p ? p.categoria : '',
          enviar_cozinha: p ? p.enviar_cozinha : 1,
          enviar_churrasco: p ? p.enviar_churrasco : 0
        };
      });

      const itensNomes = (itens || []).map(item => {
        const p = menuMap[item.menu_id];
        return `${item.quantidade}x ${p ? p.nome : 'Item'}`;
      });
      const mesaNumStr = String(mesaNum || 'BALCÃO');
      const isDeliv = mesaNumStr.toUpperCase().startsWith('DELIVERY');
      const isBalcao = !isDeliv && (!mesa_id || mesaNumStr === 'BALCÃO' || mesaNumStr.toUpperCase().includes('BALCÃO') || mesaNumStr.toUpperCase().includes('BALCAO') || mesaTipo === 'balcao');
      const localLabel = isDeliv ? mesaNumStr : (isBalcao ? (mesaNumStr.toUpperCase().includes('BALC') ? mesaNumStr : `Balcão ${mesaNumStr}`) : (mesaNumStr.startsWith('Mesa ') || mesaNumStr.startsWith('Comanda ') ? mesaNumStr : `Mesa ${mesaNumStr}`));
      const msgWpp = `🚀 *NOVO PEDIDO #${pedidoId}*\n📍 Local: ${localLabel}\n📝 Itens:\n${itensNomes.join('\n')}\n💰 Total: R$ ${total.toFixed(2)}`;
      
      const temItemCozinha = await checkTemItemCozinha(menuIds);
      const temItemChurrasco = await checkTemItemChurrasco(menuIds);

      const statusPusherNovo = isFuncionario ? 'servido' : 'recebido';

      await Promise.all([
        notifyStatus(pedidoId, mesa_id, statusPusherNovo, isBalcao ? localLabel : mesaNum),
        emitirEstoque(changedStockIds),
        safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesa_id}`, {
          success: true,
          mensagem: "Seu rascunho foi processado pelo garçom!"
        }),
        safePusherTrigger('garconnexpress', 'novo-pedido', {
          para_cozinha: temItemCozinha,
          para_churrasco: temItemChurrasco,
          itens: itensCompletos,
          mesa_tipo: mesaTipo,
          is_comanda: isComVal,
          is_funcionario: isFuncionario ? 1 : 0,
          funcionario_nome: funcNome,
          mesa_numero: mesaNum,
          pedido: { id: pedidoId, mesa_id, mesa_numero: mesaNum, mesa_tipo: mesaTipo, is_comanda: isComVal, is_funcionario: isFuncionario ? 1 : 0, funcionario_nome: funcNome, observacao: observacao || '', status: statusPusherNovo, garcom_id: garcom_id }
        })
      ]);

      if (sendWhatsAppMessage) sendWhatsAppMessage(msgWpp).catch(e => console.error('Erro WhatsApp:', e.message));

      res.json({ id: pedidoId, success: true });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      const resposta = { error: error.message };
      if (error.errorCode) resposta.errorCode = error.errorCode;
      if (error.pedido_id) resposta.pedido_id = error.pedido_id;
      res.status(statusCode).json(resposta);
    }
  });

  // PUT /api/pedidos/:id/atualizar-itens

  router.put('/:id/atualizar-itens', ensureDbInitialized, isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { itens: rawItens, observacao } = req.body;
    try {
      if (!Array.isArray(rawItens)) {
        return res.status(400).json({ error: 'Lista de itens inválida.' });
      }
      // Filtra para manter apenas itens com quantidade > 0 (itens zerados são tratados como excluídos pelo usuário)
      const itens = (rawItens || [])
        .filter(i => i && Number(i.quantidade) > 0)
        .map(i => ({ ...i, quantidade: parseInt(i.quantidade, 10) }));

      if (itens.length === 0) {
        return res.status(400).json({ error: 'O pedido deve conter pelo menos um item. Para cancelar o pedido inteiro, utilize a opção Cancelar Pedido.' });
      }

      let itensAtuais;
      try {
        itensAtuais = (await query("SELECT id, menu_id, quantidade, status, observacao, preco, created_at FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
      } catch (eCol) {
        itensAtuais = (await query("SELECT id, menu_id, quantidade, status, observacao, preco FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
      }
      const jaTinhaPendenteAntes = (itensAtuais || []).some(i => i.status === 'pendente' || i.status === 'pronto');
      const pedidoAtualRes = (await query("SELECT observacao, cobrar_taxa, status FROM pedidos WHERE id = ?", [id])).rows[0];
      const neededMenuIds = [...new Set(
        [...(itensAtuais || []), ...(itens || [])]
          .map(i => parseInt(i && i.menu_id, 10))
          .filter(mid => !isNaN(mid) && mid > 0)
      )];
      const menuItems = neededMenuIds.length > 0
        ? (await query(`SELECT id, nome, preco, categoria, enviar_cozinha, enviar_churrasco FROM menu WHERE id IN (${neededMenuIds.map(() => '?').join(',')})`, neededMenuIds)).rows
        : [];
      const menuMap = {};
      menuItems.forEach(m => { menuMap[m.id] = m; });

      const {
        adicionados,
        removidos,
        substituicoes,
        substituidosNovos,
        substituidosAntigos,
        totalAlteracoes,
        totalAlteracoesItens,
        detalhesEdicao
      } = calcularDetalhesEdicaoPedido({
        itensAtuais,
        novosItens: itens,
        menuMap,
        obsPedidoAntes: pedidoAtualRes ? pedidoAtualRes.observacao : '',
        obsPedidoDepois: observacao,
        req
      });

      const obsFinalEdicao = observacao !== undefined
        ? String(observacao || '')
        : String(pedidoAtualRes ? (pedidoAtualRes.observacao || '') : '');

      // Validação de estoque apenas para o que aumentou
      for (const add of adicionados) {
        const checagemEstoque = await verificarEstoqueDisponivel(add.menu_id, add.qtd);
        if (!checagemEstoque.disponivel) {
          return res.status(400).json({ error: checagemEstoque.erro });
        }
      }

      // Abate / retorno diferencial (não re-abate itens inalterados)
      const changedStockIdsEd = [];
      for (const rem of removidos) {
        const idsRet = await retornarEstoquePorFichaTecnica(rem.menu_id, rem.qtd);
        changedStockIdsEd.push(...(idsRet || []));
      }
      for (const add of adicionados) {
        const idsAbat = await abaterEstoquePorFichaTecnica(add.menu_id, add.qtd);
        changedStockIdsEd.push(...(idsAbat || []));
      }

      const agora = new Date().toISOString();
      const timestampsPreservados = mapearCreatedAtParaReinsercao(itens, itensAtuais, agora);

      // Detecta existência de created_at ANTES da transação para evitar 25P02 (aborto no PostgreSQL)
      let temCreatedAtPedidoItens = true;
      try {
        await query("SELECT created_at FROM pedido_itens LIMIT 0");
      } catch (eColCheck) {
        temCreatedAtPedidoItens = false;
      }

      // Prepara os valores antes da transação usando menuMap (ou preço original se produto foi removido do menu)
      let novoSub = 0;
      const values = [];
      const valuesSem = [];
      if (itens && itens.length > 0) {
        const isAdminUser = req.user && (req.user.role === 'admin' || req.user.role === 'administrador');
        for (let idx = 0; idx < itens.length; idx++) {
          const item = itens[idx];
          const pMenu = menuMap[item.menu_id];
          const itemExistente = (itensAtuais || []).find(a => String(a.menu_id) === String(item.menu_id));
          const precoPadrao = pMenu
            ? (parseFloat(pMenu.preco) || 0)
            : (itemExistente ? (parseFloat(itemExistente.preco) || 0) : 0);
          let precoFinal = precoPadrao;
          if (isAdminUser && item.preco !== undefined && item.preco !== null && item.preco !== '') {
            const parsed = parseFloat(item.preco);
            if (!isNaN(parsed) && parsed >= 0) {
              precoFinal = Math.round(parsed * 100) / 100;
            }
          }
          const obsItem = item.observacao || '';
          const statusItem = item.status || 'pendente';
          values.push(id, item.menu_id, item.quantidade, obsItem, statusItem, precoFinal, timestampsPreservados[idx]);
          valuesSem.push(id, item.menu_id, item.quantidade, obsItem, statusItem, precoFinal);
          novoSub += (precoFinal * item.quantidade);
        }
      }

      // FIX #1: DELETE + INSERT dentro de transação atômica (nunca apaga itens se o INSERT falhar)
      await runInTransaction(async (tx) => {
        await tx("DELETE FROM pedido_itens WHERE pedido_id = ?", [id]);
        if (itens && itens.length > 0) {
          if (temCreatedAtPedidoItens) {
            const placeholders = itens.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
            await tx(`INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, preco, created_at) VALUES ${placeholders}`, values);
          } else {
            const placeholdersSem = itens.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
            await tx(`INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, preco) VALUES ${placeholdersSem}`, valuesSem);
          }
        }
      });
      const pedido = (await query("SELECT cobrar_taxa FROM pedidos WHERE id = ?", [id])).rows[0];
      const metaEd = await obterMetaPedidoParaPusher(id);
      const statusAtivoEd = (metaEd && metaEd.is_funcionario) ? 'servido' : 'recebido';
      const taxaMultiplicador = await getTaxaServicoMultiplicador();
      const total = (pedido && pedido.cobrar_taxa) ? Math.round(novoSub * taxaMultiplicador * 100) / 100 : novoSub;
      
      const temPendente = (itens || []).some(i => i.status === 'pendente' || i.status === 'pronto');
      const novoStatusPedido = temPendente ? statusAtivoEd : 'servido';

      // Se já tinha itens pendentes antes na mesa (ainda não entregues), preserva o tempo decorrido;
      // se não havia pendentes antes (pedido novo ou tudo já entregue), inicia do zero
      if (temPendente) {
        const deveZerarCronometro = !jaTinhaPendenteAntes;
        if (deveZerarCronometro) {
          await executarUpdateAberturaMesa(
            query,
            "UPDATE pedidos SET total = ?, status = ?, created_at = ?, abertura_mesa = COALESCE(abertura_mesa, created_at), observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
            "UPDATE pedidos SET total = ?, status = ?, created_at = ?, observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
            [total, novoStatusPedido, agora, obsFinalEdicao, id],
            [total, novoStatusPedido, agora, obsFinalEdicao, id]
          );
        } else {
          await executarUpdateAberturaMesa(
            query,
            "UPDATE pedidos SET total = ?, status = ?, observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
            "UPDATE pedidos SET total = ?, status = ?, observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
            [total, novoStatusPedido, obsFinalEdicao, id],
            [total, novoStatusPedido, obsFinalEdicao, id]
          );
        }

        if (metaEd.m_id) {
          await query("UPDATE mesas SET status = 'ocupada' WHERE id = ?", [metaEd.m_id]);
        }

        const apenasRemocao = (removidos || []).length > 0 && (adicionados || []).length === 0 && (substituicoes || []).length === 0;
        const apenasAdicao = (adicionados || []).length > 0 && (removidos || []).length === 0 && (substituicoes || []).length === 0;
        const temSubstituicao = (substituicoes || []).length > 0 && (adicionados || []).length === 0 && (removidos || []).length === 0;
        const tipoEdicao = apenasRemocao ? 'remocao' : (temSubstituicao ? 'substituicao' : (apenasAdicao ? 'adicao' : 'misto'));

        const idsAlteradosSetor = [...adicionados, ...(substituidosNovos || []), ...(substituidosAntigos || [])].map(a => a.menu_id);
        const temItemCozinha = idsAlteradosSetor.length > 0 ? await checkTemItemCozinha(idsAlteradosSetor) : false;
        const temItemChurrasco = idsAlteradosSetor.length > 0 ? await checkTemItemChurrasco(idsAlteradosSetor) : false;

        const promisesPend = [emitirEstoque(changedStockIdsEd)];
        if (detalhesEdicao) {
          promisesPend.push(notifyStatus(id, null, 'itens_atualizados', null, detalhesEdicao, temItemCozinha, temItemChurrasco, totalAlteracoesItens.length > 0 ? { suprimir_push_garcom: true } : null));
        }
        if (totalAlteracoesItens.length > 0) {
          promisesPend.push(
            safePusherTrigger('garconnexpress', 'novo-pedido', { 
              para_cozinha: temItemCozinha,
              para_churrasco: temItemChurrasco,
              is_addition: !apenasRemocao,
              is_removal: apenasRemocao,
              is_substitution: temSubstituicao,
              tipo_edicao: tipoEdicao,
              detalhes_edicao: detalhesEdicao,
              itens: apenasRemocao ? removidos : adicionados,
              itens_removidos: removidos,
              mesa_tipo: metaEd.mesa_tipo,
              is_comanda: metaEd.is_comanda,
              is_funcionario: metaEd.is_funcionario,
              funcionario_nome: metaEd.funcionario_nome,
              mesa_numero: metaEd.mesa_numero,
              garcom_id: metaEd.garcom_id || 'ADMIN',
              pedido: {
                id: id,
                mesa_id: metaEd.mesa_id,
                mesa_numero: metaEd.mesa_numero,
                mesa_tipo: metaEd.mesa_tipo,
                is_comanda: metaEd.is_comanda,
                is_funcionario: metaEd.is_funcionario,
                funcionario_nome: metaEd.funcionario_nome,
                observacao: obsFinalEdicao,
                status: statusAtivoEd,
                garcom_id: metaEd.garcom_id || 'ADMIN'
              }
            })
          );
        }
        await Promise.all(promisesPend);
      } else {
        await query("UPDATE pedidos SET total = ?, status = ?, observacao = ? WHERE id = ?", [total, novoStatusPedido, obsFinalEdicao, id]);
        const apenasRemocao = (removidos || []).length > 0 && (adicionados || []).length === 0 && (substituicoes || []).length === 0;
        const apenasAdicao = (adicionados || []).length > 0 && (removidos || []).length === 0 && (substituicoes || []).length === 0;
        const temSubstituicao = (substituicoes || []).length > 0 && (adicionados || []).length === 0 && (removidos || []).length === 0;
        const tipoEdicao = apenasRemocao ? 'remocao' : (temSubstituicao ? 'substituicao' : (apenasAdicao ? 'adicao' : 'misto'));

        const promises = [emitirEstoque(changedStockIdsEd)];
        if (detalhesEdicao) {
          promises.push(notifyStatus(id, null, 'itens_atualizados', null, detalhesEdicao, false, false, totalAlteracoesItens.length > 0 ? { suprimir_push_garcom: true } : null));
        }
        if (totalAlteracoesItens.length > 0) {
          promises.push(
            safePusherTrigger('garconnexpress', 'novo-pedido', { 
              para_cozinha: false,
              para_churrasco: false,
              is_addition: !apenasRemocao,
              is_removal: apenasRemocao,
              is_substitution: temSubstituicao,
              tipo_edicao: tipoEdicao,
              detalhes_edicao: detalhesEdicao,
              itens: apenasRemocao ? removidos : adicionados,
              itens_removidos: removidos,
              mesa_tipo: metaEd.mesa_tipo,
              is_comanda: metaEd.is_comanda,
              is_funcionario: metaEd.is_funcionario,
              funcionario_nome: metaEd.funcionario_nome,
              mesa_numero: metaEd.mesa_numero,
              garcom_id: metaEd.garcom_id || 'ADMIN',
              pedido: {
                id: id,
                mesa_id: metaEd.mesa_id,
                mesa_numero: metaEd.mesa_numero,
                mesa_tipo: metaEd.mesa_tipo,
                is_comanda: metaEd.is_comanda,
                is_funcionario: metaEd.is_funcionario,
                funcionario_nome: metaEd.funcionario_nome,
                observacao: obsFinalEdicao,
                status: 'servido',
                garcom_id: metaEd.garcom_id || 'ADMIN'
              }
            })
          );
        }

        await Promise.all(promises);
      }
      res.json({ success: true, detalhes_edicao: detalhesEdicao });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/pedidos/:id/adicionar
  router.put('/:id/adicionar', ensureDbInitialized, isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { itens, cobrar_taxa, observacao } = req.body;
    try {
      const pOrig = (await query("SELECT mesa_id, garcom_id, cobrar_taxa, observacao FROM pedidos WHERE id = ?", [id])).rows[0];
      const deveTaxa = cobrar_taxa !== undefined ? cobrar_taxa : (pOrig ? pOrig.cobrar_taxa : true);
      const obsFinalAdd = observacao !== undefined
        ? String(observacao || '')
        : String(pOrig ? (pOrig.observacao || '') : '');
      
      const itensAntes = (await query("SELECT id, status FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
      const jaTinhaPendenteAntes = (itensAntes || []).some(i => i.status === 'pendente' || i.status === 'pronto');
      
      if (pOrig && pOrig.garcom_id && pOrig.garcom_id !== 'DELIVERY') {
          const isAdminRole = req.user && req.user.role === 'admin';
          const isClient = req.user && req.user.role === 'cliente';
          const garcom_id = req.user ? (req.user.usuario || req.user.nome) : null;
          if (!isAdminRole && !isClient && pOrig.garcom_id !== garcom_id) {
              return res.status(403).json({
                  error: 'MESA_ATENDIDA_POR_OUTRO',
                  message: `MESA BLOQUEADA! O garçom selecionado na fila (${pOrig.garcom_id}) deve atender esta mesa.`
              });
          }
      }

      const menuIds = [...new Set((itens || []).map(i => i.menu_id))];
      const menuItemsRes = await query(`SELECT id, preco, nome, enviar_cozinha, enviar_churrasco, categoria FROM menu WHERE id IN (${menuIds.map(() => '?').join(',')})`, menuIds);
      const menuMap = {};
      menuItemsRes.rows.forEach(m => { menuMap[m.id] = m; });

      const changedStockIdsAdd = [];
      for (const item of (itens || [])) {
        if (!item.quantidade || item.quantidade <= 0) {
          return res.status(400).json({ error: `Quantidade inválida (menor ou igual a zero) detectada.` });
        }
        
        const checagemEstoque = await verificarEstoqueDisponivel(item.menu_id, item.quantidade);
        if (!checagemEstoque.disponivel) return res.status(400).json({ error: checagemEstoque.erro });

        const pMenu = menuMap[item.menu_id];
        const precoOficial = pMenu ? (parseFloat(pMenu.preco) || 0) : 0;
        let precoFinal = precoOficial;
        const isAdminUser = req.user && (req.user.role === 'admin' || req.user.role === 'administrador');
        if (isAdminUser && item.preco !== undefined && item.preco !== null && item.preco !== '') {
          const parsed = parseFloat(item.preco);
          if (!isNaN(parsed) && parsed >= 0) {
            precoFinal = Math.round(parsed * 100) / 100;
          }
        }

        const agoraItem = new Date().toISOString();
        const exist = await query('SELECT id, quantidade, preco FROM pedido_itens WHERE pedido_id = ? AND menu_id = ? AND observacao = ? AND status = ? AND ABS(COALESCE(preco, ?) - ?) < 0.01', [id, item.menu_id, item.observacao || '', 'pendente', precoFinal, precoFinal]);
        if (exist.rows.length > 0) {
          try {
            await query('UPDATE pedido_itens SET quantidade = ?, created_at = COALESCE(created_at, ?) WHERE id = ?', [exist.rows[0].quantidade + item.quantidade, agoraItem, exist.rows[0].id]);
          } catch (eUpd) {
            await query('UPDATE pedido_itens SET quantidade = ? WHERE id = ?', [exist.rows[0].quantidade + item.quantidade, exist.rows[0].id]);
          }
        } else {
          try {
            await query('INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, preco, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, item.menu_id, item.quantidade, item.observacao || '', 'pendente', precoFinal, agoraItem]);
          } catch (eIns) {
            // Fallback: coluna created_at pode não existir ainda
            await query('INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, preco) VALUES (?, ?, ?, ?, ?, ?)', [id, item.menu_id, item.quantidade, item.observacao || '', 'pendente', precoFinal]);
          }
        }
        const idsAbatAdd = await abaterEstoquePorFichaTecnica(item.menu_id, item.quantidade);
        changedStockIdsAdd.push(...(idsAbatAdd || []));
      }
      const tItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco, 0) as preco FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ?", [id])).rows;
      const sub = tItens.reduce((sum, i) => sum + ((parseFloat(i.preco) || 0) * i.quantidade), 0);
      const taxaMultiplicador = await getTaxaServicoMultiplicador();
      const tot = deveTaxa ? Math.round(sub * taxaMultiplicador * 100) / 100 : sub;
      const agora = new Date().toISOString();

      const metaAdd = await obterMetaPedidoParaPusher(id);
      const statusAtivoAdd = (metaAdd && metaAdd.is_funcionario) ? 'servido' : 'recebido';

      // Só reinicia created_at do pedido se não havia itens pendentes/prontos aguardando entrega antes
      if (!jaTinhaPendenteAntes) {
        await executarUpdateAberturaMesa(
          query,
          "UPDATE pedidos SET total = ?, cobrar_taxa = ?, status = ?, created_at = ?, abertura_mesa = COALESCE(abertura_mesa, created_at), observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
          "UPDATE pedidos SET total = ?, cobrar_taxa = ?, status = ?, created_at = ?, observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
          [tot, isPostgres ? deveTaxa : (deveTaxa?1:0), statusAtivoAdd, agora, obsFinalAdd, id],
          [tot, isPostgres ? deveTaxa : (deveTaxa?1:0), statusAtivoAdd, agora, obsFinalAdd, id]
        );
      } else {
        await executarUpdateAberturaMesa(
          query,
          "UPDATE pedidos SET total = ?, cobrar_taxa = ?, status = ?, observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
          "UPDATE pedidos SET total = ?, cobrar_taxa = ?, status = ?, observacao = ?, fechamento_liberado = FALSE, fechamento_solicitado_em = NULL, solicitou_fechamento = FALSE, notificado_atraso_fechamento = 0, notificado_atraso = 0, notificado_atraso_cozinha = 0, notificado_atraso_churrasco = 0 WHERE id = ?",
          [tot, isPostgres ? deveTaxa : (deveTaxa?1:0), statusAtivoAdd, obsFinalAdd, id],
          [tot, isPostgres ? deveTaxa : (deveTaxa?1:0), statusAtivoAdd, obsFinalAdd, id]
        );
      }
      if (metaAdd.mesa_id) {
        const mesaIdNum = metaAdd.mesa_id;
        await query("UPDATE mesas SET status = 'ocupada' WHERE id = ?", [mesaIdNum]);

        const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesaIdNum])).rows;
        for (const r of rascunhos) {
            await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
            await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
        }

        safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesaIdNum}`, { success: true }).catch(console.error);
      }
      
      const temItemCozinha = await checkTemItemCozinha((itens || []).map(i => i.menu_id));
      const temItemChurrasco = await checkTemItemChurrasco((itens || []).map(i => i.menu_id));

      const alteracoes = [];
      const itensAdicionadosPayload = [];
      for (const item of (itens || [])) {
        const pMenu = menuMap[item.menu_id];
        const nomeItem = pMenu ? pMenu.nome : `Item #${item.menu_id}`;
        alteracoes.push(`➕ ${item.quantidade}x ${nomeItem}`);
        itensAdicionadosPayload.push({
          menu_id: item.menu_id,
          nome: nomeItem,
          qtd: item.quantidade,
          categoria: pMenu ? pMenu.categoria : '',
          enviar_cozinha: pMenu ? pMenu.enviar_cozinha : 1,
          enviar_churrasco: pMenu ? pMenu.enviar_churrasco : 0
        });
      }
      const detalhesEdicao = alteracoes.join(', ');
      const garcomAdd = metaAdd.garcom_id || 'ADMIN';

      await Promise.all([
        notifyStatus(id, null, 'itens_atualizados', null, detalhesEdicao, temItemCozinha, temItemChurrasco, { suprimir_push_garcom: true }),
        emitirEstoque(changedStockIdsAdd),
        safePusherTrigger('garconnexpress', 'novo-pedido', { 
          para_cozinha: temItemCozinha,
          para_churrasco: temItemChurrasco,
          is_addition: true,
          detalhes_edicao: detalhesEdicao,
          itens: itensAdicionadosPayload,
          mesa_tipo: metaAdd.mesa_tipo,
          is_comanda: metaAdd.is_comanda,
          is_funcionario: metaAdd.is_funcionario,
          funcionario_nome: metaAdd.funcionario_nome,
          mesa_numero: metaAdd.mesa_numero,
          garcom_id: garcomAdd,
          pedido: {
            id: id,
            mesa_id: metaAdd.mesa_id,
            mesa_numero: metaAdd.mesa_numero,
            mesa_tipo: metaAdd.mesa_tipo,
            is_comanda: metaAdd.is_comanda,
            is_funcionario: metaAdd.is_funcionario,
            funcionario_nome: metaAdd.funcionario_nome,
            observacao: obsFinalAdd,
            status: statusAtivoAdd,
            garcom_id: garcomAdd
          }
        })
      ]);

      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/pedidos/:id/solicitar-fechamento
  router.put('/:id/solicitar-fechamento', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { mesa_id, forma_pagamento, desconto, acrescimo, valor_recebido, troco, total, num_pessoas, valor_por_pessoa, pagamentos_detalhados, cliente_telefone, balcao_imediato, finalizacao_direta } = req.body;
    try {
      let totalFinal = total;
      
      if (totalFinal === undefined || totalFinal === null || totalFinal === 0) {
        const pOrig = (await query("SELECT cobrar_taxa FROM pedidos WHERE id = ?", [id])).rows[0];
        const deveTaxa = pOrig ? pOrig.cobrar_taxa : true;
        const tItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco, 0) as preco FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ?", [id])).rows;
        const sub = tItens.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
        const taxaMultiplicador = await getTaxaServicoMultiplicador();
        totalFinal = deveTaxa ? Math.round(sub * taxaMultiplicador * 100) / 100 : sub;
      }

      const pagamentosStr = pagamentos_detalhados ? JSON.stringify(pagamentos_detalhados) : null;
      const formaPagamentoFinal = (num_pessoas > 1 && pagamentos_detalhados) ? 'Múltiplas' : (forma_pagamento || 'Dinheiro');
      const isBalcaoImediatoFlag = Boolean(Number(balcao_imediato) === 1 || balcao_imediato === true);
      const isFinalizacaoDireta = Boolean(finalizacao_direta === true || finalizacao_direta === 'true' || isBalcaoImediatoFlag);

      const valCobrarTaxa = req.body.cobrar_taxa !== undefined ? (isPostgres ? Boolean(req.body.cobrar_taxa) : (req.body.cobrar_taxa ? 1 : 0)) : (isPostgres ? true : 1);

      if (isFinalizacaoDireta) {
        await query(`UPDATE pedidos SET forma_pagamento = ?, desconto = ?, acrescimo = ?, valor_recebido = ?, troco = ?, total = ?, num_pessoas = ?, valor_por_pessoa = ?, cobrar_taxa = ?, pagamentos_detalhados = ?, cliente_telefone = COALESCE(?, cliente_telefone), balcao_imediato = COALESCE(?, balcao_imediato) WHERE id = ?`, 
          [formaPagamentoFinal, desconto || 0, acrescimo || 0, valor_recebido || 0, troco || 0, totalFinal, num_pessoas || 1, valor_por_pessoa || totalFinal, valCobrarTaxa, pagamentosStr, cliente_telefone || null, balcao_imediato ? 1 : 0, id]);
      } else {
        await query(`UPDATE pedidos SET status = 'aguardando_fechamento', forma_pagamento = ?, desconto = ?, acrescimo = ?, valor_recebido = ?, troco = ?, total = ?, num_pessoas = ?, valor_por_pessoa = ?, cobrar_taxa = ?, fechamento_liberado = TRUE, fechamento_solicitado_em = COALESCE(fechamento_solicitado_em, CURRENT_TIMESTAMP), pagamentos_detalhados = ?, cliente_telefone = COALESCE(?, cliente_telefone), balcao_imediato = COALESCE(?, balcao_imediato) WHERE id = ?`, 
          [formaPagamentoFinal, desconto || 0, acrescimo || 0, valor_recebido || 0, troco || 0, totalFinal, num_pessoas || 1, valor_por_pessoa || totalFinal, valCobrarTaxa, pagamentosStr, cliente_telefone || null, balcao_imediato ? 1 : 0, id]);
      
        if (mesa_id) await query("UPDATE mesas SET status = 'fechando' WHERE id = ?", [mesa_id]);
        await notifyStatus(id, mesa_id, 'aguardando_fechamento');

        if (mesa_id) {
            safePusherTrigger('garconnexpress', `fechamento-liberado-mesa-${mesa_id}`, {
                pedido_id: id,
                mensagem: "Seu cupom de conferência está disponível!"
            }).catch(console.error);
        }
      }

      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/pedidos/:id/pessoas
  router.put('/:id/pessoas', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { num_pessoas } = req.body;
    try {
      const p = (await query("SELECT total FROM pedidos WHERE id = ?", [id])).rows[0];
      const valor_por_pessoa = p ? p.total / (num_pessoas || 1) : 0;
      await query("UPDATE pedidos SET num_pessoas = ?, valor_por_pessoa = ? WHERE id = ?", [num_pessoas || 1, valor_por_pessoa, id]);
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // POST /api/pedidos/:id/pagamento-fracao
  router.post('/:id/pagamento-fracao', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { mesa_id, valor_pago, forma_pagamento, num_pessoas_restantes, recebido, troco } = req.body;
    
    try {
      if (valor_pago <= 0) return res.status(400).json({ error: 'Valor de pagamento não pode ser negativo ou zero' });

      const txRes = await runInTransaction(async (tx) => {
        const cxRes = await tx("SELECT id FROM fluxo_caixa WHERE status = 'aberto'", []);
        const cx = cxRes.rows[0];
        if (!cx) return { code: 400, error: 'CAIXA FECHADO' };

        const rec = (recebido !== undefined) ? recebido : valor_pago;
        const trc = (troco !== undefined) ? troco : 0;

        const selectSql = isPostgres ? "SELECT * FROM pedidos WHERE id = $1 FOR UPDATE" : "SELECT * FROM pedidos WHERE id = ?";
        const pOrigRes = await tx(selectSql, [id]);
        const pOrig = pOrigRes.rows[0];
        if (!pOrig) return { code: 404, error: 'PEDIDO NÃO ENCONTRADO' };

        const col = getColPagamento(forma_pagamento);
        await tx(`UPDATE fluxo_caixa SET ${col} = ${col} + ?, total_vendas = total_vendas + ? WHERE id = ?`, [valor_pago, valor_pago, cx.id]);
        await tx("INSERT INTO pagamentos (pedido_id, valor, forma_pagamento, recebido, troco) VALUES (?, ?, ?, ?, ?)", [id, valor_pago, forma_pagamento, rec, trc]);

        const novoPagoParcial = (pOrig.pago_parcial || 0) + valor_pago;
        const novoTotalMesa = Math.max(0, pOrig.total - valor_pago);
        const novoValorPessoa = num_pessoas_restantes > 0 ? novoTotalMesa / num_pessoas_restantes : 0;

        await tx("UPDATE pedidos SET total = ?, pago_parcial = ?, num_pessoas = ?, valor_por_pessoa = ? WHERE id = ?", 
          [novoTotalMesa, novoPagoParcial, num_pessoas_restantes, novoValorPessoa, id]);

        return { code: 200, novoTotalMesa };
      });

      if (txRes.error) return res.status(txRes.code).json({ error: txRes.error });

      await notifyStatus(id, mesa_id, 'itens_atualizados', null, null, null, null, {
        origem_atualizacao: 'pagamento_fracao',
        valor_pago: valor_pago,
        forma_pagamento: forma_pagamento
      });
      
      res.json({ 
        success: true, 
        saldo_restante: txRes.novoTotalMesa 
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/pedidos/:id/pagamento-parcial
  router.post('/:id/pagamento-parcial', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { mesa_id, itens, forma_pagamento, total } = req.body;
    try {
      const txRes = await runInTransaction(async (tx) => {
        const cxRes = await tx("SELECT id FROM fluxo_caixa WHERE status = 'aberto'", []);
        const cx = cxRes.rows[0];
        if (!cx) return { code: 400, error: 'CAIXA FECHADO' };

        await tx("INSERT INTO pagamentos (pedido_id, valor, forma_pagamento, recebido, troco) VALUES (?, ?, ?, ?, ?)", [id, total, forma_pagamento, total, 0]);

        for (const i of (itens || [])) {
          await tx('DELETE FROM pedido_itens WHERE id = ?', [i.id]);
        }

        const col = getColPagamento(forma_pagamento);
        await tx(`UPDATE fluxo_caixa SET ${col} = ${col} + ?, total_vendas = total_vendas + ? WHERE id = ?`, [total, total, cx.id]);

        const restRes = await tx("SELECT id FROM pedido_itens WHERE pedido_id = ?", [id]);
        const rest = restRes.rows;
        if (rest.length === 0) { 
          const mInfo = (await tx("SELECT numero, is_comanda FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [mesa_id, mesa_id])).rows[0];
          if (mInfo) {
            await tx("UPDATE pedidos SET mesa_numero = ?, is_comanda = ? WHERE id = ?", [mInfo.numero, mInfo.is_comanda ? 1 : 0, id]).catch(() => {});
            if (Number(mInfo.is_comanda) === 1) {
              await tx("DELETE FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [mesa_id, mesa_id]).catch(() => {});
            } else {
              await tx("UPDATE mesas SET status = 'livre' WHERE id = ?", [mesa_id]);
            }
          } else {
            await tx("UPDATE mesas SET status = 'livre' WHERE id = ?", [mesa_id]);
          }
          await tx("UPDATE pedidos SET status = 'entregue', pago_parcial = pago_parcial + ?, total = 0 WHERE id = ?", [total, id]); 
          await tx("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR mesa_id = ?) AND status = 'ativo'", [mesa_id, mesa_id]);
          return { code: 200, deslogarMesa: true };
        } else { 
          const pDataRes = await tx("SELECT total, pago_parcial FROM pedidos WHERE id = ?", [id]);
          const pData = pDataRes.rows[0];
          const novoTotal = pData ? Math.max(0, (pData.total || 0) - total) : 0;
          const novoPagoParcial = pData ? ((pData.pago_parcial || 0) + total) : total;
          await tx("UPDATE pedidos SET total = ?, pago_parcial = ? WHERE id = ?", [novoTotal, novoPagoParcial, id]);
          return { code: 200, deslogarMesa: false };
        }
      });

      if (txRes.error) return res.status(txRes.code).json({ error: txRes.error });

      if (txRes.deslogarMesa) {
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${mesa_id}`, { 
          mensagem: "Sua conta foi finalizada. Obrigado pela preferência!" 
        });
        await notifyStatus(null, mesa_id, 'liberada'); 
      } else {
        await notifyStatus(id, mesa_id, 'itens_atualizados', null, null, null, null, {
          origem_atualizacao: 'pagamento_parcial',
          valor_pago: total,
          forma_pagamento: forma_pagamento
        }); 
      }

      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/pedidos/:id/transferir
  router.put('/:id/transferir', isAuthenticated, async (req, res) => {
    if (req.user && req.user.role === 'cliente') return res.status(403).json({ error: 'Acesso negado.' });
    const { id } = req.params;
    const { garcom_id } = req.body;
    try {
      const isGarcomReal = garcom_id && garcom_id !== 'ADMIN' && garcom_id !== 'DELIVERY';
      
      if (isGarcomReal) {
        const todosItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco, 0) as preco FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE CAST(i.pedido_id AS TEXT) = CAST(? AS TEXT)", [id])).rows;
        const subtotal = todosItens.reduce((sum, i) => sum + ((parseFloat(i.preco) || 0) * i.quantidade), 0);
        const taxaMultiplicador = await getTaxaServicoMultiplicador();
        const total = Math.round(subtotal * taxaMultiplicador * 100) / 100;
        const taxaBanco = isPostgres ? true : 1;
        
        await query("UPDATE pedidos SET garcom_id = ?, total = ?, cobrar_taxa = ? WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [garcom_id, total, taxaBanco, id]);
      } else {
        await query("UPDATE pedidos SET garcom_id = ? WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [garcom_id, id]);
      }

      const p = (await query("SELECT mesa_id FROM pedidos WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [id])).rows[0];
      if (p && p.mesa_id) {
        await query("UPDATE mesas SET garcom_id = ? WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [garcom_id, p.mesa_id]);
        await notifyStatus(id, p.mesa_id, 'transferido');
      } else {
        await notifyStatus(id, null, 'transferido');
      }
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Handler compartilhado para transferência de mesa
  const transferirMesaHandler = async (req, res) => {
    if (req.user && req.user.role === 'cliente') return res.status(403).json({ error: 'Acesso negado.' });
    const pedidoId = req.params.id || req.body.pedido_id;
    let { mesa_origem_id, mesa_destino_id, mesa_destino_numero, novo_nome_comanda, tipo } = req.body;

    try {
      let pedido = null;
      if (pedidoId) {
        pedido = (await query("SELECT * FROM pedidos WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [pedidoId])).rows[0];
      } else if (mesa_origem_id) {
        const pAtivos = (await query("SELECT * FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado', 'rascunho') ORDER BY id DESC LIMIT 1", [mesa_origem_id, mesa_origem_id])).rows;
        pedido = pAtivos[0];
      }

      if (!pedido) {
        return res.status(404).json({ error: 'Nenhum pedido ativo encontrado para transferir.' });
      }

      const mesaOrigemId = pedido.mesa_id || mesa_origem_id;
      const mesaOrigemNumero = pedido.mesa_numero;

      let mesaDestino = null;
      if (mesa_destino_id) {
        mesaDestino = (await query("SELECT * FROM mesas WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [mesa_destino_id])).rows[0];
      }

      if (!mesaDestino && mesa_destino_numero) {
        const destNumRes = await query("SELECT * FROM mesas WHERE LOWER(CAST(numero AS TEXT)) = LOWER(CAST(? AS TEXT)) LIMIT 1", [mesa_destino_numero]);
        mesaDestino = destNumRes.rows[0];
      }

      let criouNovaComanda = false;
      if (!mesaDestino && novo_nome_comanda) {
        let nomeTrim = String(novo_nome_comanda).trim();
        if (nomeTrim.length > 12) {
          nomeTrim = nomeTrim.slice(0, 12);
        }
        const tipoRaw = String(tipo || '').trim().toLowerCase();
        const tipoMesa = tipoRaw === 'balcao'
          ? 'balcao'
          : (tipoRaw === 'comanda'
              ? 'comanda'
              : (nomeTrim.toLowerCase().includes('balc') ? 'balcao' : 'comanda'));
        const isCom = 1;
        
        let ins;
        try {
          ins = await query("INSERT INTO mesas (numero, tipo, is_comanda, status) VALUES (?, ?, ?, 'livre') RETURNING id", [nomeTrim, tipoMesa, isCom]);
        } catch (e) {
          ins = await query("INSERT INTO mesas (numero, tipo, is_comanda, status) VALUES (?, ?, ?, 'livre')", [nomeTrim, tipoMesa, isCom]);
        }
        const novaId = ins.rows?.[0]?.id || ins.insertId || (await query("SELECT id FROM mesas WHERE numero = ? AND tipo = ? ORDER BY id DESC LIMIT 1", [nomeTrim, tipoMesa])).rows?.[0]?.id;
        mesaDestino = (await query("SELECT * FROM mesas WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [novaId])).rows[0];
        criouNovaComanda = true;
      }

      if (!mesaDestino) {
        return res.status(400).json({ error: 'Mesa de destino não informada ou não encontrada.' });
      }

      // Identificar o nome formatado da mesa de origem para exibição informativa no modal
      let mesaOrigemObj = null;
      if (mesaOrigemId) {
        mesaOrigemObj = (await query("SELECT id, numero, is_comanda, tipo FROM mesas WHERE (id = ? OR CAST(id AS TEXT) = ? OR CAST(numero AS TEXT) = ?) LIMIT 1", [mesaOrigemId, String(mesaOrigemId), String(mesaOrigemId)])).rows?.[0];
      }
      const numOrigem = mesaOrigemObj?.numero || mesaOrigemNumero || pedido.mesa_numero || mesaOrigemId;
      const isComOrigem = (mesaOrigemObj && mesaOrigemObj.is_comanda !== undefined)
        ? Number(mesaOrigemObj.is_comanda)
        : (pedido.is_comanda !== undefined ? Number(pedido.is_comanda) : 0);
      const tipoOrigem = mesaOrigemObj?.tipo || (pedido.mesa_tipo) || '';
      const isComDestino = (Number(mesaDestino.is_comanda) === 1 || mesaDestino.tipo === 'balcao' || mesaDestino.tipo === 'comanda') ? 1 : 0;

      const mesmoTipoDestino = String(mesaDestino.tipo || 'mesa') === String(tipoOrigem || (isComOrigem ? 'comanda' : 'mesa'));
      if (String(mesaDestino.id) === String(mesaOrigemId) ||
          (!criouNovaComanda && mesmoTipoDestino && mesaOrigemNumero && String(mesaDestino.numero).trim().toLowerCase() === String(mesaOrigemNumero).trim().toLowerCase())) {
        return res.status(400).json({ error: 'A mesa de destino não pode ser a mesma mesa de origem.' });
      }

      const pDestinoAtivos = criouNovaComanda
        ? []
        : (await query("SELECT * FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado', 'rascunho') ORDER BY id DESC", [mesaDestino.id, mesaDestino.numero])).rows;
      const pedidoDestino = pDestinoAtivos[0];

      let merged = false;
      let finalPedidoId = pedido.id;

      const formatarNomeOrigem = (num, isCom, tipo) => {
        if (!num) return 'Balcão';
        const str = String(num).trim();
        if (/^(mesa|comanda|delivery|balcão|balcao)\b/i.test(str)) return str;
        if (tipo === 'balcao' || str.toLowerCase().includes('balc')) return `Balcão ${str}`;
        if (Number(isCom) === 1 || tipo === 'comanda' || str.toLowerCase().startsWith('comanda')) return `Comanda ${str}`;
        return `Mesa ${str}`;
      };

      const nomeOrigemFmt = formatarNomeOrigem(numOrigem, isComOrigem, tipoOrigem);
      const nomeDestinoFmt = formatarNomeOrigem(mesaDestino.numero, isComDestino, mesaDestino.tipo);
      let novoTextoTransf = '';

      if (pedidoDestino && String(pedidoDestino.id) !== String(pedido.id)) {
        merged = true;
        finalPedidoId = pedidoDestino.id;

        // Texto informativo para unificação de mesas
        if (!pedidoDestino.transferencia_origem) {
          novoTextoTransf = `Recebeu itens da ${nomeOrigemFmt}`;
        } else if (pedidoDestino.transferencia_origem.toLowerCase().includes(nomeOrigemFmt.toLowerCase())) {
          novoTextoTransf = pedidoDestino.transferencia_origem;
        } else if (pedidoDestino.transferencia_origem.toLowerCase().startsWith('recebeu itens da')) {
          novoTextoTransf = `${pedidoDestino.transferencia_origem} e ${nomeOrigemFmt}`;
        } else {
          novoTextoTransf = `${pedidoDestino.transferencia_origem} | Recebeu itens da ${nomeOrigemFmt}`;
        }

        await query("UPDATE pedido_itens SET pedido_id = ? WHERE (pedido_id = ? OR CAST(pedido_id AS TEXT) = ?)", [pedidoDestino.id, pedido.id, String(pedido.id)]);

        // Consolidação de itens duplicados (mesmo menu_id, observação, status e preço)
        await consolidarItensPedido(pedidoDestino.id);

        const todosItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco, 0) as preco FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE (i.pedido_id = ? OR CAST(i.pedido_id AS TEXT) = ?) AND (i.status IS NULL OR LOWER(i.status) != 'cancelado')", [pedidoDestino.id, String(pedidoDestino.id)])).rows;
        const subtotal = todosItens.reduce((sum, i) => sum + ((parseFloat(i.preco) || 0) * i.quantidade), 0);
        const cobrarTaxa = (pedidoDestino.cobrar_taxa == 1 || pedidoDestino.cobrar_taxa === true);
        const taxaMultiplicador = cobrarTaxa ? await getTaxaServicoMultiplicador() : 1;
        const total = Math.round(subtotal * taxaMultiplicador * 100) / 100;

        const novoDesconto = (parseFloat(pedidoDestino.desconto) || 0) + (parseFloat(pedido.desconto) || 0);
        const novoAcrescimo = (parseFloat(pedidoDestino.acrescimo) || 0) + (parseFloat(pedido.acrescimo) || 0);
        const novoPagoParcial = (parseFloat(pedidoDestino.pago_parcial) || 0) + (parseFloat(pedido.pago_parcial) || 0);

        await query("UPDATE pedidos SET total = ?, desconto = ?, acrescimo = ?, pago_parcial = ?, transferencia_origem = ? WHERE (id = ? OR CAST(id AS TEXT) = ?)", [total, novoDesconto, novoAcrescimo, novoPagoParcial, novoTextoTransf, pedidoDestino.id, String(pedidoDestino.id)]);

        const obsTransf = ` [Itens transferidos para Pedido #${pedidoDestino.id} - ${nomeDestinoFmt}]`;
        await query("UPDATE pedidos SET status = 'cancelado', observacao = COALESCE(observacao, '') || ? WHERE (id = ? OR CAST(id AS TEXT) = ?)", [obsTransf, pedido.id, String(pedido.id)]);

        await query("UPDATE mesas SET status = 'ocupada' WHERE (id = ? OR CAST(id AS TEXT) = ?)", [mesaDestino.id, String(mesaDestino.id)]);
      } else {
        // Texto informativo para transferência para mesa vazia
        novoTextoTransf = `Transferida da ${nomeOrigemFmt}`;
        const isComandaDest = (Number(mesaDestino.is_comanda) === 1 || mesaDestino.tipo === 'balcao' || mesaDestino.tipo === 'comanda') ? 1 : 0;
        await query("UPDATE pedidos SET mesa_id = ?, mesa_numero = ?, is_comanda = ?, transferencia_origem = ? WHERE (id = ? OR CAST(id AS TEXT) = ?)", [
          mesaDestino.id,
          mesaDestino.numero,
          isComandaDest,
          novoTextoTransf,
          pedido.id,
          String(pedido.id)
        ]);

        await query("UPDATE mesas SET status = 'ocupada', garcom_id = COALESCE(?, garcom_id) WHERE (id = ? OR CAST(id AS TEXT) = ?)", [
          pedido.garcom_id,
          mesaDestino.id,
          String(mesaDestino.id)
        ]);
      }

      if (mesaOrigemId) {
        const ativosRestantes = (await query("SELECT id FROM pedidos WHERE CAST(mesa_id AS TEXT) = CAST(? AS TEXT) AND status NOT IN ('entregue', 'cancelado', 'rascunho') AND CAST(id AS TEXT) != CAST(? AS TEXT)", [mesaOrigemId, pedido.id])).rows;
        if (ativosRestantes.length === 0) {
          await query("UPDATE mesas SET status = 'livre', garcom_id = NULL WHERE (id = ? OR CAST(id AS TEXT) = ?)", [mesaOrigemId, String(mesaOrigemId)]);
          await safePusherTrigger('garconnexpress', 'status-atualizado', {
            mesa_id: mesaOrigemId,
            mesa_numero: mesaOrigemNumero || mesaOrigemId,
            status: 'transferida',
            origem: 'transferencia'
          });
        }
      }

      if (mesaOrigemId || mesaOrigemNumero) {
        await query("UPDATE codigos_acesso SET mesa_id = ? WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [
          mesaDestino.id,
          mesaOrigemId || '',
          mesaOrigemNumero || ''
        ]);
      }

      await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
      await safePusherTrigger('garconnexpress', 'pedidos-atualizados', {});
      await safePusherTrigger('garconnexpress', 'pedido-atualizado', {
        id: finalPedidoId,
        mesa_id: mesaDestino.id,
        mesa_numero: mesaDestino.numero,
        mesa_tipo: mesaDestino.tipo || 'mesa',
        is_comanda: isComDestino,
        transferencia_origem: novoTextoTransf
      });

      if (mesaOrigemId) {
        await safePusherTrigger('garconnexpress', `mesa-transferida-${mesaOrigemId}`, {
          nova_mesa_id: mesaDestino.id,
          novo_numero: mesaDestino.numero,
          mensagem: `Transferência realizada para ${nomeDestinoFmt}.`
        });
      }
      if (mesaOrigemNumero && mesaOrigemNumero != mesaOrigemId) {
        await safePusherTrigger('garconnexpress', `mesa-transferida-${mesaOrigemNumero}`, {
          nova_mesa_id: mesaDestino.id,
          novo_numero: mesaDestino.numero,
          mensagem: `Transferência realizada para ${nomeDestinoFmt}.`
        });
      }

      await notifyStatus(finalPedidoId, mesaDestino.id, 'transferido');

      res.json({
        success: true,
        merged,
        pedido_id: finalPedidoId,
        mesa_origem: mesaOrigemNumero || mesaOrigemId,
        mesa_destino: mesaDestino.numero,
        tipo_destino: mesaDestino.tipo || 'mesa',
        is_comanda_destino: isComDestino,
        transferencia_origem: novoTextoTransf,
        mensagem: merged 
          ? `Itens transferidos e unificados com sucesso em ${nomeDestinoFmt}!` 
          : `Pedido transferido com sucesso para ${nomeDestinoFmt}!`
      });
    } catch (error) {
      console.error('❌ ERRO AO TRANSFERIR MESA:', error);
      res.status(500).json({ error: error.message });
    }
  };

  // PUT /api/pedidos/:id/transferir-mesa
  router.put('/:id/transferir-mesa', isAuthenticated, transferirMesaHandler);

  // POST /api/pedidos/transferir-mesa
  router.post('/transferir-mesa', isAuthenticated, transferirMesaHandler);

  async function processarProntoPorSetor(id, { setor, filtroSql, emoji, nomeLocal }) {
    const metaPronto = await obterMetaPedidoParaPusher(id);
    const isFuncionario = Boolean(metaPronto && metaPronto.is_funcionario);
    const novoStatusItemSetor = isFuncionario ? 'entregue' : 'pronto';

    const itensProntosRows = (await query(`
      SELECT pi.menu_id, pi.quantidade, pi.status, COALESCE(m.nome, 'Item') as nome
      FROM pedido_itens pi
      LEFT JOIN menu m ON pi.menu_id = m.id
      WHERE pi.pedido_id = ? AND pi.status = 'pendente'
      AND pi.menu_id IN (SELECT id FROM menu m WHERE ${filtroSql})
    `, [id])).rows || [];

    await query(`
      UPDATE pedido_itens SET status = ? 
      WHERE pedido_id = ? AND status = 'pendente' 
      AND menu_id IN (
        SELECT id FROM menu m WHERE ${filtroSql}
      )
    `, [novoStatusItemSetor, id]);

    if (isFuncionario && typeof ctxConsolidarItensPedido === 'function') {
      await ctxConsolidarItensPedido(id);
    }

    const itens = (await query("SELECT status FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
    let todosEntreguesFunc = false;
    if (isFuncionario) {
      todosEntreguesFunc = itens.every(i => {
        const st = String(i.status || '').toLowerCase();
        return st === 'entregue' || st === 'cancelado';
      });
      if (todosEntreguesFunc) {
        await query(
          "UPDATE pedidos SET status = 'servido' WHERE id = ? AND LOWER(COALESCE(status, '')) NOT IN ('entregue', 'cancelado', 'aguardando_fechamento')",
          [id]
        );
      }
    } else {
      const todosProntos = itens.every(i => i.status === 'pronto' || i.status === 'entregue');
      if (todosProntos) {
        await query("UPDATE pedidos SET status = 'pronto' WHERE id = ?", [id]);
      }
    }

    const mesaExibicao = metaPronto.garcom_id === 'DELIVERY'
      ? `DELIVERY #${id}`
      : (metaPronto.mesa_numero || 'BALCÃO');
    const itensProntosPayload = itensProntosRows.length > 0
      ? normalizarItensParaNotificacao(itensProntosRows)
      : await buscarItensPedidoParaNotificacao(id);

    await safePusherTrigger('garconnexpress', 'pedido-pronto', {
      pedido_id: id,
      mesa_id: metaPronto.mesa_id,
      mesa_numero: mesaExibicao,
      mesa_tipo: metaPronto.mesa_tipo,
      is_comanda: metaPronto.is_comanda,
      is_funcionario: metaPronto.is_funcionario,
      funcionario_nome: metaPronto.funcionario_nome,
      observacao: metaPronto.observacao,
      garcom_id: metaPronto.garcom_id,
      setor,
      marcado_entregue_direto: isFuncionario,
      itens: itensProntosPayload,
      mensagem: `${emoji} Pedido ${mesaExibicao} está pronto ${nomeLocal}!`
    });

    await notifyStatus(
      id,
      null,
      (isFuncionario && todosEntreguesFunc) ? 'servido' : 'pronto',
      null,
      null,
      null,
      null,
      {
        itens: itensProntosPayload,
        observacao: metaPronto.observacao,
        suprimir_push_garcom: isFuncionario,
        marcado_entregue_direto: isFuncionario,
        origem_atualizacao: 'setor_concluido'
      }
    );
  }

  // PUT /api/pedidos/:id/cozinha-pronto
  router.put('/:id/cozinha-pronto', statusLimiter || ((req, res, next) => next()), isAuthenticated, async (req, res) => {
    try {
      const filterCozinha = await getFilterCozinha();
      await processarProntoPorSetor(req.params.id, {
        setor: 'cozinha',
        filtroSql: filterCozinha,
        emoji: '🍳',
        nomeLocal: 'na Cozinha'
      });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/pedidos/:id/churrasco-pronto
  router.put('/:id/churrasco-pronto', statusLimiter || ((req, res, next) => next()), isAuthenticated, async (req, res) => {
    try {
      const filterChurrasco = await getFilterChurrasco();
      await processarProntoPorSetor(req.params.id, {
        setor: 'churrasqueiro',
        filtroSql: filterChurrasco,
        emoji: '🍢',
        nomeLocal: 'no Churrasqueiro'
      });
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // PUT /api/pedidos/:id/marcar-entregue
  router.put('/:id/marcar-entregue', statusLimiter || ((req, res, next) => next()), isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { apenasProntos, forcarAdmin, forcarEntrega } = req.body;
    if (marcarEntregueLocks.has(id)) return res.status(429).json({ error: 'Processando requisição anterior, aguarde...' });
    marcarEntregueLocks.add(id);
    try {
      const filterPreparo = await getFilterPreparo();
      let itensMarcadosEntrega = [];

      if (apenasProntos) {
        itensMarcadosEntrega = (await query(`
          SELECT pi.menu_id, pi.quantidade, COALESCE(m.nome, 'Item') as nome
          FROM pedido_itens pi
          LEFT JOIN menu m ON pi.menu_id = m.id
          WHERE pi.pedido_id = ?
          AND (pi.status = 'pronto' OR (pi.status = 'pendente' AND pi.menu_id IN (SELECT id FROM menu m WHERE NOT (${filterPreparo}))))
        `, [id])).rows || [];
        await query(`
          UPDATE pedido_itens 
          SET status = 'entregue' 
          WHERE pedido_id = ? 
          AND (status = 'pronto' OR (status = 'pendente' AND menu_id IN (SELECT id FROM menu m WHERE NOT (${filterPreparo}))))
        `, [id]);
      } else {
        if (!forcarAdmin && !forcarEntrega) {
          const prep = await query(`
            SELECT pi.id 
            FROM pedido_itens pi 
            JOIN menu m ON pi.menu_id = m.id 
            WHERE pi.pedido_id = ? 
            AND pi.status = 'pendente' 
            AND (${filterPreparo})
          `, [id]);

          if (prep.rows.length > 0) {
            return res.status(400).json({ 
              error: 'COZINHA_ATIVA', 
              mensagem: `Não é possível entregar tudo! Existem ${prep.rows.length} itens ainda em preparo (Cozinha/Churrasco).` 
            });
          }
        }
        itensMarcadosEntrega = (await query(`
          SELECT pi.menu_id, pi.quantidade, COALESCE(m.nome, 'Item') as nome
          FROM pedido_itens pi
          LEFT JOIN menu m ON pi.menu_id = m.id
          WHERE pi.pedido_id = ? AND LOWER(COALESCE(pi.status, 'pendente')) NOT IN ('entregue', 'cancelado')
        `, [id])).rows || [];
        await query("UPDATE pedido_itens SET status = 'entregue' WHERE pedido_id = ? AND status != 'cancelado'", [id]);
      }

      // Consolidação de itens duplicados após entrega
      await consolidarItensPedido(id);

      const itens = (await query("SELECT status FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
      const todosEntregues = itens.every(i => i.status === 'entregue' || i.status === 'cancelado');
      
      const pedidoObj = (await query("SELECT mesa_id, garcom_id, observacao FROM pedidos WHERE id = ?", [id])).rows[0];

      if (todosEntregues) {
        await query("UPDATE pedidos SET status = 'servido' WHERE id = ?", [id]);
        const itensServidos = itensMarcadosEntrega.length > 0
          ? normalizarItensParaNotificacao(itensMarcadosEntrega)
          : await buscarItensPedidoParaNotificacao(id);
        await notifyStatus(id, null, 'servido', null, null, null, null, {
          itens: itensServidos,
          observacao: pedidoObj ? (pedidoObj.observacao || null) : null
        });
      } else {
        const detalhesEntrega = formatarDetalhesItensEntregues(itensMarcadosEntrega);
        if (detalhesEntrega) {
          await notifyStatus(id, null, 'itens_atualizados', null, detalhesEntrega);
        }
      }

      if (pedidoObj && pedidoObj.mesa_id) {
        safePusherTrigger('garconnexpress', `item-entregue-mesa-${pedidoObj.mesa_id}`, {
          pedido_id: id,
          todosEntregues
        }).catch(console.error);
      }

      res.json({ success: true, todosEntregues });
    } catch (error) { 
      res.status(500).json({ error: error.message }); 
    } finally {
      marcarEntregueLocks.delete(id);
    }
  });

  // PUT /api/pedidos/:id/itens/:itemId/entregar - Entregar item individual
  router.put('/:id/itens/:itemId/entregar', statusLimiter || ((req, res, next) => next()), isAuthenticated, async (req, res) => {
    const { id, itemId } = req.params;
    try {
      const itemEntregueInfo = (await query("SELECT pi.menu_id, pi.quantidade, COALESCE(m.nome, 'Item') as nome FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.id = ? AND pi.pedido_id = ?", [itemId, id])).rows[0];
      await query("UPDATE pedido_itens SET status = 'entregue' WHERE pedido_id = ? AND id = ?", [id, itemId]);
      await consolidarItensPedido(id);

      const itens = (await query("SELECT status FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
      const todosEntregues = itens.every(i => i.status === 'entregue' || i.status === 'cancelado');
      const pedidoObj = (await query("SELECT mesa_id, garcom_id, observacao FROM pedidos WHERE id = ?", [id])).rows[0];

      if (todosEntregues) {
        await query("UPDATE pedidos SET status = 'servido' WHERE id = ?", [id]);
        const itensServidos = itemEntregueInfo
          ? normalizarItensParaNotificacao([itemEntregueInfo])
          : await buscarItensPedidoParaNotificacao(id);
        await notifyStatus(id, null, 'servido', null, null, null, null, {
          itens: itensServidos,
          observacao: pedidoObj ? (pedidoObj.observacao || null) : null
        });
      } else {
        const detalhesEntrega = itemEntregueInfo ? formatarDetalhesItensEntregues([itemEntregueInfo]) : null;
        if (detalhesEntrega) {
          await notifyStatus(id, null, 'itens_atualizados', null, detalhesEntrega);
        }
      }

      if (pedidoObj && pedidoObj.mesa_id) {
        safePusherTrigger('garconnexpress', `item-entregue-mesa-${pedidoObj.mesa_id}`, {
          pedido_id: id,
          item_id: itemId,
          todosEntregues
        }).catch(console.error);
      }

      res.json({ success: true, todosEntregues });
    } catch (error) {
      console.error('Erro ao entregar item individual:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // PUT /api/pedidos/:id/taxa
  router.put('/:id/taxa', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { cobrar_taxa } = req.body;
    try {
      const pedidoOriginal = (await query("SELECT p.mesa_id, p.garcom_id, p.taxa_entrega, p.acrescimo, p.desconto, m.numero as mesa_numero FROM pedidos p LEFT JOIN mesas m ON CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) WHERE p.id = ?", [id])).rows[0];
      const todosItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco, 0) as preco FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ? AND LOWER(COALESCE(i.status, 'pendente')) != 'cancelado'", [id])).rows;
      const subtotal = todosItens.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
      const isDelivery = pedidoOriginal && (pedidoOriginal.garcom_id === 'DELIVERY' || String(pedidoOriginal.mesa_numero).toUpperCase().includes('DELIVERY'));
      const taxaEntrega = isDelivery ? parseFloat(pedidoOriginal.taxa_entrega !== undefined && pedidoOriginal.taxa_entrega !== null ? pedidoOriginal.taxa_entrega : 3.00) : 0;
      const taxaMultiplicador = await getTaxaServicoMultiplicador();
      const acrescimoNum = parseFloat(pedidoOriginal?.acrescimo) || 0;
      const descontoNum = parseFloat(pedidoOriginal?.desconto) || 0;
      const taxaServico = cobrar_taxa ? (isDelivery ? taxaEntrega : Math.round(subtotal * (taxaMultiplicador - 1) * 100) / 100) : 0;
      const total = Math.max(0, Math.round((subtotal + taxaServico + acrescimoNum - descontoNum) * 100) / 100);

      const taxaBanco = isPostgres ? cobrar_taxa : (cobrar_taxa ? 1 : 0);
      await query("UPDATE pedidos SET total = ?, cobrar_taxa = ? WHERE id = ?", [total, taxaBanco, id]);

      const mesaNum = pedidoOriginal ? (pedidoOriginal.mesa_numero || (!pedidoOriginal.mesa_id ? 'Balcão' : pedidoOriginal.mesa_id)) : 'Balcão';

      safePusherTrigger('garconnexpress', 'status-atualizado', {
        pedido_id: id,
        mesa_id: pedidoOriginal ? pedidoOriginal.mesa_id : null,
        mesa_numero: mesaNum,
        garcom_id: pedidoOriginal ? pedidoOriginal.garcom_id : null,
        cobrar_taxa: cobrar_taxa,
        acrescimo: acrescimoNum,
        desconto: descontoNum,
        subtotal: subtotal,
        total: total
      }).catch(console.error);

      if (pedidoOriginal && pedidoOriginal.mesa_id) {
        safePusherTrigger('garconnexpress', `taxa-atualizada-mesa-${pedidoOriginal.mesa_id}`, {
          cobrar_taxa: cobrar_taxa,
          acrescimo: acrescimoNum,
          desconto: descontoNum,
          subtotal: subtotal,
          total: total,
          pedido_id: id
        }).catch(console.error);
      }

      res.json({ success: true, total });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // PUT /api/pedidos/:id/ajustes (Acréscimo e Desconto antecipados na comanda/mesa)
  router.put('/:id/ajustes', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { acrescimo, desconto } = req.body;
    try {
      const acrescimoNum = Math.max(0, parseFloat(acrescimo) || 0);
      const descontoNum = Math.max(0, parseFloat(desconto) || 0);

      const pedidoOriginal = (await query("SELECT p.mesa_id, p.garcom_id, p.taxa_entrega, p.cobrar_taxa, m.numero as mesa_numero FROM pedidos p LEFT JOIN mesas m ON CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) WHERE p.id = ?", [id])).rows[0];
      if (!pedidoOriginal) {
        return res.status(404).json({ error: "Pedido não encontrado" });
      }

      const todosItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco, 0) as preco FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ? AND LOWER(COALESCE(i.status, 'pendente')) != 'cancelado'", [id])).rows;
      const subtotal = todosItens.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
      const isDelivery = pedidoOriginal && (pedidoOriginal.garcom_id === 'DELIVERY' || String(pedidoOriginal.mesa_numero).toUpperCase().includes('DELIVERY'));
      const taxaDelivery = isDelivery ? parseFloat(pedidoOriginal.taxa_entrega !== undefined && pedidoOriginal.taxa_entrega !== null ? pedidoOriginal.taxa_entrega : 3.00) : 0;
      const taxaMultiplicador = await getTaxaServicoMultiplicador();
      const cobrarTaxa = (pedidoOriginal.cobrar_taxa === undefined || pedidoOriginal.cobrar_taxa === null) ? true : (pedidoOriginal.cobrar_taxa == 1 || pedidoOriginal.cobrar_taxa === true);
      const taxaServico = cobrarTaxa ? (isDelivery ? taxaDelivery : Math.round(subtotal * (taxaMultiplicador - 1) * 100) / 100) : 0;

      const total = Math.max(0, Math.round((subtotal + taxaServico + acrescimoNum - descontoNum) * 100) / 100);

      await query("UPDATE pedidos SET acrescimo = ?, desconto = ?, total = ? WHERE id = ?", [acrescimoNum, descontoNum, total, id]);

      const mesaNum = pedidoOriginal ? (pedidoOriginal.mesa_numero || (!pedidoOriginal.mesa_id ? 'Balcão' : pedidoOriginal.mesa_id)) : 'Balcão';

      safePusherTrigger('garconnexpress', 'status-atualizado', {
        pedido_id: id,
        mesa_id: pedidoOriginal ? pedidoOriginal.mesa_id : null,
        mesa_numero: mesaNum,
        garcom_id: pedidoOriginal ? pedidoOriginal.garcom_id : null,
        acrescimo: acrescimoNum,
        desconto: descontoNum,
        subtotal: subtotal,
        total: total
      }).catch(console.error);

      if (pedidoOriginal && pedidoOriginal.mesa_id) {
        safePusherTrigger('garconnexpress', `taxa-atualizada-mesa-${pedidoOriginal.mesa_id}`, {
          acrescimo: acrescimoNum,
          desconto: descontoNum,
          subtotal: subtotal,
          total: total,
          pedido_id: id
        }).catch(console.error);
      }

      res.json({ success: true, acrescimo: acrescimoNum, desconto: descontoNum, total: total });
    } catch (error) {
      console.error("Erro ao salvar ajustes do pedido:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // PUT /api/pedidos/:id/status
  router.put('/:id/status', statusLimiter || ((req, res, next) => next()), isAuthenticated, async (req, res) => {
    if (req.user && req.user.role === 'cliente') return res.status(403).json({ error: 'Clientes não podem alterar status de pedidos.' });
    const { id } = req.params;
    const { status, pagamentos_detalhados } = req.body;
    try {
      const txResult = await runInTransaction(async (tx) => {
        const selectSql = isPostgres 
          ? "SELECT status, garcom_id, total, forma_pagamento, pago_parcial FROM pedidos WHERE id = $1 FOR UPDATE"
          : "SELECT status, garcom_id, total, forma_pagamento, pago_parcial FROM pedidos WHERE id = ?";
        const prevStatusRes = await tx(selectSql, [id]);
        const p = prevStatusRes.rows[0];

        if (!p) return { code: 404, error: 'Pedido não encontrado' };

        const userRole = req.user ? req.user.role : null;
        const userUsuario = req.user ? (req.user.usuario || req.user.username) : null;
        if (userRole === 'garcom' && p.garcom_id && p.garcom_id !== 'DELIVERY' && p.garcom_id !== 'QRCODE' && p.garcom_id !== userUsuario) {
          return { code: 403, error: 'Acesso negado: você só pode alterar status de pedidos atribuídos a você.' };
        }

        const prevStatus = p.status;
        if (prevStatus === status) return { code: 200, already: true };
        if (status === 'entregue' && ['entregue', 'cancelado'].includes(prevStatus)) {
          return { code: 409, error: 'Pedido já foi finalizado ou cancelado anteriormente.' };
        }

        if (status === 'entregue') {
          const cxRes = await tx("SELECT id FROM fluxo_caixa WHERE status = 'aberto'", []);
          const cx = cxRes.rows[0];
          if (!cx) return { code: 400, error: 'CAIXA FECHADO' };

          if (Array.isArray(pagamentos_detalhados) && pagamentos_detalhados.length > 0) {
            for (const pag of pagamentos_detalhados) {
              let forma = (pag && typeof pag === 'object') ? pag.forma_pagamento : pag;
              let valorParte = (pag && typeof pag === 'object') ? pag.valor : (p.total / pagamentos_detalhados.length);
              let recebido = (pag && typeof pag === 'object') ? (pag.recebido || valorParte) : valorParte;
              let troco = (pag && typeof pag === 'object') ? (pag.troco || 0) : 0;
              
              if (!forma) forma = 'Dinheiro';
              if (!valorParte || isNaN(valorParte)) valorParte = 0;
              if (valorParte < 0) return { code: 400, error: 'Valor fracionado negativo detectado' };

              const col = getColPagamento(forma);
              await tx(`UPDATE fluxo_caixa SET ${col} = ${col} + ?, total_vendas = total_vendas + ? WHERE id = ?`, [valorParte, valorParte, cx.id]);
              await tx("INSERT INTO pagamentos (pedido_id, valor, forma_pagamento, recebido, troco) VALUES (?, ?, ?, ?, ?)", [id, valorParte, forma, recebido, troco]);
            }
          } else {
            const col = getColPagamento(p.forma_pagamento);
            const valorFinal = p.total;
            const pDetalhesRes = await tx("SELECT valor_recebido, troco FROM pedidos WHERE id = ?", [id]);
            const pDetalhes = pDetalhesRes.rows[0];
            const rec = pDetalhes ? pDetalhes.valor_recebido : valorFinal;
            const trc = pDetalhes ? pDetalhes.troco : 0;

            await tx(`UPDATE fluxo_caixa SET ${col} = ${col} + ?, total_vendas = total_vendas + ? WHERE id = ?`, [valorFinal, valorFinal, cx.id]);
            await tx("INSERT INTO pagamentos (pedido_id, valor, forma_pagamento, recebido, troco) VALUES (?, ?, ?, ?, ?)", [id, valorFinal, p.forma_pagamento, rec, trc]);
          }

          await tx("UPDATE pedidos SET pago_parcial = pago_parcial + total, total = 0 WHERE id = ?", [id]);
        }

        if (status === 'entregue' || status === 'cancelado') {
          const resetFlag = isPostgres ? 'FALSE' : '0';
          await tx(`UPDATE pedidos SET status = ?, solicitou_fechamento = ${resetFlag}, notificado_atraso_fechamento = 1 WHERE id = ?`, [status, id]);
        } else {
          await tx('UPDATE pedidos SET status = ? WHERE id = ?', [status, id]);
        }

        let temCozinhaPendente = false;
        let temChurrascoPendente = false;
        let itensCancelados = [];
        const changedStockIds = [];
        if (status === 'cancelado' && prevStatus !== 'cancelado' && prevStatus !== 'rascunho') {
          const itensRes = await tx("SELECT i.menu_id, i.quantidade, i.status, COALESCE(m.nome, 'Item') as nome FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ?", [id]);
          itensCancelados = normalizarItensParaNotificacao(itensRes.rows);
          for (const item of itensRes.rows) {
            const idsRet = await retornarEstoquePorFichaTecnica(item.menu_id, item.quantidade, tx);
            changedStockIds.push(...(idsRet || []));
          }
          // Só notifica cozinha ou churrasqueiro se havia itens pendentes (em preparo, não prontos/entregues)
          const itensPendentesIds = itensRes.rows
            .filter(i => !['pronto', 'entregue', 'cancelado'].includes(String(i.status || '').toLowerCase()))
            .map(i => i.menu_id);
          if (itensPendentesIds.length > 0) {
            temCozinhaPendente = await checkTemItemCozinha(itensPendentesIds);
            temChurrascoPendente = await checkTemItemChurrasco(itensPendentesIds);
          }
          await tx("UPDATE pedido_itens SET status = 'cancelado' WHERE pedido_id = ?", [id]);
        }

        return { code: 200, prevStatus, temCozinhaPendente, temChurrascoPendente, itensCancelados, changedStockIds };
      });

      if (txResult.error) return res.status(txResult.code).json({ error: txResult.error });
      if (txResult.already) return res.json({ success: true, already: true });

      const pm = (await query("SELECT m.id as mesa_id, p.garcom_id, p.observacao, m.numero, m.tipo, m.is_comanda, p.mesa_numero, p.is_comanda as pedido_is_comanda FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT) OR CAST(p.mesa_numero AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [id])).rows[0];
      const numRaw = pm ? (pm.numero || pm.mesa_numero || 'BALCÃO') : 'BALCÃO';
      const isCom = pm ? ((pm.is_comanda || pm.pedido_is_comanda) ? 1 : 0) : 0;
      const fmtFn = formatarNomeMesaOuComanda || ((n) => n || 'BALCÃO');
      const mesaNum = pm ? (pm.garcom_id === 'DELIVERY' ? `DELIVERY #${id}` : fmtFn(numRaw, isCom)) : 'BALCÃO';
      const localStr = mesaNum;

      if ((status === 'cancelado' || status === 'entregue') && pm && (pm.mesa_id || pm.mesa_numero)) {
          const mesaTargetId = pm.mesa_id || null;
          const mesaTargetNum = pm.numero || pm.mesa_numero || null;
          
          const checkAtivos = await query("SELECT id FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado', 'rascunho') AND id != ?", [mesaTargetId, mesaTargetNum, mesaTargetNum, id]);
          if (checkAtivos.rows.length === 0) {
              await query("UPDATE pedidos SET mesa_numero = ?, is_comanda = ? WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT))", [mesaNum, isCom, mesaTargetId, mesaTargetNum, mesaTargetNum]).catch(() => {});

              const ehComanda = (Number(pm.is_comanda) === 1) ||
                                (Number(pm.pedido_is_comanda) === 1) ||
                                (pm.tipo && String(pm.tipo).toLowerCase().includes('comanda')) ||
                                String(mesaTargetNum || '').toLowerCase().startsWith('comanda');

              if (ehComanda) {
                await query("DELETE FROM mesas WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT) OR CAST(numero AS TEXT) = CAST(? AS TEXT))", [mesaTargetId, mesaTargetNum, numRaw]);
              } else {
                await query("UPDATE mesas SET status = 'livre' WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT) OR CAST(numero AS TEXT) = CAST(? AS TEXT))", [mesaTargetId, mesaTargetNum, numRaw]);
              }
          }
          await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [mesaTargetId, mesaTargetNum]);

          const msgLogout = status === 'entregue' ? "Sua conta foi finalizada. Obrigado pela preferência!" : "Este pedido foi cancelado pelo estabelecimento. Seu acesso foi encerrado.";
          await safePusherTrigger('garconnexpress', `deslogar-mesa-${mesaTargetId || mesaTargetNum}`, { 
            mensagem: msgLogout,
            status: status,
            mesa_id: pm.mesa_id 
          });
      }

      if (status === 'cancelado') {
        await safePusherTrigger('garconnexpress', 'pedido-cancelado', { 
          id: id,
          pedido_id: id, 
          mesa_numero: mesaNum,
          is_comanda: isCom,
          itens: txResult.itensCancelados || [],
          para_cozinha: txResult.temCozinhaPendente,
          para_churrasco: txResult.temChurrascoPendente,
          garcom_id: pm ? pm.garcom_id : null,
          mensagem: `🚨 O Pedido #${id} (${localStr}) foi CANCELADO pelo Admin.` 
        });
      }
      
      const itensDeliveryAguardando = (status === 'aguardando_fechamento' && pm && pm.garcom_id === 'DELIVERY')
        ? await buscarItensPedidoParaNotificacao(id)
        : undefined;
      const extraStatusPayload = (status === 'cancelado' || itensDeliveryAguardando !== undefined)
        ? {
            itens: status === 'cancelado' ? (txResult.itensCancelados || []) : itensDeliveryAguardando,
            observacao: pm ? (pm.observacao || null) : null
          }
        : undefined;
      await notifyStatus(id, pm ? pm.mesa_id : null, status, mesaNum, null, null, null, extraStatusPayload);
      if (status === 'cancelado') {
        await emitirEstoque(txResult.changedStockIds);
      }
      res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // POST /api/pedidos/aceitar-rascunho
  router.post('/aceitar-rascunho', isAuthenticated, async (req, res) => {
    const { mesa_id } = req.body;
    if (!mesa_id) return res.status(400).json({ error: 'Mesa não identificada.' });

    try {
      const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesa_id])).rows;
      for (const r of rascunhos) {
        await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
        await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
      }
      
      safePusherTrigger('garconnexpress', `rascunho-aceito-mesa-${mesa_id}`, {
        status: 'aceito',
        mensagem: 'Seu pedido foi aceito pelo garçom!'
      }).catch(console.error);

      // Notifica os outros garçons/admin para limpar a tela
      safePusherTrigger('garconnexpress', 'rascunho-cancelado', { mesa_id }).catch(console.error);
      
      res.json({ success: true, mensagem: 'Rascunho aceito com sucesso.' });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/pedidos/rejeitar-rascunho
  router.post('/rejeitar-rascunho', isAuthenticated, async (req, res) => {
    const { mesa_id } = req.body;
    if (!mesa_id) return res.status(400).json({ error: 'Mesa não identificada.' });

    try {
      const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesa_id])).rows;
      for (const r of rascunhos) {
        await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
        await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
      }
      
      safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesa_id}`, {
        success: false,
        rejeitado: true,
        mensagem: "Seu rascunho foi recusado pelo garçom."
      }).catch(console.error);

      safePusherTrigger('garconnexpress', 'rascunho-cancelado', { mesa_id }).catch(console.error);

      res.json({ success: true, mensagem: 'Rascunho recusado com sucesso.' });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
};
