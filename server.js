const express = require('express');
const helmet = require('helmet');
const dns = require('dns');
// Força Node.js a priorizar IPv4 para evitar timeouts na Vercel ao conectar com o Supabase (que expõe dual-stack IPv4/IPv6)
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}
// v1.0.1 - Deploy forçado para ativação do menu bot
const path = require('path');
// Carregamento condicional do SQLite para evitar erros no Vercel
let Database = null;
try {
  Database = require('better-sqlite3');
} catch (e) {
  console.log("⚠️ SQLite não carregado (provavelmente ambiente Vercel/Postgres)");
}
const { Pool } = require('pg');
const Pusher = require('pusher');
const bcrypt = require('bcrypt');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const ioClient = require('socket.io-client');
const webpush = require('web-push');
const admin = require('firebase-admin');
const {
  carregarConfigSetores,
  isItemParaCozinha: isItemParaCozinhaComConfig,
  isItemParaChurrasco: isItemParaChurrascoComConfig,
  normalizarDataIsoUtc,
  normalizarTimestampsItens,
  pickMinIsoTimestamp,
  pickMaxIsoTimestamp,
  mapearCreatedAtParaReinsercao,
  isRegistroFuncionario,
  getWherePedidosSetorSql
} = require('./utils/setores');
const {
  resolverIdentificadoresSubscribe,
  verificarDisponibilidadeCadastroSubscribe,
  fetchPushSubscriptionsWithStatus,
  isPushSubscriptionElegivel,
  removerPushSubscriptionsUsuario,
  expandAppTypes
} = require('./utils/pushEligibility');
const {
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
} = require('./utils/cache');

// Configuração de ambiente
dotenv.config({ path: path.join(__dirname, '.env') });

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('\n❌ ERRO FATAL DE SEGURANÇA: A variável de ambiente JWT_SECRET não está definida!');
  process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV !== 'production' ? 'seusegredomuitolouco123' : null);
if (!JWT_SECRET) {
  console.error('\n❌ ERRO FATAL: JWT_SECRET é obrigatório!');
  process.exit(1);
}
const BOT_SECRET = process.env.BOT_SECRET || process.env.JWT_SECRET || (process.env.NODE_ENV !== 'production' ? 'seusegredomuitolouco123' : null);
if (!BOT_SECRET) {
  console.error('\n❌ ERRO FATAL: BOT_SECRET ou JWT_SECRET é obrigatório!');
  process.exit(1);
}

// --- Configuração VAPID (Web Push - Navegador) ---
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.warn("⚠️ AVISO: VAPID keys para Web Push ausentes nas variáveis de ambiente!");
} else {
  webpush.setVapidDetails(
    'mailto:contato@garconnexpress.com',
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
}

// --- Configuração Firebase Admin (App Nativo Android/iOS) ---
try {
  // Inicializa App Padrão (Garçom)
  if (admin.apps.length === 0) {
    let serviceAccount;
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      console.log('📦 Firebase Admin (Garçom) inicializado via Variável de Ambiente.');
    } else {
      try {
        serviceAccount = require('./firebase-adminsdk.json');
        console.log('📦 Firebase Admin (Garçom) inicializado via Arquivo Local.');
      } catch (e) {
        console.log('⚠️ Arquivo firebase-adminsdk.json não encontrado.');
      }
    }

    if (serviceAccount) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
      });
      console.log('✅ Firebase Admin (Garçom) pronto.');
    }
  }

  // Inicializa App Secundário (Motoboy) se houver configuração
  const hasMotoboyApp = admin.apps.find(app => app.name === 'motoboy');


  if (!hasMotoboyApp) {
    let serviceAccountMotoboy;
    if (process.env.FIREBASE_SERVICE_ACCOUNT_MOTOBOY) {
      serviceAccountMotoboy = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_MOTOBOY);
      console.log('✅ Firebase Admin (Motoboy) inicializado via Variável de Ambiente.');
    } else {
      try {
        serviceAccountMotoboy = require('./firebase-adminsdk-motoboy.json');
        console.log('✅ Firebase Admin (Motoboy) inicializado via Arquivo Local.');
      } catch (e) {
        console.log('⚠️ Arquivo firebase-adminsdk-motoboy.json não encontrado.');
      }
    }

    if (serviceAccountMotoboy) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccountMotoboy)
      }, 'motoboy');
      console.log('✅ Firebase Admin (Motoboy) pronto.');
    }
  }

  // Inicializa App Terciário (Cozinha) se houver configuração
  const hasCozinhaApp = admin.apps.find(app => app.name === 'cozinha');
  if (!hasCozinhaApp) {
    let serviceAccountCozinha;
    if (process.env.FIREBASE_SERVICE_ACCOUNT_COZINHA) {
      serviceAccountCozinha = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_COZINHA);
      console.log('✅ Firebase Admin (Cozinha) inicializado via Variável de Ambiente.');
    } else {
      try {
        serviceAccountCozinha = require('./firebase-adminsdk-cozinha.json');
        console.log('✅ Firebase Admin (Cozinha) inicializado via Arquivo Local.');
      } catch (e) {
        console.log('⚠️ Arquivo firebase-adminsdk-cozinha.json não encontrado.');
      }
    }

    if (serviceAccountCozinha) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccountCozinha)
      }, 'cozinha');
      console.log('✅ Firebase Admin (Cozinha) pronto.');
    }
  }

  // Inicializa App Quartenário (Churrasqueiro) se houver configuração
  const hasChurrasqueiroApp = admin.apps.find(app => app.name === 'churrasqueiro');
  if (!hasChurrasqueiroApp) {
    let serviceAccountChurrasqueiro;
    if (process.env.FIREBASE_SERVICE_ACCOUNT_CHURRASQUEIRO) {
      serviceAccountChurrasqueiro = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_CHURRASQUEIRO);
      console.log('✅ Firebase Admin (Churrasqueiro) inicializado via Variável de Ambiente.');
    } else {
      try {
        serviceAccountChurrasqueiro = require('./firebase-adminsdk-churrasqueiro.json');
        console.log('✅ Firebase Admin (Churrasqueiro) inicializado via Arquivo Local.');
      } catch (e) {
        console.log('⚠️ Arquivo firebase-adminsdk-churrasqueiro.json não encontrado.');
      }
    }

    if (serviceAccountChurrasqueiro) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccountChurrasqueiro)
      }, 'churrasqueiro');
      console.log('✅ Firebase Admin (Churrasqueiro) pronto.');
    }
  }
} catch (error) {
  console.log('⚠️ Erro ao configurar Firebase Admin SDK:', error.message);
}

const app = express();
app.set('trust proxy', 1); // Necessário para Rate Limit funcionar no Vercel/Render

// Adiciona headers de segurança (desativando algumas políticas estritas para evitar quebra de imagens e recursos externos)
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: false
}));

// --- CORREÇÃO DE ERRO LOCAL (VERCEL ANALYTICS MOCK) ---
// Impede erro 404 e erro de MIME Type no console do navegador rodando localmente
app.use('/_vercel', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript');
    res.send('// Mock local do Vercel Analytics para evitar erro no console');
});

// Middleware manual para garantir que OPTIONS responda sempre com sucesso e headers corretos
app.use((req, res, next) => {
  const allowedOrigins = new Set([
    'https://garconnexpress.vercel.app',
    'http://localhost:3000',
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
    'http://10.0.2.2'
  ]);
  const origin = req.headers.origin;
  
  if (origin && (allowedOrigins.has(origin) || /^https?:\/\/localhost(:\d+)?$/.test(origin) || origin.startsWith('capacitor://'))) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
  } else if (!origin) {
    // Para requisições server-to-server ou app nativo antigo sem Origin header
    res.header('Access-Control-Allow-Origin', '*');
  }
  // Se for origin desconhecido, não refletimos nem liberamos credentials

  res.header('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Content-Length, X-Requested-With, Accept, Origin');
  
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json());

// Ativa a compressão GZIP para todas as respostas HTTP
const compression = require('compression');
app.use(compression());

// Middleware de Sanitização (Anti-XSS) - Protege o banco contra injeção de HTML em requisições de mutação (POST/PUT/PATCH)
const sanitizeHtml = require('sanitize-html');
const sanitizePayload = (obj) => {
  if (!obj || typeof obj !== 'object' || Buffer.isBuffer(obj)) return;
  for (let key in obj) {
    if (typeof obj[key] === 'string') {
      obj[key] = sanitizeHtml(obj[key], { allowedTags: [], allowedAttributes: {} });
    } else if (typeof obj[key] === 'object' && obj[key] !== null && !Buffer.isBuffer(obj[key])) {
      sanitizePayload(obj[key]);
    }
  }
};
app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    sanitizePayload(req.body);
  }
  next();
});
app.use(cookieParser());

// Log global de todas as requisições (habilitado apenas com DEBUG_HTTP_LOGS=true para reduzir ingestão de logs)
app.use((req, res, next) => {
  if (process.env.DEBUG_HTTP_LOGS === 'true') {
    console.log(`📡 [${new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}] ${req.method} ${req.url} - Origin: ${req.headers.origin}`);
  }
  next();
});

// Responde imediatamente a qualquer requisição interna da plataforma Vercel (Speed Insights, Analytics) sem travar
app.all('/_vercel/*', (req, res) => res.status(204).end());

// Garante que o banco de dados está inicializado para qualquer chamada de API
app.use('/api/', ensureDbInitialized);

// --- CONFIGURAÇÕES DE CARDAPIO E DELIVERY (CONTROLE INDEPENDENTE) ---
app.get('/api/configs/cardapio-status', ensureDbInitialized, async (req, res) => {
  try {
    const val = await getCachedSistemaConfig(query, 'cardapio_aberto', 60);
    const status = val !== null ? val === 'true' : true; // Por padrao é true
    return sendJsonWithEtag(req, res, { cardapio_aberto: status }, {
      cacheControl: 'public, max-age=15, s-maxage=30, stale-while-revalidate=60'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/configs/cardapio-toggle', ensureDbInitialized, isAdmin, async (req, res) => {
  const { enabled } = req.body;
  try {
    const valor = enabled ? 'true' : 'false';
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('cardapio_aberto', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('cardapio_aberto', ?)", [valor]);
    }
    invalidateSistemaConfigCache('cardapio_aberto');
    await safePusherTrigger('garconnexpress', 'cardapio-status-atualizado', { cardapio_aberto: enabled });
    res.json({ success: true, cardapio_aberto: enabled });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- CONFIGURAÇÃO: LIBERAR MESAS PARA TODOS OS GARÇONS NA FILA ---
app.get('/api/configs/mesas-compartilhadas-status', ensureDbInitialized, async (req, res) => {
  try {
    const val = await getCachedSistemaConfig(query, 'mesas_compartilhadas_garcons', 60);
    const status = val !== null ? val === 'true' : false; // Padrão é false (modo estrito)
    return sendJsonWithEtag(req, res, { mesas_compartilhadas: status }, {
      cacheControl: 'public, max-age=15, s-maxage=30, stale-while-revalidate=60'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/configs/mesas-compartilhadas-toggle', ensureDbInitialized, isAdmin, async (req, res) => {
  const { enabled } = req.body;
  try {
    const valor = enabled ? 'true' : 'false';
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('mesas_compartilhadas_garcons', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('mesas_compartilhadas_garcons', ?)", [valor]);
    }
    invalidateSistemaConfigCache('mesas_compartilhadas_garcons');
    await safePusherTrigger('garconnexpress', 'config-mesas-compartilhadas-atualizada', { mesas_compartilhadas: !!enabled });
    res.json({ success: true, mesas_compartilhadas: !!enabled });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- AGENDAMENTO AUTOMÁTICO DO CARDÁPIO ---
app.get('/api/configs/cardapio-horarios', ensureDbInitialized, async (req, res) => {
  try {
    const cfg = await getCachedSistemaConfigMap(
      query,
      'cardapio_horarios',
      "SELECT chave, valor FROM sistema_config WHERE chave IN ('cardapio_auto', 'cardapio_hora_abrir', 'cardapio_hora_fechar')",
      [],
      60
    );
    return sendJsonWithEtag(req, res, {
      cardapio_auto: cfg.cardapio_auto === 'true',
      hora_abrir: cfg.cardapio_hora_abrir || '',
      hora_fechar: cfg.cardapio_hora_fechar || ''
    }, { cacheControl: 'private, no-cache' });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/configs/cardapio-horarios', ensureDbInitialized, isAdmin, async (req, res) => {
  const { auto, hora_abrir, hora_fechar } = req.body;
  try {
    const salvar = async (chv, val) => {
        if (isPostgres) {
            await query("INSERT INTO sistema_config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [chv, val]);
        } else {
            await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [chv, val]);
        }
    };
      
    await salvar('cardapio_auto', auto ? 'true' : 'false');
    await salvar('cardapio_hora_abrir', hora_abrir || '');
    await salvar('cardapio_hora_fechar', hora_fechar || '');
    invalidateSistemaConfigCache('cardapio_auto', 'cardapio_hora_abrir', 'cardapio_hora_fechar');
    
    if(auto) {
       verificarHorarioCardapio(hora_abrir, hora_fechar); 
    }
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

async function verificarHorarioCardapio(hora_abrir, hora_fechar) {
    if (!hora_abrir || !hora_fechar) return;
    
    const agora = new Date();
    const options = { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false };
    const formatter = new Intl.DateTimeFormat('pt-BR', options);
    const timeParts = formatter.formatToParts(agora);
    const hour = timeParts.find(p => p.type === 'hour').value;
    const minute = timeParts.find(p => p.type === 'minute').value;
    const timeString = `${hour}:${minute}`;
    
    let deveEstarAberto = false;
    if (hora_abrir < hora_fechar) {
        deveEstarAberto = timeString >= hora_abrir && timeString < hora_fechar;
    } else {
        deveEstarAberto = timeString >= hora_abrir || timeString < hora_fechar;
    }
    
    const valAtual = await getCachedSistemaConfig(query, 'cardapio_aberto', 60);
    const statusAtual = valAtual !== null ? valAtual === 'true' : true;
    
    if (statusAtual !== deveEstarAberto) {
        const valor = deveEstarAberto ? 'true' : 'false';
        if (isPostgres) {
            await query("INSERT INTO sistema_config (chave, valor) VALUES ('cardapio_aberto', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
        } else {
            await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('cardapio_aberto', ?)", [valor]);
        }
        invalidateSistemaConfigCache('cardapio_aberto');
        
        if (typeof safePusherTrigger !== 'undefined') {
            await safePusherTrigger('garconnexpress', 'cardapio-status-atualizado', { cardapio_aberto: deveEstarAberto });
        }
        console.log(`🤖 Agendamento Cardápio: Alterado para ${deveEstarAberto ? 'ABERTO' : 'FECHADO'} as ${timeString}`);
    }
}

// CRON JOB Roda a cada minuto (Apenas em ambiente local/tradicional, não no Vercel para evitar database timeouts em containers congelados)
if (!process.env.VERCEL) {
  setInterval(async () => {
      // 1. Agendamento do FCM Customizado
      try {
          await checkAndSendScheduledFCM();
      } catch(e) { console.error("Erro interval FCM:", e); }

      // 2. Horário do Cardápio Automático
      try {
          const cfg = await getCachedSistemaConfigMap(
            query,
            'cardapio_horarios',
            "SELECT chave, valor FROM sistema_config WHERE chave IN ('cardapio_auto', 'cardapio_hora_abrir', 'cardapio_hora_fechar')",
            [],
            60
          );
          if (cfg.cardapio_auto !== 'true') return;
          verificarHorarioCardapio(cfg.cardapio_hora_abrir || null, cfg.cardapio_hora_fechar || null);
      } catch(e) { }
  }, 60000);
}


// ENDPOINT PARA VERCEL CRON JOBS
let lastCronCardapioRunMs = 0;
app.get('/api/cron/cardapio', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = req.headers['authorization'];
    const isVercelCron = req.headers['x-vercel-cron'] === '1' || (req.headers['user-agent'] && req.headers['user-agent'].includes('vercel-cron'));

    if (!isVercelCron && (!cronSecret || !authHeader || authHeader !== `Bearer ${cronSecret}`)) {
        return res.status(401).json({ error: 'Unauthorized cron request. CRON_SECRET or Vercel Cron header must be provided.' });
    }
    const agoraCron = Date.now();
    if (agoraCron - lastCronCardapioRunMs < 45000) {
        return res.status(200).json({ status: 'debounced' });
    }
    lastCronCardapioRunMs = agoraCron;
    if (typeof botUrlFinal !== 'undefined' && botUrlFinal) {
        const pingUrl = botUrlFinal.endsWith('/') ? `${botUrlFinal}health` : `${botUrlFinal}/health`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        await fetch(pingUrl, { signal: controller.signal }).catch((err) => console.log('⚠️ Ping enviado ao Render (Timeout controlado):', err.message));
        clearTimeout(timeoutId);
    }
    try {
        await checkAndSendScheduledFCM();
        // --- FAXINA AUTOMÁTICA DIÁRIA (RODA APENAS 1 VEZ POR DIA, VERIFICAÇÃO CACHEADA) ---
        const hoje = new Date().toISOString().substring(0, 10);
        const ultimaFaxina = await getCachedSistemaConfig(query, 'ultima_faxina', 3600);
        if (ultimaFaxina !== hoje) {
            console.log('🧹 Registrando Faxina Diária Automática para hoje...', hoje);
            if (isPostgres) {
                await query("INSERT INTO sistema_config (chave, valor) VALUES ('ultima_faxina', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [hoje]);
            } else {
                await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('ultima_faxina', ?)", [hoje]);
            }
            invalidateSistemaConfigCache('ultima_faxina');

            // Executa as queries pesadas em segundo plano sem bloquear a requisição HTTP da Cron
            (async () => {
                try {
                    console.log('🧹 Executando limpeza da Faxina Diária...');
                    await query("UPDATE mesas SET status = 'livre', garcom_id = NULL WHERE garcom_id IS NOT NULL AND garcom_id != 'ADMIN' AND garcom_id != 'QRCODE' AND garcom_id != 'DELIVERY' AND garcom_id NOT IN (SELECT usuario FROM garcons WHERE usuario IS NOT NULL)");
                    await query("UPDATE pedidos SET status = 'cancelado' WHERE status NOT IN ('entregue', 'cancelado', 'servido', 'fechado', 'pago', 'concluido', 'aguardando_fechamento') AND garcom_id IS NOT NULL AND garcom_id != 'ADMIN' AND garcom_id != 'QRCODE' AND garcom_id != 'DELIVERY' AND garcom_id NOT IN (SELECT usuario FROM garcons WHERE usuario IS NOT NULL)");

                    const limite = new Date();
                    limite.setDate(limite.getDate() - 30);
                    const limiteStr = limite.toISOString().replace('T', ' ').substring(0, 19);
                    const statusTerminais = "'entregue', 'cancelado', 'servido', 'fechado', 'pago', 'concluido', 'concluído', 'aguardando_fechamento'";
                    
                    // Deleção paginada de itens do pedido (lotes de 500) para evitar locks de tabela longos
                    let itensDeletados = 1;
                    while (itensDeletados > 0) {
                        const resItens = await query(`
                            DELETE FROM pedido_itens 
                            WHERE id IN (
                                SELECT pi.id FROM pedido_itens pi
                                JOIN pedidos p ON pi.pedido_id = p.id
                                WHERE p.status IN (${statusTerminais}) AND p.created_at < ?
                                LIMIT 500
                            )
                        `, [limiteStr]);
                        itensDeletados = resItens.changes || 0;
                        await new Promise(r => setTimeout(r, 50));
                    }
                    
                    // Deleção paginada de pedidos (lotes de 500)
                    let pedidosDeletados = 1;
                    while (pedidosDeletados > 0) {
                        const resPedidos = await query(`
                            DELETE FROM pedidos 
                            WHERE id IN (
                                SELECT id FROM pedidos 
                                WHERE status IN (${statusTerminais}) AND created_at < ?
                                LIMIT 500
                            )
                        `, [limiteStr]);
                        pedidosDeletados = resPedidos.changes || 0;
                        await new Promise(r => setTimeout(r, 50));
                    }
                    console.log('✅ FAXINA AUTOMATICA CONCLUIDA:', hoje);
                } catch (err) {
                    console.error('❌ Erro na Faxina Diária Automática:', err.message);
                }
            })();
        }
        // --- FIM FAXINA ---

        const cfgHorarios = await getCachedSistemaConfigMap(
          query,
          'cardapio_horarios',
          "SELECT chave, valor FROM sistema_config WHERE chave IN ('cardapio_auto', 'cardapio_hora_abrir', 'cardapio_hora_fechar')",
          [],
          60
        );
        if (cfgHorarios['cardapio_auto'] !== 'true') return res.status(200).json({ status: 'skip' });

        const hora_abrir = cfgHorarios['cardapio_hora_abrir'] || null;
        const hora_fechar = cfgHorarios['cardapio_hora_fechar'] || null;
        
        await verificarHorarioCardapio(hora_abrir, hora_fechar);
        res.status(200).json({ status: 'success' });
    } catch(e) { 
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/configs/delivery-status', ensureDbInitialized, async (req, res) => {
  try {
    const val = await getCachedSistemaConfig(query, 'delivery_aberto', 60);
    const status = val !== null ? val === 'true' : true;
    return sendJsonWithEtag(req, res, { delivery_aberto: status }, {
      cacheControl: 'public, max-age=15, s-maxage=30, stale-while-revalidate=60'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/configs/delivery-toggle', ensureDbInitialized, isAdmin, async (req, res) => {
  const { enabled } = req.body;
  try {
    const valor = enabled ? 'true' : 'false';
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('delivery_aberto', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('delivery_aberto', ?)", [valor]);
    }
    invalidateSistemaConfigCache('delivery_aberto');
    await safePusherTrigger('garconnexpress', 'delivery-status-atualizado', { delivery_aberto: enabled });
    res.json({ success: true, delivery_aberto: enabled });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// INTEGRAÇÃO WHATSAPP (BOT EXTERNO)
const DEFAULT_BOT_URL = 'https://meu-zap-bot.onrender.com/';
const botUrlFinal = process.env.WHATSAPP_BOT_URL || DEFAULT_BOT_URL;

let whatsappSocket = null;
let whatsappRealStatus = 'DESCONECTADO';
const clientesEmAtendimento = new Map(); // Armazena { numero: timestamp } - ESCOPO GLOBAL

if (botUrlFinal) {
  whatsappSocket = ioClient(botUrlFinal, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 10000,
    auth: {
      token: BOT_SECRET
    },
    query: {
      token: BOT_SECRET
    }
  });

  whatsappSocket.on('status', (data) => {
    if (data && data.status) {
      whatsappRealStatus = data.status;
    }
  });

  // Se a conexão via websocket cair, marca como desconectado
  whatsappSocket.on('disconnect', () => {
    whatsappRealStatus = 'DESCONECTADO';
  });

  whatsappSocket.on('new_msg', async (data) => {
    try {
      // O bot emite com campos 'sender' e 'text' (não 'from' e 'body')
      const sender = data?.sender || data?.from;
      const body   = data?.text   || data?.body;
      if (!data || !sender || !body || data.fromMe) return;
      
      const from = sender.split('@')[0].replace(/\D/g, '');
      const msg = body.trim();

      // APENAS VINCULA O CLIENTE AO CACHE, SEM FORÇAR O MODO HUMANO
      // Deixamos o Robô enviar o menu automático primeiro.
      if (msg.includes('🛍️ *NOVO PEDIDO - DELIVERY*') || msg.includes('🛵 DELIVERY')) {
        clientesEmAtendimento.set(from, Date.now() + (4 * 60 * 60 * 1000));
        console.log(`📦 [Server] Pedido detectado para ${from}. Mantendo modo automático do Robô.`);
      }
    } catch (err) {
      console.error('⚠️ Erro ao sincronizar status do WhatsApp:', err.message);
    }
  });
}

app.post('/api/whatsapp/webhook', async (req, res) => {
  try {
    const { token, sender, text, fromMe } = req.body;
    if (!token || token !== BOT_SECRET) {
      return res.status(401).json({ error: 'Token inválido ou não autorizado.' });
    }
    if (fromMe) return res.json({ success: true });

    const from = sender ? sender.split('@')[0].replace(/\D/g, '') : '';
    const msg = text ? text.trim() : '';

    if (from && msg) {
      if (msg.includes('🛍️ *NOVO PEDIDO - DELIVERY*') || msg.includes('🛵 DELIVERY')) {
        clientesEmAtendimento.set(from, Date.now() + (4 * 60 * 60 * 1000));
        console.log(`📦 [Webhook] Pedido detectado para ${from}. Mantendo modo automático no cache.`);
      }
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Erro no webhook do WhatsApp:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Cache simples para configurações via node-cache
async function isWhatsAppEnabled() {
  try {
    const val = await getCachedSistemaConfig(query, 'whatsapp_enabled', 60);
    return val === 'true';
  } catch (e) {
    return true; // Default
  }
}

// Aguarda a conexão do socket por até um determinado tempo (essencial para cold starts na Vercel)
async function ensureSocketConnected(timeoutMs = 2500) {
  if (!whatsappSocket) return false;
  if (whatsappSocket.connected) return true;

  return new Promise((resolve) => {
    const onConnect = () => {
      cleanup();
      resolve(true);
    };
    const onError = (err) => {
      console.warn('⚠️ [WhatsApp] Erro de conexão ao tentar conectar via socket:', err.message);
      cleanup();
      resolve(false);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);

    function cleanup() {
      whatsappSocket.off('connect', onConnect);
      whatsappSocket.off('connect_error', onError);
      clearTimeout(timer);
    }

    whatsappSocket.on('connect', onConnect);
    whatsappSocket.on('connect_error', onError);
    whatsappSocket.connect();
  });
}

async function sendWhatsAppMessage(text, targetNumber = null, pedidoId = 9999) {
  console.log(`🔎 [WhatsApp] Tentando disparar notificação: "${text.substring(0, 50)}..."`);
  try {
    if (!await isWhatsAppEnabled()) {
      console.log('🚫 [WhatsApp] Automação desativada nas configurações do sistema');
      return;
    }

    let numbersList = [];
    
    if (targetNumber) {
      numbersList = [targetNumber];
    } else {
      try {
        const valNums = await getCachedSistemaConfig(query, 'whatsapp_notify_numbers', 60);
        if (valNums) {
          numbersList = valNums.split(',').map(n => n.trim()).filter(Boolean);
        }
      } catch (dbErr) {
        console.warn('⚠️ [WhatsApp] Não foi possível buscar número no banco:', dbErr.message);
      }

      // Fallback: variável de ambiente ou número hardcoded
      if (numbersList.length === 0) {
        const fallback = process.env.WHATSAPP_NOTIFY_NUMBER || '558293157048';
        numbersList = [fallback];
        console.log(`⚠️ [WhatsApp] Usando número fallback: ${fallback}`);
      }
    }

    // Espera até 2.5s para o socket se conectar (essencial em serverless/Vercel)
    const isConnected = await ensureSocketConnected(2500);

    if (isConnected && numbersList.length > 0) {
      // Remove duplicados e limpa os números
      const uniqueNumbers = [...new Set(numbersList.map(n => n.replace(/\D/g, '')))];
      console.log(`🤖 [WhatsApp] Bot CONECTADO via Socket. Enviando para: ${uniqueNumbers.join(', ')}`);

      let webVersion = '4.0.0';
      try {
        const vVal = await getCachedSistemaConfig(query, 'config_web_version', 60);
        if (vVal) webVersion = vVal;
      } catch(e) {}

      // Se for notificação para o contato do admin, inclui o cabeçalho Notificação Painel - V.{versão}
      let msgParaContato = text;
      if (!targetNumber && !text.includes('Notificação Painel')) {
        msgParaContato = `🔔 *Notificação Painel - V.${webVersion}*\n\n${text}`;
      }

      uniqueNumbers.forEach(num => {
        // Renomeia o chat caso seja a primeira vez ou tenha perdido o nome
        const nomeChat = `Notificação Painel - V.${webVersion}`;
        whatsappSocket.emit('rename_chat', { jid: num + '@s.whatsapp.net', name: nomeChat });
        // Fixa a conversa (PIN) no WhatsApp para sempre ficar no topo
        whatsappSocket.emit('pin_chat', { jid: num + '@s.whatsapp.net' });
        // Envia para o bot usando apenas os dígitos (formato que funcionou nos testes)
        whatsappSocket.emit('send_msg', { number: num, text: msgParaContato });
      });

      // AWAIT CRÍTICO PARA VERCEL: Dá 1.5s para o socket enviar os pacotes antes da Vercel congelar a execução
      await new Promise(resolve => setTimeout(resolve, 1500));
      console.log(`✅ [WhatsApp] Pacotes enviados via socket. (Delay de 1.5s concluído)`);
      return true;
    } else {
      console.log('⚠️ [WhatsApp] FALHA NO ENVIO: Bot desconectado ou lista de números vazia.');
      console.log(`   - Socket conectado: ${whatsappSocket ? whatsappSocket.connected : 'null'}`);
      console.log(`   - Números encontrados: ${numbersList.length}`);
      return false;
    }
  } catch (e) {
    console.error('❌ Erro interno ao enviar WhatsApp:', e.message);
    return false;
  }
}



const saltRounds = 10;

const rateLimit = require('express-rate-limit');

// Limitador Global (Anti-DDoS)
const globalLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutos
  max: 3000,
  message: { error: 'Muitas requisições. Tente novamente mais tarde.' }
});
app.use('/api/', globalLimiter);

// Limitador de Login (Anti-Força Bruta)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 30,
  message: { error: 'Muitas tentativas de login incorretas. Conta bloqueada por 15 minutos.' }
});

// Limitador de Pedidos (Anti-Spam Delivery)
const orderLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutos
  max: 50, // Limite de 5 pedidos a cada 10 min
  skip: (req) => {
    // Pula o rate limit se for garçom, admin ou cliente validado (QR Code)
    const token = req.cookies.admin_token || req.cookies.garcom_token || req.cookies.token || (req.headers.authorization && req.headers.authorization.split(' ')[1]);
    if (token) {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            return true; // Se tem token válido, permite
        } catch (e) {
            return false;
        }
    }
    return false;
  },
  message: { error: 'Limite de pedidos excedido. Tente novamente em breve.' }
});

// Limitador de Status (Anti-Race Condition para Cozinha/Garçom/Motoboy)
const statusLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minuto
  max: 60, // Limite de 60 alterações por minuto por IP
  message: { error: 'Calma! Muitas atualizações de status. Aguarde um instante.' }
});



// INICIALIZAÇÃO DO PUSHER (Credenciais via Variáveis de Ambiente)
const pusherConfig = {
  appId: (process.env.PUSHER_APP_ID || "").trim(),
  key: (process.env.PUSHER_APP_KEY || "").trim(),
  secret: (process.env.PUSHER_APP_SECRET || "").trim(),
  cluster: (process.env.PUSHER_CLUSTER || "sa1").trim(),
  useTLS: true
};

let pusher = new Pusher(pusherConfig);
if (!process.env.PUSHER_APP_KEY || !process.env.PUSHER_APP_SECRET) {
  console.warn('⚠️ AVISO: Variáveis PUSHER_APP_KEY / PUSHER_APP_SECRET não definidas no ambiente!');
} else {
  console.log('📡 PUSHER CONFIGURADO COM SUCESSO (LOCAL/VERCEL)');
}

const isPostgres = !!process.env.VERCEL || (!!(process.env.DATABASE_URL || process.env.POSTGRES_URL) && (process.env.NODE_ENV === 'production' || process.env.FORCE_POSTGRES_LOCAL === 'true'));
let db;

if (isPostgres) {
    // Configuração OTIMIZADA para Vercel/Neon
    let connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
    
    // Remove sslmode da string para evitar conflito/aviso e deixar o objeto ssl controlar
    if (connectionString) {
      try {
        const url = new URL(connectionString);
        url.searchParams.delete('sslmode');
        connectionString = url.toString();
      } catch (e) {
        // Se falhar o parse, usa como está
      }
    }
    
    db = new Pool({ 
      connectionString,
      ssl: { 
        rejectUnauthorized: false, // Aceita certificados self-signed
        require: true 
      },
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      max: process.env.VERCEL ? 5 : 15, // Limite equilibrado no pooler para reduzir churn de conexões em serverless
      idleTimeoutMillis: process.env.VERCEL ? 15000 : 30000,
      connectionTimeoutMillis: 15000, // Timeout de 15s para garantir resposta do Supabase sob alta demanda
      allowExitOnIdle: process.env.VERCEL ? true : false,
    });
    
    db.on('error', (err) => {
      console.error('⚠️ Erro no Pool do Postgres (recuperável):', err.message);
    });
  } else {
  if (!Database) {
    console.error("❌ ERRO CRÍTICO: SQLite não disponível e Postgres não configurado.");
    process.exit(1);
  }
  db = new Database(path.join(__dirname, 'garconnexpress.db'));
}



/**
 * Converte placeholders '?' em '$1, $2, ...' para o PostgreSQL,
 * preservando '?' dentro de literais de string SQL ('...') e comentários.
 */
function converterPlaceholdersPostgres(text) {
  if (!text || typeof text !== 'string' || !text.includes('?')) return text;
  let i = 1;
  return text.replace(/'(?:''|[^'])*'|--[^\r\n]*|\/\*[\s\S]*?\*\/|\?/g, (match) => {
    return match === '?' ? `$${i++}` : match;
  });
}

async function query(text, params) {
  const executeQuery = async () => {
    if (isPostgres) {
      const pgText = converterPlaceholdersPostgres(text);
      const res = (params && params.length > 0) ? await db.query(pgText, params) : await db.query(pgText);
      return { 
        rows: res.rows || [], 
        changes: res.rowCount || 0, 
        lastInsertRowid: (res.rows && res.rows.length > 0) ? (res.rows[0].id || null) : null 
      };
    } else {
      let safeParams = params || [];
      if (safeParams.length > 0 && /CAST\s*\(\s*\?\s+AS\s+TEXT\s*\)/i.test(text)) {
        safeParams = safeParams.slice();
        let pIdx = 0;
        text.replace(/'(?:''|[^'])*'|\?/g, (m, offset) => {
          if (m !== '?') return m;
          const before = text.slice(Math.max(0, offset - 20), offset);
          const after = text.slice(offset + 1, offset + 20);
          if (/CAST\s*\(\s*$/i.test(before) && /^\s+AS\s+TEXT\s*\)/i.test(after)) {
            if (typeof safeParams[pIdx] === 'number' && Number.isInteger(safeParams[pIdx])) {
              safeParams[pIdx] = String(safeParams[pIdx]);
            }
          }
          pIdx++;
          return m;
        });
      }
      const stmt = db.prepare(text);
      if (text.trim().toUpperCase().startsWith('SELECT') || text.trim().toUpperCase().startsWith('PRAGMA') || text.trim().toUpperCase().includes('RETURNING')) {
        const rows = stmt.all(...safeParams);
        return { 
          rows: rows,
          lastInsertRowid: (rows && rows.length > 0) ? (rows[0].id || null) : null
        };
      } else {
        const info = stmt.run(...safeParams);
        return { changes: info.changes, lastInsertRowid: info.lastInsertRowid };
      }
    }
  };

  try {
    // Para Postgres, usa retry automático SOMENTE em erros transientes de rede/conexão/timeout (nunca em coluna inexistente/sintaxe)
    if (isPostgres) {
      return await retryWithDelay(executeQuery, 3, 500, isTransientPgError);
    } else {
      return await executeQuery();
    }
  } catch (err) {
    if (isTransientPgError(err)) {
      console.error('DATABASE ERROR:', err.message);
    }
    throw err;
  }
}

async function runInTransaction(callback) {
  if (isPostgres) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const txQuery = async (text, params) => {
        const pgText = converterPlaceholdersPostgres(text);
        const res = (params && params.length > 0) ? await client.query(pgText, params) : await client.query(pgText);
        return { 
          rows: res.rows || [], 
          changes: res.rowCount || 0, 
          lastInsertRowid: (res.rows && res.rows.length > 0) ? (res.rows[0].id || null) : null 
        };
      };
      txQuery.query = txQuery;
      txQuery.raw = client.query.bind(client);
      const result = await callback(txQuery);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } else {
    try {
      await query('BEGIN TRANSACTION');
      const txWrapper = async (text, params) => await query(text, params);
      txWrapper.query = txWrapper;
      const result = await callback(txWrapper);
      await query('COMMIT');
      return result;
    } catch (e) {
      await query('ROLLBACK');
      throw e;
    }
  }
}

/**
 * Gera expressão SQL compatível com SQLite/Postgres para substituir imagens Base64
 * por uma URL versionada de proxy (/api/menu/:id/imagem/<len>), evitando tráfego de Egress
 * e sem query strings literais (?) no SQL para compatibilidade segura com PostgreSQL.
 */
function getSqlMenuImagemExpr(colAlias = 'm.imagem', idExpr = 'm.id') {
  return `CASE WHEN ${colAlias} LIKE 'data:%' THEN ('/api/menu/' || CAST(${idExpr} AS TEXT) || '/imagem/' || CAST(LENGTH(${colAlias}) AS TEXT)) ELSE ${colAlias} END`;
}

/**
 * Extrai a origem base (proto://host) da requisição para montar URLs absolutas
 * compatíveis com navegadores e apps nativos Capacitor.
 */
function resolverBaseUrlReq(req) {
  if (!req || typeof req.get !== 'function') return '';
  const forwardedHost = req.get('x-forwarded-host');
  const host = (forwardedHost ? forwardedHost.split(',')[0].trim() : req.get('host')) || '';
  if (!host) return '';
  const forwardedProto = req.get('x-forwarded-proto');
  const proto = (forwardedProto ? forwardedProto.split(',')[0].trim() : req.protocol) || 'https';
  return `${proto}://${host}`;
}

/**
 * Normaliza URLs internas de proxy de imagem (/api/menu/...) para URL absoluta da requisição.
 */
function normalizarUrlImagemMenu(row, req, field = 'imagem') {
  if (!row || typeof row !== 'object') return row;
  const val = row[field];
  if (typeof val === 'string' && val.startsWith('/api/menu/')) {
    const baseUrl = resolverBaseUrlReq(req);
    if (baseUrl) row[field] = baseUrl + val;
  }
  return row;
}

// --- CANAL DE EVENTOS NATIVO LOCAL VIA SSE (OPÇÃO A: ULTRA-RÁPIDO < 50ms) ---
const sseClients = new Set();

function broadcastSSE(channel, event, data) {
  if (sseClients.size === 0) return;
  try {
    const payload = JSON.stringify({ channel, event, data, timestamp: Date.now() });
    const message = `data: ${payload}\n\n`;
    for (const clientRes of sseClients) {
      try {
        clientRes.write(message);
        if (typeof clientRes.flush === 'function') clientRes.flush();
      } catch (err) {
        sseClients.delete(clientRes);
      }
    }
  } catch (err) {
    console.error('Erro ao transmitir SSE:', err);
  }
}

// Keep-alive heartbeat para manter conexões SSE ativas sem fechar por timeout
setInterval(() => {
  if (sseClients.size === 0) return;
  for (const clientRes of sseClients) {
    try {
      clientRes.write(': ping\n\n');
      if (typeof clientRes.flush === 'function') clientRes.flush();
    } catch (err) {
      sseClients.delete(clientRes);
    }
  }
}, 15000);

async function safePusherTrigger(channel, event, data) {
  // Transmissão instantânea via SSE nativo direto da aplicação
  broadcastSSE(channel, event, data);

  if (!pusher) {
    console.log(`⚠️ Pusher não configurado. Ignorando evento: ${event}`);
    return;
  }
  try {
    console.log(`📡 [Pusher] Enviando: Canal=${channel}, Evento=${event}`);
    
    // Calcula previamente se é para a cozinha ou churrasco para injetar no websocket
    let enviaCozinha = false;
    let enviaChurrasco = false;
    let cachedPedidoItensIds = null;
    const getPedidoItensIdsOnce = async (pedidoIdVal, ignoreProntos = false) => {
      if (cachedPedidoItensIds !== null && !ignoreProntos) return cachedPedidoItensIds;
      const statusClause = ignoreProntos ? "('pronto', 'entregue', 'servido', 'cancelado')" : "('entregue', 'servido', 'cancelado')";
      const r = await query(`SELECT menu_id FROM pedido_itens WHERE pedido_id = ? AND LOWER(COALESCE(status, 'pendente')) NOT IN ${statusClause}`, [pedidoIdVal]);
      const ids = (r.rows || []).map(i => i.menu_id);
      if (!ignoreProntos) cachedPedidoItensIds = ids;
      return ids;
    };
    if (event === 'novo-pedido' || event === 'pedido-cancelado' || event === 'status-atualizado') {
      const pId = data.pedido_id || data.id || (data.pedido ? data.pedido.id : null);
      if (pId) {
        if (event === 'novo-pedido' || event === 'status-atualizado') {
          if (data.para_cozinha !== undefined) {
            enviaCozinha = data.para_cozinha;
          } else {
            const itensIds = data.itens ? data.itens.map(i => i.menu_id) : [];
            if (itensIds.length > 0) {
              enviaCozinha = await checkTemItemCozinha(itensIds);
            } else {
              try {
                const ids = await getPedidoItensIdsOnce(pId, false);
                enviaCozinha = await checkTemItemCozinha(ids);
              } catch (e) {
                enviaCozinha = false;
              }
            }
          }
          if (data.para_churrasco !== undefined) {
            enviaChurrasco = data.para_churrasco;
          } else {
            const itensIds = data.itens ? data.itens.map(i => i.menu_id) : [];
            if (itensIds.length > 0) {
              enviaChurrasco = await checkTemItemChurrasco(itensIds);
            } else {
              try {
                const ids = await getPedidoItensIdsOnce(pId, false);
                enviaChurrasco = await checkTemItemChurrasco(ids);
              } catch (e) {
                enviaChurrasco = false;
              }
            }
          }
        } else if (event === 'pedido-cancelado') {
          if (data.para_cozinha !== undefined && data.para_churrasco !== undefined) {
            enviaCozinha = Boolean(data.para_cozinha);
            enviaChurrasco = Boolean(data.para_churrasco);
          } else {
            try {
              const itensIds = await getPedidoItensIdsOnce(pId, true);
              enviaCozinha = itensIds.length > 0 ? await checkTemItemCozinha(itensIds) : false;
              enviaChurrasco = itensIds.length > 0 ? await checkTemItemChurrasco(itensIds) : false;
            } catch (e) {
              enviaCozinha = false;
              enviaChurrasco = false;
            }
          }
        }
      }
      data.para_cozinha = enviaCozinha; // INJETA NO WEBSOCKET
      data.para_churrasco = enviaChurrasco; // INJETA NO WEBSOCKET
    }

    // No Vercel, precisamos de uma confirmação real do envio
    await pusher.trigger(channel, event, data);
    console.log(`✅ [Pusher] Sucesso: ${event}`);
    
    // --- WEB PUSH NATIVO (BACKGROUND) E FCM (NATIVO ANDROID/IOS) ---
    // Dispara notificação nativa para todos os garçons inscritos quando houver eventos cruciais
    const eventsToPush = ['novo-pedido', 'pedido-cancelado', 'chamado-garcom', 'pedido-pronto', 'rascunho-recebido', 'solicitacao-fechamento-cliente', 'status-atualizado', 'status-caixa-atualizado', 'estoque-baixo'];
    if (eventsToPush.includes(event)) {
      try {
        const subs = await fetchPushSubscriptionsWithStatus(query);
        
        let enviaCozinha = data.para_cozinha;
        if (enviaCozinha === undefined) {
          const pId = data.pedido_id || data.id || (data.pedido ? (data.pedido.id || data.pedido.pedido_id) : '');
          if (pId) {
            try {
              const menuIds = await getPedidoItensIdsOnce(pId, event === 'pedido-cancelado');
              if (menuIds.length > 0) enviaCozinha = await checkTemItemCozinha(menuIds);
            } catch (err) {
              console.error("Erro ao verificar itens da cozinha para push:", err);
            }
          }
        }
        if (enviaCozinha === undefined) enviaCozinha = false;

        let enviaChurrasco = data.para_churrasco;
        if (enviaChurrasco === undefined) {
          const pId = data.pedido_id || data.id || (data.pedido ? (data.pedido.id || data.pedido.pedido_id) : '');
          if (pId) {
            try {
              const menuIds = await getPedidoItensIdsOnce(pId, event === 'pedido-cancelado');
              if (menuIds.length > 0) enviaChurrasco = await checkTemItemChurrasco(menuIds);
            } catch (err) {
              console.error("Erro ao verificar itens do churrasco para push:", err);
            }
          }
        }
        if (enviaChurrasco === undefined) enviaChurrasco = false;

        const isComFlag = (data.is_comanda !== undefined && Number(data.is_comanda) === 1) ||
                          (data.pedido && Number(data.pedido.is_comanda) === 1);
        const mesaRaw = data.mesa_numero || (data.pedido ? data.pedido.mesa_numero : 'BALCÃO');
        const mesaFormatada = formatarNomeMesaOuComanda(mesaRaw, isComFlag ? 1 : 0);
 
        const configMap = await getCachedSistemaConfigMap(
          query,
          'fcm_push',
          "SELECT chave, valor FROM sistema_config WHERE chave LIKE 'fcm_title_%' OR chave LIKE 'fcm_body_%' OR chave IN ('config_som_garcom', 'config_som_cozinha', 'config_som_motoboy', 'config_som_churrasco')",
          [],
          60
        );

        // Recupera ou busca itens do pedido para montar o resumo inteligente nas notificações
        let listaItensPush = data.itens;
        const pIdPush = data.pedido_id || data.id || (data.pedido ? (data.pedido.id || data.pedido.pedido_id) : null);
        if ((!listaItensPush || !Array.isArray(listaItensPush) || listaItensPush.length === 0) && pIdPush) {
          try {
            const qItens = await query(
              `SELECT pi.quantidade as qtd, m.nome, m.categoria, m.enviar_cozinha, m.enviar_churrasco 
               FROM pedido_itens pi 
               JOIN menu m ON pi.menu_id = m.id 
               WHERE pi.pedido_id = ? AND LOWER(COALESCE(pi.status, 'pendente')) NOT IN ('cancelado', 'entregue')`,
              [pIdPush]
            );
            if (qItens.rows && qItens.rows.length > 0) {
              listaItensPush = qItens.rows;
            }
          } catch (errItens) {
            console.error("Erro ao carregar itens para resumo de push:", errItens.message);
          }
        }

        // Se os itens passados não tiverem propriedades de setor (ex: rotas de adição de itens), enriquece com o menu
        if (Array.isArray(listaItensPush) && listaItensPush.length > 0) {
          const idsFaltando = listaItensPush
            .filter(i => i.menu_id && (i.enviar_churrasco === undefined || i.categoria === undefined))
            .map(i => i.menu_id);
          if (idsFaltando.length > 0) {
            try {
              const uniqueIds = [...new Set(idsFaltando)];
              const mRes = await query(`SELECT id, nome, categoria, enviar_cozinha, enviar_churrasco FROM menu WHERE id IN (${uniqueIds.map(() => '?').join(',')})`, uniqueIds);
              const mMap = {};
              mRes.rows.forEach(m => { mMap[m.id] = m; });
              listaItensPush = listaItensPush.map(i => {
                const m = mMap[i.menu_id];
                if (!m) return i;
                return {
                  ...i,
                  nome: i.nome || m.nome,
                  categoria: i.categoria !== undefined ? i.categoria : m.categoria,
                  enviar_cozinha: i.enviar_cozinha !== undefined ? i.enviar_cozinha : m.enviar_cozinha,
                  enviar_churrasco: i.enviar_churrasco !== undefined ? i.enviar_churrasco : m.enviar_churrasco
                };
              });
            } catch (errM) {
              console.error("Erro ao enriquecer itens para push:", errM.message);
            }
          }
        }

        // Carrega regras de setores configuradas no Admin para montar o resumo do push com precisão
        let configSetoresPush = {};
        try {
          configSetoresPush = await carregarConfigSetores(query);
        } catch (errCfgPush) {
          configSetoresPush = {};
        }

        // Formata o resumo de itens filtrando estritamente pelo setor de preparo
        const formatarResumoItens = (itens, setor = 'todos', maxItens = 3) => {
          if (!Array.isArray(itens) || itens.length === 0) return '';
          let filtrados = itens;
          if (setor === 'cozinha') {
            filtrados = itens.filter(i => isItemParaCozinhaComConfig(i, configSetoresPush));
          } else if (setor === 'churrasqueiro') {
            filtrados = itens.filter(i => isItemParaChurrascoComConfig(i, configSetoresPush));
          }
          if (filtrados.length === 0) return '';
          const primeiros = filtrados.slice(0, maxItens).map(i => `${i.qtd || i.quantidade || 1}x ${i.nome || i.titulo || 'Item'}`);
          const restantes = filtrados.length - primeiros.length;
          return restantes > 0 ? `${primeiros.join(', ')} (+${restantes} ${restantes === 1 ? 'item' : 'itens'})` : primeiros.join(', ');
        };

        const resumoTodos = formatarResumoItens(listaItensPush, 'todos');
        const resumoCozinha = formatarResumoItens(listaItensPush, 'cozinha');
        const resumoChurrasco = formatarResumoItens(listaItensPush, 'churrasqueiro');

        const resolveTemplate = (evt, defaultT, defaultB, setor = 'todos') => {
          const candidateKeys = [];
          if (evt === 'solicitacao-fechamento-cliente') {
            candidateKeys.push('solicitacao-fechamento-cliente', 'solicitacao_fechamento', 'solicitacao-fechamento');
          } else if (evt === 'novo-pedido' && setor === 'cozinha') {
            candidateKeys.push('cozinha_novo_item', 'cozinha-novo-item', 'novo-pedido', 'novo_pedido');
          } else if (evt === 'novo-pedido' && setor === 'churrasqueiro') {
            candidateKeys.push('churrasco_novo_item', 'churrasco-novo-item', 'novo-pedido', 'novo_pedido');
          } else if (evt === 'saiu-entrega') {
            candidateKeys.push('saiu-entrega', 'saiu_entrega', 'motoboy_nova_entrega', 'motoboy-nova-entrega');
          } else {
            candidateKeys.push(evt);
            const underscored = evt.replace(/-/g, '_');
            if (underscored !== evt) candidateKeys.push(underscored);
          }

          let t = defaultT;
          let b = defaultB;
          let s = true;
          for (const k of candidateKeys) {
            if (configMap[`fcm_title_${k}`]) { t = configMap[`fcm_title_${k}`]; break; }
          }
          for (const k of candidateKeys) {
            if (configMap[`fcm_body_${k}`]) { b = configMap[`fcm_body_${k}`]; break; }
          }
          for (const k of candidateKeys) {
            if (configMap[`fcm_sound_${k}`] !== undefined) { s = configMap[`fcm_sound_${k}`] !== 'false'; break; }
          }

          const itemsList = setor === 'cozinha' ? resumoCozinha : (setor === 'churrasqueiro' ? resumoChurrasco : resumoTodos);
          const itemLabel = data.item || data.nome || data.produto || '';
          const qtdVal = (data.qtd !== undefined && data.qtd !== null) ? data.qtd : ((data.estoque !== undefined && data.estoque !== null) ? data.estoque : '1');
          const clienteLabel = data.cliente_nome || data.cliente || data.nome_cliente || '';
          const enderecoLabel = data.endereco || '';
          const pedidoIdStr = String(data.pedido_id || data.id || (data.pedido ? (data.pedido.id || data.pedido.pedido_id) : '') || '').trim();

          const mapVars = (str, isBody = false) => {
            if (!str) return '';
            let resStr = str
              .replace(/{mesa}/g, mesaFormatada)
              .replace(/{status}/g, data.status === 'fechado' ? '🔴 O caixa foi FECHADO. Atendimento encerrado.' : '🟢 O caixa foi ABERTO. Bom trabalho!')
              .replace(/{itens}/g, itemsList)
              .replace(/{item}/g, itemLabel)
              .replace(/{produto}/g, itemLabel)
              .replace(/{qtd}/g, String(qtdVal))
              .replace(/{estoque}/g, String(qtdVal))
              .replace(/{cliente}/g, String(clienteLabel))
              .replace(/{endereco}/g, String(enderecoLabel))
              .replace(/{detalhes}/g, data.detalhes_edicao || '')
              .replace(/{pedido_id}/g, pedidoIdStr)
              .replace(/\bMesa\s+(?=(?:BALC[ÃA]O|DELIVERY|Comanda\b|Mesa\b|Funcion[áa]rio\b))/gi, '');
            if (isBody && itemsList && !str.includes('{itens}') && !resStr.includes(itemsList) && (evt === 'novo-pedido' || evt === 'item-adicionado')) {
              resStr += ` • ${itemsList}`;
            }
            if (isBody && pedidoIdStr && (setor === 'cozinha' || setor === 'churrasqueiro') && !resStr.includes('#' + pedidoIdStr)) {
              if (/\bbalc[aã]o\b/i.test(resStr)) {
                resStr = resStr.replace(/\b(balc[aã]o)\b/i, `$1 #${pedidoIdStr}`);
              } else {
                resStr = `#${pedidoIdStr} • ${resStr}`;
              }
            }
            return resStr;
          };
          return { title: mapVars(t, false), body: mapVars(b, true), som: s };
        };
 
        // Determina se o evento é para o Motoboy (Delivery) ou Garçom
        const isDelivery = data.garcom_id === 'DELIVERY' || (data.pedido && data.pedido.garcom_id === 'DELIVERY');

        // Compila o título/mensagem padrão de acordo com o template
        let msgGarcom = { title: 'GarçomExpress', body: '' };
        let msgCozinha = { title: 'CozinhaExpress', body: '' };
        let msgChurrasco = { title: 'ChurrasqueiroExpress', body: '' };
        let msgMotoboy = { title: 'Delivery Express', body: '' };

        if (event === 'novo-pedido') {
          const isRemoval = !!data.is_removal || (data.tipo_edicao === 'remocao');
          const isSubst = !!data.is_substitution || (data.tipo_edicao === 'substituicao');
          const evKey = isRemoval ? 'item-removido' : (data.is_addition ? 'item-adicionado' : 'novo-pedido');
          
          let defT = '🚀 NOVO PEDIDO';
          if (isRemoval) defT = '🗑️ ITEM REMOVIDO';
          else if (isSubst) defT = '🔄 ITEM SUBSTITUÍDO';
          else if (data.is_addition) defT = '➕ ITEM ADICIONADO';
          
          const defB_Garcom = isRemoval
            ? (data.detalhes_edicao ? `{mesa} • ${data.detalhes_edicao}` : '{mesa} teve item removido!')
            : (data.is_addition 
              ? (resumoTodos ? `{mesa} • ➕ {itens}` : (data.detalhes_edicao ? `{mesa} • ${data.detalhes_edicao}` : '{mesa} pediu mais itens!'))
              : (resumoTodos ? `{mesa} • {itens}` : '{mesa}'));

          const defB_Cozinha = isRemoval
            ? (data.detalhes_edicao ? `{mesa} • ${data.detalhes_edicao}` : '{mesa} teve item cancelado!')
            : (data.is_addition 
              ? (resumoCozinha ? `{mesa} • ➕ {itens}` : (data.detalhes_edicao ? `{mesa} • ${data.detalhes_edicao}` : '{mesa} pediu mais itens!'))
              : (resumoCozinha ? `{mesa} • {itens}` : '{mesa}'));

          const defB_Churrasco = isRemoval
            ? (data.detalhes_edicao ? `{mesa} • ${data.detalhes_edicao}` : '{mesa} teve item cancelado!')
            : (data.is_addition 
              ? (resumoChurrasco ? `{mesa} • ➕ {itens}` : (data.detalhes_edicao ? `{mesa} • ${data.detalhes_edicao}` : '{mesa} pediu mais itens!'))
              : (resumoChurrasco ? `{mesa} • {itens}` : '{mesa}'));

          msgGarcom = resolveTemplate(evKey, defT, defB_Garcom, 'todos');
          msgCozinha = resolveTemplate(evKey, defT, defB_Cozinha, 'cozinha');
          msgChurrasco = resolveTemplate(evKey, defT, defB_Churrasco, 'churrasqueiro');
          msgMotoboy = resolveTemplate(evKey, isRemoval ? '🗑️ ITEM REMOVIDO' : (data.is_addition ? '➕ ITEM ADICIONADO' : '🚀 NOVO DELIVERY'), defB_Garcom, 'todos');
        } else if (event === 'pedido-cancelado') {
          msgGarcom = resolveTemplate('pedido-cancelado', '❌ PEDIDO CANCELADO', '{mesa}');
          msgCozinha = resolveTemplate('pedido-cancelado', '❌ PEDIDO CANCELADO', '{mesa}');
          msgChurrasco = resolveTemplate('pedido-cancelado', '❌ PEDIDO CANCELADO', '{mesa}');
          msgMotoboy = resolveTemplate('pedido-cancelado', '❌ PEDIDO CANCELADO', 'O pedido #{pedido_id} foi cancelado.');
        } else if (event === 'chamado-garcom') {
          msgGarcom = resolveTemplate('chamado-garcom', '🛎️ CHAMADO', '{mesa} está chamando!');
        } else if (event === 'pedido-pronto') {
          msgGarcom = resolveTemplate('pedido-pronto', '🍳 PRONTO', '{mesa}');
        } else if (event === 'solicitacao-fechamento-cliente') {
          msgGarcom = resolveTemplate('solicitacao-fechamento-cliente', '💰 FECHAMENTO', '{mesa} solicitou a conta');
        } else if (event === 'rascunho-recebido') {
          msgGarcom = resolveTemplate('rascunho-recebido', '📝 RASCUNHO', '{mesa}');
        } else if (event === 'status-caixa-atualizado') {
          const statusText = data.status === 'fechado' ? 'fechado' : 'aberto';
          const defT = '💰 CAIXA';
          const defB = data.status === 'fechado' ? '🔴 O caixa foi FECHADO. Atendimento encerrado.' : '🟢 O caixa foi ABERTO. Bom trabalho!';
          msgGarcom = resolveTemplate('status-caixa-atualizado', defT, defB);
          msgCozinha = resolveTemplate('status-caixa-atualizado', defT, defB);
          msgChurrasco = resolveTemplate('status-caixa-atualizado', defT, defB);
          msgMotoboy = resolveTemplate('status-caixa-atualizado', defT, defB);
        } else if (event === 'estoque-baixo') {
          const defT = data.estoque === 0 ? '🚨 ESTOQUE ZERADO' : '⚠️ ESTOQUE BAIXO';
          const defB = data.estoque === 0
            ? `O produto "${data.nome || data.item || ''}" acabou!`
            : `Alerta de estoque baixo para {item}: restam apenas {qtd} un.!`;
          msgGarcom = resolveTemplate('estoque-baixo', defT, defB);
          msgCozinha = resolveTemplate('estoque-baixo', defT, defB);
          msgChurrasco = resolveTemplate('estoque-baixo', defT, defB);
          msgMotoboy = resolveTemplate('estoque-baixo', defT, defB);

          // Garante o texto correto mesmo se houver o padrão de texto salvo no banco
          if (data.estoque === 0) {
            if (msgGarcom.title === '⚠️ ESTOQUE BAIXO') msgGarcom.title = '🚨 ESTOQUE ZERADO';
            if (msgGarcom.body.includes('restam apenas 0 un.')) {
              msgGarcom.body = `O produto "${data.nome || data.item || ''}" acabou!`;
            }
            if (msgCozinha.title === '⚠️ ESTOQUE BAIXO') msgCozinha.title = '🚨 ESTOQUE ZERADO';
            if (msgCozinha.body.includes('restam apenas 0 un.')) {
              msgCozinha.body = `O produto "${data.nome || data.item || ''}" acabou!`;
            }
            if (msgChurrasco.title === '⚠️ ESTOQUE BAIXO') msgChurrasco.title = '🚨 ESTOQUE ZERADO';
            if (msgChurrasco.body.includes('restam apenas 0 un.')) {
              msgChurrasco.body = `O produto "${data.nome || data.item || ''}" acabou!`;
            }
            if (msgMotoboy.title === '⚠️ ESTOQUE BAIXO') msgMotoboy.title = '🚨 ESTOQUE ZERADO';
            if (msgMotoboy.body.includes('restam apenas 0 un.')) {
              msgMotoboy.body = `O produto "${data.nome || data.item || ''}" acabou!`;
            }
          }
        } else if (event === 'status-atualizado') {
          if (data.status === 'cancelado') {
            return true; // Deixa que o evento 'pedido-cancelado' envie a notificação, evita duplicidade.
          } else if (data.status === 'entregue') {
            if (isDelivery) {
              msgMotoboy = resolveTemplate('pedido-entregue', '✅ PEDIDO ENTREGUE', `✅ PEDIDO ENTREGUE E FINALIZADO: ${mesaFormatada}`);
            } else {
              return true; // Ignora para mesas de salão (evita duplicidade de "Entregue")
            }
          } else if (data.status === 'servido') {
            if (isDelivery) {
              msgMotoboy = resolveTemplate('saiu-entrega', '🛵 SAIU PARA ENTREGA', `🛵 SAIU PARA ENTREGA: ${mesaFormatada}`);
            } else {
              // Para salão: pedido servido/entregue na mesa!
              msgGarcom = resolveTemplate('pedido-servido', '✅ PEDIDO ENTREGUE', `✅ PEDIDO DA ${mesaFormatada} ENTREGUE`);
            }
          } else if (data.status === 'saiu_entrega') {
            msgMotoboy = resolveTemplate('saiu-entrega', '🛵 SAIU PARA ENTREGA', `🛵 SAIU PARA ENTREGA: ${mesaFormatada}`);
          } else if (data.status === 'liberada') {
            if (data.origem === 'transferencia' || data.status === 'transferida') {
              return true; // Suprime Web Push em transferências
            }
            msgGarcom = resolveTemplate('mesa-liberada', '🔓 MESA LIBERADA', `🔓 MESA LIBERADA: ${mesaFormatada}`);
          } else if (data.status === 'itens_atualizados') {
            if (data.suprimir_push_garcom) {
              return true; // Já notificado pelo evento novo-pedido correspondente (is_addition/is_removal/is_substitution)
            }
            msgGarcom = resolveTemplate('itens-atualizados', '📝 PEDIDO ATUALIZADO', '{mesa}: {detalhes}');
          } else {
            return true; // Ignora outros status
          }
        }
 
        // Mapeia os alvos que devem receber a notificação
        const targets = [];
 
        // Fechamento/abertura de caixa vai para TODOS os apps simultaneamente
        if (event === 'status-caixa-atualizado') {
          targets.push({ app: 'garcom',  title: msgGarcom.title, msg: msgGarcom.body });
          targets.push({ app: 'cozinha', title: msgCozinha.title, msg: msgCozinha.body });
          targets.push({ app: 'churrasqueiro', title: msgChurrasco.title, msg: msgChurrasco.body });
          targets.push({ app: 'motoboy', title: msgMotoboy.title, msg: msgMotoboy.body });
        } else if (event === 'estoque-baixo') {
          // Garçom: mantém exatamente o comportamento original (recebe notificações de estoque baixo/zerado)
          targets.push({ app: 'garcom',  title: msgGarcom.title, msg: msgGarcom.body });

          // Cozinha e Churrasco: envia apenas se o item pertencer a eles
          const catItem = String(data.categoria || '').toLowerCase();
          const ehChurrasco = catItem.includes('churras') || catItem.includes('carne') || catItem.includes('espeto') || catItem.includes('grill');
          const ehCozinha   = data.enviar_cozinha === true || data.enviar_cozinha === 1 || data.enviar_cozinha === '1';

          if (ehCozinha && msgCozinha.body) {
            targets.push({ app: 'cozinha', title: msgCozinha.title, msg: msgCozinha.body });
          }
          if (ehChurrasco && msgChurrasco.body) {
            targets.push({ app: 'churrasqueiro', title: msgChurrasco.title, msg: msgChurrasco.body });
          }
        } else if (isDelivery) {
          if (event === 'pedido-cancelado' && enviaCozinha) {
             // Se for cancelamento de delivery E tem item de cozinha, NÃO envia push pro motoboy.
             // A notificação de cancelamento vai apenas para a cozinha (configurado abaixo).
          } else {
            let bodyMotoboy = msgMotoboy.body;
            if (!bodyMotoboy) {
              if (event === 'novo-pedido') {
                const isRemoval = !!data.is_removal || (data.tipo_edicao === 'remocao');
                const isSubst = !!data.is_substitution || (data.tipo_edicao === 'substituicao');
                if (isRemoval) {
                  bodyMotoboy = `🗑️ ITEM REMOVIDO: ${mesaFormatada}`;
                } else if (isSubst) {
                  bodyMotoboy = `🔄 ITEM SUBSTITUÍDO: ${mesaFormatada}`;
                } else if (data.is_addition) {
                  bodyMotoboy = `➕ ITEM ADICIONADO: ${mesaFormatada}`;
                } else {
                  bodyMotoboy = `🚀 NOVO PEDIDO: ${mesaFormatada}`;
                }
              } else if (event === 'pedido-cancelado') {
                bodyMotoboy = `❌ PEDIDO CANCELADO: ${mesaFormatada}`;
              } else {
                bodyMotoboy = `${mesaFormatada}`;
              }
            }
            targets.push({ app: 'motoboy', title: msgMotoboy.title || 'Delivery Express', msg: bodyMotoboy });
          }
        } else {
          // Se for pedido do Balcão (Balcão direto ou Comanda de Balcão) ou Funcionário, NÃO envia push para o garçom!
          const tipoPayloadPush = String(data.mesa_tipo || data.tipo || (data.pedido && (data.pedido.mesa_tipo || data.pedido.tipo)) || '').trim().toLowerCase();
          const mesaNumStrPush = String(data.mesa_numero || (data.pedido && data.pedido.mesa_numero) || '').trim();
          let isBalcao = (
            data.garcom_id === 'ADMIN' ||
            (data.pedido && data.pedido.garcom_id === 'ADMIN') ||
            data.balcao_imediato == 1 || data.balcao_imediato === true ||
            (data.pedido && (data.pedido.balcao_imediato == 1 || data.pedido.balcao_imediato === true)) ||
            tipoPayloadPush === 'balcao' ||
            /^((comanda\s*)?balc[aã]o)\b/i.test(mesaNumStrPush)
          );
          let isFuncionarioPush = isRegistroFuncionario(data) || (data.pedido && isRegistroFuncionario(data.pedido));
          if (!isBalcao || !isFuncionarioPush) {
            const mesaIdPush = data.mesa_id || (data.pedido && data.pedido.mesa_id) || null;
            if (mesaIdPush) {
              try {
                const mTipoRes = await query("SELECT tipo, is_funcionario, numero FROM mesas WHERE CAST(id AS TEXT) = CAST(? AS TEXT) LIMIT 1", [mesaIdPush]);
                if (mTipoRes.rows && mTipoRes.rows[0]) {
                  if (String(mTipoRes.rows[0].tipo || '').toLowerCase() === 'balcao') {
                    isBalcao = true;
                  }
                  if (isRegistroFuncionario(mTipoRes.rows[0])) {
                    isFuncionarioPush = true;
                  }
                }
              } catch (eTipo) {}
            }
            const pedIdPushCheck = data.pedido_id || data.id || (data.pedido && (data.pedido.id || data.pedido.pedido_id)) || null;
            if (!isFuncionarioPush && pedIdPushCheck) {
              try {
                const pFuncRes = await query("SELECT is_funcionario, mesa_numero FROM pedidos WHERE CAST(id AS TEXT) = CAST(? AS TEXT) LIMIT 1", [pedIdPushCheck]);
                if (pFuncRes.rows && pFuncRes.rows[0] && isRegistroFuncionario(pFuncRes.rows[0])) {
                  isFuncionarioPush = true;
                }
              } catch (eFuncP) {}
            }
          }
          if (!isBalcao && !isFuncionarioPush && !data.suprimir_push_garcom && msgGarcom.body) {
            targets.push({ app: 'garcom', title: msgGarcom.title, msg: msgGarcom.body });
          }
        }

        // Adiciona a cozinha e churrasqueiro como alvo para eventos gerais e específicos
        // IMPORTANTE: estoque-baixo já é tratado acima com filtragem por categoria — não entra aqui
        if (event === 'novo-pedido' || event === 'pedido-cancelado') {
          if (enviaCozinha && msgCozinha.body) {
            targets.push({ app: 'cozinha', title: msgCozinha.title, msg: msgCozinha.body });
          }
          if (enviaChurrasco && msgChurrasco.body) {
            targets.push({ app: 'churrasqueiro', title: msgChurrasco.title, msg: msgChurrasco.body });
          }
        } else if (event !== 'estoque-baixo') {
          // Para outros eventos (chamado-garcom, pedido-pronto, etc.), envia normalmente para cozinha/churrasqueiro
          if (msgCozinha.body) {
            targets.push({ app: 'cozinha', title: msgCozinha.title, msg: msgCozinha.body });
          }
          if (msgChurrasco.body) {
            targets.push({ app: 'churrasqueiro', title: msgChurrasco.title, msg: msgChurrasco.body });
          }
        }

        const pId = String(data.pedido_id || data.id || (data.pedido ? (data.pedido.id || data.pedido.pedido_id) : '') || '');
        const statusVal = String(data.status || '');

        // 1. Identifica o garçom de destino associado ao evento (pode ser o ID ou o Username)
        let garcomIdentificado = data.garcom_id || (data.pedido && data.pedido.garcom_id) || null;
        
        // 2. Se não veio direto no evento, mas temos o mesa_id, buscamos no banco qual garçom está associado à mesa
        if (!garcomIdentificado) {
          const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || null;
          if (mesaId) {
            try {
              const mesaRes = await query("SELECT garcom_id FROM mesas WHERE id = ?", [mesaId]);
              if (mesaRes.rows && mesaRes.rows[0] && mesaRes.rows[0].garcom_id) {
                garcomIdentificado = mesaRes.rows[0].garcom_id;
              }
            } catch (err) {
              console.error("Erro ao buscar garçom responsável pela mesa para push:", err.message);
            }
          }
        }

        // 3. Resolve o Garçom para obter tanto o ID quanto o USUÁRIO para comparação correta (Int vs String)
        let garcomDestinoId = null;
        let garcomDestinoUsuario = null;
        if (garcomIdentificado) {
          try {
            const garcomRes = await query("SELECT id, usuario FROM garcons WHERE id = ? OR usuario = ?", [
              isNaN(Number(garcomIdentificado)) ? -1 : Number(garcomIdentificado),
              String(garcomIdentificado)
            ]);
            if (garcomRes.rows && garcomRes.rows[0]) {
              garcomDestinoId = String(garcomRes.rows[0].id).trim();
              garcomDestinoUsuario = String(garcomRes.rows[0].usuario).trim().toLowerCase();
            } else {
              garcomDestinoUsuario = String(garcomIdentificado).trim().toLowerCase();
            }
          } catch (err) {
            console.error("Erro ao resolver garcom no banco:", err.message);
            garcomDestinoUsuario = String(garcomIdentificado).trim().toLowerCase();
          }
        }

        const pushPromises = [];
        const sentEndpoints = new Set();
        for (const target of targets) {
          const targetApp = target.app;
          const pushTitle = target.title;
          const currentPushMsg = target.msg;

          for (const sub of subs) {
            // FILTRO 1: Só envia se o app_type da inscrição coincidir com o alvo do evento
            if (sub.app_type !== targetApp) continue;

            // FILTRO DISPONIBILIDADE: Bloqueia push para quem está deslogado, bloqueado ou fora de fila (em pausa),
            // incluindo avisos de abertura/fechamento de caixa e comunicados gerais.
            if (!isPushSubscriptionElegivel(sub)) {
              console.log(`⏸️ Pulando push [${event}] para ${sub.app_type} (Token ID ${sub.id} / Usuário ${sub.garcom_id} pausado/deslogado/bloqueado)`);
              continue;
            }

            // FILTRO 2: Direciona notificações de garçom somente para o garçom responsável da mesa/pedido
            if (targetApp === 'garcom' && garcomIdentificado) {
              const subGarcomIdStr = String(sub.garcom_id).trim();
              const matchesId = garcomDestinoId && subGarcomIdStr === garcomDestinoId;
              const matchesUser = garcomDestinoUsuario && subGarcomIdStr.toLowerCase() === garcomDestinoUsuario;
              
              if (!matchesId && !matchesUser) {
                console.log(`⏭️ Pulando FCM para garçom ${sub.garcom_id} (responsável é ID:${garcomDestinoId}/User:${garcomDestinoUsuario})`);
                continue;
              }
            }

            // Evita envio duplicado para o mesmo token/endpoint na mesma execução
            if (sentEndpoints.has(sub.endpoint)) {
              console.log(`⚠️ Ignorando token duplicado no loop de envio: ${sub.endpoint}`);
              continue;
            }
            sentEndpoints.add(sub.endpoint);

            // Roteamento híbrido: is_native=1 OU token que não é URL https:// (FCM nativo)
            const isNativeSub = sub.is_native === 1 || sub.is_native === true ||
              (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
            if (!isNativeSub) {
               // Web Push (navegador / PWA)
               const payload = JSON.stringify({ title: pushTitle, body: currentPushMsg, event });
               const pushSubscription = {
                 endpoint: sub.endpoint,
                 keys: {
                   p256dh: sub.p256dh || '',
                   auth: sub.auth || ''
                 }
               };
               console.log(`📡 [Push Dispatch][WebPush] event=${event} pId=${pId || '-'} app=${targetApp} subId=${sub.id} garcom_id=${sub.garcom_id} endpoint=${String(sub.endpoint).slice(0, 32)}...`);
               pushPromises.push(
                 webpush.sendNotification(pushSubscription, payload).catch(e => { if (e.statusCode === 410 || e.statusCode === 404 || e.message.includes('unexpected response code') || e.message.includes('unsubscribed')) { console.log('Removendo endpoint inativo (WebPush)'); query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).then(() => invalidatePushSubsCache()).catch(err => console.error(err.message)); } })
               );
            } else {
               // Tratamento para Token Nativo (Capacitor/Firebase SDK)
               if (admin.apps.length > 0) {
                 let activeSound = 'notificacao';
                  let channelName = 'pedidos';
                  if (targetApp === 'garcom') {
                    activeSound = configMap['config_som_garcom'] || 'campainha_classica';
                    channelName = 'garcom_canal_' + activeSound + '';
                  } else if (targetApp === 'cozinha') {
                    activeSound = configMap['config_som_cozinha'] || 'sino_moderno';
                    channelName = 'cozinha_canal_' + activeSound + '';
                  } else if (targetApp === 'motoboy') {
                    activeSound = configMap['config_som_motoboy'] || 'campainha_classica';
                    channelName = 'motoboy_canal_' + activeSound + '';
                  } else if (targetApp === 'churrasqueiro') {
                    activeSound = configMap['config_som_churrasco'] || 'sino_moderno';
                    channelName = 'churrasqueiro_canal_' + activeSound + '';
                  }


                  let fcmSoundFile = activeSound;
                  if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

                  const isRemovalTag = !!data.is_removal || (data.tipo_edicao === 'remocao');
                  const isSubstTag = !!data.is_substitution || (data.tipo_edicao === 'substituicao');
                  const eventTag = event === 'novo-pedido'
                    ? (isRemovalTag ? 'item-removido' : (isSubstTag ? 'item-substituido' : (data.is_addition ? 'item-adicionado' : 'novo-pedido')))
                    : event;

                  let androidNotification = { 
                    channelId: channelName, 
                    defaultSound: activeSound === 'original',
                    notificationPriority: 'PRIORITY_MAX',
                    icon: 'ic_stat_notification',
                    color: '#e67e22',
                    defaultVibrateTimings: true,
                    defaultLightSettings: true,
                    ...(pId ? { tag: `${targetApp}_${eventTag}_${pId}` } : {})
                  };
                  if (activeSound !== 'mudo') {
                    androidNotification.sound = fcmSoundFile;
                  }
                  
                  const message = {
                    notification: {
                      title: pushTitle,
                      body: currentPushMsg
                    },
                    data: {
                       event: event,
                       sound: activeSound !== 'mudo' ? fcmSoundFile : '',
                       pedido_id: pId,
                       status: statusVal,
                       title: String(pushTitle),
                       body: String(currentPushMsg),
                       mesa_numero: String(mesaFormatada),
                       channel_id: String(channelName)
                     },
                    android: {
                       priority: 'high',
                       notification: androidNotification
                     },
                    apns: {
                      payload: {
                        aps: {
                          sound: activeSound !== 'mudo' ? (activeSound === 'original' ? 'notificacao.caf' : activeSound + '.caf') : '',
                          badge: 1
                        }
                      }
                    },
                    token: sub.endpoint
                  };
                 
                  // Seleciona a instância correta do Firebase Admin
                  let firebaseAppToUse = null;
                  if (targetApp === 'motoboy') {
                    if (admin.apps.find(a => a.name === 'motoboy')) {
                      firebaseAppToUse = admin.app('motoboy');
                    } else {
                      console.warn('⚠️ Firebase Admin (Motoboy) não está inicializado. Ignorando envio para evitar remoção de token.');
                    }
                  } else if (targetApp === 'cozinha') {
                    if (admin.apps.find(a => a.name === 'cozinha')) {
                      firebaseAppToUse = admin.app('cozinha');
                    } else {
                      console.warn('⚠️ Firebase Admin (Cozinha) não está inicializado. Ignorando envio para evitar remoção de token.');
                    }
                  } else if (targetApp === 'churrasqueiro') {
                    if (admin.apps.find(a => a.name === 'churrasqueiro')) {
                      firebaseAppToUse = admin.app('churrasqueiro');
                    } else {
                      console.warn('⚠️ Firebase Admin (Churrasqueiro) não está inicializado. Ignorando envio para evitar remoção de token.');
                    }
                  } else {
                    if (admin.apps.length > 0) {
                      firebaseAppToUse = admin;
                    } else {
                      console.warn('⚠️ Firebase Admin (Garçom/Padrão) não está inicializado.');
                    }
                  }

                  if (firebaseAppToUse) {
                    console.log(`📡 [Push Dispatch][FCM] event=${event} tag=${androidNotification.tag || '-'} pId=${pId || '-'} app=${targetApp} subId=${sub.id} garcom_id=${sub.garcom_id} token=${String(sub.endpoint).slice(0, 20)}...`);
                    pushPromises.push(
                      firebaseAppToUse.messaging().send(message)
                        .then((response) => {
                          console.log(`✅ FCM Nativo (${targetApp}) enviado [subId=${sub.id}]:`, response);
                        })
                        .catch(async (error) => {
                          console.error(`❌ Erro enviando FCM Nativo (${targetApp}):`, error);
                          // Remove tokens inválidos
                          if (error.code === 'messaging/invalid-registration-token' || error.code === 'messaging/registration-token-not-registered') {
                             console.log('🗑️ Removendo token FCM inativo:', sub.endpoint);
                             await query("DELETE FROM push_subscriptions WHERE id = ?", [sub.id]);
                             invalidatePushSubsCache();
                          }
                        })
                    );
                  }
               }
            }
          }
        }
        Promise.all(pushPromises).catch(err => {
          console.error('❌ Erro no WebPush/FCM em background:', err.message);
        });
      } catch (err) {
        console.error('Erro ao buscar subscriptions:', err.message);
      }
    }
    
    return true;
  } catch (e) {
    console.error(`❌ [Pusher] Falha (${event}):`, e.message);
    return false;
  }
}

// --- ROTAS WEB PUSH ---
app.get('/api/vapid-publicKey', (req, res) => {
  res.json({ publicKey: VAPID_PUBLIC_KEY });
});

app.post('/api/subscribe', isAuthenticated, async (req, res) => {
  const subscription = req.body;
  const { garcomId, garcomUsuario } = resolverIdentificadoresSubscribe(req.user);
  const appType = req.body.app_type || 'garcom';
  try {
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Endpoint/token é obrigatório.' });
    }
    const avail = await verificarDisponibilidadeCadastroSubscribe(query, req.user, subscription.pausado);
    if (!avail.allowed) {
      if (avail.reason === 'blocked') {
        return res.status(403).json({ error: 'Acesso bloqueado.' });
      }
      return res.status(200).json({ success: false, ignored: true, reason: avail.reason });
    }
    const p256dh = subscription.keys?.p256dh || '';
    const auth = subscription.keys?.auth || '';
    const isNative = (subscription.isNative || subscription.is_native || (!subscription.endpoint.startsWith('https://') && !subscription.endpoint.includes('fcm.googleapis.com'))) ? 1 : 0;
    const pausado = avail.pausado;

    await runInTransaction(async (tx) => {
      await removerPushSubscriptionsUsuario(tx, {
        endpoint: subscription.endpoint,
        garcomId,
        usuario: garcomUsuario,
        appType
      });
      await tx("INSERT INTO push_subscriptions (garcom_id, endpoint, p256dh, auth, app_type, is_native, pausado) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [garcomId, subscription.endpoint, p256dh, auth, appType, isNative, pausado]);
    });
    invalidatePushSubsCache();

    res.status(201).json({ success: true });
  } catch (error) {
    console.error("Erro ao salvar inscrição push:", error);
    res.status(500).json({ error: error.message });
  }
});

// Endpoint específico para o app Motoboy
app.post('/api/subscribe-motoboy', isAuthenticated, async (req, res) => {
  const { endpoint, pausado: reqPausado } = req.body;
  const { garcomId, garcomUsuario } = resolverIdentificadoresSubscribe(req.user);
  try {
    if (!endpoint) return res.status(400).json({ error: 'Endpoint/token é obrigatório.' });
    const avail = await verificarDisponibilidadeCadastroSubscribe(query, req.user, reqPausado);
    if (!avail.allowed) {
      if (avail.reason === 'blocked') {
        return res.status(403).json({ error: 'Acesso bloqueado.' });
      }
      return res.status(200).json({ success: false, ignored: true, reason: avail.reason });
    }
    const isNative = (!endpoint.startsWith('https://') && !endpoint.includes('fcm.googleapis.com')) ? 1 : 0;
    const pausado = avail.pausado;

    await runInTransaction(async (tx) => {
      await removerPushSubscriptionsUsuario(tx, {
        endpoint,
        garcomId,
        usuario: garcomUsuario,
        appType: 'motoboy'
      });
      await tx("INSERT INTO push_subscriptions (garcom_id, endpoint, app_type, is_native, pausado) VALUES (?, ?, 'motoboy', ?, ?)", [garcomId, endpoint, isNative, pausado]);
    });
    invalidatePushSubsCache();

    res.status(201).json({ success: true });
  } catch (error) {
    console.error("Erro ao salvar inscrição motoboy:", error);
    res.status(500).json({ error: error.message });
  }
});

// Endpoint específico para o app Cozinha
app.post('/api/subscribe-cozinha', isAuthenticated, async (req, res) => {
  const { endpoint, pausado: reqPausado } = req.body;
  const { garcomId, garcomUsuario } = resolverIdentificadoresSubscribe(req.user);
  try {
    if (!endpoint) return res.status(400).json({ error: 'Endpoint/token é obrigatório.' });
    const avail = await verificarDisponibilidadeCadastroSubscribe(query, req.user, reqPausado);
    if (!avail.allowed) {
      if (avail.reason === 'blocked') {
        return res.status(403).json({ error: 'Acesso bloqueado.' });
      }
      return res.status(200).json({ success: false, ignored: true, reason: avail.reason });
    }
    const isNative = (!endpoint.startsWith('https://') && !endpoint.includes('fcm.googleapis.com')) ? 1 : 0;
    const pausado = avail.pausado;

    await runInTransaction(async (tx) => {
      await removerPushSubscriptionsUsuario(tx, {
        endpoint,
        garcomId,
        usuario: garcomUsuario,
        appType: 'cozinha'
      });
      await tx("INSERT INTO push_subscriptions (garcom_id, endpoint, app_type, is_native, pausado) VALUES (?, ?, 'cozinha', ?, ?)", [garcomId, endpoint, isNative, pausado]);
    });
    invalidatePushSubsCache();
    res.status(201).json({ success: true });
  } catch (error) {
    console.error("Erro ao salvar inscrição cozinha:", error);
    res.status(500).json({ error: error.message });
  }
});


let lastDelayedCheckMemory = 0;
async function checkAndNotifyDelayedOrders() {
  const agoraMem = Date.now();
  if (agoraMem - lastDelayedCheckMemory < 180000) {
    return;
  }
  lastDelayedCheckMemory = agoraMem;
  try {
    const agora = Date.now();
    const gateRes = await query(`
      SELECT
        (SELECT valor FROM sistema_config WHERE chave = 'last_delayed_check' LIMIT 1) as last_chk,
        (SELECT 1 FROM fluxo_caixa WHERE status = 'aberto' LIMIT 1) as caixa_aberto,
        (SELECT 1 FROM pedidos WHERE status NOT IN ('entregue', 'cancelado', 'rascunho', 'servido') LIMIT 1) as tem_pedido_ativo,
        (SELECT 1 FROM codigos_acesso WHERE status = 'ativo' LIMIT 1) as tem_codigo_ativo
    `);
    const gate = (gateRes.rows && gateRes.rows[0]) || {};
    const lastCheckTime = parseInt(gate.last_chk, 10) || 0;
    if (agora - lastCheckTime < 180000) { // Checa no máximo 1 vez a cada 3 minutos globalmente
      return;
    }
    if (!gate.caixa_aberto && !gate.tem_pedido_ativo && !gate.tem_codigo_ativo) {
      return;
    }

    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('last_delayed_check', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [String(agora)]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('last_delayed_check', ?)", [String(agora)]);
    }
  } catch (err) {
    console.error("Erro no throttle de checkAndNotifyDelayedOrders:", err.message);
  }
  
  try {
    // 1. Busca em paralelo apenas pendências que possam estar atrasadas (ANTES de ler configs/push_subscriptions)
    const [activeOrdersRes, delayedClosureRes, delayedAcessoRes] = await Promise.all([
      query(`
        SELECT p.id, p.garcom_id, p.mesa_id, p.is_comanda, p.is_funcionario, p.funcionario_nome,
               COALESCE(NULLIF(p.mesa_numero, ''), m.numero) as mesa_numero,
               m.tipo as m_mesa_tipo, m.is_comanda as m_is_comanda,
               CAST(p.created_at AS TEXT) as created_str,
               COALESCE(p.notificado_atraso, 0) as notificado_atraso,
               COALESCE(p.notificado_atraso_cozinha, 0) as notificado_atraso_cozinha,
               COALESCE(p.notificado_atraso_churrasco, 0) as notificado_atraso_churrasco
        FROM pedidos p
        LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
        WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho', 'servido', 'aguardando_fechamento')
          AND LOWER(COALESCE(CAST(p.is_funcionario AS TEXT), '0')) NOT IN ('1', 'true', 't')
          AND LOWER(COALESCE(m.tipo, '')) != 'funcionario'
          AND (
            COALESCE(p.notificado_atraso, 0) = 0
            OR COALESCE(p.notificado_atraso_cozinha, 0) = 0
            OR COALESCE(p.notificado_atraso_churrasco, 0) = 0
          )
      `),
      query("SELECT p.id, p.garcom_id, (SELECT CAST(id AS TEXT) FROM garcons WHERE usuario = p.garcom_id OR CAST(id AS TEXT) = p.garcom_id LIMIT 1) as garcom_pk, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, m.numero as mesa_numero, m.tipo as m_mesa_tipo, p.solicitou_fechamento FROM pedidos p LEFT JOIN mesas m ON CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho') AND (p.status = 'aguardando_fechamento' OR p.solicitou_fechamento = TRUE OR p.solicitou_fechamento = 'true') AND p.fechamento_solicitado_em IS NOT NULL AND (p.notificado_atraso_fechamento = 0 OR p.notificado_atraso_fechamento IS NULL)"),
      query(`
        SELECT ca.id, ca.mesa_id, ca.codigo, CAST(ca.criado_at AS TEXT) as criado_str, m.numero as mesa_numero, m.garcom_id,
               (SELECT CAST(id AS TEXT) FROM garcons WHERE usuario = m.garcom_id OR CAST(id AS TEXT) = m.garcom_id LIMIT 1) as garcom_pk
        FROM codigos_acesso ca
        JOIN mesas m ON CAST(ca.mesa_id AS TEXT) = CAST(m.id AS TEXT)
        WHERE ca.status = 'ativo' 
          AND m.status = 'ocupada'
          AND COALESCE(m.tipo, 'mesa') != 'balcao'
          AND LOWER(CAST(m.numero AS TEXT)) NOT LIKE 'balc%'
          AND LOWER(CAST(m.numero AS TEXT)) NOT LIKE 'comanda balc%'
          AND (ca.notificado_atraso_registro = 0 OR ca.notificado_atraso_registro IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM pedidos p 
            WHERE CAST(p.mesa_id AS TEXT) = CAST(ca.mesa_id AS TEXT)
              AND p.status NOT IN ('entregue', 'cancelado', 'rascunho')
          )
      `)
    ]);

    const now = new Date();
    const delayedOrders = activeOrdersRes.rows.filter(p => {
      if (isRegistroFuncionario({ is_funcionario: p.is_funcionario, mesa_tipo: p.m_mesa_tipo, mesa_numero: p.mesa_numero })) {
        return false;
      }
      let dateStr = p.created_str || '';
      if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
      const createdAt = new Date(dateStr);
      const diffMinutes = (now - createdAt) / 60000;
      p._diffMinutesExact = diffMinutes;
      return diffMinutes >= 10;
    });

    const delayedClosures = delayedClosureRes.rows.filter(p => {
      let dateStr = p.fechamento_str || '';
      if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
      const requestedAt = new Date(dateStr);
      return ((now - requestedAt) / 60000) >= 5;
    });

    const delayedAcessos = delayedAcessoRes.rows.filter(ca => {
      let dateStr = ca.criado_str || '';
      if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
      const createdAt = new Date(dateStr);
      return ((now - createdAt) / 60000) >= 5;
    });

    // Curto-circuito: se não há nenhum atraso, evita consultar sistema_config e push_subscriptions
    if (delayedOrders.length === 0 && delayedClosures.length === 0 && delayedAcessos.length === 0) {
      return;
    }

    const configMap = await getCachedSistemaConfigMap(
      query,
      'fcm_push',
      "SELECT chave, valor FROM sistema_config WHERE chave LIKE 'fcm_title_%' OR chave LIKE 'fcm_body_%' OR chave IN ('config_som_garcom', 'config_som_cozinha', 'config_som_motoboy', 'config_som_churrasco')",
      [],
      60
    );

    const resolveAtrasoTemplate = (evt, defaultT, defaultB, mesaFormatada, pId, limiteMinutos = 10) => {
      const altEvt = evt.replace(/-/g, '_');
      const pIdStr = String(pId || '').trim();
      let t = configMap[`fcm_title_${evt}`] || configMap[`fcm_title_${altEvt}`] || defaultT;
      let b = configMap[`fcm_body_${evt}`] || configMap[`fcm_body_${altEvt}`] || defaultB;
      if (limiteMinutos !== 10 && /há mais de 10 minutos/i.test(b)) {
        b = b.replace(/há mais de 10 minutos/gi, `há mais de ${limiteMinutos} minutos`);
      }
      const mapVars = (str, isBody = false) => {
        if (!str) return '';
        let out = str
          .replace(/{mesa}/g, mesaFormatada)
          .replace(/{pedido_id}/g, pIdStr)
          .replace(/\bMesa\s+(?=(?:BALC[ÃA]O|DELIVERY|Comanda\b|Mesa\b|Funcion[áa]rio\b))/gi, '');
        if (isBody && pIdStr && !out.includes('#' + pIdStr)) {
          if (/\bbalc[aã]o\b/i.test(out)) {
            out = out.replace(/\b(balc[aã]o)\b/i, `$1 #${pIdStr}`);
          } else {
            out = `#${pIdStr} • ${out}`;
          }
        }
        return out;
      };
      return { title: mapVars(t, false), body: mapVars(b, true) };
    };

    // 2. Busca inscrições push de dispositivos com status atualizado do colaborador (via cache)
    const subs = await fetchPushSubscriptionsWithStatus(query);

    // === NOVAS NOTIFICACOES: FECHAMENTO ATRASADO / AGUARDANDO CLIENTE ===

    for (const p of delayedClosures) {
      const isDeliveryOrder = p.garcom_id === 'DELIVERY';
      const mesaTipoClosure = String(p.m_mesa_tipo || '').toLowerCase();
      const isBalcaoClosure = !isDeliveryOrder && (
        p.garcom_id === 'ADMIN' ||
        mesaTipoClosure === 'balcao' ||
        !p.mesa_numero ||
        /^((comanda\s*)?balc[aã]o)\b/i.test(String(p.mesa_numero || '').trim())
      );
      const mesaName = isDeliveryOrder ? 'DELIVERY' : (p.mesa_numero ? (String(p.mesa_numero).toUpperCase().includes('MESA') ? p.mesa_numero : 'Mesa ' + p.mesa_numero) : 'BALCAO');
      const updateRes = await query("UPDATE pedidos SET notificado_atraso_fechamento = 1 WHERE id = ? AND (notificado_atraso_fechamento = 0 OR notificado_atraso_fechamento IS NULL)", [p.id]);
      if (updateRes.changes === 0) continue;

      const isSolicitadoCliente = p.solicitou_fechamento === 1 || p.solicitou_fechamento === true || p.solicitou_fechamento === 'true' || p.solicitou_fechamento === '1';

      // Dispara o WhatsApp diretamente do servidor
      const wppText = isSolicitadoCliente
        ? `⚠️ ATRASO: ${mesaName.toUpperCase()} #${p.id}\n\nSOLICITOU CONTA há mais de 5 minutos!`
        : `⚠️ ATRASO: ${mesaName.toUpperCase()} #${p.id}\n\nAGUARDANDO CLIENTE há mais de 5 minutos!`;

      const wppSent = await sendWhatsAppMessage(wppText, null, p.id).catch(err => {
        console.error("Erro ao enviar WhatsApp de atraso de fechamento do servidor:", err.message);
        return false;
      });

      if (!wppSent) {
        console.warn(`🔄 Revertendo flag notificado_atraso_fechamento para o pedido #${p.id} devido a falha no WhatsApp.`);
        await query("UPDATE pedidos SET notificado_atraso_fechamento = 0 WHERE id = ?", [p.id]);
      }

      const pushObj = isSolicitadoCliente
        ? resolveAtrasoTemplate(
            'fechamento-atrasado',
            '⚠️ CAIXA: FECHAMENTO ATRASADO!',
            'O fechamento da {mesa} foi solicitado pelo cliente há mais de 5 minutos e ainda não foi concluído!',
            mesaName,
            p.id
          )
        : resolveAtrasoTemplate(
            'aguardando-cliente-atrasado',
            '⚠️ CAIXA: AGUARDANDO CLIENTE!',
            'A {mesa} está aguardando o pagamento do cliente há mais de 5 minutos e ainda não foi concluída!',
            mesaName,
            p.id
          );
      const pushTitle = pushObj.title;
      const pushMsg = pushObj.body;
      
      // Toast pusher e FCM/WebPush para Garçom (nunca envia Balcão ou Comanda de Balcão ao Garçom)
      if (!isBalcaoClosure && typeof safePusherTrigger !== 'undefined') {
          await safePusherTrigger('garconnexpress', 'fechamento-atrasado', { pedido_id: p.id, mesa_numero: mesaName, mesa_tipo: mesaTipoClosure || null, mensagem: pushMsg });
      }

      const sentEndpoints = new Set();
      const pushPromises = [];
      for (const sub of (isBalcaoClosure ? [] : subs)) {
        const subGarcomIdStr = String(sub.garcom_id || '').trim();
        const matchGarcom = (p.garcom_id && subGarcomIdStr.toLowerCase() === String(p.garcom_id).trim().toLowerCase()) ||
                            (p.garcom_pk && subGarcomIdStr === String(p.garcom_pk).trim());
        if (sub.app_type !== 'garcom' || !matchGarcom) continue;
        if (!isPushSubscriptionElegivel(sub)) {
          console.log(`⏸️ Pulando FCM de fechamento atrasado para garçom ${sub.garcom_id} (pausado/deslogado/bloqueado)`);
          continue;
        }
        if (sentEndpoints.has(sub.endpoint)) continue;
        sentEndpoints.add(sub.endpoint);
        const isNativeSubAtraso = sub.is_native === 1 || sub.is_native === true || (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
        if (!isNativeSubAtraso) {
          const payload = JSON.stringify({ title: pushTitle, body: pushMsg, event: 'fechamento-atrasado' });
          const pushSubscription = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh || '', auth: sub.auth || '' } };
          pushPromises.push(
            webpush.sendNotification(pushSubscription, payload).catch(e => {
              if (e.statusCode === 410 || e.statusCode === 404 || e.message.includes('unsubscribed')) {
                  query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message));
              }
            })
          );
        } else {
          if (admin.apps.length > 0) {
            const activeSound = configMap['config_som_garcom'] || 'campainha_classica';
            const channelName = 'garcom_canal_' + activeSound + '';
            let fcmSoundFile = activeSound;
            if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

            const androidNotification = {
              channelId: channelName,
              defaultSound: activeSound === 'original',
              notificationPriority: 'PRIORITY_MAX'
            };
            if (activeSound !== 'mudo') {
              androidNotification.sound = fcmSoundFile;
            }

            const message = {
              notification: { title: pushTitle, body: pushMsg },
              data: { event: 'fechamento-atrasado', sound: fcmSoundFile, pedido_id: String(p.id) },
              android: { priority: 'high', notification: androidNotification },
              token: sub.endpoint
            };
            pushPromises.push(
              admin.messaging().send(message).catch(e => {
                console.error('Erro FCM Fechamento Atrasado:', e.message);
                if (e.code === 'messaging/invalid-registration-token' || e.code === 'messaging/registration-token-not-registered') {
                   query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message));
                }
              })
            );
          }
        }
      }
      await Promise.all(pushPromises);
    }

    // === NOVAS NOTIFICACOES: MESA EM AGUARDANDO CLIENTE SEM PEDIDO ATRASADA ===
    for (const ca of delayedAcessos) {
      const mesaName = ca.mesa_numero ? (String(ca.mesa_numero).toUpperCase().includes('MESA') ? ca.mesa_numero : 'Mesa ' + ca.mesa_numero) : 'BALCAO';
      const updateRes = await query("UPDATE codigos_acesso SET notificado_atraso_registro = 1 WHERE id = ? AND (notificado_atraso_registro = 0 OR notificado_atraso_registro IS NULL)", [ca.id]);
      if (updateRes.changes === 0) continue;

      // Dispara o WhatsApp diretamente do servidor
      const wppText = `⚠️ ALERTA: ${mesaName.toUpperCase()}\n\nCódigo ativo há mais de 5 minutos e o cliente ainda não enviou nenhum pedido!`;
      const wppSent = await sendWhatsAppMessage(wppText, null, null).catch(err => {
        console.error("Erro ao enviar WhatsApp de atraso de registro do cliente:", err.message);
        return false;
      });

      if (!wppSent) {
        console.warn(`🔄 Revertendo flag notificado_atraso_registro para o código #${ca.id} devido a falha no WhatsApp.`);
        await query("UPDATE codigos_acesso SET notificado_atraso_registro = 0 WHERE id = ?", [ca.id]);
      }

      const pushObj = resolveAtrasoTemplate(
        'aguardando-cliente-registro-atrasado',
        '🛎️ MESA AGUARDANDO CLIENTE',
        'A {mesa} está com o código de acesso ativo há mais de 5 minutos e nenhum pedido foi enviado ainda.',
        mesaName,
        null
      );
      const pushTitle = pushObj.title;
      const pushMsg = pushObj.body;

      // Toast pusher para o garçom
      if (typeof safePusherTrigger !== 'undefined') {
          await safePusherTrigger('garconnexpress', 'aguardando-cliente-registro-atrasado', { mesa_numero: mesaName, mensagem: pushMsg });
      }

      // Notificacoes FCM/WebPush para o Garçom responsável
      const sentEndpoints = new Set();
      const pushPromises = [];
      for (const sub of subs) {
        // Envia para o garçom atribuído à mesa
        const subGarcomIdStr = String(sub.garcom_id || '').trim();
        const matchGarcom = (ca.garcom_id && subGarcomIdStr.toLowerCase() === String(ca.garcom_id).trim().toLowerCase()) ||
                            (ca.garcom_pk && subGarcomIdStr === String(ca.garcom_pk).trim());
        if (sub.app_type !== 'garcom' || !matchGarcom) continue;
        if (!isPushSubscriptionElegivel(sub)) continue;
        if (sentEndpoints.has(sub.endpoint)) continue;
        sentEndpoints.add(sub.endpoint);

        const isNativeSubAtraso = sub.is_native === 1 || sub.is_native === true || (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
        if (!isNativeSubAtraso) {
          const payload = JSON.stringify({ title: pushTitle, body: pushMsg, event: 'aguardando-cliente-registro-atrasado' });
          const pushSubscription = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh || '', auth: sub.auth || '' } };
          pushPromises.push(
            webpush.sendNotification(pushSubscription, payload).catch(e => {
              if (e.statusCode === 410 || e.statusCode === 404 || e.message.includes('unsubscribed')) {
                  query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message));
              }
            })
          );
        } else {
          if (admin.apps.length > 0) {
            const activeSound = configMap['config_som_garcom'] || 'campainha_classica';
            const channelName = 'garcom_canal_' + activeSound + '';
            let fcmSoundFile = activeSound;
            if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

            const androidNotification = {
              channelId: channelName,
              defaultSound: activeSound === 'original',
              notificationPriority: 'PRIORITY_MAX'
            };
            if (activeSound !== 'mudo') {
              androidNotification.sound = fcmSoundFile;
            }

            const message = {
              notification: { title: pushTitle, body: pushMsg },
              data: { event: 'aguardando-cliente-registro-atrasado', sound: fcmSoundFile },
              android: { priority: 'high', notification: androidNotification },
              token: sub.endpoint
            };
            pushPromises.push(
              admin.messaging().send(message).catch(e => {
                console.error('Erro FCM Registro Atrasado:', e.message);
                if (e.code === 'messaging/invalid-registration-token' || e.code === 'messaging/registration-token-not-registered') {
                   query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message));
                }
              })
            );
          }
        }
      }
      await Promise.all(pushPromises);
    }
    if (delayedOrders.length === 0) return;

    for (const p of delayedOrders) {
      const diffMinExact = p._diffMinutesExact || 0;
      const isDelivery = p.garcom_id === 'DELIVERY';
      const isComanda = Number(p.is_comanda || p.m_is_comanda || 0) === 1;
      const mesaTipo = String(p.m_mesa_tipo || '').toLowerCase();
      const mesaName = isDelivery
        ? 'DELIVERY'
        : (p.is_funcionario
          ? `Funcionário: ${p.funcionario_nome || 'Colaborador'}`
          : (mesaTipo === 'balcao' && !p.mesa_numero
            ? 'BALCÃO'
            : formatarNomeMesaOuComanda(p.mesa_numero, isComanda ? 1 : 0)));

      // Verifica se o pedido atrasado tem itens para a cozinha ou churrasco
      let enviaCozinha = false;
      let enviaChurrasco = false;
      try {
        const itens = (await query("SELECT menu_id FROM pedido_itens WHERE pedido_id = ? AND LOWER(COALESCE(status, 'pendente')) NOT IN ('entregue', 'servido', 'cancelado')", [p.id])).rows;
        if (itens && itens.length > 0) {
          const itensIds = itens.map(i => i.menu_id);
          enviaCozinha = await checkTemItemCozinha(itensIds);
          enviaChurrasco = await checkTemItemChurrasco(itensIds);
        }
      } catch (e) {
        console.error("Erro ao checar itens da cozinha/churrasco no atraso:", e);
      }

      // Tempos alinhados ao Admin: Churrasco = 25 min, Cozinha = 20 min, Bebidas/Padrão = 10 min
      const limiteCozinha = 20;
      const limiteChurrasco = 25;
      const limiteGeral = enviaChurrasco ? limiteChurrasco : (enviaCozinha ? limiteCozinha : 10);

      const atrasoCozinhaPronto = enviaCozinha && diffMinExact >= limiteCozinha && Number(p.notificado_atraso_cozinha || 0) === 0;
      const atrasoChurrascoPronto = enviaChurrasco && diffMinExact >= limiteChurrasco && Number(p.notificado_atraso_churrasco || 0) === 0;
      const atrasoGeralPronto = diffMinExact >= limiteGeral && Number(p.notificado_atraso || 0) === 0;

      if (!atrasoCozinhaPronto && !atrasoChurrascoPronto && !atrasoGeralPronto) {
        continue;
      }

      const targets = [];

      if (atrasoGeralPronto) {
        const updateGeral = await query(
          (!enviaCozinha && !enviaChurrasco)
            ? "UPDATE pedidos SET notificado_atraso = 1, notificado_atraso_cozinha = 1, notificado_atraso_churrasco = 1 WHERE id = ? AND (notificado_atraso = 0 OR notificado_atraso IS NULL)"
            : "UPDATE pedidos SET notificado_atraso = 1 WHERE id = ? AND (notificado_atraso = 0 OR notificado_atraso IS NULL)",
          [p.id]
        );
        if (updateGeral.changes > 0) {
          const isBalcaoPedidoAtraso = p.garcom_id === 'ADMIN' || mesaTipo === 'balcao' || /^((comanda\s*)?balc[aã]o)\b/i.test(String(p.mesa_numero || '').trim());
          if (isDelivery) {
            const pushObj = resolveAtrasoTemplate(
              'pedido-atrasado-motoboy',
              '🔥 MOTOBOY: ENTREGA ATRASADA!',
              `O pedido de entrega #{pedido_id} está parado há mais de ${limiteGeral} minutos!`,
              mesaName,
              p.id,
              limiteGeral
            );
            targets.push({ app: 'motoboy', title: pushObj.title, msg: pushObj.body });
          } else if (!isBalcaoPedidoAtraso) {
            const pushObj = resolveAtrasoTemplate(
              'pedido-atrasado-garcom',
              '🔥 GARÇOM: PEDIDO ATRASADO!',
              `O pedido da {mesa} (#{pedido_id}) está parado há mais de ${limiteGeral} minutos!`,
              mesaName,
              p.id,
              limiteGeral
            );
            targets.push({ app: 'garcom', title: pushObj.title, msg: pushObj.body });
          }

          let dateStr = p.created_str || '';
          if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
          const createdAt = new Date(dateStr);
          const diffMinutes = Math.round((now - createdAt) / 60000);
          const wppText = `⚠️ ATRASO: ${mesaName.toUpperCase()} #${p.id}\n\nPEDIDO PENDENTE há ${diffMinutes} minutos!`;

          sendWhatsAppMessage(wppText, null, p.id).catch(err => {
            console.error("Erro ao enviar WhatsApp de atraso do servidor:", err.message);
          });
        }
      }

      if (atrasoCozinhaPronto) {
        const updateCoz = await query(
          "UPDATE pedidos SET notificado_atraso_cozinha = 1 WHERE id = ? AND COALESCE(notificado_atraso_cozinha, 0) = 0",
          [p.id]
        );
        if (updateCoz.changes > 0) {
          const pushObj = resolveAtrasoTemplate(
            'pedido-atrasado-cozinha',
            '🔥 COZINHA: PEDIDO ATRASADO!',
            'O pedido #{pedido_id} ({mesa}) está aguardando há mais de 20 minutos!',
            mesaName,
            p.id,
            limiteCozinha
          );
          targets.push({ app: 'cozinha', title: pushObj.title, msg: pushObj.body });
        }
      }

      if (atrasoChurrascoPronto) {
        const updateChur = await query(
          "UPDATE pedidos SET notificado_atraso_churrasco = 1 WHERE id = ? AND COALESCE(notificado_atraso_churrasco, 0) = 0",
          [p.id]
        );
        if (updateChur.changes > 0) {
          const pushObj = resolveAtrasoTemplate(
            'pedido-atrasado-churrasco',
            '🔥 CHURRASCO: PEDIDO ATRASADO!',
            'O pedido #{pedido_id} ({mesa}) do churrasco está aguardando há mais de 25 minutos!',
            mesaName,
            p.id,
            limiteChurrasco
          );
          targets.push({ app: 'churrasqueiro', title: pushObj.title, msg: pushObj.body });
        }
      }

      if (targets.length === 0) continue;

      const diffMinInt = Math.round(diffMinExact);

      // Envia notificações para todos os dispositivos correspondentes
      const sentEndpoints = new Set();
      for (const target of targets) {
        const targetApp = target.app;
        const pushTitle = target.title;
        const pushMsg = target.msg;

        let activeSound = 'notificacao';
        let channelName = 'pedidos';
        if (targetApp === 'garcom') {
          activeSound = configMap['config_som_garcom'] || 'campainha_classica';
          channelName = 'garcom_canal_' + activeSound + '';
        } else if (targetApp === 'cozinha') {
          activeSound = configMap['config_som_cozinha'] || 'sino_moderno';
          channelName = 'cozinha_canal_' + activeSound + '';
        } else if (targetApp === 'motoboy') {
          activeSound = configMap['config_som_motoboy'] || 'campainha_classica';
          channelName = 'motoboy_canal_' + activeSound + '';
        } else if (targetApp === 'churrasqueiro') {
          activeSound = configMap['config_som_churrasco'] || 'sino_moderno';
          channelName = 'churrasqueiro_canal_' + activeSound + '';
        }

        if (typeof safePusherTrigger !== 'undefined') {
          const eventName = targetApp === 'churrasqueiro' ? 'pedido-atrasado-churrasco' : `pedido-atrasado-${targetApp}`;
          await safePusherTrigger('garconnexpress', eventName, {
            pedido_id: p.id,
            mesa_numero: mesaName,
            mesa_id: p.mesa_id,
            mesa_tipo: mesaTipo || null,
            garcom_id: p.garcom_id,
            titulo: pushTitle,
            mensagem: pushMsg,
            minutos: diffMinInt,
            channel_id: channelName
          });
        }
        
        for (const sub of subs) {
          if (sub.app_type !== targetApp) continue;
          // Ignora dispositivos/usuários deslogados, bloqueados ou em modo PAUSA (fora da fila de atendimento)
          if (!isPushSubscriptionElegivel(sub)) continue;
          if (sentEndpoints.has(sub.endpoint)) continue;
          sentEndpoints.add(sub.endpoint);

          const isNativeSubAtraso = sub.is_native === 1 || sub.is_native === true ||
            (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
          if (!isNativeSubAtraso) {
            // Web Push (navegador / PWA)
            const payload = JSON.stringify({ title: pushTitle, body: pushMsg, event: 'pedido-atrasado' });
            const pushSubscription = {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh || '', auth: sub.auth || '' }
            };
            await webpush.sendNotification(pushSubscription, payload).catch(e => { if (e.statusCode === 410 || e.statusCode === 404 || e.message.includes('unexpected response code') || e.message.includes('unsubscribed')) { console.log('Removendo endpoint inativo (Atraso)'); query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message)); } });
          } else {
            if (admin.apps.length > 0) {
              let fcmSoundFile = activeSound;
              if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

              const androidNotification = {
                channelId: channelName,
                defaultSound: activeSound === 'original',
                notificationPriority: 'PRIORITY_MAX',
                icon: 'ic_stat_notification',
                color: '#e74c3c',
                defaultVibrateTimings: true,
                defaultLightSettings: true,
                tag: `${targetApp}_atraso_${p.id}`
              };
              if (activeSound !== 'mudo') {
                androidNotification.sound = fcmSoundFile;
              }

              const atrasoEventName = targetApp === 'churrasqueiro' ? 'pedido-atrasado-churrasco' : `pedido-atrasado-${targetApp}`;
              const message = {
                notification: { title: pushTitle, body: pushMsg },
                data: {
                  event: atrasoEventName,
                  sound: activeSound !== 'mudo' ? fcmSoundFile : '',
                  pedido_id: String(p.id),
                  status: 'atrasado',
                  title: String(pushTitle),
                  body: String(pushMsg),
                  mesa_numero: String(mesaName),
                  channel_id: String(channelName)
                },
                android: {
                  priority: 'high',
                  notification: androidNotification
                },
                token: sub.endpoint
              };
              let firebaseAppToUse = admin;
              if (targetApp === 'motoboy' && admin.apps.find(a => a.name === 'motoboy')) {
                firebaseAppToUse = admin.app('motoboy');
              } else if (targetApp === 'cozinha' && admin.apps.find(a => a.name === 'cozinha')) {
                firebaseAppToUse = admin.app('cozinha');
              } else if (targetApp === 'churrasqueiro' && admin.apps.find(a => a.name === 'churrasqueiro')) {
                firebaseAppToUse = admin.app('churrasqueiro');
              }
              
              console.log(`📡 [Push Dispatch][FCM-Atraso] pId=${p.id} app=${targetApp} subId=${sub.id} garcom_id=${sub.garcom_id} tag=${androidNotification.tag}`);
              await firebaseAppToUse.messaging().send(message).catch(e => console.error('Erro FCM Atraso:', e.message));
            }
          }
        }
      }
    }
  } catch (error) {
    console.error('Erro ao verificar pedidos atrasados internamente:', error);
  }
}

async function checkAndSendScheduledFCM() {
  // Verifica rapidamente via cache se há algum evento agendado vencido antes de adquirir lock no banco
  try {
    const rawEvents = await getCachedSistemaConfig(query, 'fcm_custom_events', 120);
    if (!rawEvents) return;
    const preLista = JSON.parse(rawEvents);
    if (!Array.isArray(preLista) || preLista.length === 0) return;
    const preNow = new Date();
    const temPendente = preLista.some(ev => {
      if (!ev || !ev.ativo || !ev.agendadoPara) return false;
      let jaDisparadoHoje = false;
      if (ev.recorrente && ev.ultimoDisparo) {
        jaDisparadoHoje = new Date(ev.ultimoDisparo).toDateString() === preNow.toDateString();
      }
      if (ev.enviado && !(ev.recorrente && !jaDisparadoHoje)) return false;
      return new Date(ev.agendadoPara) <= preNow;
    });
    if (!temPendente) return;
  } catch (preErr) {
    // Segue para leitura direta se houver JSON inválido em cache
  }

  const nowMs = Date.now();
  let lockAcquired;
  try {
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('fcm_agenda_lock', '0') ON CONFLICT DO NOTHING");
      lockAcquired = await query(
        "UPDATE sistema_config SET valor = ? WHERE chave = 'fcm_agenda_lock' AND (? - CAST(valor AS BIGINT) > 45000 OR valor = '0')",
        [String(nowMs), nowMs]
      );
    } else {
      await query("INSERT OR IGNORE INTO sistema_config (chave, valor) VALUES ('fcm_agenda_lock', '0')");
      lockAcquired = await query(
        "UPDATE sistema_config SET valor = ? WHERE chave = 'fcm_agenda_lock' AND (? - CAST(valor AS INTEGER) > 45000 OR valor = '0')",
        [String(nowMs), nowMs]
      );
    }
    
    if (lockAcquired.changes === 0) {
      return; // Concorrência detectada: outra thread/processo já está processando os agendamentos.
    }
  } catch (err) {
    console.error('Erro ao verificar lock do agendador FCM:', err.message);
    return;
  }

  try {
    const configMap = await getCachedSistemaConfigMap(
      query,
      'som_global',
      "SELECT chave, valor FROM sistema_config WHERE chave IN ('config_som_garcom', 'config_som_cozinha', 'config_som_motoboy', 'config_som_churrasco', 'config_som_admin', 'config_som_whatsapp')",
      [],
      60
    );

    const r = (await query("SELECT valor FROM sistema_config WHERE chave = 'fcm_custom_events'")).rows;
    if (!r || r.length === 0 || !r[0].valor) {
      return;
    }
    
    let lista = JSON.parse(r[0].valor);
    if (!Array.isArray(lista) || lista.length === 0) {
      return;
    }
    
    const now = new Date();
    let mudou = false;
    
    for (const ev of lista) {
      // Se for recorrente, checa se já disparou hoje (para evitar loops caso o agendador rode mais de uma vez no mesmo minuto/dia)
      let jaDisparadoHoje = false;
      if (ev.recorrente && ev.ultimoDisparo) {
        const dUltimo = new Date(ev.ultimoDisparo);
        jaDisparadoHoje = dUltimo.toDateString() === now.toDateString();
      }

      if (ev.ativo && ev.agendadoPara && (!ev.enviado || (ev.recorrente && !jaDisparadoHoje))) {
        const dataAgenda = new Date(ev.agendadoPara);
        if (dataAgenda <= now) {
          console.log(`⏰ [Agendador FCM] Disparando evento agendado (Recorrente: ${!!ev.recorrente}): ${ev.nome}`);
          
          const targets = ev.destinatario === 'todos' ? ['garcom', 'cozinha', 'motoboy', 'churrasqueiro'] : [ev.destinatario];
          let totalEnviados = 0;
          
          const sentEndpointsSched = new Set();
          const promises = [];
          for (const dest of targets) {
            const subs = await fetchPushSubscriptionsWithStatus(query, dest);
            for (const sub of subs) {
              if (!isPushSubscriptionElegivel(sub)) continue;
              if (sentEndpointsSched.has(sub.endpoint)) continue;
              sentEndpointsSched.add(sub.endpoint);
              const isNativeSub = sub.is_native === 1 || sub.is_native === true || (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
              if (isNativeSub && admin.apps.length > 0) {
                let activeSound = 'notificacao';
                let channelName = 'pedidos';
                if (dest === 'garcom') {
                  activeSound = configMap['config_som_garcom'] || 'campainha_classica';
                  channelName = 'garcom_canal_' + activeSound + '';
                } else if (dest === 'cozinha') {
                  activeSound = configMap['config_som_cozinha'] || 'sino_moderno';
                  channelName = 'cozinha_canal_' + activeSound + '';
                } else if (dest === 'motoboy') {
                  activeSound = configMap['config_som_motoboy'] || 'campainha_classica';
                  channelName = 'motoboy_canal_' + activeSound + '';
                } else if (dest === 'churrasqueiro') {
                  activeSound = configMap['config_som_churrasco'] || 'sino_moderno';
                  channelName = 'churrasqueiro_canal_' + activeSound + '';
                }


                let fcmSoundFile = activeSound;
                if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

                let androidNotification = { 
                  channelId: channelName, 
                  defaultSound: activeSound === 'original',
                  notificationPriority: 'PRIORITY_MAX'
                };
                if (activeSound !== 'mudo') {
                  androidNotification.sound = fcmSoundFile;
                }

                const message = {
                  notification: { title: ev.titulo, body: ev.corpo },
                  data: { 
                    event: 'custom-fcm-agendado', 
                    sound: activeSound !== 'mudo' ? fcmSoundFile : '', 
                    event_id: ev.id 
                  },
                  android: { 
                    priority: 'high', 
                    notification: androidNotification 
                  },
                  apns: {
                    payload: {
                      aps: {
                        sound: activeSound !== 'mudo' ? (activeSound === 'original' ? 'notificacao.caf' : activeSound + '.caf') : '',
                        badge: 1
                      }
                    }
                  },
                  token: sub.endpoint
                };
                let firebaseApp = admin;
                if (dest === 'motoboy' && admin.apps.find(a => a.name === 'motoboy')) firebaseApp = admin.app('motoboy');
                else if (dest === 'cozinha' && admin.apps.find(a => a.name === 'cozinha')) firebaseApp = admin.app('cozinha');
                else if (dest === 'churrasqueiro' && admin.apps.find(a => a.name === 'churrasqueiro')) firebaseApp = admin.app('churrasqueiro');
                
                promises.push(
                  firebaseApp.messaging().send(message)
                    .then(() => { totalEnviados++; })
                    .catch(err => console.error('Erro FCM Agendado:', err.message))
                );
              }
            }
          }
          await Promise.all(promises);
          
          ev.ultimoDisparo = now.toISOString();
          ev.disparadoEm = now.toISOString();
          ev.alcanceTotal = totalEnviados;

          if (ev.recorrente) {
            const proximaData = new Date(dataAgenda);
            if (ev.frequencia === 'diaria') {
              while (proximaData <= now) proximaData.setDate(proximaData.getDate() + 1);
            } else if (ev.frequencia === 'semanal') {
              while (proximaData <= now) proximaData.setDate(proximaData.getDate() + 7);
            } else if (ev.frequencia === 'customizada' && Array.isArray(ev.diasSemana) && ev.diasSemana.length > 0) {
              while (proximaData <= now || !ev.diasSemana.includes(proximaData.getDay())) {
                proximaData.setDate(proximaData.getDate() + 1);
              }
            } else {
              while (proximaData <= now) proximaData.setDate(proximaData.getDate() + 1);
            }
            ev.agendadoPara = proximaData.toISOString();
            ev.enviado = false;
          } else {
            ev.enviado = true;
          }
          mudou = true;
        }
      }
    }
    
    if (mudou) {
      const valor = JSON.stringify(lista);
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES ('fcm_custom_events', $1) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('fcm_custom_events', ?)", [valor]);
      }
      invalidateSistemaConfigCache('fcm_custom_events');
      console.log(`⏰ [Agendador FCM] Lista de agendados atualizada no banco.`);
    }
  } catch (error) {
    console.error('Erro no agendador de FCM:', error.message);
  } finally {
    // Libera o lock após terminar o processamento
    try {
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES ('fcm_agenda_lock', '0') ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor");
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('fcm_agenda_lock', '0')");
      }
    } catch (e) {
      console.error('Erro ao liberar lock do agendador FCM:', e.message);
    }
  }
}

// --- ROTA DEBUG / ADMIN: INSPECIONA E REMOVE TOKENS NO BANCO ---
app.get('/api/debug/push-subs', isAdmin, ensureDbInitialized, async (req, res) => {
  try {
    const subs = (await query(
      "SELECT id, garcom_id, app_type, is_native, COALESCE(pausado, 0) as pausado, LENGTH(endpoint) as endpoint_len, SUBSTR(endpoint, 1, 30) as endpoint_preview, created_at FROM push_subscriptions ORDER BY created_at DESC LIMIT 50"
    )).rows;
    const resumoMap = {};
    for (const s of subs) {
      const appType = s.app_type || 'desconhecido';
      const isNative = (s.is_native === 1 || s.is_native === true) ? 1 : 0;
      const pausado = (s.pausado === 1 || s.pausado === true || s.pausado === '1') ? 1 : 0;
      const key = `${appType}|${isNative}|${pausado}`;
      if (!resumoMap[key]) {
        resumoMap[key] = { app_type: appType, is_native: isNative, pausado, total: 0 };
      }
      resumoMap[key].total += 1;
    }
    res.json({ total: subs.length, resumo: Object.values(resumoMap), subs });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/debug/push-subs/:id', isAdmin, ensureDbInitialized, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID de inscrição inválido.' });
    }
    const delRes = await query("DELETE FROM push_subscriptions WHERE id = ?", [id]);
    invalidatePushSubsCache();
    res.json({ success: true, id, deleted: delRes.changes || 0 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- LIMPEZA AUTOMÁTICA DE PEDIDOS ANTIGOS (RETENÇÃO DE 30 DIAS) ---
let lastPurgaHistoricoMemoryMs = 0;
async function purgarHistoricoAntigo30Dias(forcar = false) {
  const agoraMs = Date.now();
  if (!forcar && agoraMs - lastPurgaHistoricoMemoryMs < 6 * 60 * 60 * 1000) {
    return { removidos: 0, skipped: true };
  }
  try {
    const hoje = new Date().toISOString().substring(0, 10);
    if (!forcar) {
      const ultimaPurga = await getCachedSistemaConfig(query, 'ultima_purga_30d', 21600);
      if (ultimaPurga === hoje) {
        lastPurgaHistoricoMemoryMs = agoraMs;
        return { removidos: 0, skipped: true };
      }
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES ('ultima_purga_30d', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [hoje]);
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('ultima_purga_30d', ?)", [hoje]);
      }
      invalidateSistemaConfigCache('ultima_purga_30d');
    }
    lastPurgaHistoricoMemoryMs = agoraMs;

    const dataCorte = new Date();
    dataCorte.setDate(dataCorte.getDate() - 30);
    const dataCorteIso = dataCorte.toISOString();

    const checkRes = await query(
      "SELECT id FROM pedidos WHERE status IN ('entregue', 'cancelado') AND created_at < ? LIMIT 1",
      [dataCorteIso]
    );

    if (!checkRes.rows || checkRes.rows.length === 0) {
      return { removidos: 0 };
    }

    await query(
      "DELETE FROM pedido_itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE status IN ('entregue', 'cancelado') AND created_at < ?)",
      [dataCorteIso]
    );
    await query(
      "DELETE FROM pagamentos WHERE pedido_id IN (SELECT id FROM pedidos WHERE status IN ('entregue', 'cancelado') AND created_at < ?)",
      [dataCorteIso]
    );
    const delRes = await query(
      "DELETE FROM pedidos WHERE status IN ('entregue', 'cancelado') AND created_at < ?",
      [dataCorteIso]
    );

    const count = delRes.changes || (delRes.rows ? delRes.rows.length : 0);
    console.log(`🧹 [Histórico 30 Dias] Auto-limpeza concluída: ${count} pedido(s) com mais de 30 dias removido(s).`);
    return { removidos: count };
  } catch (err) {
    console.error('⚠️ [Histórico 30 Dias] Falha na auto-limpeza de 30 dias:', err.message);
    return { removidos: 0, erro: err.message };
  }
}

// --- ROTA CRON MANUAL DE MONITORAMENTO DE PEDIDOS ATRASADOS (>10 MIN) ---
app.get('/api/cron/check-delayed-orders', ensureDbInitialized, async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers['authorization'];
  const isVercelCron = req.headers['x-vercel-cron'] === '1' || (req.headers['user-agent'] && req.headers['user-agent'].includes('vercel-cron'));

  if (!isVercelCron && (!cronSecret || !authHeader || authHeader !== `Bearer ${cronSecret}`)) {
    return res.status(401).json({ error: 'Unauthorized cron request. CRON_SECRET or Vercel Cron header must be provided.' });
  }
  await checkAndNotifyDelayedOrders();
  await checkAndSendScheduledFCM();
  await purgarHistoricoAntigo30Dias();
  res.json({ message: "Verificação de atrasos e agendamentos executada." });
});

// --- ROTA DE TESTE: Dispara uma mensagem de atraso fictícia para o WhatsApp de notificação ---
app.post('/api/whatsapp/test-delay', isAdmin, async (req, res) => {
  try {
    const texto = req.body?.texto || `🧪 TESTE DE ATRASO\n\n⚠️ Mesa TESTE #999\n\nPEDIDO PENDENTE há 10 minutos!\n\n_Mensagem de teste disparada manualmente._`;
    const sent = await sendWhatsAppMessage(texto);
    if (sent) {
      return res.json({ ok: true, message: 'Mensagem de teste enviada com sucesso via WhatsApp!' });
    } else {
      return res.status(503).json({ ok: false, message: 'Falha no envio: bot desconectado ou número não configurado.' });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
});

// Helper para buscar taxa de serviço dinamicamente (com cache de 60s)
async function getTaxaServicoMultiplicador() {
  try {
    const val = await getCachedSistemaConfig(query, 'taxa_servico', 60);
    if (val) {
      const taxa = parseFloat(val);
      if (!isNaN(taxa)) return 1 + (taxa / 100);
    }
  } catch (e) {
    console.error("Erro ao buscar taxa de serviço:", e);
  }
  return 1.10; // default 10%
}

// Consolidação de itens idênticos (mesmo produto, observação, status e preço)
async function consolidarItensPedido(pedidoId, customQuery = query) {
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
}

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

const recentStockAlertsMap = new Map();
async function verificarEstoqueBaixo(menuId) {
  try {
    // Busca enviar_cozinha e categoria para rotear o push nativo corretamente
    const item = (await query("SELECT id, nome, estoque, enviar_cozinha, categoria FROM menu WHERE id = ?", [menuId])).rows[0];
    if (item && item.estoque !== -1 && item.estoque <= 5) {
      const lastAlert = recentStockAlertsMap.get(item.id) || 0;
      if (Date.now() - lastAlert < 60000) return; // Evita disparar alerta repetido para o mesmo item em menos de 60s
      recentStockAlertsMap.set(item.id, Date.now());

      const tipo = item.estoque === 0 ? '🚨 ESTOQUE ZERADO' : '⚠️ ESTOQUE BAIXO';
      const msg  = item.estoque === 0
        ? `🚨 ESTOQUE ZERADO: O produto "${item.nome}" acabou!`
        : `⚠️ ESTOQUE BAIXO: ${item.nome} — restam apenas ${item.estoque} un.`;
      console.log(`${tipo} | ${item.nome} (${item.estoque} un)`);
      // O safePusherTrigger dispara o WebSocket Pusher (→ Painel ADM) E o FCM nativo (→ Cozinha/Churrasco)
      await safePusherTrigger('garconnexpress', 'estoque-baixo', {
        id: item.id,
        nome: item.nome,
        estoque: item.estoque,
        enviar_cozinha: item.enviar_cozinha,
        categoria: item.categoria,
        mensagem: msg
      });
    }
  } catch (e) {
    console.error("Erro ao verificar estoque baixo:", e);
  }
}

// ─── HELPER: Abate Estoque com Ficha Técnica ────────────────────────────────
async function abaterEstoquePorFichaTecnica(menuId, quantidadeVendida, tx = null) {
  const dbQuery = tx || query;
  const changedIds = [];
  try {
    const ficha = (await dbQuery(
      'SELECT ingrediente_id, quantidade FROM ficha_tecnica WHERE menu_id = ?',
      [menuId]
    )).rows;

    if (ficha && ficha.length > 0) {
      for (const linha of ficha) {
        const qtdDesconto = linha.quantidade * quantidadeVendida;
        const upd = await dbQuery(
          'UPDATE menu SET estoque = CASE WHEN estoque - ? < 0 THEN 0 ELSE estoque - ? END WHERE id = ? AND estoque IS NOT NULL AND estoque != -1',
          [qtdDesconto, qtdDesconto, linha.ingrediente_id]
        );
        if (upd && upd.changes > 0) {
          changedIds.push(linha.ingrediente_id);
          await verificarEstoqueBaixo(linha.ingrediente_id);
        }
      }
    } else {
      const upd = await dbQuery(
        'UPDATE menu SET estoque = CASE WHEN estoque - ? < 0 THEN 0 ELSE estoque - ? END WHERE id = ? AND estoque IS NOT NULL AND estoque != -1',
        [quantidadeVendida, quantidadeVendida, menuId]
      );
      if (upd && upd.changes > 0) {
        changedIds.push(menuId);
        await verificarEstoqueBaixo(menuId);
      }
    }
  } catch (e) {
    console.error('Erro ao abater estoque por ficha técnica:', e.message);
    const updFallback = await dbQuery(
      'UPDATE menu SET estoque = CASE WHEN estoque - ? < 0 THEN 0 ELSE estoque - ? END WHERE id = ? AND estoque IS NOT NULL AND estoque != -1',
      [quantidadeVendida, quantidadeVendida, menuId]
    ).catch(() => null);
    if (updFallback && updFallback.changes > 0) {
      changedIds.push(menuId);
    }
  }
  return changedIds;
}

// ─── HELPER: Devolve Estoque com Ficha Técnica ──────────────────────────────
async function retornarEstoquePorFichaTecnica(menuId, quantidadeRetornada, tx = null) {
  const dbQuery = tx || query;
  const changedIds = [];
  try {
    const ficha = (await dbQuery(
      'SELECT ingrediente_id, quantidade FROM ficha_tecnica WHERE menu_id = ?',
      [menuId]
    )).rows;

    if (ficha && ficha.length > 0) {
      for (const linha of ficha) {
        const qtdRetorno = linha.quantidade * quantidadeRetornada;
        const upd = await dbQuery(
          'UPDATE menu SET estoque = estoque + ? WHERE id = ? AND estoque IS NOT NULL AND estoque != -1',
          [qtdRetorno, linha.ingrediente_id]
        );
        if (upd && upd.changes > 0) {
          changedIds.push(linha.ingrediente_id);
        }
      }
    } else {
      const upd = await dbQuery(
        'UPDATE menu SET estoque = estoque + ? WHERE id = ? AND estoque IS NOT NULL AND estoque != -1',
        [quantidadeRetornada, menuId]
      );
      if (upd && upd.changes > 0) {
        changedIds.push(menuId);
      }
    }
  } catch (e) {
    console.error('Erro ao retornar estoque por ficha técnica:', e.message);
    const updFallback = await dbQuery(
      'UPDATE menu SET estoque = estoque + ? WHERE id = ? AND estoque IS NOT NULL AND estoque != -1',
      [quantidadeRetornada, menuId]
    ).catch(() => null);
    if (updFallback && updFallback.changes > 0) {
      changedIds.push(menuId);
    }
  }
  return changedIds;
}

/**
 * Emite atualização incremental de estoque via Pusher somente quando algum produto com
 * estoque controlado (estoque != -1) teve o saldo alterado.
 */
async function emitirAtualizacaoEstoqueSeNecessario(changedMenuIds) {
  const uniqueIds = [...new Set((changedMenuIds || []).filter(Boolean).map(id => Number(id)).filter(n => !isNaN(n)))];
  if (uniqueIds.length === 0) return false;
  invalidateMenuCache();
  try {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const res = await query(`SELECT id, estoque FROM menu WHERE id IN (${placeholders})`, uniqueIds);
    const stocks = (res.rows || []).map(r => ({ id: r.id, estoque: r.estoque }));
    if (stocks.length > 0) {
      await safePusherTrigger('garconnexpress', 'menu-atualizado', { onlyStock: true, stocks });
      return true;
    }
  } catch (err) {
    console.warn('⚠️ Erro ao emitir atualização incremental de estoque:', err.message);
  }
  return false;
}

// ─── HELPER: Valida se há Estoque Disponível (Incluindo Ficha Técnica) ───────
async function verificarEstoqueDisponivel(menuId, quantidadeDesejada, tx = null) {
  const dbQuery = tx || query;
  try {
    const lockSuffix = (tx && isPostgres) ? ' FOR UPDATE' : '';
    
    const ficha = (await dbQuery(
      `SELECT ft.ingrediente_id, ft.quantidade, m.nome, m.estoque, m.unidade FROM ficha_tecnica ft JOIN menu m ON ft.ingrediente_id = m.id WHERE ft.menu_id = ?${lockSuffix}`,
      [menuId]
    )).rows;

    if (ficha && ficha.length > 0) {
      for (const linha of ficha) {
        if (linha.estoque !== null && linha.estoque !== undefined && linha.estoque !== -1) {
          const totalNecessario = linha.quantidade * quantidadeDesejada;
          if (linha.estoque < totalNecessario) {
            return {
              disponivel: false,
              erro: `⚠️ O ingrediente "${linha.nome}" está com estoque insuficiente.\n\nNecessário para este pedido: ${totalNecessario} ${linha.unidade || 'un'}\nDisponível no estoque: ${linha.estoque} ${linha.unidade || 'un'}`
            };
          }
        }
      }
    } else {
      const p = (await dbQuery(`SELECT nome, estoque, unidade FROM menu WHERE id = ?${lockSuffix}`, [menuId])).rows[0];
      if (p && p.estoque !== null && p.estoque !== undefined && p.estoque !== -1 && p.estoque < quantidadeDesejada) {
        return {
          disponivel: false,
          erro: `⚠️ O produto "${p.nome}" não possui estoque suficiente para esta venda.\n\nDisponível atual: ${p.estoque} ${p.unidade || 'un'}`
        };
      }
    }
    return { disponivel: true };
  } catch (e) {
    console.error('Erro ao verificar estoque disponível:', e.message);
    return { disponivel: true }; // Em caso de erro, permite a venda por segurança
  }
}

async function sendPushToGarcons(title, body, event = 'geral', dataExtra = {}, targetGarcomId = null) {
  try {
    let subs = await fetchPushSubscriptionsWithStatus(query, 'garcom');
    subs = subs.filter(sub => isPushSubscriptionElegivel(sub));

    // Se a notificação for direcionada a um garçom específico que atendia a mesa
    if (targetGarcomId && targetGarcomId !== 'ADMIN' && targetGarcomId !== 'DELIVERY' && targetGarcomId !== 'QRCODE') {
      const garcomRes = await query(
        "SELECT usuario, CAST(id AS TEXT) as id_str FROM garcons WHERE usuario = ? OR CAST(id AS TEXT) = ?",
        [String(targetGarcomId), String(targetGarcomId)]
      );
      if (garcomRes.rows && garcomRes.rows.length > 0) {
        const gUser = String(garcomRes.rows[0].usuario || '').trim().toLowerCase();
        const gId = String(garcomRes.rows[0].id_str || '').trim();
        subs = subs.filter(sub => {
          const sId = String(sub.garcom_id || '').trim();
          return sId === gId || sId.toLowerCase() === gUser || sId === 'ADMIN' || sId.startsWith('admin:');
        });
      }
    }

    if (subs.length === 0) return;

    const configData = (await query("SELECT chave, valor FROM sistema_config WHERE chave IN ('config_som_garcom')")).rows;
    const configMap = {};
    for (const r of configData) configMap[r.chave] = r.valor;
    const activeSound = configMap['config_som_garcom'] || 'campainha_classica';
    let fcmSoundFile = activeSound === 'original' ? 'notificacao' : activeSound;

    const sentEndpoints = new Set();
    const pushPromises = [];

    for (const sub of subs) {
      if (sentEndpoints.has(sub.endpoint)) continue;
      sentEndpoints.add(sub.endpoint);

      const isNativeSub = sub.is_native === 1 || sub.is_native === true || (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
      if (!isNativeSub) {
        const payload = JSON.stringify({ title, body, event, ...dataExtra });
        const pushSubscription = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh || '', auth: sub.auth || '' } };
        pushPromises.push(
          webpush.sendNotification(pushSubscription, payload).catch(e => {
            if (e.statusCode === 410 || e.statusCode === 404 || e.message?.includes('unsubscribed')) {
              query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message));
            }
          })
        );
      } else {
        if (admin.apps.length > 0) {
          const channelName = 'garcom_canal_' + fcmSoundFile + '';
          const androidNotification = {
            channelId: channelName,
            defaultSound: activeSound === 'original',
            notificationPriority: 'PRIORITY_MAX'
          };
          if (activeSound !== 'mudo') {
            androidNotification.sound = fcmSoundFile;
          }

          const message = {
            notification: { title, body },
            data: { event, sound: fcmSoundFile, ...dataExtra },
            android: { priority: 'high', notification: androidNotification },
            token: sub.endpoint
          };
          pushPromises.push(
            admin.messaging().send(message).catch(e => {
              if (e.code === 'messaging/invalid-registration-token' || e.code === 'messaging/registration-token-not-registered') {
                query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(err => console.error(err.message));
              }
            })
          );
        }
      }
    }

    await Promise.all(pushPromises);
    console.log(`📡 [Push Garçom] Notificação '${title}' enviada para ${sentEndpoints.size} dispositivos.`);
  } catch (err) {
    console.error('❌ Erro ao enviar Push aos garçons:', err.message);
  }
}

function formatarNumeroBalcaoComanda(numero) {
  const cleanBalc = String(numero || '').replace(/🏪/g, '').replace(/^((comanda\s*balc[aã]o|balc[aã]o|balcao)\s*:?\s*)+/gi, '').trim();
  return cleanBalc ? `Comanda Balcão ${cleanBalc}` : 'BALCÃO';
}

/**
 * Formata resumo textual de itens recem-entregues para exibir no sininho e push.
 */
function formatarDetalhesItensEntregues(itensRows) {
  if (!Array.isArray(itensRows) || itensRows.length === 0) return null;
  const partes = itensRows.map(i => `${i.quantidade || 1}x ${i.nome || `Item #${i.menu_id || ''}`}`);
  return `✅ Entregue: ${partes.join(', ')}`;
}

/**
 * Normaliza lista de itens para payload de notificacoes em tempo real.
 */
function normalizarItensParaNotificacao(itensRows) {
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
}

/**
 * Busca itens ativos do pedido com nome no cardapio para enriquecer notificacoes.
 */
async function buscarItensPedidoParaNotificacao(pedidoId) {
  if (!pedidoId) return [];
  const res = await query(
    "SELECT pi.menu_id, pi.quantidade, pi.status, COALESCE(m.nome, 'Item') as nome FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? AND LOWER(COALESCE(pi.status, 'pendente')) != 'cancelado'",
    [pedidoId]
  );
  return normalizarItensParaNotificacao(res.rows || []);
}

/**
 * Calcula alteracoes de quantidade, substituicoes, observacao, preco especial e entrega ao editar um pedido.
 */
function calcularDetalhesEdicaoPedido({ itensAtuais, novosItens, menuMap, obsPedidoAntes, obsPedidoDepois, req }) {
  const atuaisMap = {};
  const linhasAtuaisPorMenu = {};
  const novosMap = {};
  const linhasNovasPorMenu = {};
  const isAdminUser = req && req.user && (req.user.role === 'admin' || req.user.role === 'administrador');

  (itensAtuais || []).forEach(i => {
    const qty = parseInt(i.quantidade, 10) || 0;
    if (qty <= 0) return;
    atuaisMap[i.menu_id] = (atuaisMap[i.menu_id] || 0) + qty;
    const pMenu = menuMap[i.menu_id];
    const precoFallback = pMenu ? (parseFloat(pMenu.preco) || 0) : 0;
    const precoItem = (i.preco !== undefined && i.preco !== null && !isNaN(parseFloat(i.preco))) ? parseFloat(i.preco) : precoFallback;
    if (!linhasAtuaisPorMenu[i.menu_id]) linhasAtuaisPorMenu[i.menu_id] = [];
    linhasAtuaisPorMenu[i.menu_id].push({
      qtd: qty,
      obs: String(i.observacao || '').trim(),
      preco: precoItem,
      status: String(i.status || 'pendente').toLowerCase()
    });
  });

  (novosItens || []).forEach(i => {
    const qty = parseInt(i.quantidade, 10) || 0;
    if (qty <= 0) return;
    novosMap[i.menu_id] = (novosMap[i.menu_id] || 0) + qty;
    const pMenu = menuMap[i.menu_id];
    const precoPadrao = pMenu ? (parseFloat(pMenu.preco) || 0) : 0;
    let precoFinal = precoPadrao;
    if (isAdminUser && i.preco !== undefined && i.preco !== null && i.preco !== '') {
      const parsed = parseFloat(i.preco);
      if (!isNaN(parsed) && parsed >= 0) precoFinal = Math.round(parsed * 100) / 100;
    }
    if (!linhasNovasPorMenu[i.menu_id]) linhasNovasPorMenu[i.menu_id] = [];
    linhasNovasPorMenu[i.menu_id].push({
      qtd: qty,
      obs: String(i.observacao || '').trim(),
      preco: precoFinal,
      status: String(i.status || 'pendente').toLowerCase()
    });
  });

  const adicionados = [];
  const removidos = [];
  const ajustesDetalhados = [];
  const entreguesAlterados = [];
  const addAjusteUnico = (txt) => {
    if (txt && !ajustesDetalhados.includes(txt)) ajustesDetalhados.push(txt);
  };

  for (const menuId in novosMap) {
    const novaQtd = novosMap[menuId];
    const antigaQtd = atuaisMap[menuId] || 0;
    const pMenu = menuMap[menuId];
    const nomeItem = pMenu ? pMenu.nome : `Item #${menuId}`;
    const catItem = pMenu ? pMenu.categoria : '';
    const envCoz = pMenu ? pMenu.enviar_cozinha : 1;
    const envChur = pMenu ? pMenu.enviar_churrasco : 0;
    if (antigaQtd === 0) {
      adicionados.push({ menu_id: parseInt(menuId, 10), nome: nomeItem, qtd: novaQtd, categoria: catItem, enviar_cozinha: envCoz, enviar_churrasco: envChur });
    } else {
      if (novaQtd > antigaQtd) {
        adicionados.push({ menu_id: parseInt(menuId, 10), nome: nomeItem, qtd: novaQtd - antigaQtd, categoria: catItem, enviar_cozinha: envCoz, enviar_churrasco: envChur });
      } else if (novaQtd < antigaQtd) {
        removidos.push({ menu_id: parseInt(menuId, 10), nome: nomeItem, qtd: antigaQtd - novaQtd, categoria: catItem, enviar_cozinha: envCoz, enviar_churrasco: envChur });
      }

      // Pareia linhas com mesma observacao e mesmo preco primeiro (suporta multiplos lancamentos do mesmo item)
      const restAntes = (linhasAtuaisPorMenu[menuId] || []).map(l => ({ ...l }));
      const restDepois = (linhasNovasPorMenu[menuId] || []).map(l => ({ ...l }));
      for (const lDepois of restDepois) {
        for (const lAntes of restAntes) {
          if (lDepois.qtd <= 0 || lAntes.qtd <= 0) continue;
          if (lAntes.obs === lDepois.obs && Math.abs(lAntes.preco - lDepois.preco) < 0.01) {
            const matchQtd = Math.min(lAntes.qtd, lDepois.qtd);
            if (lAntes.status !== 'entregue' && lDepois.status === 'entregue') {
              entreguesAlterados.push(`${matchQtd}x ${nomeItem}`);
            }
            lAntes.qtd -= matchQtd;
            lDepois.qtd -= matchQtd;
          }
        }
      }

      const sobraAntes = restAntes.filter(l => l.qtd > 0);
      const sobraDepois = restDepois.filter(l => l.qtd > 0);
      let idxA = 0;
      let idxD = 0;
      while (idxA < sobraAntes.length && idxD < sobraDepois.length) {
        const a = sobraAntes[idxA];
        const d = sobraDepois[idxD];
        const pairQtd = Math.min(a.qtd, d.qtd);
        if (a.obs !== d.obs) {
          addAjusteUnico(d.obs ? `📝 Obs (${nomeItem}): "${d.obs}"` : `📝 Obs removida (${nomeItem})`);
        }
        if (Math.abs(a.preco - d.preco) >= 0.01 && (isAdminUser || d.preco !== a.preco)) {
          addAjusteUnico(`🏷️ Preço (${nomeItem}): R$ ${a.preco.toFixed(2)} → R$ ${d.preco.toFixed(2)}`);
        }
        if (a.status !== 'entregue' && d.status === 'entregue') {
          entreguesAlterados.push(`${pairQtd}x ${nomeItem}`);
        }
        a.qtd -= pairQtd;
        d.qtd -= pairQtd;
        if (a.qtd <= 0) idxA++;
        if (d.qtd <= 0) idxD++;
      }
      // Se aumentou a quantidade com observacao nova em um lancamento novo
      while (idxD < sobraDepois.length) {
        const d = sobraDepois[idxD++];
        if (d.qtd > 0 && d.obs) {
          addAjusteUnico(`📝 Obs (${nomeItem}): "${d.obs}"`);
        }
      }
    }
  }

  for (const menuId in atuaisMap) {
    if (!novosMap[menuId]) {
      const antigaQtd = atuaisMap[menuId];
      const pMenu = menuMap[menuId];
      const nomeItem = pMenu ? pMenu.nome : `Item #${menuId}`;
      const catItem = pMenu ? pMenu.categoria : '';
      removidos.push({ menu_id: parseInt(menuId, 10), nome: nomeItem, qtd: antigaQtd, categoria: catItem });
    }
  }

  const substituicoes = [];
  const substituidosNovos = [];
  const substituidosAntigos = [];
  const alteracoes = [];
  for (let i = removidos.length - 1; i >= 0; i--) {
    const rem = removidos[i];
    const addIdx = adicionados.findIndex(a => a.qtd === rem.qtd);
    if (addIdx !== -1) {
      const add = adicionados[addIdx];
      substituicoes.push(`🔄 Item '${rem.nome}' substituído por '${add.nome}' com sucesso!`);
      substituidosNovos.push(add);
      substituidosAntigos.push(rem);
      removidos.splice(i, 1);
      adicionados.splice(addIdx, 1);
    }
  }
  if (removidos.length === 1 && adicionados.length === 1) {
    const rem = removidos[0];
    const add = adicionados[0];
    substituicoes.push(`🔄 ${rem.qtd}x '${rem.nome}' substituído por ${add.qtd}x '${add.nome}' com sucesso!`);
    substituidosNovos.push(add);
    substituidosAntigos.push(rem);
    removidos.splice(0, 1);
    adicionados.splice(0, 1);
  }
  adicionados.forEach(a => { alteracoes.push(`➕ ${a.qtd}x ${a.nome}`); });
  removidos.forEach(r => { alteracoes.push(`➖ ${r.qtd}x ${r.nome}`); });

  if (obsPedidoDepois !== undefined && String(obsPedidoAntes || '').trim() !== String(obsPedidoDepois || '').trim()) {
    const obsLimpa = String(obsPedidoDepois || '').trim();
    addAjusteUnico(obsLimpa ? `📝 Obs pedido: "${obsLimpa}"` : '📝 Obs do pedido removida');
  }

  const totalAlteracoesItens = [...substituicoes, ...alteracoes];
  if (totalAlteracoesItens.length === 0 && ajustesDetalhados.length === 0 && entreguesAlterados.length > 0) {
    addAjusteUnico(`✅ Entregue: ${entreguesAlterados.join(', ')}`);
  }
  const totalAlteracoes = [...totalAlteracoesItens, ...ajustesDetalhados];
  const detalhesEdicao = totalAlteracoes.length > 0 ? totalAlteracoes.join(', ') : null;

  return { adicionados, removidos, substituicoes, substituidosNovos, substituidosAntigos, alteracoes, ajustesDetalhados, totalAlteracoes, totalAlteracoesItens, detalhesEdicao };
}

/**
 * Busca metadados normalizados de canal/categoria do pedido para eventos Pusher.
 */
async function obterMetaPedidoParaPusher(pedidoId) {
  const resMesa = await query(
    `SELECT p.mesa_id, p.mesa_numero as p_mesa_numero, p.garcom_id, p.is_comanda as p_is_comanda,
            p.is_funcionario as p_is_funcionario, p.funcionario_nome as p_funcionario_nome, p.observacao as p_observacao,
            m.id as m_id, m.numero as m_numero, m.tipo as m_tipo, m.is_comanda as m_is_comanda,
            m.is_funcionario as m_is_funcionario, m.funcionario_nome as m_funcionario_nome
     FROM pedidos p
     LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT))
     WHERE p.id = ?`,
    [pedidoId]
  );
  const row = resMesa.rows[0] || {};
  const rawNome = row.m_numero || row.p_mesa_numero || 'BALCÃO';
  const isDelivery = row.garcom_id === 'DELIVERY';
  const isFunc = Boolean(
    row.p_is_funcionario ||
    row.m_is_funcionario ||
    row.m_tipo === 'funcionario' ||
    /^(func|staff|f-)/i.test(String(rawNome))
  );
  const funcNome = isFunc
    ? (String(row.p_funcionario_nome || row.m_funcionario_nome || rawNome || '').replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() || 'Colaborador')
    : null;
  const isComanda = (row.m_is_comanda == 1 || row.p_is_comanda == 1 || row.m_tipo === 'comanda') ? 1 : 0;
  const mesaTipo = row.m_tipo || (isFunc ? 'funcionario' : (!isDelivery && /^(comanda\s*)?balc[aã]o\b/i.test(String(rawNome).trim()) ? 'balcao' : null));
  const mesaNum = isDelivery
    ? `DELIVERY #${pedidoId}`
    : (isFunc ? `FUNC: ${funcNome}` : (mesaTipo === 'balcao' ? formatarNumeroBalcaoComanda(rawNome) : String(rawNome)));
  return {
    mesa_id: row.mesa_id || row.m_id || null,
    m_id: row.m_id || null,
    mesa_numero: mesaNum,
    mesa_tipo: mesaTipo,
    is_comanda: isComanda,
    is_funcionario: isFunc ? 1 : 0,
    funcionario_nome: funcNome,
    observacao: row.p_observacao || '',
    garcom_id: row.garcom_id || null
  };
}

function formatarNomeMesaOuComanda(numero, isComanda = 0) {
  if (!numero) return 'BALCÃO';
  const str = String(numero).trim();
  if (!str) return 'BALCÃO';
  if (/^((funcion[aá]rio|func|staff|f-)\s*:?\s*)/i.test(str)) {
    const limpo = str.replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim();
    return `Funcionário: ${limpo || 'Colaborador'}`;
  }
  if (/^(mesa|comanda|delivery|balcão|balcao)\b/i.test(str)) {
    return str;
  }
  const isNum = /^\d+$/.test(str);
  if (isNum) {
    return Number(isComanda) === 1 ? `Comanda ${str}` : `Mesa ${str}`;
  }
  return Number(isComanda) === 1 ? `Comanda ${str}` : str;
}

const recentAdminWhatsAppMap = new Map();

async function notifyStatus(pedidoId, mesaDbId, status, mesaNumPredefined = null, detalhesEdicao = null, paraCozinha = null, paraChurrasco = null, extraPayload = null) {
  try {
    let mesaNum = mesaNumPredefined !== null && mesaNumPredefined !== undefined ? String(mesaNumPredefined) : null;
    let finalMesaId = mesaDbId;
    let garcomId = null;
    let isFuncionarioFlag = false;
    let funcionarioNomeFlag = null;
    let isComandaFlag = 0;
    let mesaTipoFlag = null;
    let observacaoFlag = null;

    // Prioridade: Se temos o ID do pedido, buscamos os dados reais para evitar rotular Delivery como Balcão
    if (pedidoId) {
      const res = await query("SELECT m.id as mesa_id, m.numero as mesa_numero, m.tipo as mesa_tipo, m.is_comanda, m.is_funcionario as m_is_funcionario, m.funcionario_nome as m_funcionario_nome, p.garcom_id, p.is_comanda as p_is_comanda, p.is_funcionario as p_is_funcionario, p.funcionario_nome as p_funcionario_nome, p.mesa_numero as p_mesa_numero, p.observacao as p_observacao FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [pedidoId]);
      if (res.rows[0]) {
        garcomId = res.rows[0].garcom_id;
        finalMesaId = finalMesaId || res.rows[0].mesa_id;
        mesaTipoFlag = res.rows[0].mesa_tipo || null;
        observacaoFlag = res.rows[0].p_observacao || null;
        isComandaFlag = (res.rows[0].is_comanda == 1 || res.rows[0].is_comanda === true || res.rows[0].p_is_comanda == 1 || res.rows[0].p_is_comanda === true) ? 1 : 0;
        const rawNomePedidoOuMesa = res.rows[0].mesa_numero || res.rows[0].p_mesa_numero || '';
        const isBalcaoComanda = (mesaTipoFlag === 'balcao') || /^comanda\s*balc[aã]o\b/i.test(String(rawNomePedidoOuMesa).trim()) || (/balc[aã]o\s+.+/i.test(String(rawNomePedidoOuMesa).trim()));
        if (isBalcaoComanda && !mesaTipoFlag) mesaTipoFlag = 'balcao';
        
        isFuncionarioFlag = !!(res.rows[0].p_is_funcionario || res.rows[0].m_is_funcionario || /^(func|staff|f-)/i.test(res.rows[0].mesa_numero || '') || /^(func|staff|f-)/i.test(res.rows[0].p_mesa_numero || ''));
        if (isFuncionarioFlag) {
          const rawFn = res.rows[0].p_funcionario_nome || res.rows[0].m_funcionario_nome || res.rows[0].p_mesa_numero || res.rows[0].mesa_numero || '';
          funcionarioNomeFlag = String(rawFn).replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() || 'Colaborador';
          mesaNum = `Funcionário: ${funcionarioNomeFlag}`;
        } else if (garcomId === 'DELIVERY') {
          mesaNum = `DELIVERY #${pedidoId}`;
        } else if (!mesaNum || mesaNum === 'BALCÃO' || String(mesaNum).startsWith('Mesa ')) {
          mesaNum = isBalcaoComanda
            ? formatarNumeroBalcaoComanda(rawNomePedidoOuMesa)
            : formatarNomeMesaOuComanda(rawNomePedidoOuMesa, isComandaFlag);
        }
      }
    }

    // Caso não tenha pedidoId ou a busca falhou, tenta buscar pela mesaDbId
    if ((!mesaNum || mesaNum === 'BALCÃO' || !isFuncionarioFlag || !isComandaFlag || !mesaTipoFlag) && finalMesaId) {
      const res = await query("SELECT numero, tipo as mesa_tipo, is_comanda, garcom_id, is_funcionario, funcionario_nome FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [finalMesaId, finalMesaId]);
      if (res.rows[0]) {
        garcomId = garcomId || res.rows[0].garcom_id;
        mesaTipoFlag = mesaTipoFlag || res.rows[0].mesa_tipo || null;
        if (!isComandaFlag && res.rows[0].is_comanda) isComandaFlag = 1;
        const isFunc = !!(res.rows[0].is_funcionario || /^(func|staff|f-)/i.test(res.rows[0].numero || ''));
        if (isFunc) {
          isFuncionarioFlag = true;
          const fn = String(res.rows[0].funcionario_nome || res.rows[0].numero || '').replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() || 'Colaborador';
          funcionarioNomeFlag = fn;
          mesaNum = `Funcionário: ${fn}`;
        } else if (!mesaNum || mesaNum === 'BALCÃO') {
          const isBalcaoMesa = mesaTipoFlag === 'balcao' || /^comanda\s*balc[aã]o\b/i.test(String(res.rows[0].numero || '').trim());
          mesaNum = isBalcaoMesa
            ? formatarNumeroBalcaoComanda(res.rows[0].numero)
            : formatarNomeMesaOuComanda(res.rows[0].numero, res.rows[0].is_comanda);
        }
      }
    }

    // Fallback final
    if (!mesaNum) mesaNum = 'BALCÃO';

    const payload = { 
      pedido_id: pedidoId, 
      mesa_id: finalMesaId, 
      mesa_numero: mesaNum, 
      mesa_tipo: mesaTipoFlag,
      observacao: observacaoFlag,
      is_comanda: isComandaFlag,
      is_funcionario: isFuncionarioFlag,
      funcionario_nome: funcionarioNomeFlag,
      status: status, 
      garcom_id: garcomId,
      detalhes_edicao: detalhesEdicao 
    };
    if (paraCozinha !== null && paraCozinha !== undefined) payload.para_cozinha = paraCozinha;
    if (paraChurrasco !== null && paraChurrasco !== undefined) payload.para_churrasco = paraChurrasco;
    if (extraPayload && typeof extraPayload === 'object') {
      Object.assign(payload, extraPayload);
      if (!payload.mesa_tipo && mesaTipoFlag) payload.mesa_tipo = mesaTipoFlag;
    }
    console.log(`🔔 [Notificação] ${status.toUpperCase()}: ${mesaNum} (ID Pedido: ${pedidoId || 'N/A'}) | para_cozinha=${payload.para_cozinha} | para_churrasco=${payload.para_churrasco}`);

    // Dispara Pusher IMEDIATAMENTE (Prioridade)
    await safePusherTrigger('garconnexpress', 'status-atualizado', payload);

    const statusMessages = {
      recebido: '✅ *PEDIDO RECEBIDO!*\n\nOlá! Seu pedido *#{pedidoId}* foi recebido com sucesso!',
      preparando: '🍳 *PREPARANDO SEU PEDIDO*\n\nSeu pedido *#{pedidoId}* já está sendo preparado pela nossa cozinha!',
      aguardando_fechamento: '🛎️ *FECHAMENTO SOLICITADO*\n\nOlá! Seu pedido *#{pedidoId}* foi finalizado e está aguardando pagamento.',
      pronto: '✅ *PEDIDO PRONTO!*\n\nOlá! Seu pedido *#{pedidoId}* já está pronto!',
      servido: '📝 *PEDIDO SERVIDO!*\n\nOlá! Seu pedido *#{pedidoId}* foi marcado como servido.',
      saiu_entrega: '🛵 *SAIU PARA ENTREGA!*\n\nBoa notícia! Seu pedido *#{pedidoId}* saiu para entrega agora mesmo!',
      entregue: '✅ *PEDIDO CONCLUÍDO!*\n\nOlá! Seu pedido *#{pedidoId}* foi finalizado com sucesso. Obrigado pela preferência!',
      balcao_imediato: '🏪 *VENDA DE BALCÃO CONCLUÍDA!*\n\nOlá! Sua compra de balcão *#{pedidoId}* foi finalizada com sucesso. Agradecemos a preferência e volte sempre! 🛍️✨',
      cancelado: '❌ *PEDIDO CANCELADO*\n\nOlá! Seu pedido *#{pedidoId}* foi cancelado pelo estabelecimento.'
    };

    // NOTIFICAÇÃO PROATIVA VIA WHATSAPP PARA QUALQUER PEDIDO COM TELEFONE CADASTRADO
    if (pedidoId) {
       try {
         const pData = (await query("SELECT cliente_telefone, garcom_id, balcao_imediato FROM pedidos WHERE id = ?", [pedidoId])).rows[0];
         const clienteTelefone = (pData && pData.cliente_telefone) ? pData.cliente_telefone.trim() : null;
         
         if (clienteTelefone) {
            let statusBot = status;
            if (status === 'entregue' && pData.balcao_imediato === 1) {
              statusBot = 'balcao_imediato';
            } else if (status === 'aguardando_fechamento' && pData.garcom_id === 'DELIVERY') {
              statusBot = 'entregue';
            }
           // Mapeia 'servido' para 'saiu_entrega' se for DELIVERY
           if (status === 'servido' && pData.garcom_id === 'DELIVERY') {
             statusBot = 'saiu_entrega';
           }

           const mensagem = (statusMessages[statusBot] || `📊 Status do pedido *#{pedidoId}*: ${statusBot}`).replace('#{pedidoId}', pedidoId);
           console.log(`📡 [Notificação Proativa] Enviando status '${statusBot}' para ${clienteTelefone}`);
           notifyDeliveryStatusToBot(clienteTelefone, statusBot, pedidoId, null, mensagem).catch(console.error);
         }
       } catch (e) { console.error('Erro notificação cliente:', e.message); }
    }

    // Notificação WhatsApp em paralelo/background para o ADMIN para qualquer mudança de status
    let adminMsg = null;
    if (status === 'recebido') {
      adminMsg = null;
    } else if (status === 'preparando') {
      adminMsg = `🍳 *PEDIDO EM PREPARO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n👨‍🍳 A cozinha iniciou o preparo.`;
    } else if (status === 'pronto') {
      adminMsg = `✅ *PEDIDO PRONTO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n🔔 O pedido está pronto para ser servido/entregue.`;
    } else if (status === 'servido') {
      const isDeliv = garcomId === 'DELIVERY' || (mesaNum && mesaNum.toString().toUpperCase().startsWith('DELIVERY'));
      const isBalcao = !isDeliv && !isFuncionarioFlag && (mesaTipoFlag === 'balcao' || !finalMesaId || mesaNum === 'BALCÃO' || mesaNum.toString().toUpperCase().includes('BALCÃO') || mesaNum.toString().toUpperCase().includes('BALCAO'));
      if (isFuncionarioFlag) {
        adminMsg = `💼 *CONSUMO ENTREGUE*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n✓ O consumo foi entregue ao colaborador.`;
      } else if (isDeliv) {
        adminMsg = `🛵 *SAIU PARA ENTREGA*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n📦 O motoboy saiu para a entrega.`;
      } else if (isBalcao) {
        adminMsg = `🏪 *PEDIDO ENTREGUE NO BALCÃO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n✓ O pedido foi entregue ao cliente no balcão.`;
      } else {
        adminMsg = `🍽️ *PEDIDO SERVIDO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n✓ O pedido foi entregue à mesa.`;
      }
    } else if (status === 'saiu_entrega') {
      adminMsg = `🛵 *SAIU PARA ENTREGA*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n📦 O motoboy saiu para a entrega.`;
    } else if (status === 'aguardando_fechamento') {
      if (mesaNum && mesaNum.toString().toUpperCase().startsWith('DELIVERY')) {
        adminMsg = `📦 *PEDIDO ENTREGUE*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n✓ O delivery foi entregue ao cliente.`;
      } else {
        const pDb = pedidoId ? (await query("SELECT balcao_imediato FROM pedidos WHERE id = ?", [pedidoId])).rows[0] : null;
        if (pDb && pDb.balcao_imediato === 1) {
          adminMsg = null;
        } else {
          adminMsg = `🛎️ *SOLICITAÇÃO DE FECHAMENTO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n💰 O cliente solicitou a conta.`;
        }
      }
    } else if (status === 'cancelado') {
      const isDeliv = mesaNum && mesaNum.toString().toUpperCase().startsWith('DELIVERY');
      const isBalcao = !isDeliv && (!finalMesaId || mesaNum === 'BALCÃO' || mesaNum.toString().toUpperCase().includes('BALCÃO') || mesaNum.toString().toUpperCase().includes('BALCAO'));
      if (isDeliv) {
        adminMsg = `❌ *DELIVERY CANCELADO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId || 'N/A'}\n🗑️ O pedido de delivery foi cancelado no sistema.`;
      } else if (isBalcao) {
        adminMsg = `❌ *PEDIDO DE BALCÃO CANCELADO*\n📍 Local: BALCÃO\n🆔 Pedido: #${pedidoId || 'N/A'}\n🗑️ O pedido de balcão foi cancelado no sistema.`;
      } else {
        const tipoLocal = isComandaFlag === 1 ? 'COMANDA' : 'MESA';
        const tipoLocalMin = isComandaFlag === 1 ? 'comanda' : 'mesa';
        adminMsg = `❌ *${tipoLocal} CANCELADA*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId || 'N/A'}\n🗑️ O pedido da ${tipoLocalMin} foi cancelado no sistema.`;
      }
    } else if (status === 'liberada') {
      const mesaKey = `mesa_paga_${finalMesaId || mesaNum}`;
      const lastPaid = recentAdminWhatsAppMap.get(mesaKey) || 0;
      if (Date.now() - lastPaid < 15000) {
        adminMsg = null;
      } else {
        const tipoLocal = isComandaFlag === 1 ? 'COMANDA' : 'MESA';
        const tipoLocalMin = isComandaFlag === 1 ? 'comanda' : 'mesa';
        adminMsg = `🔓 *${tipoLocal} LIBERADA*\n📍 Local: ${mesaNum}\nℹ️ A ${tipoLocalMin} foi liberada e está disponível para o próximo cliente.`;
      }
    } else if (status === 'acesso_cancelado') {
      const tipoLocal = isComandaFlag === 1 ? 'Comanda' : 'Mesa';
      adminMsg = `🚫 *ACESSO DA ${tipoLocal.toUpperCase()} ENCERRADO*\n📍 Local: ${mesaNum}\nℹ️ O acesso da ${tipoLocal.toLowerCase()} foi encerrado pelo estabelecimento.`;
    } else if (status === 'itens_atualizados') {
      adminMsg = `📝 *PEDIDO ATUALIZADO*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n🛠️ Alterações: ${detalhesEdicao || 'Itens ou observações atualizados'}`;
    } else if (status === 'entregue') {
      const mesaKey = `mesa_paga_${finalMesaId || mesaNum}`;
      recentAdminWhatsAppMap.set(mesaKey, Date.now());
      const isDeliv = mesaNum && mesaNum.toString().toUpperCase().startsWith('DELIVERY');
      const isBalcao = !isDeliv && (!finalMesaId || mesaNum === 'BALCÃO' || mesaNum.toString().toUpperCase().includes('BALCÃO') || mesaNum.toString().toUpperCase().includes('BALCAO'));
      
      if (isDeliv) {
        adminMsg = `✅ *DELIVERY CONCLUÍDO (PAGO)*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId}\n💰 O pagamento foi registrado e o delivery finalizado.`;
      } else if (isBalcao) {
        const pDb = pedidoId ? (await query("SELECT balcao_imediato, desconto, acrescimo, cobrar_taxa FROM pedidos WHERE id = ?", [pedidoId])).rows[0] : null;
        const itens = pedidoId ? (await query("SELECT pi.quantidade, m.nome, COALESCE(pi.preco, m.preco) as preco FROM pedido_itens pi JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ?", [pedidoId])).rows : [];
        let itensStr = '';
        let subtotal = 0;
        for (const item of itens) {
          const itemTotal = item.quantidade * item.preco;
          subtotal += itemTotal;
          itensStr += `• ${item.quantidade}x ${item.nome} (R$ ${item.preco.toFixed(2)}) = R$ ${itemTotal.toFixed(2)}\n`;
        }
        
        let calcTotal = subtotal;
        if (pDb && pDb.cobrar_taxa) {
          calcTotal = calcTotal * 1.10;
        }
        if (pDb) {
          calcTotal = calcTotal + (pDb.acrescimo || 0) - (pDb.desconto || 0);
        }
        
        adminMsg = `🏪 *VENDA DE BALCÃO FINALIZADA (PAGO)*\n` +
                   `🆔 Pedido: #${pedidoId || 'N/A'}\n` +
                   `📍 Local: BALCÃO\n\n` +
                   (itensStr ? `🛒 *ITENS COMPRADOS:*\n${itensStr}\n` : '') +
                   `💰 *Total Geral:* R$ ${(calcTotal > 0 ? calcTotal : subtotal).toFixed(2)}\n\n` +
                   `✓ O pagamento foi registrado e a venda concluída.`;
      } else {
        const tipoLocal = isComandaFlag === 1 ? 'COMANDA' : 'MESA';
        const tipoLocalMin = isComandaFlag === 1 ? 'comanda' : 'mesa';
        adminMsg = `✅ *${tipoLocal} FINALIZADA (PAGA & LIBERADA)*\n📍 Local: ${mesaNum}\n🆔 Pedido: #${pedidoId || 'N/A'}\n💰 O pagamento foi registrado e a ${tipoLocalMin} já está liberada para o próximo cliente.`;
      }
    }

    if (adminMsg) {
      sendWhatsAppMessage(adminMsg).catch(e => console.error('Erro Wpp Admin Notification:', e.message));
    }

  } catch (e) { console.error('Erro ao notificar status:', e.message); }
}

let dbInitError = null;

async function initDb() {
  const tables = [
    `CREATE TABLE IF NOT EXISTS mesas (id SERIAL PRIMARY KEY, numero TEXT NOT NULL, status TEXT DEFAULT 'livre', garcom_id TEXT, is_comanda INTEGER DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS menu (id SERIAL PRIMARY KEY, nome TEXT NOT NULL, categoria TEXT NOT NULL, preco REAL NOT NULL, preco_original REAL, descricao TEXT, imagem TEXT, estoque INTEGER DEFAULT -1, validade DATE, enviar_cozinha BOOLEAN DEFAULT TRUE, enviar_churrasco BOOLEAN DEFAULT NULL, visivel BOOLEAN DEFAULT TRUE, visivel_delivery BOOLEAN DEFAULT TRUE, em_promocao BOOLEAN DEFAULT FALSE)`,
    `CREATE TABLE IF NOT EXISTS pedidos (id SERIAL PRIMARY KEY, mesa_id INTEGER, garcom_id TEXT, status TEXT DEFAULT 'recebido', total REAL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, forma_pagamento TEXT, desconto REAL DEFAULT 0, acrescimo REAL DEFAULT 0, valor_recebido REAL DEFAULT 0, troco REAL DEFAULT 0, cobrar_taxa BOOLEAN DEFAULT TRUE, num_pessoas INTEGER DEFAULT 1, valor_por_pessoa REAL, observacao TEXT, pago_parcial REAL DEFAULT 0, transferencia_origem TEXT)`,
    `CREATE TABLE IF NOT EXISTS pedido_itens (id SERIAL PRIMARY KEY, pedido_id INTEGER, menu_id INTEGER, quantidade INTEGER, observacao TEXT, status TEXT DEFAULT 'pendente', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS pagamentos (id SERIAL PRIMARY KEY, pedido_id INTEGER, valor REAL, forma_pagamento TEXT, recebido REAL, troco REAL, data TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS garcons (id SERIAL PRIMARY KEY, nome TEXT NOT NULL, usuario TEXT UNIQUE NOT NULL, senha TEXT NOT NULL DEFAULT '123', telefone TEXT, comissao REAL DEFAULT 0, is_online BOOLEAN DEFAULT FALSE, pausado BOOLEAN DEFAULT FALSE, last_assigned_at TIMESTAMP, cargo TEXT DEFAULT 'garcom', ativo BOOLEAN DEFAULT TRUE)`,
    `CREATE TABLE IF NOT EXISTS usuarios_admin (id SERIAL PRIMARY KEY, usuario TEXT UNIQUE NOT NULL, senha TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS sistema_config (chave TEXT PRIMARY KEY, valor TEXT)`,
    `CREATE TABLE IF NOT EXISTS fluxo_caixa (id SERIAL PRIMARY KEY, data_abertura TIMESTAMP DEFAULT CURRENT_TIMESTAMP, data_fechamento TIMESTAMP, valor_inicial REAL NOT NULL, valor_final REAL, status TEXT DEFAULT 'aberto', total_dinheiro REAL DEFAULT 0, total_pix REAL DEFAULT 0, total_cartao REAL DEFAULT 0, total_vendas REAL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS caixa_movimentacoes (id SERIAL PRIMARY KEY, caixa_id INTEGER NOT NULL, tipo TEXT NOT NULL, valor REAL NOT NULL, motivo TEXT, data TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS codigos_acesso (id SERIAL PRIMARY KEY, mesa_id INTEGER, codigo TEXT NOT NULL, status TEXT DEFAULT 'ativo', criado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, notificado_atraso_registro INTEGER DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (id SERIAL PRIMARY KEY, garcom_id TEXT, endpoint TEXT, p256dh TEXT, auth TEXT, app_type TEXT DEFAULT 'garcom', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS ficha_tecnica (id SERIAL PRIMARY KEY, menu_id INTEGER NOT NULL, ingrediente_id INTEGER NOT NULL, quantidade REAL NOT NULL, unidade TEXT DEFAULT 'un')`,
    `CREATE TABLE IF NOT EXISTS estoque_movimentacoes (id SERIAL PRIMARY KEY, menu_id INTEGER NOT NULL, quantidade REAL NOT NULL, tipo TEXT NOT NULL, motivo TEXT, criado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS sentinel_logs (id SERIAL PRIMARY KEY, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, modulo VARCHAR(50) NOT NULL, gravidade VARCHAR(20) DEFAULT 'atencao', mensagem TEXT NOT NULL, detalhes TEXT, diagnostico_ia TEXT, resolvido INTEGER DEFAULT 0)`,
    `CREATE INDEX IF NOT EXISTS idx_pedido_itens_pedido_id ON pedido_itens(pedido_id)`,
    `CREATE INDEX IF NOT EXISTS idx_pedidos_mesa_id ON pedidos(mesa_id)`,
    `CREATE INDEX IF NOT EXISTS idx_pedidos_status ON pedidos(status)`,
    `CREATE INDEX IF NOT EXISTS idx_push_subs_endpoint ON push_subscriptions(endpoint)`,
    `CREATE INDEX IF NOT EXISTS idx_push_subs_garcom ON push_subscriptions(garcom_id, app_type)`,
    `CREATE INDEX IF NOT EXISTS idx_pagamentos_pedido_id ON pagamentos(pedido_id)`,
    `CREATE INDEX IF NOT EXISTS idx_ficha_tecnica_menu ON ficha_tecnica(menu_id)`,
    `CREATE INDEX IF NOT EXISTS idx_pedidos_created_at ON pedidos(created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_estoque_mov_criado_at ON estoque_movimentacoes(criado_at)`,
    `CREATE INDEX IF NOT EXISTS idx_codigos_acesso_mesa_status ON codigos_acesso(mesa_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_pedido_itens_menu_id ON pedido_itens(menu_id)`
  ];
  
  // Executa queries sequencialmente para evitar sobrecarga de conexões
  try {
    for (let tableSql of tables) {
      if (isPostgres) await db.query(tableSql);
      else db.exec(tableSql.replace(/SERIAL PRIMARY KEY/g, 'INTEGER PRIMARY KEY AUTOINCREMENT'));
    }

    // Migração das colunas mesa_numero e is_comanda na tabela pedidos
    try {
      if (isPostgres) {
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_numero TEXT");
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0");
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_funcionario BOOLEAN DEFAULT FALSE");
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS funcionario_nome TEXT");
        await query("ALTER TABLE mesas ADD COLUMN IF NOT EXISTS is_funcionario BOOLEAN DEFAULT FALSE");
        await query("ALTER TABLE mesas ADD COLUMN IF NOT EXISTS funcionario_nome TEXT");
      } else {
        const columns = await query("PRAGMA table_info(pedidos)");
        if (!columns.rows.find(c => c.name === 'mesa_numero')) {
          await query("ALTER TABLE pedidos ADD COLUMN mesa_numero TEXT");
        }
        if (!columns.rows.find(c => c.name === 'is_comanda')) {
          await query("ALTER TABLE pedidos ADD COLUMN is_comanda INTEGER DEFAULT 0");
        }
        if (!columns.rows.find(c => c.name === 'is_funcionario')) {
          await query("ALTER TABLE pedidos ADD COLUMN is_funcionario INTEGER DEFAULT 0");
        }
        if (!columns.rows.find(c => c.name === 'funcionario_nome')) {
          await query("ALTER TABLE pedidos ADD COLUMN funcionario_nome TEXT");
        }
        if (!columns.rows.find(c => c.name === 'abertura_mesa')) {
          await query("ALTER TABLE pedidos ADD COLUMN abertura_mesa TIMESTAMP");
        }
        const colsMesas = await query("PRAGMA table_info(mesas)");
        if (colsMesas.rows && !colsMesas.rows.find(c => c.name === 'is_funcionario')) {
          await query("ALTER TABLE mesas ADD COLUMN is_funcionario INTEGER DEFAULT 0");
        }
        if (colsMesas.rows && !colsMesas.rows.find(c => c.name === 'funcionario_nome')) {
          await query("ALTER TABLE mesas ADD COLUMN funcionario_nome TEXT");
        }
      }
      if (isPostgres) {
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS abertura_mesa TIMESTAMP");
      }
    } catch (e) {}

    // GARANTE QUE SISTEMA_CONFIG EXISTA (Caso tenha sido adicionada depois)
    const sqlConfig = `CREATE TABLE IF NOT EXISTS sistema_config (chave TEXT PRIMARY KEY, valor TEXT)`;
    if (isPostgres) await db.query(sqlConfig);
    else db.exec(sqlConfig);

    await query("INSERT INTO sistema_config (chave, valor) SELECT 'whatsapp_enabled', 'true' WHERE NOT EXISTS (SELECT 1 FROM sistema_config WHERE chave = 'whatsapp_enabled')");
    await query("INSERT INTO sistema_config (chave, valor) SELECT 'delivery_aberto', 'true' WHERE NOT EXISTS (SELECT 1 FROM sistema_config WHERE chave = 'delivery_aberto')");
    await query("INSERT INTO sistema_config (chave, valor) SELECT 'config_web_version', '4.0.0' WHERE NOT EXISTS (SELECT 1 FROM sistema_config WHERE chave = 'config_web_version')");
    await query("UPDATE sistema_config SET valor = '4.0.0' WHERE chave = 'config_web_version' AND (valor = '5.0.5' OR valor = '1.0.0' OR valor = '1.3.1')");
    
    // Migração da coluna notificado_atraso de forma segura
    try {
      if (isPostgres) {
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso INTEGER DEFAULT 0");
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso_cozinha INTEGER DEFAULT 0");
        await query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso_churrasco INTEGER DEFAULT 0");
      } else {
        const columns = await query("PRAGMA table_info(pedidos)");
        if (!columns.rows.find(c => c.name === 'notificado_atraso')) {
          await query("ALTER TABLE pedidos ADD COLUMN notificado_atraso INTEGER DEFAULT 0");
        }
        if (!columns.rows.find(c => c.name === 'notificado_atraso_cozinha')) {
          await query("ALTER TABLE pedidos ADD COLUMN notificado_atraso_cozinha INTEGER DEFAULT 0");
        }
        if (!columns.rows.find(c => c.name === 'notificado_atraso_churrasco')) {
          await query("ALTER TABLE pedidos ADD COLUMN notificado_atraso_churrasco INTEGER DEFAULT 0");
        }
      }
    } catch (e) {}

    // Migração da coluna is_comanda na tabela mesas de forma segura
    try {
      if (isPostgres) {
        await query("ALTER TABLE mesas ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0");
      } else {
        const columns = await query("PRAGMA table_info(mesas)");
        if (!columns.rows.find(c => c.name === 'is_comanda')) {
          await query("ALTER TABLE mesas ADD COLUMN is_comanda INTEGER DEFAULT 0");
        }
      }
    } catch (e) {
      console.error('Erro na migração de is_comanda:', e.message);
    }

    // Migração da coluna created_at na tabela mesas
    try {
      if (isPostgres) {
        await query("ALTER TABLE mesas ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
      } else {
        const columns = await query("PRAGMA table_info(mesas)");
        if (!columns.rows.find(c => c.name === 'created_at')) {
          await query("ALTER TABLE mesas ADD COLUMN created_at TIMESTAMP");
        }
      }
    } catch (e) {
      console.error('Erro na migração de created_at em mesas:', e.message);
    }

    // LIMPEZA E REGISTRO DO NÃšMERO DE WHATSAPP (CONSOLIDADO)
    const notificationNumbers = '558293157048'; 
    try {
      // Remove a chave antiga (singular) se existir para evitar confusão
      await query("DELETE FROM sistema_config WHERE chave = 'whatsapp_notify_number'");
      
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES ('whatsapp_notify_numbers', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [notificationNumbers]);
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('whatsapp_notify_numbers', ?)", [notificationNumbers]);
      }
    } catch (errConfig) {
      console.error('Erro ao configurar WhatsApp no DB:', errConfig.message);
    }

  } catch (e) {
    console.error('Erro ao verificar/criar tabelas:', e);
  }
  
  try {
    const addCol = async (t, c, type) => { 
      try { 
        if (isPostgres) {
          await query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c} ${type}`); 
        } else {
          const info = await query(`PRAGMA table_info(${t})`);
          if (info.rows && !info.rows.some(col => col.name === c)) {
            await query(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
          }
        }
      } catch (e) {
        console.warn(`Aviso ao adicionar coluna ${c} em ${t}:`, e.message);
      } 
    };
    
    // Migrações garantidas para todos os bancos
    try {
      if (isPostgres) {
        await query("ALTER TABLE mesas ALTER COLUMN numero TYPE TEXT USING numero::TEXT");
        await query("ALTER TABLE pedidos ALTER COLUMN mesa_id TYPE TEXT USING mesa_id::TEXT");
        await query("ALTER TABLE codigos_acesso ALTER COLUMN mesa_id TYPE TEXT USING mesa_id::TEXT");
      }
    } catch(e){
      console.error("❌ ERRO NA MIGRAÇÃO DE COLUNAS PARA TEXT NO POSTGRES:", e.message);
    }
    await addCol('pedido_itens', 'preco', 'REAL');
    // Migração segura de created_at em pedido_itens (SQLite não aceita DEFAULT CURRENT_TIMESTAMP em ALTER TABLE ADD COLUMN)
    try {
      if (isPostgres) {
        await query("ALTER TABLE pedido_itens ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
      } else {
        const piCols = await query("PRAGMA table_info(pedido_itens)");
        if (piCols.rows && !piCols.rows.some(col => col.name === 'created_at')) {
          await query("ALTER TABLE pedido_itens ADD COLUMN created_at TIMESTAMP");
        }
      }
      await query("UPDATE pedido_itens SET created_at = COALESCE(created_at, (SELECT p.created_at FROM pedidos p WHERE p.id = pedido_itens.pedido_id)) WHERE created_at IS NULL");
    } catch (ePiCol) {
      console.warn('Aviso ao migrar created_at em pedido_itens:', ePiCol.message);
    }
    await addCol('push_subscriptions', 'app_type', "TEXT DEFAULT 'garcom'");
    await addCol('push_subscriptions', 'is_native', 'INTEGER DEFAULT 0'); // 1 = token FCM nativo (Capacitor), 0 = Web Push
    await addCol('push_subscriptions', 'pausado', 'INTEGER DEFAULT 0'); // 1 = fora da fila / de folga, 0 = ativo na fila
    await addCol('mesas', 'garcom_id', 'TEXT');
    await addCol('mesas', 'tipo', "TEXT DEFAULT 'mesa'");
    await addCol('pedidos', 'forma_pagamento', 'TEXT');
    await addCol('pedidos', 'notificado_atraso', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'notificado_atraso_cozinha', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'notificado_atraso_churrasco', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'notificado_atraso_fechamento', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'desconto', 'REAL DEFAULT 0');
    await addCol('pedidos', 'acrescimo', 'REAL DEFAULT 0');
    await addCol('pedidos', 'valor_recebido', 'REAL DEFAULT 0');
    await addCol('pedidos', 'troco', 'REAL DEFAULT 0');
    await addCol('pedidos', 'cobrar_taxa', 'BOOLEAN DEFAULT TRUE');
    await addCol('pedidos', 'num_pessoas', 'INTEGER DEFAULT 1');
    await addCol('pedidos', 'valor_por_pessoa', 'REAL');
    await addCol('pedidos', 'solicitou_fechamento', 'BOOLEAN DEFAULT FALSE');
    await addCol('pedidos', 'fechamento_solicitado_em', 'TIMESTAMP');
    await addCol('pedidos', 'fechamento_liberado', 'BOOLEAN DEFAULT FALSE');
    await addCol('menu', 'estoque', 'INTEGER DEFAULT -1');
    await addCol('menu', 'validade', 'DATE');
    await addCol('menu', 'enviar_cozinha', 'BOOLEAN DEFAULT NULL');
    await addCol('menu', 'enviar_churrasco', 'BOOLEAN DEFAULT NULL');
    await addCol('menu', 'visivel', 'BOOLEAN DEFAULT TRUE');
    await addCol('menu', 'visivel_delivery', 'BOOLEAN DEFAULT TRUE');
    await addCol('menu', 'em_promocao', 'BOOLEAN DEFAULT FALSE');
    await addCol('menu', 'preco_original', 'REAL');
    await addCol('menu', 'descricao', 'TEXT');
    await addCol('garcons', 'telefone', 'TEXT');
    await addCol('pedidos', 'observacao', 'TEXT');
    await addCol('pedidos', 'pago_parcial', 'REAL DEFAULT 0');
    await addCol('garcons', 'comissao', 'REAL DEFAULT 0');
    await addCol('garcons', 'diaria', 'REAL DEFAULT 0');
    await addCol('garcons', 'is_online', 'BOOLEAN DEFAULT FALSE');
    await addCol('garcons', 'pausado', 'BOOLEAN DEFAULT FALSE');
    await addCol('garcons', 'cargo', "TEXT DEFAULT 'garcom'");
    await addCol('garcons', 'ativo', "BOOLEAN DEFAULT TRUE");
    await addCol('garcons', 'last_assigned_at', 'TIMESTAMP');
    await addCol('garcons', 'session_id', 'TEXT');
    await addCol('pedidos', 'cliente_telefone', 'TEXT');
    await addCol('pedidos', 'taxa_entrega', 'REAL DEFAULT 0');
    await addCol('pedidos', 'distancia_km', 'REAL DEFAULT 0');
    await addCol('pedidos', 'pagamentos_detalhados', 'TEXT');
    await addCol('pedidos', 'balcao_imediato', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'mesa_numero', 'TEXT');
    await addCol('pedidos', 'is_comanda', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'transferencia_origem', 'TEXT');
    
    // Garante que a tabela pagamentos tenha as colunas necessárias
    await addCol('pagamentos', 'recebido', 'REAL DEFAULT 0');
    await addCol('pagamentos', 'troco', 'REAL DEFAULT 0');
    // Ficha técnica
    await addCol('menu', 'unidade', "TEXT DEFAULT 'un'");
    await addCol('menu', 'preco_custo', 'REAL DEFAULT 0');
    await addCol('codigos_acesso', 'notificado_atraso_registro', 'INTEGER DEFAULT 0');
    await addCol('pedidos', 'tracking_token', 'TEXT');
    
    // Limpa valores padrão falsos herdados da migração antiga de forma segura (roda apenas uma vez)
    try {
      const migCheck = await query("SELECT valor FROM sistema_config WHERE chave = 'mig_churrasco_clean'");
      if (migCheck.rows.length === 0) {
        if (isPostgres) {
          await query("UPDATE menu SET enviar_churrasco = NULL WHERE enviar_churrasco = FALSE");
          await query("INSERT INTO sistema_config (chave, valor) VALUES ('mig_churrasco_clean', 'done') ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor");
        } else {
          await query("UPDATE menu SET enviar_churrasco = NULL WHERE enviar_churrasco = 0 OR enviar_churrasco = '0' OR enviar_churrasco = 'false'");
          await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('mig_churrasco_clean', 'done')");
        }
      }
    } catch(errMigrate){
      console.warn("Aviso ao rodar migracao unica de churrasco:", errMigrate.message);
    }
  } catch (e) { 
    console.error('Erro na migração:', e);
    dbInitError = e;
  }

  try {
    const hashedPass = await bcrypt.hash(process.env.ADMIN_INITIAL_PASSWORD || 'Admin#2026', saltRounds);
    // Otimização: Só tenta inserir admin se não detectou existência da tabela no passo anterior (ou seja, criação nova)
    // OU se a verificação inicial falhou.
    // Para segurança, tenta SELECT rápido
    const adminExists = await query('SELECT id FROM usuarios_admin WHERE usuario = ?', ['admin']);
    if (adminExists.rows.length === 0) await query('INSERT INTO usuarios_admin (usuario, senha) VALUES (?, ?)', ['admin', hashedPass]);

    // Auto-consolidação de itens duplicados em pedidos ativos (ex: mesas transferidas anteriormente)
    try {
      const pAtivos = (await query("SELECT id FROM pedidos WHERE status NOT IN ('entregue', 'cancelado', 'rascunho')")).rows || [];
      for (const p of pAtivos) {
        await consolidarItensPedido(p.id);
      }
    } catch (e) {
      console.warn("⚠️ Aviso ao auto-consolidar pedidos ativos na inicialização:", e.message);
    }
  } catch (e) {
    console.error('Erro ao criar admin:', e);
  }
}

// Função de retry com delay exponencial (respeita predicate shouldRetry para não retentar erros de SQL permanentes)
async function retryWithDelay(fn, maxRetries = 3, delay = 1000, shouldRetry = null) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (error) {
      if (typeof shouldRetry === 'function' && !shouldRetry(error)) {
        throw error;
      }
      console.warn(`Tentativa ${i + 1} falhou:`, error.message);
      if (i === maxRetries - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, delay * Math.pow(2, i)));
    }
  }
}

let dbInitialized = false;
let dbInitializationPromise = null;

// Função para inicializar banco de forma lazy
async function lazyInitDb() {
  if (dbInitialized) return true;
  if (dbInitializationPromise) return dbInitializationPromise;

  dbInitializationPromise = (async () => {
    try {
      console.log('🔄 Inicializando banco de dados (lazy)...');
      const SCHEMA_MIG_VERSION = '2026-12-09-v1';
      let fastBootOk = false;

      if (isPostgres) {
        try {
          const fastRes = await retryWithDelay(
            () => db.query("SELECT valor FROM sistema_config WHERE chave = 'schema_mig_version' LIMIT 1"),
            3,
            1000
          );
          if (fastRes.rows && fastRes.rows[0] && fastRes.rows[0].valor === SCHEMA_MIG_VERSION) {
            fastBootOk = true;
          }
        } catch (fastErr) {
          // Fallback para verificação completa abaixo se tabela não existir ou erro de schema
        }
      }

      if (fastBootOk) {
        console.log('⚡ Schema já validado. Cold start em 1 query.');
        dbInitialized = true;
        return true;
      }

      await retryWithDelay(async () => {
        if (isPostgres) await db.query('SELECT 1');
      }, 5, 2000);

      let tablesExist = false;
      try {
        await db.query('SELECT 1 FROM mesas LIMIT 1');
        tablesExist = true;
      } catch (err) {
        // Tabela mesas não existe, precisa inicializar
      }

      if (!tablesExist) {
        console.log('🏗️ Tabelas não encontradas. Criando schema inicial...');
        await retryWithDelay(async () => {
          await initDb();
        }, 3, 1000);
      } else {
        console.log('⚡ Tabelas já existentes. DDL ignorado para acelerar cold start.');
        let schemaMigrado = false;
        if (isPostgres) {
          try {
            const migVerRes = await db.query("SELECT valor FROM sistema_config WHERE chave = 'schema_mig_version'");
            if (migVerRes.rows && migVerRes.rows[0] && migVerRes.rows[0].valor === SCHEMA_MIG_VERSION) {
              schemaMigrado = true;
            }
          } catch (eMigVer) {}
        }
        if (isPostgres && !schemaMigrado) {
          try {
            await db.query(`
              CREATE TABLE IF NOT EXISTS sentinel_logs (
                id SERIAL PRIMARY KEY,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                modulo VARCHAR(50) NOT NULL,
                gravidade VARCHAR(20) DEFAULT 'atencao',
                mensagem TEXT NOT NULL,
                detalhes TEXT,
                diagnostico_ia TEXT,
                resolvido INTEGER DEFAULT 0
              );
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_numero TEXT;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS abertura_mesa TIMESTAMP;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS transferencia_origem TEXT;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso INTEGER DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso_cozinha INTEGER DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso_churrasco INTEGER DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS notificado_atraso_fechamento INTEGER DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS solicitou_fechamento BOOLEAN DEFAULT FALSE;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS fechamento_solicitado_em TIMESTAMP;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS fechamento_liberado BOOLEAN DEFAULT FALSE;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS taxa_entrega REAL DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS distancia_km REAL DEFAULT 0;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_funcionario BOOLEAN DEFAULT FALSE;
              ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS funcionario_nome TEXT;
              ALTER TABLE codigos_acesso ADD COLUMN IF NOT EXISTS notificado_atraso_registro INTEGER DEFAULT 0;
              ALTER TABLE mesas ADD COLUMN IF NOT EXISTS tipo TEXT DEFAULT 'mesa';
              ALTER TABLE mesas ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0;
              ALTER TABLE mesas ADD COLUMN IF NOT EXISTS is_funcionario BOOLEAN DEFAULT FALSE;
              ALTER TABLE mesas ADD COLUMN IF NOT EXISTS funcionario_nome TEXT;
              ALTER TABLE mesas ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
              ALTER TABLE menu ADD COLUMN IF NOT EXISTS enviar_churrasco BOOLEAN DEFAULT NULL;
              ALTER TABLE menu ADD COLUMN IF NOT EXISTS visivel_delivery BOOLEAN DEFAULT TRUE;
              ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS pausado INTEGER DEFAULT 0;
              ALTER TABLE garcons ADD COLUMN IF NOT EXISTS pausado BOOLEAN DEFAULT FALSE;
            `);
          } catch(e) {}

          // FIX #5: created_at de pedido_itens isolado para não silenciar a migração inteira caso falhe
          try {
            await db.query(`ALTER TABLE pedido_itens ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`);
          } catch(e) {
            console.warn('⚠️ Aviso ao adicionar created_at em pedido_itens:', e.message);
          }

          try {
            await db.query("UPDATE pedido_itens SET created_at = COALESCE(created_at, (SELECT p.created_at FROM pedidos p WHERE p.id = pedido_itens.pedido_id)) WHERE created_at IS NULL");
          } catch (eBackfill) {}

          // Pausado por colaborador (true = fora da fila, false = na fila)
          try {
            await db.query("ALTER TABLE garcons ADD COLUMN IF NOT EXISTS pausado BOOLEAN DEFAULT FALSE");
          } catch(e) {
            console.warn('Aviso ao adicionar coluna pausado em garcons:', e.message);
          }

          // Diária fixa por garçom (consulta isolada para não afetar o lote acima)
          try {
            await db.query("ALTER TABLE garcons ADD COLUMN IF NOT EXISTS diaria REAL DEFAULT 0");
          } catch(e) {
            console.warn('Aviso ao adicionar coluna diaria em garcons:', e.message);
          }

          // Cargo / Perfil de Acesso por colaborador (garcom, churrasqueiro, cozinha, motoboy, todos)
          try {
            await db.query("ALTER TABLE garcons ADD COLUMN IF NOT EXISTS cargo TEXT DEFAULT 'garcom'");
          } catch(e) {
            console.warn('Aviso ao adicionar coluna cargo em garcons:', e.message);
          }

          // Ativo / Bloqueado por colaborador (true = liberado, false = bloqueado)
          try {
            await db.query("ALTER TABLE garcons ADD COLUMN IF NOT EXISTS ativo BOOLEAN DEFAULT TRUE");
          } catch(e) {
            console.warn('Aviso ao adicionar coluna ativo em garcons:', e.message);
          }

          // Controle de sessão única e disponibilidade online dos colaboradores
          for (const [col, def] of [
            ['is_online', 'BOOLEAN DEFAULT FALSE'],
            ['last_assigned_at', 'TIMESTAMP'],
            ['session_id', 'TEXT'],
            ['telefone', 'TEXT'],
            ['comissao', 'REAL DEFAULT 0']
          ]) {
            try {
              await db.query(`ALTER TABLE garcons ADD COLUMN IF NOT EXISTS ${col} ${def}`);
            } catch (e) {
              console.warn(`Aviso ao adicionar coluna ${col} em garcons:`, e.message);
            }
          }

          // Migrações isoladas para tabelas existentes no Postgres (evita abortar lote em tabela já existente)
          const pgLegacyCols = [
            ['push_subscriptions', 'app_type', "TEXT DEFAULT 'garcom'"],
            ['push_subscriptions', 'is_native', 'INTEGER DEFAULT 0'],
            ['push_subscriptions', 'pausado', 'INTEGER DEFAULT 0'],
            ['mesas', 'garcom_id', 'TEXT'],
            ['mesas', 'tipo', "TEXT DEFAULT 'mesa'"],
            ['mesas', 'is_comanda', 'INTEGER DEFAULT 0'],
            ['mesas', 'is_funcionario', 'BOOLEAN DEFAULT FALSE'],
            ['mesas', 'funcionario_nome', 'TEXT'],
            ['mesas', 'created_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP'],
            ['pedidos', 'forma_pagamento', 'TEXT'],
            ['pedidos', 'notificado_atraso', 'INTEGER DEFAULT 0'],
            ['pedidos', 'notificado_atraso_cozinha', 'INTEGER DEFAULT 0'],
            ['pedidos', 'notificado_atraso_churrasco', 'INTEGER DEFAULT 0'],
            ['pedidos', 'notificado_atraso_fechamento', 'INTEGER DEFAULT 0'],
            ['pedidos', 'desconto', 'REAL DEFAULT 0'],
            ['pedidos', 'acrescimo', 'REAL DEFAULT 0'],
            ['pedidos', 'valor_recebido', 'REAL DEFAULT 0'],
            ['pedidos', 'troco', 'REAL DEFAULT 0'],
            ['pedidos', 'cobrar_taxa', 'BOOLEAN DEFAULT TRUE'],
            ['pedidos', 'num_pessoas', 'INTEGER DEFAULT 1'],
            ['pedidos', 'valor_por_pessoa', 'REAL'],
            ['pedidos', 'solicitou_fechamento', 'BOOLEAN DEFAULT FALSE'],
            ['pedidos', 'fechamento_solicitado_em', 'TIMESTAMP'],
            ['pedidos', 'fechamento_liberado', 'BOOLEAN DEFAULT FALSE'],
            ['pedidos', 'observacao', 'TEXT'],
            ['pedidos', 'pago_parcial', 'REAL DEFAULT 0'],
            ['pedidos', 'cliente_telefone', 'TEXT'],
            ['pedidos', 'taxa_entrega', 'REAL DEFAULT 0'],
            ['pedidos', 'distancia_km', 'REAL DEFAULT 0'],
            ['pedidos', 'pagamentos_detalhados', 'TEXT'],
            ['pedidos', 'balcao_imediato', 'INTEGER DEFAULT 0'],
            ['pedidos', 'mesa_numero', 'TEXT'],
            ['pedidos', 'is_comanda', 'INTEGER DEFAULT 0'],
            ['pedidos', 'abertura_mesa', 'TIMESTAMP'],
            ['pedidos', 'transferencia_origem', 'TEXT'],
            ['pedidos', 'is_funcionario', 'BOOLEAN DEFAULT FALSE'],
            ['pedidos', 'funcionario_nome', 'TEXT'],
            ['pedidos', 'tracking_token', 'TEXT'],
            ['menu', 'estoque', 'INTEGER DEFAULT -1'],
            ['menu', 'validade', 'DATE'],
            ['menu', 'enviar_cozinha', 'BOOLEAN DEFAULT NULL'],
            ['menu', 'enviar_churrasco', 'BOOLEAN DEFAULT NULL'],
            ['menu', 'visivel', 'BOOLEAN DEFAULT TRUE'],
            ['menu', 'visivel_delivery', 'BOOLEAN DEFAULT TRUE'],
            ['menu', 'em_promocao', 'BOOLEAN DEFAULT FALSE'],
            ['menu', 'preco_original', 'REAL'],
            ['menu', 'descricao', 'TEXT'],
            ['menu', 'unidade', "TEXT DEFAULT 'un'"],
            ['menu', 'preco_custo', 'REAL DEFAULT 0'],
            ['pagamentos', 'recebido', 'REAL DEFAULT 0'],
            ['pagamentos', 'troco', 'REAL DEFAULT 0'],
            ['codigos_acesso', 'notificado_atraso_registro', 'INTEGER DEFAULT 0']
          ];
          for (const [tbl, col, def] of pgLegacyCols) {
            try {
              await db.query(`ALTER TABLE ${tbl} ADD COLUMN IF NOT EXISTS ${col} ${def}`);
            } catch (e) {}
          }
          
          try {
            const migCheck = await query("SELECT valor FROM sistema_config WHERE chave = 'mig_churrasco_clean'");
            if (migCheck.rows.length === 0) {
              await query("UPDATE menu SET enviar_churrasco = NULL WHERE enviar_churrasco = FALSE");
              await query("INSERT INTO sistema_config (chave, valor) VALUES ('mig_churrasco_clean', 'done') ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor");
              console.log("✅ Migração 'mig_churrasco_clean' executada com sucesso no Postgres (lazy)!");
            }
          } catch(e) {
            console.error("Erro ao rodar migracao churrasco no Postgres lazy loading:", e.message);
          }

          try {
            await db.query("UPDATE sistema_config SET valor = '4.0.0' WHERE chave = 'config_web_version' AND (valor = '5.0.5' OR valor = '1.0.0' OR valor = '1.3.1')");
          } catch(e) {}
          try {
            await db.query("INSERT INTO sistema_config (chave, valor) VALUES ('schema_mig_version', $1) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [SCHEMA_MIG_VERSION]);
          } catch (eSetMigVer) {}
        }
      }

      if (!isPostgres) {
        try {
          const cols = await query("PRAGMA table_info(pedidos)");
          if (cols.rows && !cols.rows.some(col => col.name === 'abertura_mesa')) {
            await query("ALTER TABLE pedidos ADD COLUMN abertura_mesa TIMESTAMP");
          }
          const piCols = await query("PRAGMA table_info(pedido_itens)");
          if (piCols.rows && !piCols.rows.some(col => col.name === 'created_at')) {
            await query("ALTER TABLE pedido_itens ADD COLUMN created_at TIMESTAMP");
          }
          await query("UPDATE pedido_itens SET created_at = COALESCE(created_at, (SELECT p.created_at FROM pedidos p WHERE p.id = pedido_itens.pedido_id)) WHERE created_at IS NULL");
        } catch(e) {}
      }

      // Auto-consolidação de itens duplicados em pedidos ativos (apenas fora da Vercel ou na 1ª migração)
      if (!isPostgres || !process.env.VERCEL) {
        try {
          const pAtivos = (await query("SELECT id FROM pedidos WHERE status NOT IN ('entregue', 'cancelado', 'rascunho')")).rows || [];
          for (const p of pAtivos) {
            await consolidarItensPedido(p.id);
          }
        } catch (e) {
          console.warn("⚠️ Aviso ao auto-consolidar pedidos ativos no lazyInitDb:", e.message);
        }
      }

      dbInitialized = true;
      console.log('✅ Banco de dados inicializado com sucesso (lazy)');
      return true;
    } catch (e) {
      console.error('❌ Erro ao inicializar banco (lazy):', e.message);
      dbInitError = e;
      dbInitializationPromise = null; // Permite tentar novamente em próxima requisição
      return false;
    }
  })();

  return dbInitializationPromise;
}
// Middleware para garantir que o banco está inicializado
async function ensureDbInitialized(req, res, next) {
  if (!isPostgres) {
    next();
    return;
  }
  
  const initialized = await lazyInitDb();
  if (initialized) {
    next();
  } else {
    res.status(503).json({ error: 'Banco de dados não disponível. Tente novamente em alguns segundos.' });
  }
}

// Inicialização segura do banco de dados (evita timeout no cold start)
if (!isPostgres) {
  initDb().catch(console.error);
} else {
  // Adia a inicialização para evitar timeout no startup
  console.log('â ³ Inicialização do banco adiada (lazy loading)');
}

function resolveLocalApkPath(filename) {
  const fsMod = require('fs');
  const pathMod = require('path');
  const safeName = pathMod.basename(String(filename || ''));
  if (!safeName || !safeName.endsWith('.apk')) return null;
  const candidates = [
    pathMod.join(__dirname, safeName),
    pathMod.join(__dirname, 'apks', 'latest', safeName),
    pathMod.join('/tmp', safeName)
  ];
  return candidates.find(p => fsMod.existsSync(p)) || null;
}

app.get('/api/config/download-apk/:appTipo', ensureDbInitialized, async (req, res) => {
  const pathMod = require('path');
  try {
    const appTipo = String(req.params.appTipo || '').toLowerCase().trim();
    const defaults = {
      garcom: '/garcom-v1.1.0-portrait.apk',
      cozinha: '/cozinha-v1.1.0-portrait.apk',
      motoboy: '/motoboy-v2.0.0-portrait.apk',
      churrasqueiro: '/churrasqueiro-final.apk'
    };
    const chave = `config_${appTipo}_apk_url`;
    const row = (await query('SELECT valor FROM sistema_config WHERE chave = ?', [chave])).rows[0];
    const configuredUrl = (row && row.valor) ? String(row.valor).trim() : (defaults[appTipo] || '');
    if (configuredUrl.startsWith('http://') || configuredUrl.startsWith('https://')) {
      return res.redirect(configuredUrl);
    }
    const localFile = resolveLocalApkPath(configuredUrl) || resolveLocalApkPath(defaults[appTipo]);
    if (localFile) {
      res.setHeader('Content-Disposition', `attachment; filename="${pathMod.basename(localFile)}"`);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      return res.sendFile(localFile);
    }
    return res.status(404).send('APK não encontrado.');
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.get('/*.apk', (req, res) => {
  const pathMod = require('path');
  const localFile = resolveLocalApkPath(req.path);
  if (localFile) {
    res.setHeader('Content-Disposition', `attachment; filename="${pathMod.basename(localFile)}"`);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    return res.sendFile(localFile);
  }
  res.status(404).send('APK não encontrado.');
});

app.use(express.static(path.join(__dirname, 'frontend'), {

  setHeaders: (res, filePath) => {
    if (filePath.endsWith('sino_cristal.wav') || filePath.endsWith('alerta_moderno.wav')) {
      res.setHeader('Content-Type', 'audio/mpeg');
    }
    if (filePath.endsWith('.html') || filePath.endsWith('.js')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

const noCacheHeaders = {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('sino_cristal.wav') || filePath.endsWith('alerta_moderno.wav')) {
      res.setHeader('Content-Type', 'audio/mpeg');
    }
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
};
app.use('/app-motoboy', express.static(path.join(__dirname, 'motoboy-app-nativo', 'www'), noCacheHeaders));
app.use('/app-cozinha', express.static(path.join(__dirname, 'cozinha-app-nativo', 'www'), noCacheHeaders));
app.use('/app-garcom', express.static(path.join(__dirname, 'garcom-app-nativo', 'www'), noCacheHeaders));
app.use('/app-churrasqueiro', express.static(path.join(__dirname, 'churrasqueiro-app-nativo', 'www'), noCacheHeaders));
app.get('/', (req, res) => res.redirect('/garcom'));
app.get('/garcom', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'garcom', 'index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'admin', 'index.html')));
app.get('/cozinha', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'cozinha', 'index.html')));
app.get('/motoboy', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'motoboy', 'index.html')));
app.get('/delivery', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'delivery', 'index.html')));
app.get(['/icon.png', '/icon-192.webp', '/cozinha/icon.png', '/cozinha/icons/icon-192.webp', '/churrasqueiro/icon.png', '/churrasqueiro/icons/icon-192.webp'], (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'icon-192.png')));
app.get('/cardapio', (req, res) => res.sendFile(path.join(__dirname, 'frontend', 'cardapio', 'index.html')));

function isAllowedClienteRoute(req) {
  const reqPath = (req.originalUrl || req.url || '').split('?')[0];
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'POST' && (
    reqPath === '/api/cliente/chamar-garcom' ||
    reqPath === '/api/cliente/enviar-rascunho' ||
    reqPath === '/api/cliente/cancelar-rascunho' ||
    reqPath === '/api/pedidos'
  )) {
    return true;
  }
  if (method === 'PUT' && /^\/api\/pedidos\/\d+\/adicionar$/.test(reqPath)) {
    return true;
  }
  return false;
}

// Middlewares de Autenticação JWT
async function isAuthenticated(req, res, next) {
  // Prioriza o Header Authorization, depois tenta o Cookie específico
  const token = req.headers.authorization?.split(' ')[1] || req.cookies.garcom_token || req.cookies.admin_token || req.cookies.token;

  if (!token || token === 'null' || token === 'undefined') {
    return res.status(401).json({ error: 'Não autorizado. Faça login.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    console.error(`❌ Erro no token [${req.url}]:`, err.message);
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }

  try {
    if (decoded.role === 'cliente') {
      if (!decoded.acesso_id) {
        return res.status(401).json({ error: 'Sessão de mesa inválida ou encerrada.' });
      }
      const acessoRes = await query("SELECT status FROM codigos_acesso WHERE id = ?", [decoded.acesso_id]);
      const acesso = acessoRes && acessoRes.rows && acessoRes.rows[0] ? acessoRes.rows[0] : null;
      if (!acesso || acesso.status !== 'ativo') {
        return res.status(401).json({ error: 'Sessão da mesa encerrada.' });
      }
      if (!isAllowedClienteRoute(req)) {
        return res.status(403).json({ error: 'Acesso negado para clientes.' });
      }
    } else if (decoded.role !== 'admin' && decoded.id) {
      const garcomStatus = await getGarcomAuthStatusCached(query, decoded.id);
      if (!garcomStatus) {
        return res.status(401).json({ error: 'Usuário removido ou não encontrado.' });
      }
      if (garcomStatus.ativo === false || garcomStatus.ativo === 0 || garcomStatus.ativo === '0' || garcomStatus.ativo === 'false' || garcomStatus.ativo === 'f') {
        return res.status(401).json({ error: 'Usuário bloqueado pelo administrador.' });
      }
      if (decoded.session_id && garcomStatus.session_id && String(garcomStatus.session_id) !== String(decoded.session_id)) {
        return res.status(401).json({ error: 'Sessão encerrada por login em outro aparelho.' });
      }
    }

    req.user = decoded;
    return next();
  } catch (errAuthCheck) {
    console.error(`❌ Erro ao validar sessão [${req.url}]:`, errAuthCheck.message);
    return res.status(500).json({ error: 'Falha ao validar sessão.' });
  }
}

function isAdmin(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1] || req.cookies.admin_token || req.cookies.token;

  if (!token || token === 'null' || token === 'undefined') {
    return res.status(401).json({ error: 'Não autorizado. Faça login.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role === 'admin') {
      req.user = decoded;
      next();
    } else {
      console.warn(`⚠️ Acesso admin negado para usuário: ${decoded.usuario} (Role: ${decoded.role})`);
      res.status(403).json({ error: 'Acesso negado. Apenas admin.' });
    }
  } catch (err) {
    console.error(`❌ Erro no token admin [${req.url}]:`, err.message);
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }
}
app.post('/api/logout', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1] || req.cookies.garcom_token || req.cookies.admin_token || req.cookies.token;
  const logoutEndpoint = req.body && req.body.endpoint ? String(req.body.endpoint).trim() : null;
  const appTypeReq = req.body && req.body.app_type ? String(req.body.app_type).trim().toLowerCase() : null;

  if (token && token !== 'null') {
    try {
      const decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
      if (decoded && decoded.role === 'admin') {
        await removerPushSubscriptionsUsuario(query, {
          endpoint: logoutEndpoint,
          garcomId: `admin:${decoded.usuario || decoded.id || 'admin'}`,
          appType: appTypeReq
        });
        invalidatePushSubsCache();
        console.log(`👋 Admin ${decoded.usuario || decoded.id} deslogado (push limpo).`);
      } else if (decoded && (decoded.role === 'garcom' || decoded.id)) {
        let estadoPausaReal = false;
        let garcomInfo = decoded;
        try {
          const gCheck = await query("SELECT id, usuario, nome, cargo, pausado FROM garcons WHERE id = ?", [decoded.id]);
          if (gCheck && gCheck.rows && gCheck.rows.length > 0) {
            garcomInfo = gCheck.rows[0];
            if (garcomInfo.pausado !== undefined && garcomInfo.pausado !== null) {
              estadoPausaReal = Boolean(garcomInfo.pausado);
            }
          }
        } catch (e) {}

        await query("UPDATE garcons SET is_online = ?, session_id = NULL WHERE id = ?", [isPostgres ? false : 0, decoded.id]).catch(async () => {
          await query("UPDATE garcons SET is_online = ? WHERE id = ?", [isPostgres ? false : 0, decoded.id]).catch(() => {});
        });
        const cargo = (garcomInfo.cargo || decoded.cargo || 'garcom').toLowerCase().trim();
        await removerPushSubscriptionsUsuario(query, {
          endpoint: logoutEndpoint,
          garcomId: decoded.id,
          usuario: garcomInfo.usuario || decoded.usuario,
          appType: appTypeReq || (cargo !== 'todos' ? cargo : null)
        });
        invalidateGarconsCache();
        console.log(`👋 Colaborador ${garcomInfo.usuario || decoded.usuario} offline (deslogado, pausado=${estadoPausaReal}, push removido).`);
        await safePusherTrigger('garconnexpress', 'garcom-status-alterado', {
          garcom_id: decoded.id,
          usuario: garcomInfo.usuario || decoded.usuario,
          cargo: cargo,
          pausado: estadoPausaReal,
          is_online: false,
          tipo_acao: 'logout'
        });

        if (cargo === 'motoboy' || cargo === 'cozinha' || cargo === 'churrasqueiro') {
          await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
            app_type: cargo,
            user_id: garcomInfo.usuario || decoded.usuario,
            garcom_id: decoded.id,
            pausado: estadoPausaReal,
            is_online: false,
            tipo_acao: 'logout'
          });
        }
      }
    } catch (e) {
      console.error('Erro ao desativar online no logout:', e.message);
    }
  }
  
  const cookieOptions = { httpOnly: true, secure: true, sameSite: 'none' };
  res.clearCookie('token', cookieOptions);
  res.clearCookie('admin_token', cookieOptions);
  res.clearCookie('garcom_token', cookieOptions);
  res.json({ success: true });
});

// Pausar/Retomar atendimento (Rodízio)
app.post('/api/garcom/pausar', isAuthenticated, async (req, res) => {
  const { pausado, endpoint } = req.body;
  if (req.user.role !== 'garcom' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Apenas colaboradores ou administradores podem alterar atendimento.' });
  }

  try {
    const valPausado = !!pausado;
    const isAdminUser = req.user.role === 'admin';
    let garcomId = isAdminUser ? (req.body.garcom_id || null) : req.user.id;
    let usuario = isAdminUser ? (req.body.usuario || null) : req.user.usuario;
    let cargo = (req.user.cargo || 'garcom').toLowerCase().trim();

    if (garcomId || usuario) {
      if (garcomId) {
        await query("UPDATE garcons SET pausado = ? WHERE id = ?", [valPausado ? (isPostgres ? true : 1) : (isPostgres ? false : 0), garcomId]);
      } else if (usuario) {
        await query("UPDATE garcons SET pausado = ? WHERE usuario = ?", [valPausado ? (isPostgres ? true : 1) : (isPostgres ? false : 0), String(usuario)]);
      }
      await query("UPDATE push_subscriptions SET pausado = ? WHERE garcom_id = ? OR garcom_id = ?", [valPausado ? 1 : 0, String(garcomId || ''), String(usuario || '')]).catch(() => {});
    }
    if (endpoint) {
      await query("UPDATE push_subscriptions SET pausado = ? WHERE endpoint = ?", [valPausado ? 1 : 0, endpoint]).catch(() => {});
    }
    invalidateGarconsCache();

    console.log(`👤 Colaborador ${usuario} (${cargo}) agora está ${valPausado ? 'PAUSADO' : 'DISPONÍVEL'}.`);

    // Notifica o Admin em tempo real via garcom-status-alterado
    await safePusherTrigger('garconnexpress', 'garcom-status-alterado', {
      garcom_id: garcomId,
      usuario: usuario,
      cargo: cargo,
      pausado: valPausado,
      is_online: true,
      origem: 'colaborador'
    });

    // Se for motoboy, cozinha ou churrasqueiro, também dispara setor-fila-alterada
    if (cargo === 'motoboy' || cargo === 'cozinha' || cargo === 'churrasqueiro') {
      await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
        app_type: cargo,
        user_id: usuario,
        garcom_id: garcomId,
        pausado: valPausado,
        is_online: true,
        origem: 'colaborador'
      });
      if (cargo === 'churrasqueiro') {
        await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
          app_type: 'churrasco',
          user_id: usuario,
          garcom_id: garcomId,
          pausado: valPausado,
          is_online: true,
          origem: 'colaborador'
        });
      }
    }

    res.json({ success: true, pausado: valPausado, is_online: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Dispara notificação push FCM / WebPush quando o Administrador altera status de disponibilidade de um colaborador
async function enviarFcmStatusColaborador({ garcomId, usuario, cargo, pausado }) {
  try {
    const configMap = await getCachedSistemaConfigMap(
      query,
      'som_global',
      "SELECT chave, valor FROM sistema_config WHERE chave IN ('config_som_garcom', 'config_som_cozinha', 'config_som_motoboy', 'config_som_churrasco', 'config_som_admin', 'config_som_whatsapp')",
      [],
      60
    );

    const subsAll = await fetchPushSubscriptionsWithStatus(query);
    if (!subsAll || subsAll.length === 0) return;

    const cargoFormatado = (cargo || 'garcom').toLowerCase().trim();
    const titulo = pausado ? '⏸️ Modo Pausa Ativado' : '🟢 Modo Disponível Ativado';
    
    let mensagemPadrao = pausado 
      ? 'Você foi colocado em modo PAUSA pelo administrador.' 
      : 'Você está DISPONÍVEL na fila de atendimento.';
    
    if (cargoFormatado === 'cozinha') {
      mensagemPadrao = pausado 
        ? 'A fila da Cozinha foi PAUSADA pelo administrador.' 
        : 'A fila da Cozinha está ATIVA / DISPONÍVEL.';
    } else if (cargoFormatado === 'churrasqueiro') {
      mensagemPadrao = pausado 
        ? 'A fila do Churrasqueiro foi PAUSADA pelo administrador.' 
        : 'A fila do Churrasqueiro está ATIVA / DISPONÍVEL.';
    } else if (cargoFormatado === 'motoboy') {
      mensagemPadrao = pausado 
        ? 'Você foi colocado em modo PAUSA pelo administrador.' 
        : 'Você está DISPONÍVEL para entregas.';
    }

    const gIdStr = String(garcomId).trim();
    const uStr = String(usuario || '').trim().toLowerCase();

    // Filtra apenas dispositivos LOGADOS e ATIVOS do colaborador/setor alvo
    const subsAlvo = subsAll.filter(sub => {
      if (!isPushSubscriptionElegivel(sub, { ignorePaused: true })) return false;
      const subApp = (sub.app_type || 'garcom').toLowerCase().trim();
      const subGarcomId = String(sub.garcom_id || '').trim().toLowerCase();

      if (cargoFormatado === 'cozinha') {
        return subApp === 'cozinha';
      }
      if (cargoFormatado === 'churrasqueiro') {
        return subApp === 'churrasqueiro' || subApp === 'churrasco';
      }
      if (cargoFormatado === 'motoboy') {
        return subApp === 'motoboy' && (subGarcomId === gIdStr || subGarcomId === uStr || subGarcomId === 'motoboy');
      }
      if (cargoFormatado === 'garcom') {
        return subApp === 'garcom' && (subGarcomId === gIdStr || subGarcomId === uStr);
      }
      if (cargoFormatado === 'todos') {
        return subGarcomId === gIdStr || subGarcomId === uStr;
      }
      return false;
    });

    if (subsAlvo.length === 0) {
      console.log(`ℹ️ [FCM Status] Nenhuma inscrição encontrada para o colaborador ${usuario} (${cargoFormatado}).`);
      return;
    }

    const pushPromises = [];
    const endpointsEnviados = new Set();

    for (const sub of subsAlvo) {
      if (!sub.endpoint || endpointsEnviados.has(sub.endpoint)) continue;
      endpointsEnviados.add(sub.endpoint);

      let targetApp = (sub.app_type || 'garcom').toLowerCase().trim();
      if (targetApp === 'churrasco') targetApp = 'churrasqueiro';

      let activeSound = 'sino_moderno';
      let channelName = `${targetApp}_canal_sino_moderno`;
      if (targetApp === 'garcom') {
        activeSound = configMap['config_som_garcom'] || 'campainha_classica';
        channelName = `garcom_canal_${activeSound}`;
      } else if (targetApp === 'cozinha') {
        activeSound = configMap['config_som_cozinha'] || 'sino_moderno';
        channelName = `cozinha_canal_${activeSound}`;
      } else if (targetApp === 'motoboy') {
        activeSound = configMap['config_som_motoboy'] || 'campainha_classica';
        channelName = `motoboy_canal_${activeSound}`;
      } else if (targetApp === 'churrasqueiro') {
        activeSound = configMap['config_som_churrasco'] || 'sino_moderno';
        channelName = `churrasqueiro_canal_${activeSound}`;
      }

      let fcmSoundFile = activeSound;
      if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

      const isNativeSub = sub.is_native === 1 || sub.is_native === true ||
        (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));

      if (!isNativeSub) {
        if (typeof webpush !== 'undefined') {
          const payload = JSON.stringify({
            title: titulo,
            body: mensagemPadrao,
            event: 'status-fila-alterado',
            pausado: !!pausado
          });
          const pushSubscription = {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh || '',
              auth: sub.auth || ''
            }
          };
          pushPromises.push(
            webpush.sendNotification(pushSubscription, payload).catch(e => {
              if (e.statusCode === 410 || e.statusCode === 404) {
                query('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(() => {});
              }
            })
          );
        }
      } else {
        if (admin.apps.length > 0) {
          const androidNotification = {
            channelId: channelName,
            defaultSound: activeSound === 'original',
            notificationPriority: 'PRIORITY_MAX',
            icon: 'ic_stat_notification',
            color: pausado ? '#e74c3c' : '#27ae60',
            defaultVibrateTimings: true,
            defaultLightSettings: true
          };
          if (activeSound !== 'mudo') {
            androidNotification.sound = fcmSoundFile;
          }

          const message = {
            notification: {
              title: titulo,
              body: mensagemPadrao
            },
            data: {
              event: 'status-fila-alterado',
              pausado: pausado ? 'true' : 'false',
              sound: activeSound !== 'mudo' ? fcmSoundFile : '',
              cargo: cargoFormatado
            },
            android: {
              priority: 'high',
              notification: androidNotification
            },
            apns: {
              payload: {
                aps: {
                  sound: activeSound !== 'mudo' ? (activeSound === 'original' ? 'notificacao.caf' : activeSound + '.caf') : '',
                  badge: 1
                }
              }
            },
            token: sub.endpoint
          };

          let firebaseAppToUse = null;
          if (targetApp === 'motoboy') {
            if (admin.apps.find(a => a.name === 'motoboy')) firebaseAppToUse = admin.app('motoboy');
          } else if (targetApp === 'cozinha') {
            if (admin.apps.find(a => a.name === 'cozinha')) firebaseAppToUse = admin.app('cozinha');
          } else if (targetApp === 'churrasqueiro') {
            if (admin.apps.find(a => a.name === 'churrasqueiro')) firebaseAppToUse = admin.app('churrasqueiro');
          } else {
            if (admin.apps.length > 0) firebaseAppToUse = admin;
          }

          if (firebaseAppToUse) {
            pushPromises.push(
              firebaseAppToUse.messaging().send(message)
                .then(res => {
                  console.log(`✅ [FCM Status] Push enviado para ${targetApp} (${sub.endpoint.substring(0, 20)}...):`, res);
                })
                .catch(async err => {
                  console.error(`❌ [FCM Status] Erro ao enviar push para ${targetApp}:`, err.message);
                  if (err.code === 'messaging/invalid-registration-token' || err.code === 'messaging/registration-token-not-registered') {
                    await query("DELETE FROM push_subscriptions WHERE id = ?", [sub.id]).catch(() => {});
                  }
                })
            );
          }
        }
      }
    }

    await Promise.all(pushPromises);
    console.log(`📡 [FCM Status] Finalizado envio de status FCM para o colaborador ${usuario}.`);
  } catch (errGeral) {
    console.error("❌ Erro em enviarFcmStatusColaborador:", errGeral.message);
  }
}

// Admin força pausa/disponibilidade do garçom, cozinha ou churrasqueiro
app.post('/api/admin/garcons/:id/toggle-status', isAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    let garcom;
    try {
      garcom = (await query("SELECT id, nome, usuario, cargo, is_online, pausado FROM garcons WHERE id = ?", [id])).rows[0];
    } catch (e1) {
      garcom = (await query("SELECT id, usuario, is_online, pausado FROM garcons WHERE id = ?", [id])).rows[0];
    }

    if (!garcom) return res.status(404).json({ error: 'Colaborador não encontrado' });

    // Alterna o status de pausa (se estava pausado, despausa; se não estava, pausa)
    const novoPausado = !Boolean(garcom.pausado);
    const valPausadoDb = novoPausado ? (isPostgres ? true : 1) : (isPostgres ? false : 0);
    await query("UPDATE garcons SET pausado = ? WHERE id = ?", [valPausadoDb, id]);
    
    // Determina o cargo com fallback inteligente caso ainda não tenha sido editado no Admin
    let cargo = (garcom.cargo || '').toLowerCase().trim();
    if (!cargo || cargo === 'garcom') {
      const u = (garcom.usuario || '').toLowerCase();
      const n = (garcom.nome || '').toLowerCase();
      if (u.includes('cozinha') || n.includes('cozinha')) cargo = 'cozinha';
      else if (u.includes('churras') || n.includes('churras')) cargo = 'churrasqueiro';
      else if (u.includes('moto') || n.includes('moto') || u.includes('entrega') || n.includes('entrega')) cargo = 'motoboy';
    }

    // 1. Notifica via Pusher para o App do Garçom / Colaborador
    await safePusherTrigger('garconnexpress', 'garcom-status-alterado', {
      garcom_id: id,
      usuario: garcom.usuario,
      cargo: cargo,
      pausado: novoPausado,
      is_online: Boolean(garcom.is_online),
      origem: 'admin'
    });

    // 2. Sincroniza a fila e push_subscriptions em tempo real apenas para este colaborador
    try {
      await query("UPDATE push_subscriptions SET pausado = ? WHERE garcom_id = ? OR garcom_id = ?", [novoPausado ? 1 : 0, String(id), String(garcom.usuario)]);
    } catch(e) {}
    invalidateGarconsCache();

    if (cargo === 'cozinha' || cargo === 'churrasqueiro' || cargo === 'motoboy') {
      // Dispara evento para o App do setor
      await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
        app_type: cargo,
        user_id: garcom.usuario,
        garcom_id: id,
        pausado: novoPausado,
        is_online: Boolean(garcom.is_online),
        origem: 'admin'
      });
      if (cargo === 'churrasqueiro') {
        await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
          app_type: 'churrasco',
          user_id: garcom.usuario,
          garcom_id: id,
          pausado: novoPausado,
          is_online: Boolean(garcom.is_online),
          origem: 'admin'
        });
      }
      console.log(`📡 [Admin] Status de fila do setor ${cargo} alterado para ${novoPausado ? 'PAUSA' : 'FILA ON'} em tempo real.`);
    }

    // 3. Dispara Notificação FCM / WebPush (para alertar mesmo com tela desligada / em background)
    await enviarFcmStatusColaborador({
      garcomId: id,
      usuario: garcom.usuario,
      cargo: cargo,
      pausado: novoPausado
    });

    res.json({ success: true, is_online: Boolean(garcom.is_online), pausado: novoPausado });
  } catch (error) {
    console.error("Erro no toggle-status:", error.message);
    res.status(500).json({ error: error.message });
  }
});

// Admin bloqueia ou desbloqueia colaborador
app.post('/api/admin/garcons/:id/toggle-bloqueio', isAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    let garcom;
    try {
      garcom = (await query("SELECT id, nome, usuario, cargo, ativo, is_online FROM garcons WHERE id = ?", [id])).rows[0];
    } catch (errCol) {
      try {
        garcom = (await query("SELECT id, nome, usuario, cargo, is_online FROM garcons WHERE id = ?", [id])).rows[0];
      } catch (e2) {
        garcom = (await query("SELECT id, nome, usuario, is_online FROM garcons WHERE id = ?", [id])).rows[0];
      }
    }

    if (!garcom) return res.status(404).json({ error: 'Colaborador não encontrado' });
    
    const estaAtivo = !(garcom.ativo === false || garcom.ativo === 0 || garcom.ativo === '0' || garcom.ativo === 'false' || garcom.ativo === 'f');
    const novoAtivo = !estaAtivo;
    
    try {
      if (!novoAtivo) {
        await query("UPDATE garcons SET ativo = ?, is_online = ?, session_id = NULL WHERE id = ?", [isPostgres ? false : 0, isPostgres ? false : 0, id]).catch(async () => {
          await query("UPDATE garcons SET ativo = ?, is_online = ? WHERE id = ?", [isPostgres ? false : 0, isPostgres ? false : 0, id]);
        });
      } else {
        await query("UPDATE garcons SET ativo = ? WHERE id = ?", [isPostgres ? true : 1, id]);
      }
    } catch (errUp) {
      console.warn('Fallback update ativo:', errUp.message);
    }

    const bloqueado = !novoAtivo;

    // Dispara logout imediato no aparelho do usuário e remove pushes caso tenha sido bloqueado
    if (bloqueado) {
      await removerPushSubscriptionsUsuario(query, { garcomId: id, usuario: garcom.usuario });
      await safePusherTrigger('garconnexpress', 'usuario-bloqueado', {
        garcom_id: id,
        usuario: garcom.usuario,
        cargo: garcom.cargo,
        motivo: 'bloqueio_admin'
      });
      console.log(`🔒 Colaborador ${garcom.usuario} bloqueado pelo Admin. Comando de logout enviado via Pusher.`);
    } else {
      await query("UPDATE push_subscriptions SET pausado = 0 WHERE CAST(garcom_id AS TEXT) = ? OR CAST(garcom_id AS TEXT) = ?", [String(id), String(garcom.usuario || '')]).catch(() => {});
    }
    invalidateGarconsCache();

    res.json({ success: true, ativo: novoAtivo, bloqueado: bloqueado });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Toggle Fila / Disponibilidade para Cozinha, Churrasqueiro, etc.
app.post('/api/setor/toggle-fila', isAuthenticated, async (req, res) => {
  const { app_type, pausado, endpoint, tipo_acao } = req.body;
  const userId = req.user ? (req.user.id || req.user.usuario) : null;
  const valPausado = (pausado === true || pausado === 1 || pausado === '1') ? 1 : 0;
  const isLogout = tipo_acao === 'logout';

  try {
    let garcomAlvo = null;

    // 1. Tenta identificar o colaborador logado na tabela garcons (ignora ID numérico quando token for Admin)
    if (req.user && req.user.id && req.user.role !== 'admin') {
      const gRes = await query("SELECT id, nome, usuario, cargo, is_online, pausado FROM garcons WHERE id = ? OR usuario = ?", [
        isNaN(Number(req.user.id)) ? -1 : Number(req.user.id),
        String(req.user.usuario || req.user.id)
      ]);
      if (gRes && gRes.rows && gRes.rows.length > 0) {
        garcomAlvo = gRes.rows[0];
      }
    }

    // 2. Se não encontrou por ID (ex: token admin ou outro), busca pelo app_type ou cargo
    if (!garcomAlvo && app_type) {
      const cargoBusca = (app_type === 'churrasco' || app_type === 'churrasqueiro') ? 'churrasqueiro' : app_type;
      const gRes = await query("SELECT id, nome, usuario, cargo, is_online, pausado FROM garcons WHERE cargo = ? OR usuario = ? LIMIT 1", [cargoBusca, app_type]);
      if (gRes && gRes.rows && gRes.rows.length > 0) {
        garcomAlvo = gRes.rows[0];
      }
    }

    // 3. Atualiza na tabela garcons
    let estadoPausaFinal = garcomAlvo ? Boolean(garcomAlvo.pausado) : !!valPausado;
    if (isLogout) {
      // No logout, desativa online, preserva a pausa do usuário e remove os tokens FCM deste usuário/aparelho
      if (garcomAlvo) {
        await query("UPDATE garcons SET is_online = ?, session_id = NULL WHERE id = ?", [isPostgres ? false : 0, garcomAlvo.id]).catch(async () => {
          await query("UPDATE garcons SET is_online = ? WHERE id = ?", [isPostgres ? false : 0, garcomAlvo.id]).catch(() => {});
        });
      } else if (app_type) {
        const cargoBusca = (app_type === 'churrasco' || app_type === 'churrasqueiro') ? 'churrasqueiro' : app_type;
        await query("UPDATE garcons SET is_online = ?, session_id = NULL WHERE cargo = ? OR (cargo = 'churrasqueiro' AND ? = 'churrasco') OR usuario = ?", [isPostgres ? false : 0, cargoBusca, app_type, app_type]).catch(async () => {
          await query("UPDATE garcons SET is_online = ? WHERE cargo = ? OR (cargo = 'churrasqueiro' AND ? = 'churrasco') OR usuario = ?", [isPostgres ? false : 0, cargoBusca, app_type, app_type]).catch(() => {});
        });
      }
      const idLogoutSub = garcomAlvo
        ? garcomAlvo.id
        : (req.user && req.user.role === 'admin' ? `admin:${req.user.usuario || req.user.id || 'admin'}` : userId);
      const usuarioLogoutSub = garcomAlvo
        ? garcomAlvo.usuario
        : (req.user && req.user.role !== 'admin' ? req.user.usuario : null);
      await removerPushSubscriptionsUsuario(query, {
        endpoint,
        garcomId: idLogoutSub,
        usuario: usuarioLogoutSub,
        appType: app_type || (garcomAlvo && garcomAlvo.cargo !== 'todos' ? garcomAlvo.cargo : null)
      });
      const cookieOptions = { httpOnly: true, secure: true, sameSite: 'none' };
      res.clearCookie('token', cookieOptions);
      res.clearCookie('admin_token', cookieOptions);
      res.clearCookie('garcom_token', cookieOptions);
    } else {
      // Toggle explícito de fila (pausa)
      estadoPausaFinal = !!valPausado;
      const valPausaDb = valPausado ? (isPostgres ? true : 1) : (isPostgres ? false : 0);
      if (garcomAlvo) {
        await query("UPDATE garcons SET pausado = ? WHERE id = ?", [valPausaDb, garcomAlvo.id]);
      } else if (app_type) {
        const cargoBusca = (app_type === 'churrasco' || app_type === 'churrasqueiro') ? 'churrasqueiro' : app_type;
        await query("UPDATE garcons SET pausado = ? WHERE cargo = ? OR (cargo = 'churrasqueiro' AND ? = 'churrasco') OR usuario = ?", [valPausaDb, cargoBusca, app_type, app_type]);
      }

      // 4. Atualiza push_subscriptions apenas do colaborador logado (sem pausar colegas do mesmo cargo)
      if (endpoint) {
        await query("UPDATE push_subscriptions SET pausado = ? WHERE endpoint = ?", [valPausado, endpoint]);
      }
      if (req.user && req.user.role === 'admin' && app_type) {
        const adminSubId = `admin:${req.user.usuario || req.user.id || 'admin'}`;
        const types = expandAppTypes(app_type);
        if (types.length > 0) {
          await query(
            `UPDATE push_subscriptions SET pausado = ? WHERE garcom_id = ? AND LOWER(COALESCE(app_type, '')) IN (${types.map(() => '?').join(', ')})`,
            [valPausado, adminSubId, ...types]
          ).catch(() => {});
        }
      }
      if (garcomAlvo) {
        await query("UPDATE push_subscriptions SET pausado = ? WHERE garcom_id = ? OR garcom_id = ?", [valPausado, String(garcomAlvo.id), String(garcomAlvo.usuario)]);
      } else if (userId && (!req.user || req.user.role !== 'admin')) {
        await query("UPDATE push_subscriptions SET pausado = ? WHERE garcom_id = ?", [valPausado, String(userId)]);
      } else if (app_type) {
        const types = expandAppTypes(app_type);
        if (types.length > 0) {
          await query(`UPDATE push_subscriptions SET pausado = ? WHERE LOWER(COALESCE(app_type, '')) IN (${types.map(() => '?').join(', ')})`, [valPausado, ...types]);
        }
      }
    }
    invalidateGarconsCache();

    console.log(`👤 Fila [${app_type}]: Usuário ${userId || endpoint} (${tipo_acao || 'toggle'}) isOnline=${!isLogout}, pausado=${estadoPausaFinal}.`);

    const garcomIdFinal = garcomAlvo ? garcomAlvo.id : userId;
    const garcomUsuarioFinal = garcomAlvo ? garcomAlvo.usuario : (req.user ? req.user.usuario : String(userId || app_type));
    const garcomCargoFinal = garcomAlvo ? (garcomAlvo.cargo || app_type) : (app_type || 'setor');

    // 5. Notifica via Pusher para sincronizar clientes do setor em tempo real
    await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
      app_type,
      user_id: garcomUsuarioFinal,
      garcom_id: garcomIdFinal,
      cargo: garcomCargoFinal,
      pausado: estadoPausaFinal,
      is_online: !isLogout,
      tipo_acao: tipo_acao || (valPausado ? 'pausa' : 'ativo')
    });
    if (app_type === 'churrasqueiro' || app_type === 'churrasco') {
      const outroTipo = (app_type === 'churrasqueiro') ? 'churrasco' : 'churrasqueiro';
      await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
        app_type: outroTipo,
        user_id: garcomUsuarioFinal,
        garcom_id: garcomIdFinal,
        cargo: garcomCargoFinal,
        pausado: estadoPausaFinal,
        is_online: !isLogout,
        tipo_acao: tipo_acao || (valPausado ? 'pausa' : 'ativo')
      });
    }

    // 6. Notifica via Pusher garcom-status-alterado (sincroniza o painel Admin e lista de equipe em tempo real!)
    await safePusherTrigger('garconnexpress', 'garcom-status-alterado', {
      garcom_id: garcomIdFinal,
      usuario: garcomUsuarioFinal,
      cargo: garcomCargoFinal,
      pausado: estadoPausaFinal,
      is_online: !isLogout,
      tipo_acao: tipo_acao || (valPausado ? 'pausa' : 'ativo')
    });

    res.json({ success: true, pausado: estadoPausaFinal, is_online: !isLogout });
  } catch (error) {
    console.error("Erro ao alternar fila do setor:", error.message);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/setor/status-fila', isAuthenticated, async (req, res) => {
  const { app_type, endpoint } = req.query;
  const userId = req.user ? (req.user.id || req.user.usuario) : null;
  try {
    let isPausado = false;
    
    // 1. Prioriza a tabela garcons se o colaborador estiver autenticado (ignora ID numérico quando for Admin)
    if (userId && (!req.user || req.user.role !== 'admin')) {
      const g = await query("SELECT pausado, is_online FROM garcons WHERE id = ? OR usuario = ?", [
        isNaN(Number(userId)) ? -1 : Number(userId),
        String(userId)
      ]);
      if (g && g.rows && g.rows.length > 0) {
        isPausado = Boolean(g.rows[0].pausado);
        return res.json({ success: true, pausado: isPausado, is_online: Boolean(g.rows[0].is_online) });
      }
    }

    // 2. Se for setor (cozinha/churrasqueiro) sem garcom específico, busca pelo cargo
    if (app_type) {
      const cargoBusca = (app_type === 'churrasco' || app_type === 'churrasqueiro') ? 'churrasqueiro' : app_type;
      const gCargo = await query("SELECT pausado, is_online FROM garcons WHERE cargo = ? OR usuario = ? LIMIT 1", [cargoBusca, app_type]);
      if (gCargo && gCargo.rows && gCargo.rows.length > 0) {
        isPausado = Boolean(gCargo.rows[0].pausado);
        return res.json({ success: true, pausado: isPausado, is_online: Boolean(gCargo.rows[0].is_online) });
      }
    }

    // 3. Fallback para push_subscriptions por endpoint ou garcom_id
    let r;
    if (endpoint) {
      r = await query("SELECT pausado FROM push_subscriptions WHERE endpoint = ?", [endpoint]);
    } else if (userId && app_type) {
      r = await query("SELECT pausado FROM push_subscriptions WHERE garcom_id = ? AND app_type = ?", [String(userId), app_type]);
    }
    if (r && r.rows && r.rows.length > 0) {
      isPausado = (r.rows[0].pausado === 1 || r.rows[0].pausado === true);
    }
    res.json({ success: true, pausado: isPausado });
  } catch (error) {
    res.json({ success: false, pausado: false });
  }
});

async function checkTemItemCozinha(itensIds) {
  if (!itensIds || itensIds.length === 0) return false;
  const configSetores = await carregarConfigSetores(query);
  const uniqueIds = [...new Set(itensIds)];
  const menuItemsRes = await query(`SELECT id, enviar_cozinha, enviar_churrasco, categoria FROM menu WHERE id IN (${uniqueIds.map(() => '?').join(',')})`, uniqueIds);
  return (menuItemsRes.rows || []).some(m => isItemParaCozinhaComConfig(m, configSetores));
}

async function checkTemItemChurrasco(itensIds) {
  if (!itensIds || itensIds.length === 0) return false;
  const configSetores = await carregarConfigSetores(query);
  const uniqueIds = [...new Set(itensIds)];
  const menuItemsRes = await query(`SELECT id, enviar_churrasco, categoria FROM menu WHERE id IN (${uniqueIds.map(() => '?').join(',')})`, uniqueIds);
  return (menuItemsRes.rows || []).some(m => isItemParaChurrascoComConfig(m, configSetores));
}

async function notifyDeliveryStatusToBot(number, status, pedidoId, tempo = null, mensagem = null) {
  if (!botUrlFinal) return;
  try {
    const botUrl = botUrlFinal.endsWith('/') ? botUrlFinal : `${botUrlFinal}/`;
    await fetch(`${botUrl}api/notify-delivery`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${BOT_SECRET}`
      },
      body: JSON.stringify({ number, status, pedidoId, tempo, mensagem })
    });
    console.log(`✅ [Notificação Bot] Status '${status}' enviado para ${number}`);
  } catch (e) {
    console.error(`❌ Erro ao notificar bot sobre status delivery:`, e.message);
  }
}

async function marcarSetorProntoEemitirNotificacao(id, { setor, filtroSql, emoji, nomeLocal }) {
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

  if (isFuncionario) {
    await consolidarItensPedido(id);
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

app.put('/api/pedidos/:id/cozinha-pronto', statusLimiter, isAuthenticated, async (req, res) => {
  try {
    const filterCozinha = await getFilterCozinha();
    await marcarSetorProntoEemitirNotificacao(req.params.id, {
      setor: 'cozinha',
      filtroSql: filterCozinha,
      emoji: '🍳',
      nomeLocal: 'na Cozinha'
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.put('/api/pedidos/:id/churrasco-pronto', statusLimiter, isAuthenticated, async (req, res) => {
  try {
    const filterChurrasco = await getFilterChurrasco();
    await marcarSetorProntoEemitirNotificacao(req.params.id, {
      setor: 'churrasqueiro',
      filtroSql: filterChurrasco,
      emoji: '🍢',
      nomeLocal: 'no Churrasqueiro'
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// Helper para gerar a cláusula WHERE de itens da cozinha de forma consistente (usa cache de setores)
async function getFilterCozinha() {
  const cfgSetores = await carregarConfigSetores(query);
  const hasCozinhaConfig = Boolean(cfgSetores.hasCozinhaConfig);
  const categoriasCozinha = cfgSetores.categoriasCozinha || [];
  const hasChurrConfig = Boolean(cfgSetores.hasChurrascoConfig);
  const categoriasChurrasco = cfgSetores.categoriasChurrasco || [];
  
  const sqlTrue = isPostgres ? 'TRUE' : '1';
  const sqlFalse = isPostgres ? 'FALSE' : '0';

  let matchCozinhaCat = sqlFalse;
  if (hasCozinhaConfig && Array.isArray(categoriasCozinha)) {
    if (categoriasCozinha.length > 0) {
      const catList = categoriasCozinha.map(c => `'${c.trim().toUpperCase().replace(/'/g, "''")}'`).join(',');
      matchCozinhaCat = `UPPER(TRIM(m.categoria)) IN (${catList})`;
    } else {
      matchCozinhaCat = sqlFalse; // Se configurado e vazio, não envia nada da cozinha por categoria
    }
  } else {
    // Se não configurado, assume Cozinha por padrão EXCETO para bebidas, bar e sobremesas conhecidas
    matchCozinhaCat = `(
      UPPER(TRIM(m.categoria)) NOT LIKE '%BEBIDA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%CERVEJA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%REFRIGERANTE%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%SUCO%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%DRINK%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%AGUA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%ÁGUA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%DOSE%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%BAR%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%VINHO%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%WHISKY%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%VODKA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%CACHAÇA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%CACHACA%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%CHOPP%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%ENERGÉTICO%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%ENERGETICO%' AND
      UPPER(TRIM(m.categoria)) NOT LIKE '%SOBREMESA%'
    )`;
  }

  let isChurrascoCat = sqlFalse;
  if (hasChurrConfig && Array.isArray(categoriasChurrasco)) {
    if (categoriasChurrasco.length > 0) {
      const churrCatList = categoriasChurrasco.map(c => `'${c.trim().toUpperCase().replace(/'/g, "''")}'`).join(',');
      isChurrascoCat = `UPPER(TRIM(m.categoria)) IN (${churrCatList})`;
    } else {
      isChurrascoCat = sqlFalse; // Se configurado e vazio, nenhuma categoria é churrasco
    }
  } else {
    isChurrascoCat = "(UPPER(TRIM(m.categoria)) LIKE '%CHURRASCO%' OR UPPER(TRIM(m.categoria)) LIKE '%ESPET%' OR UPPER(TRIM(m.categoria)) LIKE '%CARNE%' OR UPPER(TRIM(m.categoria)) LIKE '%GRELH%')";
  }

  return `(
    CASE 
      WHEN m.enviar_churrasco = ${sqlTrue} THEN 0
      WHEN m.enviar_cozinha = ${sqlTrue} THEN 1
      WHEN m.enviar_cozinha = ${sqlFalse} THEN 0
      WHEN m.enviar_churrasco = ${sqlFalse} AND ${matchCozinhaCat} THEN 1
      WHEN ${isChurrascoCat} THEN 0
      WHEN ${matchCozinhaCat} THEN 1
      ELSE 0
    END = 1
  )`;
}

async function getFilterChurrasco() {
  try {
    const cfgSetores = await carregarConfigSetores(query);
    const hasConfig = Boolean(cfgSetores.hasChurrascoConfig);
    const categoriasChurrasco = cfgSetores.categoriasChurrasco || [];
    
    const sqlTrue = isPostgres ? 'TRUE' : '1';
    const sqlFalse = isPostgres ? 'FALSE' : '0';

    let fallbackCheck = '';
    if (hasConfig && Array.isArray(categoriasChurrasco)) {
      if (categoriasChurrasco.length > 0) {
        const catList = categoriasChurrasco.map(c => `'${c.trim().toUpperCase().replace(/'/g, "''")}'`).join(',');
        fallbackCheck = `UPPER(TRIM(m.categoria)) IN (${catList})`;
      } else {
        fallbackCheck = sqlFalse; // Se configurado e vazio, não envia nada ao churrasqueiro por categoria
      }
    } else {
      fallbackCheck = "(UPPER(TRIM(m.categoria)) LIKE '%CHURRASCO%' OR UPPER(TRIM(m.categoria)) LIKE '%ESPET%' OR UPPER(TRIM(m.categoria)) LIKE '%CARNE%' OR UPPER(TRIM(m.categoria)) LIKE '%GRELH%')";
    }

    return `(
      CASE 
        WHEN m.enviar_churrasco = ${sqlTrue} THEN 1
        WHEN m.enviar_churrasco = ${sqlFalse} THEN 0
        WHEN ${fallbackCheck} THEN 1
        ELSE 0
      END = 1
    )`;
  } catch (err) {
    console.error('⚠️ Erro ao obter categorias do churrasco:', err.message);
    return "(UPPER(TRIM(m.categoria)) LIKE '%CHURRASCO%' OR UPPER(TRIM(m.categoria)) LIKE '%ESPET%' OR UPPER(TRIM(m.categoria)) LIKE '%CARNE%' OR UPPER(TRIM(m.categoria)) LIKE '%GRELH%')";
  }
}

// Helper para combinar filtros de produção (Cozinha + Churrasco)
async function getFilterPreparo() {
  const filterCozinha = await getFilterCozinha();
  const filterChurrasco = await getFilterChurrasco();
  return `((${filterCozinha}) OR (${filterChurrasco}))`;
}

const marcarEntregueLocks = new Set();
app.put('/api/pedidos/:id/marcar-entregue', statusLimiter, isAuthenticated, async (req, res) => {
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

      // Marca como entregue apenas os itens que já estão PRONTOS ou que NÃO são de preparo (bebidas etc)
      await query(`
        UPDATE pedido_itens 
        SET status = 'entregue' 
        WHERE pedido_id = ? 
        AND (status = 'pronto' OR (status = 'pendente' AND menu_id IN (SELECT id FROM menu m WHERE NOT (${filterPreparo}))))
      `, [id]);
    } else {
      // BLOQUEIO SERVER-SIDE: Verifica se há itens SENDO FEITOS na cozinha ou no churrasqueiro (a menos que seja forçar como Admin/Garçom)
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

      await query("UPDATE pedido_itens SET status = 'entregue' WHERE pedido_id = ?", [id]);
    }
    
    // Consolidação de itens duplicados após entrega
    await consolidarItensPedido(id);

    // Só muda status do pedido para 'servido' se TODOS os itens foram entregues
    const pendentesCount = (await query("SELECT COUNT(*) as total FROM pedido_itens WHERE pedido_id = ? AND status IN ('pendente', 'pronto')", [id])).rows[0].total;
    
    // Busca status anterior para evitar notificações redundantes
    const prevStatusRes = await query("SELECT status FROM pedidos WHERE id = ?", [id]);
    const prevStatus = prevStatusRes.rows[0] ? prevStatusRes.rows[0].status : null;

    if (itensMarcadosEntrega.length === 0 && parseInt(pendentesCount) === 0 && prevStatus === 'servido' && !apenasProntos) {
      marcarEntregueLocks.delete(id);
      return res.status(409).json({ 
        error: 'JA_ENTREGUE', 
        mensagem: 'Este pedido já foi entregue pelo garçom no aplicativo.' 
      });
    }

    if (parseInt(pendentesCount) === 0) {
      if (prevStatus !== 'servido') {
        await query("UPDATE pedidos SET status = 'servido' WHERE id = ?", [id]);
        const itensServidos = itensMarcadosEntrega.length > 0
          ? normalizarItensParaNotificacao(itensMarcadosEntrega)
          : await buscarItensPedidoParaNotificacao(id);
        await notifyStatus(id, null, 'servido', null, null, null, null, { itens: itensServidos });
      }
    } else {
      const detalhesEntrega = formatarDetalhesItensEntregues(itensMarcadosEntrega);
      if (detalhesEntrega) {
        await notifyStatus(id, null, 'itens_atualizados', null, detalhesEntrega);
      }
    }
    
    res.json({ success: true, entregueTudo: parseInt(pendentesCount) === 0 });
  } catch (error) { 
    console.error('Erro ao marcar entregue:', error);
    res.status(500).json({ error: error.message }); 
  } finally {
    marcarEntregueLocks.delete(id);
  }
});

// PUT /api/pedidos/:id/itens/:itemId/entregar - Entregar item individual
app.put('/api/pedidos/:id/itens/:itemId/entregar', statusLimiter, isAuthenticated, async (req, res) => {
  const { id, itemId } = req.params;
  try {
    const itemEntregueInfo = (await query("SELECT pi.menu_id, pi.quantidade, COALESCE(m.nome, 'Item') as nome FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.id = ? AND pi.pedido_id = ?", [itemId, id])).rows[0];
    await query("UPDATE pedido_itens SET status = 'entregue' WHERE id = ? AND pedido_id = ?", [itemId, id]);
    await consolidarItensPedido(id);

    const itens = (await query("SELECT status FROM pedido_itens WHERE pedido_id = ?", [id])).rows;
    const todosEntregues = itens.length > 0 && itens.every(i => i.status === 'entregue' || i.status === 'cancelado');
    
    const pedidoObj = (await query("SELECT mesa_id, garcom_id FROM pedidos WHERE id = ?", [id])).rows[0];

    if (todosEntregues) {
      await query("UPDATE pedidos SET status = 'servido' WHERE id = ?", [id]);
      const itensServidos = itemEntregueInfo
        ? normalizarItensParaNotificacao([itemEntregueInfo])
        : await buscarItensPedidoParaNotificacao(id);
      await notifyStatus(id, null, 'servido', null, null, null, null, { itens: itensServidos });
    } else {
      const detalhesEntrega = itemEntregueInfo ? formatarDetalhesItensEntregues([itemEntregueInfo]) : null;
      await notifyStatus(id, null, 'itens_atualizados', null, detalhesEntrega);
    }

    if (pedidoObj && pedidoObj.mesa_id) {
      safePusherTrigger('garconnexpress', `item-entregue-mesa-${pedidoObj.mesa_id}`, {
        pedido_id: id,
        itemId,
        todosEntregues
      }).catch(console.error);
    }

    res.json({ success: true, todosEntregues });
  } catch (error) {
    console.error('Erro ao entregar item individual:', error);
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/itens/:id/pronto', isAuthenticated, async (req, res) => {
  const { id } = req.params;
  try {
    const item = (await query("SELECT pi.pedido_id, pi.menu_id, pi.quantidade, pi.observacao, COALESCE(m.nome, 'Item') as nome FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.id = ?", [id])).rows[0];
    if (!item) return res.status(404).json({ error: 'Item não encontrado' });

    // Tenta encontrar um item idêntico que já foi entregue para mesclar
    const itemExistente = (await query(
      "SELECT id, quantidade FROM pedido_itens WHERE pedido_id = ? AND menu_id = ? AND status = 'entregue' AND (observacao = ? OR (observacao IS NULL AND ? IS NULL)) AND id != ?", 
      [item.pedido_id, item.menu_id, item.observacao, item.observacao, id]
    )).rows[0];

    if (itemExistente) {
      // Mescla com o item existente e remove o atual
      await query("UPDATE pedido_itens SET quantidade = quantidade + ? WHERE id = ?", [item.quantidade, itemExistente.id]);
      await query("DELETE FROM pedido_itens WHERE id = ?", [id]);
    } else {
      // Apenas marca como entregue (OU PRONTO? A função chama /pronto mas o código original marca como entregue?)
      // Na verdade, cozinha marca como pronto, garçom marca como entregue.
      // Vou manter a lógica de marcar como entregue se for essa a intenção da rota original
      await query("UPDATE pedido_itens SET status = 'entregue' WHERE id = ?", [id]);
    }

    // Verifica se ainda existem itens pendentes no pedido
    const pendentes = (await query("SELECT id FROM pedido_itens WHERE pedido_id = ? AND status IN ('pendente', 'pronto')", [item.pedido_id])).rows;
    
    // Busca status anterior para evitar notificações redundantes
    const prevStatusRes = await query("SELECT status FROM pedidos WHERE id = ?", [item.pedido_id]);
    const prevStatus = prevStatusRes.rows[0] ? prevStatusRes.rows[0].status : null;

    if (pendentes.length === 0) {
      if (prevStatus !== 'servido') {
        await query("UPDATE pedidos SET status = 'servido' WHERE id = ?", [item.pedido_id]);
        const itensServidos = await buscarItensPedidoParaNotificacao(item.pedido_id);
        await notifyStatus(item.pedido_id, null, 'servido', null, null, null, null, { itens: itensServidos });
      }
    } else {
      const detalhesEntrega = formatarDetalhesItensEntregues([item]);
      await notifyStatus(item.pedido_id, null, 'itens_atualizados', null, detalhesEntrega);
    }
    
    res.json({ success: true });
  } catch (error) { 
    console.error('Erro ao marcar item pronto/entregue:', error);
    res.status(500).json({ error: error.message }); 
  }
});

// Endpoint de eventos em tempo real nativo (Server-Sent Events)
app.get(['/api/events', '/api/events/stream'], (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  res.write(`data: ${JSON.stringify({ event: 'connected', timestamp: Date.now() })}\n\n`);
  sseClients.add(res);

  // No Vercel (arquitetura Serverless), a função possui um tempo limite máximo de execução.
  // Para evitar que o Vercel cancele o processo abruptamente com "Runtime Timeout Error after 300 seconds",
  // encerramos graciosamente a conexão aos 25 segundos no Vercel.
  // O navegador (EventSource) se reconecta em 1 segundo de forma totalmente transparente.
  let vercelTimer = null;
  if (process.env.VERCEL) {
    vercelTimer = setTimeout(() => {
      sseClients.delete(res);
      try {
        res.write(`data: ${JSON.stringify({ event: 'reconnect', timestamp: Date.now() })}\n\n`);
        res.end();
      } catch (err) {}
    }, 25000);
  }

  req.on('close', () => {
    if (vercelTimer) clearTimeout(vercelTimer);
    sseClients.delete(res);
  });
});

app.put('/api/pedidos/:id/taxa', isAuthenticated, async (req, res) => {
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

    // Notifica garçom e admin em tempo real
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

    // Notifica o cardápio digital do cliente em tempo real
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

    res.json({ success: true, total: total, cobrar_taxa: cobrar_taxa });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.put('/api/pedidos/:id/ajustes', isAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { acrescimo, desconto } = req.body;
  try {
    const acrescimoNum = Math.max(0, parseFloat(acrescimo) || 0);
    const descontoNum = Math.max(0, parseFloat(desconto) || 0);

    const pedidoOriginal = (await query("SELECT p.mesa_id, p.garcom_id, p.taxa_entrega, p.cobrar_taxa, p.is_comanda, p.is_funcionario, p.funcionario_nome, p.mesa_numero as p_mesa_numero, m.numero as mesa_numero, m.is_comanda as mesa_is_comanda, m.is_funcionario as m_is_funcionario, m.funcionario_nome as m_funcionario_nome FROM pedidos p LEFT JOIN mesas m ON CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) WHERE p.id = ?", [id])).rows[0];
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

    const rawMesaNum = pedidoOriginal.mesa_numero || pedidoOriginal.p_mesa_numero;
    const mesaNum = rawMesaNum || (!pedidoOriginal.mesa_id ? 'Balcão' : pedidoOriginal.mesa_id);
    const isComVal = !!(pedidoOriginal.is_comanda || pedidoOriginal.mesa_is_comanda);
    const isFuncVal = !!(pedidoOriginal.is_funcionario || pedidoOriginal.m_is_funcionario || /^(func|staff|f-)/i.test(rawMesaNum || ''));
    const funcNomeVal = pedidoOriginal.funcionario_nome || pedidoOriginal.m_funcionario_nome || null;

    const formataMoeda = (val) => Number(val).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let tipoAjuste = 'ajuste';
    let detalhesAjuste = '';

    if (acrescimoNum > 0 && descontoNum > 0) {
      tipoAjuste = 'misto';
      detalhesAjuste = `➕ Acréscimo: R$ ${formataMoeda(acrescimoNum)} | 🏷️ Desconto: R$ ${formataMoeda(descontoNum)}`;
    } else if (acrescimoNum > 0) {
      tipoAjuste = 'acrescimo';
      detalhesAjuste = `➕ Acréscimo: R$ ${formataMoeda(acrescimoNum)}`;
    } else if (descontoNum > 0) {
      tipoAjuste = 'desconto';
      detalhesAjuste = `🏷️ Desconto: R$ ${formataMoeda(descontoNum)}`;
    } else {
      tipoAjuste = 'zerado';
      detalhesAjuste = 'Ajustes zerados (sem acréscimo / sem desconto)';
    }

    safePusherTrigger('garconnexpress', 'status-atualizado', {
      status: 'ajuste_conta',
      tipo_ajuste: tipoAjuste,
      detalhes_ajuste: detalhesAjuste,
      pedido_id: id,
      mesa_id: pedidoOriginal ? pedidoOriginal.mesa_id : null,
      mesa_numero: mesaNum,
      is_comanda: isComVal,
      is_funcionario: isFuncVal,
      funcionario_nome: funcNomeVal,
      garcom_id: pedidoOriginal ? pedidoOriginal.garcom_id : null,
      acrescimo: acrescimoNum,
      desconto: descontoNum,
      subtotal: subtotal,
      total: total
    }).catch(console.error);

    if (pedidoOriginal && pedidoOriginal.mesa_id) {
      safePusherTrigger('garconnexpress', `taxa-atualizada-mesa-${pedidoOriginal.mesa_id}`, {
        status: 'ajuste_conta',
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

app.get('/api/caixa/status', ensureDbInitialized, async (req, res) => {
  try {
    let caixa;
    const forceFresh = req.query.fresh === '1';
    if (!forceFresh) {
      const cached = operationalCache.get('caixa_status');
      if (cached !== undefined) {
        caixa = cached;
      }
    }
    if (caixa === undefined) {
      const result = await query("SELECT * FROM fluxo_caixa WHERE status = 'aberto' ORDER BY id DESC LIMIT 1");
      caixa = result.rows[0] || null;
      operationalCache.set('caixa_status', caixa, 5);
    }

    if (!caixa) {
      return sendJsonWithEtag(req, res, null, { cacheControl: 'private, no-cache' });
    }
    
    // Verifica se a requisição tem um token válido de admin
    let isUserAdmin = false;
    const token = req.headers.authorization?.split(' ')[1] || req.cookies.admin_token || req.cookies.token;
    if (token && token !== 'null' && token !== 'undefined') {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded.role === 'admin') {
          isUserAdmin = true;
        }
      } catch (err) {
        // Ignora erro, assume que não é admin
      }
    }

    if (isUserAdmin) {
      return sendJsonWithEtag(req, res, caixa, { cacheControl: 'private, no-cache' });
    } else {
      // Retorna apenas se o caixa está aberto para clientes e colaboradores comuns, ocultando faturamento
      return sendJsonWithEtag(req, res, { id: caixa.id, status: caixa.status, aberto: true }, { cacheControl: 'private, no-cache' });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/caixa/abrir', isAdmin, async (req, res) => {
  const { valor_inicial } = req.body;
  const valInicialNum = parseFloat(valor_inicial) || 0;
  if (valInicialNum < 0) {
    return res.status(400).json({ error: 'O valor inicial não pode ser negativo.' });
  }
  try {
    const aberto = await query("SELECT id FROM fluxo_caixa WHERE status = 'aberto'");
    if (aberto.rows.length > 0) return res.status(400).json({ error: 'Já existe um caixa aberto' });
    const spDate = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const dataLocal = spDate.getFullYear() + '-' + String(spDate.getMonth() + 1).padStart(2, '0') + '-' + String(spDate.getDate()).padStart(2, '0') + ' ' + String(spDate.getHours()).padStart(2, '0') + ':' + String(spDate.getMinutes()).padStart(2, '0') + ':' + String(spDate.getSeconds()).padStart(2, '0');
    await query("INSERT INTO fluxo_caixa (valor_inicial, status, data_abertura) VALUES (?, 'aberto', ?)", [valInicialNum, dataLocal]);
    invalidateCaixaCache();
    await safePusherTrigger('garconnexpress', 'status-caixa-atualizado', { status: 'aberto' });
    
    // Notificação WhatsApp com AWAIT obrigatório para Serverless
    await sendWhatsAppMessage(`💰 *CAIXA ABERTO*\n🕒 Horário: ${new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}\n💵 Valor Inicial: R$ ${Number(valInicialNum).toFixed(2)}`).catch(e => console.error('Erro Wpp:', e.message));

    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro ao abrir caixa' }); }
});

app.post('/api/caixa/fechar', isAdmin, async (req, res) => {
  const { valor_final, id } = req.body;
  try {
    const pedidosAtivos = await query("SELECT id FROM pedidos WHERE status NOT IN ('entregue', 'cancelado', 'rascunho')");
    if (pedidosAtivos.rows.length > 0) return res.status(400).json({ error: 'Existem pedidos pendentes.' });
    
    // Busca dados do caixa antes de fechar para o relatório do WhatsApp
    const dadosCaixa = (await query("SELECT * FROM fluxo_caixa WHERE id = ?", [id])).rows[0];

    const spDate = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const dataLocal = spDate.getFullYear() + '-' + String(spDate.getMonth() + 1).padStart(2, '0') + '-' + String(spDate.getDate()).padStart(2, '0') + ' ' + String(spDate.getHours()).padStart(2, '0') + ':' + String(spDate.getMinutes()).padStart(2, '0') + ':' + String(spDate.getSeconds()).padStart(2, '0');
    await query("UPDATE fluxo_caixa SET valor_final = ?, status = 'fechado', data_fechamento = ? WHERE id = ?", [valor_final, dataLocal, id]);
    invalidateCaixaCache();

    // Expira todos os códigos de acesso ativos ao fechar o caixa
    await query("UPDATE codigos_acesso SET status = 'expirado' WHERE status = 'ativo'");

    // Limpa todas as comandas descartáveis livres (mesa e balcão) ao fechar o caixa (mantém mesas físicas fixas)
    try {
      const comandasParaLimpar = await query("SELECT id, numero, tipo, is_comanda FROM mesas WHERE status = 'livre' AND (COALESCE(is_comanda, 0) = 1 OR tipo = 'comanda' OR tipo = 'balcao' OR LOWER(CAST(numero AS TEXT)) LIKE 'comanda%' OR LOWER(CAST(numero AS TEXT)) LIKE 'balc%')");
      for (const c of (comandasParaLimpar.rows || [])) {
        const numTrim = String(c.numero || '').trim();
        if (/^\d+$/.test(numTrim) && c.tipo !== 'comanda' && c.tipo !== 'balcao' && !numTrim.toLowerCase().startsWith('comanda') && !numTrim.toLowerCase().startsWith('balc')) continue;
        await query("DELETE FROM mesas WHERE id = ?", [c.id]);
      }
      if ((comandasParaLimpar.rows || []).length > 0) {
        await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
      }
    } catch (errCleanMesas) {
      console.warn('⚠️ Erro ao limpar comandas ao fechar caixa:', errCleanMesas.message);
    }
    
    // Força a desconexão de todos os garçons
    await safePusherTrigger('garconnexpress', 'caixa-encerrado', {});

    await safePusherTrigger('garconnexpress', 'status-caixa-atualizado', { status: 'fechado' });

    // Notificação WhatsApp detalhada com AWAIT obrigatório para Serverless
    if (dadosCaixa) {
      const msgWpp = `🔴 *CAIXA FECHADO*\n🕒 Horário: ${new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}\n\n` +
                     `📊 *RESUMO DO DIA:*\n` +
                     `💵 Dinheiro: R$ ${Number(dadosCaixa.total_dinheiro || 0).toFixed(2)}\n` +
                     `💳 Cartão: R$ ${Number(dadosCaixa.total_cartao || 0).toFixed(2)}\n` +
                     `📱 Pix: R$ ${Number(dadosCaixa.total_pix || 0).toFixed(2)}\n` +
                     `📈 Total Vendas: R$ ${Number(dadosCaixa.total_vendas || 0).toFixed(2)}\n` +
                     `🏁 Valor Final: R$ ${Number(valor_final || 0).toFixed(2)}`;
      await sendWhatsAppMessage(msgWpp).catch(e => console.error('Erro Wpp:', e.message));
    }

    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro ao fechar caixa' }); }
});

// --- MOVIMENTAÇÕES DE CAIXA (SANGRIA E SUPRIMENTO) ---
app.post('/api/caixa/movimentacao', isAdmin, async (req, res) => {
  const { caixa_id, tipo, valor, motivo } = req.body;
  const valNum = parseFloat(valor) || 0;
  
  if (valNum <= 0) {
    return res.status(400).json({ error: 'O valor da movimentação deve ser maior que zero.' });
  }
  if (tipo !== 'sangria' && tipo !== 'suprimento') {
    return res.status(400).json({ error: 'Tipo de movimentação inválido (deve ser sangria ou suprimento).' });
  }

  try {
    const cx = (await query("SELECT id, status, total_dinheiro FROM fluxo_caixa WHERE id = ?", [caixa_id])).rows[0];
    if (!cx) {
      return res.status(404).json({ error: 'Caixa não encontrado.' });
    }
    if (cx.status !== 'aberto') {
      return res.status(400).json({ error: 'Não é possível movimentar um caixa fechado.' });
    }

    // Se for sangria, verificar se há saldo suficiente em dinheiro
    if (tipo === 'sangria' && cx.total_dinheiro < valNum) {
      return res.status(400).json({ error: `Saldo em dinheiro insuficiente no caixa. Disponível: R$ ${cx.total_dinheiro.toFixed(2)}` });
    }

    // Inserir registro de movimentação
    await query("INSERT INTO caixa_movimentacoes (caixa_id, tipo, valor, motivo) VALUES (?, ?, ?, ?)", [caixa_id, tipo, valNum, motivo || '']);

    // Atualizar saldo em dinheiro do caixa
    const operador = tipo === 'sangria' ? '-' : '+';
    await query(`UPDATE fluxo_caixa SET total_dinheiro = total_dinheiro ${operador} ? WHERE id = ?`, [valNum, caixa_id]);
    invalidateCaixaCache();

    await safePusherTrigger('garconnexpress', 'status-caixa-atualizado', { status: 'aberto' });

    // Enviar notificação de WhatsApp
    const emoji = tipo === 'sangria' ? '📤' : '📥';
    const msgWpp = `${emoji} *MOVIMENTAÇÃO DE CAIXA*\n🕒 Horário: ${new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}\n📝 Tipo: ${tipo.toUpperCase()}\n💵 Valor: R$ ${valNum.toFixed(2)}\n💬 Motivo: ${motivo || 'Sem observações'}`;
    await sendWhatsAppMessage(msgWpp).catch(e => console.error('Erro Wpp:', e.message));

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/caixa/:id/movimentacoes', isAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query("SELECT * FROM caixa_movimentacoes WHERE caixa_id = ? ORDER BY data DESC", [id]);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- CONFIGURAÇÕES DE DELIVERY (CONTROLE INDEPENDENTE) ---
// --- LIMPANDO DELIVERY ---

app.get('/api/pedidos/ativos-detalhado', ensureDbInitialized, isAuthenticated, async (req, res) => {
  try {
    const filtroDeliverySql = req.query.delivery === 'true' ? " AND p.garcom_id = 'DELIVERY'" : '';
    let pedidosRes;
    try {
      pedidosRes = await query(`
        SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, COALESCE(m.tipo, CASE WHEN UPPER(COALESCE(p.mesa_numero, '')) LIKE '%BALC%' THEN 'balcao' WHEN p.mesa_id IS NULL AND (p.garcom_id IS NULL OR p.garcom_id != 'DELIVERY') THEN 'balcao' ELSE NULL END) as mesa_tipo, (CASE WHEN COALESCE(p.is_comanda, 0) = 1 OR COALESCE(m.is_comanda, 0) = 1 THEN 1 ELSE 0 END) as is_comanda, g.nome as garcom_nome 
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
          await query("ALTER TABLE mesas ADD COLUMN IF NOT EXISTS tipo TEXT DEFAULT 'mesa'; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mesa_numero TEXT; ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS is_comanda INTEGER DEFAULT 0;");
        }
      } catch (migErr) {}
      
      try {
        pedidosRes = await query(`
          SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, CASE WHEN UPPER(COALESCE(p.mesa_numero, m.numero, '')) LIKE '%BALC%' THEN 'balcao' WHEN p.mesa_id IS NULL AND (p.garcom_id IS NULL OR p.garcom_id != 'DELIVERY') THEN 'balcao' ELSE 'mesa' END as mesa_tipo, g.nome as garcom_nome 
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
      if (p.created_str || p.created_at) {
        p.created_at = normalizarDataIsoUtc(p.created_str || p.created_at) || p.created_at;
        delete p.created_str;
      }
      if (p.fechamento_str || p.fechamento_solicitado_em) {
        p.fechamento_solicitado_em = normalizarDataIsoUtc(p.fechamento_str || p.fechamento_solicitado_em) || p.fechamento_solicitado_em;
        delete p.fechamento_str;
      }
      return p;
    });
    if (pedidos.length === 0) return sendJsonWithEtag(req, res, [], { cacheControl: 'private, no-cache' });

    const pedidoIds = pedidos.map(p => p.id);
    const placeholders = pedidoIds.map(() => '?').join(',');
    // FIX #4: LEFT JOIN sem m.imagem para eliminar egress de Base64 em atualizações de pedidos ativos
    const itensRes = await query(`
      SELECT pi.*, CAST(pi.created_at AS TEXT) as created_str, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco
      FROM pedido_itens pi
      LEFT JOIN menu m ON pi.menu_id = m.id
      WHERE pi.pedido_id IN (${placeholders})
    `, pedidoIds).catch(() => query(`
      SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco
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

app.get('/api/pedidos', ensureDbInitialized, isAuthenticated, async (req, res) => {
  if (req.query.ping === '1') {
    if (typeof checkAndNotifyDelayedOrders === 'function') {
      checkAndNotifyDelayedOrders().catch(err => console.warn('⚠️ Erro ao verificar atrasos (background):', err.message));
    }
    return res.json({ ok: true });
  }
  try {
    let result;
    try {
      result = await query(`
        SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, COALESCE(p.is_comanda, m.is_comanda) as is_comanda, m.tipo as mesa_tipo, g.nome as garcom_nome 
        FROM pedidos p 
        LEFT JOIN mesas m ON (
          CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
          OR (
            NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
            AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
          )
        ) 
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
          SELECT p.*, CAST(p.created_at AS TEXT) as created_str, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, COALESCE(p.mesa_numero, m.numero) as mesa_numero, COALESCE(p.is_comanda, m.is_comanda) as is_comanda, m.tipo as mesa_tipo, g.nome as garcom_nome 
          FROM pedidos p 
          LEFT JOIN mesas m ON (
            CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
            OR (
              NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
              AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
            )
          ) 
          LEFT JOIN garcons g ON p.garcom_id = g.usuario 
          WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho') 
          ORDER BY p.created_at DESC
        `);
      } catch(finalErr) {
        result = await query(`
          SELECT p.*, m.numero as mesa_numero, COALESCE(p.is_comanda, m.is_comanda) as is_comanda, m.tipo as mesa_tipo, g.nome as garcom_nome 
          FROM pedidos p 
          LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) 
          LEFT JOIN garcons g ON p.garcom_id = g.usuario 
          WHERE p.status NOT IN ('entregue', 'cancelado', 'rascunho') 
          ORDER BY p.created_at DESC
        `);
      }
    }
    return sendJsonWithEtag(req, res, result.rows || [], { cacheControl: 'private, no-cache' });
  } catch (error) {
    console.error('❌ Erro em GET /api/pedidos:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/pedidos/cozinha', ensureDbInitialized, isAuthenticated, async (req, res) => {
  res.setHeader('X-Debug-Version', '1.0.3');
  try {
    const filterCozinha = await getFilterCozinha();
    
    // Lógica super restrita: SÓ mostra o que for recebido, aguardando fechamento, pronto ou funcionário em consumo ('servido')
    const whereClause = getWherePedidosSetorSql();

    if (process.env.DEBUG_HTTP_LOGS === 'true') {
      console.log(`🔎 [Cozinha] Filtro SQL: ${filterCozinha}`);
    }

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
      LEFT JOIN mesas mes ON (CAST(p.mesa_id AS TEXT) = CAST(mes.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(mes.numero AS TEXT)) 
      LEFT JOIN garcons g ON p.garcom_id = g.usuario
      WHERE (${whereClause}) AND ${filterCozinha}
      ORDER BY p.created_at ASC
    `);
    
    if (process.env.DEBUG_HTTP_LOGS === 'true' && result.rows.length > 0) {
      console.log(`👨‍🍳 [Cozinha] Enviando ${result.rows.length} itens. IDs de pedidos:`, [...new Set(result.rows.map(r => r.pedido_id))]);
    }
    
    return sendJsonWithEtag(req, res, result.rows, { cacheControl: 'private, no-cache' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/pedidos/churrasco', ensureDbInitialized, isAuthenticated, async (req, res) => {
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
      LEFT JOIN mesas mes ON (CAST(p.mesa_id AS TEXT) = CAST(mes.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(mes.numero AS TEXT)) 
      LEFT JOIN garcons g ON p.garcom_id = g.usuario
      WHERE (${whereClause}) AND ${filterChurrasco}
      ORDER BY p.created_at ASC
    `);
    
    if (process.env.DEBUG_HTTP_LOGS === 'true' && result.rows.length > 0) {
      console.log(`🍢 [Churrasqueiro] Enviando ${result.rows.length} itens. IDs de pedidos:`, [...new Set(result.rows.map(r => r.pedido_id))]);
    }
    
    return sendJsonWithEtag(req, res, result.rows, { cacheControl: 'private, no-cache' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/pedidos/:id/pagamentos', isAuthenticated, async (req, res) => {
  try {
    const { id } = req.params;
    // Se a tabela não existir, retorna array vazio em vez de erro 500
    try {
      const pagamentos = (await query("SELECT * FROM pagamentos WHERE pedido_id = ? ORDER BY data ASC", [id])).rows;
      res.json(pagamentos || []);
    } catch (e) {
      console.warn("⚠️ Tabela 'pagamentos' pode não existir ainda:", e.message);
      res.json([]);
    }
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/api/pedidos/historico-detalhado', ensureDbInitialized, isAuthenticated, async (req, res) => {
  try {
    let pedidosRes;
    try {
      pedidosRes = await query(`
        SELECT p.*, 
          COALESCE(p.mesa_numero, m.numero) as mesa_numero, 
          COALESCE(p.is_comanda, m.is_comanda) as is_comanda, 
          (CASE WHEN p.is_funcionario IS TRUE OR m.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN TRUE ELSE FALSE END) as is_funcionario,
          COALESCE(p.funcionario_nome, m.funcionario_nome) as funcionario_nome,
          COALESCE(m.tipo, CASE WHEN p.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN 'funcionario' WHEN p.mesa_id IS NULL AND (p.garcom_id IS NULL OR p.garcom_id != 'DELIVERY') THEN 'balcao' WHEN UPPER(COALESCE(p.mesa_numero, '')) LIKE '%BALC%' THEN 'balcao' ELSE NULL END) as mesa_tipo,
          g.nome as garcom_nome 
        FROM pedidos p 
        LEFT JOIN mesas m ON (
          CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
          OR (
            NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
            AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
          )
        )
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
          COALESCE(p.mesa_numero, m.numero) as mesa_numero, 
          COALESCE(p.is_comanda, m.is_comanda) as is_comanda, 
          (CASE WHEN p.is_funcionario IS TRUE OR m.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN TRUE ELSE FALSE END) as is_funcionario,
          COALESCE(p.funcionario_nome, m.funcionario_nome) as funcionario_nome,
          COALESCE(m.tipo, CASE WHEN p.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN 'funcionario' WHEN p.mesa_id IS NULL AND (p.garcom_id IS NULL OR p.garcom_id != 'DELIVERY') THEN 'balcao' ELSE NULL END) as mesa_tipo,
          g.nome as garcom_nome 
        FROM pedidos p 
        LEFT JOIN mesas m ON (
          CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT)
          OR (
            NOT EXISTS (SELECT 1 FROM mesas m_id WHERE CAST(p.mesa_id AS TEXT) = CAST(m_id.id AS TEXT))
            AND CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)
          )
        )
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

    // Busca itens e pagamentos de todos os pedidos de uma vez (sem m.imagem para economizar Egress)
    const [itensRes, pagamentosRes] = await Promise.all([
      query(`SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id IN (${idList})`),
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

app.get('/api/pedidos/historico', isAuthenticated, async (req, res) => {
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
app.delete('/api/pedidos/limpar', isAdmin, async (req, res) => {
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

app.post('/api/pedidos/purgar-30-dias', isAdmin, async (req, res) => {
  try {
    const result = await purgarHistoricoAntigo30Dias();
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/pedidos/ativo-telefone/:telefone', ensureDbInitialized, isAuthenticated, async (req, res) => {
  try {
    const { telefone } = req.params;
    const cleanPhone = telefone.replace(/\D/g, '');
    if (!cleanPhone) {
      return res.status(400).json({ error: 'Telefone inválido' });
    }
    const queryStr = `
      SELECT * FROM pedidos 
      WHERE garcom_id = 'DELIVERY' 
        AND status NOT IN ('entregue', 'cancelado') 
        AND (cliente_telefone = ? OR cliente_telefone LIKE ?)
      ORDER BY id DESC LIMIT 1
    `;
    const result = await query(queryStr, [cleanPhone, `%${cleanPhone}`]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Nenhum pedido ativo encontrado' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/pedidos/:id', ensureDbInitialized, async (req, res) => {
  const bearerToken = req.headers.authorization?.split(' ')[1];
  const hasExplicitAuthHeader = Boolean(req.headers.authorization && bearerToken && bearerToken !== 'null' && bearerToken !== 'undefined');
  const optToken = bearerToken || req.cookies.garcom_token || req.cookies.admin_token || req.cookies.token;

  let authUser = null;
  if (optToken && optToken !== 'null' && optToken !== 'undefined') {
    try {
      authUser = jwt.verify(optToken, JWT_SECRET);
    } catch (err) {
      if (hasExplicitAuthHeader) {
        return res.status(403).json({ error: 'Token inválido ou expirado.' });
      }
    }
  }

  try {
    let result;
    try {
      result = await query(`
        SELECT p.*, 
          COALESCE(p.mesa_numero, m.numero) as mesa_numero, 
          COALESCE(p.is_comanda, m.is_comanda) as is_comanda, 
          (CASE WHEN p.is_funcionario IS TRUE OR m.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN TRUE ELSE FALSE END) as is_funcionario,
          COALESCE(p.funcionario_nome, m.funcionario_nome) as funcionario_nome,
          COALESCE(m.tipo, CASE WHEN p.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN 'funcionario' ELSE NULL END) as mesa_tipo,
          g.nome as garcom_nome 
        FROM pedidos p 
        LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) 
        LEFT JOIN garcons g ON p.garcom_id = g.usuario 
        WHERE p.id = ?`, [req.params.id]);
    } catch(e) {
      result = await query(`
        SELECT p.*, 
          m.numero as mesa_numero, 
          m.is_comanda as is_comanda, 
          (CASE WHEN p.is_funcionario IS TRUE OR m.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN TRUE ELSE FALSE END) as is_funcionario,
          COALESCE(p.funcionario_nome, m.funcionario_nome) as funcionario_nome,
          COALESCE(m.tipo, CASE WHEN p.is_funcionario IS TRUE OR p.forma_pagamento LIKE '%Diária%' OR p.forma_pagamento LIKE '%Diaria%' THEN 'funcionario' ELSE NULL END) as mesa_tipo,
          g.nome as garcom_nome 
        FROM pedidos p 
        LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) 
        LEFT JOIN garcons g ON p.garcom_id = g.usuario 
        WHERE p.id = ?`, [req.params.id]);
    }

    if (!authUser) {
      // Rastreamento público permitido APENAS para Delivery (status/id mínimos sem PII)
      if (result.rows.length > 0 && result.rows[0].garcom_id === 'DELIVERY') {
        const pedidoPublico = result.rows[0];
        return res.json({
          id: pedidoPublico.id,
          status: pedidoPublico.status,
          created_at: pedidoPublico.created_at,
          garcom_id: pedidoPublico.garcom_id
        });
      }
      return res.status(401).json({ error: 'Não autorizado. Faça login.' });
    }

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Pedido não encontrado' });
    }
    const pedido = result.rows[0];
    res.json(pedido);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/pedidos/:id/itens', ensureDbInitialized, isAuthenticated, async (req, res) => { 
  try {
    const pedidoRes = await query("SELECT garcom_id FROM pedidos WHERE id = ?", [req.params.id]);
    if (pedidoRes.rows.length === 0) {
      return res.status(404).json({ error: 'Pedido não encontrado' });
    }
    // Sem consolidarItensPedido nem leitura de m.imagem no GET (evita escrita e leitura TOAST em polling)
    const [result, imgMap] = await Promise.all([
      query(`SELECT pi.*, CAST(pi.created_at AS TEXT) as created_str, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [req.params.id]).catch(() => query(`SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [req.params.id])),
      getMenuImageMap(query).catch(() => new Map())
    ]);
    const rowsItens = normalizarTimestampsItens(result.rows);
    rowsItens.forEach(r => {
      if (r.menu_id !== undefined && r.menu_id !== null) {
        r.imagem = imgMap.get(String(r.menu_id)) || null;
      }
      normalizarUrlImagemMenu(r, req, 'imagem');
    });
    return sendJsonWithEtag(req, res, rowsItens, { cacheControl: 'private, no-cache' });
  } catch (error) {
    console.error('Erro ao buscar itens do pedido:', error);
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/pedidos/itens/:id', isAuthenticated, async (req, res) => {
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
      const pedido = (await query("SELECT p.mesa_id, p.mesa_numero, p.is_comanda as p_is_comanda, p.observacao, m.numero, m.tipo as mesa_tipo, m.is_comanda as m_is_comanda, p.garcom_id FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [item.pedido_id])).rows[0];
      await query("DELETE FROM pedidos WHERE id = ?", [item.pedido_id]);
      if (pedido && (pedido.mesa_id || pedido.mesa_numero)) {
        if (pedido.mesa_id) {
          await query("UPDATE mesas SET status = 'livre' WHERE id = ?", [pedido.mesa_id]);
          await query("UPDATE codigos_acesso SET status = 'expirado' WHERE mesa_id = ? AND status = 'ativo'", [pedido.mesa_id]);
        }
        // Notifica o cliente para encerrar o acesso
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${pedido.mesa_id || pedido.mesa_numero}`, { 
          status: 'cancelado',
          mensagem: "Seu pedido foi cancelado e a mesa liberada. O acesso foi encerrado." 
        });
      }

      const numRaw = pedido ? (pedido.numero || pedido.mesa_numero || 'BALCÃO') : 'BALCÃO';
      const isCom = pedido ? ((pedido.m_is_comanda || pedido.p_is_comanda) ? 1 : 0) : 0;
      const isBalcPed = pedido && (pedido.mesa_tipo === 'balcao' || /^comanda\s*balc[aã]o\b/i.test(String(numRaw)));
      const mesaNum = pedido
        ? (pedido.garcom_id === 'DELIVERY'
            ? `DELIVERY #${item.pedido_id}`
            : (isBalcPed ? formatarNumeroBalcaoComanda(numRaw) : formatarNomeMesaOuComanda(numRaw, isCom)))
        : 'BALCÃO';
      const localStr = mesaNum;
      await safePusherTrigger('garconnexpress', 'pedido-cancelado', { 
        id: item.pedido_id,
        pedido_id: item.pedido_id, 
        mesa_numero: mesaNum,
        mesa_tipo: pedido ? (pedido.mesa_tipo || (isBalcPed ? 'balcao' : null)) : null,
        is_comanda: isCom,
        itens: itensCanceladosUnico,
        para_cozinha: temCozinha,
        para_churrasco: temChurrasco,
        garcom_id: pedido ? pedido.garcom_id : null,
        mensagem: `🚨 O Pedido #${item.pedido_id} (${localStr}) foi CANCELADO.` 
      });

      await notifyStatus(item.pedido_id, pedido ? pedido.mesa_id : null, 'cancelado', mesaNum, null, null, null, {
        mesa_tipo: pedido ? (pedido.mesa_tipo || (isBalcPed ? 'balcao' : null)) : null,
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
    await emitirAtualizacaoEstoqueSeNecessario(changedStockIdsDelItem);
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.delete('/api/pedidos/:id', isAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const pedido = (await query("SELECT m.id as mesa_id, p.garcom_id, p.status, p.total, p.pago_parcial, m.numero, m.is_comanda FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [id])).rows[0];
    const metaExcluido = pedido ? await obterMetaPedidoParaPusher(id) : null;
    const itens = (await query("SELECT i.menu_id, i.quantidade, i.status, COALESCE(m.nome, 'Item') as nome FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ?", [id])).rows;
    const itensCanceladosDel = normalizarItensParaNotificacao(itens);
    
    const changedStockIdsDelPedido = [];
    if (pedido && pedido.status !== 'cancelado' && pedido.status !== 'entregue') {
      for (const item of itens) {
        const idsRet = await retornarEstoquePorFichaTecnica(item.menu_id, item.quantidade);
        changedStockIdsDelPedido.push(...idsRet);
      }
    }
    
    // Só envia notificação de cancelamento para cozinha ou churrasco se os itens AINDA estivessem pendentes (não prontos/entregues)
    const itensPendentes = itens.filter(i => !['pronto', 'entregue', 'cancelado'].includes(String(i.status || '').toLowerCase()));
    const temCozinha = itensPendentes.length > 0 ? await checkTemItemCozinha(itensPendentes.map(i => i.menu_id)) : false;
    const temChurrasco = itensPendentes.length > 0 ? await checkTemItemChurrasco(itensPendentes.map(i => i.menu_id)) : false;

    await query("DELETE FROM pedido_itens WHERE (pedido_id = ? OR CAST(pedido_id AS TEXT) = ?)", [id, String(id)]);
    await query("DELETE FROM pagamentos WHERE (pedido_id = ? OR CAST(pedido_id AS TEXT) = ?)", [id, String(id)]);
    await query("DELETE FROM pedidos WHERE (id = ? OR CAST(id AS TEXT) = ?)", [id, String(id)]);
    
    if (pedido) {
      const isHistorico = pedido.status === 'entregue' || pedido.status === 'cancelado';
      if (!isHistorico && pedido.mesa_id) {
        const checkAtivos = await query("SELECT id FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado', 'rascunho')", [pedido.mesa_id, pedido.numero]);
        if (checkAtivos.rows.length === 0) {
            await query("DELETE FROM mesas WHERE (id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)) AND COALESCE(is_comanda, 0) = 1", [pedido.mesa_id, pedido.numero]);
            await query("UPDATE mesas SET status = 'livre' WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [pedido.mesa_id, pedido.numero]);
        }
        await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [pedido.mesa_id, pedido.numero]);

        // Notifica o cliente para encerrar o acesso
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${pedido.mesa_id}`, { 
          status: 'cancelado',
          mensagem: "Este pedido foi removido pelo estabelecimento. Seu acesso foi encerrado." 
        });
      }
      const numRaw = pedido ? (pedido.numero || 'BALCÃO') : 'BALCÃO';
      const isCom = pedido ? (pedido.is_comanda ? 1 : 0) : 0;
      const mesaNum = pedido.garcom_id === 'DELIVERY' ? `DELIVERY #${id}` : formatarNomeMesaOuComanda(numRaw, isCom);
      const localStr = mesaNum;
      if (isHistorico) {
        await safePusherTrigger('garconnexpress', 'historico-excluido', {
          id: id,
          pedido_id: id,
          mesa_id: metaExcluido ? metaExcluido.mesa_id : pedido.mesa_id,
          mesa_numero: (metaExcluido && metaExcluido.mesa_numero) || mesaNum,
          mesa_tipo: metaExcluido ? metaExcluido.mesa_tipo : null,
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

    await emitirAtualizacaoEstoqueSeNecessario(changedStockIdsDelPedido);
    if (pedido && pedido.mesa_id) {
      await safePusherTrigger('garconnexpress', 'mesas-atualizadas', {});
    }
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/pedidos', orderLimiter, async (req, res, next) => {
  if (req.body && req.body.garcom_id === 'DELIVERY') {
    if (req.body.mesa_id) {
      return res.status(403).json({ error: 'Operação não permitida. Pedidos de Delivery não podem especificar mesa_id.' });
    }
    try {
      const valDeliv = await getCachedSistemaConfig(query, 'delivery_aberto', 60);
      const deliveryAberto = valDeliv !== null ? valDeliv === 'true' : false;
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
  let { mesa_id, garcom_id, itens, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, metodo_pagamento, valor_recebido, troco } = req.body;
  if (req.user && req.user.role === 'cliente') { mesa_id = req.user.mesa_id; garcom_id = null; }

  // Sanitização anti-crash: Balcão e Delivery utilizam mesa_id = null no banco
  if (mesa_id === 'BALCAO' || mesa_id === 'DELIVERY' || mesa_id === '' || (mesa_id !== null && mesa_id !== undefined && isNaN(Number(mesa_id)))) {
    mesa_id = null;
  } else if (mesa_id !== null && mesa_id !== undefined) {
    mesa_id = parseInt(mesa_id, 10);
    if (isNaN(mesa_id)) mesa_id = null;
  }
  
  const isDelivery = garcom_id === 'DELIVERY';
  const maxObsLength = isDelivery ? 2000 : 500;
  if (observacao && observacao.length > maxObsLength) {
    return res.status(400).json({ error: `A observação é muito longa. Limite de ${maxObsLength} caracteres.` });
  }

  const deveCobrarTaxa = cobrar_taxa !== false;
  try {
    const caixaAberto = (await query("SELECT id FROM fluxo_caixa WHERE status = 'aberto'")).rows[0];
    if (!caixaAberto) return res.status(400).json({ error: 'O CAIXA ESTÁ FECHADO!' });

    // TRAVA DEFINITIVA: Verifica status da mesa no banco de mesas (MUITO MAIS SEGURO)
    if (mesa_id) {
      const mesaObj = (await query("SELECT status, garcom_id FROM mesas WHERE id = ?", [mesa_id])).rows[0];
      if (mesaObj && (mesaObj.status === 'fechando' || mesaObj.status === 'aguardando_fechamento')) {

        return res.status(400).json({ 
          error: 'MESA_OCUPADA', 
          message: 'Esta mesa está em processo de fechamento de conta ou aguardando pagamento.' 
        });
      }

      // TRAVA DE FILA (RODÍZIO) - BACKEND LOCKOUT
      if (mesaObj && mesaObj.status === 'ocupada' && mesaObj.garcom_id && !isDelivery) {
        // Se a mesa tem um garçom atribuído e não é o garçom atual, bloqueia (a menos que a opção de liberar mesas p/ todos esteja ativa).
        const isAdmin = req.user && req.user.role === 'admin';
        const isClient = req.user && req.user.role === 'cliente';
        if (!isAdmin && !isClient && mesaObj.garcom_id !== garcom_id) {
          const valComp = await getCachedSistemaConfig(query, 'mesas_compartilhadas_garcons', 60);
          const mesasCompartilhadas = valComp === 'true' || valComp === true;
          if (!mesasCompartilhadas) {
            console.log(`🔒 [BLOQUEIO DE ACESSO] Garçom ${garcom_id} tentou acessar a mesa ${mesa_id} que está bloqueada para o garçom ${mesaObj.garcom_id}`);
            return res.status(403).json({
                error: 'MESA_ATENDIDA_POR_OUTRO',
                message: `MESA BLOQUEADA! O garçom selecionado na fila (${mesaObj.garcom_id}) deve atender esta mesa.`
            });
          }
        }
      }

      // BLOQUEIO DE DUPLICIDADE (LOCKOUT): Se já existe um pedido ativo, não permite criar outro (POST)
      // O correto em mesas ocupadas é usar ADICIONAR (PUT)
      const pedidoAtivo = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status NOT IN ('entregue', 'cancelado', 'rascunho')", [mesa_id])).rows[0];
      if (pedidoAtivo) {
          console.log(`🚫 [BLOQUEIO] Tentativa de duplicar pedido na Mesa ${mesa_id}. Pedido ativo detectado: #${pedidoAtivo.id}`);
          return res.status(400).json({ 
              error: 'MESA_OCUPADA', 
              message: 'Já existe um pedido em andamento para esta mesa. Use a função de adicionar itens.',
              pedido_id: pedidoAtivo.id 
          });
      }

      // LIMPEZA ANTECIPADA DE RASCUNHOS: Evita duplicação ao garantir que rascunhos sumam ANTES do novo pedido entrar
      const mesaIdNum = Number(mesa_id);
      const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesaIdNum])).rows;
      for (const r of rascunhos) {
          console.log(`[LIMPEZA-PRE] Removendo rascunho #${r.id} para evitar duplicidade`);
          await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
          await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
      }
    }
    let subtotalReal = 0;
    
    if (!itens || !Array.isArray(itens) || itens.length === 0) {
      return res.status(400).json({ error: 'O pedido deve conter pelo menos um item válido.' });
    }

    for (const item of itens) {
      // 1. Validação Antifraude: Bloqueia Quantidade Zero ou Negativa
      if (!item.quantidade || item.quantidade <= 0) {
        return res.status(400).json({ error: `Quantidade inválida (menor ou igual a zero) detectada.` });
      }

      // 2. Busca o preço oficial no Banco (Ignora o preço enviado pelo cliente)
      const p = (await query("SELECT nome, estoque, preco FROM menu WHERE id = ?", [item.menu_id])).rows[0];
      if (!p) {
        return res.status(400).json({ error: `Produto não encontrado: ID ${item.menu_id}` });
      }
      
      const checagemEstoque = await verificarEstoqueDisponivel(item.menu_id, item.quantidade);
      if (!checagemEstoque.disponivel) {
        return res.status(400).json({ error: checagemEstoque.erro });
      }

      // 3. Cálculo Seguro do Subtotal
      const precoOficial = parseFloat(p.preco) || 0;
      let precoFinal = precoOficial;
      const isAdminUser = req.user && (req.user.role === 'admin' || req.user.role === 'administrador');
      if (isAdminUser && item.preco !== undefined && item.preco !== null && item.preco !== '') {
        const parsed = parseFloat(item.preco);
        if (!isNaN(parsed) && parsed >= 0) {
          precoFinal = Math.round(parsed * 100) / 100;
        }
      }
      item.preco_unitario = precoFinal;
      subtotalReal += (precoFinal * item.quantidade);
    }

    // 4. Cálculo do Total e Frete Seguro (Ignora req.body.total, req.body.taxa_entrega e req.body.distancia_km)
    let total;
    let taxaEntrega = 0;
    let distKm = 0;

    if (garcom_id === 'DELIVERY') {
      const cfgMap = await getCachedSistemaConfigMap(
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
      total = subtotalReal + taxaEntrega;
    } else {
      const taxaMultiplicador = await getTaxaServicoMultiplicador();
      total = deveCobrarTaxa ? Math.round(subtotalReal * taxaMultiplicador * 100) / 100 : subtotalReal;
    }

    // Captura a forma de pagamento (tenta ambos os nomes para evitar erros de versão)
    const fPag = forma_pagamento || metodo_pagamento || null;
    const vRec = valor_recebido || 0;
    const vTrc = troco || 0;
    const isFuncValReq = Boolean(req.body && (req.body.is_funcionario === 1 || req.body.is_funcionario === true || req.body.is_funcionario === '1' || req.body.tipo === 'funcionario'));
    const funcNomeReq = (req.body && req.body.funcionario_nome) ? String(req.body.funcionario_nome).trim() : null;
    const statusInicialPedido = isFuncValReq ? 'servido' : 'recebido';

    let txRes;
    try {
      txRes = await runInTransaction(async (tx) => {
        // REVALIDAÇÃO ATÔMICA DO ESTOQUE DENTRO DO LOCK
        for (const item of itens) {
          const checagemEstoque = await verificarEstoqueDisponivel(item.menu_id, item.quantidade, tx);
          if (!checagemEstoque.disponivel) {
            throw new Error('ESTOQUE_INSUFICIENTE:' + checagemEstoque.erro);
          }
        }

        let localPedidoId;
        let pRes;

        if (isPostgres) {
          pRes = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncValReq, funcNomeReq]);
          localPedidoId = pRes.rows && pRes.rows[0] ? pRes.rows[0].id : pRes.lastInsertRowid;
        } else {
          try {
            pRes = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa ? 1 : 0, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncValReq ? 1 : 0, funcNomeReq]);
          } catch (errColSq) {
            try { await tx("ALTER TABLE pedidos ADD COLUMN taxa_entrega REAL DEFAULT 0"); } catch(e){}
            try { await tx("ALTER TABLE pedidos ADD COLUMN distancia_km REAL DEFAULT 0"); } catch(e){}
            try { await tx("ALTER TABLE pedidos ADD COLUMN is_funcionario INTEGER DEFAULT 0"); } catch(e){}
            try { await tx("ALTER TABLE pedidos ADD COLUMN funcionario_nome TEXT"); } catch(e){}
            pRes = await tx('INSERT INTO pedidos (mesa_id, garcom_id, total, status, created_at, cobrar_taxa, observacao, cliente_telefone, forma_pagamento, valor_recebido, troco, taxa_entrega, distancia_km, is_funcionario, funcionario_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [mesa_id || null, garcom_id, total, statusInicialPedido, new Date().toISOString(), deveCobrarTaxa ? 1 : 0, observacao || '', cliente_telefone || null, fPag, vRec, vTrc, taxaEntrega, distKm, isFuncValReq ? 1 : 0, funcNomeReq]);
          }
          localPedidoId = pRes.lastInsertRowid;
        }

        if (mesa_id) {
          const mesaIdNum = Number(mesa_id);
          const rascunhos = (await tx("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesaIdNum])).rows;
          for (const r of rascunhos) {
              await tx("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
              await tx("DELETE FROM pedidos WHERE id = ?", [r.id]);
          }
          if (isFuncValReq) {
            await tx(`UPDATE mesas SET status = 'ocupada', garcom_id = ?, is_funcionario = ${isPostgres ? 'TRUE' : '1'}, funcionario_nome = COALESCE(funcionario_nome, ?) WHERE id = ?`, [garcom_id, funcNomeReq, mesaIdNum]).catch(async () => {
              await tx("UPDATE mesas SET status = 'ocupada', garcom_id = ? WHERE id = ?", [garcom_id, mesaIdNum]);
            });
          } else {
            await tx("UPDATE mesas SET status = 'ocupada', garcom_id = ? WHERE id = ?", [garcom_id, mesaIdNum]);
          }

          const acessoExistente = (await tx("SELECT id, codigo FROM codigos_acesso WHERE mesa_id = ? AND status = 'ativo' LIMIT 1", [mesaIdNum])).rows[0];
          if (!acessoExistente) {
            const caracteres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            let novoCodigo = '';
            for (let i = 0; i < 4; i++) novoCodigo += caracteres.charAt(Math.floor(Math.random() * caracteres.length));
            await tx("INSERT INTO codigos_acesso (mesa_id, codigo, status) VALUES (?, ?, 'ativo')", [mesaIdNum, novoCodigo]);
          }
        }

        const changedStockIds = [];
        if (itens.length > 0) {
          const itemCreatedAt = new Date().toISOString();
          const placeholders = itens.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
          const values = [];
          for (const item of itens) {
            values.push(localPedidoId, item.menu_id, item.quantidade, item.observacao || '', 'pendente', item.preco_unitario || 0, itemCreatedAt);
          }
          await tx(`INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, preco, created_at) VALUES ${placeholders}`, values);

          for (const item of itens) {
            const idsAbatidos = await abaterEstoquePorFichaTecnica(item.menu_id, item.quantidade, tx);
            changedStockIds.push(...idsAbatidos);
          }
        }

        return { pedidoId: localPedidoId, changedStockIds };
      });
    } catch (errTx) {
      if (errTx.message && errTx.message.startsWith('ESTOQUE_INSUFICIENTE:')) {
        return res.status(409).json({ error: errTx.message.replace('ESTOQUE_INSUFICIENTE:', '') });
      }
      throw errTx;
    }

    const pedidoId = txRes.pedidoId;

    if (garcom_id === 'DELIVERY' && cliente_telefone) {
      const numClean = cliente_telefone.replace(/\D/g, '');
      if (numClean && whatsappSocket && whatsappSocket.connected) {
        notifyDeliveryStatusToBot(numClean, 'recebido', pedidoId).catch(console.error);
      }
    }
    
    if (mesa_id) {
       safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesa_id}`, { success: true }).catch(console.error);
    }
    let mesaNum = 'BALCÃO';
    let isComVal = 0;
    let mesaTipoVal = null;
    let isFuncVal = Boolean(req.body && (req.body.is_funcionario === 1 || req.body.is_funcionario === true || req.body.is_funcionario === '1' || req.body.tipo === 'funcionario'));
    let funcNomeVal = (req.body && req.body.funcionario_nome) ? String(req.body.funcionario_nome).trim() : null;
    if (mesa_id) { 
      const rm = await query("SELECT numero, is_comanda, tipo, is_funcionario, funcionario_nome FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT) ORDER BY CASE WHEN CAST(id AS TEXT) = CAST(? AS TEXT) THEN 0 ELSE 1 END LIMIT 1", [mesa_id, mesa_id, mesa_id]); 
      if (rm.rows[0]) {
        isComVal = rm.rows[0].is_comanda ? 1 : 0;
        mesaTipoVal = rm.rows[0].tipo || null;
        if (rm.rows[0].is_funcionario || mesaTipoVal === 'funcionario' || /^(func|staff|f-)/i.test(rm.rows[0].numero || '')) {
          isFuncVal = true;
          if (!funcNomeVal) {
            funcNomeVal = String(rm.rows[0].funcionario_nome || rm.rows[0].numero || '').replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() || 'Colaborador';
          }
        }
        if (mesaTipoVal === 'balcao') {
          mesaNum = formatarNumeroBalcaoComanda(rm.rows[0].numero);
        } else {
          const numStr = rm.rows[0].numero !== null && rm.rows[0].numero !== undefined ? String(rm.rows[0].numero).trim() : '';
          mesaNum = numStr || 'BALCÃO';
        }
      }
    } else if (garcom_id === 'DELIVERY') {
      mesaNum = `DELIVERY #${pedidoId}`;
    }

    if (pedidoId) {
      await query("UPDATE pedidos SET mesa_numero = ?, is_comanda = ? WHERE id = ?", [String(mesaNum), isComVal, pedidoId]).catch(() => {});
    }

    // OTIMIZAÇÃO EM LOTE: Busca nomes, cozinha, churrasco e categorias de todos os itens do menu em lote (uma única query)
    const menuIds = [...new Set(itens.map(i => i.menu_id))];
    const menuItemsRes = await query(`SELECT id, nome, enviar_cozinha, enviar_churrasco, categoria FROM menu WHERE id IN (${menuIds.map(() => '?').join(',')})`, menuIds);
    const menuMap = {};
    menuItemsRes.rows.forEach(m => { menuMap[m.id] = m; });

    // 1. Nomes para WhatsApp e Payload completo
    const itensCompletos = itens.map(item => {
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
    const itensNomes = itensCompletos.map(i => `${i.qtd}x ${i.nome}`);
    const mesaNumStr = String(mesaNum || 'BALCÃO');
    const isDeliv = garcom_id === 'DELIVERY' || mesaNumStr.toUpperCase().startsWith('DELIVERY');
    const isBalcao = !isDeliv && !isFuncVal && (!mesa_id || mesaNumStr === 'BALCÃO' || mesaNumStr.toUpperCase().includes('BALCÃO') || mesaNumStr.toUpperCase().includes('BALCAO') || mesaTipoVal === 'balcao');
    const localLabel = isFuncVal
      ? `Funcionário: ${funcNomeVal || 'Colaborador'}`
      : (isDeliv ? mesaNumStr : (isBalcao ? (mesaNumStr.toUpperCase().includes('BALC') ? mesaNumStr : `Balcão ${mesaNumStr}`) : (mesaNumStr.startsWith('Mesa ') || mesaNumStr.startsWith('Comanda ') ? mesaNumStr : `Mesa ${mesaNumStr}`)));
    const msgWpp = `🚀 *NOVO PEDIDO #${pedidoId}*\n📍 Local: ${localLabel}\n📝 Itens:\n${itensNomes.join('\n')}\n💰 Total: R$ ${total.toFixed(2)}`;
    // 2. Verifica se o pedido tem itens para a cozinha ou churrasqueiro
    const temItemCozinha = await checkTemItemCozinha(menuIds);
    const temItemChurrasco = await checkTemItemChurrasco(menuIds);
    console.log(`🚀 [novo-pedido #${pedidoId}] para_cozinha=${temItemCozinha} | para_churrasco=${temItemChurrasco} | menuIds=${JSON.stringify(menuIds)}`);

    const statusPusherNovo = isFuncVal ? 'servido' : 'recebido';

    // Dispara notificações CRÍTICAS para a UI (Aguardar para garantir envio no Vercel)
    await Promise.all([
      notifyStatus(pedidoId, mesa_id, statusPusherNovo, mesaNumStr),
      emitirAtualizacaoEstoqueSeNecessario(txRes.changedStockIds),
      safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesa_id}`, {
        success: true,
        mensagem: "Seu rascunho foi processado pelo garçom!"
      }),
      safePusherTrigger('garconnexpress', 'novo-pedido', {
        para_cozinha: temItemCozinha,
        para_churrasco: temItemChurrasco,
        itens: itensCompletos,
        mesa_tipo: mesaTipoVal,
        is_comanda: isComVal,
        is_funcionario: isFuncVal ? 1 : 0,
        funcionario_nome: funcNomeVal,
        pedido: { id: pedidoId, mesa_id, mesa_numero: mesaNumStr, mesa_tipo: mesaTipoVal, is_comanda: isComVal, is_funcionario: isFuncVal ? 1 : 0, funcionario_nome: funcNomeVal, observacao: observacao || '', status: statusPusherNovo, garcom_id: garcom_id }
      })
    ]);
    // WhatsApp (não-bloqueante: remove await para responder instantaneamente ao cliente)
    sendWhatsAppMessage(msgWpp).catch(e => console.error('Erro WhatsApp:', e.message));

    res.json({ id: pedidoId, success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.put('/api/pedidos/:id/atualizar-itens', ensureDbInitialized, isAuthenticated, async (req, res) => {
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
    
    // Calcula as alterações detalhadas da edição realizada (busca apenas os menu_id envolvidos em vez de dump integral da tabela)
    const relevantMenuIds = [...new Set([
      ...(itensAtuais || []).map(i => i && i.menu_id).filter(Boolean),
      ...itens.map(i => i && i.menu_id).filter(Boolean)
    ])];
    let menuItems = [];
    if (relevantMenuIds.length > 0) {
      const menuPlaceholders = relevantMenuIds.map(() => '?').join(',');
      menuItems = (await query(`SELECT id, nome, preco, categoria, enviar_cozinha, enviar_churrasco FROM menu WHERE id IN (${menuPlaceholders})`, relevantMenuIds)).rows;
    }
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

    // Validação de estoque apenas para o que aumentou
    for (const add of adicionados) {
      const checagemEstoque = await verificarEstoqueDisponivel(add.menu_id, add.qtd);
      if (!checagemEstoque.disponivel) {
        return res.status(400).json({ error: checagemEstoque.erro });
      }
    }

    // Abate / retorno diferencial (não re-abate itens inalterados)
    const changedStockIdsEdicao = [];
    for (const rem of removidos) {
      const idsRet = await retornarEstoquePorFichaTecnica(rem.menu_id, rem.qtd);
      changedStockIdsEdicao.push(...idsRet);
    }
    for (const add of adicionados) {
      const idsAbat = await abaterEstoquePorFichaTecnica(add.menu_id, add.qtd);
      changedStockIdsEdicao.push(...idsAbat);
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
    if (itens.length > 0) {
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
      if (itens.length > 0) {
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
    
    // Determina o status do pedido com base nos itens:
    const temPendente = itens.some(i => i.status === 'pendente' || i.status === 'pronto');
    const novoStatusPedido = temPendente ? statusAtivoEd : 'servido';
    
    // Busca o status atual para saber se deve resetar o cronômetro
    const statusAtualRes = await query("SELECT status FROM pedidos WHERE id = ?", [id]);
    const statusAnterior = statusAtualRes.rows[0] ? statusAtualRes.rows[0].status : '';

    const obsFinalEdicao = observacao !== undefined
      ? String(observacao || '')
      : String(pedidoAtualRes ? (pedidoAtualRes.observacao || '') : '');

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

      // Itens adicionados, substituídos (novos ou trocados) disparam notificação de preparo/atualização para Cozinha ou Churrasqueiro!
      // Itens que já existiam e foram entregues no passado NÃO alertam a cozinha/churrasco novamente.
      const idsAlteradosSetor = [...adicionados, ...(substituidosNovos || []), ...(substituidosAntigos || [])].map(a => a.menu_id);
      const temItemCozinha = idsAlteradosSetor.length > 0 ? await checkTemItemCozinha(idsAlteradosSetor) : false;
      const temItemChurrasco = idsAlteradosSetor.length > 0 ? await checkTemItemChurrasco(idsAlteradosSetor) : false;

      const promisesPendente = [emitirAtualizacaoEstoqueSeNecessario(changedStockIdsEdicao)];
      if (detalhesEdicao) {
        promisesPendente.push(notifyStatus(id, null, 'itens_atualizados', null, detalhesEdicao, temItemCozinha, temItemChurrasco, totalAlteracoesItens.length > 0 ? { suprimir_push_garcom: true } : null));
      }
      if (totalAlteracoesItens.length > 0) {
        promisesPendente.push(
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
            garcom_id: metaEd.garcom_id,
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
              garcom_id: metaEd.garcom_id
            }
          })
        );
      }
      await Promise.all(promisesPendente);
    } else {
      await query("UPDATE pedidos SET total = ?, status = ?, observacao = ? WHERE id = ?", [total, novoStatusPedido, obsFinalEdicao, id]);
      const apenasRemocao = (removidos || []).length > 0 && (adicionados || []).length === 0 && (substituicoes || []).length === 0;
      const apenasAdicao = (adicionados || []).length > 0 && (removidos || []).length === 0 && (substituicoes || []).length === 0;
      const temSubstituicao = (substituicoes || []).length > 0 && (adicionados || []).length === 0 && (removidos || []).length === 0;
      const tipoEdicao = apenasRemocao ? 'remocao' : (temSubstituicao ? 'substituicao' : (apenasAdicao ? 'adicao' : 'misto'));

      const promises = [emitirAtualizacaoEstoqueSeNecessario(changedStockIdsEdicao)];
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
            garcom_id: metaEd.garcom_id,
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
              garcom_id: metaEd.garcom_id
            }
          })
        );
      }

      await Promise.all(promises);
    }
    res.json({ success: true, detalhes_edicao: detalhesEdicao });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.put('/api/pedidos/:id/adicionar', ensureDbInitialized, isAuthenticated, async (req, res) => {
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
    
    // TRAVA DE FILA (RODÍZIO) - BACKEND LOCKOUT
    if (pOrig && pOrig.garcom_id && pOrig.garcom_id !== 'DELIVERY') {
        const isAdmin = req.user && req.user.role === 'admin';
        const isClient = req.user && req.user.role === 'cliente';
        const garcom_id = req.user ? (req.user.usuario || req.user.nome) : null;
        if (!isAdmin && !isClient && pOrig.garcom_id !== garcom_id) {
          const valComp = await getCachedSistemaConfig(query, 'mesas_compartilhadas_garcons', 60);
          const mesasCompartilhadas = valComp === 'true' || valComp === true;
          if (!mesasCompartilhadas) {
            console.log(`🔒 [BLOQUEIO DE ACESSO] Garçom ${garcom_id} tentou adicionar itens ao pedido ${id} bloqueado para o garçom ${pOrig.garcom_id}`);
            return res.status(403).json({
                error: 'MESA_ATENDIDA_POR_OUTRO',
                message: `MESA BLOQUEADA! O garçom selecionado na fila (${pOrig.garcom_id}) deve atender esta mesa.`
            });
          }
        }
    }

    // OTIMIZAÇÃO EM LOTE: Busca preços do cardápio em lote para evitar múltiplas consultas consecutivas
    const menuIds = [...new Set(itens.map(i => i.menu_id))];
    const menuItemsRes = await query(`SELECT id, preco, nome FROM menu WHERE id IN (${menuIds.map(() => '?').join(',')})`, menuIds);
    const menuMap = {};
    menuItemsRes.rows.forEach(m => { menuMap[m.id] = m; });

    const changedStockIdsAdd = [];
    for (const item of itens) {
      // 1. Validação Antifraude: Bloqueia Quantidade Zero ou Negativa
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
      changedStockIdsAdd.push(...idsAbatAdd);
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

      // LIMPA RASCUNHOS: Quando o garçom lança o pedido oficial (adição), removemos o rascunho de bloqueio
      const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesaIdNum])).rows;
      for (const r of rascunhos) {
          console.log(`[LIMPEZA-ADD] Removendo rascunho #${r.id} da mesa ${mesaIdNum}`);
          await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
          await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
      }

      // Notifica o cliente que o rascunho foi processado e ele pode pedir mais
      safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesaIdNum}`, { success: true }).catch(console.error);
    }
    
    // Verifica se os NOVOS itens vão para a cozinha ou churrasqueiro
    const temItemCozinha = await checkTemItemCozinha(itens.map(i => i.menu_id));
    const temItemChurrasco = await checkTemItemChurrasco(itens.map(i => i.menu_id));

    const alteracoes = [];
    const itensAdicionadosPayload = [];
    for (const item of itens) {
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

    // Notifica em paralelo
    await Promise.all([
      notifyStatus(id, null, 'itens_atualizados', null, detalhesEdicao, temItemCozinha, temItemChurrasco, { suprimir_push_garcom: true }),
      emitirAtualizacaoEstoqueSeNecessario(changedStockIdsAdd),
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
        // garcom_id real do pedido: null = sem garçom atribuído (lançado pelo admin), ADMIN = admin direto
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

// Cliente solicita o fechamento da conta (avisar garçom)
app.post('/api/cliente/solicitar-conta', async (req, res) => {
  const { token, formaPagamento } = req.body;
  if (!token) return res.status(400).json({ error: 'Token é obrigatório.' });

  try {
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (_) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }
    if (decoded.role !== 'cliente') return res.status(403).json({ error: 'Acesso negado.' });
    if (!decoded.acesso_id) return res.status(401).json({ error: 'Sessão de mesa inválida.' });

    const acessoRes = await query("SELECT status FROM codigos_acesso WHERE id = ?", [decoded.acesso_id]);
    const acesso = acessoRes && acessoRes.rows && acessoRes.rows[0] ? acessoRes.rows[0] : null;
    if (!acesso || acesso.status !== 'ativo') {
      return res.status(401).json({ error: 'Sessão da mesa encerrada.' });
    }

    const mesaId = decoded.mesa_id;
    
    // Busca o pedido ativo da mesa
    const pedido = (await query("SELECT id, mesa_id FROM pedidos WHERE mesa_id = ? AND status NOT IN ('entregue', 'cancelado') ORDER BY id DESC LIMIT 1", [mesaId])).rows[0];

    if (!pedido) return res.status(404).json({ error: 'Nenhum pedido ativo encontrado para esta mesa.' });

    // TRAVA DE SEGURANÇA: Verifica se existem itens pendentes de entrega
    const itensPendentes = (await query(`
      SELECT id FROM pedido_itens 
      WHERE pedido_id = ? 
      AND status NOT IN ('entregue', 'servido', 'cancelado')
    `, [pedido.id])).rows;

    if (itensPendentes.length > 0) {
      return res.status(400).json({ 
        error: 'PENDENCIAS_ENTREGA', 
        mensagem: 'Você ainda tem itens em preparo ou entrega. Aguarde o recebimento de todos para pedir a conta.' 
      });
    }

    // 1. Atualiza o banco de dados
    // NÃO muda o status da mesa para 'fechando' ainda. 
    // Mantém 'ocupada' para o garçom processar primeiro, mas marca a flag de solicitação.
    await query("UPDATE pedidos SET solicitou_fechamento = TRUE, fechamento_solicitado_em = COALESCE(fechamento_solicitado_em, CURRENT_TIMESTAMP), forma_pagamento = ? WHERE id = ?", [formaPagamento || null, pedido.id]);
    await query("UPDATE mesas SET status = 'ocupada' WHERE id = ?", [mesaId]); 

    // 2. Busca número da mesa para a notificação
    const mesaRes = await query("SELECT numero, is_comanda, tipo FROM mesas WHERE id = ?", [mesaId]);
    const isCom = mesaRes.rows[0]?.is_comanda;
    const mesaTipoConta = mesaRes.rows[0]?.tipo || null;
    const mesaNum = formatarNomeMesaOuComanda(mesaRes.rows[0]?.numero, isCom);

    // 3. Notifica Garçom e Admin via Pusher (Som + Modal + Visual Pulsante)
    const msgExtra = formaPagamento ? `\n💳 Forma: ${formaPagamento}` : '';
    await safePusherTrigger('garconnexpress', 'solicitacao-fechamento-cliente', {
      pedido_id: pedido.id,
      mesa_id: mesaId,
      mesa_numero: mesaNum,
      mesa_tipo: mesaTipoConta,
      is_comanda: isCom,
      forma_pagamento: formaPagamento, // Envia para o painel
      mensagem: `🙋‍♂️ ${mesaNum} solicitou o fechamento da conta!${msgExtra}`
    });

    res.json({ success: true });
  } catch (error) {
    console.error('❌ ERRO EM /api/cliente/solicitar-conta:', error);
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/pedidos/:id/solicitar-fechamento', isAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { mesa_id, forma_pagamento, desconto, acrescimo, valor_recebido, troco, total, num_pessoas, valor_por_pessoa, pagamentos_detalhados, cliente_telefone, balcao_imediato, finalizacao_direta, is_funcionario, funcionario_nome, mesa_numero } = req.body;
  try {
    let totalFinal = total;
    
    // Se o total não for enviado (solicitação do garçom), calcula com base nos itens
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

    const pStatusAtual = (await query("SELECT status, balcao_imediato FROM pedidos WHERE id = ?", [id])).rows[0];
    const prevStatus = pStatusAtual ? pStatusAtual.status : null;
    const isBalcaoImediatoFlag = Boolean(Number(balcao_imediato) === 1 || balcao_imediato === true || (pStatusAtual && Number(pStatusAtual.balcao_imediato) === 1));
    const isFinalizacaoDireta = Boolean(finalizacao_direta === true || finalizacao_direta === 'true' || isBalcaoImediatoFlag);

    const valCobrarTaxa = req.body.cobrar_taxa !== undefined ? (isPostgres ? Boolean(req.body.cobrar_taxa) : (req.body.cobrar_taxa ? 1 : 0)) : (isPostgres ? true : 1);

    if (isFinalizacaoDireta) {
      // Fechamento direto pelo Admin ou venda de Balcão: grava dados financeiros sem emitir alerta intermediário de "aguardando fechamento"
      await query(`UPDATE pedidos SET forma_pagamento = ?, desconto = ?, acrescimo = ?, valor_recebido = ?, troco = ?, total = ?, num_pessoas = ?, valor_por_pessoa = ?, cobrar_taxa = ?, pagamentos_detalhados = ?, cliente_telefone = COALESCE(?, cliente_telefone), balcao_imediato = COALESCE(?, balcao_imediato) WHERE id = ?`,
        [formaPagamentoFinal, desconto || 0, acrescimo || 0, valor_recebido || 0, troco || 0, totalFinal, num_pessoas || 1, valor_por_pessoa || totalFinal, valCobrarTaxa, pagamentosStr, cliente_telefone || null, balcao_imediato ? 1 : 0, id]);
    } else {
      // Ativa fechamento_liberado quando o garçom processa a solicitação
      await query(`UPDATE pedidos SET status = 'aguardando_fechamento', forma_pagamento = ?, desconto = ?, acrescimo = ?, valor_recebido = ?, troco = ?, total = ?, num_pessoas = ?, valor_por_pessoa = ?, cobrar_taxa = ?, fechamento_liberado = TRUE, fechamento_solicitado_em = COALESCE(fechamento_solicitado_em, CURRENT_TIMESTAMP), pagamentos_detalhados = ?, cliente_telefone = COALESCE(?, cliente_telefone), balcao_imediato = COALESCE(?, balcao_imediato) WHERE id = ?`, 
        [formaPagamentoFinal, desconto || 0, acrescimo || 0, valor_recebido || 0, troco || 0, totalFinal, num_pessoas || 1, valor_por_pessoa || totalFinal, valCobrarTaxa, pagamentosStr, cliente_telefone || null, balcao_imediato ? 1 : 0, id]);
    }
    
    if (is_funcionario || (formaPagamentoFinal && formaPagamentoFinal.includes('Diária'))) {
      try {
        const funcNomeLimpo = funcionario_nome ? String(funcionario_nome).replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim() : null;
        await query(`UPDATE pedidos SET is_funcionario = ${isPostgres ? 'TRUE' : '1'}, funcionario_nome = COALESCE(?, funcionario_nome), mesa_numero = COALESCE(?, mesa_numero) WHERE id = ?`, [funcNomeLimpo || null, mesa_numero || null, id]);
      } catch(e) {}
    }
    
    if (!isFinalizacaoDireta) {
      if (mesa_id) await query("UPDATE mesas SET status = 'fechando' WHERE id = ?", [mesa_id]);
      
      // Notifica o garçom e admin em tempo real sobre a atualização do pedido/mesa
      await notifyStatus(id, mesa_id, 'aguardando_fechamento');

      // Notifica o cliente no cardápio digital em tempo real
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

app.put('/api/pedidos/:id/pessoas', isAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { num_pessoas } = req.body;
  try {
    const p = (await query("SELECT total FROM pedidos WHERE id = ?", [id])).rows[0];
    const valor_por_pessoa = p ? p.total / (num_pessoas || 1) : 0;
    await query("UPDATE pedidos SET num_pessoas = ?, valor_por_pessoa = ? WHERE id = ?", [num_pessoas || 1, valor_por_pessoa, id]);
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// HELPER: Whitelist de colunas válidas para forma de pagamento (previne SQL Injection)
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

app.post('/api/pedidos/:id/pagamento-fracao', isAuthenticated, async (req, res) => {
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

app.post('/api/pedidos/:id/pagamento-parcial', isAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { mesa_id, itens, forma_pagamento, total, num_pessoas, valor_por_pessoa } = req.body;
  try {
    const txRes = await runInTransaction(async (tx) => {
      const cxRes = await tx("SELECT id FROM fluxo_caixa WHERE status = 'aberto'", []);
      const cx = cxRes.rows[0];
      if (!cx) return { code: 400, error: 'CAIXA FECHADO' };

      await tx("INSERT INTO pagamentos (pedido_id, valor, forma_pagamento, recebido, troco) VALUES (?, ?, ?, ?, ?)", [id, total, forma_pagamento, total, 0]);

      for (const i of itens) {
        await tx('DELETE FROM pedido_itens WHERE id = ?', [i.id]);
      }

      const col = getColPagamento(forma_pagamento);
      await tx(`UPDATE fluxo_caixa SET ${col} = ${col} + ?, total_vendas = total_vendas + ? WHERE id = ?`, [total, total, cx.id]);

      const restRes = await tx("SELECT id FROM pedido_itens WHERE pedido_id = ?", [id]);
      const rest = restRes.rows;
      if (rest.length === 0) { 
        const mInfo = (await tx("SELECT numero, is_comanda, tipo, is_funcionario, funcionario_nome FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [mesa_id, mesa_id])).rows[0];
        const pOrigMeta = (await tx("SELECT mesa_numero, is_comanda, is_funcionario, funcionario_nome, garcom_id FROM pedidos WHERE id = ?", [id])).rows[0];
        let mesaNumResolvido = 'BALCÃO';
        let isComResolvido = 0;
        let isFuncResolvido = false;
        let funcNomeResolvido = null;
        let mesaTipoResolvido = mInfo?.tipo || null;

        if (mInfo) {
          const isFuncM = (Number(mInfo.is_funcionario) === 1) || (mInfo.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mInfo.numero || '');
          const rawMNum = mInfo.funcionario_nome || mInfo.numero || '';
          const funcNomeLimpoM = String(rawMNum).replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '').trim();
          const isBalcM = (mInfo.tipo === 'balcao');
          const finalMesaNumero = isFuncM
            ? `FUNC: ${funcNomeLimpoM || 'Colaborador'}`
            : (isBalcM ? formatarNumeroBalcaoComanda(mInfo.numero) : mInfo.numero);
          const valFuncParam = isPostgres ? (isFuncM ? true : false) : (isFuncM ? 1 : 0);
          isComResolvido = (Number(mInfo.is_comanda) === 1 || mInfo.tipo === 'comanda' || mInfo.tipo === 'balcao') ? 1 : 0;
          isFuncResolvido = isFuncM;
          funcNomeResolvido = isFuncM ? (funcNomeLimpoM || 'Colaborador') : null;
          mesaNumResolvido = isFuncM
            ? `Funcionário: ${funcNomeResolvido}`
            : (isBalcM ? formatarNumeroBalcaoComanda(mInfo.numero) : formatarNomeMesaOuComanda(mInfo.numero, isComResolvido));
          await tx("UPDATE pedidos SET mesa_numero = ?, is_comanda = ?, is_funcionario = COALESCE(is_funcionario, ?), funcionario_nome = COALESCE(funcionario_nome, ?) WHERE id = ?", [finalMesaNumero, mInfo.is_comanda ? 1 : 0, valFuncParam, isFuncM ? (funcNomeLimpoM || null) : null, id]).catch(() => {});
          if (Number(mInfo.is_comanda) === 1) {
            await tx("DELETE FROM mesas WHERE id = ? OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [mesa_id, mesa_id]).catch(() => {});
          } else {
            await tx("UPDATE mesas SET status = 'livre' WHERE id = ?", [mesa_id]);
          }
        } else {
          if (pOrigMeta) {
            isFuncResolvido = !!(pOrigMeta.is_funcionario || /^(func|staff|f-)/i.test(pOrigMeta.mesa_numero || ''));
            isComResolvido = pOrigMeta.is_comanda ? 1 : 0;
            funcNomeResolvido = pOrigMeta.funcionario_nome || null;
            mesaNumResolvido = pOrigMeta.garcom_id === 'DELIVERY' ? `DELIVERY #${id}` : formatarNomeMesaOuComanda(pOrigMeta.mesa_numero, isComResolvido);
          }
          await tx("UPDATE mesas SET status = 'livre' WHERE id = ?", [mesa_id]);
        }
        await tx("UPDATE pedidos SET status = 'entregue', pago_parcial = pago_parcial + ?, total = 0 WHERE id = ?", [total, id]); 
        await tx("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR mesa_id = ?) AND status = 'ativo'", [mesa_id, mesa_id]);
        return { code: 200, deslogarMesa: true, mesaNumResolvido, isComResolvido, isFuncResolvido, funcNomeResolvido, mesaTipoResolvido };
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
      await notifyStatus(id, mesa_id, 'liberada', txRes.mesaNumResolvido || null, null, null, null, {
        origem_atualizacao: 'pagamento_parcial_total',
        valor_fechamento: total,
        forma_pagamento: forma_pagamento,
        is_comanda: txRes.isComResolvido ? 1 : 0,
        is_funcionario: !!txRes.isFuncResolvido,
        funcionario_nome: txRes.funcNomeResolvido || null,
        mesa_tipo: txRes.mesaTipoResolvido || null
      }); 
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

app.put('/api/pedidos/:id/transferir', isAuthenticated, async (req, res) => {
  if (req.user && req.user.role === 'cliente') return res.status(403).json({ error: 'Acesso negado.' });
  const { id } = req.params;
  const { garcom_id } = req.body;
  try {
    const isGarcomReal = garcom_id && garcom_id !== 'ADMIN' && garcom_id !== 'DELIVERY';
    
    if (isGarcomReal) {
      // Ativa a taxa de 10% automaticamente e recalcula o total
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

const transferirMesaServerHandler = async (req, res) => {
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
    let criouNovaComanda = false;
    if (mesa_destino_id) {
      mesaDestino = (await query("SELECT * FROM mesas WHERE CAST(id AS TEXT) = CAST(? AS TEXT)", [mesa_destino_id])).rows[0];
    }

    if (!mesaDestino && mesa_destino_numero) {
      const destNumRes = await query("SELECT * FROM mesas WHERE LOWER(CAST(numero AS TEXT)) = LOWER(CAST(? AS TEXT)) LIMIT 1", [mesa_destino_numero]);
      mesaDestino = destNumRes.rows[0];
    }

    if (!mesaDestino && novo_nome_comanda) {
      const nomeTrim = String(novo_nome_comanda).trim().slice(0, 12);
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

    const descTransferencia = merged 
      ? `${nomeOrigemFmt} unificada com ${nomeDestinoFmt}`
      : `${nomeOrigemFmt} transferida para ${nomeDestinoFmt}`;

    await safePusherTrigger('garconnexpress', 'status-atualizado', {
      status: 'mesa_transferida',
      mesa_origem: nomeOrigemFmt,
      mesa_destino: nomeDestinoFmt,
      mesa_id: mesaDestino.id,
      mesa_numero: mesaDestino.numero,
      pedido_id: finalPedidoId,
      pedido_origem_id: pedido.id,
      merged: merged,
      detalhes_transferencia: descTransferencia,
      transferencia_origem: novoTextoTransf
    }).catch(console.error);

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

app.put('/api/pedidos/:id/transferir-mesa', isAuthenticated, transferirMesaServerHandler);
app.post('/api/pedidos/transferir-mesa', isAuthenticated, transferirMesaServerHandler);

app.put('/api/pedidos/:id/status', statusLimiter, isAuthenticated, async (req, res) => {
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

      if (!p) {
        return { code: 404, error: 'Pedido não encontrado' };
      }

      // Validação de RBAC por papel e dono do pedido
      const userRole = req.user ? req.user.role : null;
      const userUsuario = req.user ? (req.user.usuario || req.user.username) : null;
      if (userRole === 'garcom' && p.garcom_id && p.garcom_id !== 'DELIVERY' && p.garcom_id !== 'QRCODE' && p.garcom_id !== userUsuario) {
        return { code: 403, error: 'Acesso negado: você só pode alterar status de pedidos atribuídos a você.' };
      }

      const prevStatus = p.status;

      if (prevStatus === status) {
        return { code: 200, already: true };
      }

      // FUNC-002: Trava Máquina de Estados Definitiva
      if (['cancelado', 'entregue', 'finalizado'].includes(prevStatus) && status !== prevStatus) {
        return { code: 409, error: 'Transição inválida: o pedido já foi finalizado ou cancelado e não pode voltar para um estado ativo.' };
      }

      let valorFechamento = 0;
      let formaPagamentoFinal = p.forma_pagamento || 'Dinheiro';

      if (status === 'entregue') {
        const cxRes = await tx("SELECT id FROM fluxo_caixa WHERE status = 'aberto'", []);
        const cx = cxRes.rows[0];
        if (!cx) return { code: 400, error: 'CAIXA FECHADO' };

        if (Array.isArray(pagamentos_detalhados) && pagamentos_detalhados.length > 0) {
          formaPagamentoFinal = 'Múltiplas';
          for (const pag of pagamentos_detalhados) {
            let forma = (pag && typeof pag === 'object') ? pag.forma_pagamento : pag;
            let valorParte = (pag && typeof pag === 'object') ? pag.valor : (p.total / pagamentos_detalhados.length);
            let recebido = (pag && typeof pag === 'object') ? (pag.recebido || valorParte) : valorParte;
            let troco = (pag && typeof pag === 'object') ? (pag.troco || 0) : 0;
            
            if (!forma) forma = 'Dinheiro';
            if (!valorParte || isNaN(valorParte)) valorParte = 0;
            if (valorParte < 0) return { code: 400, error: 'Valor fracionado negativo detectado' };

            valorFechamento += Number(valorParte) || 0;
            const col = getColPagamento(forma);
            await tx(`UPDATE fluxo_caixa SET ${col} = ${col} + ?, total_vendas = total_vendas + ? WHERE id = ?`, [valorParte, valorParte, cx.id]);
            await tx("INSERT INTO pagamentos (pedido_id, valor, forma_pagamento, recebido, troco) VALUES (?, ?, ?, ?, ?)", [id, valorParte, forma, recebido, troco]);
          }
        } else {
          const col = getColPagamento(p.forma_pagamento);
          const valorFinal = p.total;
          valorFechamento = Number(valorFinal) || 0;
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
          changedStockIds.push(...idsRet);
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

      return { code: 200, prevStatus, temCozinhaPendente, temChurrascoPendente, itensCancelados, valorFechamento, formaPagamentoFinal, changedStockIds };
    });

    if (txResult.error) {
      return res.status(txResult.code).json({ error: txResult.error });
    }
    if (txResult.already) {
      console.log(`⚠️ Status do pedido ${id} já é '${status}'. Pulando atualização e notificações redundantes.`);
      return res.json({ success: true, already: true });
    }
    const prevStatus = txResult.prevStatus;
    const pmRow = (await query("SELECT m.id as m_mesa_id, p.mesa_id as p_mesa_id, m.tipo as mesa_tipo, p.garcom_id, p.balcao_imediato, p.observacao, m.numero as m_numero, p.mesa_numero as p_mesa_numero, m.is_comanda as m_is_comanda, p.is_comanda as p_is_comanda, p.is_funcionario as p_is_func, m.is_funcionario as m_is_func FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE p.id = ?", [id])).rows[0];
    const pm = pmRow ? {
      ...pmRow,
      mesa_id: (pmRow.m_mesa_id !== null && pmRow.m_mesa_id !== undefined) ? pmRow.m_mesa_id : pmRow.p_mesa_id,
      numero: pmRow.m_numero || pmRow.p_mesa_numero || null,
      is_comanda: (pmRow.m_is_comanda == 1 || pmRow.m_is_comanda === true || pmRow.p_is_comanda == 1 || pmRow.p_is_comanda === true) ? 1 : 0,
      is_func: !!(pmRow.p_is_func || pmRow.m_is_func)
    } : null;
    const numRaw = pm ? (pm.numero || 'BALCÃO') : 'BALCÃO';
    const isCom = pm ? pm.is_comanda : 0;
    const isBalcPm = pm && !pm.is_func && pm.garcom_id !== 'DELIVERY' && (pm.mesa_tipo === 'balcao' || /balc[aã]o|balcao/i.test(String(pm.numero || '')));
    const mesaNum = pm
      ? (pm.garcom_id === 'DELIVERY'
          ? `DELIVERY #${id}`
          : (isBalcPm ? formatarNumeroBalcaoComanda(numRaw) : formatarNomeMesaOuComanda(numRaw, isCom)))
      : 'BALCÃO';
    const localStr = mesaNum;

    // Se o status for cancelado ou entregue, libera a mesa e o código, e deleta a mesa se estiver vazia
    if ((status === 'cancelado' || status === 'entregue') && pm && pm.mesa_id) {
        const checkAtivos = await query("SELECT id FROM pedidos WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status NOT IN ('entregue', 'cancelado', 'rascunho') AND id != ?", [pm.mesa_id, pm.numero, id]);
        if (checkAtivos.rows.length === 0) {
            await query("UPDATE pedidos SET mesa_numero = ?, is_comanda = ? WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT))", [mesaNum, isCom, pm.mesa_id, pm.numero]).catch(() => {});
            await query("DELETE FROM mesas WHERE (CAST(id AS TEXT) = CAST(? AS TEXT) OR CAST(numero AS TEXT) = CAST(? AS TEXT)) AND COALESCE(is_comanda, 0) = 1", [pm.mesa_id, pm.numero]);
            await query("UPDATE mesas SET status = 'livre' WHERE CAST(id AS TEXT) = CAST(? AS TEXT) OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [pm.mesa_id, pm.numero]);
        }
        await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [pm.mesa_id, pm.numero]);

        // Notifica o cliente logado para encerrar o acesso
        const finalPedido = (await query("SELECT * FROM pedidos WHERE id = ?", [id])).rows[0];
        const finalItens = (await query("SELECT i.quantidade, COALESCE(i.preco, m.preco) as preco, COALESCE(m.nome, 'Item Customizado') as nome FROM pedido_itens i LEFT JOIN menu m ON i.menu_id = m.id WHERE i.pedido_id = ?", [id])).rows;
        
        const msgLogout = status === 'entregue' ? "Sua conta foi finalizada. Obrigado pela preferência!" : "Este pedido foi cancelado pelo estabelecimento. Seu acesso foi encerrado.";
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${pm.mesa_id}`, { 
          mensagem: msgLogout,
          status: status, // envia 'cancelado' ou 'entregue'
          mesa_id: pm.mesa_id,
          dados_fechamento: { pedido: finalPedido, itens: finalItens }
        });
    }

    if (status === 'cancelado') {
      console.log(`❌ Pedido ${id} cancelado pelo Admin. Notificando globalmente...`);
      await safePusherTrigger('garconnexpress', 'pedido-cancelado', { 
        id: id,
        pedido_id: id, 
        mesa_numero: mesaNum,
        mesa_tipo: pm ? (pm.mesa_tipo || (isBalcPm ? 'balcao' : null)) : null,
        is_comanda: isCom,
        itens: txResult.itensCancelados || [],
        para_cozinha: txResult.temCozinhaPendente,
        para_churrasco: txResult.temChurrascoPendente,
        garcom_id: pm ? pm.garcom_id : null,
        mensagem: `🚨 O Pedido #${id} (${localStr}) foi CANCELADO pelo Admin.` 
      });
    }
    
    // Sempre notifica a alteração de status (inclusive cancelado, para o painel admin atualizar a tela)
    const mesaTipoStatusPayload = pm ? (pm.mesa_tipo || (isBalcPm ? 'balcao' : null)) : null;
    const itensDeliveryAguardando = (status === 'aguardando_fechamento' && pm && pm.garcom_id === 'DELIVERY')
      ? await buscarItensPedidoParaNotificacao(id)
      : undefined;
    const extraStatusPayload = status === 'entregue'
      ? {
          valor_fechamento: txResult.valorFechamento,
          forma_pagamento: txResult.formaPagamentoFinal,
          mesa_tipo: mesaTipoStatusPayload,
          balcao_imediato: pm ? (pm.balcao_imediato || 0) : 0,
          is_comanda: isCom
        }
      : {
          mesa_tipo: mesaTipoStatusPayload,
          is_comanda: isCom,
          observacao: pm ? (pm.observacao || null) : null,
          itens: status === 'cancelado' ? (txResult.itensCancelados || []) : itensDeliveryAguardando
        };
    await notifyStatus(id, pm ? pm.mesa_id : null, status, mesaNum, null, null, null, extraStatusPayload);
    
    if (status === 'cancelado') {
      await emitirAtualizacaoEstoqueSeNecessario(txResult.changedStockIds);
    }
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});



app.get('/api/config/ordem-categorias', async (req, res) => {
  try {
    const val = await getCachedSistemaConfig(query, 'ordem_categorias', 60);
    let ordem = [];
    if (val) {
      try {
        ordem = JSON.parse(val);
      } catch (e) {
        ordem = [];
      }
    }
    return sendJsonWithEtag(req, res, ordem, { cacheControl: 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/config/ordem-categorias', isAdmin, async (req, res) => {
  const { ordem } = req.body;
  try {
    const valor = JSON.stringify(Array.isArray(ordem) ? ordem : []);
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('ordem_categorias', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('ordem_categorias', ?)", [valor]);
    }
    const novaOrdem = Array.isArray(ordem) ? ordem.map(c => String(c).trim().toUpperCase()) : null;
    if (typeof routerCtx !== 'undefined' && routerCtx) {
      routerCtx.cachedOrdemCategorias = novaOrdem;
    }
    invalidateSistemaConfigCache('ordem_categorias');
    invalidateMenuCache();
    await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// ─── Relatórios e Auditoria de Estoque ─────────────────────────────────────
app.get('/api/relatorios/estoque', isAdmin, async (req, res) => {
  const { inicio, fim } = req.query;
  const dateInicio = inicio ? `${inicio} 00:00:00` : '1970-01-01 00:00:00';
  const dateFim = fim ? `${fim} 23:59:59` : '2999-12-31 23:59:59';

  try {
    // 1. Valor do Estoque Detalhado e Total
    const valorEstoqueDetalhadoRes = await query(`
      SELECT id, nome, categoria, estoque, unidade, preco_custo, preco, (estoque * preco_custo) as custo_total 
      FROM menu 
      WHERE estoque > 0 
      ORDER BY custo_total DESC
    `);
    const valorEstoque = valorEstoqueDetalhadoRes.rows.reduce((acc, item) => acc + (parseFloat(item.custo_total) || 0), 0);

    // 2. Produtos Mais Vendidos e Lucro Realizado
    const maisVendidosRes = await query(
      `SELECT m.id, m.nome, m.categoria, m.unidade, COALESCE(pi.preco, m.preco) as preco, m.preco_custo,
              SUM(pi.quantidade) as total_vendido,
              SUM(pi.quantidade * (COALESCE(pi.preco, m.preco) - m.preco_custo)) as lucro_total
       FROM pedido_itens pi
       JOIN menu m ON pi.menu_id = m.id
       JOIN pedidos p ON pi.pedido_id = p.id
       WHERE p.status NOT IN ('cancelado', 'rascunho')
         AND p.created_at >= ?
         AND p.created_at <= ?
       GROUP BY m.id, m.nome, m.categoria, m.unidade, COALESCE(pi.preco, m.preco), m.preco_custo
       ORDER BY total_vendido DESC`,
      [dateInicio, dateFim]
    );

    // 3. Produtos Parados (Sem saídas no período selecionado)
    const produtosParadosRes = await query(
      `SELECT id, nome, categoria, estoque, unidade, preco_custo
       FROM menu
       WHERE estoque > 0
         AND id NOT IN (
           SELECT DISTINCT pi.menu_id
           FROM pedido_itens pi
           JOIN pedidos p ON pi.pedido_id = p.id
           WHERE p.status NOT IN ('cancelado', 'rascunho')
             AND p.created_at >= ?
             AND p.created_at <= ?
         )
       ORDER BY categoria ASC, nome ASC`,
      [dateInicio, dateFim]
    );

    // 4. Histórico de Movimentações (Entradas, Saídas, Perdas)
    const movimentacoesRes = await query(
      `SELECT em.id, em.menu_id, em.quantidade, em.tipo, em.motivo, em.criado_at,
              m.nome as produto_nome, m.unidade as produto_unidade
       FROM estoque_movimentacoes em
       JOIN menu m ON em.menu_id = m.id
       WHERE em.criado_at >= ?
         AND em.criado_at <= ?
       ORDER BY em.criado_at DESC LIMIT 200`,
      [dateInicio, dateFim]
    );

    // 5. Consolidados de Perdas e Entradas
    const totaisRes = await query(
      `SELECT em.tipo, SUM(em.quantidade) as total_qtd,
              SUM(em.quantidade * m.preco_custo) as total_valor
       FROM estoque_movimentacoes em
       JOIN menu m ON em.menu_id = m.id
       WHERE em.criado_at >= ?
         AND em.criado_at <= ?
       GROUP BY em.tipo`,
      [dateInicio, dateFim]
    );

    res.json({
      valorEstoque,
      valorEstoqueDetalhado: valorEstoqueDetalhadoRes.rows,
      maisVendidos: maisVendidosRes.rows,
      produtosParados: produtosParadosRes.rows,
      movimentacoes: movimentacoesRes.rows,
      totais: totaisRes.rows
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/estoque/movimentacao', isAdmin, async (req, res) => {
  const { menu_id, quantidade, tipo, motivo } = req.body;
  const menuId = parseInt(menu_id);
  const qtd = parseFloat(quantidade);

  if (!menuId || isNaN(qtd) || qtd <= 0 || !['entrada', 'perda', 'saida'].includes(tipo)) {
    return res.status(400).json({ error: 'Parâmetros inválidos' });
  }

  try {
    const p = (await query('SELECT estoque, nome FROM menu WHERE id = ?', [menuId])).rows[0];
    if (!p) return res.status(404).json({ error: 'Produto não encontrado' });

    // Atualiza estoque se não for ilimitado (-1)
    let estoqueAlterado = false;
    if (p.estoque !== -1) {
      const fator = tipo === 'entrada' ? 1 : -1;
      const novoEstoque = Math.max(0, p.estoque + (qtd * fator));
      await query('UPDATE menu SET estoque = ? WHERE id = ?', [novoEstoque, menuId]);
      estoqueAlterado = true;
    }

    // Registra a movimentação
    await query(
      'INSERT INTO estoque_movimentacoes (menu_id, quantidade, tipo, motivo) VALUES (?, ?, ?, ?)',
      [menuId, qtd, tipo, motivo || (tipo === 'entrada' ? 'Entrada manual' : 'Perda manual')]
    );

    if (estoqueAlterado) {
      await emitirAtualizacaoEstoqueSeNecessario([menuId]);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/estoque/resetar-movimentacoes', isAdmin, async (req, res) => {
  try {
    await query("DELETE FROM estoque_movimentacoes");
    await query("DELETE FROM pagamentos");
    await query("DELETE FROM pedido_itens");
    await query("DELETE FROM pedidos");
    await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
    await safePusherTrigger('garconnexpress', 'pedido-atualizado', {});
    res.json({ success: true, message: 'Todo o histórico de estoque, vendas e pagamentos foi resetado com sucesso.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});





app.get('/api/garcons', ensureDbInitialized, isAuthenticated, async (req, res) => {
  try {
    const cached = operationalCache.get('garcons_list');
    if (cached !== undefined) {
      return sendJsonWithEtag(req, res, cached, { cacheControl: 'private, no-cache' });
    }
    let result;
    try {
      result = await query('SELECT id, nome, usuario, telefone, comissao, diaria, is_online, pausado, cargo, ativo FROM garcons ORDER BY nome');
    } catch (errPausa) {
      try {
        result = await query('SELECT id, nome, usuario, telefone, comissao, diaria, is_online, cargo, ativo FROM garcons ORDER BY nome');
      } catch (errCol) {
        try {
          result = await query('SELECT id, nome, usuario, telefone, comissao, diaria, is_online, cargo FROM garcons ORDER BY nome');
        } catch (e2) {
          try {
            result = await query('SELECT id, nome, usuario, telefone, comissao, diaria, is_online FROM garcons ORDER BY nome');
          } catch (e3) {
            result = await query('SELECT id, nome, usuario, telefone, comissao, is_online FROM garcons ORDER BY nome');
          }
        }
      }
    }
    const rows = result.rows || [];
    operationalCache.set('garcons_list', rows, 30);
    return sendJsonWithEtag(req, res, rows, { cacheControl: 'private, no-cache' });
  } catch (error) { 
    console.error('❌ ERRO NA ROTA /api/garcons:', error);
    res.status(500).json({ error: error.message }); 
  }
});
app.post('/api/garcons', isAdmin, async (req, res) => { 
  try {
    const { nome, usuario, senha, telefone, comissao } = req.body; 
    const cargo = (req.body.cargo || 'garcom').toLowerCase().trim();
    const diaria = Math.max(0, parseFloat(req.body.diaria) || 0);
    const hashed = await bcrypt.hash(senha || '123', saltRounds); 
    try {
      await query('INSERT INTO garcons (nome, usuario, senha, telefone, comissao, diaria, cargo) VALUES (?, ?, ?, ?, ?, ?, ?)', [nome, usuario, hashed, telefone, comissao || 0, diaria, cargo]); 
    } catch (errCol) {
      await query('INSERT INTO garcons (nome, usuario, senha, telefone, comissao, diaria) VALUES (?, ?, ?, ?, ?, ?)', [nome, usuario, hashed, telefone, comissao || 0, diaria]); 
    }
    invalidateGarconsCache();
    res.json({ success: true }); 
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.put('/api/garcons/:id', isAdmin, async (req, res) => {
  try {
    const { nome, usuario, senha, telefone, comissao } = req.body;
    const cargo = (req.body.cargo || 'garcom').toLowerCase().trim();
    const diaria = Math.max(0, parseFloat(req.body.diaria) || 0);
    if (senha) {
      const hashed = await bcrypt.hash(senha, saltRounds);
      try {
        await query('UPDATE garcons SET nome = ?, usuario = ?, senha = ?, telefone = ?, comissao = ?, diaria = ?, cargo = ? WHERE id = ?', [nome, usuario, hashed, telefone, comissao || 0, diaria, cargo, req.params.id]);
      } catch (errCol) {
        await query('UPDATE garcons SET nome = ?, usuario = ?, senha = ?, telefone = ?, comissao = ?, diaria = ? WHERE id = ?', [nome, usuario, hashed, telefone, comissao || 0, diaria, req.params.id]);
      }
    } else {
      try {
        await query('UPDATE garcons SET nome = ?, usuario = ?, telefone = ?, comissao = ?, diaria = ?, cargo = ? WHERE id = ?', [nome, usuario, telefone, comissao || 0, diaria, cargo, req.params.id]);
      } catch (errCol) {
        await query('UPDATE garcons SET nome = ?, usuario = ?, telefone = ?, comissao = ?, diaria = ? WHERE id = ?', [nome, usuario, telefone, comissao || 0, diaria, req.params.id]);
      }
    }
    invalidateGarconsCache();
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.delete('/api/garcons/:id', isAdmin, async (req, res) => { 
  try {
    const garcom = await query('SELECT usuario FROM garcons WHERE id = ?', [req.params.id]);
    if (garcom.rows && garcom.rows.length > 0) {
      await query("UPDATE mesas SET status = 'livre', garcom_id = NULL WHERE garcom_id = ?", [garcom.rows[0].usuario]);
      await removerPushSubscriptionsUsuario(query, { garcomId: req.params.id, usuario: garcom.rows[0].usuario });
    }
    await query('DELETE FROM garcons WHERE id = ?', [req.params.id]); 
    invalidateGarconsCache();
    res.json({ success: true }); 
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// --- ROTAS MODULARIZADAS (REFATORAÇÃO SOLID) ---
const mesasRouter = require('./routes/mesas')(query, ensureDbInitialized, safePusherTrigger, notifyStatus, checkAndNotifyDelayedOrders, isAdmin, isAuthenticated, isPostgres);
app.use('/api/mesas', mesasRouter);

// Contexto compartilhado para todos os novos routers
const routerCtx = {
  query,
  runInTransaction,
  ensureDbInitialized,
  isAuthenticated,
  isAdmin,
  statusLimiter: typeof statusLimiter !== 'undefined' ? statusLimiter : ((req, res, next) => next()),
  orderLimiter: typeof orderLimiter !== 'undefined' ? orderLimiter : ((req, res, next) => next()),
  loginLimiter: typeof loginLimiter !== 'undefined' ? loginLimiter : ((req, res, next) => next()),
  safePusherTrigger,
  notifyStatus,
  checkAndNotifyDelayedOrders,
  sendPushToGarcons,
  notifyDeliveryStatusToBot,
  formatarNomeMesaOuComanda,
  formatarNumeroBalcaoComanda,
  formatarDetalhesItensEntregues,
  normalizarItensParaNotificacao,
  buscarItensPedidoParaNotificacao,
  calcularDetalhesEdicaoPedido,
  obterMetaPedidoParaPusher,
  getTaxaServicoMultiplicador,
  consolidarItensPedido,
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
  bcrypt,
  saltRounds,
  jwt,
  JWT_SECRET,
  BOT_SECRET,
  admin,
  VAPID_PUBLIC_KEY,
  clientesEmAtendimento,
  getWhatsappSocket: () => (typeof whatsappSocket !== 'undefined' ? whatsappSocket : null),
  getWhatsappState: () => ({
    whatsappRealStatus: typeof whatsappRealStatus !== 'undefined' ? whatsappRealStatus : 'DESCONECTADO',
    whatsappSocket: typeof whatsappSocket !== 'undefined' ? whatsappSocket : null,
    botUrlFinal: typeof botUrlFinal !== 'undefined' ? botUrlFinal : null
  }),
  purgarHistoricoAntigo30Dias,
  cachedOrdemCategorias: null,
  enviarFcmStatusColaborador,
  getSqlMenuImagemExpr,
  normalizarUrlImagemMenu,
  emitirAtualizacaoEstoqueSeNecessario,
  invalidateWhatsappConfigCache: () => invalidateSistemaConfigCache('whatsapp_enabled', 'whatsapp_notify_numbers')
};

// 1. Caixa
const caixaRouter = require('./routes/caixa')(routerCtx);
app.use('/api/caixa', caixaRouter);

// 2. Garçons
const garconsRouter = require('./routes/garcons')(routerCtx);
app.use('/api', garconsRouter);

// 3. Menu
const menuRouter = require('./routes/menu')(routerCtx);
app.use('/api/menu', menuRouter);

// 4. Estoque & Relatórios
const estoqueRouter = require('./routes/estoque')(routerCtx);
app.use('/api', estoqueRouter);

// 5. Autenticação & Acesso
const authRouter = require('./routes/auth')(routerCtx);
app.use('/api', authRouter);

// 6. Cliente (Cardápio Digital)
const clienteRouter = require('./routes/cliente')(routerCtx);
app.use('/api/cliente', clienteRouter);

// 7. Configurações Globais, Versões, Som e APK
const configsRouter = require('./routes/configs')(routerCtx);
app.use('/api', configsRouter);

// 8. WhatsApp Bot & Status
const whatsappRouter = require('./routes/whatsapp')(routerCtx);
app.use('/api', whatsappRouter);

// 9. Notificações (Web Push, FCM e Toasts)
const notificacoesRouter = require('./routes/notificacoes')(routerCtx);
app.use('/api', notificacoesRouter);

// 10. Pedidos (Ciclo de Vida, Cozinha, Churrasco, Pagamentos)
const pedidosRouter = require('./routes/pedidos')(routerCtx);
app.use('/api/pedidos', pedidosRouter);

// 11. Itens individuais
const itensRouter = require('./routes/itens')(routerCtx);
app.use('/api/itens', itensRouter);

// 12. Sentinel AI (Monitoramento 24h & Diagnóstico Inteligente com Groq)
const sentinelRouter = require('./routes/sentinel')(routerCtx);
app.use('/api/sentinel', sentinelRouter);



app.get('/api/pedidos/mesa/:mesaId', ensureDbInitialized, isAuthenticated, async (req, res) => { 
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const pedidoRes = await query(`SELECT p.*, CAST(p.created_at AS TEXT) as created_str FROM pedidos p WHERE mesa_id = ? AND status NOT IN ('entregue', 'cancelado', 'rascunho') ORDER BY created_at DESC LIMIT 1`, [req.params.mesaId]);
    const pedido = pedidoRes.rows[0] || null;
    if (pedido) {
      if (pedido.created_str || pedido.created_at) {
        pedido.created_at = normalizarDataIsoUtc(pedido.created_str || pedido.created_at) || pedido.created_at;
        delete pedido.created_str;
      }
      try {
        await consolidarItensPedido(pedido.id);
      } catch (eCons) {
        console.warn('⚠️ Aviso ao consolidar itens em /api/pedidos/mesa/:mesaId:', eCons.message);
      }
      try {
        const imgExprMesa = getSqlMenuImagemExpr('m.imagem', 'm.id');
        const itensRes = await query(`SELECT pi.*, CAST(pi.created_at AS TEXT) as created_str, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco, ${imgExprMesa} as imagem FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [pedido.id]).catch(() => query(`SELECT pi.*, COALESCE(m.nome, 'Item Removido') as nome, COALESCE(pi.preco, m.preco, 0) as preco, m.categoria, m.enviar_cozinha, m.enviar_churrasco, ${imgExprMesa} as imagem FROM pedido_itens pi LEFT JOIN menu m ON pi.menu_id = m.id WHERE pi.pedido_id = ? ORDER BY pi.status DESC, pi.id ASC`, [pedido.id]));
        const itensNorm = normalizarTimestampsItens(itensRes.rows);
        itensNorm.forEach(r => normalizarUrlImagemMenu(r, req, 'imagem'));
        pedido.itens = itensNorm;
      } catch (itemErr) {
        console.error('❌ Erro ao anexar itens ao pedido de mesa:', itemErr.message);
        throw itemErr;
      }
    }
    res.json(pedido); 
  } catch (error) { res.status(500).json({ error: error.message }); }
});
// Cliente busca seus próprios pedidos ativos
app.post('/api/cliente/meus-pedidos', async (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'Token é obrigatório.' });

  try {
    // 1. Valida o JWT token
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (e) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }

    if (decoded.role !== 'cliente') {
      return res.status(403).json({ error: 'Acesso negado.' });
    }

    const mesaId = decoded.mesa_id;
    const acessoId = decoded.acesso_id;
    const pedidoIdSessao = decoded.pedido_id; // ID do pedido vinculado no login

    // Limpeza de rascunhos expirados por inatividade do garçom (> 5 min)
    const cincoMinutosAtras = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const rascunhosExpirados = (await query(`
      SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho' AND created_at < ?
    `, [mesaId, cincoMinutosAtras])).rows;
    
    if (rascunhosExpirados.length > 0) {
      for (const r of rascunhosExpirados) {
        console.log(`[TIMEOUT] Removendo rascunho expirado #${r.id} da mesa ${mesaId}`);
        await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
        await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
      }
      safePusherTrigger('garconnexpress', 'rascunho-cancelado', { mesa_id: mesaId }).catch(console.error);
    }

    // 2. Verifica se o código de acesso existe.
    // Buscamos o status e a data de criação para garantir isolamento entre sessões.
    const acesso = (await query("SELECT id, status, criado_at, mesa_id FROM codigos_acesso WHERE id = ?", [acessoId])).rows[0];
    if (!acesso) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });

    // Busca status atual da mesa
    const mesaAtual = (await query("SELECT status FROM mesas WHERE id = ?", [mesaId])).rows[0];
    const mesaStatus = mesaAtual ? mesaAtual.status : 'livre';

    // 3. Busca todos os pedidos vinculados a esta mesa que ainda não foram finalizados (PAGOS)
    // Buscamos pedidos com status 'aberto' ou 'pendente', mas também incluímos pedidos 'entregues' 
    // que tenham sido criados após a geração do código de acesso para que o cliente veja seu histórico.
    const pedidosSessao = (await query(`
      SELECT id, total, status, cobrar_taxa, desconto, acrescimo, solicitou_fechamento, fechamento_solicitado_em, fechamento_liberado, forma_pagamento, valor_recebido, troco 
      FROM pedidos 
      WHERE mesa_id = ? 
      AND (
        status NOT IN ('entregue', 'cancelado') -- Pedidos ativos na mesa (lançados pelo garçom ou cliente)
        OR 
        (status = 'entregue' AND created_at >= ?) -- Pedidos já entregues nesta sessão
      )
      ORDER BY id ASC
    `, [mesaId, acesso.criado_at])).rows;

    if (pedidosSessao.length === 0) {
      return res.json({ success: true, pedido: null, itens: [] });
    }

    // 4. Busca todos os itens de todos os pedidos da sessão
    const pedidoIds = pedidosSessao.map(p => p.id);
    const placeholders = pedidoIds.map(() => '?').join(',');
    const imgExprCli = getSqlMenuImagemExpr('m.imagem', 'm.id');
    const itens = (await query(`
      SELECT pi.*, m.nome as menu_nome, ${imgExprCli} as menu_imagem, m.preco as menu_preco
      FROM pedido_itens pi
      JOIN menu m ON pi.menu_id = m.id
      WHERE pi.pedido_id IN (${placeholders})
      AND pi.status != 'cancelado'
      ORDER BY pi.id DESC
    `, pedidoIds)).rows;
    itens.forEach(r => normalizarUrlImagemMenu(r, req, 'menu_imagem'));

    // 5. Consolida os dados e calcula o total real
    // Usamos o último pedido da lista para as flags de status (fechamento, etc)
    const ultimoPedido = pedidosSessao[pedidosSessao.length - 1];
    
    // 6. Verifica se há algum pedido ou item que ainda não foi confirmado pelo garçom
    // Um rascunho no banco (status 'rascunho') bloqueia novos envios do cliente.
    const temPendente = pedidosSessao.some(p => p.status === 'rascunho') || itens.some(i => i.status === 'rascunho');

    console.log(`[DEBUG] Mesa ${mesaId}: ${pedidosSessao.length} pedidos na sessão. temPendente=${temPendente}`);
    if (temPendente) {
      console.log(`[DEBUG] Pedidos rascunho:`, pedidosSessao.filter(p => p.status === 'rascunho').map(p => p.id));
    }

    let totalReal = 0;
    itens.forEach(i => {
      const preco = i.preco || i.menu_preco || 0;
      totalReal += (i.quantidade * preco);
    });

    // Aplica taxa de serviço (baseada na preferência do último pedido ou se algum deles cobrar)
    const cobrarTaxa = pedidosSessao.some(p => p.cobrar_taxa === 1 || p.cobrar_taxa === true);
    if (cobrarTaxa) {
      const taxaMultiplicador = await getTaxaServicoMultiplicador();
      totalReal = Math.round(totalReal * taxaMultiplicador * 100) / 100;
    }

    const pedidoConsolidado = {
      ...ultimoPedido,
      total: totalReal,
      cobrar_taxa: cobrarTaxa
    };

    res.json({
      success: true,
      pedido: pedidoConsolidado,
      itens,
      tem_pendente: temPendente,
      mesaStatus: mesaStatus
    });

  } catch (error) {
    console.error('❌ ERRO EM /api/cliente/meus-pedidos:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/admin/login', loginLimiter, async (req, res) => {
  try {
    const { usuario, senha } = req.body;
    const result = await query('SELECT id, usuario, senha FROM usuarios_admin WHERE usuario = ?', [usuario]);
    if (result.rows.length > 0 && await bcrypt.compare(senha, result.rows[0].senha)) { 
      const admin = result.rows[0];
      delete admin.senha;
      
      const token = jwt.sign({ id: admin.id, usuario: admin.usuario, role: 'admin' }, JWT_SECRET, { expiresIn: '7d' });
      
      const isProd = process.env.NODE_ENV === 'production';
      res.cookie('admin_token', token, {
        httpOnly: true,
        secure: isProd,
        sameSite: isProd ? 'none' : 'lax',
        maxAge: 1000 * 60 * 60 * 2 // 2 horas
      });
      
      res.json({ success: true, admin, token }); 
    }
    else res.status(401).json({ error: 'Incorreto' });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/login', loginLimiter, async (req, res) => {
  try {
    const { usuario, senha, app } = req.body || {};
    if (!usuario || !senha || typeof usuario !== 'string' || typeof senha !== 'string') {
      return res.status(400).json({ error: 'Usuário e senha são obrigatórios.' });
    }
    const appOrigem = (app || 'garcom').toLowerCase().trim();

    let result;
    try {
      result = await query('SELECT id, nome, usuario, senha, cargo, ativo, is_online, session_id FROM garcons WHERE usuario = ?', [usuario]);
    } catch (errCol) {
      try {
        result = await query('SELECT id, nome, usuario, senha, cargo, ativo, is_online FROM garcons WHERE usuario = ?', [usuario]);
      } catch (e2) {
        try {
          result = await query('SELECT id, nome, usuario, senha, cargo, is_online FROM garcons WHERE usuario = ?', [usuario]);
        } catch (e3) {
          result = await query('SELECT id, nome, usuario, senha FROM garcons WHERE usuario = ?', [usuario]);
        }
      }
    }

    if (result.rows.length > 0 && await bcrypt.compare(senha, result.rows[0].senha)) { 
      const garcom = result.rows[0];
      delete garcom.senha;
      
      // Validação de bloqueio de conta
      if (garcom.ativo === false || garcom.ativo === 0 || garcom.ativo === '0' || garcom.ativo === 'false' || garcom.ativo === 'f') {
        return res.status(403).json({
          error: 'Acesso Bloqueado: Este usuário foi desativado/bloqueado pela gerência. Entre em contato com a administração.'
        });
      }

      // Validação de Sessão Única: Bloqueio de login simultâneo no mesmo usuário
      const isOnlineJa = Boolean(garcom.is_online === true || garcom.is_online === 1 || garcom.is_online === '1' || garcom.is_online === 't' || garcom.is_online === 'true');
      const forcarLogin = req.body.forcarLogin === true || req.body.forcarLogin === 'true';

      if (isOnlineJa && !forcarLogin) {
        return res.status(409).json({
          error: '🔒 Este usuário já está conectado em outro aparelho! Não é permitido o acesso simultâneo com a mesma conta.',
          ja_conectado: true,
          usuario: garcom.usuario
        });
      }

      if (isOnlineJa && forcarLogin) {
        await removerPushSubscriptionsUsuario(query, {
          garcomId: garcom.id,
          usuario: garcom.usuario,
          appType: appOrigem
        });
        // Encerra imediatamente a sessão ativa no outro aparelho via Pusher
        await safePusherTrigger('garconnexpress', 'garcom-sessao-encerrada', {
          garcom_id: garcom.id,
          usuario: garcom.usuario,
          motivo: 'Login realizado em outro aparelho'
        }).catch(() => {});
      }

      const cargo = (garcom.cargo || 'garcom').toLowerCase().trim();

      // Validação de acesso por aplicativo vs cargo do usuário
      if (cargo !== 'todos') {
        if (appOrigem === 'garcom' && cargo !== 'garcom') {
          const nomesCargos = {
            churrasqueiro: 'Churrasqueiro',
            cozinha: 'Cozinha',
            motoboy: 'Motoboy / Entregas'
          };
          return res.status(403).json({ 
            error: `Acesso Restrito: Seu usuário possui perfil exclusivo de "${nomesCargos[cargo] || cargo}". Por favor, utilize o aplicativo correspondente à sua função.` 
          });
        }

        if (appOrigem === 'cozinha' && cargo !== 'cozinha') {
          return res.status(403).json({ 
            error: 'Acesso Restrito: Este usuário não tem permissão para acessar o aplicativo da Cozinha.' 
          });
        }

        if (appOrigem === 'churrasqueiro' && cargo !== 'churrasqueiro') {
          return res.status(403).json({ 
            error: 'Acesso Restrito: Este usuário não tem permissão para acessar o aplicativo do Churrasqueiro.' 
          });
        }

        if (appOrigem === 'motoboy' && cargo !== 'motoboy') {
          return res.status(403).json({ 
            error: 'Acesso Restrito: Este usuário não tem permissão para acessar o aplicativo de Entregas (Motoboy).' 
          });
        }
      }

      const novoSessionId = Date.now().toString(36) + Math.random().toString(36).substring(2);
      const token = jwt.sign({ id: garcom.id, nome: garcom.nome, usuario: garcom.usuario, cargo: cargo, role: 'garcom', session_id: novoSessionId }, JWT_SECRET, { expiresIn: '15d' });
      
      const agora = new Date().toISOString();
      let estadoPausaReal = false;
      try {
        const gCheck = await query("SELECT pausado FROM garcons WHERE id = ?", [garcom.id]);
        if (gCheck && gCheck.rows && gCheck.rows.length > 0 && gCheck.rows[0].pausado !== undefined && gCheck.rows[0].pausado !== null) {
          estadoPausaReal = Boolean(gCheck.rows[0].pausado);
        }
      } catch (e) {}

      await query("UPDATE garcons SET is_online = ?, session_id = ?, last_assigned_at = ? WHERE id = ?", [isPostgres ? true : 1, novoSessionId, agora, garcom.id]).catch(async () => {
        await query("UPDATE garcons SET is_online = ?, last_assigned_at = ? WHERE id = ?", [isPostgres ? true : 1, agora, garcom.id]).catch(() => {});
      });
      await query("UPDATE push_subscriptions SET pausado = ? WHERE garcom_id = ? OR garcom_id = ?", [estadoPausaReal ? 1 : 0, String(garcom.id), String(garcom.usuario)]).catch(() => {});

      garcom.pausado = estadoPausaReal;
      garcom.is_online = true;

      // Notifica o painel Admin em tempo real que o colaborador realizou login preservando seu status de fila!
      await safePusherTrigger('garconnexpress', 'garcom-status-alterado', {
        garcom_id: garcom.id,
        usuario: garcom.usuario,
        cargo: cargo,
        app_type: appOrigem,
        pausado: estadoPausaReal,
        is_online: true,
        tipo_acao: 'login'
      });
      await safePusherTrigger('garconnexpress', 'setor-fila-alterada', {
        app_type: appOrigem,
        user_id: garcom.usuario,
        garcom_id: garcom.id,
        pausado: estadoPausaReal,
        is_online: true,
        tipo_acao: 'login'
      });
      
      const isProd = process.env.NODE_ENV === 'production';
      res.cookie('garcom_token', token, {
        httpOnly: true,
        secure: isProd,
        sameSite: isProd ? 'none' : 'lax',
        maxAge: 1000 * 60 * 60 * 16 // 16 horas
      });

      res.json({ success: true, garcom, token }); 
    }
    else res.status(401).json({ error: 'Usuário ou senha incorretos' });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/api/pusher-config', (req, res) => {
  res.json({
    key: (process.env.PUSHER_APP_KEY || "").trim(),
    cluster: (process.env.PUSHER_CLUSTER || "sa1").trim()
  });
});

// POST /api/notify-admin (Apenas registro/sucesso, WhatsApp centralizado no notifyStatus)
app.post('/api/notify-admin', isAuthenticated, async (req, res) => {
  res.json({ success: true });
});

// --- ROTAS DO CARDÁPIO DIGITAL (CLIENTE) ---

// Gera um novo código de acesso para uma mesa (Usado pelo Garçom/Admin)
app.post('/api/acesso/gerar', isAuthenticated, async (req, res) => {
  const { mesa_id } = req.body;
  console.log(`🔑 GERAR CÃ“DIGO: Mesa ID=${mesa_id}`);
  if (!mesa_id) return res.status(400).json({ error: 'Mesa é obrigatória' });
  
  try {
    // 1. Desativa códigos anteriores desta mesa
    const resDesativa = await query("UPDATE codigos_acesso SET status = 'expirado' WHERE mesa_id = ? AND status = 'ativo'", [mesa_id]);
    console.log(`   - Desativados: ${resDesativa.changes}`);
    
    // 2. Gera código aleatório de 4 dígitos
    const caracteres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let codigo = '';
    for (let i = 0; i < 4; i++) {
      codigo += caracteres.charAt(Math.floor(Math.random() * caracteres.length));
    }
    
    // 3. Insere o novo código
    const resInsert = await query("INSERT INTO codigos_acesso (mesa_id, codigo) VALUES (?, ?)", [mesa_id, codigo]);
    console.log(`   - Novo código: ${codigo} (ID: ${resInsert.lastInsertRowid})`);
    
    // 4. Marca a mesa como ocupada e associa ao garçom que gerou o código
    const garcom_id = req.user ? (req.user.usuario || req.user.nome) : 'Sistema';
    
    const resUpdateMesa = await query("UPDATE mesas SET status = 'ocupada', garcom_id = ? WHERE id = ?", [garcom_id, mesa_id]);
    console.log(`   - Status Mesa ${mesa_id} atualizado para 'ocupada' (Garçom: ${garcom_id}): ${resUpdateMesa.changes} linha(s) afetada(s)`);
    
    // Notifica via Pusher para atualizar as mesas de todos
    await safePusherTrigger('garconnexpress', 'status-atualizado', { 
      mesa_id, 
      status: 'ocupada',
      garcom_id: garcom_id,
      origem: 'codigo_gerado'
    });
    
    res.json({ success: true, codigo });
  } catch (error) {
    console.error(`❌ ERRO AO GERAR CÃ“DIGO:`, error);
    res.status(500).json({ error: error.message });
  }
});

// Cancela o acesso de uma mesa (Cliente desistiu ou saiu antes de pedir)
app.post('/api/acesso/cancelar', isAuthenticated, async (req, res) => {
  const { mesa_id } = req.body;
  if (!mesa_id) return res.status(400).json({ error: 'Mesa é obrigatória' });

  try {
    const mRes = await query("SELECT id, numero, is_comanda FROM mesas WHERE CAST(id AS TEXT) = CAST(? AS TEXT) OR CAST(numero AS TEXT) = CAST(? AS TEXT)", [mesa_id, mesa_id]);
    const m = mRes.rows[0];

    if (m) {
      if (Number(m.is_comanda) === 1) {
        await query("DELETE FROM mesas WHERE id = ?", [m.id]);
      } else {
        await query("UPDATE mesas SET status = 'livre' WHERE id = ?", [m.id]);
      }
      await query("UPDATE codigos_acesso SET status = 'expirado' WHERE (CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT) OR CAST(mesa_id AS TEXT) = CAST(? AS TEXT)) AND status = 'ativo'", [m.id, m.numero, mesa_id]);

      await safePusherTrigger('garconnexpress', `deslogar-mesa-${m.id}`, { 
        status: 'cancelado',
        mensagem: "Este acesso foi cancelado pelo garçom." 
      });
      if (m.numero != m.id) {
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${m.numero}`, { 
          status: 'cancelado',
          mensagem: "Este acesso foi cancelado pelo garçom." 
        });
      }
      if (mesa_id != m.id && mesa_id != m.numero) {
        await safePusherTrigger('garconnexpress', `deslogar-mesa-${mesa_id}`, { 
          status: 'cancelado',
          mensagem: "Este acesso foi cancelado pelo garçom." 
        });
      }

      await safePusherTrigger('garconnexpress', 'status-atualizado', { 
        mesa_id: m.id, 
        status: 'liberada',
        origem: 'acesso_cancelado'
      });
      await notifyStatus(null, m.id, 'acesso_cancelado');
    } else {
      await query("UPDATE codigos_acesso SET status = 'expirado' WHERE CAST(mesa_id AS TEXT) = CAST(? AS TEXT) AND status = 'ativo'", [mesa_id]);
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Acesso via QR Code (Abre a mesa automaticamente e atribui garçom por rodízio)
app.post('/api/acesso/qr', async (req, res) => {
  const { mesa_id } = req.body;
  if (!mesa_id) return res.status(400).json({ error: 'Mesa é obrigatória' });

  try {
    const caixa = (await query("SELECT id FROM fluxo_caixa WHERE status = 'aberto'")).rows[0];
    if (!caixa) return res.status(403).json({ error: 'ESTABELECIMENTO FECHADO: O cardápio digital só funciona com o caixa aberto.' });

    const mesa = (await query("SELECT * FROM mesas WHERE id = ?", [mesa_id])).rows[0];
    if (!mesa) return res.status(404).json({ error: 'Mesa não encontrada' });

    // 2.5 BLOQUEIO: Se já existe um código ativo (gerado pelo garçom), impede o escaneamento direto
    const acessoExistente = (await query("SELECT id FROM codigos_acesso WHERE mesa_id = ? AND status = 'ativo'", [mesa_id])).rows[0];
    if (acessoExistente) {
        return res.status(400).json({ success: false, error: 'Esta mesa já possui um código ativo. Por favor, insira o código manualmente ou peça ao garçom.' });
    }

    let acesso;
    if (mesa.status === 'livre') {
      // LÓGICA DE RODÍZIO (Round-Robin): Pega o garçom online que está há mais tempo sem atender e NÃO está pausado
      const proximoGarcom = (await query("SELECT id, usuario, nome FROM garcons WHERE is_online = ? AND (pausado IS NULL OR pausado = FALSE OR pausado = 0) AND (cargo = 'garcom' OR cargo = 'todos' OR cargo IS NULL OR cargo = '') ORDER BY last_assigned_at ASC LIMIT 1", [isPostgres ? true : 1])).rows[0];
      
      if (!proximoGarcom) {
        return res.status(503).json({ error: 'Nenhum garçom online no momento para te atender. Por favor, chame um atendente no balcão.' });
      }

      const garcom_id = proximoGarcom.usuario;
      const caracteres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let codigo = '';
      for (let i = 0; i < 4; i++) codigo += caracteres.charAt(Math.floor(Math.random() * caracteres.length));

      await query("INSERT INTO codigos_acesso (mesa_id, codigo) VALUES (?, ?)", [mesa_id, codigo]);
      await query("UPDATE mesas SET status = 'ocupada', garcom_id = ? WHERE id = ?", [garcom_id, mesa_id]);
      
      // Atualiza o timestamp para mover o garçom para o fim da fila
      await query("UPDATE garcons SET last_assigned_at = ? WHERE id = ?", [new Date().toISOString(), proximoGarcom.id]);

      acesso = (await query("SELECT ca.*, m.numero as mesa_numero FROM codigos_acesso ca JOIN mesas m ON (CAST(ca.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(ca.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE CAST(ca.mesa_id AS TEXT) = CAST(? AS TEXT) AND ca.status = 'ativo' ORDER BY ca.id DESC LIMIT 1", [mesa_id])).rows[0];
      
      console.log(`🤖 [Rodízio] Mesa ${mesa.numero} atribuída a: ${proximoGarcom.nome}`);
      
      await safePusherTrigger('garconnexpress', 'status-atualizado', { 
        mesa_id, 
        status: 'ocupada',
        garcom_id: garcom_id,
        origem: 'qr_code'
      });
    } else {
      // TRAVA DE SEGURANÇA: Se a mesa não estiver livre, bloqueia o novo escaneamento
      return res.status(403).json({ 
        error: 'MESA OCUPADA: Esta mesa já possui um atendimento em andamento. Se você já estava nesta mesa, use o menu anterior ou peça ajuda ao garçom.' 
      });
    }

    const pedidoAtivo = (await query("SELECT id FROM pedidos WHERE CAST(mesa_id AS TEXT) = CAST(? AS TEXT) AND status NOT IN ('entregue', 'cancelado') ORDER BY id DESC LIMIT 1", [mesa_id])).rows[0];

    const token = jwt.sign({ 
      mesa_id: acesso.mesa_id, 
      mesa_numero: acesso.mesa_numero, 
      acesso_id: acesso.id,
      pedido_id: pedidoAtivo ? pedidoAtivo.id : null,
      role: 'cliente' 
    }, JWT_SECRET, { expiresIn: '30d' });

    res.json({ 
      success: true,
      mesa_id: acesso.mesa_id,
      mesa_numero: acesso.mesa_numero,
      token_acesso: token
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Valida o acesso do cliente
app.post('/api/acesso/validar', async (req, res) => {
  const { codigo } = req.body;
  if (!codigo) return res.status(400).json({ error: 'Código é obrigatório' });

  try {
    // 1. Verifica se o caixa está aberto
    const caixa = (await query("SELECT id FROM fluxo_caixa WHERE status = 'aberto'")).rows[0];
    if (!caixa) return res.status(403).json({ error: 'ESTABELECIMENTO FECHADO: O cardápio digital só funciona com o caixa aberto.' });

    // 2. Verifica se o código é válido e ativo
    const acesso = (await query("SELECT ca.*, m.numero as mesa_numero FROM codigos_acesso ca JOIN mesas m ON (CAST(ca.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(ca.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE UPPER(ca.codigo) = UPPER(?) AND ca.status = 'ativo'", [codigo])).rows[0];

    if (!acesso) return res.status(401).json({ error: 'Código inválido ou já expirado.' });

    // 3. Verificação de Segurança: A mesa está realmente ocupada?
    // Isso evita que códigos de sessões anteriores permitam acesso a mesas já liberadas.
    const mesaStatus = (await query("SELECT status FROM mesas WHERE id = ?", [acesso.mesa_id])).rows[0];
    
    if (!mesaStatus || mesaStatus.status === 'livre') {
      // Se a mesa está livre, o código deve ser invalidado por segurança (Ghost Session Prevention)
      await query("UPDATE codigos_acesso SET status = 'expirado' WHERE id = ?", [acesso.id]);
      return res.status(403).json({ error: 'ESTA MESA NÃO ESTÁ ATIVA: Peça ao garçom para abrir sua mesa novamente.' });
    }

    // 4. Busca pedido_id se existir (opcional nesta fase)
    const pedidoAtivo = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status NOT IN ('entregue', 'cancelado') ORDER BY id DESC LIMIT 1", [acesso.mesa_id])).rows[0];

    // 5. Gera o token de acesso (pedido_id pode ser null se for mesa recém aberta)
    const token = jwt.sign({ 
      mesa_id: acesso.mesa_id, 
      mesa_numero: acesso.mesa_numero, 
      acesso_id: acesso.id,
      pedido_id: pedidoAtivo ? pedidoAtivo.id : null,
      role: 'cliente' 
    }, JWT_SECRET, { expiresIn: '30d' });

    res.json({ 
      success: true,
      mesa_id: acesso.mesa_id,
      mesa_numero: acesso.mesa_numero,
      pedido_id: pedidoAtivo ? pedidoAtivo.id : null,
      acesso_id: acesso.id,
      token_acesso: token
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Verifica se a sessão do cliente ainda é válida (código ainda ativo)
app.get('/api/acesso/check', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Não autorizado' });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== 'cliente' || !decoded.acesso_id) {
        return res.status(403).json({ error: 'Token inválido para esta operação' });
    }

    const acesso = (await query("SELECT status, mesa_id FROM codigos_acesso WHERE id = ?", [decoded.acesso_id])).rows[0];
    if (!acesso || acesso.status !== 'ativo') {
        return res.json({ valid: false, error: 'Acesso expirado' });
    }

    // Verifica se a mesa ainda está ativa (ocupada ou em fechamento)
    const mesa = (await query("SELECT status FROM mesas WHERE id = ?", [acesso.mesa_id])).rows[0];
    if (!mesa || mesa.status === 'livre') {
        // Se a mesa foi liberada, invalida o acesso por segurança
        await query("UPDATE codigos_acesso SET status = 'expirado' WHERE id = ?", [decoded.acesso_id]);
        return res.json({ valid: false, error: 'Mesa liberada' });
    }

    res.json({ valid: true });
  } catch (err) {
    res.status(401).json({ error: 'Sessão expirada' });
  }
});

// Cliente envia rascunho do pedido (pré-seleção)
app.post('/api/cliente/enviar-rascunho', isAuthenticated, async (req, res) => {
  const { itens } = req.body;
  if (!itens || itens.length === 0) {
    return res.status(400).json({ error: 'Carrinho vazio. Adicione pelo menos um item.' });
  }

  const mesa_id = req.user.role === 'cliente' ? req.user.mesa_id : req.body.mesa_id;
  const mesa_numero = req.user.role === 'cliente' ? req.user.mesa_numero : req.body.mesa_numero;
  try {
    // Limpeza de rascunhos expirados (> 5 min) antes de checar a trava
    if (mesa_id) {
      const cincoMinutosAtras = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const rascunhosExpirados = (await query(`
        SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho' AND created_at < ?
      `, [mesa_id, cincoMinutosAtras])).rows;
      for (const r of rascunhosExpirados) {
        console.log(`[TIMEOUT-PRE] Removendo rascunho expirado #${r.id} da mesa ${mesa_id}`);
        await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
        await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
      }
    }
    // BLOQUEIO DEFINITIVO: Verifica status real da mesa
    let mesaTipoRascunho = null;
    if (mesa_id) {
      const mesaObj = (await query("SELECT status, tipo FROM mesas WHERE id = ?", [mesa_id])).rows[0];
      mesaTipoRascunho = mesaObj?.tipo || null;
      if (mesaObj && (mesaObj.status === 'fechando' || mesaObj.status === 'aguardando_fechamento')) {
        return res.status(403).json({ 
          error: 'CONTA_SOLICITADA',
          mensagem: 'Você já solicitou o fechamento da conta para esta mesa. Se deseja pedir novos itens, por favor, chame o garçom.' 
        });
      }
    }

    // TRAVA DE SEGURANÇA BACKEND: Verifica se já existe rascunho no Banco de Dados
    const pendentes = await query(`
      SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'
    `, [mesa_id]);

    if (pendentes.rows.length > 0) {
      return res.status(403).json({ 
        error: 'PENDENTE', 
        mensagem: 'Ops! Você já enviou um pedido que está aguardando a confirmação do garçom. Por favor, aguarde ele confirmar este primeiro pedido para poder enviar novos itens. Obrigado pela paciência!' 
      });
    }

    // TRAVA DE SEGURANÇA BACKEND: Verifica se há itens pendentes de entrega (status diferente de entregue, servido, cancelado, rascunho)
    const itensPendentesEntrega = await query(`
      SELECT COUNT(pi.id) as qtd
      FROM pedido_itens pi
      JOIN pedidos p ON pi.pedido_id = p.id
      WHERE p.mesa_id = ? AND pi.status NOT IN ('entregue', 'servido', 'cancelado', 'rascunho')
    `, [mesa_id]);

    const qtdPendentesEntrega = itensPendentesEntrega.rows[0] ? (isPostgres ? Number(itensPendentesEntrega.rows[0].qtd) : Number(itensPendentesEntrega.rows[0].qtd)) : 0;
    if (qtdPendentesEntrega > 0) {
      return res.status(403).json({
        error: 'PENDENTE_ENTREGA',
        mensagem: 'Você possui itens em preparo ou aguardando entrega na cozinha. Aguarde a entrega desses itens para poder fazer um novo pedido.'
      });
    }

    // Cria um registro de pedido temporário (rascunho) no banco para bloquear novos envios
    let pedidoRascunhoId;
    const agora = new Date().toISOString();
    if (isPostgres) {
      const resR = await query('INSERT INTO pedidos (mesa_id, total, status, created_at, observacao) VALUES (?, ?, ?, ?, ?) RETURNING id', 
        [mesa_id, 0, 'rascunho', agora, 'RASCUNHO CLIENTE']);
      pedidoRascunhoId = resR.rows[0].id;
    } else {
      const resR = await query('INSERT INTO pedidos (mesa_id, total, status, created_at, observacao) VALUES (?, ?, ?, ?, ?)', 
        [mesa_id, 0, 'rascunho', agora, 'RASCUNHO CLIENTE']);
      pedidoRascunhoId = resR.lastInsertRowid;
    }

    // Insere os itens do rascunho para que o cliente possa vê-los em "Meus Pedidos"
    if (itens.length > 0) {
      const placeholders = itens.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
      const values = [];
      for (const item of itens) {
        values.push(pedidoRascunhoId, item.menu_id, item.quantidade, '', 'rascunho', agora);
      }
      await query(`INSERT INTO pedido_itens (pedido_id, menu_id, quantidade, observacao, status, created_at) VALUES ${placeholders}`, values);
    }

    const itensFormatados = itens.map(i => `${i.quantidade}x ${i.nome}`).join('\n');
    const msg = `📝 RASCUNHO RECEBIDO - MESA ${mesa_numero}\n${itensFormatados}`;

    await safePusherTrigger('garconnexpress', 'rascunho-recebido', {
      mesa_id,
      mesa_numero,
      mesa_tipo: mesaTipoRascunho,
      itens,
      pedido_id: pedidoRascunhoId,
      mensagem: msg
    });

    // Notifica via WhatsApp também
    await sendWhatsAppMessage(`📝 *RASCUNHO DE PEDIDO*\n📍 Mesa: ${mesa_numero}\n\n${itensFormatados}\n\n⚠️ _Aguardando confirmação do garçom._`).catch(e => console.error('Erro Wpp Rascunho:', e.message));

    res.json({ success: true, pedido_id: pedidoRascunhoId });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Cliente desiste e cancela o próprio rascunho pendente
app.post('/api/cliente/cancelar-rascunho', isAuthenticated, async (req, res) => {
  const mesa_id = req.user.role === 'cliente' ? req.user.mesa_id : req.body.mesa_id;
  if (!mesa_id) return res.status(400).json({ error: 'Mesa não identificada.' });

  try {
    const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesa_id])).rows;
    if (rascunhos.length === 0) {
      return res.status(403).json({ 
        error: 'PEDIDO_JA_ACEITO',
        mensagem: 'O garçom já aceitou o seu pedido! Não é mais possível cancelá-lo.' 
      });
    }
    for (const r of rascunhos) {
      await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
      await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
    }
    
    // Notifica os garçons via Pusher para limpar o rascunho da tela
    safePusherTrigger('garconnexpress', 'rascunho-cancelado', { mesa_id }).catch(console.error);
    
    res.json({ success: true, mensagem: 'Rascunho cancelado com sucesso.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Garçom aceita o rascunho recebido (limpa rascunho do BD e notifica cliente)
app.post('/api/pedidos/aceitar-rascunho', isAuthenticated, async (req, res) => {
  const { mesa_id } = req.body;
  if (!mesa_id) return res.status(400).json({ error: 'Mesa não identificada.' });

  try {
    const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesa_id])).rows;
    for (const r of rascunhos) {
      await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
      await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
    }
    
    // Notifica o cliente que o rascunho foi aceito pelo garçom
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

// Garçom rejeita/recusa o rascunho recebido
app.post('/api/pedidos/rejeitar-rascunho', isAuthenticated, async (req, res) => {
  const { mesa_id } = req.body;
  if (!mesa_id) return res.status(400).json({ error: 'Mesa não identificada.' });

  try {
    const rascunhos = (await query("SELECT id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho'", [mesa_id])).rows;
    for (const r of rascunhos) {
      await query("DELETE FROM pedido_itens WHERE pedido_id = ?", [r.id]);
      await query("DELETE FROM pedidos WHERE id = ?", [r.id]);
    }
    
    // Notifica o cliente que o rascunho foi recusado/processado com falha
    safePusherTrigger('garconnexpress', `rascunho-processado-mesa-${mesa_id}`, {
      success: false,
      rejeitado: true,
      mensagem: "Seu rascunho foi recusado pelo garçom."
    }).catch(console.error);

    // Notifica os outros garçons para limpar a tela
    safePusherTrigger('garconnexpress', 'rascunho-cancelado', { mesa_id }).catch(console.error);

    res.json({ success: true, mensagem: 'Rascunho recusado com sucesso.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Busca os dados e itens do rascunho de uma mesa
app.get('/api/pedidos/rascunho/mesa/:mesaId', isAuthenticated, async (req, res) => {
  const mesaId = req.params.mesaId;
  try {
    const rascunho = (await query("SELECT id, mesa_id FROM pedidos WHERE mesa_id = ? AND status = 'rascunho' LIMIT 1", [mesaId])).rows[0];
    if (!rascunho) return res.status(404).json({ error: 'Nenhum rascunho encontrado para esta mesa.' });
    
    const itens = (await query(`
      SELECT pi.quantidade, m.id as menu_id, m.nome
      FROM pedido_itens pi
      JOIN menu m ON pi.menu_id = m.id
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

app.get('/api/whatsapp-status', isAuthenticated, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  try {
    const configRes = await query("SELECT valor FROM sistema_config WHERE chave = 'whatsapp_enabled'");
    const isEnabled = configRes.rows && configRes.rows.length > 0 ? configRes.rows[0].valor === 'true' : true;

    // Só mostra o número para admins
    let numbersDisplay = 'Configurado';
    if (req.user && req.user.role === 'admin') {
      const configNums = await query("SELECT valor FROM sistema_config WHERE chave = 'whatsapp_notify_numbers'");
      if (configNums.rows && configNums.rows.length > 0 && configNums.rows[0].valor) {
        numbersDisplay = configNums.rows[0].valor;
      } else if (process.env.WHATSAPP_NOTIFY_NUMBER) {
        numbersDisplay = process.env.WHATSAPP_NOTIFY_NUMBER;
      } else {
        numbersDisplay = 'Não configurado';
      }
    }

    let currentRealStatus = whatsappRealStatus;
    let isSocketConnected = whatsappSocket ? whatsappSocket.connected : false;
    
    // Tenta buscar o status síncrono diretamente da API do robô para evitar falso-desconectado em cold-starts do Vercel
    if (botUrlFinal) {
      try {
        const fetchStatusUrl = botUrlFinal.endsWith('/') ? `${botUrlFinal}status` : `${botUrlFinal}/status`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2000);
        const syncRes = await fetch(fetchStatusUrl, { signal: controller.signal });
        clearTimeout(timeoutId);
        
        if (syncRes.ok) {
          const syncData = await syncRes.json();
          if (syncData && syncData.status) {
            currentRealStatus = syncData.status;
            isSocketConnected = true;
          }
        }
      } catch (err) {
        console.warn('⚠️ Falha ao buscar status síncrono do robô, usando fallback de memória:', err.message);
      }
    }

    res.json({
      configured: !!botUrlFinal,
      connected: isSocketConnected,
      realStatus: currentRealStatus,
      enabled: isEnabled,
      number: numbersDisplay,
      // botUrl só retorna para admins (com o token anexado)
      ...(req.user && req.user.role === 'admin' ? { 
        botUrl: botUrlFinal ? `${botUrlFinal}${botUrlFinal.includes('?') ? '&' : '?'}token=${BOT_SECRET}` : '' 
      } : {})
    });
  } catch (error) {
    console.error('❌ Erro ao buscar status do WhatsApp:', error.message);
    res.json({
      configured: !!botUrlFinal,
      connected: false,
      enabled: false,
      number: 'Erro ao carregar',
      error: error.message
    });
  }
});

app.post('/api/whatsapp-toggle', isAdmin, async (req, res) => {
  const { enabled } = req.body;
  try {
    await query("UPDATE sistema_config SET valor = ? WHERE chave = 'whatsapp_enabled'", [enabled ? 'true' : 'false']);
    res.json({ success: true, enabled });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/whatsapp-number', isAdmin, async (req, res) => {
  const { number } = req.body;
  try {
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('whatsapp_notify_numbers', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [number]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('whatsapp_notify_numbers', ?)", [number]);
    }

    if (whatsappSocket && whatsappSocket.connected && number) {
      let webVersion = '4.0.0';
      try {
        const vRow = (await query("SELECT valor FROM sistema_config WHERE chave = 'config_web_version'")).rows[0];
        if (vRow && vRow.valor) webVersion = vRow.valor;
      } catch(e) {}
      const numbersList = number.split(',').map(n => n.trim().replace(/\D/g, '') + '@s.whatsapp.net');
      numbersList.forEach(jid => {
        whatsappSocket.emit('rename_chat', { jid, name: `Notificação Painel - V.${webVersion}` });
      });
    }

    res.json({ success: true, number });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/config/categorias-cozinha', async (req, res) => {
  try {
    const config = await query("SELECT valor FROM sistema_config WHERE chave = 'categorias_cozinha'");
    if (config.rows && config.rows[0] && config.rows[0].valor !== null) {
      res.json(JSON.parse(config.rows[0].valor));
    } else {
      res.json(null);
    }
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/config/categorias-cozinha', isAdmin, async (req, res) => {
  const { categorias } = req.body;
  try {
    const valor = JSON.stringify(categorias);
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('categorias_cozinha', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('categorias_cozinha', ?)", [valor]);
    }
    
    // SINCRONIZAÇÃO COMPLETA: 
    // Define todos os itens como NULL para que passem a seguir a nova regra de categorias global.
    // Isso garante que o "Salvar" da configuração realmente aplique a mudança em todo o cardápio.
    // Marcações manuais anteriores serão resetadas para seguir a nova configuração global.
    await query(`UPDATE menu SET enviar_cozinha = NULL`);

    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/api/config/categorias-churrasco', async (req, res) => {
  try {
    const config = await query("SELECT valor FROM sistema_config WHERE chave = 'categorias_churrasco'");
    if (config.rows && config.rows[0] && config.rows[0].valor !== null) {
      res.json(JSON.parse(config.rows[0].valor));
    } else {
      res.json(null);
    }
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/config/categorias-churrasco', isAdmin, async (req, res) => {
  const { categorias } = req.body;
  try {
    const valor = JSON.stringify(categorias);
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('categorias_churrasco', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('categorias_churrasco', ?)", [valor]);
    }

    // SINCRONIZAÇÃO COMPLETA:
    // Define todos os itens como NULL para que passem a seguir a nova regra de categorias do churrasqueiro.
    await query("UPDATE menu SET enviar_churrasco = NULL");

    await safePusherTrigger('garconnexpress', 'menu-atualizado', {});
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/api/config/versao-app', ensureDbInitialized, async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  try {
    const configRows = (await query("SELECT chave, valor FROM sistema_config WHERE chave IN (" +
      "'config_web_version', " +
      "'config_garcom_apk_version', 'config_garcom_apk_url', " +
      "'config_cozinha_apk_version', 'config_cozinha_apk_url', " +
      "'config_motoboy_apk_version', 'config_motoboy_apk_url', " +
      "'config_churrasqueiro_apk_version', 'config_churrasqueiro_apk_url'" +
      ")")).rows;
    const configMap = {};
    for (const r of configRows) {
      configMap[r.chave] = r.valor;
    }
    const rawWeb = configMap['config_web_version'];
    const web_version = (rawWeb && rawWeb !== '1.0.0' && rawWeb !== '1.3.1' && rawWeb !== '5.0.5') ? rawWeb : '4.0.0';
    const ua = req.headers['user-agent'] || '';
    const isIos = /iPhone|iPad|iPod|iOS/i.test(ua);
    res.json({
      success: true,
      web_version,
      garcom_apk_version: isIos ? null : (configMap['config_garcom_apk_version'] || '2.0.0'),
      garcom_apk_url: isIos ? null : (configMap['config_garcom_apk_url'] || '/garcom-v1.1.0-portrait.apk'),
      cozinha_apk_version: isIos ? null : (configMap['config_cozinha_apk_version'] || '2.0.0'),
      cozinha_apk_url: isIos ? null : (configMap['config_cozinha_apk_url'] || '/cozinha-v1.1.0-portrait.apk'),
      motoboy_apk_version: isIos ? null : (configMap['config_motoboy_apk_version'] || '2.0.0'),
      motoboy_apk_url: isIos ? null : (configMap['config_motoboy_apk_url'] || '/motoboy-v2.0.0-portrait.apk'),
      churrasqueiro_apk_version: isIos ? null : (configMap['config_churrasqueiro_apk_version'] || '1.0.0'),
      churrasqueiro_apk_url: isIos ? null : (configMap['config_churrasqueiro_apk_url'] || '/churrasqueiro-final.apk')
    });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/config/versao-app', ensureDbInitialized, isAdmin, async (req, res) => {
  const {
    web_version,
    garcom_apk_version, garcom_apk_url,
    cozinha_apk_version, cozinha_apk_url,
    motoboy_apk_version, motoboy_apk_url,
    churrasqueiro_apk_version, churrasqueiro_apk_url
  } = req.body;
  try {
    const configs = [
      { chave: 'config_web_version', valor: web_version || '4.0.0' },
      { chave: 'config_garcom_apk_version', valor: garcom_apk_version || '2.0.0' },
      { chave: 'config_garcom_apk_url', valor: garcom_apk_url || '/garcom-v1.1.0-portrait.apk' },
      { chave: 'config_cozinha_apk_version', valor: cozinha_apk_version || '2.0.0' },
      { chave: 'config_cozinha_apk_url', valor: cozinha_apk_url || '/cozinha-v1.1.0-portrait.apk' },
      { chave: 'config_motoboy_apk_version', valor: motoboy_apk_version || '2.0.0' },
      { chave: 'config_motoboy_apk_url', valor: motoboy_apk_url || '/motoboy-v2.0.0-portrait.apk' },
      { chave: 'config_churrasqueiro_apk_version', valor: churrasqueiro_apk_version || '1.0.0' },
      { chave: 'config_churrasqueiro_apk_url', valor: churrasqueiro_apk_url || '/churrasqueiro-final.apk' }
    ];
    for (const cfg of configs) {
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [cfg.chave, cfg.valor]);
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [cfg.chave, cfg.valor]);
      }
    }
    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'versao-app-atualizada', {
        web_version: web_version || '4.0.0',
        garcom_apk_version: garcom_apk_version || '2.0.0',
        garcom_apk_url: garcom_apk_url || '/garcom-v1.1.0-portrait.apk',
        cozinha_apk_version: cozinha_apk_version || '2.0.0',
        cozinha_apk_url: cozinha_apk_url || '/cozinha-v1.1.0-portrait.apk',
        motoboy_apk_version: motoboy_apk_version || '2.0.0',
        motoboy_apk_url: motoboy_apk_url || '/motoboy-v2.0.0-portrait.apk',
        churrasqueiro_apk_version: churrasqueiro_apk_version || '1.0.0',
        churrasqueiro_apk_url: churrasqueiro_apk_url || '/churrasqueiro-final.apk'
      });
    }
    if (whatsappSocket && whatsappSocket.connected && web_version) {
      try {
        const configNums = await query("SELECT valor FROM sistema_config WHERE chave = 'whatsapp_notify_numbers'");
        if (configNums.rows && configNums.rows[0]?.valor) {
          const numbersList = configNums.rows[0].valor.split(',').map(n => n.trim().replace(/\D/g, '') + '@s.whatsapp.net');
          numbersList.forEach(jid => {
            whatsappSocket.emit('rename_chat', { jid, name: `Notificação Painel - V.${web_version}` });
          });
        }
      } catch(e) {}
    }
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/config/upload-apk', express.raw({ type: 'application/octet-stream', limit: '150mb' }), ensureDbInitialized, isAdmin, async (req, res) => {
  const path = require('path');
  const filename = path.basename(req.query.filename || '');
  if (!filename || !filename.endsWith('.apk')) {
    return res.status(400).json({ success: false, error: 'Arquivo inválido ou nome ausente.' });
  }
  try {
    const fs = require('fs');
    let filePath = path.join(__dirname, filename);
    
    try {
      // 1. Tenta gravar localmente primeiro (VPS ou Dev)
      fs.writeFileSync(filePath, req.body);
      console.log(`✅ Novo APK gravado com sucesso no disco local: ${filePath}`);
    } catch (writeErr) {
      // 2. Fallback para /tmp (Vercel Serverless Read-Only filesystem)
      if (writeErr.code === 'EROFS' || writeErr.message.includes('read-only')) {
        filePath = path.join('/tmp', filename);
        fs.writeFileSync(filePath, req.body);
        console.log(`✅ Novo APK gravado com sucesso no diretório temporário /tmp: ${filePath}`);
      } else {
        throw writeErr;
      }
    }

    res.json({
      success: true,
      url: `/${filename}`
    });
  } catch (error) {
    console.error('❌ Erro no upload do APK:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});



app.get('/api/config/som-global', ensureDbInitialized, async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  try {
    const configRows = (await query("SELECT chave, valor FROM sistema_config WHERE chave IN ('config_som_garcom', 'config_som_cozinha', 'config_som_admin', 'config_som_motoboy', 'config_som_churrasco', 'config_som_whatsapp')")).rows;
    const configMap = {};
    for (const r of configRows) {
      configMap[r.chave] = r.valor;
    }
    res.json({
      success: true,
      somGarcom: configMap['config_som_garcom'] || 'campainha_classica',
      somCozinha: configMap['config_som_cozinha'] || 'sino_moderno',
      somAdmin: configMap['config_som_admin'] || 'alerta_digital',
      somMotoboy: configMap['config_som_motoboy'] || 'campainha_classica',
      somChurrasco: configMap['config_som_churrasco'] || 'sino_moderno',
      somWhatsapp: configMap['config_som_whatsapp'] || 'campainha_classica'
    });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/api/config/som-global', ensureDbInitialized, isAdmin, async (req, res) => {
  const { somGarcom, somCozinha, somAdmin, somMotoboy, somChurrasco, somWhatsapp } = req.body;
  try {
    const configs = [
      { chave: 'config_som_garcom', valor: somGarcom || 'campainha_classica' },
      { chave: 'config_som_cozinha', valor: somCozinha || 'sino_moderno' },
      { chave: 'config_som_admin', valor: somAdmin || 'alerta_digital' },
      { chave: 'config_som_motoboy', valor: somMotoboy || 'campainha_classica' },
      { chave: 'config_som_churrasco', valor: somChurrasco || 'sino_moderno' },
      { chave: 'config_som_whatsapp', valor: somWhatsapp || 'campainha_classica' }
    ];
    for (const cfg of configs) {
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [cfg.chave, cfg.valor]);
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [cfg.chave, cfg.valor]);
      }
    }
    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'som-global-atualizado', {
        somGarcom: somGarcom || 'campainha_classica',
        somCozinha: somCozinha || 'sino_moderno',
        somAdmin: somAdmin || 'alerta_digital',
        somMotoboy: somMotoboy || 'campainha_classica',
        somChurrasco: somChurrasco || 'sino_moderno',
        somWhatsapp: somWhatsapp || 'campainha_classica'
      });
    }
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// ─── ROTAS FCM (BLINDADAS PARA VERCEL) ───────────────────────────────────────

const FCM_DEFAULTS = [
  { evento: 'novo-pedido', tituloPadrao: 'GarçomExpress', corpoPadrao: '{mesa} (#{pedido_id}) • {itens}', destinatario: 'garcom, cozinha, churrasqueiro', variaveis: ['mesa', 'itens', 'pedido_id'] },
  { evento: 'item-adicionado', tituloPadrao: 'GarçomExpress', corpoPadrao: '➕ Novos itens adicionados no pedido #{pedido_id} ({mesa})!', destinatario: 'garcom, cozinha, churrasqueiro', variaveis: ['mesa', 'item', 'qtd', 'pedido_id'] },
  { evento: 'pedido-cancelado', tituloPadrao: 'CozinhaExpress', corpoPadrao: '❌ Atenção: O pedido #{pedido_id} ({mesa}) foi cancelado!', destinatario: 'cozinha, churrasqueiro', variaveis: ['mesa', 'item', 'pedido_id'] },
  { evento: 'chamado-garcom', tituloPadrao: 'GarçomExpress', corpoPadrao: '🛎️ Chamado de atendimento na {mesa}! Atenda o cliente.', destinatario: 'garcom', variaveis: ['mesa'] },
  { evento: 'pedido-pronto', tituloPadrao: 'GarçomExpress', corpoPadrao: '🍳 O pedido #{pedido_id} ({mesa}) está pronto para servir!', destinatario: 'garcom', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-churrasco-pronto', tituloPadrao: 'GarçomExpress', corpoPadrao: '🍢 O churrasco do pedido #{pedido_id} ({mesa}) está pronto!', destinatario: 'garcom', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'solicitacao-fechamento-cliente', tituloPadrao: 'GarçomExpress', corpoPadrao: '💰 A {mesa} solicitou o fechamento da conta do pedido #{pedido_id}.', destinatario: 'garcom', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'status-caixa-atualizado', tituloPadrao: '💰 CAIXA', corpoPadrao: '{status}', destinatario: 'todos', variaveis: ['status'] },
  { evento: 'rascunho-recebido', tituloPadrao: 'GarçomExpress', corpoPadrao: '📝 Novo rascunho de pedido #{pedido_id} pendente na {mesa}.', destinatario: 'garcom', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'mesa-liberada', tituloPadrao: 'GarçomExpress', corpoPadrao: '🔓 Mesa {mesa} foi liberada com sucesso!', destinatario: 'garcom', variaveis: ['mesa'] },
  { evento: 'saiu-entrega', tituloPadrao: 'Delivery Express', corpoPadrao: '🛵 O pedido #{pedido_id} ({mesa}) saiu para entrega!', destinatario: 'motoboy', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-entregue', tituloPadrao: 'Delivery Express', corpoPadrao: '✅ O pedido #{pedido_id} ({mesa}) foi entregue com sucesso!', destinatario: 'motoboy', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-servido', tituloPadrao: 'GarçomExpress', corpoPadrao: '🍽️ O pedido #{pedido_id} ({mesa}) foi servido/entregue!', destinatario: 'garcom', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'fechamento-atrasado', tituloPadrao: '⚠️ CAIXA: FECHAMENTO ATRASADO!', corpoPadrao: 'O fechamento da {mesa} foi solicitado pelo cliente há mais de 5 minutos e ainda não foi concluído!', destinatario: 'garcom', variaveis: ['mesa'] },
  { evento: 'aguardando-cliente-atrasado', tituloPadrao: '⚠️ CAIXA: AGUARDANDO CLIENTE!', corpoPadrao: 'A {mesa} está aguardando o pagamento do cliente há mais de 5 minutos e ainda não foi concluída!', destinatario: 'garcom', variaveis: ['mesa'] },
  { evento: 'aguardando-cliente-registro-atrasado', tituloPadrao: '🛎️ MESA AGUARDANDO CLIENTE', corpoPadrao: 'A {mesa} está com o código de acesso ativo há mais de 5 minutos e nenhum pedido foi enviado ainda.', destinatario: 'garcom', variaveis: ['mesa'] },
  { evento: 'pedido-atrasado-garcom', tituloPadrao: '🔥 GARÇOM: PEDIDO ATRASADO!', corpoPadrao: 'O pedido da {mesa} (#{pedido_id}) está parado há mais de 10 minutos!', destinatario: 'garcom', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-atrasado-cozinha', tituloPadrao: '🔥 COZINHA: PEDIDO ATRASADO!', corpoPadrao: 'O pedido #{pedido_id} ({mesa}) está aguardando há mais de 20 minutos!', destinatario: 'cozinha', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-atrasado-churrasco', tituloPadrao: '🔥 CHURRASCO: PEDIDO ATRASADO!', corpoPadrao: 'O pedido #{pedido_id} ({mesa}) do churrasco está aguardando há mais de 25 minutos!', destinatario: 'churrasqueiro', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-atrasado-motoboy', tituloPadrao: '🔥 MOTOBOY: ENTREGA ATRASADA!', corpoPadrao: 'O pedido de entrega #{pedido_id} está parado há mais de 10 minutos!', destinatario: 'motoboy', variaveis: ['pedido_id'] },
  { evento: 'estoque-baixo', tituloPadrao: '⚠️ ESTOQUE BAIXO', corpoPadrao: 'Alerta de estoque baixo para {item}: restam apenas {qtd} un.!', destinatario: 'garcom, cozinha, churrasqueiro', variaveis: ['item', 'qtd'] }
];

app.get('/api/debug-fcm', isAdmin, async (req, res) => {
  try {
    const initializedApps = admin.apps.map(a => ({
      name: a.name || 'default',
      options: a.options ? {
        projectId: a.options.projectId || 'N/A'
      } : null
    }));

    const getProjId = (envVar) => {
      try {
        if (!process.env[envVar]) return 'NOT SET';
        const parsed = JSON.parse(process.env[envVar]);
        return parsed.project_id || 'NO_PROJECT_ID_FIELD';
      } catch (e) {
        return 'PARSE_ERROR: ' + e.message;
      }
    };

    const envKeys = {
      FIREBASE_SERVICE_ACCOUNT: !!process.env.FIREBASE_SERVICE_ACCOUNT,
      FIREBASE_SERVICE_ACCOUNT_MOTOBOY: !!process.env.FIREBASE_SERVICE_ACCOUNT_MOTOBOY,
      FIREBASE_SERVICE_ACCOUNT_COZINHA: !!process.env.FIREBASE_SERVICE_ACCOUNT_COZINHA,
      FIREBASE_SERVICE_ACCOUNT_CHURRASQUEIRO: !!process.env.FIREBASE_SERVICE_ACCOUNT_CHURRASQUEIRO
    };

    const parsedProjectIds = {
      garcom: getProjId('FIREBASE_SERVICE_ACCOUNT'),
      motoboy: getProjId('FIREBASE_SERVICE_ACCOUNT_MOTOBOY'),
      cozinha: getProjId('FIREBASE_SERVICE_ACCOUNT_COZINHA'),
      churrasqueiro: getProjId('FIREBASE_SERVICE_ACCOUNT_CHURRASQUEIRO')
    };

    let localFiles = {
      garcom: false,
      motoboy: false,
      cozinha: false,
      churrasqueiro: false
    };

    const fs = require('fs');
    if (fs.existsSync('./firebase-adminsdk.json')) localFiles.garcom = true;
    if (fs.existsSync('./firebase-adminsdk-motoboy.json')) localFiles.motoboy = true;
    if (fs.existsSync('./firebase-adminsdk-cozinha.json')) localFiles.cozinha = true;
    if (fs.existsSync('./firebase-adminsdk-churrasqueiro.json')) localFiles.churrasqueiro = true;

    // Busca configurações de som no banco
    const dbConfigs = {};
    try {
      const result = await query("SELECT chave, valor FROM sistema_config WHERE chave IN ('config_som_motoboy', 'config_som_garcom', 'config_som_cozinha', 'config_som_churrasco')");
      for (const row of result.rows) {
        dbConfigs[row.chave] = row.valor;
      }
    } catch (e) {
      dbConfigs.error = e.message;
    }

    // Busca subscriptions de push
    const subscriptions = {};
    try {
      const result = await query("SELECT id, garcom_id, app_type, is_native, pausado, length(endpoint) as token_len FROM push_subscriptions ORDER BY id DESC");
      subscriptions.rows = result.rows;
      subscriptions.count = result.rows.length;
    } catch (e) {
      subscriptions.error = e.message;
    }

    res.json({
      success: true,
      initializedApps,
      envKeys,
      parsedProjectIds,
      dbConfigs,
      subscriptions,
      localFiles
    });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.get('/api/fcm/teste-cozinha', isAdmin, async (req, res) => {
  try {
    const configRes = await query("SELECT chave, valor FROM sistema_config WHERE chave LIKE 'config_som_%'");
    const configMap = {};
    configRes.rows.forEach(row => { configMap[row.chave] = row.valor; });

    const activeSound = configMap['config_som_cozinha'] || 'sino_cristal';
    const channelName = 'cozinha_canal_' + activeSound;
    const fcmSoundFile = activeSound === 'original' ? 'notificacao' : activeSound;

    const subs = (await query("SELECT * FROM push_subscriptions WHERE app_type = 'cozinha'")).rows;
    if (subs.length === 0) {
      return res.json({ success: false, error: 'Nenhum token FCM registrado para app_type = cozinha' });
    }

    let firebaseApp = null;
    if (admin.apps.find(a => a.name === 'cozinha')) {
      firebaseApp = admin.app('cozinha');
    } else {
      return res.json({ success: false, error: 'Firebase Admin (Cozinha) não está inicializado' });
    }

    const results = [];
    for (const sub of subs) {
      const message = {
        notification: {
          title: '🍳 TESTE FCM COZINHA',
          body: `Notificação de teste! Som: ${activeSound} (Canal: ${channelName})`
        },
        data: {
          event: 'teste-fcm-cozinha',
          sound: fcmSoundFile,
          pedido_id: '9999'
        },
        android: {
          priority: 'high',
          notification: {
            channelId: channelName,
            sound: fcmSoundFile,
            notificationPriority: 'PRIORITY_MAX',
            icon: 'ic_stat_notification',
            color: '#e74c3c',
            defaultVibrateTimings: true,
            defaultLightSettings: true
          }
        },
        token: sub.endpoint
      };

      try {
        const response = await firebaseApp.messaging().send(message);
        results.push({ id: sub.id, endpoint_preview: sub.endpoint.substring(0, 30) + '...', success: true, response });
      } catch (err) {
        results.push({ id: sub.id, endpoint_preview: sub.endpoint.substring(0, 30) + '...', success: false, error: err.message, code: err.code });
      }
    }

    res.json({
      success: true,
      activeSound,
      channelName,
      tokens_encontrados: subs.length,
      results
    });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.get('/api/fcm/teste-motoboy-som', isAdmin, async (req, res) => {
  try {
    const configRes = await query("SELECT chave, valor FROM sistema_config");
    const configMap = {};
    configRes.rows.forEach(row => {
      configMap[row.chave] = row.valor;
    });

    const activeSound = configMap['config_som_motoboy'] || 'campainha_classica';
    const channelName = 'motoboy_canal_' + activeSound + '';

    let fcmSoundFile = activeSound;
    if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

    const androidNotification = { 
      channelId: channelName, 
      defaultSound: activeSound === 'original',
      notificationPriority: 'PRIORITY_MAX'
    };
    if (activeSound !== 'mudo') {
      androidNotification.sound = fcmSoundFile;
    }

    const messagePayload = { 
      notification: { 
        title: "🚨 TESTE DE SOM MOTOBOY", 
        body: `Som configurado: ${activeSound} (Canal: ${channelName})` 
      }, 
      data: { 
        event: 'teste-fcm', 
        sound: activeSound !== 'mudo' ? fcmSoundFile : '' 
      }, 
      android: { 
        priority: 'high', 
        notification: androidNotification 
      },
      apns: {
        payload: {
          aps: {
            sound: activeSound !== 'mudo' ? (activeSound === 'original' ? 'notificacao.caf' : activeSound + '.caf') : '',
            badge: 1
          }
        }
      }
    };

    const subs = (await query("SELECT * FROM push_subscriptions WHERE app_type = 'motoboy'")).rows;
    const results = [];

    let firebaseApp = admin;
    if (admin.apps.find(a => a.name === 'motoboy')) {
      firebaseApp = admin.app('motoboy');
    }

    for (const sub of subs) {
      const message = {
        ...messagePayload,
        token: sub.endpoint
      };

      try {
        const response = await firebaseApp.messaging().send(message);
        results.push({ id: sub.id, success: true, response });
      } catch (err) {
        results.push({ id: sub.id, success: false, error: err.message, code: err.code });
      }
    }

    res.json({
      success: true,
      activeSound,
      channelName,
      messagePayload,
      results
    });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/api/fcm-config/listar', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const configData = (await query("SELECT chave, valor FROM sistema_config WHERE chave LIKE 'fcm_%'")).rows;
    const configMap = {};
    for (const r of configData) configMap[r.chave] = r.valor;

    const sistema = FCM_DEFAULTS.map(d => ({
      ...d,
      titulo: configMap[`fcm_title_${d.evento}`] || null,
      corpo: configMap[`fcm_body_${d.evento}`] || null,
      som: configMap[`fcm_sound_${d.evento}`] !== 'false'
    }));

    const customizados = configMap['fcm_custom_events'] ? JSON.parse(configMap['fcm_custom_events']) : [];
    res.json({ success: true, sistema, customizados });
  } catch (error) { 
    res.json({ success: false, error: 'Falha ao buscar dados no banco', detalhes: error.message }); 
  }
});

app.post('/api/fcm-config/salvar-sistema', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { templates } = req.body;
    if (!templates || !Array.isArray(templates)) return res.json({ success: false, error: 'Templates inválidos' });
    
    for (const t of templates) {
      if (t.restaurar) {
        await query("DELETE FROM sistema_config WHERE chave = $1 OR chave = $2 OR chave = $3", [`fcm_title_${t.evento}`, `fcm_body_${t.evento}`, `fcm_sound_${t.evento}`]);
      } else {
        const soundVal = t.som !== false ? 'true' : 'false';
        if (isPostgres) {
          await query("INSERT INTO sistema_config (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [`fcm_title_${t.evento}`, t.titulo]);
          await query("INSERT INTO sistema_config (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [`fcm_body_${t.evento}`, t.corpo]);
          await query("INSERT INTO sistema_config (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [`fcm_sound_${t.evento}`, soundVal]);
        } else {
          await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [`fcm_title_${t.evento}`, t.titulo]);
          await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [`fcm_body_${t.evento}`, t.corpo]);
          await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [`fcm_sound_${t.evento}`, soundVal]);
        }
      }
    }
    res.json({ success: true });
  } catch (error) { 
    res.json({ success: false, error: 'Erro ao salvar configurações do sistema', detalhes: error.message }); 
  }
});

app.post('/api/fcm-config/salvar-custom', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { id, nome, titulo, corpo, destinatario, ativo, deletar, agendadoPara, recorrente, frequencia, diasSemana } = req.body;
    const r = (await query("SELECT valor FROM sistema_config WHERE chave = 'fcm_custom_events'")).rows;
    let lista = r && r[0] && r[0].valor ? JSON.parse(r[0].valor) : [];
    
    if (deletar) {
      lista = lista.filter(e => e.id !== id);
    } else {
      if (!nome || !titulo || !corpo) return res.json({ success: false, error: 'Preencha nome, título e corpo' });
      const eventId = id || Date.now().toString(36);
      const idx = lista.findIndex(e => e.id === eventId);
      
      const evento = { 
        id: eventId, 
        nome, 
        titulo, 
        corpo, 
        destinatario: destinatario || 'garcom', 
        ativo: ativo !== false, 
        criadoEm: idx >= 0 ? lista[idx].criadoEm : new Date().toISOString(),
        agendadoPara: agendadoPara || null,
        recorrente: recorrente === true || recorrente === 'true',
        frequencia: frequencia || 'diaria',
        diasSemana: Array.isArray(diasSemana) ? diasSemana : [],
        ultimoDisparo: idx >= 0 ? (lista[idx].ultimoDisparo || null) : null
      };

      if (idx >= 0) {
        const anterior = lista[idx];
        if (anterior.agendadoPara !== agendadoPara || anterior.recorrente !== recorrente || JSON.stringify(anterior.diasSemana) !== JSON.stringify(diasSemana)) {
          evento.enviado = false;
          evento.disparadoEm = null;
          evento.alcanceTotal = null;
          evento.ultimoDisparo = null;
        } else {
          evento.enviado = anterior.enviado;
          evento.disparadoEm = anterior.disparadoEm;
          evento.alcanceTotal = anterior.alcanceTotal;
          evento.ultimoDisparo = anterior.ultimoDisparo || null;
        }
        lista[idx] = evento;
      } else {
        lista.push(evento);
      }
    }

    const valor = JSON.stringify(lista);
    if (isPostgres) {
      await query("INSERT INTO sistema_config (chave, valor) VALUES ('fcm_custom_events', $1) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
    } else {
      await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('fcm_custom_events', ?)", [valor]);
    }
    res.json({ success: true });
  } catch (error) { 
    res.json({ success: false, error: 'Erro ao gerenciar evento customizado', detalhes: error.message }); 
  }
});

app.post('/api/fcm-config/testar', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { titulo, corpo, destinatario } = req.body;
    if (!titulo || !corpo || !destinatario) return res.json({ success: false, error: 'Campos em branco para teste' });
    
    const configRes = await query("SELECT chave, valor FROM sistema_config");
    const configMap = {};
    configRes.rows.forEach(row => {
      configMap[row.chave] = row.valor;
    });

    let subs = [];
    const destClean = (destinatario || 'todos').trim();
    if (destClean === 'todos') {
      subs = await fetchPushSubscriptionsWithStatus(query);
    } else if (destClean.includes(',')) {
      const targets = destClean.split(',').map(t => t.trim()).filter(Boolean);
      subs = await fetchPushSubscriptionsWithStatus(query, targets);
    } else {
      subs = await fetchPushSubscriptionsWithStatus(query, destClean);
    }

    let enviados = 0;
    const sentEndpoints = new Set();
    
    for (const sub of subs) {
      if (!isPushSubscriptionElegivel(sub)) continue;
      if (sentEndpoints.has(sub.endpoint)) {
        console.log(`⚠️ Ignorando token duplicado no envio de teste: ${sub.endpoint}`);
        continue;
      }
      sentEndpoints.add(sub.endpoint);

      const isNativeSub = sub.is_native === 1 || sub.is_native === true || (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
      if (isNativeSub && admin.apps.length > 0) {
        const appType = sub.app_type || destClean;
        let activeSound = 'notificacao';
        let channelName = 'pedidos';
        if (appType === 'garcom') {
          activeSound = configMap['config_som_garcom'] || 'campainha_classica';
          channelName = 'garcom_canal_' + activeSound + '';
        } else if (appType === 'cozinha') {
          activeSound = configMap['config_som_cozinha'] || 'sino_moderno';
          channelName = 'cozinha_canal_' + activeSound + '';
        } else if (appType === 'motoboy') {
          activeSound = configMap['config_som_motoboy'] || 'campainha_classica';
          channelName = 'motoboy_canal_' + activeSound + '';
        } else if (appType === 'churrasqueiro') {
          activeSound = configMap['config_som_churrasco'] || 'sino_moderno';
          channelName = 'churrasqueiro_canal_' + activeSound + '';
        }

        let fcmSoundFile = activeSound;
        if (fcmSoundFile === 'original') fcmSoundFile = 'notificacao';

        let androidNotification = { 
          channelId: channelName, 
          defaultSound: activeSound === 'original',
          notificationPriority: 'PRIORITY_MAX'
        };
        if (activeSound !== 'mudo') {
          androidNotification.sound = fcmSoundFile;
        }

        const message = { 
          notification: { title: titulo, body: corpo }, 
          data: { event: 'teste-fcm', sound: activeSound !== 'mudo' ? fcmSoundFile : '' }, 
          android: { 
            priority: 'high', 
            notification: androidNotification 
          },
          apns: {
            payload: {
              aps: {
                sound: activeSound !== 'mudo' ? (activeSound === 'original' ? 'notificacao.caf' : activeSound + '.caf') : '',
                badge: 1
              }
            }
          },
          token: sub.endpoint 
        };
        let firebaseApp = admin;
        if (appType === 'motoboy' && admin.apps.find(a => a.name === 'motoboy')) firebaseApp = admin.app('motoboy');
        else if (appType === 'cozinha' && admin.apps.find(a => a.name === 'cozinha')) firebaseApp = admin.app('cozinha');
        else if (appType === 'churrasqueiro' && admin.apps.find(a => a.name === 'churrasqueiro')) firebaseApp = admin.app('churrasqueiro');
        
        await firebaseApp.messaging().send(message)
          .then(() => { enviados++; })
          .catch(async (err) => {
            console.error('FCM Erro:', err.message);
            if (err.code === 'messaging/invalid-registration-token' || err.code === 'messaging/registration-token-not-registered' || err.message.includes('Requested entity was not found')) {
              console.log('🗑️ Removendo token FCM inativo:', sub.endpoint);
              await query("DELETE FROM push_subscriptions WHERE id = ?", [sub.id]);
            }
          });
      }
    }
    res.json({ success: true, enviados, total: sentEndpoints.size });
  } catch (error) { 
    res.json({ success: false, error: 'Falha no disparo do teste', detalhes: error.message }); 
  }
});


// --- CONFIGURAÇÃO DE TOASTS/POPUPS DO APLICATIVO ---
const TOAST_DEFAULTS = [
  { evento: 'novo-pedido', textoPadrao: '{mesa} • {itens}', label: 'Novo Pedido', tipo: 'info', variaveis: ['mesa', 'cliente', 'itens', 'pedido_id'] },
  { evento: 'chamado-garcom', textoPadrao: '🛎️ Chamado de atendimento na {mesa}! Atenda o cliente.', label: 'Chamado de Garçom', tipo: 'erro', variaveis: ['mesa'] },
  { evento: 'pedido-pronto', textoPadrao: '🍳 O pedido #{pedido_id} ({mesa}) está pronto para servir!', label: 'Pedido Pronto', tipo: 'sucesso', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-cancelado', textoPadrao: '❌ Atenção: O pedido #{pedido_id} ({mesa}) foi cancelado!', label: 'Pedido Cancelado', tipo: 'erro', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'solicitacao-fechamento-cliente', textoPadrao: '💰 A {mesa} solicitou o fechamento da conta do pedido #{pedido_id}.', label: 'Solicitação de Conta', tipo: 'sucesso', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'status-caixa-atualizado', textoPadrao: '💼 Status do caixa: {status}', label: 'Status do Caixa', tipo: 'info', variaveis: ['status'] },
  { evento: 'item-adicionado', textoPadrao: '➕ Novos itens adicionados no pedido #{pedido_id} ({mesa})!', label: 'Itens Adicionados', tipo: 'info', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'mesa-liberada', textoPadrao: '🔓 Mesa {mesa} foi liberada com sucesso!', label: 'Mesa Liberada', tipo: 'sucesso', variaveis: ['mesa'] },
  { evento: 'saiu-entrega', textoPadrao: '🛵 O pedido #{pedido_id} ({mesa}) saiu para entrega!', label: 'Saiu para Entrega', tipo: 'info', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-entregue', textoPadrao: '✅ O pedido #{pedido_id} ({mesa}) foi entregue com sucesso!', label: 'Pedido Concluído', tipo: 'sucesso', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'estoque-baixo', textoPadrao: '⚠️ Alerta de Estoque Baixo: {mensagem}', label: 'Estoque Baixo', tipo: 'erro', variaveis: ['mensagem'] },
  { evento: 'fechamento-atrasado', textoPadrao: '⚠️ CAIXA: FECHAMENTO ATRASADO! O fechamento da {mesa} foi solicitado pelo cliente há mais de 5 minutos.', label: 'Caixa: Fechamento Atrasado', tipo: 'erro', variaveis: ['mesa'] },
  { evento: 'aguardando-cliente-atrasado', textoPadrao: '⚠️ CAIXA: AGUARDANDO CLIENTE! A {mesa} está aguardando o pagamento do cliente há mais de 5 minutos.', label: 'Caixa: Aguardando Cliente (Atrasado)', tipo: 'erro', variaveis: ['mesa'] },
  { evento: 'aguardando-cliente-registro-atrasado', textoPadrao: '🛎️ MESA AGUARDANDO CLIENTE! A {mesa} está com o código de acesso ativo há mais de 5 minutos e nenhum pedido foi enviado ainda.', label: 'Caixa: Registro Atrasado (Aguardando Cliente)', tipo: 'erro', variaveis: ['mesa'] },
  { evento: 'pedido-atrasado-garcom', textoPadrao: '🔥 GARÇOM: PEDIDO ATRASADO! O pedido da {mesa} (#{pedido_id}) está parado há mais de 10 minutos!', label: 'Pedido Atrasado (Garçom)', tipo: 'erro', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-atrasado-cozinha', textoPadrao: '🔥 COZINHA: PEDIDO ATRASADO! O pedido #{pedido_id} ({mesa}) está aguardando há mais de 20 minutos!', label: 'Pedido Atrasado (Cozinha)', tipo: 'erro', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-atrasado-churrasco', textoPadrao: '🔥 CHURRASCO: PEDIDO ATRASADO! O pedido #{pedido_id} ({mesa}) está aguardando há mais de 25 minutos!', label: 'Pedido Atrasado (Churrasco)', tipo: 'erro', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-atrasado-motoboy', textoPadrao: '🔥 MOTOBOY: ENTREGA ATRASADA! O pedido #{pedido_id} está parado há mais de 10 minutos!', label: 'Pedido Atrasado (Motoboy)', tipo: 'erro', variaveis: ['pedido_id'] },
  { evento: 'rascunho-recebido', textoPadrao: '📝 Novo rascunho de pedido #{pedido_id} pendente na {mesa}.', label: 'Novo Rascunho', tipo: 'info', variaveis: ['mesa', 'pedido_id'] },
  { evento: 'pedido-servido', textoPadrao: '🍽️ O pedido #{pedido_id} ({mesa}) foi servido/entregue!', label: 'Pedido Servido (Salão)', tipo: 'sucesso', variaveis: ['mesa', 'pedido_id'] }
];

app.get('/api/toast-config/listar', ensureDbInitialized, async (req, res) => {
  try {
    const configRows = (await query("SELECT chave, valor FROM sistema_config WHERE chave LIKE 'toast_%'")).rows;
    const configMap = {};
    for (const r of configRows) {
      configMap[r.chave] = r.valor;
    }

    const templates = TOAST_DEFAULTS.map(d => {
      const customText = configMap[`toast_text_${d.evento}`];
      const customEnabled = configMap[`toast_enabled_${d.evento}`];
      const customSound = configMap[`toast_sound_${d.evento}`];
      return {
        ...d,
        texto: (customText !== undefined && customText !== null && customText !== '') ? customText : d.textoPadrao,
        ativo: (customEnabled !== undefined && customEnabled !== null) ? customEnabled === 'true' : true,
        som: (customSound !== undefined && customSound !== null) ? customSound === 'true' : true
      };
    });

    res.json({ success: true, templates });
  } catch (error) {
    res.json({ success: false, error: 'Falha ao buscar configurações de Toasts', detalhes: error.message });
  }
});

app.post('/api/toast-config/salvar', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { templates } = req.body;
    if (!templates || !Array.isArray(templates)) return res.json({ success: false, error: 'Templates inválidos' });

    for (const t of templates) {
      const activeVal = t.ativo !== false ? 'true' : 'false';
      const soundVal = t.som !== false ? 'true' : 'false';
      if (isPostgres) {
        await query("INSERT INTO sistema_config (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [`toast_text_${t.evento}`, t.texto || '']);
        await query("INSERT INTO sistema_config (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [`toast_enabled_${t.evento}`, activeVal]);
        await query("INSERT INTO sistema_config (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [`toast_sound_${t.evento}`, soundVal]);
      } else {
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [`toast_text_${t.evento}`, t.texto || '']);
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [`toast_enabled_${t.evento}`, activeVal]);
        await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [`toast_sound_${t.evento}`, soundVal]);
      }
    }
    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'toast-config-atualizado', {});
    }
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, error: 'Erro ao salvar configurações de Toasts', detalhes: error.message });
  }
});

app.post('/api/toast-config/restaurar/:evento', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { evento } = req.params;
    await query("DELETE FROM sistema_config WHERE chave = $1 OR chave = $2 OR chave = $3", [`toast_text_${evento}`, `toast_enabled_${evento}`, `toast_sound_${evento}`]);
    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'toast-config-atualizado', {});
    }
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, error: 'Erro ao restaurar padrão de Toast', detalhes: error.message });
  }
});

app.post('/api/toast-config/testar', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { evento, mensagem, tipo } = req.body;
    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'teste-toast', { 
        evento, 
        mensagem, 
        tipo: tipo || 'info',
        titulo: 'TESTE DE ALERTA'
      });
      res.json({ success: true });
    } else {
      res.json({ success: false, error: 'Pusher não configurado no servidor' });
    }
  } catch (error) {
    res.json({ success: false, error: 'Erro ao enviar teste de Toast', detalhes: error.message });
  }
});

app.post('/api/simular-atraso-churrasco', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const configRows = (await query("SELECT chave, valor FROM sistema_config WHERE chave = 'config_som_churrasco'")).rows;
    const activeSound = (configRows[0] && configRows[0].valor) ? configRows[0].valor : 'alerta_urgente';
    const channelName = 'churrasqueiro_canal_' + activeSound;
    const fcmSoundFile = activeSound === 'original' ? 'notificacao' : activeSound;

    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'pedido-atrasado-churrasco', {
        pedido_id: 999,
        mesa_numero: '99',
        mensagem: '🔥 SIMULAÇÃO: Pedido #999 do churrasco está atrasado!'
      });
    }

    const subs = (await query("SELECT * FROM push_subscriptions WHERE app_type = 'churrasqueiro'")).rows;
    let enviados = 0;

    for (const sub of subs) {
      if (admin.apps.length > 0) {
        let firebaseApp = admin;
        if (admin.apps.find(a => a.name === 'churrasqueiro')) firebaseApp = admin.app('churrasqueiro');

        const message = {
          notification: {
            title: '🔥 CHURRASCO: PEDIDO ATRASADO! (TESTE)',
            body: 'O pedido #999 (Mesa 99) do churrasco está aguardando há mais de 10 minutos!'
          },
          data: {
            event: 'pedido-atrasado-churrasco',
            sound: fcmSoundFile,
            pedido_id: '999',
            status: 'atrasado'
          },
          android: {
            priority: 'high',
            notification: {
              channelId: channelName,
              sound: fcmSoundFile,
              notificationPriority: 'PRIORITY_MAX',
              icon: 'ic_stat_notification',
              color: '#e74c3c',
              defaultVibrateTimings: true,
              defaultLightSettings: true
            }
          },
          token: sub.endpoint
        };

        await firebaseApp.messaging().send(message)
          .then(() => enviados++)
          .catch(err => console.error('Erro ao simular FCM atraso:', err.message));
      }
    }

    res.json({ success: true, enviados, som: activeSound, canal: channelName });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});


app.post('/api/config/broadcast', ensureDbInitialized, isAdmin, async (req, res) => {
  try {
    const { mensagem, destinatario } = req.body;
    if (!mensagem) return res.json({ success: false, error: 'Mensagem vazia' });

    // 1. Dispara via Pusher
    if (typeof safePusherTrigger !== 'undefined') {
      await safePusherTrigger('garconnexpress', 'comunicado-geral', {
        mensagem,
        destinatario: destinatario || 'todos'
      });
    }

    // 2. Dispara via FCM apenas para dispositivos logados, ativos e na fila
    const targets = (destinatario === 'todos' || !destinatario) ? ['garcom', 'cozinha', 'motoboy', 'churrasqueiro'] : [destinatario];
    const subs = await fetchPushSubscriptionsWithStatus(query, targets);
    let enviados = 0;
    const sentEndpoints = new Set();
    
    for (const sub of subs) {
      if (!isPushSubscriptionElegivel(sub)) continue;
      if (sentEndpoints.has(sub.endpoint)) {
        console.log(`⚠️ Ignorando token duplicado no envio de comunicado: ${sub.endpoint}`);
        continue;
      }
      sentEndpoints.add(sub.endpoint);
      
      const isNativeSub = sub.is_native === 1 || sub.is_native === true || 
                          (!sub.endpoint.startsWith('https://') && !sub.endpoint.includes('fcm.googleapis.com'));
      if (isNativeSub && admin.apps.length > 0) {
        const message = {
          notification: {
            title: '📢 AVISO GERAL',
            body: mensagem
          },
          data: {
            event: 'comunicado-geral',
            sound: 'notificacao.mp3',
            mensagem
          },
          android: {
            priority: 'high',
            notification: {
              sound: 'notificacao.mp3',
              channelId: sub.app_type === 'garcom' ? 'garcom_v1' : 'pedidos',
              defaultSound: false
            }
          },
          token: sub.endpoint
        };
        let firebaseApp = admin;
        if (sub.app_type === 'motoboy' && admin.apps.find(a => a.name === 'motoboy')) firebaseApp = admin.app('motoboy');
        else if (sub.app_type === 'cozinha' && admin.apps.find(a => a.name === 'cozinha')) firebaseApp = admin.app('cozinha');
        else if (sub.app_type === 'churrasqueiro' && admin.apps.find(a => a.name === 'churrasqueiro')) firebaseApp = admin.app('churrasqueiro');
        
        await firebaseApp.messaging().send(message)
          .then(() => { enviados++; })
          .catch(async (err) => {
            console.error('FCM Broadcast Erro:', err.message);
            if (err.code === 'messaging/invalid-registration-token' || err.code === 'messaging/registration-token-not-registered' || err.message.includes('Requested entity was not found')) {
              console.log('🗑️ Removendo token FCM inativo:', sub.endpoint);
              await query("DELETE FROM push_subscriptions WHERE id = ?", [sub.id]);
            }
          });
      }
    }

    res.json({ success: true, enviados });
  } catch (error) {
    res.json({ success: false, error: 'Erro ao enviar comunicado', detalhes: error.message });
  }
});

app.get('/api/debug-migrate', isAdmin, async (req, res) => {
    try {
        const result = [];
        if (isPostgres) {
            try {
                await query("ALTER TABLE mesas ALTER COLUMN numero TYPE TEXT USING numero::TEXT");
                result.push("mesas.numero alterado com sucesso.");
            } catch(e) { result.push("ERRO mesas.numero: " + e.message); }

            try {
                await query("ALTER TABLE pedidos ALTER COLUMN mesa_id TYPE TEXT USING mesa_id::TEXT");
                result.push("pedidos.mesa_id alterado com sucesso.");
            } catch(e) { result.push("ERRO pedidos.mesa_id: " + e.message); }

            try {
                await query("ALTER TABLE codigos_acesso ALTER COLUMN mesa_id TYPE TEXT USING mesa_id::TEXT");
                result.push("codigos_acesso.mesa_id alterado com sucesso.");
            } catch(e) { result.push("ERRO codigos_acesso.mesa_id: " + e.message); }
        } else {
            result.push("Não é Postgres.");
        }
        res.json({ result });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/debug-fechamentos', isAdmin, ensureDbInitialized, async (req, res) => {
    try {
      const now = new Date();
      const delayedClosureRes = await query("SELECT p.id, p.garcom_id, CAST(p.fechamento_solicitado_em AS TEXT) as fechamento_str, m.numero as mesa_numero, p.notificado_atraso_fechamento FROM pedidos p LEFT JOIN mesas m ON (CAST(p.mesa_id AS TEXT) = CAST(m.id AS TEXT) OR CAST(p.mesa_id AS TEXT) = CAST(m.numero AS TEXT)) WHERE (p.status = 'aguardando_fechamento' OR p.solicitou_fechamento = TRUE OR p.solicitou_fechamento = 'true') AND p.fechamento_solicitado_em IS NOT NULL");
      
      const debugList = delayedClosureRes.rows.map(p => {
        let dateStr = p.fechamento_str || '';
        if (!dateStr.endsWith('Z')) dateStr = dateStr.replace(' ', 'T') + 'Z';
        const requestedAt = new Date(dateStr);
        const diffMinutes = (now - requestedAt) / 60000;
        return {
          id: p.id,
          garcom_id: p.garcom_id,
          notificado_atraso_fechamento: p.notificado_atraso_fechamento,
          raw_date: p.fechamento_str,
          parsed_date: requestedAt.toISOString(),
          now: now.toISOString(),
          diffMinutes: diffMinutes,
          isDelayed: diffMinutes >= 5
        };
      });

      const subsRes = await query("SELECT id, garcom_id, app_type, is_native FROM push_subscriptions");
      
      res.json({ debugList, subs: subsRes.rows });
    } catch(e) {
      res.status(500).json({ error: e.message });
    }
});

const SYSTEM_VERSION = '4.0.0';
app.get('/api/versao', ensureDbInitialized, async (req, res) => {
  try {
    const val = await getCachedSistemaConfig(query, 'config_web_version', 60);
    const versao = (val && val !== '1.0.0' && val !== '1.3.1' && val !== '5.0.5') ? val : SYSTEM_VERSION;
    return sendJsonWithEtag(req, res, { versao }, {
      cacheControl: 'public, max-age=60, s-maxage=60, stale-while-revalidate=300'
    });
  } catch (e) {
    res.json({ versao: SYSTEM_VERSION });
  }
});

app.get('/api/time', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.json({ timestamp: new Date().toISOString() });
});

app.get('/api/diag', isAdmin, async (req, res) => {
  try {
    let dbStatus = 'disconnected';
    if (isPostgres) {
      await db.query('SELECT 1');
      dbStatus = 'connected';
    } else {
      db.prepare('SELECT 1').get();
      dbStatus = 'connected';
    }
    
    res.json({
      status: 'online',
      timestamp: new Date().toISOString(),
      db: dbStatus,
      dbType: isPostgres ? 'postgres' : 'sqlite',
      initError: dbInitError ? dbInitError.message : null,
      env: {
        NODE_ENV: process.env.NODE_ENV,
        HAS_POSTGRES_URL: !!process.env.POSTGRES_URL,
        HAS_DATABASE_URL: !!process.env.DATABASE_URL,
        PUSHER_CONFIGURED: !!(process.env.PUSHER_APP_ID && process.env.PUSHER_APP_KEY && process.env.PUSHER_APP_SECRET),
        PUSHER_CLUSTER: process.env.PUSHER_CLUSTER || 'não definido',
        JWT_SECRET_DEFINED: !!process.env.JWT_SECRET
      }
    });
  } catch (e) {
    res.status(500).json({
      status: 'error',
      db: 'disconnected',
      error: e.message,
      initError: dbInitError ? dbInitError.message : null
    });
  }
});

// Endpoint para forçar inicialização do DB (útil se as tabelas não existirem)
  app.post('/api/init-db-force', isAdmin, async (req, res) => {
    try {
      const tables = [
        `CREATE TABLE IF NOT EXISTS mesas (id SERIAL PRIMARY KEY, numero TEXT NOT NULL, status TEXT DEFAULT 'livre', garcom_id TEXT, is_comanda INTEGER DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
        `CREATE TABLE IF NOT EXISTS menu (id SERIAL PRIMARY KEY, nome TEXT NOT NULL, categoria TEXT NOT NULL, preco REAL NOT NULL, preco_original REAL, descricao TEXT, imagem TEXT, estoque INTEGER DEFAULT -1, validade DATE, enviar_cozinha BOOLEAN DEFAULT TRUE, visivel BOOLEAN DEFAULT TRUE, visivel_delivery BOOLEAN DEFAULT TRUE, em_promocao BOOLEAN DEFAULT FALSE)`,
        `CREATE TABLE IF NOT EXISTS pedidos (id SERIAL PRIMARY KEY, mesa_id INTEGER, garcom_id TEXT, status TEXT DEFAULT 'recebido', total REAL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, forma_pagamento TEXT, desconto REAL DEFAULT 0, acrescimo REAL DEFAULT 0, valor_recebido REAL DEFAULT 0, troco REAL DEFAULT 0, cobrar_taxa BOOLEAN DEFAULT TRUE, num_pessoas INTEGER DEFAULT 1, valor_por_pessoa REAL, observacao TEXT, pago_parcial REAL DEFAULT 0, transferencia_origem TEXT)`,
        `CREATE TABLE IF NOT EXISTS pedido_itens (id SERIAL PRIMARY KEY, pedido_id INTEGER, menu_id INTEGER, quantidade INTEGER, observacao TEXT, status TEXT DEFAULT 'pendente', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
        `CREATE TABLE IF NOT EXISTS pagamentos (id SERIAL PRIMARY KEY, pedido_id INTEGER, valor REAL, forma_pagamento TEXT, recebido REAL, troco REAL, data TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
        `CREATE TABLE IF NOT EXISTS garcons (id SERIAL PRIMARY KEY, nome TEXT NOT NULL, usuario TEXT UNIQUE NOT NULL, senha TEXT NOT NULL DEFAULT '123', telefone TEXT, comissao REAL DEFAULT 0, is_online BOOLEAN DEFAULT FALSE, pausado BOOLEAN DEFAULT FALSE, last_assigned_at TIMESTAMP, cargo TEXT DEFAULT 'garcom', ativo BOOLEAN DEFAULT TRUE)`,
        `CREATE TABLE IF NOT EXISTS usuarios_admin (id SERIAL PRIMARY KEY, usuario TEXT UNIQUE NOT NULL, senha TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS sistema_config (chave TEXT PRIMARY KEY, valor TEXT)`,
        `CREATE TABLE IF NOT EXISTS fluxo_caixa (id SERIAL PRIMARY KEY, data_abertura TIMESTAMP DEFAULT CURRENT_TIMESTAMP, data_fechamento TIMESTAMP, valor_inicial REAL NOT NULL, valor_final REAL, status TEXT DEFAULT 'aberto', total_dinheiro REAL DEFAULT 0, total_pix REAL DEFAULT 0, total_cartao REAL DEFAULT 0, total_vendas REAL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS caixa_movimentacoes (id SERIAL PRIMARY KEY, caixa_id INTEGER NOT NULL, tipo TEXT NOT NULL, valor REAL NOT NULL, motivo TEXT, data TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
        `CREATE TABLE IF NOT EXISTS codigos_acesso (id SERIAL PRIMARY KEY, mesa_id INTEGER, codigo TEXT NOT NULL, status DEFAULT 'ativo', criado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, notificado_atraso_registro INTEGER DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS push_subscriptions (id SERIAL PRIMARY KEY, garcom_id TEXT, endpoint TEXT, p256dh TEXT, auth TEXT, app_type TEXT DEFAULT 'garcom', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
        `CREATE TABLE IF NOT EXISTS ficha_tecnica (id SERIAL PRIMARY KEY, menu_id INTEGER NOT NULL, ingrediente_id INTEGER NOT NULL, quantidade REAL NOT NULL, unidade TEXT DEFAULT 'un')`,
        `CREATE TABLE IF NOT EXISTS estoque_movimentacoes (id SERIAL PRIMARY KEY, menu_id INTEGER NOT NULL, quantidade REAL NOT NULL, tipo TEXT NOT NULL, motivo TEXT, criado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
        `CREATE TABLE IF NOT EXISTS sentinel_logs (id SERIAL PRIMARY KEY, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, modulo VARCHAR(50) NOT NULL, gravidade VARCHAR(20) DEFAULT 'atencao', mensagem TEXT NOT NULL, detalhes TEXT, diagnostico_ia TEXT, resolvido INTEGER DEFAULT 0)`,
        `CREATE INDEX IF NOT EXISTS idx_pedido_itens_pedido_id ON pedido_itens(pedido_id)`,
        `CREATE INDEX IF NOT EXISTS idx_pedidos_mesa_id ON pedidos(mesa_id)`,
        `CREATE INDEX IF NOT EXISTS idx_pedidos_status ON pedidos(status)`,
        `CREATE INDEX IF NOT EXISTS idx_push_subs_endpoint ON push_subscriptions(endpoint)`,
        `CREATE INDEX IF NOT EXISTS idx_push_subs_garcom ON push_subscriptions(garcom_id, app_type)`,
        `CREATE INDEX IF NOT EXISTS idx_pagamentos_pedido_id ON pagamentos(pedido_id)`,
        `CREATE INDEX IF NOT EXISTS idx_ficha_tecnica_menu ON ficha_tecnica(menu_id)`,
        `CREATE INDEX IF NOT EXISTS idx_pedidos_created_at ON pedidos(created_at)`,
        `CREATE INDEX IF NOT EXISTS idx_estoque_mov_criado_at ON estoque_movimentacoes(criado_at)`,
        `CREATE INDEX IF NOT EXISTS idx_codigos_acesso_mesa_status ON codigos_acesso(mesa_id, status)`,
      ];
      for (let tableSql of tables) {
        if (isPostgres) await db.query(tableSql);
        else db.exec(tableSql.replace(/SERIAL PRIMARY KEY/g, 'INTEGER PRIMARY KEY AUTOINCREMENT'));
      }
      res.json({ success: true, message: 'Tabelas criadas/verificadas com sucesso.' });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- CÁLCULO DE FRETE / TAXA DE ENTREGA POR KM (OPENSTREETMAP OSRM) ---
  app.post('/api/frete/calcular', ensureDbInitialized, async (req, res) => {
    try {
      const { endereco, cep, lat_cliente, lng_cliente } = req.body;
      
      const cfgMap = await getCachedSistemaConfigMap(
        query,
        'frete',
        "SELECT chave, valor FROM sistema_config WHERE chave LIKE 'frete_%'",
        [],
        60
      );

      const modo = cfgMap['frete_modo'] || 'por_km';
      const taxaBase = parseFloat(cfgMap['frete_taxa_base']) || 5.00;
      const kmBaseIncluso = parseFloat(cfgMap['frete_km_base_incluso']) || 2.0;
      const valorKmAdicional = parseFloat(cfgMap['frete_valor_km_adicional']) || 1.50;
      const raioMaximo = parseFloat(cfgMap['frete_raio_maximo']) || 15.0;

      const latRestaurante = parseFloat(cfgMap['frete_lat_restaurante']) || -9.6600395;
      const lngRestaurante = parseFloat(cfgMap['frete_lng_restaurante']) || -35.7515460;

      let destLat = parseFloat(lat_cliente);
      let destLng = parseFloat(lng_cliente);

      if ((!destLat || !destLng) && (endereco || cep)) {
        try {
          const queryStr = cep || endereco;
          const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(queryStr)}&limit=1`, {
            headers: { 'User-Agent': 'GarcomExpress/2.0' }
          });
          if (nomRes.ok) {
            const nomData = await nomRes.json();
            if (nomData && nomData.length > 0) {
              destLat = parseFloat(nomData[0].lat);
              destLng = parseFloat(nomData[0].lon);
            }
          }
        } catch (errNom) {
          console.warn('⚠️ Erro ao geolocalizar via Nominatim:', errNom.message);
        }
      }

      if (isNaN(destLat) || isNaN(destLng)) {
        return res.json({
          success: true,
          valor_taxa: taxaBase,
          distancia_km: 0,
          dentro_do_raio: true,
          mensagem: 'Endereço registrado. Taxa padrão aplicada.'
        });
      }

      let distanciaKm = 0;
      try {
        const osrmRes = await fetch(`https://router.project-osrm.org/route/v1/driving/${lngRestaurante},${latRestaurante};${destLng},${destLat}?overview=false`);
        if (osrmRes.ok) {
          const osrmData = await osrmRes.json();
          if (osrmData && osrmData.routes && osrmData.routes.length > 0) {
            distanciaKm = Math.round((osrmData.routes[0].distance / 1000) * 100) / 100;
          }
        }
      } catch (errOsrm) {
        console.warn('⚠️ OSRM indisponível, utilizando distância direta:', errOsrm.message);
      }

      if (!distanciaKm || distanciaKm <= 0) {
        const R = 6371;
        const dLat = (destLat - latRestaurante) * Math.PI / 180;
        const dLon = (destLng - lngRestaurante) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(latRestaurante * Math.PI / 180) * Math.cos(destLat * Math.PI / 180) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        distanciaKm = Math.round((R * c * 1.3) * 100) / 100;
      }

      const dentroDoRaio = distanciaKm <= raioMaximo;
      let valorTaxa = taxaBase;
      if (distanciaKm > kmBaseIncluso) {
        valorTaxa = taxaBase + ((distanciaKm - kmBaseIncluso) * valorKmAdicional);
      }
      valorTaxa = Math.round(valorTaxa * 100) / 100;

      res.json({
        success: true,
        valor_taxa: valorTaxa,
        distancia_km: distanciaKm,
        dentro_do_raio: dentroDoRaio,
        lat: destLat,
        lng: destLng,
        mensagem: dentroDoRaio ? 'Frete calculado com sucesso.' : `Distância de ${distanciaKm}km excede o raio máximo de ${raioMaximo}km.`
      });
    } catch (error) {
      console.error('Erro ao calcular frete:', error);
      res.status(500).json({ success: false, error: 'Erro ao calcular frete por distância' });
    }
  });

  app.get('/api/configuracao-entrega', ensureDbInitialized, async (req, res) => {
    try {
      const configMap = await getCachedSistemaConfigMap(
        query,
        'frete',
        "SELECT chave, valor FROM sistema_config WHERE chave LIKE 'frete_%'",
        [],
        60
      );
      return sendJsonWithEtag(req, res, {
        frete_modo: configMap['frete_modo'] || 'por_km',
        frete_taxa_base: parseFloat(configMap['frete_taxa_base']) || 5.00,
        frete_km_base_incluso: parseFloat(configMap['frete_km_base_incluso']) || 2.0,
        frete_valor_km_adicional: parseFloat(configMap['frete_valor_km_adicional']) || 1.50,
        frete_raio_maximo: parseFloat(configMap['frete_raio_maximo']) || 15.0,
        frete_endereco_restaurante: configMap['frete_endereco_restaurante'] || 'Rua Santo Antônio, 132 - Ponta Grossa, Maceió - AL, 57014-290',
        frete_lat_restaurante: parseFloat(configMap['frete_lat_restaurante']) || -9.6600395,
        frete_lng_restaurante: parseFloat(configMap['frete_lng_restaurante']) || -35.7515460
      }, { cacheControl: 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/configuracao-entrega', ensureDbInitialized, isAdmin, async (req, res) => {
    try {
      const { frete_modo, frete_taxa_base, frete_km_base_incluso, frete_valor_km_adicional, frete_raio_maximo, frete_endereco_restaurante, frete_lat_restaurante, frete_lng_restaurante } = req.body;
      const configs = [
        { chave: 'frete_modo', valor: frete_modo || 'por_km' },
        { chave: 'frete_taxa_base', valor: String(frete_taxa_base || 5.00) },
        { chave: 'frete_km_base_incluso', valor: String(frete_km_base_incluso || 2.0) },
        { chave: 'frete_valor_km_adicional', valor: String(frete_valor_km_adicional || 1.50) },
        { chave: 'frete_raio_maximo', valor: String(frete_raio_maximo || 15.0) },
        { chave: 'frete_endereco_restaurante', valor: frete_endereco_restaurante || '' },
        { chave: 'frete_lat_restaurante', valor: String(frete_lat_restaurante || -23.550520) },
        { chave: 'frete_lng_restaurante', valor: String(frete_lng_restaurante || -46.633309) }
      ];

      for (const cfg of configs) {
        if (isPostgres) {
          await query("INSERT INTO sistema_config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [cfg.chave, cfg.valor]);
        } else {
          await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES (?, ?)", [cfg.chave, cfg.valor]);
        }
      }
      invalidateSistemaConfigCache(...configs.map(c => c.chave));
      res.json({ success: true, message: 'Configurações de frete salvas.' });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  const PORT = process.env.PORT || 3001;
// ==========================================
// TEXTOS DO ROBO (BOT RESPONSES)
// ==========================================
app.get('/api/bot-responses', async (req, res) => {
    try {
        const { rows } = await query("SELECT valor FROM sistema_config WHERE chave = 'bot_responses'");
        if (rows && rows.length > 0 && rows[0].valor) {
            res.json(JSON.parse(rows[0].valor));
        } else {
            res.json({});
        }
    } catch(err) {
        console.error('Erro GET /api/bot-responses', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/bot-responses', isAdmin, async (req, res) => {
    try {
        const { responses } = req.body;
        const valor = JSON.stringify(responses);
        if (isPostgres) {
            await query("INSERT INTO sistema_config (chave, valor) VALUES ('bot_responses', ?) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor", [valor]);
        } else {
            await query("INSERT OR REPLACE INTO sistema_config (chave, valor) VALUES ('bot_responses', ?)", [valor]);
        }
        res.json({ success: true });
    } catch(err) {
        console.error('Erro POST /api/bot-responses', err);
        res.status(500).json({ error: err.message });
    }
});

// Endpoint Oficial de Saúde e Diagnóstico do Sistema (Health Check)
app.get('/api/health', async (req, res) => {
  let dbStatus = 'disconnected';
  try {
    const pingResult = await query('SELECT 1 as ping');
    if (pingResult && pingResult.rows && pingResult.rows.length > 0) {
      dbStatus = 'connected';
    }
  } catch (err) {
    dbStatus = 'error: ' + (err.message || 'unknown');
  }

  res.json({
    status: dbStatus === 'connected' ? 'ok' : 'degraded',
    database: dbStatus,
    driver: isPostgres ? 'postgresql' : 'sqlite',
    uptime_seconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    version: '4.0.0'
  });
});

// Middleware global de tratamento de erros para ocultar stack traces no Express
app.use((err, req, res, next) => {
  console.error('❌ Erro Não Tratado:', err.stack);
  try {
    if (sentinelRouter && typeof sentinelRouter.registrarIncidente === 'function') {
      sentinelRouter.registrarIncidente({
        modulo: 'BACKEND_EXPRESS',
        gravidade: 'critico',
        mensagem: `${req.method} ${req.originalUrl || req.url}: ${err.message || 'Erro interno'}`,
        detalhes: err.stack ? err.stack.split('\n').slice(0, 4).join('\n') : null
      }).catch(() => {});
    }
  } catch (e) {}
  res.status(500).json({ error: 'Erro interno no servidor' });
});

if (require.main === module) {
  const server = app.listen(PORT, () => console.log(`Rodando na porta ${PORT}`));

  // Graceful Shutdown: Encerramento limpo de conexões e pool ao receber SIGTERM ou SIGINT
  const cleanupAndExit = async (signal) => {
    console.log(`\n🛑 Recebido sinal ${signal}. Encerrando conexões graciosamente...`);
    server.close(async () => {
      try {
        if (isPostgres && db && typeof db.end === 'function') {
          await db.end();
          console.log('✔ Pool PostgreSQL encerrado com sucesso.');
        } else if (db && typeof db.close === 'function') {
          db.close();
          console.log('✔ Banco SQLite encerrado com sucesso.');
        }
      } catch (err) {
        console.error('Erro ao fechar conexões:', err);
      }
      process.exit(0);
    });

    // Força encerramento se travar por mais de 5s
    setTimeout(() => {
      console.error('Forçando encerramento imediato após timeout de 5s.');
      process.exit(1);
    }, 5000).unref();
  };

  process.on('SIGTERM', () => cleanupAndExit('SIGTERM'));
  process.on('SIGINT', () => cleanupAndExit('SIGINT'));
}

app.checkTemItemCozinha = checkTemItemCozinha;
app.checkTemItemChurrasco = checkTemItemChurrasco;
app.getFilterCozinha = getFilterCozinha;
app.getFilterChurrasco = getFilterChurrasco;
app.routerCtx = routerCtx;

module.exports = app;





// trigger build no vercel

// forced push 2026-06-22 12:01:52

// trigger redeploy after reconnect 2026-06-22 12:07:02



