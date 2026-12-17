const express = require('express');
const {
  carregarConfigSetores,
  normalizarDataIsoUtc,
  resumirSetoresItens
} = require('../utils/setores');
const { sendJsonWithEtag } = require('../utils/cache');

module.exports = (query, ensureDbInitialized, safePusherTrigger, notifyStatus, checkAndNotifyDelayedOrders, isAdmin, isAuthenticated, isPostgres) => {
  const router = express.Router();
  const isPostgresDb = (typeof isPostgres !== 'undefined' && isPostgres !== null)
    ? isPostgres
    : (!!process.env.VERCEL || (!!(process.env.DATABASE_URL || process.env.POSTGRES_URL) && (process.env.NODE_ENV === 'production' || process.env.FORCE_POSTGRES_LOCAL === 'true')));

  router.post('/', ensureDbInitialized, isAuthenticated, async (req, res) => { 
    try {
      const numOuNome = String(req.body.numero || '').trim();
      let tipo = String(req.body.tipo || 'mesa').trim();
      const isComanda = (req.body.is_comanda || tipo === 'comanda' || tipo === 'balcao' || tipo === 'funcionario' || numOuNome.toLowerCase().startsWith('comanda')) ? 1 : 0;
      if (isComanda && tipo === 'mesa') {
        tipo = 'comanda';
      }
      const isFuncionario = (req.body.is_funcionario || tipo === 'funcionario' || /^(func|staff|f-)/i.test(numOuNome)) ? 1 : 0;
      const valFuncDb = isPostgresDb ? (isFuncionario ? true : false) : (isFuncionario ? 1 : 0);
      const funcionarioNome = req.body.funcionario_nome 
        ? String(req.body.funcionario_nome).trim() 
        : (isFuncionario ? numOuNome.replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() : null);
      if (!numOuNome) return res.status(400).json({ error: 'Informe o número ou nome da mesa/comanda' });
      
      const numParaValidar = isFuncionario 
        ? numOuNome.replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() 
        : numOuNome;
      if (numParaValidar.length > 12) {
        return res.status(400).json({ error: `O número ou nome da ${isFuncionario ? 'comanda de funcionário' : 'comanda/mesa'} não pode ter mais de 12 caracteres!` });
      }

      // TRAVA DE DUPLICIDADE (Case-insensitive) - Separado por tipo para não colidir mesa física com balcão
      let existing;
      if (tipo === 'balcao') {
        existing = await query('SELECT id, status, tipo FROM mesas WHERE LOWER(CAST(numero AS TEXT)) = LOWER(CAST(? AS TEXT)) AND tipo = ?', [numOuNome, 'balcao']);
      } else {
        existing = await query('SELECT id, status, tipo FROM mesas WHERE LOWER(CAST(numero AS TEXT)) = LOWER(CAST(? AS TEXT)) AND (tipo != ? OR tipo IS NULL)', [numOuNome, 'balcao']);
      }

      if (existing && existing.rows && existing.rows.length > 0) {
        const row = existing.rows[0];
        // Se a mesa/comanda já existe e está livre, aproveita ela imediatamente
        if (row.status === 'livre') {
          if (isFuncionario) {
            await query('UPDATE mesas SET is_funcionario = ?, funcionario_nome = ? WHERE id = ?', [valFuncDb, funcionarioNome, row.id]).catch(() => {});
          }
          await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
          return res.json({ success: true, id: row.id, numero: numOuNome, tipo: row.tipo || tipo, is_comanda: isComanda, is_funcionario: isFuncionario, funcionario_nome: funcionarioNome });
        }
        return res.status(400).json({ error: `Já existe uma ${tipo === 'balcao' ? 'comanda de balcão' : 'mesa'} aberta com esse número ou nome!` });
      }

      let ins;
      try {
        ins = await query("INSERT INTO mesas (numero, tipo, is_comanda, is_funcionario, funcionario_nome, status, created_at) VALUES (?, ?, ?, ?, ?, 'livre', CURRENT_TIMESTAMP) RETURNING id", [numOuNome, tipo, isComanda, valFuncDb, funcionarioNome]);
      } catch (e) {
        try {
          ins = await query("INSERT INTO mesas (numero, tipo, is_comanda, is_funcionario, funcionario_nome, status, created_at) VALUES (?, ?, ?, ?, ?, 'livre', CURRENT_TIMESTAMP)", [numOuNome, tipo, isComanda, valFuncDb, funcionarioNome]);
        } catch (e2) {
          try {
            ins = await query("INSERT INTO mesas (numero, tipo, is_comanda, is_funcionario, funcionario_nome, status) VALUES (?, ?, ?, ?, ?, 'livre')", [numOuNome, tipo, isComanda, valFuncDb, funcionarioNome]);
          } catch (e3) {
            ins = await query("INSERT INTO mesas (numero, tipo, is_comanda, status) VALUES (?, ?, ?, 'livre')", [numOuNome, tipo, isComanda]);
          }
        }
      }

      let novaId = ins.rows?.[0]?.id || ins.insertId || null;
      if (!novaId) {
        const fetchRes = await query("SELECT id FROM mesas WHERE numero = ? ORDER BY id DESC LIMIT 1", [numOuNome]);
        novaId = fetchRes.rows?.[0]?.id || null;
      }

      await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
      res.json({ success: true, id: novaId, numero: numOuNome, tipo: tipo, is_comanda: isComanda, is_funcionario: isFuncionario, funcionario_nome: funcionarioNome }); 
    } catch (error) { 
      console.error('❌ ERRO EM POST /api/mesas:', error);
      res.status(500).json({ error: error.message }); 
    }
  });

  router.put('/:id/liberar', ensureDbInitialized, isAuthenticated, async (req, res) => { 
    try { 
      const paramId = req.params.id;
      const mRes = await query("SELECT id, numero, tipo, is_comanda, is_funcionario, funcionario_nome FROM mesas WHERE CAST(id AS TEXT) = CAST(? AS TEXT) OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [paramId, paramId]);
      const m = mRes.rows[0];

      if (m) {
        const isFunc = (Number(m.is_funcionario) === 1) || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '');
        const isCom = isFunc || (Number(m.is_comanda) === 1) || 
                      (m.tipo && String(m.tipo).toLowerCase().includes('comanda')) || 
                      (m.tipo === 'balcao') ||
                      String(m.numero || '').toLowerCase().startsWith('comanda');

        const funcNomePre = isFunc
          ? (String(m.funcionario_nome || m.numero || '').replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() || 'Colaborador')
          : null;
        const mesaNumPre = isFunc
          ? `Funcionário: ${funcNomePre}`
          : (m.tipo === 'balcao'
              ? (/^balc/i.test(String(m.numero || '').trim()) ? String(m.numero).trim() : (m.numero ? `Balcão ${m.numero}` : 'Balcão'))
              : (isCom
                  ? (/^comanda\b/i.test(String(m.numero || '').trim()) ? String(m.numero).trim() : `Comanda ${m.numero}`)
                  : m.numero));

        if (isCom) {
          await query("DELETE FROM mesas WHERE id = ?", [m.id]);
        } else {
          await query("UPDATE mesas SET status = 'livre' WHERE id = ?", [m.id]);
        }
        await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [m.id, m.numero, paramId]);
        
        // Limpa rascunhos antigos/órfãos da mesa liberada
        await query("DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'rascunho')", [m.id, m.numero]);
        await query("DELETE FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'rascunho'", [m.id, m.numero]);

        // Notifica o cliente para encerrar o acesso
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${m.id}`, { 
          status: 'cancelado',
          mensagem: "Mesa liberada pelo estabelecimento. Seu acesso foi encerrado." 
        });
        if (m.numero != m.id) {
          await safePusherTrigger('garconnexpress', `deslogar-mesa-${m.numero}`, { 
            status: 'cancelado',
            mensagem: "Mesa liberada pelo estabelecimento. Seu acesso foi encerrado." 
          });
        }
        if (paramId != m.id && paramId != m.numero) {
          await safePusherTrigger('garconnexpress', `deslogar-mesa-${paramId}`, { 
            status: 'cancelado',
            mensagem: "Mesa liberada pelo estabelecimento. Seu acesso foi encerrado." 
          });
        }

        await notifyStatus(null, m.id, 'liberada', mesaNumPre, null, null, null, {
          is_comanda: isCom ? 1 : 0,
          is_funcionario: !!isFunc,
          funcionario_nome: funcNomePre,
          mesa_tipo: m.tipo || null
        }); 
      } else {
        await query("UPDATE codigos_acesso SET status = 'expirado' WHERE CAST(mesa_id AS TEXT) = CAST(? AS TEXT) AND status = 'ativo'", [paramId]);
      }

      await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
      res.json({ success: true }); 
    } catch (error) { res.status(500).json({ error: error.message }); } 
  });

  router.delete('/:id', ensureDbInitialized, isAdmin, async (req, res) => { 
    try {
      const paramId = req.params.id;
      await query('DELETE FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)', [paramId, paramId]); 
      await query("UPDATE codigos_acesso SET status = 'expirado' WHERE CAST(mesa_id AS TEXT) = CAST(? AS TEXT) AND status = 'ativo'", [paramId]);
      res.json({ success: true }); 
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  router.put('/:id', ensureDbInitialized, isAuthenticated, async (req, res) => {
    try {
      const mesaId = req.params.id;
      const novoNome = String(req.body.numero || '').trim();
      const pedidoId = req.body.pedido_id;
      if (!novoNome) return res.status(400).json({ error: 'Nome inválido' });
      const isFuncRenom = (req.body.is_funcionario || /^(func|staff|f-)/i.test(novoNome));
      const nomeParaValidar = isFuncRenom
        ? novoNome.replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim()
        : novoNome;
      if (nomeParaValidar.length > 12) {
        return res.status(400).json({ error: `O número ou nome da ${isFuncRenom ? 'comanda de funcionário' : 'mesa/comanda'} não pode exceder 12 caracteres!` });
      }

      const fnSalvar = req.body.funcionario_nome || (isFuncRenom ? nomeParaValidar : null);

      const valFuncRenom = isPostgresDb ? 'TRUE' : '1';

      // 1. Atualiza na tabela mesas por ID ou por número
      if (isFuncRenom) {
        await query(`UPDATE mesas SET numero = ?, funcionario_nome = ?, is_funcionario = ${valFuncRenom} WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)`, [novoNome, fnSalvar, mesaId, mesaId]);
      } else {
        await query('UPDATE mesas SET numero = ? WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)', [novoNome, mesaId, mesaId]);
      }

      // 2. Atualiza no pedido específico se fornecido
      if (pedidoId) {
        try {
          if (isFuncRenom) {
            await query(`UPDATE pedidos SET mesa_numero = ?, funcionario_nome = ?, is_funcionario = ${valFuncRenom} WHERE id = ?`, [novoNome, fnSalvar, pedidoId]);
          } else {
            await query('UPDATE pedidos SET mesa_numero = ? WHERE id = ?', [novoNome, pedidoId]);
          }
        } catch(e) {}
      }

      // 3. Atualiza nos pedidos ativos desta mesa
      try {
        if (isFuncRenom) {
          await query(`UPDATE pedidos SET mesa_numero = ?, funcionario_nome = ?, is_funcionario = ${valFuncRenom} WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado')`, [novoNome, fnSalvar, mesaId, mesaId]);
        } else {
          await query("UPDATE pedidos SET mesa_numero = ? WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_numero AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado')", [novoNome, mesaId, mesaId]);
        }
      } catch(e) {}

      // Notifica em tempo real Admin e Garçons sobre o novo nome da mesa/comanda
      safePusherTrigger('garconnexpress', 'status-atualizado', {
        mesa_id: mesaId,
        mesa_numero: novoNome,
        tipo_atualizacao: 'renomear_mesa'
      }).catch(e => console.error(e));
      safePusherTrigger('garconnexpress', 'mesas-atualizadas', {}).catch(e => console.error(e));
      res.json({ success: true, numero: novoNome });
    } catch (error) { 
      console.error('❌ Erro ao atualizar nome da mesa/comanda:', error);
      res.status(500).json({ error: error.message }); 
    }
  });

  let ultimaLimpezaComandas = 0;
  let limpandoComandas = false;

  async function limparComandasOrfasEmBackground(mesasCarregadas = null) {
    const agora = Date.now();
    if (limpandoComandas || (agora - ultimaLimpezaComandas < 600000)) return;
    const candidatosDeMemoria = Array.isArray(mesasCarregadas)
      ? mesasCarregadas.filter(c =>
          c &&
          c.status === 'livre' &&
          (
            Number(c.is_comanda) === 1 ||
            c.tipo === 'comanda' ||
            c.tipo === 'balcao' ||
            /^comanda/i.test(String(c.numero || '').trim()) ||
            /^balc/i.test(String(c.numero || '').trim())
          )
        )
      : null;
    if (candidatosDeMemoria && candidatosDeMemoria.length === 0) {
      ultimaLimpezaComandas = agora;
      return;
    }
    limpandoComandas = true;
    ultimaLimpezaComandas = agora;
    try {
      let rowsLivres = candidatosDeMemoria;
      if (!rowsLivres) {
        let comandasLivre;
        try {
          comandasLivre = await query("SELECT id, numero, tipo, is_comanda, created_at FROM mesas WHERE status = 'livre' AND (COALESCE(is_comanda, 0) = 1 OR tipo = 'comanda' OR tipo = 'balcao' OR LOWER(CAST(numero AS TEXT)) LIKE 'comanda%' OR LOWER(CAST(numero AS TEXT)) LIKE 'balc%') ORDER BY id ASC");
        } catch (eCol) {
          comandasLivre = await query("SELECT id, numero, tipo, is_comanda FROM mesas WHERE status = 'livre' AND (COALESCE(is_comanda, 0) = 1 OR tipo = 'comanda' OR tipo = 'balcao' OR LOWER(CAST(numero AS TEXT)) LIKE 'comanda%' OR LOWER(CAST(numero AS TEXT)) LIKE 'balc%') ORDER BY id ASC");
        }
        rowsLivres = comandasLivre.rows || [];
      }
      let limpouAlguma = false;
      const paraVerificar = [];

      for (const c of rowsLivres) {
        const numTrim = String(c.numero || '').trim();
        // Se for mesa física com número puro (ex: 1 a 100) e não é comanda nem balcão, protege e repara
        if (/^\d+$/.test(numTrim) && c.tipo !== 'comanda' && c.tipo !== 'balcao' && !numTrim.toLowerCase().startsWith('comanda') && !numTrim.toLowerCase().startsWith('balc')) {
          await query("UPDATE mesas SET is_comanda = 0, tipo = 'mesa' WHERE id = ?", [c.id]);
          continue;
        }
        paraVerificar.push(c);
      }

      if (paraVerificar.length > 0) {
        const idsStr = [...new Set(paraVerificar.map(c => String(c.id)))];
        const placeholders = idsStr.map(() => '?').join(', ');

        const [pedidosBatch, codigosBatch] = await Promise.all([
          query(
            `SELECT DISTINCT CAST(mesa_id AS TEXT) AS mesa_id_txt, status
             FROM pedidos
             WHERE CAST(mesa_id AS TEXT) IN (${placeholders})`,
            idsStr
          ),
          query(
            `SELECT DISTINCT CAST(mesa_id AS TEXT) AS mesa_id_txt
             FROM codigos_acesso
             WHERE CAST(mesa_id AS TEXT) IN (${placeholders}) AND status = 'ativo'`,
            idsStr
          )
        ]);

        const ativosSet = new Set();
        const rascunhosSet = new Set();
        const finalizadosSet = new Set();
        for (const r of (pedidosBatch.rows || [])) {
          const mid = String(r.mesa_id_txt);
          const st = r.status;
          if (!st) continue;
          if (st === 'rascunho') {
            rascunhosSet.add(mid);
          } else if (st === 'entregue' || st === 'cancelado') {
            finalizadosSet.add(mid);
          } else {
            ativosSet.add(mid);
          }
        }

        const codigosSet = new Set(
          (codigosBatch.rows || []).map(r => String(r.mesa_id_txt))
        );

        const idsParaExcluir = [];
        for (const c of paraVerificar) {
          const cidStr = String(c.id);
          const temAtivos = ativosSet.has(cidStr);
          const temRascunhos = rascunhosSet.has(cidStr);
          const temCodigos = codigosSet.has(cidStr);
          const temFinalizados = finalizadosSet.has(cidStr);

          if (!temAtivos && !temRascunhos && !temCodigos) {
            let deveExcluir = false;

            if (temFinalizados) {
              // Teve pedidos e todos foram entregues ou cancelados -> exclui imediatamente
              deveExcluir = true;
            } else {
              // Comanda criada sem nenhum item:
              // Exclui se foi criada há mais de 5 minutos ou se não tem timestamp registrado (antigas órfãs)
              let criadoHaMinutos = 999;
              if (c.created_at) {
                try {
                  let dStr = String(c.created_at);
                  if (!dStr.endsWith('Z') && dStr.includes('-') && dStr.includes(':')) {
                    dStr = dStr.replace(' ', 'T') + 'Z';
                  }
                  const d = new Date(dStr);
                  const agoraD = new Date();
                  const diffMs = agoraD.getTime() - d.getTime();
                  if (!isNaN(diffMs)) {
                    criadoHaMinutos = Math.max(0, Math.floor(diffMs / 60000));
                  }
                } catch (e) {
                  criadoHaMinutos = 999;
                }
              }

              if (criadoHaMinutos >= 5) {
                deveExcluir = true;
              }
            }

            if (deveExcluir) {
              idsParaExcluir.push(c.id);
            }
          }
        }

        if (idsParaExcluir.length > 0) {
          const delPlaceholders = idsParaExcluir.map(() => '?').join(', ');
          await query(`DELETE FROM mesas WHERE id IN (${delPlaceholders})`, idsParaExcluir);
          limpouAlguma = true;
        }
      }

      if (limpouAlguma) {
        safePusherTrigger('garconnexpress', 'mesas-atualizadas', {}).catch(() => {});
      }
    } catch (cleanErr) {
      console.warn('⚠️ Erro não-bloqueante na limpeza de comandas finalizadas:', cleanErr.message);
    } finally {
      limpandoComandas = false;
    }
  }

  router.get('/', ensureDbInitialized, isAuthenticated, async (req, res) => { 
    try {
      let mesasResult;
      try {
        mesasResult = await query(`
          SELECT m.*,
            p.id as pedido_id,
            CAST(p.created_at AS TEXT) as pedido_created_at,
            COALESCE(p.garcom_id, m.garcom_id) as garcom_id,
            p.status as pedido_status,
            p.solicitou_fechamento as solicitou_fechamento,
            CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_solicitado_em,
            p.fechamento_liberado as fechamento_liberado,
            p.forma_pagamento as forma_pagamento,
            p.transferencia_origem as transferencia_origem,
            ca.codigo as codigo_acesso,
            CAST(ca.criado_at AS TEXT) as codigo_criado_at,
            (CASE WHEN p.id IS NOT NULL AND (SELECT COUNT(pi.id) FROM pedido_itens pi WHERE pi.pedido_id = p.id AND pi.status = 'pronto') > 0 THEN 1 ELSE 0 END) as tem_itens_prontos,
            (CASE WHEN p.id IS NOT NULL AND (SELECT COUNT(pi.id) FROM pedido_itens pi WHERE pi.pedido_id = p.id AND pi.status IN ('pendente', 'pronto')) > 0 THEN 1 ELSE 0 END) as tem_itens_pendentes,
            (CASE WHEN m.status != 'livre' AND (SELECT COUNT(id) FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(m.numero AS TEXT)) AND status = 'rascunho') > 0 THEN 1 ELSE 0 END) as tem_rascunho
          FROM mesas m
          LEFT JOIN (
            SELECT p1.*
            FROM pedidos p1
            INNER JOIN (
              SELECT CAST(mesa_id AS TEXT) as mesa_id_txt, MAX(id) as max_id
              FROM pedidos
              WHERE status NOT IN ('entregue', 'cancelado', 'rascunho')
              GROUP BY CAST(mesa_id AS TEXT)
            ) p2 ON p1.id = p2.max_id
          ) p ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
          LEFT JOIN (
            SELECT ca1.*
            FROM codigos_acesso ca1
            INNER JOIN (
              SELECT CAST(mesa_id AS TEXT) as mesa_id_txt, MAX(id) as max_id
              FROM codigos_acesso
              WHERE status = 'ativo'
              GROUP BY CAST(mesa_id AS TEXT)
            ) ca2 ON ca1.id = ca2.max_id
          ) ca ON (CAST(ca.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(ca.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
        `); 
      } catch (errCol) {
        mesasResult = await query(`
          SELECT m.*,
            p.id as pedido_id,
            CAST(p.created_at AS TEXT) as pedido_created_at,
            COALESCE(p.garcom_id, m.garcom_id) as garcom_id,
            p.status as pedido_status,
            p.solicitou_fechamento as solicitou_fechamento,
            CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_solicitado_em,
            p.fechamento_liberado as fechamento_liberado,
            p.forma_pagamento as forma_pagamento,
            ca.codigo as codigo_acesso,
            CAST(ca.criado_at AS TEXT) as codigo_criado_at,
            (CASE WHEN p.id IS NOT NULL AND (SELECT COUNT(pi.id) FROM pedido_itens pi WHERE pi.pedido_id = p.id AND pi.status = 'pronto') > 0 THEN 1 ELSE 0 END) as tem_itens_prontos,
            (CASE WHEN p.id IS NOT NULL AND (SELECT COUNT(pi.id) FROM pedido_itens pi WHERE pi.pedido_id = p.id AND pi.status IN ('pendente', 'pronto')) > 0 THEN 1 ELSE 0 END) as tem_itens_pendentes,
            (CASE WHEN m.status != 'livre' AND (SELECT COUNT(id) FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(m.numero AS TEXT)) AND status = 'rascunho') > 0 THEN 1 ELSE 0 END) as tem_rascunho
          FROM mesas m
          LEFT JOIN (
            SELECT p1.*
            FROM pedidos p1
            INNER JOIN (
              SELECT CAST(mesa_id AS TEXT) as mesa_id_txt, MAX(id) as max_id
              FROM pedidos
              WHERE status NOT IN ('entregue', 'cancelado', 'rascunho')
              GROUP BY CAST(mesa_id AS TEXT)
            ) p2 ON p1.id = p2.max_id
          ) p ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
          LEFT JOIN (
            SELECT ca1.*
            FROM codigos_acesso ca1
            INNER JOIN (
              SELECT CAST(mesa_id AS TEXT) as mesa_id_txt, MAX(id) as max_id
              FROM codigos_acesso
              WHERE status = 'ativo'
              GROUP BY CAST(mesa_id AS TEXT)
            ) ca2 ON ca1.id = ca2.max_id
          ) ca ON (CAST(ca.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(ca.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
        `); 
      } 

      const criarSetoresVazios = () => ({
        cozinha: { pendentes: 0, prontos: 0, created_at: null },
        churrasco: { pendentes: 0, prontos: 0, created_at: null },
        bar: { pendentes: 0, prontos: 0, created_at: null }
      });

      const mesasRows = (mesasResult.rows || []).map(m => {
        const numTrim = String(m.numero || '').trim();
        if (/^\d+$/.test(numTrim) && m.tipo !== 'comanda' && m.tipo !== 'balcao' && !numTrim.toLowerCase().startsWith('comanda')) {
          m.is_comanda = 0;
          if (!m.tipo || m.tipo === '') m.tipo = 'mesa';
        }
        if (m.pedido_created_at) {
          m.pedido_created_at = normalizarDataIsoUtc(m.pedido_created_at) || m.pedido_created_at;
        }
        if (m.fechamento_solicitado_em) {
          m.fechamento_solicitado_em = normalizarDataIsoUtc(m.fechamento_solicitado_em) || m.fechamento_solicitado_em;
        }
        if (m.codigo_criado_at) {
          m.codigo_criado_at = normalizarDataIsoUtc(m.codigo_criado_at) || m.codigo_criado_at;
        }
        m.tem_itens_churrasco = 0;
        m.tem_itens_cozinha = 0;
        m.tem_itens_bar = 0;
        m.setores = criarSetoresVazios();
        return m;
      });

      // Enriquecimento seguro por setor (churrasco / cozinha / bar) seguindo regras oficiais do Admin
      try {
        const activePedidoIds = [...new Set(
          mesasRows
            .filter(m => m.pedido_id && m.tem_itens_pendentes)
            .map(m => m.pedido_id)
        )];

        if (activePedidoIds.length > 0) {
          const placeholders = activePedidoIds.map(() => '?').join(',');
          const [configSetores, itensRes] = await Promise.all([
            carregarConfigSetores(query),
            query(`
              SELECT pi.pedido_id, pi.status, CAST(pi.created_at AS TEXT) as created_at, m.categoria, m.enviar_cozinha, m.enviar_churrasco
              FROM pedido_itens pi
              LEFT JOIN menu m ON pi.menu_id = m.id
              WHERE pi.pedido_id IN (${placeholders}) AND LOWER(COALESCE(pi.status, 'pendente')) IN ('pendente', 'pronto')
            `, activePedidoIds).catch(() => query(`
              SELECT pi.pedido_id, pi.status, m.categoria, m.enviar_cozinha, m.enviar_churrasco
              FROM pedido_itens pi
              LEFT JOIN menu m ON pi.menu_id = m.id
              WHERE pi.pedido_id IN (${placeholders}) AND LOWER(COALESCE(pi.status, 'pendente')) IN ('pendente', 'pronto')
            `, activePedidoIds))
          ]);

          const itensPorPedido = new Map();
          for (const item of (itensRes.rows || [])) {
            const key = String(item.pedido_id);
            if (!itensPorPedido.has(key)) itensPorPedido.set(key, []);
            itensPorPedido.get(key).push(item);
          }

          for (const m of mesasRows) {
            if (!m.pedido_id) continue;
            const itensPedido = itensPorPedido.get(String(m.pedido_id));
            if (!itensPedido || itensPedido.length === 0) continue;

            const resumo = resumirSetoresItens(itensPedido, configSetores, m.pedido_created_at);
            m.tem_itens_churrasco = resumo.tem_itens_churrasco;
            m.tem_itens_cozinha = resumo.tem_itens_cozinha;
            m.tem_itens_bar = resumo.tem_itens_bar;
            m.setores = resumo.setores;
          }
        }
      } catch (errEnrich) {
        console.warn('⚠️ Erro ao enriquecer setores em /api/mesas:', errEnrich.message);
      }

      mesasRows.sort((a, b) => {
        const numA = parseInt(a.numero);
        const numB = parseInt(b.numero);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return String(a.numero || '').localeCompare(String(b.numero || ''));
      });

      // Reutiliza as linhas já lidas de mesas para limpar eventuais comandas órfãs sem query redundante
      limparComandasOrfasEmBackground(mesasResult.rows || []).catch(() => {});

      return sendJsonWithEtag(req, res, mesasRows, { cacheControl: 'private, no-cache' });
    } catch (error) { 
      console.error('❌ ERRO EM GET /api/mesas:', error);
      res.status(500).json({ error: error.message }); 
    }
  });

  return router;
};
