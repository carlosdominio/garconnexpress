const express = require('express');
const {
  getCachedSistemaConfig,
  invalidateSistemaConfigCache
} = require('../utils/cache');

module.exports = (ctx) => {
  const {
    query,
    ensureDbInitialized,
    isAuthenticated,
    isAdmin,
    safePusherTrigger,
    isPostgres
  } = ctx;

  const router = express.Router();
  const telemetriaCooldown = new Map();
  const TELEMETRIA_TTL_MS = 60 * 1000;
  const TELEMETRIA_MAX_ENTRIES = 200;

  // Helper para buscar a chave da Groq (.env ou banco)
  async function obterChaveGroq() {
    if (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim() !== '') {
      return process.env.GROQ_API_KEY.trim();
    }
    try {
      const val = await getCachedSistemaConfig(query, 'groq_api_key', 120);
      if (val && typeof val === 'string' && val.trim() !== '') {
        return val.trim();
      }
    } catch (e) {}
    return null;
  }

  // Helper de Diagnóstico Inteligente via Groq
  async function diagnosticarComGroq(modulo, gravidade, mensagem, detalhes) {
    const apiKey = await obterChaveGroq();
    if (!apiKey) {
      return diagnosticoRegraEspecialista(modulo, mensagem, detalhes);
    }

    const systemPrompt = `Você é o Sentinel AI, robô de monitoramento e autodiagnóstico inteligente do sistema GarçomExpress (restaurante, bar e delivery).
O sistema é composto por:
- Painel Admin (fechamento de conta, caixa, transferências, gestão de estoque e impressora Elgin i7).
- App do Garçom (abertura de mesas, adição de itens, confirmação de pratos entregues, solicitação de conta).
- Cozinha & Churrasqueira (filas de preparação em tempo real com cronômetro de atraso).
- Cardápio Digital QR Code (pedidos por comanda/mesa).
- Banco de Dados PostgreSQL/SQLite e WebSocket Pusher.

Analise o erro reportado e responda OBRIGATORIAMENTE em português brasileiro de forma direta e concisa (máximo de 3 frases curtas):
1. O que provavelmente causou o erro em termos práticos do restaurante.
2. Se houve algum impacto nas vendas/mesas.
3. Ação recomendada para o administrador.
Não use termos prolixos. Seja um especialista técnico objetivo.`;

    const userPrompt = `INCIDENTE DETECTADO:
Módulo: ${modulo}
Gravidade: ${gravidade}
Erro: ${mensagem}
Detalhes Adicionais: ${detalhes || 'Nenhum'}`;

    const modelosParaTentar = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile'];
    
    for (const model of modelosParaTentar) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            temperature: 0.3,
            max_tokens: 200
          })
        });

        if (response.ok) {
          const data = await response.json();
          const respostaIA = data.choices?.[0]?.message?.content?.trim();
          if (respostaIA) return respostaIA;
        } else {
          const errText = await response.text();
          console.warn(`🛡️ [Sentinel AI] Falha no modelo ${model}:`, response.status, errText);
        }
      } catch (err) {
        console.warn(`🛡️ [Sentinel AI] Exceção com modelo ${model}:`, err.message);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    return diagnosticoRegraEspecialista(modulo, mensagem, detalhes);
  }

  // Motor Especialista Fallback (caso a Groq esteja sem chave ou sem internet)
  function diagnosticoRegraEspecialista(modulo, msg, detalhes) {
    const texto = `${msg} ${detalhes || ''}`.toLowerCase();
    if (texto.includes('does not exist') || texto.includes('no such column')) {
      return 'Inconsistência de esquema no banco de dados. Uma coluna necessária não foi encontrada nas migrações atuais.';
    }
    if (texto.includes('mesa_ocupada') || texto.includes('fechando')) {
      return 'Tentativa de lançamento ou alteração em uma mesa que já está em processo de fechamento de conta pelo caixa.';
    }
    if (texto.includes('timeout') || texto.includes('econnrefused')) {
      return 'Instabilidade passageira de conexão de rede ou lentidão na resposta do banco de dados/API.';
    }
    if (texto.includes('caixa fechado')) {
      return 'Operação bloqueada preventivamente porque o caixa do dia ainda não foi aberto pelo administrador.';
    }
    if (texto.includes('estoque') || texto.includes('insuficiente')) {
      return 'Tentativa de lançamento de produto cuja quantidade excede o estoque disponível ou os insumos da ficha técnica.';
    }
    return `Ocorrência registrada no módulo ${modulo}. O fluxo de dados foi protegido preventivamente pelo sistema.`;
  }

  // Função central para registrar incidentes no Sentinel
  async function registrarIncidente({ modulo, gravidade = 'atencao', mensagem, detalhes = null, diagnosticoPreComputado = null }) {
    try {
      const diagnostico = diagnosticoPreComputado || await diagnosticarComGroq(modulo, gravidade, mensagem, detalhes);
      const res = await query(
        `INSERT INTO sentinel_logs (modulo, gravidade, mensagem, detalhes, diagnostico_ia) VALUES (?, ?, ?, ?, ?) RETURNING id, created_at`,
        [modulo, gravidade, mensagem, detalhes, diagnostico]
      ).catch(async () => {
        // Fallback SQLite caso não suporte RETURNING
        await query(
          `INSERT INTO sentinel_logs (modulo, gravidade, mensagem, detalhes, diagnostico_ia) VALUES (?, ?, ?, ?, ?)`,
          [modulo, gravidade, mensagem, detalhes, diagnostico]
        );
        return { rows: [{ id: Date.now(), created_at: new Date().toISOString() }] };
      });

      const novoLog = {
        id: res.rows[0]?.id || Date.now(),
        created_at: res.rows[0]?.created_at || new Date().toISOString(),
        modulo,
        gravidade,
        mensagem,
        detalhes,
        diagnostico_ia: diagnostico
      };

      // Notifica em tempo real a aba de Monitoramento aberta no painel Admin
      safePusherTrigger('garconnexpress', 'sentinel-novo-log', novoLog).catch(() => {});
      return novoLog;
    } catch (err) {
      console.error('🛡️ [Sentinel AI] Erro ao gravar log de incidente:', err.message);
      return null;
    }
  }

  // 1. GET /api/sentinel/status - Métricas de Saúde do Sistema
  router.get('/status', ensureDbInitialized, isAdmin, async (req, res) => {
    try {
      const inicioDb = Date.now();
      await query('SELECT 1');
      const latenciaDb = Date.now() - inicioDb;

      const mem = process.memoryUsage();
      const memoriaRssMb = Math.round(mem.rss / 1024 / 1024);
      const memoriaHeapMb = Math.round(mem.heapUsed / 1024 / 1024);

      const uptimeSegundos = Math.floor(process.uptime());
      const horas = Math.floor(uptimeSegundos / 3600);
      const minutos = Math.floor((uptimeSegundos % 3600) / 60);
      const uptimeFormatado = `${horas}h ${minutos}m`;

      const pedidosAtivosRes = await query("SELECT count(*) as total FROM pedidos WHERE status NOT IN ('entregue', 'cancelado', 'rascunho')").catch(() => ({ rows: [{ total: 0 }] }));
      const totalPedidosAtivos = parseInt(pedidosAtivosRes.rows[0]?.total || 0, 10);

      const logsHojeRes = await query("SELECT count(*) as total FROM sentinel_logs WHERE created_at >= CURRENT_DATE").catch(() => ({ rows: [{ total: 0 }] }));
      const incidentesHoje = parseInt(logsHojeRes.rows[0]?.total || 0, 10);

      const chaveGroq = await obterChaveGroq();

      let nivelSaude = 'operacional';
      let mensagemSaude = 'Todos os sistemas operando normalmente com 100% de estabilidade.';
      if (latenciaDb > 400) {
        nivelSaude = 'atencao';
        mensagemSaude = `Latência do banco elevada (${latenciaDb}ms).`;
      }

      res.json({
        saude: nivelSaude,
        mensagem_saude: mensagemSaude,
        latencia_db_ms: latenciaDb,
        uptime_segundos: uptimeSegundos,
        uptime_formatado: uptimeFormatado,
        memoria_rss_mb: memoriaRssMb,
        memoria_heap_mb: memoriaHeapMb,
        pedidos_ativos: totalPedidosAtivos,
        incidentes_hoje: incidentesHoje,
        groq_ativo: Boolean(chaveGroq),
        node_version: process.version,
        banco_tipo: isPostgres ? 'PostgreSQL (Produção)' : 'SQLite Local'
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 2. GET /api/sentinel/logs - Lista dos últimos incidentes analisados
  router.get('/logs', ensureDbInitialized, isAdmin, async (req, res) => {
    try {
      const result = await query("SELECT * FROM sentinel_logs ORDER BY id DESC LIMIT 50");
      res.json(result.rows || []);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 3. POST /api/sentinel/testar-ia - Teste de Diagnóstico em Tempo Real
  router.post('/testar-ia', ensureDbInitialized, isAdmin, async (req, res) => {
    try {
      const chaveGroq = await obterChaveGroq();
      const modulo = 'PAINEL_ADMIN';
      const gravidade = 'info';
      const mensagem = 'Simulação de Diagnóstico Sentinel AI disparada pelo Administrador';
      const detalhes = 'Verificando integridade das respostas do modelo Groq LLM com regras operacionais do restaurante.';

      const diagnostico = await diagnosticarComGroq(modulo, gravidade, mensagem, detalhes);

      const logCriado = await registrarIncidente({
        modulo,
        gravidade,
        mensagem,
        detalhes,
        diagnosticoPreComputado: diagnostico
      });

      res.json({
        success: true,
        usou_groq: Boolean(chaveGroq),
        modelo: chaveGroq ? 'Groq AI (Qwen / GPT-OSS)' : 'Motor Especialista Local (Fallback)',
        diagnostico,
        log: logCriado
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 4. POST /api/sentinel/salvar-chave-groq - Configura a chave no painel
  router.post('/salvar-chave-groq', ensureDbInitialized, isAdmin, async (req, res) => {
    const { chave } = req.body;
    try {
      const valChave = (chave || '').trim();
      if (isPostgres) {
        await query(
          "INSERT INTO sistema_config (chave, valor) VALUES ('groq_api_key', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor",
          [valChave]
        );
      } else {
        await query(
          "INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('groq_api_key', ?)",
          [valChave]
        );
      }
      invalidateSistemaConfigCache('groq_api_key');
      res.json({ success: true, configurado: Boolean(valChave) });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 5. POST /api/sentinel/limpar-logs - Limpa o histórico de incidentes
  router.post('/limpar-logs', ensureDbInitialized, isAdmin, async (req, res) => {
    try {
      await query("DELETE FROM sentinel_logs");
      safePusherTrigger('garconnexpress', 'sentinel-logs-limpos', {}).catch(() => {});
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 6. POST /api/sentinel/telemetria - Receptor de falhas de clientes web (requer autenticação de equipe/admin)
  router.post('/telemetria', isAuthenticated, async (req, res) => {
    const body = req.body || {};
    const modulo = String(body.modulo || 'FRONTEND').slice(0, 50);
    const mensagem = body.mensagem ? String(body.mensagem).slice(0, 500) : '';
    const detalhes = body.detalhes ? String(body.detalhes).slice(0, 2000) : null;
    const gravidade = ['info', 'atencao', 'critico'].includes(String(body.gravidade || '').toLowerCase())
      ? String(body.gravidade).toLowerCase()
      : 'atencao';
    if (!mensagem) return res.status(400).json({ error: 'Mensagem obrigatória' });
    try {
      const agora = Date.now();
      const dedupKey = `${modulo}:${mensagem}`;
      const expiraEm = telemetriaCooldown.get(dedupKey);
      if (expiraEm && expiraEm > agora) {
        return res.json({ success: true, deduplicated: true });
      }
      if (telemetriaCooldown.size >= TELEMETRIA_MAX_ENTRIES) {
        for (const [k, exp] of telemetriaCooldown.entries()) {
          if (exp <= agora || telemetriaCooldown.size >= TELEMETRIA_MAX_ENTRIES) {
            telemetriaCooldown.delete(k);
          }
          if (telemetriaCooldown.size < TELEMETRIA_MAX_ENTRIES) break;
        }
      }
      telemetriaCooldown.set(dedupKey, agora + TELEMETRIA_TTL_MS);

      const log = await registrarIncidente({ modulo, gravidade, mensagem, detalhes });
      res.json({ success: true, log_id: log?.id });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // 7. Batimento Cardíaco (Heartbeat) autônomo 24h a cada 5 minutos
  // Em servidores persistentes (Render, VPS, Railway), roda em segundo plano.
  // Na Vercel (serverless efêmero), as lambdas congelam e o teste roda sob demanda.
  if (!process.env.VERCEL) {
    const heartbeatInterval = setInterval(async () => {
      try {
        const inicio = Date.now();
        await query('SELECT 1');
        const latencia = Date.now() - inicio;

        // Se a latência for entre 2.000ms e 45.000ms, é uma lentidão real de rede/banco
        if (latencia > 2000 && latencia < 60000) {
          await registrarIncidente({
            modulo: 'BANCO_DADOS',
            gravidade: 'atencao',
            mensagem: `Lentidão elevada no Banco de Dados: latência de ${latencia}ms`,
            detalhes: `Limite esperado < 500ms. Verifique a carga do banco de dados na hospedagem.`
          });
        }

        const mem = process.memoryUsage();
        const memMb = Math.round(mem.rss / 1024 / 1024);
        if (memMb > 480) {
          await registrarIncidente({
            modulo: 'SERVIDOR_MEMORIA',
            gravidade: 'critico',
            mensagem: `Alto consumo de memória RAM detectado: ${memMb}MB`,
            detalhes: `Limite de segurança de 480MB excedido. Monitorar risco de reinício pelo container.`
          });
        }
      } catch (e) {
        registrarIncidente({
          modulo: 'BANCO_DADOS',
          gravidade: 'critico',
          mensagem: `Falha na verificação de batimento cardíaco (Heartbeat): ${e.message}`,
          detalhes: 'O banco de dados não respondeu ao teste de pulso periódico.'
        }).catch(() => {});
      }
    }, 5 * 60 * 1000);
    if (heartbeatInterval.unref) heartbeatInterval.unref();
  }

  router.registrarIncidente = registrarIncidente;
  return router;
};
