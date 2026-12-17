window.onerror = function(msg, url, line) {
  console.log('🚀 Admin v1.2.0 Iniciado');
  const msgStr = String(msg || '');
  if (msgStr.includes('WebSocket') || msgStr.includes('Pusher') || msgStr.includes('connection')) {
    return true; // Suprime erros de rede poluindo o console
  }
    console.error("ERRO GLOBAL:", msg, "em", url, "linha:", line);
  };

  // Suprimir avisos e erros específicos do WebSocket/Pusher no console
  const originalWarn = console.warn;
  console.warn = function(...args) {
    const str = String(args[0] || '');
    if (str.includes('Pusher') || str.includes('WebSocket') || str.includes('desconectado')) return;
    originalWarn.apply(console, args);
  };

  const originalError = console.error;
  console.error = function(...args) {
    const str = String(args[0] || '');
    if (str.includes('Pusher') || str.includes('WebSocket') || str.includes('connection')) return;
    originalError.apply(console, args);
  };
  
// ============================================================================
// Controlador da Barra de Carregamento Moderna no Topo (Top Loading Bar)
// ============================================================================
const TopBar = (function() {
  let progress = 0;
  let timer = null;
  let el = null;
  let activeCount = 0;

  function getBar() {
    if (!el) {
      el = document.getElementById('top-progress-bar');
      if (!el && document.body) {
        el = document.createElement('div');
        el.id = 'top-progress-bar';
        document.body.insertBefore(el, document.body.firstChild);
      }
    }
    return el;
  }

  function set(percent) {
    percent = Math.max(0, Math.min(100, percent));
    progress = percent;
    const bar = getBar();
    if (bar) {
      bar.classList.add('active');
      bar.style.width = percent + '%';
      bar.style.opacity = '1';
    }
  }

  function start() {
    if (timer) clearInterval(timer);
    if (progress === 0) {
      set(18);
    }
    timer = setInterval(() => {
      if (progress < 40) {
        set(progress + 8 + Math.random() * 4);
      } else if (progress < 70) {
        set(progress + 3 + Math.random() * 3);
      } else if (progress < 88) {
        set(progress + 1 + Math.random() * 1.5);
      } else if (progress < 96) {
        set(progress + 0.2);
      }
    }, 200);
  }

  function inc(amount = 10) {
    if (progress === 0) start();
    else set(progress + amount);
  }

  function done() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    const bar = getBar();
    if (!bar) return;
    
    set(100);
    setTimeout(() => {
      if (bar) bar.style.opacity = '0';
      setTimeout(() => {
        if (activeCount === 0 && bar) {
          bar.classList.remove('active');
          bar.style.width = '0%';
          progress = 0;
        }
      }, 300);
    }, 200);
  }

  function reqStart() {
    activeCount++;
    if (activeCount === 1) {
      start();
    }
  }

  function reqEnd() {
    activeCount = Math.max(0, activeCount - 1);
    if (activeCount === 0) {
      done();
    }
  }

  return {
    start,
    set,
    inc,
    done,
    reqStart,
    reqEnd
  };
})();

window.TopBar = TopBar;

const ADMIN_IMG_FALLBACK_SVG = "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><rect width="120" height="120" fill="#f1f5f9"/><text x="50%" y="54%" font-size="38" text-anchor="middle" dominant-baseline="middle">🍽️</text></svg>');
function aplicarFallbackImgAdmin(imgEl) {
  if (!imgEl || imgEl.dataset.fallbackApplied) return;
  imgEl.dataset.fallbackApplied = '1';
  imgEl.src = ADMIN_IMG_FALLBACK_SVG;
}
window.aplicarFallbackImgAdmin = aplicarFallbackImgAdmin;

// Interceptador global para redirecionar ao login se a sessão expirar e exibir loading
const originalFetch = window.fetch;
window.fetch = async (...args) => {
  let urlStr = '';
  if (args[0]) {
    if (typeof args[0] === 'string') {
      urlStr = args[0];
    } else if (args[0] instanceof URL) {
      urlStr = args[0].href;
    } else if (typeof args[0] === 'object' && args[0].url) {
      urlStr = args[0].url;
    } else {
      urlStr = String(args[0]);
    }
  }
  const isLocal = !urlStr.startsWith('http://') && !urlStr.startsWith('https://') || urlStr.includes(window.location.host);

  // Adiciona token ao header Authorization se existir no localStorage apenas para rotas locais
  if (isLocal) {
    const token = localStorage.getItem('admin_token');
    if (token) {
      if (!args[1]) args[1] = {};
      if (!args[1].headers) args[1].headers = {};
      args[1].headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const url = args[0];
  const options = args[1] || {};
  const method = (options.method || 'GET').toUpperCase();
  
  const isApiRequest = urlStr.startsWith('/api/') || urlStr.includes('/api/');
  const isIgnoredUrl = 
    urlStr.includes('/_vercel/') ||
    urlStr.includes('speed-insights') ||
    urlStr.includes('vitals') ||
    urlStr.includes('/api/notify-admin') ||
    urlStr.includes('/api/pusher') ||
    urlStr.includes('/api/whatsapp-status') ||
    urlStr.includes('/api/send-message') ||
    urlStr.includes('/api/chats/') ||
    urlStr.includes('/toggle-human') ||
    urlStr.includes('/api/config/upload-apk-vercel') ||
    urlStr.includes('vercel-storage.com') ||
    urlStr.includes('vercel.com/api/blob');

  // Dispara a barra moderna no topo APENAS quando há uma ação real executada pelo admin:
  // 1) Ações de mutação/envio/alteração/exclusão (POST, PUT, DELETE, PATCH)
  // 2) Ou requisições explicitamente solicitadas pelo usuário (showTopBar: true / showLoading: true)
  // Requisições passivas de leitura em segundo plano (Pusher events, timers, polling) não ativam a barra
  const isUserAction = method !== 'GET' || options.showTopBar === true || options.showLoading === true || options.userAction === true;
  const isTopBarTracked = isApiRequest && !isIgnoredUrl && isUserAction;
  if (isTopBarTracked) {
    TopBar.reqStart();
  }

  // Determina se devemos exibir o modal de carregamento para esta requisição (quando explicitamente solicitado por ações do usuário)
  const shouldShowLoading = 
    options.showLoading !== false &&
    !isIgnoredUrl &&
    (options.showLoading === true || !!options.showLoadingTitle);

  if (shouldShowLoading) {
    let title = options.showLoadingTitle || "Aguarde...";
    let msg = options.showLoadingMsg || "Processando requisição...";
    mostrarLoading(title, msg);
  }

  // Clona e limpa as opções customizadas para evitar avisos ou erros no fetch nativo
  const cleanOptions = { ...options };
  delete cleanOptions.showLoading;
  delete cleanOptions.showLoadingTitle;
  delete cleanOptions.showLoadingMsg;
  delete cleanOptions.showTopBar;
  delete cleanOptions.userAction;

  args[1] = cleanOptions;

  try {
    const response = await originalFetch(...args);
    
    // DEBUG: Loga erros 400+ de forma amigável para ajudar no diagnóstico
    if (!response.ok) {
      if (response.status === 400 || response.status === 403) {
        console.warn(`ℹ️ [Aviso de Regra/Validação] Servidor retornou status ${response.status} na URL: ${args[0]}. (Ex: Controle de Estoque ou Caixa Fechado)`);
      } else {
        response.clone().text().then(body => {
          console.error(`❌ FETCH ERRO [${response.status}] na URL:`, args[0], body ? `| Detalhe: ${body}` : '');
        }).catch(() => {
          console.error(`❌ FETCH ERRO [${response.status}] na URL:`, args[0]);
        });
      }
    }

    // Ignora o redirecionamento se for uma tentativa de login ou se for uma API externa
    const isInternal = !args[0].startsWith('http') || new URL(args[0], window.location.origin).origin === window.location.origin;
    if (isInternal && response.status === 401 && !args[0].includes('/api/admin/login')) {
      console.warn("⚠️ Sessão expirada (401).");
      console.log("URL que falhou:", args[0]);
      
      const wasLogado = localStorage.getItem('admin_logado');
      localStorage.removeItem('admin_logado');
      localStorage.removeItem('admin_token');
      
      // Só recarrega se o usuário estava anteriormente logado (evita loop infinito na tela de login)
      if (wasLogado) {
        window.location.reload(); 
      }
    }
    return response;
  } catch (error) {
    const isBotUrl = args[0] && typeof args[0] === 'string' && (args[0].includes(':3002') || (window.whatsappBotUrl && args[0].includes(window.whatsappBotUrl)));
    if (!isBotUrl) {
      console.error("❌ ERRO DE REDE/FETCH:", error, "URL:", args[0]);
    }
    throw error;
  } finally {
    if (isTopBarTracked) {
      TopBar.reqEnd();
    }
    if (shouldShowLoading) {
      ocultarLoading();
    }
  }
};
  
  let cardapio = [];
let pedidos = [];
let mesasPainel = [];
let historico = [];
let historicoDesatualizado = true;

function obterImagemItemAdmin(item) {
  if (item && item.imagem) return item.imagem;
  if (item && item.menu_id !== undefined && item.menu_id !== null && Array.isArray(cardapio)) {
    const prod = cardapio.find(m => m && String(m.id) === String(item.menu_id));
    if (prod && prod.imagem) return prod.imagem;
  }
  return 'https://placehold.co/50';
}

function atualizarHistoricoSeVisivel() {
  if (abaAtiva === 'historico') {
    carregarHistorico();
  } else {
    historicoDesatualizado = true;
  }
}

function aplicarAtualizacaoIncrementalEstoqueAdmin(stocks) {
  if (!Array.isArray(stocks) || stocks.length === 0 || !Array.isArray(cardapio)) return;
  let alterou = false;
  stocks.forEach(s => {
    if (!s || s.id === undefined || s.id === null) return;
    const item = cardapio.find(m => m && String(m.id) === String(s.id));
    if (item) {
      item.estoque = s.estoque;
      alterou = true;
    }
  });
  if (!alterou) return;
  invalidarCacheMenuAdmin();
  if (abaAtiva === 'configuracoes') {
    exibirMenuConfig();
  }
  if (abaAtiva === 'lancar') {
    const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
    const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
    exibirMenuLancar(catNome);
  }
}
let pedidosFiltradosHistoricoFinalizados = [];
let pedidosFiltradosHistoricoCancelados = [];
let paginaAtualFinalizados = 1;
let paginaAtualCancelados = 1;
let ITENS_POR_PAGINA_HISTORICO = 3;
let mesaAtual = null;
let pedidoEmEdicao = null;
let itensEmEdicao = [];
let categoriaEdicaoAtual = 'todas';
let abaAtiva = 'ativos';
let _mesasLancarCache = null; // Cache das mesas para evitar delay ao voltar para a aba
let ultimoAlertaValidadeMostrado = 0; // Debounce para o alerta de produtos vencidos
let subAbaAtiva = 'garcom';
let adminLogado = null;
let configCozinhaCategorias = []; // Estado global das categorias da cozinha
let configCozinhaLoaded = false;
let configChurrascoCategorias = []; // Estado global das categorias do churrasqueiro
let configChurrascoLoaded = false;
let mensagensNaoLidasWhatsapp = 0; // Controle local do badge do WhatsApp
const pedidosCanceladosRecentemente = new Set();
let abrirModalOpcoesSeqToken = 0;

function isItemParaCozinha(item) {
    if (!item) return false;
    
    // Se estiver explicitamente ou por categoria no churrasco, nunca vai para a cozinha
    if (isItemParaChurrasco(item)) {
        return false;
    }

    const envCozinha = item.enviar_cozinha;
    const cat = (item.categoria || '').trim().toUpperCase();
    
    if (envCozinha === 0 || envCozinha === false || envCozinha === '0' || envCozinha === 'false') {
        return false;
    }
    if (envCozinha === 1 || envCozinha === true || envCozinha === '1' || envCozinha === 'true') {
        return true;
    }
    if (configCozinhaLoaded) {
        return configCozinhaCategorias.includes(cat);
    }
    if (cat.includes('BEBIDA') || cat.includes('CERVEJA') || cat.includes('REFRIGERANTE') || cat.includes('SUCO') || cat.includes('DRINK') || cat.includes('AGUA') || cat.includes('ÁGUA') || cat.includes('DOSE')) {
        return false;
    }
    return true;
}

function isItemParaChurrasco(item) {
    if (!item) return false;
    if (item.enviar_churrasco === 1 || item.enviar_churrasco === true || item.enviar_churrasco === '1' || item.enviar_churrasco === 'true') {
        return true;
    }
    if (item.enviar_churrasco === 0 || item.enviar_churrasco === false || item.enviar_churrasco === '0' || item.enviar_churrasco === 'false') {
        return false;
    }
    const cat = (item.categoria || '').trim().toUpperCase();
    if (configChurrascoLoaded) {
        return configChurrascoCategorias.includes(cat);
    }
    return (cat.includes('CHURRASCO') || cat.includes('ESPET') || cat.includes('ESPETINHO') || cat.includes('CARNE') || cat.includes('GRELH'));
}

function calcularLimiteAtrasoPedido(pedido) {
    if (!pedido) return { limite: 10, setor: 'balcao', icone: '⚡', label: 'Bar/Bebidas' };
    
    const isAguardando = (pedido.status === 'aguardando_fechamento' || !!pedido.solicitou_fechamento);
    if (isAguardando) {
        return { limite: 5, setor: 'fechamento', icone: '🛎️', label: 'Fechamento' };
    }

    const itens = Array.isArray(pedido.itens) ? pedido.itens : [];
    const itensAtivos = itens.filter(i => {
        const s = String(i.status || 'pendente').toLowerCase();
        return s !== 'cancelado' && s !== 'entregue';
    });

    // Se tiver churrasco ativo/pendente: tolerância maior (25 min)
    if (itensAtivos.some(i => isItemParaChurrasco(i))) {
        return { limite: 25, setor: 'churrasco', icone: '🍢', label: 'Churrasco' };
    }

    // Se tiver cozinha ativa/pendente (sem churrasco): tolerância média (20 min)
    if (itensAtivos.some(i => isItemParaCozinha(i))) {
        return { limite: 20, setor: 'cozinha', icone: '🍳', label: 'Cozinha' };
    }

    // Apenas bebidas/bar/balcão rápido: tolerância padrão (10 min)
    return { limite: 10, setor: 'balcao', icone: '⚡', label: 'Bar/Bebidas' };
}

function normalizarDataAdminIso(dataIso) {
  if (!dataIso) return null;
  let d = dataIso;
  if (typeof d === 'string' && d.includes('-') && d.includes(':') && !d.includes('Z') && !d.includes('+')) {
    d = d.replace(' ', 'T') + 'Z';
  }
  const ms = Date.parse(d);
  return isNaN(ms) ? null : new Date(ms).toISOString();
}

function obterMetaCronometroItemAdmin(item, fallbackCreatedAt) {
  const infoMenu = (!item || item.categoria === undefined) && Array.isArray(cardapio) && item
    ? (cardapio.find(m => String(m.id) === String(item.menu_id)) || item)
    : item;
  const isChurrasco = isItemParaChurrasco(infoMenu || item);
  const isCozinha = !isChurrasco && isItemParaCozinha(infoMenu || item);
  const setor = isChurrasco ? 'churrasco' : (isCozinha ? 'cozinha' : 'bar');
  const limite = isChurrasco ? 25 : (isCozinha ? 20 : 10);
  const icone = isChurrasco ? '🍢' : (isCozinha ? '🍳' : '⚡');
  const label = isChurrasco ? 'Churrasco' : (isCozinha ? 'Cozinha' : 'Bar/Bebidas');
  const isPronto = String((item && item.status) || '').toLowerCase() === 'pronto';
  const refData = normalizarDataAdminIso((item && item.created_at) || fallbackCreatedAt);
  const minutos = refData && typeof calcularMinutos === 'function' ? calcularMinutos(refData) : 0;
  return {
    setor,
    icone,
    label,
    limite,
    isPronto,
    createdAt: refData || '',
    minutos,
    atrasado: !isPronto && minutos >= limite
  };
}

function renderizarBadgeTempoItemAdmin(item, fallbackCreatedAt, ocultarTempo = false) {
  if (ocultarTempo || !item) return '';
  const st = String(item.status || 'pendente').toLowerCase();
  if (st === 'entregue' || st === 'cancelado') return '';
  const meta = obterMetaCronometroItemAdmin(item, fallbackCreatedAt);
  if (!meta.createdAt && !meta.isPronto) return '';
  const bg = meta.isPronto ? '#16a34a' : (meta.atrasado ? '#dc2626' : '#1e293b');
  const texto = meta.isPronto
    ? `⏱️ ${meta.minutos} min <small style="opacity:0.9; font-size:0.62rem;">Pronto</small>`
    : `⏱️ ${meta.minutos} min <small style="opacity:0.85; font-size:0.62rem;">/${meta.limite}m</small>`;
  return `<span class="item-modal-cronometro" data-created-at="${meta.createdAt}" data-limite="${meta.limite}" data-pronto="${meta.isPronto ? '1' : '0'}" style="background:${bg}; color:white; padding:2px 7px; border-radius:10px; font-size:0.68rem; font-weight:800; display:inline-flex; align-items:center; gap:3px; white-space:nowrap;" title="Tempo decorrido deste item para entrega (${meta.label})">${texto}</span>`;
}

function obterCronometrosSetoresPedidoAdmin(itens, pedidoCreatedAt) {
  const buckets = {
    cozinha: { icone: '🍳', label: 'Cozinha', limite: 20, pendentes: 0, prontos: 0, createdAt: null },
    churrasco: { icone: '🍢', label: 'Churrasco', limite: 25, pendentes: 0, prontos: 0, createdAt: null },
    bar: { icone: '⚡', label: 'Bar/Bebidas', limite: 10, pendentes: 0, prontos: 0, createdAt: null }
  };

  for (const item of (itens || [])) {
    const st = String(item.status || 'pendente').toLowerCase();
    if (st !== 'pendente' && st !== 'pronto') continue;
    const meta = obterMetaCronometroItemAdmin(item, pedidoCreatedAt);
    const b = buckets[meta.setor];
    if (!b) continue;
    if (st === 'pendente') {
      b.pendentes += 1;
      if (meta.createdAt) {
        if (!b.createdAt || Date.parse(meta.createdAt) <= Date.parse(b.createdAt)) {
          b.createdAt = meta.createdAt;
        }
      }
    } else {
      b.prontos += 1;
    }
  }

  const chips = [];
  for (const key of ['cozinha', 'churrasco', 'bar']) {
    const b = buckets[key];
    if (b.pendentes > 0) {
      const min = b.createdAt && typeof calcularMinutos === 'function' ? calcularMinutos(b.createdAt) : 0;
      const atrasado = min >= b.limite;
      chips.push({ ...b, setor: key, estado: 'pendente', minutos: min, atrasado });
    } else if (b.prontos > 0 && key !== 'bar') {
      chips.push({ ...b, setor: key, estado: 'pronto', minutos: 0, atrasado: false });
    }
  }
  return chips;
}

async function carregarConfigCategoriasCozinha() {
  try {
    const resConfig = await fetch('/api/config/categorias-cozinha');
    if (resConfig.ok) {
      const configuradas = await resConfig.json();
      if (configuradas !== null) {
        configCozinhaCategorias = configuradas.map(c => String(c).trim().toUpperCase());
        configCozinhaLoaded = true;
      } else {
        configCozinhaLoaded = false;
      }
    }
  } catch (e) {
    console.error('Erro ao buscar config de cozinha:', e);
  }
}

async function carregarConfigCategoriasChurrasco() {
  try {
    const resConfig = await fetch('/api/config/categorias-churrasco');
    if (resConfig.ok) {
      const configuradas = await resConfig.json();
      if (configuradas !== null) {
        configChurrascoCategorias = configuradas.map(c => String(c).trim().toUpperCase());
        configChurrascoLoaded = true;
      } else {
        configChurrascoLoaded = false;
      }
    }
  } catch (e) {
    console.error('Erro ao buscar config de churrasco:', e);
  }
}

// --- Identificação Precisa de Pedido Balcão vs Mesa / Comanda ---
function isPedidoBalcao(pedido) {
  if (!pedido) return false;
  const rawNum = pedido.mesa_numero !== undefined ? pedido.mesa_numero : (pedido.numero !== undefined ? pedido.numero : '');
  const numStr = String(rawNum || '').toUpperCase();
  // Delivery nunca é balcão
  if (pedido.garcom_id === 'DELIVERY' || numStr.includes('DELIVERY')) {
    return false;
  }
  // Se for explicitamente tipo balcão (pedido ou mesa)
  const tipo = String(pedido.mesa_tipo || pedido.tipo || '').toLowerCase();
  if (tipo === 'balcao') return true;

  // Se o identificador da mesa contiver 'BALC' ou emoji de loja '🏪'
  if (numStr.includes('BALC') || numStr.includes('🏪')) return true;

  if (tipo === 'mesa' || tipo === 'comanda' || tipo === 'funcionario') return false;

  // Se não tem mesa vinculada e o identificador for vazio ou 'BALCAO'
  const mesaIdRef = pedido.mesa_id !== undefined ? pedido.mesa_id : (pedido.numero !== undefined ? pedido.id : null);
  if ((mesaIdRef === null || mesaIdRef === undefined || mesaIdRef === '') && (!rawNum || numStr === 'BALCÃO' || numStr === 'BALCAO')) {
    return true;
  }

  // Se tem mesa_id ou mesa_numero com número/comanda, NÃO é balcão (mesmo que garcom_id === 'ADMIN')
  return false;
}
window.isPedidoBalcao = isPedidoBalcao;

// --- Identificação Precisa e Blindada de Comanda de Funcionário / Staff ---
function isPedidoFuncionario(pedido) {
  if (!pedido) return false;
  if (pedido.is_funcionario === 1 || pedido.is_funcionario === true || pedido.is_funcionario === '1') return true;
  if (pedido.mesa_tipo === 'funcionario' || pedido.tipo === 'funcionario') return true;
  if (pedido.funcionario_nome && String(pedido.funcionario_nome).trim() !== '') return true;
  const mNum = String(pedido.mesa_numero || '').trim();
  if (/^(func|staff|f-)/i.test(mNum)) return true;
  const fPag = String(pedido.forma_pagamento || '');
  if (/di[aá]ria/i.test(fPag)) return true;
  return false;
}
window.isPedidoFuncionario = isPedidoFuncionario;

function extrairNomeLimpoFuncionario(p) {
  if (!p) return 'Colaborador';
  let raw = '';
  if (typeof p === 'string') {
    raw = p;
  } else {
    raw = p.funcionario_nome || p.mesa_numero || p.numero || '';
  }
  let limpo = String(raw).trim();
  while (/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)/i.test(limpo)) {
    limpo = limpo.replace(/^((funcion[aá]rio|func|staff|f-|comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)/i, '').trim();
  }
  return limpo || 'Colaborador';
}
window.extrairNomeLimpoFuncionario = extrairNomeLimpoFuncionario;

function extrairNomeLimpoComanda(numero) {
  let limpo = String(numero || '').replace(/🏪|📱/g, '').trim();
  while (/^((comanda\s*balc[aã]o|comanda\s*mesa|balc[aã]o|balcao|comanda|mesa)\s*:?\s*)/i.test(limpo)) {
    limpo = limpo.replace(/^((comanda\s*balc[aã]o|comanda\s*mesa|balc[aã]o|balcao|comanda|mesa)\s*:?\s*)/i, '').trim();
  }
  return limpo;
}
window.extrairNomeLimpoComanda = extrairNomeLimpoComanda;

function formatarTituloBalcaoLimpo(numero, comPrefixoComanda = true) {
  const limpo = extrairNomeLimpoComanda(numero);
  if (!limpo) return 'Balcão';
  return comPrefixoComanda ? `Comanda Balcão ${limpo}` : `Balcão ${limpo}`;
}
window.formatarTituloBalcaoLimpo = formatarTituloBalcaoLimpo;

function formatarRotuloBalcaoAdmin(entity, { comIcone = true, comPrefixoComanda = false, maiusculo = false } = {}) {
  const rawNum = entity && (entity.mesa_numero !== undefined ? entity.mesa_numero : entity.numero);
  const limpo = extrairNomeLimpoComanda(rawNum);
  const pedId = entity && (entity.id || entity.pedido_id);
  let texto;
  if (limpo) {
    texto = comPrefixoComanda ? `Comanda Balcão ${limpo}` : `Balcão ${limpo}`;
  } else {
    texto = pedId ? `Balcão #${pedId}` : 'Balcão';
  }
  if (maiusculo) texto = texto.toUpperCase();
  return comIcone ? `🏪 ${texto}` : texto;
}
window.formatarRotuloBalcaoAdmin = formatarRotuloBalcaoAdmin;

function formatarCabecalhoComIdUnico(labelBase, pedidoId) {
  const base = String(labelBase || '').trim();
  if (!pedidoId) return base;
  const idStr = String(pedidoId).trim();
  if (new RegExp(`#${idStr}\\b`).test(base)) return base;
  return `${base} (#${idStr})`;
}
window.formatarCabecalhoComIdUnico = formatarCabecalhoComIdUnico;

function obterCabecalhoModalMesaOuComanda(entity) {
  if (!entity) {
    return { titulo: 'Balcão', subtituloTipo: '', isComanda: false, isBalcao: true, isDelivery: false, isRetirada: false, isFuncionario: false, nomeLimpo: '' };
  }
  const isDelivery = (entity.garcom_id === 'DELIVERY');
  const isRetirada = isDelivery && typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal(entity);
  if (isDelivery) {
    return {
      titulo: isRetirada ? `🛍️ RETIRADA #${entity.id}` : `🛵 DELIVERY #${entity.id}`,
      subtituloTipo: '',
      isComanda: false,
      isBalcao: false,
      isDelivery: true,
      isRetirada,
      isFuncionario: false,
      nomeLimpo: ''
    };
  }
  const isFuncionario = typeof isPedidoFuncionario === 'function' && isPedidoFuncionario(entity);
  if (isFuncionario) {
    let fn = typeof extrairNomeLimpoFuncionario === 'function' ? extrairNomeLimpoFuncionario(entity) : '';
    if (!fn || fn.toUpperCase() === 'BALCAO' || fn.toUpperCase() === 'BALCÃO' || fn === 'null') fn = 'Colaborador';
    return {
      titulo: `Funcionário: ${fn}`,
      subtituloTipo: '',
      isComanda: typeof isPedidoOuMesaComanda === 'function' ? isPedidoOuMesaComanda(entity) : true,
      isBalcao: false,
      isDelivery: false,
      isRetirada: false,
      isFuncionario: true,
      nomeLimpo: fn
    };
  }

  const rawNum = String(entity.mesa_numero || entity.numero || '').trim();
  const isBalcao = typeof isPedidoBalcao === 'function' && isPedidoBalcao(entity);
  const nomeLimpo = extrairNomeLimpoComanda(rawNum);
  const isComandaFlag = typeof isPedidoOuMesaComanda === 'function' && isPedidoOuMesaComanda(entity);

  if (isBalcao) {
    if (nomeLimpo) {
      return {
        titulo: `Comanda ${nomeLimpo}`,
        subtituloTipo: `🏪 Balcão ${nomeLimpo}`,
        isComanda: true,
        isBalcao: true,
        isDelivery: false,
        isRetirada: false,
        isFuncionario: false,
        nomeLimpo
      };
    }
    return {
      titulo: formatarRotuloBalcaoAdmin(entity, { comIcone: true }),
      subtituloTipo: '',
      isComanda: false,
      isBalcao: true,
      isDelivery: false,
      isRetirada: false,
      isFuncionario: false,
      nomeLimpo: ''
    };
  }

  if (isComandaFlag) {
    const nomeCom = nomeLimpo || rawNum || 'Mesa';
    return {
      titulo: `Comanda ${nomeCom}`,
      subtituloTipo: '🍽️ Mesa',
      isComanda: true,
      isBalcao: false,
      isDelivery: false,
      isRetirada: false,
      isFuncionario: false,
      nomeLimpo: nomeCom
    };
  }

  const mesaTitulo = rawNum
    ? (/^mesa\b/i.test(rawNum) ? rawNum.replace(/^mesa\b/i, 'Mesa') : `Mesa ${rawNum}`)
    : 'Mesa';
  return {
    titulo: mesaTitulo,
    subtituloTipo: '',
    isComanda: false,
    isBalcao: false,
    isDelivery: false,
    isRetirada: false,
    isFuncionario: false,
    nomeLimpo
  };
}
window.obterCabecalhoModalMesaOuComanda = obterCabecalhoModalMesaOuComanda;

function aplicarCabecalhoModalOpcoes(pedido) {
  const cab = obterCabecalhoModalMesaOuComanda(pedido);
  const elTitulo = document.getElementById('modal-opcoes-titulo');
  if (elTitulo) elTitulo.innerText = cab.titulo;

  const btnEditNome = document.getElementById('btn-editar-nome-mesa-modal');
  if (btnEditNome) {
    btnEditNome.style.display = cab.isComanda ? 'inline-flex' : 'none';
  }

  const elSubLocal = document.getElementById('modal-opcoes-subtitulo-local');
  if (elSubLocal) {
    elSubLocal.innerText = cab.subtituloTipo || '';
    elSubLocal.style.display = cab.subtituloTipo ? 'block' : 'none';
  }

  const elInfo = document.getElementById('modal-opcoes-info');
  if (elInfo && pedido) {
    const baseInfo = cab.isFuncionario
      ? `Pedido #${pedido.id} | Consumo de Funcionário | Garçom: ${pedido.garcom_id || 'Admin'}`
      : `Pedido #${pedido.id} | Garçom: ${pedido.garcom_id || 'Admin'}`;
    elInfo.innerText = (!elSubLocal && cab.subtituloTipo) ? `${cab.subtituloTipo} | ${baseInfo}` : baseInfo;
  }
  return cab;
}
window.aplicarCabecalhoModalOpcoes = aplicarCabecalhoModalOpcoes;

function aplicarCabecalhoModalAguardando(mesa) {
  const cab = obterCabecalhoModalMesaOuComanda(mesa);
  const elTitulo = document.getElementById('mma-titulo');
  const elSub = document.getElementById('mma-subtitulo');

  if (cab.isFuncionario) {
    if (elTitulo) elTitulo.innerText = cab.titulo;
    if (elSub) elSub.innerText = `${cab.titulo} — Consumo Interno`;
  } else {
    if (elTitulo) elTitulo.innerText = `📱 ${cab.titulo}`;
    if (elSub) {
      elSub.innerText = cab.subtituloTipo
        ? `${cab.subtituloTipo} — QR Code ativo`
        : `${cab.titulo} — QR Code ativo`;
    }
  }

  const btnEditMma = document.getElementById('btn-editar-mma-nome');
  if (btnEditMma) {
    btnEditMma.style.display = cab.isComanda ? 'inline-flex' : 'none';
  }
  return cab;
}
window.aplicarCabecalhoModalAguardando = aplicarCabecalhoModalAguardando;

function formatarNomeLimpoPedidoModal(pedido) {
  if (!pedido) return 'Balcão';
  if (pedido.garcom_id === 'DELIVERY') {
    return isPedidoRetiradaLocal(pedido) ? `Retirada #${pedido.id}` : `Delivery #${pedido.id}`;
  }
  if (isPedidoFuncionario(pedido)) {
    let fn = extrairNomeLimpoFuncionario(pedido);
    if (!fn || fn.toUpperCase() === 'BALCAO' || fn.toUpperCase() === 'BALCÃO' || fn === 'null') fn = 'Colaborador';
    return `Funcionário: ${fn}`;
  }
  if (isPedidoBalcao(pedido)) {
    return formatarRotuloBalcaoAdmin(pedido, { comIcone: false, comPrefixoComanda: true });
  }
  if (pedido.mesa_numero) {
    const isCom = typeof isPedidoOuMesaComanda === 'function' && isPedidoOuMesaComanda(pedido);
    return typeof formatarNomeLimpoMesaOuComanda === 'function'
      ? formatarNomeLimpoMesaOuComanda(pedido.mesa_numero, isCom, pedido)
      : String(pedido.mesa_numero);
  }
  return 'Balcão';
}
window.formatarNomeLimpoPedidoModal = formatarNomeLimpoPedidoModal;

function obterNomeExibicaoCard(pedido) {
  if (!pedido) return 'Balcão';
  if (pedido.garcom_id === 'DELIVERY') {
    return isPedidoRetiradaLocal(pedido) ? `🛍️ RETIRADA #${pedido.id}` : `🛵 DELIVERY #${pedido.id}`;
  }
  if (isPedidoFuncionario(pedido)) {
    let fn = extrairNomeLimpoFuncionario(pedido);
    if (!fn || fn.toUpperCase() === 'BALCAO' || fn.toUpperCase() === 'BALCÃO' || fn === 'null') fn = 'Colaborador';
    return `Funcionário: ${fn}`;
  }
  if (isPedidoBalcao(pedido)) {
    return formatarRotuloBalcaoAdmin(pedido, { comIcone: true, comPrefixoComanda: true });
  }
  return formatarNomeLimpoPedidoModal(pedido);
}
window.obterNomeExibicaoCard = obterNomeExibicaoCard;

// --- Utilitários de Máscara de Moeda (Ponto e Vírgula Automáticos) ---
function converterMoedaParaFloat(val) {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const str = String(val).trim();
  if (str.includes(',')) {
    const limpo = str.replace(/\./g, '').replace(',', '.');
    const num = parseFloat(limpo);
    return isNaN(num) ? 0 : num;
  }
  const num = parseFloat(str);
  return isNaN(num) ? 0 : num;
}
window.converterMoedaParaFloat = converterMoedaParaFloat;

function formatarMoedaInput(valor) {
  if (valor === undefined || valor === null || valor === '' || isNaN(valor)) return '';
  const num = typeof valor === 'number' ? valor : converterMoedaParaFloat(valor);
  if (num <= 0) return '';
  return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
window.formatarMoedaInput = formatarMoedaInput;

function formatarMoedaInputEvent(input, callback) {
  if (!input) return;
  let digits = input.value.replace(/\D/g, '');
  if (!digits || digits === '0' || digits === '00') {
    input.value = '';
  } else {
    digits = digits.replace(/^0+/, '');
    if (!digits) {
      input.value = '';
    } else {
      const centavos = parseInt(digits, 10);
      const valor = centavos / 100;
      input.value = valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
  }
  try {
    input.setSelectionRange(input.value.length, input.value.length);
  } catch (e) {}
  if (typeof callback === 'function') {
    callback();
  }
}
window.formatarMoedaInputEvent = formatarMoedaInputEvent;

function formatarDescontoFechamentoEvent(input) {
  if (!input) return;
  if (tipoDescontoAdmin === 'porcentagem') {
    let v = input.value.replace(/\D/g, '');
    if (v !== '') {
      let num = parseInt(v, 10);
      if (num > 100) num = 100;
      input.value = num;
    }
    recalcularTotalFechamentoAdmin();
    return;
  }
  formatarMoedaInputEvent(input, recalcularTotalFechamentoAdmin);
}
window.formatarDescontoFechamentoEvent = formatarDescontoFechamentoEvent;

function formatarAcrescimoFechamentoEvent(input) {
  if (!input) return;
  if (tipoAcrescimoAdmin === 'porcentagem') {
    let v = input.value.replace(/\D/g, '');
    if (v !== '') {
      let num = parseInt(v, 10);
      if (num > 100) num = 100;
      input.value = num;
    }
    recalcularTotalFechamentoAdmin();
    return;
  }
  formatarMoedaInputEvent(input, recalcularTotalFechamentoAdmin);
}
window.formatarAcrescimoFechamentoEvent = formatarAcrescimoFechamentoEvent;

function tratarPasteMoeda(e, callback) {
  const pasteData = (e.clipboardData || window.clipboardData)?.getData('text');
  if (!pasteData) return;
  const limpo = pasteData.trim();
  if (/^\d+$/.test(limpo)) {
    e.preventDefault();
    const num = parseInt(limpo, 10);
    e.target.value = num > 0 ? (num).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
    if (typeof callback === 'function') callback();
  }
}
window.tratarPasteMoeda = tratarPasteMoeda;

// --- Controles de Tipo (% ou R$) no Modal de Fechamento ---
let tipoAcrescimoAdmin = 'real'; // Padrão: em R$
let tipoDescontoAdmin = 'real';  // Padrão: em R$
let veioDoFechamento = false; 

function toggleTipoAcrescimo(isPorcentagem) {
  tipoAcrescimoAdmin = isPorcentagem ? 'porcentagem' : 'real';
  const label = document.getElementById('label-acrescimo-admin');
  const input = document.getElementById('fechamento-acrescimo-admin');
  
  if (tipoAcrescimoAdmin === 'real') {
    if (label) label.textContent = 'Acréscimo (R$):';
    if (input) {
      input.placeholder = '0,00';
      if (input.value) {
        const num = parseFloat(input.value) || 0;
        input.value = num > 0 ? formatarMoedaInput(num) : '';
      }
    }
  } else {
    if (label) label.textContent = 'Acréscimo (%):';
    if (input) {
      input.placeholder = 'Valor em %';
      if (input.value) {
        const num = converterMoedaParaFloat(input.value);
        input.value = num > 0 ? Math.min(100, Math.round(num)) : '';
      }
    }
  }
  recalcularTotalFechamentoAdmin();
}
window.toggleTipoAcrescimo = toggleTipoAcrescimo;

function toggleTipoDesconto(isPorcentagem) {
  tipoDescontoAdmin = isPorcentagem ? 'porcentagem' : 'real';
  const label = document.getElementById('label-desconto-admin');
  const input = document.getElementById('fechamento-desconto-admin');
  
  if (tipoDescontoAdmin === 'real') {
    if (label) label.textContent = 'Desconto (R$):';
    if (input) {
      input.placeholder = '0,00';
      if (input.value) {
        const num = parseFloat(input.value) || 0;
        input.value = num > 0 ? formatarMoedaInput(num) : '';
      }
    }
  } else {
    if (label) label.textContent = 'Desconto (%):';
    if (input) {
      input.placeholder = 'Valor em %';
      if (input.value) {
        const num = converterMoedaParaFloat(input.value);
        input.value = num > 0 ? Math.min(100, Math.round(num)) : '';
      }
    }
  }
  recalcularTotalFechamentoAdmin();
}
window.toggleTipoDesconto = toggleTipoDesconto;

// --- Controles de Tipo (% ou R$) no Modal de Opções da Mesa (Ajuste da Conta) ---
let tipoAjusteOpcoesAcrescimo = 'real';
let tipoAjusteOpcoesDesconto = 'real';

function toggleTipoAjusteOpcoes(campo, isPorcento) {
  const isAcresc = campo === 'acrescimo';
  const label = document.getElementById(isAcresc ? 'lbl-tipo-ajuste-acrescimo' : 'lbl-tipo-ajuste-desconto');
  const input = document.getElementById(isAcresc ? 'input-ajuste-acrescimo' : 'input-ajuste-desconto');
  const subtotal = window.subtotalModalOpcoes || 0;

  if (isAcresc) {
    tipoAjusteOpcoesAcrescimo = isPorcento ? 'porcentagem' : 'real';
  } else {
    tipoAjusteOpcoesDesconto = isPorcento ? 'porcentagem' : 'real';
  }

  const modo = isAcresc ? tipoAjusteOpcoesAcrescimo : tipoAjusteOpcoesDesconto;
  const icone = isAcresc ? '➕ Acréscimo' : '➖ Desconto';

  if (modo === 'porcentagem') {
    if (label) label.textContent = `${icone} (%)`;
    if (input) {
      input.placeholder = 'Valor em %';
      const valorAtual = converterMoedaParaFloat(input.value);
      if (valorAtual > 0 && subtotal > 0) {
        const perc = Math.round((valorAtual / subtotal) * 100);
        input.value = perc > 0 ? perc : '';
      } else {
        input.value = '';
      }
    }
  } else {
    if (label) label.textContent = `${icone} (R$)`;
    if (input) {
      input.placeholder = '0,00';
      const percAtual = parseFloat(input.value) || 0;
      if (percAtual > 0 && subtotal > 0) {
        const valorReal = Math.round((subtotal * (percAtual / 100)) * 100) / 100;
        input.value = formatarMoedaInput(valorReal);
      } else {
        input.value = '';
      }
    }
  }
}
window.toggleTipoAjusteOpcoes = toggleTipoAjusteOpcoes;

function formatarInputAjusteOpcoes(campo, input) {
  if (!input) return;
  const modo = campo === 'acrescimo' ? tipoAjusteOpcoesAcrescimo : tipoAjusteOpcoesDesconto;
  if (modo === 'porcentagem') {
    let v = input.value.replace(/\D/g, '');
    if (v !== '') {
      let num = parseInt(v, 10);
      if (num > 100) num = 100;
      input.value = num;
    }
    return;
  }
  formatarMoedaInputEvent(input);
}
window.formatarInputAjusteOpcoes = formatarInputAjusteOpcoes;

function tratarPasteAjusteOpcoes(campo, e) {
  const modo = campo === 'acrescimo' ? tipoAjusteOpcoesAcrescimo : tipoAjusteOpcoesDesconto;
  if (modo !== 'porcentagem') {
    tratarPasteMoeda(e);
  }
}
window.tratarPasteAjusteOpcoes = tratarPasteAjusteOpcoes;

function switchSubTab(sub) {
  subAbaAtiva = sub;
  
  // Limpa o filtro de seleção ao trocar de aba para evitar estados inconsistentes
  filtroSelectMesa = '';
  filtroBuscaMesa = '';
  const inputFiltro = document.getElementById('filtro-mesas');
  if (inputFiltro) inputFiltro.value = '';

  const select = document.getElementById('select-mesas-ativas');
  if (select) {
    select.value = '';
    if (typeof sincronizarFiltroCustomizadoMesas === 'function') sincronizarFiltroCustomizadoMesas();
  }

  // Limpa estados de todos os botões
  document.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.classList.remove('active');
    btn.classList.remove('tab-pisca-atrasado');
    btn.style.background = 'transparent';
    btn.style.color = '#7f8c8d';
    btn.style.border = 'none';
  });

  // Ativa o botão selecionado
  const activeBtn = document.getElementById(`tab-sub-${sub}`);
  if (activeBtn) {
    activeBtn.classList.add('active');
    if (sub === 'garcom') activeBtn.style.background = '#3498db';
    else if (sub === 'balcao') activeBtn.style.background = '#27ae60';
    else if (sub === 'delivery') activeBtn.style.background = '#e67e22';
    activeBtn.style.color = 'white';
  }

  // Alterna visibilidade do conteúdo
  document.querySelectorAll('.sub-tab-content').forEach(content => content.classList.add('hidden'));
  const targetGroup = document.getElementById(`group-${sub}`);
  if (targetGroup) targetGroup.classList.remove('hidden');

  // Atualiza o seletor de mesas para a nova aba
  atualizarSelectMesasAtivas();
  // Re-aplica filtros visuais
  aplicarFiltrosVisuais();
}
let caixaAtual = null;

const audioNotificacao = new Audio('/notificacao.mp3');
let audioDesbloqueado = false;

// Função para preparar áudio no primeiro clique do usuário
function desbloquearAudio() {
  if (audioDesbloqueado) return;
  
  // Tenta tocar e pausar imediatamente para ganhar permissão do navegador
  audioNotificacao.muted = true;
  audioNotificacao.play().then(() => {
    audioNotificacao.pause();
    audioNotificacao.currentTime = 0;
    
    // Agora que temos permissão, verificamos se o som deve estar ativo
    const somMP3 = localStorage.getItem('admin_som_mp3_ativo') !== 'false';
    audioNotificacao.muted = !somMP3;
    
    audioDesbloqueado = true;
    console.log('🔊 Áudio do Admin desbloqueado com sucesso!');
  }).catch(e => {
    console.warn('⚠️ Falha ao desbloquear áudio (clique necessário):', e);
  });
}

// Escuta qualquer clique na página para desbloquear o som
document.addEventListener('click', desbloquearAudio, { once: true });
document.addEventListener('touchstart', desbloquearAudio, { once: true });

// Tecla Enter global na tela de login (funciona em qualquer lugar da página)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const telaLogin = document.getElementById('tela-login-admin');
  if (!telaLogin) return;
  const estaVisivel = telaLogin.style.display !== 'none' && !telaLogin.classList.contains('hidden');
  if (!estaVisivel) return;
  // Ignora se um SweetAlert2 estiver aberto
  if (document.querySelector('.swal2-container')) return;
  e.preventDefault();
  realizarLoginAdmin();
});
let intervalPiscaTitulo = null;
let versaoWebAtualAdmin = (localStorage.getItem('versao_web_admin') && localStorage.getItem('versao_web_admin') !== '1.3.1' && localStorage.getItem('versao_web_admin') !== '1.0.0' && localStorage.getItem('versao_web_admin') !== '5.0.5') ? localStorage.getItem('versao_web_admin') : '';
const NOME_APP_ADMIN = "Guga-Bebidas — Painel Administrativo";
const tituloOriginal = NOME_APP_ADMIN;

function obterVersaoWebAtual() {
  const inWeb = document.getElementById('config-web-version');
  const vInput = (inWeb && inWeb.value && inWeb.value.trim() && inWeb.value.trim() !== '1.0.0' && inWeb.value.trim() !== '1.3.1' && inWeb.value.trim() !== '5.0.5') ? inWeb.value.trim() : '';
  const vStorage = localStorage.getItem('versao_web_admin');
  const vStorageValida = (vStorage && vStorage !== '1.0.0' && vStorage !== '1.3.1' && vStorage !== '5.0.5') ? vStorage : '';
  const vAdminValida = (versaoWebAtualAdmin && versaoWebAtualAdmin !== '1.0.0' && versaoWebAtualAdmin !== '1.3.1' && versaoWebAtualAdmin !== '5.0.5') ? versaoWebAtualAdmin : '';
  return vAdminValida || vStorageValida || vInput || '';
}

function obterTituloNotificacaoAdmin(naoLidas = 0) {
  const v = obterVersaoWebAtual();
  const versaoTxt = v ? ` - V.${v}` : '';
  return `${NOME_APP_ADMIN}${versaoTxt}`;
}

document.addEventListener('DOMContentLoaded', async () => {
  atualizarBadgeNotificacoes();
  // Injeta estilos da aba piscante de alerta de atrasos
  const style = document.createElement('style');
  style.innerHTML = `
    @keyframes blink-alert-red {
      0% { background-color: rgba(231, 76, 60, 0.25); color: #e74c3c; border-color: #e74c3c; box-shadow: 0 0 8px rgba(231, 76, 60, 0.4); }
      50% { background-color: transparent; color: #7f8c8d; border-color: transparent; box-shadow: none; }
      100% { background-color: rgba(231, 76, 60, 0.25); color: #e74c3c; border-color: #e74c3c; box-shadow: 0 0 8px rgba(231, 76, 60, 0.4); }
    }
    .tab-pisca-atrasado {
      animation: blink-alert-red 1.2s infinite !important;
      border: 2px solid #e74c3c !important;
    }
  `;
  document.head.appendChild(style);

  await calcularClockOffset();
  const salvo = localStorage.getItem('admin_logado');
  if (salvo) {
    adminLogado = JSON.parse(salvo);
    const telaLogin = document.getElementById('tela-login-admin');
    if (telaLogin) telaLogin.remove();
    
    // Exibe o widget do WhatsApp apenas quando logado
    const waWidgetContainer = document.getElementById('wa-widget');
    if (waWidgetContainer) waWidgetContainer.style.display = 'block';

    iniciarPainelAdmin();
  }

  // Listener em tempo real no campo de versão web
  const inWebEl = document.getElementById('config-web-version');
  if (inWebEl) {
    inWebEl.addEventListener('input', () => {
      const val = inWebEl.value.trim();
      if (val) {
        versaoWebAtualAdmin = val;
        localStorage.setItem('versao_web_admin', val);
        atualizarBadgeNotificacoes();
      }
    });
  }

  // Carrega configurações de versão e verifica versão do sistema
  carregarVersaoApp();
  verificarVersaoSistema();
  setInterval(() => {
    if (document.hidden) return;
    verificarVersaoSistema();
  }, 5 * 60 * 1000);
});

let recargaEmAndamento = false;

async function limparCacheERecarregar() {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const registration of registrations) {
        await registration.update();
      }
    }
  } catch(e) {
    console.warn('Erro ao limpar caches do SW:', e);
  }
  window.location.reload(true);
}

function executarRecargaPorAtualizacao(novaVersao) {
  if (recargaEmAndamento) return;
  recargaEmAndamento = true;

  if (novaVersao) {
    localStorage.setItem('versao_web_admin', String(novaVersao));
  }

  if (typeof Swal !== 'undefined') {
    Swal.fire({
      title: 'Sistema Atualizado! 🚀',
      text: novaVersao ? `Nova versão (${novaVersao}) aplicada. Recarregando painel administrativo...` : 'Estamos aplicando melhorias e atualizando o painel administrativo...',
      icon: 'info',
      showConfirmButton: false,
      allowOutsideClick: false,
      timer: 2200
    }).then(() => {
      limparCacheERecarregar();
    });
  } else {
    alert('O painel administrativo foi atualizado e será recarregado.');
    limparCacheERecarregar();
  }
}

async function verificarVersaoSistema() {
  try {
    const res = await fetch('/api/versao');
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.versao) {
      const vServidor = (data.versao === '1.0.0' || data.versao === '1.3.1') ? '4.0.0' : String(data.versao);
      const inWeb = document.getElementById('config-web-version');
      if (inWeb && document.activeElement !== inWeb) {
        inWeb.value = vServidor;
      }
      if (versaoWebAtualAdmin !== vServidor) {
        versaoWebAtualAdmin = vServidor;
        localStorage.setItem('versao_web_admin', vServidor);
        atualizarBadgeNotificacoes();
      }
      const versaoSalva = localStorage.getItem('versao_web_admin');
      if (!versaoSalva || versaoSalva === '1.0.0' || versaoSalva === '1.3.1') {
        localStorage.setItem('versao_web_admin', vServidor);
        return;
      }
      if (vServidor !== versaoSalva) {
        console.log(`🔄 Nova versão do sistema encontrada (${vServidor} vs ${versaoSalva}). Recarregando...`);
        executarRecargaPorAtualizacao(vServidor);
      }
    }
  } catch (e) {
    console.error('Erro ao verificar versão do sistema:', e);
  }
}

async function realizarLoginAdmin() {
  const btn = document.getElementById('btn-login-admin');
  if (btn && btn.disabled) return;
  const loginBox = document.querySelector('.login-box');

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Entrando...';
  }

  const usuario = document.getElementById('admin-usuario').value;
  const senha = document.getElementById('admin-senha').value;
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, senha }),
      showLoading: false
    });
    if (res.ok) {
      const data = await res.json();
      adminLogado = data.admin;
      localStorage.setItem('admin_logado', JSON.stringify(adminLogado));
      if (data.token) localStorage.setItem('admin_token', data.token); // Salva token
      location.reload();
    } else {
      await mostrarAlerta("Credenciais inválidas", "Erro de Login", "❌");
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Entrar no Sistema';
      }
    }
  } catch (err) {
    console.error(err);
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Entrar no Sistema';
    }
  }
}

async function logoutAdmin() {
  await fetch('/api/logout', { method: 'POST' });
  localStorage.removeItem('admin_logado');
  localStorage.removeItem('admin_token');
  location.reload();
}

function toggleMostrarSenha(inputId, button) {
  const input = document.getElementById(inputId);
  if (!input) return;
  if (input.type === 'password') {
    input.type = 'text';
    button.innerHTML = '<i class="fa-solid fa-eye-slash"></i>';
  } else {
    input.type = 'password';
    button.innerHTML = '<i class="fa-solid fa-eye"></i>';
  }
}

function gerarSenhaAleatoriaGarcom() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let password = '';
  for (let i = 0; i < 5; i++) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const input = document.getElementById('garcom-senha');
  if (input) {
    input.value = password;
    input.type = 'text';
    const btn = input.nextElementSibling;
    if (btn && btn.tagName === 'BUTTON') {
      btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i>';
    }
    mostrarToast('Senha gerada com sucesso!', 'success');
  }
}

const PRINT_PAPER_KEY = 'admin_print_paper_mm';

function getPrintPaperMm() {
  const raw = localStorage.getItem(PRINT_PAPER_KEY);
  return raw === '80' ? '80' : '58';
}

function aplicarConfiguracaoImpressao() {
  const mm = getPrintPaperMm();
  document.documentElement.classList.toggle('paper-80', mm === '80');
  
  let styleEl = document.getElementById('dynamic-page-size');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamic-page-size';
    document.head.appendChild(styleEl);
  }
  // Força o navegador a tentar puxar essa largura automaticamente na tela de impressão
  styleEl.innerHTML = `@media print { @page { size: ${mm}mm 297mm; margin: 0; } }`;
}

function inicializarConfiguracaoImpressao() {
  aplicarConfiguracaoImpressao();
  const sel = document.getElementById('print-paper-select');
  if (!sel) return;
  sel.value = getPrintPaperMm();
  sel.onchange = () => {
    localStorage.setItem(PRINT_PAPER_KEY, sel.value === '80' ? '80' : '58');
    aplicarConfiguracaoImpressao();
  };
}

// ============================================================================
// MÓDULO DE IMPRESSÃO DIRETA TÉRMICA ESC/POS (ELGIN i7) VIA WEB SERIAL
// ============================================================================
let elginSerialPort = null;
const ELGIN_CONFIG_KEY = 'elgin_i7_config_v1';
let elginConfig = {
  largura: 80,
  baudRate: 115200,
  autoCorte: true,
  autoImprimirFechamento: false,
  msgFestivaAtiva: false,
  msgFestivaTexto: "✨ BOAS FESTAS E UM PRÓSPERO ANO NOVO! ✨",
  gorroNatalAtivo: true
};
window.dadosPreviaCupomAtual = null;

function carregarConfigElgin() {
  try {
    const salvo = localStorage.getItem(ELGIN_CONFIG_KEY);
    if (salvo) {
      elginConfig = Object.assign(elginConfig, JSON.parse(salvo));
    }
  } catch (e) {
    console.warn("Erro ao carregar config da Elgin:", e);
  }
}

function atualizarPreviaMensagemCupom(texto) {
  const container = document.getElementById('previa-msg-cupom-texto');
  const check = document.getElementById('elgin-msg-festiva-ativa');
  if (container) {
    container.textContent = (texto && texto.trim()) ? texto.trim() : "✨ BOAS FESTAS E UM PRÓSPERO ANO NOVO! ✨";
    container.style.opacity = (check && check.checked) ? "1" : "0.4";
  }
}
window.atualizarPreviaMensagemCupom = atualizarPreviaMensagemCupom;

function alternarGorroNatalAdmin(ativo) {
  elginConfig.gorroNatalAtivo = !!ativo;
  localStorage.setItem(ELGIN_CONFIG_KEY, JSON.stringify(elginConfig));
  atualizarVisibilidadeGorroCaixa();
  fetch('/api/config/mensagem-cupom', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ativa: elginConfig.msgFestivaAtiva,
      texto: elginConfig.msgFestivaTexto,
      gorro_caixa_ativo: elginConfig.gorroNatalAtivo
    })
  }).catch(err => console.warn('Sync gorro natal offline:', err));
}
window.alternarGorroNatalAdmin = alternarGorroNatalAdmin;

function atualizarVisibilidadeGorroCaixa() {
  const badge = document.getElementById('caixa-status-badge-admin');
  if (!badge) return;
  const gorroAtivo = (elginConfig.gorroNatalAtivo !== false);
  const gorroSvg = badge.querySelector('.gorro-natal-svg');
  if (gorroAtivo && !gorroSvg) {
    const svgElem = document.createElement('div');
    svgElem.innerHTML = `
      <svg class="gorro-natal-svg" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" title="Feliz Natal!">
        <path d="M14 46 C 16 28, 28 12, 44 14 C 54 15, 59 22, 54 31 C 49 39, 42 41, 38 46 Z" fill="#E50914" />
        <path d="M38 24 C 45 18, 52 20, 52 28 C 48 35, 42 39, 38 46 C 41 40, 44 32, 40 25 Z" fill="#B20710" opacity="0.85" />
        <rect x="8" y="44" width="36" height="11" rx="5.5" fill="#FFFFFF" />
        <circle cx="12" cy="49.5" r="3" fill="#E2E8F0" />
        <circle cx="26" cy="49.5" r="3.5" fill="#E2E8F0" />
        <circle cx="40" cy="49.5" r="3" fill="#E2E8F0" />
        <circle cx="53" cy="33" r="6.5" fill="#FFFFFF" />
        <circle cx="51.5" cy="31.5" r="4.5" fill="#F1F5F9" />
      </svg>
    `.trim();
    badge.insertBefore(svgElem.firstElementChild, badge.firstChild);
  } else if (!gorroAtivo && gorroSvg) {
    gorroSvg.remove();
  }
}

function salvarConfigElgin() {
  try {
    const selLargura = document.getElementById('elgin-largura-select');
    const selBaud = document.getElementById('elgin-baud-select');
    const checkCorte = document.getElementById('elgin-auto-corte');
    const checkAuto = document.getElementById('elgin-imprimir-auto-fechamento');
    const checkMsgFestiva = document.getElementById('elgin-msg-festiva-ativa');
    const txtMsgFestiva = document.getElementById('elgin-msg-festiva-texto');
    const checkGorro = document.getElementById('admin-gorro-natal-ativo');

    if (selLargura) elginConfig.largura = parseInt(selLargura.value, 10);
    if (selBaud) elginConfig.baudRate = parseInt(selBaud.value, 10);
    if (checkCorte) elginConfig.autoCorte = checkCorte.checked;
    if (checkAuto) elginConfig.autoImprimirFechamento = checkAuto.checked;
    if (checkMsgFestiva) elginConfig.msgFestivaAtiva = checkMsgFestiva.checked;
    if (txtMsgFestiva) elginConfig.msgFestivaTexto = txtMsgFestiva.value.trim() || "✨ BOAS FESTAS E UM PRÓSPERO ANO NOVO! ✨";
    if (checkGorro) elginConfig.gorroNatalAtivo = checkGorro.checked;

    localStorage.setItem(ELGIN_CONFIG_KEY, JSON.stringify(elginConfig));
    atualizarPreviaMensagemCupom(elginConfig.msgFestivaTexto);
    atualizarVisibilidadeGorroCaixa();

    // Sincroniza em background com o servidor (PostgreSQL/SQLite)
    fetch('/api/config/mensagem-cupom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ativa: elginConfig.msgFestivaAtiva,
        texto: elginConfig.msgFestivaTexto,
        gorro_caixa_ativo: elginConfig.gorroNatalAtivo
      })
    }).catch(err => console.warn('Sync mensagem cupom offline:', err));

    mostrarToast("⚙️ Configurações salvas com sucesso!");
  } catch (e) {
    console.error("Erro ao salvar config Elgin:", e);
  }
}

function aplicarConfigElginNaUI() {
  carregarConfigElgin();
  const selLargura = document.getElementById('elgin-largura-select');
  const selBaud = document.getElementById('elgin-baud-select');
  const checkCorte = document.getElementById('elgin-auto-corte');
  const checkAuto = document.getElementById('elgin-imprimir-auto-fechamento');
  const checkMsgFestiva = document.getElementById('elgin-msg-festiva-ativa');
  const txtMsgFestiva = document.getElementById('elgin-msg-festiva-texto');
  const checkGorro = document.getElementById('admin-gorro-natal-ativo');

  if (selLargura) selLargura.value = String(elginConfig.largura || 80);
  if (selBaud) selBaud.value = String(elginConfig.baudRate || 115200);
  if (checkCorte) checkCorte.checked = (elginConfig.autoCorte !== false);
  if (checkAuto) checkAuto.checked = !!elginConfig.autoImprimirFechamento;
  if (checkMsgFestiva) checkMsgFestiva.checked = !!elginConfig.msgFestivaAtiva;
  if (txtMsgFestiva) txtMsgFestiva.value = elginConfig.msgFestivaTexto || "✨ BOAS FESTAS E UM PRÓSPERO ANO NOVO! ✨";
  if (checkGorro) checkGorro.checked = (elginConfig.gorroNatalAtivo !== false);

  atualizarPreviaMensagemCupom(elginConfig.msgFestivaTexto);
  atualizarStatusElginUI();
  atualizarVisibilidadeGorroCaixa();
}

async function inicializarConfiguracaoElgin() {
  aplicarConfigElginNaUI();
  try {
    const res = await fetch('/api/config/mensagem-cupom');
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.ativa === 'boolean') {
        elginConfig.msgFestivaAtiva = data.ativa;
        if (data.texto) elginConfig.msgFestivaTexto = data.texto;
        if (data.gorro_caixa_ativo !== undefined) elginConfig.gorroNatalAtivo = data.gorro_caixa_ativo;
        localStorage.setItem(ELGIN_CONFIG_KEY, JSON.stringify(elginConfig));
        aplicarConfigElginNaUI();
      }
    }
  } catch (e) {
    // Modo offline continua com cache local
  }
  await verificarAutoConexaoElgin();
}

async function verificarAutoConexaoElgin() {
  if (!('serial' in navigator)) {
    atualizarStatusElginUI();
    return;
  }
  try {
    const ports = await navigator.serial.getPorts();
    if (ports && ports.length > 0) {
      elginSerialPort = ports[0];
      const baud = parseInt(elginConfig.baudRate || 115200, 10);
      try {
        if (!elginSerialPort.readable) {
          await elginSerialPort.open({ baudRate: baud });
        }
      } catch (errOpen) {
        console.log("Porta Elgin detectada (já aberta ou ocupada):", errOpen);
      }
    }
  } catch (e) {
    console.warn("Verificação de porta Elgin:", e);
  } finally {
    atualizarStatusElginUI();
  }
}

async function conectarElginSerial() {
  if (!('serial' in navigator)) {
    await mostrarAlerta(
      "Seu navegador atual não possui suporte à Web Serial.<br><br>Para usar a impressão direta sem janelas do navegador, utilize o <b>Google Chrome</b> ou <b>Microsoft Edge</b> no computador.",
      "Navegador não suportado",
      "⚠️"
    );
    return false;
  }

  try {
    const baud = parseInt(elginConfig.baudRate || 115200, 10);
    elginSerialPort = await navigator.serial.requestPort();
    try {
      if (!elginSerialPort.readable) {
        await elginSerialPort.open({ baudRate: baud });
      }
    } catch (openErr) {
      console.warn("Erro ao abrir porta Elgin:", openErr);
    }

    localStorage.setItem('elgin_conectada', 'true');
    atualizarStatusElginUI();
    mostrarToast("✅ Impressora Elgin i7 conectada com sucesso!");
    return true;
  } catch (err) {
    if (err.name !== 'NotFoundError') {
      console.error("Erro ao selecionar porta Elgin:", err);
      mostrarAlerta("Não foi possível conectar na porta da impressora: " + err.message, "Erro", "❌");
    }
    atualizarStatusElginUI();
    return false;
  }
}

async function desconectarElginSerial() {
  if (elginSerialPort) {
    try {
      if (elginSerialPort.readable) {
        await elginSerialPort.close();
      }
    } catch (e) {
      console.warn("Erro ao fechar porta Elgin:", e);
    }
    elginSerialPort = null;
    localStorage.removeItem('elgin_conectada');
    mostrarToast("🔌 Elgin i7 desconectada.");
    atualizarStatusElginUI();
  }
}

function atualizarStatusElginUI() {
  const isConectada = !!(elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable));

  const tag = document.getElementById('elgin-status-tag');
  const dot = document.getElementById('elgin-status-dot');
  const label = document.getElementById('elgin-status-label');
  const btnConectar = document.getElementById('btn-conectar-elgin');
  const btnDesconectar = document.getElementById('btn-desconectar-elgin');

  if (tag && dot && label) {
    if (isConectada) {
      tag.style.background = '#dcfce7';
      tag.style.color = '#15803d';
      tag.style.border = '1px solid #bbf7d0';
      dot.style.background = '#22c55e';
      label.innerText = '🟢 Conectada (Pronta)';
      if (btnConectar) btnConectar.style.display = 'none';
      if (btnDesconectar) btnDesconectar.style.display = 'inline-flex';
    } else {
      tag.style.background = '#fee2e2';
      tag.style.color = '#dc2626';
      tag.style.border = '1px solid #fecaca';
      dot.style.background = '#dc2626';
      label.innerText = '🔴 Desconectada';
      if (btnConectar) btnConectar.style.display = 'inline-flex';
      if (btnDesconectar) btnDesconectar.style.display = 'none';
    }
  }

  const headerLed = document.getElementById('header-elgin-led');
  if (headerLed) {
    headerLed.style.background = isConectada ? '#22c55e' : '#ef4444';
  }

  const headerBadge = document.getElementById('header-elgin-badge');
  if (headerBadge) {
    headerBadge.style.borderColor = isConectada ? 'rgba(34, 197, 94, 0.5)' : 'rgba(255, 255, 255, 0.2)';
    headerBadge.title = isConectada ? 'Elgin i7: Conectada (Pronta)' : 'Elgin i7: Desconectada (Clique para configurar)';
  }

  const btnReal = document.getElementById('btn-imprimir-real-previa');
  if (btnReal) {
    if (isConectada) {
      btnReal.innerHTML = '⚡ Imprimir Cupom (Elgin)';
      btnReal.title = 'Imprime instantaneamente na Elgin i7 sem tela do navegador';
    } else {
      btnReal.innerHTML = '🖨️ Imprimir Cupom';
      btnReal.title = 'Imprimir cupom';
    }
  }
}

async function enviarBytesElgin(bytes) {
  if (!elginSerialPort) {
    const conectou = await conectarElginSerial();
    if (!conectou) return false;
  }

  try {
    if (!elginSerialPort.writable) {
      const baud = parseInt(elginConfig.baudRate || 115200, 10);
      await elginSerialPort.open({ baudRate: baud });
    }

    const writer = elginSerialPort.writable.getWriter();
    const data = new Uint8Array(bytes);
    await writer.write(data);
    writer.releaseLock();
    return true;
  } catch (err) {
    console.error("Erro ao enviar bytes para a Elgin:", err);
    mostrarAlerta("Falha de comunicação com a Elgin i7: " + err.message, "Erro de Impressão", "❌");
    return false;
  }
}

function removerAcentosTexto(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E\n\r]/g, "");
}

function padLinhaElgin(esquerda, direita, larguraTotal = 48) {
  esquerda = String(esquerda || '');
  direita = String(direita || '');
  const espacosNecessarios = larguraTotal - esquerda.length - direita.length;
  if (espacosNecessarios <= 0) {
    return (esquerda + ' ' + direita).substring(0, larguraTotal);
  }
  return esquerda + ' '.repeat(espacosNecessarios) + direita;
}

function centralizarLinhaElgin(texto, larguraTotal = 48) {
  texto = String(texto || '').trim();
  if (texto.length >= larguraTotal) return texto.substring(0, larguraTotal);
  const margem = Math.floor((larguraTotal - texto.length) / 2);
  return ' '.repeat(margem) + texto;
}

function gerarBytesEscPosPedido(pedido, itens) {
  const largura = parseInt(elginConfig.largura || 80, 10);
  const colunas = (largura === 58) ? 32 : 48;
  const divisor = '='.repeat(colunas);
  const divisorFino = '-'.repeat(colunas);

  const isBalcaoOuDelivery = pedido.garcom_id === 'DELIVERY' || !pedido.mesa_numero || String(pedido.mesa_numero).toUpperCase().includes('BALC') || pedido.mesa_tipo === 'balcao' || (!pedido.mesa_id && !pedido.mesa_numero);
  const isDelivery = (pedido.garcom_id === 'DELIVERY');
  const nomeMesa = removerAcentosTexto(formatarNomeMesaHistorico(pedido)).toUpperCase();

  const isCancelado = (pedido.status === 'cancelado');
  const itensFiltrados = (isCancelado || (itens || []).every(i => i.status === 'cancelado'))
    ? (itens || [])
    : (itens || []).filter(i => i.status !== 'cancelado');
  const subtotal = itensFiltrados.reduce((sum, i) => sum + ((i.preco || 0) * (i.quantidade || 1)), 0);

  const isFuncionario = isPedidoFuncionario(pedido);
  let funcNomeRaw = extrairNomeLimpoFuncionario(pedido);
  if (!funcNomeRaw || funcNomeRaw.toUpperCase() === 'BALCAO' || funcNomeRaw.toUpperCase() === 'BALCÃO' || funcNomeRaw === 'null') funcNomeRaw = 'COLABORADOR';
  const funcNome = removerAcentosTexto(funcNomeRaw).toUpperCase();

  if (isFuncionario) {
    const acrescimo = pedido.acrescimo || 0;
    const desconto = pedido.desconto || 0;
    let diariaVal = (pedido.valor_diaria !== undefined && pedido.valor_diaria !== null && pedido.valor_diaria !== '') ? parseFloat(pedido.valor_diaria) : 0;
    if (!diariaVal && pedido.valor_recebido) {
      diariaVal = parseFloat(pedido.valor_recebido) || 0;
    }
    const totalConsumo = subtotal + acrescimo - desconto;
    const liquidoVal = diariaVal > 0 ? (diariaVal - totalConsumo) : 0;
    const isSaldoPositivo = liquidoVal >= 0;

    let str = '';
    str += '\x1B\x40'; // Reset ESC/POS
    str += '\x1B\x61\x01'; // Centralizado
    str += '\x1B\x45\x01'; // Negrito ON
    str += '\x1D\x21\x01'; // Dobro de altura
    str += 'GUGA BEBIDAS\n';
    str += '\x1D\x21\x00'; // Normal
    str += (isCancelado ? 'PEDIDO FUNCIONARIO CANCELADO\n' : '*** ACERTO DE DIARIA (STAFF) ***\n');
    str += '\x1B\x45\x00'; // Negrito OFF
    str += divisor + '\n';

    str += '\x1B\x61\x00'; // Alinhado à esquerda
    str += '\x1B\x45\x01';
    str += padLinhaElgin('FUNCIONARIO:', funcNome, colunas) + '\n';
    str += '\x1B\x45\x00';
    str += padLinhaElgin('DATA/HORA:', new Date().toLocaleString('pt-BR'), colunas) + '\n';
    str += padLinhaElgin('COMANDA:', `#${pedido.id}`, colunas) + '\n';
    str += divisorFino + '\n';

    str += '\x1B\x45\x01';
    if (colunas === 32) {
      str += padLinhaElgin(isCancelado ? 'QTD ITEM (CANCELADO)' : 'QTD ITEM', 'TOTAL', colunas) + '\n';
    } else {
      str += padLinhaElgin(isCancelado ? 'QTD  DESCRICAO (CANCELADO)' : 'QTD  DESCRICAO', 'TOTAL (R$)', colunas) + '\n';
    }
    str += '\x1B\x45\x00';
    str += divisorFino + '\n';

    itensFiltrados.forEach(item => {
      const qtdStr = `${item.quantidade || 1}x `;
      const totalItem = ((item.preco || 0) * (item.quantidade || 1)).toFixed(2);
      let nomeItem = removerAcentosTexto(item.nome || item.produto_nome || 'Item');
      if (colunas === 32) {
        if (nomeItem.length > 18) nomeItem = nomeItem.substring(0, 18);
        str += padLinhaElgin(`${qtdStr}${nomeItem}`, totalItem, colunas) + '\n';
      } else {
        if (nomeItem.length > 30) nomeItem = nomeItem.substring(0, 30);
        str += padLinhaElgin(`${qtdStr}${nomeItem}`, totalItem, colunas) + '\n';
      }
    });

    str += divisorFino + '\n';
    str += padLinhaElgin('TOTAL CONSUMO:', `R$ ${totalConsumo.toFixed(2)}`, colunas) + '\n';
    str += padLinhaElgin('TAXA SERVICO:', 'ISENTA (0%)', colunas) + '\n';
    if (acrescimo > 0) str += padLinhaElgin('ACRESCIMO:', `R$ ${acrescimo.toFixed(2)}`, colunas) + '\n';
    if (desconto > 0) str += padLinhaElgin('DESCONTO:', `- R$ ${desconto.toFixed(2)}`, colunas) + '\n';
    str += divisor + '\n';

    if (isCancelado) {
      str += '\x1B\x45\x01';
      str += '\x1D\x21\x01';
      str += padLinhaElgin('STATUS:', 'CANCELADO', colunas) + '\n';
      str += '\x1D\x21\x00';
      str += '\x1B\x45\x00';
      str += padLinhaElgin('SITUACAO:', 'SEM DESCONTO NA DIARIA', colunas) + '\n';
    } else if (diariaVal > 0) {
      str += padLinhaElgin('(+) DIARIA BRUTA:', `R$ ${diariaVal.toFixed(2)}`, colunas) + '\n';
      str += padLinhaElgin('(-) DESC. CONSUMO:', `- R$ ${totalConsumo.toFixed(2)}`, colunas) + '\n';
      str += divisorFino + '\n';
      str += '\x1B\x45\x01';
      str += '\x1D\x21\x01';
      const rotuloFin = isSaldoPositivo ? 'LIQUIDO A PAGAR:' : 'SALDO DEVEDOR:';
      str += padLinhaElgin(rotuloFin, `R$ ${Math.abs(liquidoVal).toFixed(2)}`, colunas) + '\n';
      str += '\x1D\x21\x00';
      str += '\x1B\x45\x00';
    } else {
      str += '\x1B\x45\x01';
      str += '\x1D\x21\x01';
      str += padLinhaElgin('TOTAL DESCONTADO:', `R$ ${totalConsumo.toFixed(2)}`, colunas) + '\n';
      str += '\x1D\x21\x00';
      str += '\x1B\x45\x00';
    }

    if (!isCancelado) {
      str += divisor + '\n';
      str += padLinhaElgin('PAGAMENTO:', 'DESCONTO NA DIARIA', colunas) + '\n';
      str += divisorFino + '\n';

      // Assinatura do colaborador
      str += '\x1B\x61\x01'; // Centralizado
      str += '\n\n';
      str += '_'.repeat(Math.min(30, colunas - 4)) + '\n';
      str += funcNome + '\n';
      str += 'Assinatura do Colaborador\n\n';
    }

    str += '\x1B\x61\x01'; // Centralizado
    str += (isCancelado ? 'PEDIDO FUNCIONARIO CANCELADO\n' : 'COMPROVANTE DE ACERTO DE TURNO\n');
    str += 'GuGA Bebidas - Gestao Interna\n';
    str += '\n\n\n\n';

    if (elginConfig.autoCorte !== false) {
      str += '\x1D\x56\x00';
    }

    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      bytes.push(str.charCodeAt(i) & 0xFF);
    }
    return bytes;
  }

  let cobrarTaxaNoCupom = true;
  if (pedido.cobrar_taxa !== undefined && pedido.cobrar_taxa !== null) {
    cobrarTaxaNoCupom = (pedido.cobrar_taxa == 1 || pedido.cobrar_taxa === true);
  } else if (pedidosStatusTaxa[pedido.id] !== undefined) {
    cobrarTaxaNoCupom = pedidosStatusTaxa[pedido.id];
  }

  const acrescimo = pedido.acrescimo || 0;
  const desconto = pedido.desconto || 0;
  const taxaDeliveryVal = (pedido.taxa_entrega !== undefined && pedido.taxa_entrega !== null) ? parseFloat(pedido.taxa_entrega) : 3.00;
  const taxa = cobrarTaxaNoCupom ? (isDelivery ? taxaDeliveryVal : subtotal * 0.10) : 0;
  const totalGeral = subtotal + taxa + acrescimo - desconto;

  let pagoAgora = totalGeral;
  if (pedido.isFracaoPagamento) {
    pagoAgora = pedido.valor_por_pessoa || (totalGeral / (pedido.num_pessoas || 1));
  } else if (pedido.isFechamentoFinal) {
    const pagoAnterior = pedido.pago_parcial || 0;
    pagoAgora = totalGeral - pagoAnterior;
  }

  let str = '';
  // Reset ESC/POS
  str += '\x1B\x40';

  // Cabeçalho
  str += '\x1B\x61\x01'; // Centralizado
  str += '\x1B\x45\x01'; // Negrito ON
  str += '\x1D\x21\x01'; // Dobro de altura
  str += 'GUGA BEBIDAS\n';
  str += '\x1D\x21\x00'; // Tamanho normal
  str += 'SISTEMA DE GESTAO\n';
  str += '\x1B\x45\x00'; // Negrito OFF
  str += divisor + '\n';

  // Informações do Pedido
  str += '\x1B\x61\x00'; // Alinhado à esquerda
  str += '\x1B\x45\x01';
  str += padLinhaElgin(`PEDIDO: #${pedido.id}`, nomeMesa, colunas) + '\n';
  str += '\x1B\x45\x00';
  const dataFormatada = new Date().toLocaleString('pt-BR');
  str += padLinhaElgin('DATA:', dataFormatada, colunas) + '\n';
  const atendente = removerAcentosTexto(pedido.garcom_nome || pedido.garcom_id || 'Administrador');
  str += padLinhaElgin('ATENDENTE:', atendente, colunas) + '\n';
  str += divisorFino + '\n';

  // Cabeçalho dos Itens
  str += '\x1B\x45\x01';
  if (colunas === 32) {
    str += padLinhaElgin('QTD ITEM', 'TOTAL', colunas) + '\n';
  } else {
    str += padLinhaElgin('QTD  DESCRICAO', 'TOTAL (R$)', colunas) + '\n';
  }
  str += '\x1B\x45\x00';
  str += divisorFino + '\n';

  // Itens
  itensFiltrados.forEach(item => {
    const qtdStr = `${item.quantidade || 1}x `;
    const totalItem = ((item.preco || 0) * (item.quantidade || 1)).toFixed(2);
    let nomeItem = removerAcentosTexto(item.nome || item.produto_nome || 'Item');

    if (colunas === 32) {
      if (nomeItem.length > 18) nomeItem = nomeItem.substring(0, 18);
      str += padLinhaElgin(`${qtdStr}${nomeItem}`, totalItem, colunas) + '\n';
    } else {
      if (nomeItem.length > 30) nomeItem = nomeItem.substring(0, 30);
      str += padLinhaElgin(`${qtdStr}${nomeItem}`, totalItem, colunas) + '\n';
    }
  });

  str += divisorFino + '\n';

  // Totais
  str += padLinhaElgin('SUBTOTAL:', `R$ ${subtotal.toFixed(2)}`, colunas) + '\n';
  const rotuloTaxa = isDelivery ? 'TAXA ENTREGA:' : `TAXA SERVICO (${cobrarTaxaNoCupom ? '10%' : 'OFF'}):`;
  str += padLinhaElgin(rotuloTaxa, `R$ ${taxa.toFixed(2)}`, colunas) + '\n';

  if (acrescimo > 0) {
    str += padLinhaElgin('ACRESCIMO:', `R$ ${acrescimo.toFixed(2)}`, colunas) + '\n';
  }
  if (desconto > 0) {
    str += padLinhaElgin('DESCONTO:', `- R$ ${desconto.toFixed(2)}`, colunas) + '\n';
  }

  str += divisor + '\n';
  str += '\x1B\x45\x01'; // Negrito
  str += '\x1D\x21\x01'; // Dobro de altura
  str += padLinhaElgin('TOTAL:', `R$ ${pagoAgora.toFixed(2)}`, colunas) + '\n';
  str += '\x1D\x21\x00'; // Normal
  str += '\x1B\x45\x00';
  str += divisor + '\n';

  // Forma de Pagamento
  const formaPagto = removerAcentosTexto(pedido.forma_pagamento || 'Nao informada').toUpperCase();
  str += padLinhaElgin('PAGAMENTO:', formaPagto, colunas) + '\n';
  if (pedido.valor_recebido && pedido.valor_recebido > 0) {
    str += padLinhaElgin('VALOR RECEBIDO:', `R$ ${parseFloat(pedido.valor_recebido).toFixed(2)}`, colunas) + '\n';
  }
  if (pedido.troco && pedido.troco > 0) {
    str += padLinhaElgin('TROCO:', `R$ ${parseFloat(pedido.troco).toFixed(2)}`, colunas) + '\n';
  }

  // Rodapé
  str += divisorFino + '\n';
  str += '\x1B\x61\x01'; // Centralizado
  if (typeof elginConfig !== 'undefined' && elginConfig.msgFestivaAtiva && elginConfig.msgFestivaTexto) {
    str += removerAcentosTexto(elginConfig.msgFestivaTexto.toUpperCase()) + '\n';
    str += divisorFino + '\n';
  }
  str += 'OBRIGADO PELA PREFERENCIA!\n';
  str += 'GuGA Bebidas - Sistema de Gestao\n';
  str += '\n\n\n\n'; // Avanço do papel térmico

  // Guilhotina (Corte de papel)
  if (elginConfig.autoCorte !== false) {
    str += '\x1D\x56\x00'; // GS V 0 (Corte completo)
  }

  // Converter para Array de Bytes
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    bytes.push(str.charCodeAt(i) & 0xFF);
  }
  return bytes;
}

async function imprimirDiretoElgin(pedido, itens) {
  if (!elginSerialPort) {
    const resp = await mostrarConfirmacao(
      "A impressora <b>Elgin i7</b> não está conectada no momento.<br><br>Deseja imprimir usando a janela do navegador agora?",
      "Elgin i7 Desconectada",
      "🖨️ Imprimir no Navegador",
      "🔌 Conectar Elgin",
      "⚠️"
    );
    if (resp) {
      imprimirCupom(pedido, itens, false, true);
    } else {
      const conectou = await conectarElginSerial();
      if (conectou) {
        await imprimirDiretoElgin(pedido, itens);
      }
    }
    return;
  }

  try {
    const bytes = gerarBytesEscPosPedido(pedido, itens);
    const ok = await enviarBytesElgin(bytes);
    if (ok) {
      mostrarToast("⚡ Cupom impresso na Elgin i7 com sucesso!", "success", "Elgin i7");
    }
  } catch (err) {
    console.error("Erro na impressão direta Elgin:", err);
    mostrarAlerta("Erro ao imprimir na Elgin: " + err.message, "Erro", "❌");
  }
}

function converterHtmlParaTextoBobina(html, larguraTotal = 48) {
  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;
  
  const divs = tempDiv.querySelectorAll('div, p, h1, h2, h3, h4, tr');
  divs.forEach(d => {
    d.after(document.createTextNode('\n'));
  });
  const brs = tempDiv.querySelectorAll('br');
  brs.forEach(b => {
    b.replaceWith(document.createTextNode('\n'));
  });

  let raw = tempDiv.innerText || tempDiv.textContent || '';
  const linhas = raw.split('\n');
  let textoFinal = '';
  
  linhas.forEach(linha => {
    const limpa = removerAcentosTexto(linha.trim());
    if (limpa) {
      textoFinal += limpa + '\n';
    }
  });
  return textoFinal;
}

async function imprimirRelatorioElgin(html) {
  if (!elginSerialPort || !elginSerialPort.writable) return false;
  try {
    const colunas = (elginConfig.largura === 58) ? 32 : 48;
    let texto = '\x1B\x40'; // Reset ESC/POS
    texto += '\x1B\x61\x00'; // Left
    texto += converterHtmlParaTextoBobina(html, colunas);
    texto += '\n\n\n\n';
    if (elginConfig.autoCorte !== false) {
      texto += '\x1D\x56\x00'; // Corte
    }
    const bytes = [];
    for (let i = 0; i < texto.length; i++) {
      bytes.push(texto.charCodeAt(i) & 0xFF);
    }
    return await enviarBytesElgin(bytes);
  } catch (e) {
    console.error("Erro ao imprimir relatório na Elgin:", e);
    return false;
  }
}

async function testarImpressaoElgin() {
  if (!elginSerialPort || !elginSerialPort.writable) {
    const conectou = await conectarElginSerial();
    if (!conectou) return;
  }
  
  const largura = parseInt(elginConfig.largura || 80, 10);
  const colunas = (largura === 58) ? 32 : 48;
  const divisor = '='.repeat(colunas);
  const divisorFino = '-'.repeat(colunas);

  let texto = '';
  texto += '\x1B\x40'; // Init ESC/POS
  texto += '\x1B\x61\x01'; // Center
  texto += '\x1B\x45\x01'; // Bold ON
  texto += 'GUGA BEBIDAS\n';
  texto += '\x1B\x45\x00'; // Bold OFF
  texto += 'TESTE DE COMUNICACAO ESC/POS\n';
  texto += 'IMPRESSORA ELGIN i7\n';
  texto += divisor + '\n';
  texto += '\x1B\x61\x00'; // Left
  texto += `DATA/HORA: ${new Date().toLocaleString('pt-BR')}\n`;
  texto += `LARGURA: ${largura}mm (${colunas} colunas)\n`;
  texto += `BAUD RATE: ${elginConfig.baudRate || 115200} bps\n`;
  texto += divisorFino + '\n';
  texto += padLinhaElgin('ITEM DE TESTE (QTD)', 'TOTAL', colunas) + '\n';
  texto += divisorFino + '\n';
  texto += padLinhaElgin('Cerveja Lata 350ml (2x)', '12.00', colunas) + '\n';
  texto += padLinhaElgin('Porcao Batata Frita (1x)', '25.00', colunas) + '\n';
  texto += divisorFino + '\n';
  texto += padLinhaElgin('TOTAL DE TESTE:', 'R$ 37.00', colunas) + '\n';
  texto += divisor + '\n';
  texto += '\x1B\x61\x01'; // Center
  texto += '\x1B\x45\x01'; // Bold ON
  texto += 'COMUNICACAO E CORTE 100% OK!\n';
  texto += '\x1B\x45\x00'; // Bold OFF
  texto += 'GuGA Bebidas - Sistema de Gestao\n';
  texto += '\n\n\n\n';

  if (elginConfig.autoCorte !== false) {
    texto += '\x1D\x56\x00'; // Corte completo
  }

  const bytes = [];
  for (let i = 0; i < texto.length; i++) {
    bytes.push(texto.charCodeAt(i) & 0xFF);
  }

  const ok = await enviarBytesElgin(bytes);
  if (ok) {
    mostrarToast("✅ Cupom de teste enviado com sucesso para a Elgin i7!", "success", "Elgin i7");
  }
}

function dispararImpressaoNavegadorModal() {
  const dados = window.dadosPreviaCupomAtual;
  fecharPreviaCupom();
  if (dados && dados.pedido) {
    imprimirCupom(dados.pedido, dados.itens, false, true);
    return;
  }
  if (dados && dados.html) {
    const container = document.getElementById('cupom-impressao');
    if (container) {
      container.innerHTML = dados.html;
      aplicarConfiguracaoImpressao();
      setTimeout(() => { window.print(); }, 250);
      return;
    }
  }
  setTimeout(() => { window.print(); }, 250);
}

async function iniciarPainelAdmin() {
  inicializarConfiguracaoImpressao();
  inicializarConfiguracaoElgin();
  inicializarConfiguracaoSom(); 
  carregarSonsApps();
  solicitarPermissaoNotificacao();
  carregarNotificacoes();
  
  // Define o estado inicial padrão
  abaAtiva = 'ativos';
  subAbaAtiva = 'garcom';
  switchTab('ativos', { skipFetch: true }); 
  switchSubTab('garcom');

  await carregarConfigCategoriasCozinha(); 
  await carregarConfigCategoriasChurrasco(); 
  carregarPedidos();
  carregarCardapio();
  carregarStatusCaixa();
  carregarStatusDelivery();
  carregarStatusCardapio();
  carregarStatusMesasCompartilhadas();
  carregarStatusWhatsApp(); 
  setInterval(() => {
    if (document.hidden) return;
    carregarStatusWhatsApp();
  }, 300000); // Sincroniza o status da conexão a cada 5 minutos

  // Listener para sincronizar o estado da aba assim que o iframe do WhatsApp carregar
  const zapIframe = document.getElementById('whatsapp-iframe');
  if (zapIframe) {
    zapIframe.onload = () => {
      const sincronizarEstado = () => {
        if (zapIframe.contentWindow) {

          zapIframe.contentWindow.postMessage({ type: 'tab_change', active: (abaAtiva === 'whatsapp') }, '*');
        }
      };
      sincronizarEstado();
      setTimeout(sincronizarEstado, 500);
      setTimeout(sincronizarEstado, 1500);
      setTimeout(sincronizarEstado, 3000);
      setTimeout(sincronizarEstado, 5000);
    };
  }

  carregarDadosConfig(); 
  carregarConfiguracoesToasts();
  configurarPusher();
  window.addEventListener('focus', () => pararPiscarTitulo());
  document.addEventListener('click', () => pararPiscarTitulo());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pararPiscarTitulo(); });
  
  // Listener para imprimir cupom parcial direto do modal de edição
  const btnImprimir = document.getElementById('btn-imprimir-edicao');
  if (btnImprimir) {
    btnImprimir.onclick = () => {
      if (pedidoEmEdicao && itensEmEdicao) {
        // Se houver itens selecionados, imprime apenas eles. Caso contrário, imprime tudo do modal.
        const selecionados = itensEmEdicao.filter(i => i.selecionado);
        const itensParaImprimir = selecionados.length > 0 ? selecionados : itensEmEdicao;
        
        if (selecionados.length > 0) {
            mostrarToast("🖨️ Imprimindo apenas itens selecionados...");
        }

        // Cria um mock para indicar que é uma impressão parcial de itens
        const pedidoMock = {
          ...pedidoEmEdicao,
          isImpressaoParcialItens: true
        };
          
        (async () => {
          const htmlPrevia = await imprimirCupom(pedidoMock, itensParaImprimir, true);
          document.getElementById('conteudo-previa-bobina').innerHTML = htmlPrevia;
          
          const btnReal = document.getElementById('btn-imprimir-real-previa');
          btnReal.onclick = function() {
            imprimirCupom(pedidoMock, itensParaImprimir);
            fecharPreviaCupom();
          };
          
          document.getElementById('titulo-modal-previa').innerText = '📄 Prévia do Cupom (Pré-Conta)';
          document.getElementById('modal-previa-cupom').style.display = 'flex';
        })();
      }
    };
  }

  // Listener para scroll horizontal nas categorias com o mouse
  const catScroll = document.getElementById('edit-menu-categorias');
  if (catScroll) {
    catScroll.addEventListener('wheel', (e) => {
      e.preventDefault();
      catScroll.scrollLeft += e.deltaY;
    });
  }

  setInterval(() => {
    atualizarCronometrosPedidos();
  }, 10000); // Atualiza a cada 10 segundos para maior precisão

  // Força a verificação de atrasos no banco a cada 5 minutos (apenas se aba ativa)
  setInterval(() => {
    if (document.hidden) return;
    if (localStorage.getItem('admin_token')) {
      fetch('/api/pedidos?ping=1').catch(e => console.warn('Erro ao pingar pedidos para checar atrasos:', e.message));
    }
  }, 300000);

  // Sincroniza periodicamente para garantir que o iframe não perca o estado de segundo plano
  setInterval(() => {
    const zapIframe = document.getElementById('whatsapp-iframe');
    if (zapIframe && zapIframe.contentWindow) {
      zapIframe.contentWindow.postMessage({ type: 'tab_change', active: (abaAtiva === 'whatsapp') }, '*');
    }
  }, 30000);
}

let temEdicoesLocaisNaoSalvas = false;
let termoBuscaEdicao = '';

let debounceBuscaEdicao = null;
function filtrarMenuEdicao(termo) {
  termoBuscaEdicao = (termo || '').toLowerCase().trim();
  if (debounceBuscaEdicao) clearTimeout(debounceBuscaEdicao);
  debounceBuscaEdicao = setTimeout(() => {
    renderizarMenuEdicao(categoriaEdicaoAtual);
  }, 100);
}

async function mudarQtdItem(index, qtd) { 
  const novaQtd = parseInt(qtd);
  const itemNoPedido = itensEmEdicao[index];
  if (!itemNoPedido) return;
  
  const itemNoMenu = cardapio.find(m => m.id === itemNoPedido.menu_id);

  if (novaQtd > itemNoPedido.quantidade && itemNoMenu && itemNoMenu.estoque !== -1) {
    if (novaQtd > itemNoMenu.estoque + itemNoPedido.quantidade) {
      await mostrarAlerta(`Estoque insuficiente! Você pode adicionar no máximo mais ${itemNoMenu.estoque} unidades deste item.`, "Estoque", "📦");
      renderizarItensEdicao();
      return;
    }
  }

  temEdicoesLocaisNaoSalvas = true;

  if (novaQtd <= 0) {
    itensEmEdicao.splice(index, 1);
  } else if (novaQtd > itemNoPedido.quantidade) {
    // Se o item já foi entregue ou está pronto e estamos AUMENTANDO a quantidade,
    // não alteramos a linha entregue diretamente, adicionamos a diferença como pendente.
    if (itemNoPedido.status === 'entregue' || itemNoPedido.status === 'pronto') {
      const diferenca = novaQtd - itemNoPedido.quantidade;
      const agoraNovoItem = new Date().toISOString();
      const existPendente = itensEmEdicao.find(i => 
        i.menu_id === itemNoPedido.menu_id && 
        i.status === 'pendente' && 
        (i.observacao || '') === (itemNoPedido.observacao || '')
      );
      if (existPendente) {
        existPendente.quantidade += diferenca;
        if (!existPendente.created_at) existPendente.created_at = agoraNovoItem;
      } else {
        itensEmEdicao.push({
          ...itemNoPedido,
          id: undefined,
          quantidade: diferenca,
          status: 'pendente',
          created_at: agoraNovoItem,
          selecionado: false
        });
      }
    } else {
      itemNoPedido.quantidade = novaQtd;
      if (itemNoPedido.status === 'pendente' && !itemNoPedido.created_at) {
        itemNoPedido.created_at = new Date().toISOString();
      }
    }
  } else {
    // Redução de quantidade de qualquer item (inclusive entregue): reduz diretamente
    itemNoPedido.quantidade = novaQtd;
  }
  renderizarItensEdicao(); 
  if (itemNoMenu && itemNoMenu.estoque !== -1) {
    renderizarMenuEdicao(categoriaEdicaoAtual);
  }
}

async function removerItemEdicao(index) { 
  temEdicoesLocaisNaoSalvas = true;
  const itemRemovido = itensEmEdicao[index];
  itensEmEdicao.splice(index, 1); 
  renderizarItensEdicao(); 
  const itemNoMenu = itemRemovido ? cardapio.find(m => m.id === itemRemovido.menu_id) : null;
  if (itemNoMenu && itemNoMenu.estoque !== -1) {
    renderizarMenuEdicao(categoriaEdicaoAtual);
  }
}

let serverClockOffset = 0;

async function calcularClockOffset() {
  try {
    let melhor = null;
    for (let i = 0; i < 3; i++) {
      const start = Date.now();
      // no-store + parâmetro único: impede resposta antiga vinda de qualquer cache
      const res = await fetch(`/api/time?t=${start}_${i}`, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      const end = Date.now();
      const serverTime = new Date(data.timestamp).getTime();
      if (Number.isNaN(serverTime)) continue;
      const rtt = (end - start) / 2;
      const offset = (serverTime + rtt) - end;
      // Mantém a amostra com menor latência (mais precisa)
      if (!melhor || rtt < melhor.rtt) melhor = { rtt, offset };
    }
    if (melhor) {
      serverClockOffset = melhor.offset;
      console.log(`⏱️ Sincronização de tempo: Offset calculado em ${serverClockOffset}ms.`);
      if (Math.abs(serverClockOffset) > 5 * 60 * 1000) {
        console.warn(`⚠️ O relógio deste dispositivo difere do servidor em ${Math.round(serverClockOffset / 60000)} min. Verifique a data/hora do computador.`);
      }
    }
  } catch (e) {
    console.warn('⚠️ Não foi possível sincronizar o relógio com o servidor:', e);
  }
}

function calcularMinutos(dataIso) {
  if (!dataIso) return 0;
  let d = dataIso;
  // Se for string no formato YYYY-MM-DD HH:MM:SS (padrão do backend)
  // Adicionamos 'Z' para que o navegador trate como UTC e converta para o fuso local
  if (typeof d === 'string' && d.includes('-') && d.includes(':') && !d.includes('Z') && !d.includes('+')) {
    d = d.replace(' ', 'T') + 'Z';
  }
  const data = new Date(d);
  const agora = new Date(Date.now() + serverClockOffset);
  const diffMs = agora - data;
  return Math.max(0, Math.floor(diffMs / 60000));
}

// Controle para não tocar som de atraso repetidamente para o mesmo pedido
let pedidosAtrasadosNotificados = new Set();

function atualizarCronometrosPedidos() {
  // Busca todos os cronômetros presentes na página (independente do container)
  const spans = document.querySelectorAll('.pedido-cronometro');
  
  spans.forEach((span) => {
    const card = span.closest('.pedido-card');
    if (!card) return;

    const createdAt = span.dataset.createdAt;
    // Pega o ID do pedido para o controle de som
    const pedidoId = card.dataset.pedidoId || (card.id ? card.id.replace('pedido-card-', '') : null);
    
    // ATUALIZA se o card existir e o status for 'recebido' (verde) ou 'fechamento' (amarelo)
    const isRecebido = card.classList.contains('status-recebido');
    let isFechamento = card.classList.contains('alerta-fechamento');

    // Para delivery, "fechamento" significa "Entregue", não queremos cronômetro contando nessa fase
    if (card.dataset.mesa && card.dataset.mesa.includes('DELIVERY') && isFechamento) {
        isFechamento = false;
    }

    if ((!isRecebido && !isFechamento) || !createdAt) {
      span.style.display = 'none';
      card.classList.remove('alerta-borda-pisca');
      if (pedidoId) pedidosAtrasadosNotificados.delete(pedidoId);
      return;
    }

    const minutos = calcularMinutos(createdAt);
    
    // ALERTA DE ATRASO: 5 minutos para fechamento (amarelo), diferenciado por setor para pedidos (churrasco 25m, cozinha 20m, bebidas 10m)
    const limiteAtraso = isFechamento ? 5 : (parseInt(card.dataset.limiteAtraso) || 10);
    const setorIcone = card.dataset.setorIcone || '';
    if (setorIcone && !isFechamento) {
      span.innerHTML = `⏱️ ${minutos} min <small style="opacity:0.85; margin-left:3px; font-size:0.75rem;">${setorIcone} ${limiteAtraso}m</small>`;
    } else {
      span.textContent = `⏱️ ${minutos} min`;
    }
    span.style.display = '';
    
    const classeAlerta = isFechamento ? 'alerta-borda-pisca-amarela' : 'alerta-borda-pisca';
    const classeLimpar = isFechamento ? 'alerta-borda-pisca' : 'alerta-borda-pisca-amarela';

    if (minutos >= limiteAtraso) {
      card.classList.add(classeAlerta);
      card.classList.remove(classeLimpar);
      
      // Toca som e mostra notificação apenas uma vez por pedido quando atinge o atraso
      if (pedidoId && !pedidosAtrasadosNotificados.has(pedidoId)) {
        console.log(`🚨 ALERTA: Pedido #${pedidoId} (${card.dataset.setorAtraso || 'Pendente'}) esperando há ${minutos} min! (Limite: ${limiteAtraso} min)`);
        tocarNotificacao('windows'); // Som de alerta curto
        
        const isVirtual = card.id && card.id.startsWith('mesa-virtual-card-');
        const mesaNome = card.dataset.mesa || (isVirtual ? `Mesa` : `Pedido #${pedidoId}`);
        let motivo = isFechamento ? 'SOLICITOU CONTA' : (card.dataset.setorAtraso ? `PEDIDO ${card.dataset.setorAtraso.toUpperCase()}` : 'PEDIDO PENDENTE');
        if (isVirtual) {
          motivo = 'AGUARDANDO PEDIDO';
        }
        exibirNotificacaoNativa(`⚠️ ATRASO: ${mesaNome}`, `${motivo} há ${minutos} minutos!`, `atraso-${pedidoId}`);
        mostrarToast(`${motivo} há ${minutos} minutos!`, 'warning', `⚠️ ATRASO: ${mesaNome}`);

        pedidosAtrasadosNotificados.add(pedidoId);
      }
    } else {
      card.classList.remove(classeAlerta);
      card.classList.remove(classeLimpar);
      if (pedidoId) pedidosAtrasadosNotificados.delete(pedidoId);
    }
  });

  // Atualiza cronômetros individuais de itens e setores dentro dos modais abertos
  atualizarCronometrosModaisAdmin();

  // Atualiza também o alerta de piscar das abas inativas em tempo real
  verificarAlertasSubTabs();
}

function atualizarCronometrosModaisAdmin() {
  let temAlgumItemAtrasado = false;
  document.querySelectorAll('.item-modal-cronometro').forEach((el) => {
    const createdAt = el.dataset.createdAt;
    if (!createdAt) return;
    const isPronto = el.dataset.pronto === '1';
    const limite = parseInt(el.dataset.limite, 10) || 10;
    const minutos = calcularMinutos(createdAt);
    const atrasado = !isPronto && minutos >= limite;
    if (atrasado) temAlgumItemAtrasado = true;
    el.style.background = isPronto ? '#16a34a' : (atrasado ? '#dc2626' : '#1e293b');
    el.innerHTML = isPronto
      ? `⏱️ ${minutos} min <small style="opacity:0.9; font-size:0.62rem;">Pronto</small>`
      : `⏱️ ${minutos} min <small style="opacity:0.85; font-size:0.62rem;">/${limite}m</small>`;

    if (typeof el.closest === 'function') {
      const card = el.closest('[data-pendente-card="1"]');
      if (card) {
        card.classList.toggle('admin-item-pendente-anim', atrasado);
        card.style.background = atrasado ? '' : '#ffffff';
        const badge = card.querySelector('[data-pendente-badge="1"]');
        if (badge) badge.classList.toggle('admin-badge-pendente-anim', atrasado);
      }
    }
  });

  const headerPend = typeof document.getElementById === 'function' ? document.getElementById('modal-opcoes-pendentes-header') : null;
  if (headerPend) {
    headerPend.classList.toggle('admin-badge-pendente-anim', temAlgumItemAtrasado);
  }

  document.querySelectorAll('.setor-modal-cronometro').forEach((el) => {
    const createdAt = el.dataset.createdAt;
    if (!createdAt) return;
    const icone = el.dataset.icone || '⏱️';
    const limite = parseInt(el.dataset.limite, 10) || 10;
    const minutos = calcularMinutos(createdAt);
    const atrasado = minutos >= limite;
    el.style.background = atrasado ? '#fee2e2' : '#f1f5f9';
    el.style.color = atrasado ? '#b91c1c' : '#334155';
    el.style.borderColor = atrasado ? '#fca5a5' : '#cbd5e1';
    el.textContent = `${icone} ${minutos}/${limite}m`;
  });
}

function resetarMesaLancar() {
  window.comandaRecemCriadaId = null;
  const selectMesa = document.getElementById('lancar-mesa-select');
  if (selectMesa) {
    selectMesa.value = '';
    sincronizarFiltroCustomizadoLancar();
  }
  const inputLancarBusca = document.getElementById('lancar-busca-produto');
  if (inputLancarBusca) inputLancarBusca.value = '';
}

async function perguntarAcaoAoTrocarAbaComCarrinho(tabAlvo) {
  const totalItens = (carrinhoLancar || []).reduce((acc, i) => acc + (parseInt(i.quantidade) || 1), 0);
  const subtotal = (carrinhoLancar || []).reduce((acc, i) => acc + (i.preco * i.quantidade), 0);
  
  let acaoEscolhida = 'continuar';

  const htmlConteudo = `
    <div style="text-align: left; font-size: 0.95rem; color: #334155; line-height: 1.5; padding: 5px 0;">
      <p style="margin-bottom: 14px; font-weight: 500;">
        Você possui <strong>${totalItens} item(ns)</strong> no carrinho (Total: <strong>R$ ${subtotal.toFixed(2)}</strong>). O que deseja fazer antes de sair?
      </p>
      
      <div style="display: flex; flex-direction: column; gap: 10px;">
        <button id="btn-swal-sair-continuar" type="button" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: #f8fafc; border: 1.5px solid #3b82f6; border-radius: 8px; cursor: pointer; text-align: left; transition: all 0.2s; font-family: inherit;">
          <span style="font-size: 1.5rem;">🛒</span>
          <div>
            <div style="font-weight: 700; color: #1d4ed8; font-size: 0.95rem;">Continuar Editando no Carrinho</div>
            <div style="font-size: 0.8rem; color: #64748b;">Permanece nesta tela para concluir ou corrigir o pedido agora.</div>
          </div>
        </button>

        <button id="btn-swal-sair-salvar" type="button" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: #fffbeb; border: 1.5px solid #f59e0b; border-radius: 8px; cursor: pointer; text-align: left; transition: all 0.2s; font-family: inherit;">
          <span style="font-size: 1.5rem;">💾</span>
          <div>
            <div style="font-weight: 700; color: #b45309; font-size: 0.95rem;">Salvar no Carrinho e Mudar de Aba</div>
            <div style="font-size: 0.8rem; color: #64748b;">Guarda os itens para quando você retornar à aba Lançar Pedido.</div>
          </div>
        </button>

        <button id="btn-swal-sair-descartar" type="button" style="display: flex; align-items: center; gap: 12px; padding: 10px 14px; background: #fef2f2; border: 1px dashed #ef4444; border-radius: 8px; cursor: pointer; text-align: left; transition: all 0.2s; font-family: inherit;">
          <span style="font-size: 1.3rem;">🗑️</span>
          <div>
            <div style="font-weight: 600; color: #b91c1c; font-size: 0.85rem;">Descartar Itens do Carrinho</div>
          </div>
        </button>
      </div>
    </div>
  `;

  await Swal.fire({
    title: 'Itens Pendentes no Carrinho',
    html: htmlConteudo,
    icon: 'warning',
    showCancelButton: false,
    showConfirmButton: false,
    allowOutsideClick: false,
    didOpen: () => {
      const bContinuar = document.getElementById('btn-swal-sair-continuar');
      const bSalvar = document.getElementById('btn-swal-sair-salvar');
      const bDescartar = document.getElementById('btn-swal-sair-descartar');

      if (bContinuar) {
        bContinuar.onmouseover = () => { bContinuar.style.background = '#eff6ff'; };
        bContinuar.onmouseout = () => { bContinuar.style.background = '#f8fafc'; };
        bContinuar.onclick = () => { acaoEscolhida = 'continuar'; Swal.close(); };
      }
      if (bSalvar) {
        bSalvar.onmouseover = () => { bSalvar.style.background = '#fef3c7'; };
        bSalvar.onmouseout = () => { bSalvar.style.background = '#fffbeb'; };
        bSalvar.onclick = () => { acaoEscolhida = 'salvar'; Swal.close(); };
      }
      if (bDescartar) {
        bDescartar.onmouseover = () => { bDescartar.style.background = '#fee2e2'; };
        bDescartar.onmouseout = () => { bDescartar.style.background = '#fef2f2'; };
        bDescartar.onclick = () => { acaoEscolhida = 'descartar'; Swal.close(); };
      }
    }
  });

  if (acaoEscolhida === 'continuar') {
    return false;
  } else if (acaoEscolhida === 'salvar') {
    salvarCarrinhoLancarStorage();
    mostrarToast("💾 Itens salvos no carrinho para quando você voltar!", "info", "Carrinho");
    return true;
  } else if (acaoEscolhida === 'descartar') {
    carrinhoLancar = [];
    limparCarrinhoLancarStorage();
    renderizarCarrinhoLancar();
    resetarMesaLancar();
    mostrarToast("🗑️ Carrinho descartado.");
    return true;
  }
  return false;
}

/**
 * Limpa a caixa de pesquisa e restaura os filtros de Gerenciar Cardápio
 */
function limparFiltroBuscaCardapio() {
  const inputBusca = document.getElementById('filtro-menu-busca');
  const selectCat = document.getElementById('filtro-menu-categoria');
  let alterou = false;

  if (inputBusca && inputBusca.value !== '') {
    inputBusca.value = '';
    alterou = true;
  }
  if (selectCat && selectCat.value !== '') {
    selectCat.value = '';
    const customLabel = document.getElementById('custom-select-label');
    if (customLabel) customLabel.innerText = '📂 Todas';
    alterou = true;
    if (typeof sincronizarFiltroCustomizado === 'function') {
      sincronizarFiltroCustomizado();
    }
  }

  if (alterou && typeof renderizarListaMenuConfig === 'function') {
    renderizarListaMenuConfig();
  }
}
window.limparFiltroBuscaCardapio = limparFiltroBuscaCardapio;

/**
 * Limpa a caixa de pesquisa de conversas da aba de WhatsApp e notifica o iframe
 */
function limparBuscaWhatsApp() {
  const inputBuscaZap = document.getElementById('global-whatsapp-search');
  if (inputBuscaZap && inputBuscaZap.value !== '') {
    inputBuscaZap.value = '';
    const iframe = document.getElementById('whatsapp-iframe');
    if (iframe && iframe.contentWindow) {
      try {
        iframe.contentWindow.postMessage({ type: 'search_chats', query: '' }, '*');
      } catch (e) {
        console.warn("Aviso ao resetar busca no iframe do WhatsApp:", e);
      }
    }
  }
}
window.limparBuscaWhatsApp = limparBuscaWhatsApp;

async function switchTab(tab, opcoes = {}) {
  // Se está na aba de lançamento com itens no carrinho e quer sair para outra aba
  if (abaAtiva === 'lancar' && tab !== 'lancar' && carrinhoLancar && carrinhoLancar.length > 0) {
    const continuar = await perguntarAcaoAoTrocarAbaComCarrinho(tab);
    if (!continuar) {
      return; // Permanece na aba lancar!
    }
  }

  // Salva a posição do scroll antes de trocar
  const scrollPos = window.scrollY;

  // Se o usuário está saindo da aba de lançar pedidos, reseta a mesa selecionada para o padrão SOMENTE se carrinho vazio
  if (abaAtiva === 'lancar' && tab !== 'lancar') {
    if (!carrinhoLancar || carrinhoLancar.length === 0) {
      resetarMesaLancar();
    }
  }

  abaAtiva = tab;

  // Limpa busca e filtros do histórico ao trocar de aba principal
  const inputHistoricoBusca = document.getElementById('filtro-historico-busca');
  if (inputHistoricoBusca) inputHistoricoBusca.value = '';
  const selectHistorico = document.getElementById('filtro-historico-select');
  if (selectHistorico) {
    selectHistorico.value = '';
    if (typeof sincronizarFiltroCustomizadoHistorico === 'function') sincronizarFiltroCustomizadoHistorico();
  }

  // Limpa busca de produtos da aba Lançar Pedido ao trocar de aba principal
  const inputLancarBusca = document.getElementById('lancar-busca-produto');
  if (inputLancarBusca) inputLancarBusca.value = '';

  // Limpa busca de conversas do WhatsApp ao sair da aba WhatsApp
  if (tab !== 'whatsapp') {
    limparBuscaWhatsApp();
  }

  // Limpa busca e filtros do Cardápio ao sair de Configurações
  if (tab !== 'configuracoes') {
    limparFiltroBuscaCardapio();
  }
  
  // BLOQUEIO DE SCROLL GLOBAL: Na aba de ativos, lançamento e whatsapp para manter o app fixo
  if (tab === 'lancar' || tab === 'ativos' || tab === 'whatsapp') {
      document.body.classList.add('modal-open');
      window.scrollTo({ top: 0, behavior: 'instant' }); 
      document.documentElement.style.overflow = 'hidden'; // Força trava extra no HTML
  } else {
      document.body.classList.remove('modal-open'); 
      document.documentElement.style.overflow = ''; // Libera para histórico/config
  }

  // Se entrou na aba do WhatsApp, zera a notificação local para obrigar nova contagem
  if (tab === 'whatsapp') {
      mensagensNaoLidasWhatsapp = 0;
      const badge = document.getElementById('badge-whatsapp-contador');
      const icon = document.getElementById('whatsapp-tab-icon');
      if (badge) {
          badge.innerText = '0';
          badge.classList.add('hidden');
      }
      if (icon) icon.classList.remove('hidden');
  }

  // Remove classe active de todos os botões
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));

  // Notifica o iframe do WhatsApp se a aba está ativa ou não
  const zapIframe = document.getElementById('whatsapp-iframe');
  if (zapIframe && zapIframe.contentWindow) {
      zapIframe.contentWindow.postMessage({ type: 'tab_change', active: (tab === 'whatsapp') }, '*');
  }

  // Tenta encontrar o botão correspondente à aba e ativa-o
  const botoes = document.querySelectorAll('.tab-btn');
  const mapaAbas = {
    'ativos': 'Pedidos Ativos',
    'lancar': 'Lançar Pedido',
    'historico': 'Histórico',
    'caixa': 'Caixa',
    'whatsapp': 'WhatsApp',
    'configuracoes': 'Configurações'
  };
  
  botoes.forEach(btn => {
    if (btn.innerText.includes(mapaAbas[tab])) {
      btn.classList.add('active');
    }
  });

  const secoes = ['ativos', 'historico', 'configuracoes', 'caixa', 'lancar'];
  secoes.forEach(s => {
    const el = document.getElementById(`${s}-section`);
    if (el) el.classList.toggle('hidden', s !== tab);
  });

  // Trata a aba do WhatsApp de forma especial para evitar que o navegador congele o iframe em background (display:none)
  const elZap = document.getElementById('whatsapp-section');
  if (elZap) {
    if (tab === 'whatsapp') {
      elZap.style.position = '';
      elZap.style.left = '';
      elZap.style.top = '';
      elZap.style.width = '';
      elZap.style.opacity = '';
      elZap.style.pointerEvents = '';
      elZap.classList.remove('hidden');
    } else {
      elZap.style.position = 'absolute';
      elZap.style.left = '-9999px';
      elZap.style.top = '-9999px';
      elZap.style.width = '1px';
      elZap.style.opacity = '0';
      elZap.style.pointerEvents = 'none';
      elZap.classList.remove('hidden');
    }
  }

  // Restaura a posição do scroll para evitar pulos
  window.scrollTo(0, scrollPos);

  if (tab === 'ativos' && !opcoes.skipFetch) carregarPedidos();
  else if (tab === 'historico') carregarHistorico();
  else if (tab === 'configuracoes') {
    carregarDadosConfig();
    switchConfigSubTab('mesas'); // Abre por padrão na sub-aba de Mesas
  }
  else if (tab === 'caixa') carregarStatusCaixa();
  else if (tab === 'lancar') prepararLancarPedido();
  else if (tab === 'whatsapp') carregarStatusWhatsApp();
}

/**
 * Alterna entre sub-abas dentro da aba de Configurações
 */
function switchConfigSubTab(subTab) {
  // Limpa busca e filtros do Cardápio ao sair da sub-aba de cardápio
  if (subTab !== 'cardapio') {
    limparFiltroBuscaCardapio();
  }

  // Remove classe active de todos os botões da sidebar
  document.querySelectorAll('.config-nav-btn').forEach(btn => btn.classList.remove('active'));
  
  // Oculta todas as sub-seções
  document.querySelectorAll('.config-sub-section').forEach(sec => sec.classList.remove('active'));
  
  // Ativa o botão correspondente
  const btn = document.querySelector(`.config-nav-btn[onclick*="'${subTab}'"]`);
  if (btn) btn.classList.add('active');
  
  // Exibe a seção correspondente
  const section = document.getElementById(`config-sub-${subTab}`);
  if (section) section.classList.add('active');

  if (subTab === 'mesas') {
    carregarStatusCardapio();
    carregarStatusMesasCompartilhadas();
  }
  else if (subTab === 'equipe') {
    exibirGarconsConfig();
  }
  else if (subTab === 'cardapio') {
    if (typeof renderizarListaMenuConfig === 'function') {
      renderizarListaMenuConfig();
    }
    verificarStatusImagensBlobCardapio();
  }
  else if (subTab === 'fcm') carregarNotificacoesFCM();
  else if (subTab === 'cozinha') {
    exibirConfigCategoriasCozinha();
  }
  else if (subTab === 'churrasqueiro') {
    exibirConfigCategoriasChurrasco();
  }
  else if (subTab === 'som-apps') {
    carregarSonsApps();
  }
  else if (subTab === 'toasts') {
    carregarConfiguracoesToasts();
  }
  else if (subTab === 'atualizar-apps') {
    carregarVersaoApp();
  }
  else if (subTab === 'impressora') {
    aplicarConfigElginNaUI();
  }
  else if (subTab === 'monitoramento') {
    carregarStatusMonitoramento();
  }
  else if (subTab === 'relatorios') {
    const dataInicio = document.getElementById('rel-data-inicio');
    const dataFim = document.getElementById('rel-data-fim');
    if (dataInicio && dataFim && !dataInicio.value && !dataFim.value) {
      const hoje = new Date().toLocaleDateString('en-CA');
      dataInicio.value = hoje;
      dataFim.value = hoje;
      carregarRelatoriosEstoque();
    }
  }
}

// ─── RELATÓRIOS DE ESTOQUE ─────────────────────────────────────────────────────

async function carregarRelatoriosEstoque() {
  const inicio = document.getElementById('rel-data-inicio')?.value || '';
  const fim = document.getElementById('rel-data-fim')?.value || '';
  const loading = document.getElementById('rel-loading');
  const container = document.getElementById('rel-container');
  
  if (loading) loading.classList.remove('hidden');
  if (container) container.classList.add('hidden');

  try {
    const params = new URLSearchParams();
    if (inicio) params.set('inicio', inicio);
    if (fim) params.set('fim', fim);
    
    const res = await fetch(`/api/relatorios/estoque?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    
    renderRelatorios(data);
    
    // Carrega lista de produtos para movimentação manual
    await carregarProdutosMovimentacao();
  } catch (err) {
    console.warn('⚠️ Erro ao carregar relatórios:', err.message);
    mostrarAlerta('Erro ao carregar relatórios. Tente novamente.', 'erro');
  } finally {
    if (loading) loading.classList.add('hidden');
    if (container) container.classList.remove('hidden');
  }
}

function renderRelatorios(data) {
  // Valor do Estoque
  const valorEstoqueEl = document.getElementById('rel-valor-estoque');
  if (valorEstoqueEl) valorEstoqueEl.textContent = `R$ ${(data.valorEstoque || 0).toFixed(2).replace('.', ',')}`;
  
  // Totais de Entradas e Perdas
  let totalEntradas = 0, valorEntradas = 0, totalPerdas = 0, valorPerdas = 0;
  (data.totais || []).forEach(t => {
    if (t.tipo === 'entrada') { totalEntradas = parseFloat(t.total_qtd) || 0; valorEntradas = parseFloat(t.total_valor) || 0; }
    if (t.tipo === 'perda') { totalPerdas = parseFloat(t.total_qtd) || 0; valorPerdas = parseFloat(t.total_valor) || 0; }
  });
  
  const elEntradas = document.getElementById('rel-total-entradas');
  const elValorEntradas = document.getElementById('rel-valor-entradas');
  const elPerdas = document.getElementById('rel-total-perdas');
  const elValorPerdas = document.getElementById('rel-valor-perdas');
  
  if (elEntradas) elEntradas.textContent = totalEntradas.toFixed(0);
  if (elValorEntradas) elValorEntradas.textContent = `R$ ${valorEntradas.toFixed(2).replace('.', ',')}`;
  if (elPerdas) elPerdas.textContent = totalPerdas.toFixed(0);
  if (elValorPerdas) elValorPerdas.textContent = `R$ ${valorPerdas.toFixed(2).replace('.', ',')}`;
  
  // Lucro Total Estimado
  let lucroTotal = 0;
  (data.maisVendidos || []).forEach(p => { lucroTotal += parseFloat(p.lucro_total) || 0; });
  const elLucro = document.getElementById('rel-lucro-total');
  if (elLucro) elLucro.textContent = `R$ ${lucroTotal.toFixed(2).replace('.', ',')}`;
  
  // Tabela: Mais Vendidos
  renderTabelaMaisVendidos(data.maisVendidos || []);
  
  // Tabela: Consumo por Período
  renderTabelaConsumo(data.maisVendidos || []);
  
  // Tabela: Produtos Parados
  renderTabelaParados(data.produtosParados || []);
  
  // Tabelas: Movimentações Separadas
  const movs = data.movimentacoes || [];
  renderTabelaMovimentacoesLista('rel-entradas', movs.filter(m => m.tipo === 'entrada'), 'entrada');
  renderTabelaMovimentacoesLista('rel-saidas', movs.filter(m => m.tipo === 'saida'), 'saida');
  renderTabelaMovimentacoesLista('rel-perdas', movs.filter(m => m.tipo === 'perda'), 'perda');
  
  // Tabela: Valor do Estoque Detalhado
  renderTabelaValorEstoqueDetalhado(data.valorEstoqueDetalhado || []);
}

function renderTabelaMaisVendidos(itens) {
  const el = document.getElementById('rel-mais-vendidos');
  if (!el) return;
  
  if (itens.length === 0) {
    el.innerHTML = '<p style="color: #94a3b8; text-align: center; padding: 20px;">Nenhuma venda encontrada no período.</p>';
    return;
  }
  
  let html = `<table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
    <thead>
      <tr style="background: #f8fafc; border-bottom: 2px solid #e2e8f0;">
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">#</th>
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Produto</th>
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Categoria</th>
        <th style="padding: 10px; text-align: right; color: #475569; font-weight: 700;">Qtd Vendida</th>
        <th style="padding: 10px; text-align: right; color: #475569; font-weight: 700;">Preço Venda</th>
        <th style="padding: 10px; text-align: right; color: #475569; font-weight: 700;">Custo</th>
        <th style="padding: 10px; text-align: right; color: #475569; font-weight: 700;">Lucro Total</th>
      </tr>
    </thead>
    <tbody>`;
  
  itens.forEach((item, i) => {
    const lucro = parseFloat(item.lucro_total) || 0;
    const corLucro = lucro >= 0 ? '#059669' : '#dc2626';
    html += `
      <tr style="border-bottom: 1px solid #f1f5f9; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">
        <td style="padding: 10px; color: #94a3b8; font-weight: 700;">${i + 1}</td>
        <td style="padding: 10px; font-weight: 600; color: #1e293b;">${item.nome}</td>
        <td style="padding: 10px; color: #64748b;"><span style="background: #e2e8f0; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem;">${item.categoria || '-'}</span></td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: #2563eb;">${parseFloat(item.total_vendido).toFixed(0)} ${item.unidade || 'un'}</td>
        <td style="padding: 10px; text-align: right; color: #475569;">R$ ${parseFloat(item.preco).toFixed(2).replace('.', ',')}</td>
        <td style="padding: 10px; text-align: right; color: #94a3b8;">R$ ${parseFloat(item.preco_custo || 0).toFixed(2).replace('.', ',')}</td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: ${corLucro};">R$ ${lucro.toFixed(2).replace('.', ',')}</td>
      </tr>`;
  });
  
  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderTabelaParados(itens) {
  const el = document.getElementById('rel-parados');
  if (!el) return;
  
  if (itens.length === 0) {
    el.innerHTML = '<p style="color: #10b981; text-align: center; padding: 20px;"><i class="fa-solid fa-check-circle"></i> Todos os produtos tiveram vendas no período!</p>';
    return;
  }
  
  let html = `<table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
    <thead>
      <tr style="background: #fffbeb; border-bottom: 2px solid #fde68a;">
        <th style="padding: 10px; text-align: left; color: #92400e; font-weight: 700;">Produto</th>
        <th style="padding: 10px; text-align: left; color: #92400e; font-weight: 700;">Categoria</th>
        <th style="padding: 10px; text-align: right; color: #92400e; font-weight: 700;">Estoque Atual</th>
        <th style="padding: 10px; text-align: right; color: #92400e; font-weight: 700;">Valor Parado</th>
      </tr>
    </thead>
    <tbody>`;
  
  itens.forEach(item => {
    const valorParado = (parseFloat(item.estoque) || 0) * (parseFloat(item.preco_custo) || 0);
    html += `
      <tr style="border-bottom: 1px solid #fef3c7;" onmouseover="this.style.background='#fffbeb'" onmouseout="this.style.background=''">
        <td style="padding: 10px; font-weight: 600; color: #1e293b;">${item.nome}</td>
        <td style="padding: 10px; color: #64748b;"><span style="background: #fde68a; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem;">${item.categoria || '-'}</span></td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: #b45309;">${parseFloat(item.estoque).toFixed(0)} ${item.unidade || 'un'}</td>
        <td style="padding: 10px; text-align: right; color: #dc2626; font-weight: 600;">R$ ${valorParado.toFixed(2).replace('.', ',')}</td>
      </tr>`;
  });
  
  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderTabelaConsumo(itens) {
  const el = document.getElementById('rel-consumo');
  if (!el) return;
  
  if (itens.length === 0) {
    el.innerHTML = '<p style="color: #94a3b8; text-align: center; padding: 20px;">Nenhum consumo registrado no período.</p>';
    return;
  }
  
  let html = `<table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
    <thead>
      <tr style="background: #f8fafc; border-bottom: 2px solid #e2e8f0;">
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Produto</th>
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Categoria</th>
        <th style="padding: 10px; text-align: right; color: #475569; font-weight: 700;">Qtd Consumida (Vendas)</th>
      </tr>
    </thead>
    <tbody>`;
  
  itens.forEach((item) => {
    html += `
      <tr style="border-bottom: 1px solid #f1f5f9; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">
        <td style="padding: 10px; font-weight: 600; color: #1e293b;">${item.nome}</td>
        <td style="padding: 10px; color: #64748b;"><span style="background: #e2e8f0; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem;">${item.categoria || '-'}</span></td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: #10b981;">${parseFloat(item.total_vendido).toFixed(0)} ${item.unidade || 'un'}</td>
      </tr>`;
  });
  
  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderTabelaMovimentacoesLista(elementId, movs, tipoMov) {
  const el = document.getElementById(elementId);
  if (!el) return;
  
  if (movs.length === 0) {
    el.innerHTML = '<p style="color: #94a3b8; text-align: center; padding: 20px;">Nenhuma movimentação deste tipo no período.</p>';
    return;
  }
  
  let html = `<table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
    <thead>
      <tr style="background: #f8fafc; border-bottom: 2px solid #e2e8f0;">
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Data</th>
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Produto</th>
        <th style="padding: 10px; text-align: right; color: #475569; font-weight: 700;">Qtd</th>
        <th style="padding: 10px; text-align: left; color: #475569; font-weight: 700;">Motivo</th>
      </tr>
    </thead>
    <tbody>`;
  
  movs.forEach(mov => {
    const dataFormatada = mov.criado_at ? new Date(mov.criado_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
    let corTipo = '#475569';
    let sinal = '';
    
    if (tipoMov === 'entrada') { corTipo = '#059669'; sinal = '+'; }
    else if (tipoMov === 'saida') { corTipo = '#f59e0b'; sinal = '-'; }
    else if (tipoMov === 'perda') { corTipo = '#dc2626'; sinal = '-'; }
    
    html += `
      <tr style="border-bottom: 1px solid #f1f5f9;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">
        <td style="padding: 10px; color: #64748b; font-size: 0.8rem;">${dataFormatada}</td>
        <td style="padding: 10px; font-weight: 600; color: #1e293b;">${mov.produto_nome || '-'}</td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: ${corTipo};">${sinal}${parseFloat(mov.quantidade).toFixed(0)} ${mov.produto_unidade || 'un'}</td>
        <td style="padding: 10px; color: #64748b; font-size: 0.8rem;">${mov.motivo || '-'}</td>
      </tr>`;
  });
  
  html += '</tbody></table>';
  el.innerHTML = html;
}

function renderTabelaValorEstoqueDetalhado(itens) {
  const el = document.getElementById('rel-valor-estoque-detalhado');
  if (!el) return;
  
  if (itens.length === 0) {
    el.innerHTML = '<p style="color: #94a3b8; text-align: center; padding: 20px;">Nenhum produto em estoque.</p>';
    return;
  }
  
  let html = `<table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
    <thead>
      <tr style="background: #ecfdf5; border-bottom: 2px solid #a7f3d0;">
        <th style="padding: 10px; text-align: left; color: #065f46; font-weight: 700;">Produto</th>
        <th style="padding: 10px; text-align: left; color: #065f46; font-weight: 700;">Categoria</th>
        <th style="padding: 10px; text-align: right; color: #065f46; font-weight: 700;">Qtd Estoque</th>
        <th style="padding: 10px; text-align: right; color: #065f46; font-weight: 700;">Custo Unitário</th>
        <th style="padding: 10px; text-align: right; color: #065f46; font-weight: 700;">Valor Total</th>
      </tr>
    </thead>
    <tbody>`;
  
  itens.forEach(item => {
    html += `
      <tr style="border-bottom: 1px solid #d1fae5;" onmouseover="this.style.background='#ecfdf5'" onmouseout="this.style.background=''">
        <td style="padding: 10px; font-weight: 600; color: #1e293b;">${item.nome}</td>
        <td style="padding: 10px; color: #64748b;"><span style="background: #d1fae5; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem; color: #065f46;">${item.categoria || '-'}</span></td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: #059669;">${parseFloat(item.estoque).toFixed(0)} ${item.unidade || 'un'}</td>
        <td style="padding: 10px; text-align: right; color: #475569;">R$ ${parseFloat(item.preco_custo || 0).toFixed(2).replace('.', ',')}</td>
        <td style="padding: 10px; text-align: right; font-weight: 700; color: #047857;">R$ ${parseFloat(item.custo_total || 0).toFixed(2).replace('.', ',')}</td>
      </tr>`;
  });
  
  html += '</tbody></table>';
  el.innerHTML = html;
}

async function carregarProdutosMovimentacao() {
  try {
    const res = await fetch('/api/menu?admin=true');
    if (!res.ok) return;
    const menu = await res.json();
    const select = document.getElementById('mov-produto');
    if (!select) return;
    
    select.innerHTML = '<option value="">Selecione um produto...</option>';
    
    // Agrupa por categoria para facilitar a visualização
    const comEstoque = menu.filter(p => p.estoque !== -1);
    const categorias = [...new Set(comEstoque.map(p => p.categoria.trim().toUpperCase()))].sort();
    
    categorias.forEach(cat => {
      const grupo = document.createElement('optgroup');
      grupo.label = `📂 ${cat}`;
      comEstoque
        .filter(p => p.categoria.trim().toUpperCase() === cat)
        .forEach(p => {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `${p.nome}  |  Estoque: ${p.estoque} ${p.unidade || 'un'}`;
          grupo.appendChild(opt);
        });
      select.appendChild(grupo);
    });
  } catch (err) {
    console.warn('⚠️ Erro ao carregar produtos para movimentação:', err.message);
  }
}

async function registrarMovimentacao() {
  const menuId = document.getElementById('mov-produto')?.value;
  const quantidade = document.getElementById('mov-quantidade')?.value;
  const tipo = document.getElementById('mov-tipo')?.value;
  const motivo = document.getElementById('mov-motivo')?.value;
  
  if (!menuId || !quantidade || parseFloat(quantidade) <= 0) {
    mostrarAlerta('⚠️ Selecione um produto e informe a quantidade.', 'aviso');
    return;
  }
  
  try {
    const res = await fetch('/api/estoque/movimentacao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ menu_id: menuId, quantidade, tipo, motivo })
    });
    
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Erro desconhecido');
    }
    
    mostrarAlerta('✅ Movimentação registrada com sucesso!', 'sucesso');
    
    // Limpa campos
    document.getElementById('mov-quantidade').value = '';
    document.getElementById('mov-motivo').value = '';
    
    // Recarrega relatórios
    invalidarCacheMenuAdmin();
    await carregarRelatoriosEstoque();
  } catch (err) {
    console.warn('⚠️ Erro ao registrar movimentação:', err.message);
    mostrarAlerta(`⚠️ ${err.message}`, 'erro');
  }
}

async function carregarStatusWhatsApp() {
  const badge = document.getElementById('whatsapp-status-badge');
  const numberEl = document.getElementById('whatsapp-notify-number');
  const toggle = document.getElementById('toggle-whatsapp');
  if (!badge) return;

  try {
    const res = await fetch('/api/whatsapp-status?_=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    
    const status = await res.json();
    if (status.botUrl) {
      window.whatsappBotUrl = status.botUrl;
      if (typeof inicializarWhatsAppWidget === 'function') {
        inicializarWhatsAppWidget();
      }
    }

    if (!status.configured) {
      badge.textContent = 'NÃO CONFIGURADO';
      badge.style.background = '#fee2e2';
      badge.style.color = '#ef4444';
    } else if (status.realStatus === 'CONECTADO') {
      badge.textContent = 'CONECTADO';
      badge.style.background = '#dcfce7';
      badge.style.color = '#166534';
    } else if (status.realStatus === 'AGUARDANDO QR') {
      badge.textContent = 'AGUARDANDO QR';
      badge.style.background = '#fef3c7'; // Amarelo/Laranja claro
      badge.style.color = '#b45309'; // Laranja escuro
    } else if (status.connected && status.realStatus !== 'DESCONECTADO') {
      badge.textContent = status.realStatus ? status.realStatus.toUpperCase() : 'CONECTADO';
      badge.style.background = '#e0f2fe';
      badge.style.color = '#0369a1';
    } else {
      badge.textContent = 'DESCONECTADO';
      badge.style.background = '#fee2e2'; // Vermelho claro para desconectado
      badge.style.color = '#ef4444'; // Vermelho escuro
    }

    if (toggle) toggle.checked = status.enabled;
    if (numberEl) numberEl.textContent = status.number || 'Não configurado';
    const inputConfigBot = document.getElementById('config-bot-numero');
    if (inputConfigBot && status.number !== 'Não configurado' && status.number !== 'Erro ao carregar') {
        inputConfigBot.value = status.number;
        // Snapshot para botão de salvar número
        snapshotNumeroBotOriginal = status.number;
        if (typeof atualizarEstadoBtnNumeroBot === 'function') atualizarEstadoBtnNumeroBot();
    }

    // Atualiza o iframe dinamicamente para o bot configurado
    const iframe = document.getElementById('whatsapp-iframe');
    if (iframe && status.botUrl) {
      try {
        // Normaliza as URLs para comparação segura (protege contra URL inválida ou about:blank)
        const currentUrl = (iframe.src && iframe.src.startsWith('http')) ? new URL(iframe.src).origin : '';
        const targetUrl = new URL(status.botUrl).origin;
        if (currentUrl !== targetUrl) {
          console.log('🔄 Atualizando URL do robô WhatsApp:', targetUrl);
          const separator = status.botUrl.includes('?') ? '&' : '?';
          iframe.src = `${status.botUrl}${separator}_cb=${Date.now()}`;
        }
      } catch (urlErr) {
        console.warn('⚠️ Erro ao validar URL do robô:', urlErr.message);
      }
    }
  } catch (e) {
    console.error('❌ Erro no status do WhatsApp:', e);
    badge.textContent = 'FALHA NA REQUISIÇÃO';
    badge.style.background = '#fee2e2';
    badge.style.color = '#ef4444';
  }
}

async function alternarWhatsApp(ativo) {
  try {
    const res = await fetch('/api/whatsapp-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: ativo })
    });
    if (res.ok) {
      mostrarToast(`🤖 Robô WhatsApp ${ativo ? 'ATIVADO' : 'DESATIVADO'}`);
    }
  } catch (e) {
    console.error('Erro ao alternar WhatsApp:', e);
    mostrarToast('❌ Erro ao alterar status do robô');
  }
}

function scrollCategoriasLancar(delta) {
  const container = document.getElementById('lancar-menu-categorias');
  if (container) {
    container.scrollBy({ left: delta, behavior: 'smooth' });
  }
}

function scrollCategoriasEdicao(delta) {
  const container = document.getElementById('edit-menu-categorias');
  if (container) {
    container.scrollBy({ left: delta, behavior: 'smooth' });
  }
}

let carrinhoLancar = [];

function salvarCarrinhoLancarStorage() {
  try {
    localStorage.setItem('carrinhoLancar_admin', JSON.stringify(carrinhoLancar));
    const sel = document.getElementById('lancar-mesa-select');
    if (sel && sel.value) {
      localStorage.setItem('mesaLancar_admin', sel.value);
    } else {
      localStorage.removeItem('mesaLancar_admin');
    }
  } catch(e) {}
  atualizarBadgeCarrinhoLancar();
}

function carregarCarrinhoLancarStorage() {
  try {
    const salvo = localStorage.getItem('carrinhoLancar_admin');
    if (salvo) {
      const parsed = JSON.parse(salvo);
      if (Array.isArray(parsed) && parsed.length > 0) {
        carrinhoLancar = parsed;
      }
    }
    const mesaSalva = localStorage.getItem('mesaLancar_admin');
    if (mesaSalva) {
      const sel = document.getElementById('lancar-mesa-select');
      if (sel) {
        sel.value = mesaSalva;
        if (typeof sincronizarFiltroCustomizadoLancar === 'function') {
          sincronizarFiltroCustomizadoLancar();
        }
      }
    }
  } catch(e) {}
  atualizarBadgeCarrinhoLancar();
}

function limparCarrinhoLancarStorage() {
  try {
    localStorage.removeItem('carrinhoLancar_admin');
    localStorage.removeItem('mesaLancar_admin');
  } catch(e) {}
  atualizarBadgeCarrinhoLancar();
}

function atualizarBadgeCarrinhoLancar() {
  const badge = document.getElementById('badge-lancar-contador');
  const icon = document.getElementById('lancar-tab-icon');
  if (!badge) return;

  const totalItens = (carrinhoLancar || []).reduce((acc, i) => acc + (parseInt(i.quantidade) || 1), 0);
  if (totalItens > 0) {
    badge.textContent = totalItens;
    badge.classList.remove('hidden');
    badge.style.display = '';
    if (icon) {
      icon.classList.add('hidden');
      icon.style.display = '';
    }
  } else {
    badge.classList.add('hidden');
    badge.style.display = '';
    if (icon) {
      icon.classList.remove('hidden');
      icon.style.display = '';
    }
  }
}
setTimeout(() => carregarCarrinhoLancarStorage(), 200);

async function prepararLancarPedido(forcarLimpar = false) {
  // Garante que a barra de busca de produtos esteja limpa ao abrir a aba
  const inputLancarBusca = document.getElementById('lancar-busca-produto');
  if (inputLancarBusca) inputLancarBusca.value = '';

  if (forcarLimpar) {
    carrinhoLancar = [];
    limparCarrinhoLancarStorage();
    resetarMesaLancar();
  } else if (!carrinhoLancar || carrinhoLancar.length === 0) {
    carregarCarrinhoLancarStorage();
  }

  if (!cardapio || cardapio.length === 0) {
    await carregarCardapio();
  }

  await carregarMesasLancar();
  exibirCategoriasLancar();
  exibirMenuLancar('todas');
  renderizarCarrinhoLancar();

  if (!carrinhoLancar || carrinhoLancar.length === 0) {
    resetarMesaLancar();
  }
}

/** Classifica uma mesa ou comanda para exibição uniforme nos seletores e configurações do Admin. */
function classificarMesaAdmin(m) {
  const numStr = String((m && m.numero) || '').trim();
  const isNum = /^\d+$/.test(numStr);
  const isBalc = !!(m && m.tipo === 'balcao');
  const isFunc = (typeof isPedidoFuncionario === 'function' && isPedidoFuncionario(m)) || /^(func|staff|f-)/i.test(numStr);
  const isComMesa = !isBalc && !isFunc && !!(
    m && (
      Number(m.is_comanda) === 1 ||
      m.tipo === 'comanda' ||
      numStr.toLowerCase().startsWith('comanda')
    )
  );
  return { isNum, isBalc, isFunc, isComMesa };
}

function renderizarMesasSelectLancar(mesas) {
  _mesasLancarCache = mesas;
  const select = document.getElementById('lancar-mesa-select');
  if (!select) return;
  
  // Mesas físicas e comandas cadastradas (inclusive de balcão) devem estar disponíveis para seleção.
  const mesasValidas = (mesas || []).filter(m => {
    // Comandas do tipo 'balcao' SEMPRE aparecem!
    if (m.tipo === 'balcao') return true;
    
    // Mesas físicas fixas sempre aparecem!
    const isCom = (Number(m.is_comanda) === 1) || 
                  (m.tipo && String(m.tipo).toLowerCase().includes('comanda')) || 
                  String(m.numero || '').toLowerCase().startsWith('comanda');
    if (!isCom) return true;

    // Comandas criadas e ativas no banco: sempre exibe para permitir lançamento!
    return true;
  });

  const optionsHtml = '<option value="">Selecione a Mesa</option>' + 
    '<option value="BALCAO" style="font-weight:bold; color:#27ae60;" data-tipo="balcao">🏪 BALCÃO / VENDA DIRETA</option>' +
    '<option value="DELIVERY" style="font-weight:bold; color:#e67e22;" data-tipo="delivery">🛵 DELIVERY</option>' +
    mesasValidas.map(m => {
      const { isNum, isBalc, isFunc, isComMesa } = classificarMesaAdmin(m);
      let label = m.numero;
      if (isFunc) {
        const nomeLimpo = extrairNomeLimpoFuncionario(m);
        label = `Funcionário: ${nomeLimpo}`;
      } else if (isBalc) {
        const numLimpo = String(m.numero || '').replace(/^comanda\s*balc[aã]o\s*/i, '').replace(/^balc[aã]o\s*/i, '').trim();
        label = numLimpo ? `Comanda Balcão ${numLimpo}` : 'Comanda Balcão';
      } else if (isComMesa) {
        const numLimpo = String(m.numero || '').replace(/^comanda\s*mesa\s*/i, '').replace(/^comanda\s*/i, '').replace(/^mesa\s*/i, '').trim();
        label = numLimpo ? `Comanda Mesa ${numLimpo}` : 'Comanda Mesa';
      } else if (isNum) {
        label = `Mesa ${m.numero}`;
      }
      const badge = isFunc ? '👤 ' : (isBalc ? '🏪 ' : (isComMesa ? '🍽️ ' : '🪑 '));
      const statusStr = (m.status || 'livre').toUpperCase();
      return `<option value="${m.id}" data-tipo="${m.tipo || 'mesa'}" ${isFunc ? 'data-funcionario="true"' : ''} style="${isFunc ? 'color:#8e44ad; font-weight:bold;' : ''}">${badge}${label} (${statusStr})</option>`;
    }).join('');
  
  if (select.innerHTML !== optionsHtml) {
    const valAnterior = select.value;
    select.innerHTML = optionsHtml;
    const targetToSet = window.comandaRecemCriadaId ? String(window.comandaRecemCriadaId) : valAnterior;
    if (targetToSet && Array.from(select.options).some(o => String(o.value) === String(targetToSet))) {
      select.value = targetToSet;
    }
    sincronizarFiltroCustomizadoLancar();
  }

  if (!select.dataset.listenerAdded) {
    select.addEventListener('change', () => {
      const isDeliv = select.value === 'DELIVERY';
      const opt = select.selectedOptions ? select.selectedOptions[0] : null;
      const isFuncOpt = opt && (opt.dataset.funcionario === 'true' || opt.innerText.includes('Funcionário'));
      const labelTaxa = document.getElementById('lancar-taxa-label');
      const toggleTaxa = document.getElementById('lancar-taxa-toggle');
      
      if (isDeliv) {
        if (labelTaxa) labelTaxa.innerText = 'TAXA';
        if (toggleTaxa) {
          toggleTaxa.checked = true;
          toggleTaxa.disabled = true;
        }
      } else if (isFuncOpt) {
        if (labelTaxa) labelTaxa.innerText = 'ISENTA';
        if (toggleTaxa) {
          toggleTaxa.checked = false;
          toggleTaxa.disabled = true;
        }
      } else {
        if (labelTaxa) labelTaxa.innerText = '10%';
        if (toggleTaxa) {
          toggleTaxa.checked = true;
          toggleTaxa.disabled = false;
        }
      }
      renderizarCarrinhoLancar();
    });
    select.dataset.listenerAdded = 'true';
  }
}

async function abrirModalCriarComandaLancar() {
  return new Promise(async (resolve) => {
    let modalEl = document.getElementById('modal-criar-comanda-lancar');
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'modal-criar-comanda-lancar';
      modalEl.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px); z-index: 999999; display: flex; align-items: center; justify-content: center; padding: 15px;';
      document.body.appendChild(modalEl);
    }

    modalEl.innerHTML = `
      <div style="background: white; border-radius: 16px; max-width: 400px; width: 100%; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.2); overflow: hidden; animation: popInModal 0.2s ease-out;">
        <!-- CABEÇALHO COM BOTAO X -->
        <div style="display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid #f1f5f9; background: #fff;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 1.3rem;">➕</span>
            <h3 style="margin: 0; font-size: 1.05rem; font-weight: 800; color: #1e293b;">Criar Mesa / Comanda</h3>
          </div>
          <span id="close-modal-criar-comanda" style="font-size: 1.5rem; font-weight: bold; color: #000; cursor: pointer; line-height: 1; padding: 2px 6px; user-select: none;">&times;</span>
        </div>

        <!-- CORPO DO MODAL -->
        <div style="padding: 20px; text-align: left;">
          <label style="display: block; font-weight: bold; color: #334155; font-size: 0.9rem; margin-bottom: 6px;">Número ou Nome da Comanda/Mesa (máx 12 letras):</label>
          <input type="text" id="input-nome-comanda-novo" placeholder="ex: 15, VIP, Comanda 05, Lucas..." maxlength="12"
                 style="width: 100%; padding: 10px 14px; border-radius: 10px; border: 2px solid #cbd5e0; font-size: 1rem; font-weight: 600; outline: none; box-sizing: border-box; background: #f8fafc; margin-bottom: 12px;">
          
          <label style="display: block; font-weight: bold; color: #334155; font-size: 0.9rem; margin-bottom: 6px;">Direcionar para:</label>
          <select id="select-tipo-comanda-novo" style="width: 100%; padding: 10px 14px; border-radius: 10px; border: 2px solid #cbd5e0; font-size: 1rem; font-weight: 600; outline: none; box-sizing: border-box; background: #f8fafc;">
            <option value="comanda">🍽️ Comanda de Mesa</option>
            <option value="balcao">🏪 Comanda de Balcão</option>
            <option value="funcionario">👤 Consumo de Funcionário</option>
          </select>

          <p style="font-size: 0.78rem; color: #64748b; margin: 12px 0 0 0;">Ela ficará disponível imediatamente para lançar pedidos no Admin e nos Garçons.</p>
        </div>

        <!-- RODAPÉ -->
        <div style="padding: 0 20px 20px 20px; display: flex; gap: 10px;">
          <button id="btn-cancelar-criar-comanda" style="flex: 1; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e0; background: #f1f5f9; color: #475569; font-weight: 700; cursor: pointer;">Cancelar</button>
          <button id="btn-confirmar-criar-comanda" style="flex: 1; padding: 12px; border-radius: 10px; border: none; background: #2563eb; color: white; font-weight: 800; cursor: pointer; box-shadow: 0 2px 4px rgba(37,99,235,0.2);">Criar & Selecionar</button>
        </div>
      </div>
    `;

    modalEl.style.display = 'flex';
    const inputTxt = document.getElementById('input-nome-comanda-novo');
    if (inputTxt) setTimeout(() => inputTxt.focus(), 100);

    const fechar = () => {
      modalEl.style.display = 'none';
    };

    document.getElementById('close-modal-criar-comanda').onclick = fechar;
    document.getElementById('btn-cancelar-criar-comanda').onclick = fechar;

    const salvar = async () => {
      const valor = (inputTxt ? inputTxt.value : '').trim();
      const tipo = document.getElementById('select-tipo-comanda-novo') ? document.getElementById('select-tipo-comanda-novo').value : 'mesa';
      if (!valor) return mostrarAlerta("Digite o número ou nome da mesa/comanda", "Atenção", "⚠️");

      const isFuncionarioCriar = (tipo === 'funcionario');
      const nomeLimpoCriar = isFuncionarioCriar ? extrairNomeLimpoFuncionario(valor) : valor;
      const nomeFinal = isFuncionarioCriar ? `FUNC: ${nomeLimpoCriar}` : valor;
      try {
        const res = await fetch('/api/mesas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            numero: nomeFinal, 
            tipo: isFuncionarioCriar ? 'funcionario' : tipo, 
            is_comanda: 1,
            is_funcionario: isFuncionarioCriar ? 1 : 0,
            funcionario_nome: isFuncionarioCriar ? nomeLimpoCriar : undefined
          })
        });
        if (res.ok) {
          const data = await res.json();
          window.comandaRecemCriadaId = data.id;
          fechar();
          mostrarToast(`✅ ${isFuncionarioCriar ? 'Consumo de Funcionário' : (tipo === 'balcao' ? 'Comanda Balcão' : 'Mesa')} "${valor}" pronta!`);
          await carregarMesasLancar();
          
          // Seleciona a mesa recém criada no dropdown com match exato por ID
          const select = document.getElementById('lancar-mesa-select');
          if (select) {
            const targetId = String(data.id || '');
            let optToSelect = null;
            if (targetId) {
              optToSelect = Array.from(select.options).find(o => String(o.value) === targetId);
            }
            if (!optToSelect) {
              const targetNum = String(valor).trim().toLowerCase();
              optToSelect = Array.from(select.options).find(o => 
                o.value !== '' && o.value !== 'BALCAO' && o.value !== 'DELIVERY' && 
                o.innerText.toLowerCase().includes(targetNum)
              );
            }
            if (optToSelect) {
              select.value = optToSelect.value;
              select.dispatchEvent(new Event('change'));
              const customLabel = document.getElementById('custom-select-label-lancar');
              if (customLabel) customLabel.innerText = optToSelect.innerText;
            }
            if (typeof sincronizarFiltroCustomizadoLancar === 'function') {
              sincronizarFiltroCustomizadoLancar();
            }
          }
        } else {
          const err = await res.json();
          mostrarAlerta(err.error || "Erro ao criar comanda", "Erro", "❌");
        }
      } catch (e) {
        mostrarAlerta("Erro de conexão ao criar comanda.");
      }
    };

    document.getElementById('btn-confirmar-criar-comanda').onclick = salvar;
    if (inputTxt) {
      inputTxt.onkeydown = (e) => {
        if (e.key === 'Enter') salvar();
      };
    }
  });
}

async function carregarMesasLancar() {
  if (_mesasLancarCache) {
    renderizarMesasSelectLancar(_mesasLancarCache);
  }
  try {
    const res = await fetch('/api/mesas', { cache: 'no-cache' });
    const mesas = await res.json();
    renderizarMesasSelectLancar(mesas);
  } catch (e) {
    console.error("Erro ao carregar mesas de lançar:", e);
  }
}

function exibirCategoriasLancar() {
  const container = document.getElementById('lancar-menu-categorias');
  if (!container) return;

  if (!container.dataset.wheelAdded) {
    container.addEventListener('wheel', (e) => {
      e.preventDefault();
      container.scrollLeft += e.deltaY;
    });
    container.dataset.wheelAdded = 'true';
  }

  const cardapioAtivo = cardapio.filter(i => i.visivel !== false && i.visivel !== 0);
  const categoriasUnicas = [...new Set(cardapioAtivo.map(item => item.categoria.trim().toLowerCase()))];
  const categorias = ['todas', ...categoriasUnicas];
  container.innerHTML = categorias.map(cat => {
    const nomeExibicao = cat === 'todas' ? 'Todos' : cat.charAt(0).toUpperCase() + cat.slice(1);
    return `<div class="cat-mini ${cat === 'todas' ? 'ativa' : ''}" id="cat-lancar-${cat}" onclick="alternarCategoriaLancar('${cat}')">${nomeExibicao}</div>`;
  }).join('');
}

function alternarCategoriaLancar(cat) {
  const buscaInput = document.getElementById('lancar-busca-produto');
  if (buscaInput) buscaInput.value = '';
  document.querySelectorAll('#lancar-menu-categorias .cat-mini').forEach(c => c.classList.remove('ativa'));
  const el = document.getElementById(`cat-lancar-${cat}`);
  if (el) el.classList.add('ativa');
  exibirMenuLancar(cat, '');
}

function obterCategoriaLancarAtiva() {
  const ativa = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
  return ativa ? ativa.id.replace('cat-lancar-', '') : 'todas';
}

let debounceBuscaLancar = null;
function filtrarProdutosLancar() {
  const buscaInput = document.getElementById('lancar-busca-produto');
  const queryText = (buscaInput?.value || '').trim().toLowerCase();
  
  if (queryText) {
    // Quando há busca ativa, desmarca qualquer categoria selecionada
    document.querySelectorAll('#lancar-menu-categorias .cat-mini').forEach(c => c.classList.remove('ativa'));
  } else {
    // Quando a busca é limpa, reativa a categoria 'todas'
    const temAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
    if (!temAtiva) {
      const elTodas = document.getElementById('cat-lancar-todas');
      if (elTodas) elTodas.classList.add('ativa');
    }
  }

  if (debounceBuscaLancar) clearTimeout(debounceBuscaLancar);
  debounceBuscaLancar = setTimeout(() => {
    const categoria = queryText ? 'todas' : obterCategoriaLancarAtiva();
    exibirMenuLancar(categoria, queryText);
  }, 100);
}

function exibirMenuLancar(categoria, queryTexto = '') {
  const container = document.getElementById('lancar-menu-grid');
  if (!container) return;
  
  const cardapioAtivo = cardapio.filter(i => i.visivel !== false && i.visivel !== 0);
  let itens = cardapioAtivo;
  if (queryTexto) {
    itens = cardapioAtivo.filter(i => i.nome.trim().toLowerCase().includes(queryTexto));
  } else if (categoria !== 'todas') {
    itens = cardapioAtivo.filter(i => i.categoria.trim().toLowerCase() === categoria);
  }

  container.innerHTML = itens.map(item => {
    let estoqueNum = -1;
    if (item.estoque !== null && item.estoque !== undefined && item.estoque !== '') {
      estoqueNum = parseInt(item.estoque);
    }
    if (isNaN(estoqueNum)) estoqueNum = -1;
    
    // CÁLCULO DE SINCRONIZAÇÃO: Subtrai o que já está no carrinho
    const noCarrinho = carrinhoLancar.filter(c => c.menu_id === item.id).reduce((s, i) => s + i.quantidade, 0);
    const disponivelReal = (estoqueNum !== -1) ? (estoqueNum - noCarrinho) : -1;
    
    const temEstoqueDefinido = estoqueNum !== -1;

    return `
    <div class="item-menu-mini" onclick="adicionarAoCarrinhoLancar(${item.id})" style="position: relative; display: flex; flex-direction: column; opacity: ${disponivelReal === 0 ? '0.6' : '1'}; min-height: 155px !important; height: auto !important; background: white; border-radius: 12px; overflow: hidden; border: 1px solid #eee; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
      <!-- Container de Info (TOPO DIREITO) -->
      <div style="position: absolute; top: 6px; right: 6px; z-index: 10; display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
        <!-- Preço -->
        <div style="background: #27ae60; color: white; padding: 4px 8px; border-radius: 6px; font-weight: 900; font-size: 1.0rem; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">R$ ${item.preco.toFixed(2)}</div>

        <!-- Info de ESTOQUE -->
        <div style="background: ${disponivelReal <= 0 ? '#e74c3c' : '#3498db'}; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 0.8rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">
          ${temEstoqueDefinido ? `<span>📦</span> ${disponivelReal}` : '<span>♾️</span> Ilimitado'}
        </div>
        
        <!-- Promoção, Cozinha e Churrasco -->
        ${item.em_promocao ? `<div style="background: #f1c40f; color: #2c3e50; padding: 2px 6px; border-radius: 4px; font-weight: 900; font-size: 0.75rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); white-space: nowrap; width: max-content;">🔥 Promo ${item.preco_original ? `<span style="text-decoration: line-through; opacity: 0.75; font-weight: 600; margin-left: 2px;">R$ ${Number(item.preco_original).toFixed(2)}</span>` : ''}</div>` : ''}
        ${isItemParaCozinha(item) ? `<div style="background: #e74c3c; color: white; padding: 2px 6px; border-radius: 4px; font-weight: 900; font-size: 0.75rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">🍳 Cozinha</div>` : ''}
        ${isItemParaChurrasco(item) ? `<div style="background: #e67e22; color: white; padding: 2px 6px; border-radius: 4px; font-weight: 900; font-size: 0.75rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">🍢 Churrasco</div>` : ''}
      </div>

      <img src="${item.imagem || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" alt="${item.nome}" style="filter: ${disponivelReal === 0 ? 'grayscale(1)' : 'none'}; height: 110px !important; width: 100%; object-fit: cover; display: block; border-bottom: 1px solid #f0f0f0;">
      <div style="padding: 4px 8px !important; display: flex; flex-direction: column; flex-grow: 1; justify-content: flex-start;">
        <h4 style="margin: 0 !important; font-size: 0.85rem !important; color: #2c3e50 !important; line-height: 1.1 !important; font-weight: 700 !important; white-space: normal !important; text-align: left !important;">${item.nome}</h4>
      </div>
    </div>
    `}).join('');}

async function adicionarAoCarrinhoLancar(itemId) {
  const item = cardapio.find(m => m.id === itemId);
  if (!item) return;
  
  // Cálculo do que já está no carrinho para validar estoque antes de adicionar
  const noCarrinho = carrinhoLancar.filter(c => c.menu_id === itemId).reduce((s, i) => s + i.quantidade, 0);
  
  if (item.estoque !== -1 && (noCarrinho + 1) > item.estoque) {
    return await mostrarAlerta("Limite de estoque atingido!", "Estoque", "📦");
  }

  const exist = carrinhoLancar.find(c => c.menu_id === itemId);
  if (exist) {
    exist.quantidade++;
  } else {
    carrinhoLancar.push({ menu_id: item.id, nome: item.nome, preco: item.preco, quantidade: 1 });
  }
  
  renderizarCarrinhoLancar();
  // Força atualização do estoque no cardápio
  const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
  const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
  exibirMenuLancar(catNome);
}

function renderizarCarrinhoLancar() {
  salvarCarrinhoLancarStorage();
  const container = document.getElementById('lancar-carrinho');
  if (!container) return;
  
  const cobrarTaxa = document.getElementById('lancar-taxa-toggle') ? document.getElementById('lancar-taxa-toggle').checked : true;

  if (carrinhoLancar.length === 0) {
    container.innerHTML = '<p style="text-align: center; margin-top: 2rem; opacity: 0.5;">Adicione itens do cardápio...</p>';
    const elTotal = document.getElementById('lancar-total');
    if (elTotal) elTotal.innerText = 'R$ 0,00';
    return;
  }
  
  let subtotal = 0;
  container.innerHTML = carrinhoLancar.map((item, index) => {
    // Busca a imagem do item no cardápio global
    const itemMenu = cardapio.find(m => m.id === item.menu_id);
    const imagemUrl = itemMenu ? itemMenu.imagem : 'https://placehold.co/50';
    const precoPadrao = (itemMenu && itemMenu.preco !== undefined && itemMenu.preco !== null) ? parseFloat(itemMenu.preco) : parseFloat(item.preco || 0);
    const precoUnitario = (item.preco !== undefined && item.preco !== null) ? parseFloat(item.preco) : precoPadrao;
    const isPrecoEspecial = Math.abs(precoUnitario - precoPadrao) > 0.001;

    subtotal += precoUnitario * item.quantidade;

    return `
      <div class="item-edicao" style="padding: 10px; margin-bottom: 10px; border-radius: 12px; background: #fff; border: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.02);">
        
        <!-- LINHA 1: IMAGEM + NOME + REMOVER -->
        <div style="display: flex; align-items: center; gap: 10px;">
          <img src="${imagemUrl || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" style="width: 45px; height: 45px; border-radius: 8px; object-fit: cover; background: #f8fafc; border: 1px solid #eee;">
          
          <div style="flex: 1; min-width: 0; text-align: left;">
            <strong style="font-size: 0.9rem; color: #1e293b; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${item.nome}</strong>
            <div style="display: flex; align-items: center; gap: 6px; margin-top: 2px;">
              <button type="button" 
                      onclick="abrirModalPrecoEspecialCarrinho(${index})" 
                      title="Clique para definir um preço especial" 
                      style="display: inline-flex; align-items: center; gap: 4px; background: ${isPrecoEspecial ? '#eff6ff' : '#f8fafc'}; color: ${isPrecoEspecial ? '#1d4ed8' : '#475569'}; border: 1px ${isPrecoEspecial ? 'solid #3b82f6' : 'dashed #cbd5e1'}; border-radius: 5px; padding: 1px 6px; font-size: 0.75rem; font-weight: 800; cursor: pointer; transition: all 0.2s;">
                <span>${isPrecoEspecial ? '🏷️ Especial:' : '🏷️'} R$ ${precoUnitario.toFixed(2)} un.</span>
                <span style="font-size: 0.65rem; opacity: 0.7;">✏️</span>
              </button>
            </div>
          </div>

          <button onclick="removerDoCarrinhoLancar(${index})" style="width: 28px; height: 28px; border-radius: 6px; border: none; background: #fef2f2; color: #ef4444; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 0.8rem; transition: all 0.2s ease; flex-shrink: 0;" onmouseover="this.style.background='#fee2e2'" onmouseout="this.style.background='#fef2f2'">✕</button>
        </div>
        
        <!-- OBSERVAÇÃO -->
        <div style="margin: 2px 0;">
          <input type="text" 
                 placeholder="📝 Observação..." 
                 maxlength="150"
                 value="${item.observacao || ''}" 
                 oninput="carrinhoLancar[${index}].observacao = this.value"
                 style="width: 100%; padding: 6px 10px; border-radius: 6px; border: 1px solid #edf2f7; font-size: 0.8rem; background: #fdfdfd;">
        </div>

        <!-- LINHA 2: CONTROLES + SUBTOTAL DA LINHA -->
        <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 5px; border-top: 1px solid #f1f5f9;">
          <div style="display: flex; align-items: center; border: 1.5px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: #fff; height: 32px;">
            <button onclick="alterarQtdCarrinhoLancar(${index}, ${item.quantidade - 1})" 
                    style="width: 32px; height: 100%; border: none; background: #fff; color: #ef4444; font-weight: bold; cursor: pointer; border-right: 1.5px solid #e2e8f0;">-</button>
            <span style="min-width: 35px; text-align: center; font-weight: 800; font-size: 0.9rem; color: #1e293b;">${item.quantidade}</span>
            <button onclick="alterarQtdCarrinhoLancar(${index}, ${item.quantidade + 1})" 
                    style="width: 32px; height: 100%; border: none; background: #fff; color: #22c55e; font-weight: bold; cursor: pointer; border-left: 1.5px solid #e2e8f0;">+</button>
          </div>
          <div style="text-align: right;">
            ${isPrecoEspecial ? `<small style="font-size: 0.65rem; color: #94a3b8; text-decoration: line-through; display: block; margin-bottom: -2px;">R$ ${(precoPadrao * item.quantidade).toFixed(2)}</small>` : ''}
            <strong style="color: ${isPrecoEspecial ? '#1d4ed8' : '#166534'}; font-size: 1rem; font-weight: 800;">R$ ${(precoUnitario * item.quantidade).toFixed(2)}</strong>
          </div>
        </div>
      </div>`;
  }).join('');
  
  const selectMesa = document.getElementById('lancar-mesa-select');
  const isDelivery = selectMesa && selectMesa.value === 'DELIVERY';
  
  const containerTaxaToggle = document.getElementById('lancar-taxa-container');
  if (containerTaxaToggle) {
    containerTaxaToggle.style.display = isDelivery ? 'none' : 'flex';
  }

  const elTotal = document.getElementById('lancar-total');
  if (elTotal) {
    elTotal.innerHTML = isDelivery 
      ? `<div style="display:flex; align-items:center; gap:8px;"><span style="font-size:1.1rem; color:#64748b; font-weight:800; text-transform:uppercase;">Valor s/ Taxa:</span> <span style="font-size:1.5rem; color:#e67e22; font-weight:900;">R$ ${subtotal.toFixed(2)}</span></div>`
      : `R$ ${(cobrarTaxa ? subtotal * 1.10 : subtotal).toFixed(2)}`;
  }
  
  atualizarResumoDeliveryModal();
}

async function abrirModalPrecoEspecialCarrinho(index) {
  const item = carrinhoLancar[index];
  if (!item) return;

  const itemMenu = cardapio.find(m => m.id === item.menu_id) || {};
  const precoPadrao = (itemMenu.preco !== undefined && itemMenu.preco !== null) ? parseFloat(itemMenu.preco) : parseFloat(item.preco || 0);
  const precoAtual = (item.preco !== undefined && item.preco !== null) ? parseFloat(item.preco) : precoPadrao;
  const isPersonalizado = Math.abs(precoAtual - precoPadrao) > 0.001;

  const result = await Swal.fire({
    title: '🏷️ Preço Especial do Item',
    html: `
      <div style="text-align: left; font-size: 0.9rem; color: #334155; margin-bottom: 12px;">
        <div style="font-weight: 800; font-size: 1.05rem; color: #0f172a; margin-bottom: 6px;">${item.nome}</div>
        <div style="display: flex; justify-content: space-between; align-items: center; background: #f8fafc; padding: 6px 10px; border-radius: 6px; border: 1px solid #e2e8f0; margin-bottom: 6px;">
          <span style="color: #64748b;">Preço do cardápio:</span>
          <strong style="color: #0f172a;">R$ ${precoPadrao.toFixed(2)}</strong>
        </div>
        ${isPersonalizado ? `
        <div style="display: flex; justify-content: space-between; align-items: center; background: #eff6ff; padding: 6px 10px; border-radius: 6px; border: 1px solid #bfdbfe; margin-bottom: 6px;">
          <span style="color: #1d4ed8; font-weight: 700;">Preço especial atual:</span>
          <strong style="color: #1d4ed8;">R$ ${precoAtual.toFixed(2)}</strong>
        </div>` : ''}
        <label style="display: block; font-weight: 700; color: #1e293b; margin-top: 10px; margin-bottom: 4px;">Novo preço unitário (R$):</label>
      </div>
    `,
    input: 'number',
    inputValue: precoAtual.toFixed(2),
    inputAttributes: {
      step: '0.01',
      min: '0',
      placeholder: '0.00'
    },
    showDenyButton: isPersonalizado,
    denyButtonText: '🔄 Restaurar Padrão',
    denyButtonColor: '#64748b',
    showCancelButton: true,
    confirmButtonText: '💾 Salvar Preço',
    confirmButtonColor: '#2563eb',
    cancelButtonText: 'Cancelar',
    didOpen: () => {
      const input = Swal.getInput();
      const confirmBtn = Swal.getConfirmButton();
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.style.setProperty('opacity', '0.45', 'important');
        confirmBtn.style.setProperty('cursor', 'not-allowed', 'important');
        confirmBtn.style.setProperty('pointer-events', 'none', 'important');
      }
      if (input && confirmBtn) {
        const precoOriginal = parseFloat(precoAtual.toFixed(2));
        const validarMudanca = () => {
          const raw = String(input.value || '').trim();
          const val = parseFloat(raw);
          const mudou = raw !== '' && !isNaN(val) && val >= 0 && Math.abs(val - precoOriginal) > 0.001;
          confirmBtn.disabled = !mudou;
          confirmBtn.style.setProperty('opacity', mudou ? '1' : '0.45', 'important');
          confirmBtn.style.setProperty('cursor', mudou ? 'pointer' : 'not-allowed', 'important');
          confirmBtn.style.setProperty('pointer-events', mudou ? 'auto' : 'none', 'important');
        };
        input.addEventListener('input', validarMudanca);
        input.addEventListener('change', validarMudanca);
        input.addEventListener('keyup', validarMudanca);
      }
    },
    inputValidator: (value) => {
      if (value === '' || isNaN(value)) return 'Digite um valor válido!';
      const val = parseFloat(value);
      if (val < 0) return 'O preço não pode ser negativo!';
      if (Math.abs(val - precoAtual) < 0.001) {
        return 'O valor é igual ao preço atual. Altere o valor para salvar.';
      }
    }
  });

  if (result.isDenied) {
    const mudou = Math.abs(precoAtual - precoPadrao) > 0.001;
    if (mudou) {
      item.preco = precoPadrao;
      renderizarCarrinhoLancar();
      mostrarToast(`🔄 Preço restaurado para o padrão (R$ ${precoPadrao.toFixed(2)})`);
    } else {
      mostrarToast(`Preço já é o padrão: R$ ${precoPadrao.toFixed(2)}`, 'info');
    }
  } else if (result.isConfirmed) {
    const novoPreco = parseFloat(result.value);
    if (!isNaN(novoPreco) && novoPreco >= 0) {
      const precoFinal = Math.round(novoPreco * 100) / 100;
      const mudou = Math.abs(precoFinal - precoAtual) > 0.001;
      if (mudou) {
        item.preco = precoFinal;
        renderizarCarrinhoLancar();
        const dif = item.preco - precoPadrao;
        if (Math.abs(dif) > 0.001) {
          mostrarToast(`🏷️ Preço especial definido: R$ ${item.preco.toFixed(2)}`);
        } else {
          mostrarToast(`🔄 Preço restaurado para o padrão: R$ ${item.preco.toFixed(2)}`);
        }
      } else {
        mostrarToast(`Preço mantido em R$ ${precoAtual.toFixed(2)}`, 'info');
      }
    }
  }
}

function atualizarResumoDeliveryModal() {
  const subtotal = carrinhoLancar.reduce((s, i) => s + (i.preco * i.quantidade), 0);
  const inputTaxaEl = document.getElementById('lancar-delivery-taxa');
  const rawVal = inputTaxaEl ? inputTaxaEl.value.trim() : '';
  const taxaVal = rawVal !== '' ? (parseFloat(rawVal) || 0) : 0;
  const total = subtotal + taxaVal;

  const elSub = document.getElementById('modal-delivery-subtotal');
  const elTaxa = document.getElementById('modal-delivery-taxa-label');
  const elTot = document.getElementById('modal-delivery-total');

  if (elSub) elSub.innerText = `R$ ${subtotal.toFixed(2)}`;
  if (elTaxa) {
    if (rawVal === '') {
      elTaxa.innerText = 'R$ 0.00 (Digite o CEP para calcular)';
      elTaxa.style.color = '#7f8c8d';
    } else {
      elTaxa.innerText = `R$ ${taxaVal.toFixed(2)}`;
      elTaxa.style.color = '#d35400';
    }
  }
  if (elTot) elTot.innerText = `R$ ${total.toFixed(2)}`;
}

async function buscarCEPLancarAdmin() {
  const cepInput = document.getElementById('lancar-delivery-cep')?.value.replace(/\D/g, '');
  if (!cepInput || cepInput.length !== 8) return mostrarToast('Digite um CEP válido com 8 dígitos', 'aviso');
  try {
    const res = await fetch(`https://viacep.com.br/ws/${cepInput}/json/`);
    if (res.ok) {
      const data = await res.json();
      if (!data.erro) {
        if (document.getElementById('lancar-delivery-endereco')) document.getElementById('lancar-delivery-endereco').value = data.logradouro || '';
        if (document.getElementById('lancar-delivery-bairro')) document.getElementById('lancar-delivery-bairro').value = data.bairro || '';
        await calcularFreteLancarAdmin();
      } else {
        mostrarToast('CEP não encontrado', 'aviso');
      }
    }
  } catch (e) {
    console.error('Erro ao buscar CEP no lancar:', e);
  }
}

async function calcularFreteLancarAdmin() {
  const cep = document.getElementById('lancar-delivery-cep')?.value.trim();
  const address = document.getElementById('lancar-delivery-endereco')?.value.trim();
  const bairro = document.getElementById('lancar-delivery-bairro')?.value.trim();
  const fullAddress = [cep, address, bairro].filter(Boolean).join(', ');
  if (!fullAddress) return mostrarToast('Digite o CEP, endereço ou bairro para calcular o frete', 'aviso');

  try {
    const res = await fetch('/api/frete/calcular', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cep: cep, endereco: [address, bairro].filter(Boolean).join(', ') })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success) {
        const inputTaxa = document.getElementById('lancar-delivery-taxa');
        if (inputTaxa) inputTaxa.value = data.valor_taxa.toFixed(2);
        atualizarResumoDeliveryModal();
        recalcularTotalLancar();
        mostrarToast(`Frete calculado: R$ ${data.valor_taxa.toFixed(2)} (${data.distancia_km} km)`, 'sucesso');
      } else if (data.error) {
        mostrarToast(data.error, 'erro');
      }
    }
  } catch (e) {
    console.error('Erro ao calcular frete lancar:', e);
  }
}

async function limparCarrinhoLancar() {
  if (carrinhoLancar.length === 0) return;
  if (await mostrarConfirmacao("Deseja esvaziar todo o carrinho?", "Limpar Tudo", "Confirmar", "Cancelar", "🗑️")) {
    carrinhoLancar = [];
    limparCarrinhoLancarStorage();
    renderizarCarrinhoLancar();
    resetarMesaLancar();
    // Força atualização do estoque no cardápio
    const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
    const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
    exibirMenuLancar(catNome);
    mostrarToast("🗑️ Carrinho esvaziado");
  }
}

async function alterarQtdCarrinhoLancar(index, qtd) {
  const novaQtd = parseInt(qtd);
  if (novaQtd <= 0) return; // Se for 0, usa o botão de remover

  const itemMenu = cardapio.find(m => m.id === carrinhoLancar[index].menu_id);
  if (itemMenu && itemMenu.estoque !== -1 && novaQtd > itemMenu.estoque) {
    await mostrarAlerta("Estoque insuficiente!", "Estoque", "📦");
    return;
  }
  
  carrinhoLancar[index].quantidade = novaQtd; 
  renderizarCarrinhoLancar(); 
  
  // Força atualização do estoque no cardápio
  const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
  const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
  exibirMenuLancar(catNome);
}

function removerDoCarrinhoLancar(index) { 
  carrinhoLancar.splice(index, 1); 
  renderizarCarrinhoLancar(); 
  
  // Força atualização do estoque no cardápio
  const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
  const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
  exibirMenuLancar(catNome);
}

function abrirModalLancarDelivery() {
  if (document.getElementById('lancar-delivery-cep')) document.getElementById('lancar-delivery-cep').value = '';
  if (document.getElementById('lancar-delivery-taxa')) document.getElementById('lancar-delivery-taxa').value = '';
  document.getElementById('lancar-delivery-nome').value = '';
  document.getElementById('lancar-delivery-telefone').value = '';
  document.getElementById('lancar-delivery-endereco').value = '';
  document.getElementById('lancar-delivery-numero').value = '';
  document.getElementById('lancar-delivery-bairro').value = '';
  document.getElementById('lancar-delivery-pagamento').value = 'Dinheiro';
  document.getElementById('lancar-delivery-troco').value = '';
  document.getElementById('lancar-delivery-obs').value = '';
  document.getElementById('lancar-delivery-troco-container').style.display = 'block';

  atualizarResumoDeliveryModal();
  document.getElementById('modal-lancar-delivery-dados').style.display = 'flex';
  document.body.classList.add('modal-open');
}

function fecharModalLancarDelivery() {
  document.getElementById('modal-lancar-delivery-dados').style.display = 'none';
  document.body.classList.remove('modal-open');
}

function toggleLancarDeliveryTroco() {
  const pag = document.getElementById('lancar-delivery-pagamento').value;
  const container = document.getElementById('lancar-delivery-troco-container');
  if (container) {
    container.style.display = (pag === 'Dinheiro') ? 'block' : 'none';
  }
}

async function confirmarLancarPedidoDelivery() {
  const name = document.getElementById('lancar-delivery-nome').value.trim();
  const phone = document.getElementById('lancar-delivery-telefone').value.trim();
  const address = document.getElementById('lancar-delivery-endereco').value.trim();
  const number = document.getElementById('lancar-delivery-numero').value.trim();
  const payment = document.getElementById('lancar-delivery-pagamento').value;
  const change = document.getElementById('lancar-delivery-troco').value.trim();

  if (!name || !address || !number || !phone) {
    return mostrarAlerta("Nome, Telefone, Endereço e Número são obrigatórios!", "Aviso", "⚠️");
  }

  if (payment === 'Dinheiro') {
    if (!change) {
      return mostrarAlerta("Para pagamentos em Dinheiro, o campo 'Troco para quanto?' é obrigatório!", "Aviso", "⚠️");
    }
    const subtotal = carrinhoLancar.reduce((s,i) => s + (i.preco * i.quantidade), 0);
    const taxaDeliveryInput = parseFloat(document.getElementById('lancar-delivery-taxa')?.value);
    const taxaDeliveryVal = !isNaN(taxaDeliveryInput) ? taxaDeliveryInput : 5.00;
    const totalEstimado = subtotal + taxaDeliveryVal;
    if (parseFloat(change) < totalEstimado) {
      return mostrarAlerta(`O valor recebido (R$ ${parseFloat(change).toFixed(2)}) não pode ser menor que o total do pedido (R$ ${totalEstimado.toFixed(2)})!`, "Aviso", "⚠️");
    }
  }

  fecharModalLancarDelivery();
  await enviarPedidoLoteAdmin(true);

}

let enviandoPedidoLote = false;

async function enviarPedidoLoteAdmin(skipDeliveryForm = false, skipConfirmation = false) {
  if (enviandoPedidoLote) return;

  const selMesa = document.getElementById('lancar-mesa-select');
  const valorMesaOriginal = selMesa ? selMesa.value : '';
  if (!valorMesaOriginal) return await mostrarAlerta("Selecione a mesa, BALCÃO ou DELIVERY!", "Aviso", "⚠️");
  if (carrinhoLancar.length === 0) return await mostrarAlerta("Carrinho vazio!", "Aviso", "⚠️");

  const optSelecionada = selMesa && selMesa.selectedIndex >= 0 ? selMesa.options[selMesa.selectedIndex] : null;
  const textoMesaOriginal = optSelecionada ? optSelecionada.text : '';
  const tipoMesaSelecionada = optSelecionada ? (optSelecionada.dataset.tipo || '') : '';

  const isDelivery = (valorMesaOriginal === 'DELIVERY') || (tipoMesaSelecionada === 'delivery');
  
  if (isDelivery && !skipDeliveryForm) {
    abrirModalLancarDelivery();
    return;
  }

  // Identifica Balcão de forma robusta (opção direta BALCAO, tipo='balcao' da comanda, cache ou texto)
  const mesaObj = (_mesasLancarCache || []).find(m => String(m.id) === String(valorMesaOriginal));
  const isBalcaoDireto = (valorMesaOriginal === 'BALCAO');
  const isComandaBalcao = !isBalcaoDireto && (
    (tipoMesaSelecionada === 'balcao') || 
    (mesaObj && mesaObj.tipo === 'balcao') || 
    (/balc[aã]o/i.test(textoMesaOriginal))
  );
  const isBalcao = isBalcaoDireto || isComandaBalcao;
  const isFuncionarioMesa = !!(mesaObj && (mesaObj.is_funcionario || mesaObj.tipo === 'funcionario' || /^(func|staff|f-)/i.test(mesaObj.numero || '')));
  const funcionarioNomeMesa = (mesaObj && (mesaObj.funcionario_nome || (/^(func|staff|f-)/i.test(mesaObj.numero || '') ? String(mesaObj.numero || '').replace(/^(func|staff|f-)\s*/i, '').trim() : null))) || null;

  let mesaId = valorMesaOriginal;
  const garcomId = isDelivery ? 'DELIVERY' : 'ADMIN';
  const cobrarTaxa = document.getElementById('lancar-taxa-toggle').checked;
  const subtotal = carrinhoLancar.reduce((s,i) => s + (i.preco * i.quantidade), 0);
  const taxaDeliveryInput = parseFloat(document.getElementById('lancar-delivery-taxa')?.value);
  const taxaDeliveryVal = !isNaN(taxaDeliveryInput) ? taxaDeliveryInput : 5.00;
  const totalEstimado = isDelivery ? subtotal + taxaDeliveryVal : (cobrarTaxa ? subtotal * 1.10 : subtotal);

  if (!skipConfirmation && !await mostrarConfirmacao(`Confirmar lançamento de R$ ${totalEstimado.toFixed(2)}?`, "Novo Pedido", "Confirmar", "Cancelar", "🚀")) return;

  enviandoPedidoLote = true;
  const btn = document.querySelector("button[onclick='enviarPedidoLoteAdmin()']");
  if (btn) { btn.disabled = true; btn.innerText = "⏳ ENVIANDO..."; }

  let pedidoExistente = null;
  if (valorMesaOriginal !== 'BALCAO' && valorMesaOriginal !== 'DELIVERY') {
    const resMesa = await fetch(`/api/pedidos/mesa/${valorMesaOriginal}`);
    pedidoExistente = await resMesa.json();
    mesaId = valorMesaOriginal;
  } else {
    mesaId = null;
  }

  let wppTelefone = null;
  let customObs = '';
  let formaPag = null;
  let vRecebido = 0;
  let vTroco = 0;

  if (isDelivery) {
    const name = document.getElementById('lancar-delivery-nome') ? document.getElementById('lancar-delivery-nome').value.trim() : '';
    const phone = document.getElementById('lancar-delivery-telefone') ? document.getElementById('lancar-delivery-telefone').value.trim() : '';
    const address = document.getElementById('lancar-delivery-endereco') ? document.getElementById('lancar-delivery-endereco').value.trim() : '';
    const number = document.getElementById('lancar-delivery-numero') ? document.getElementById('lancar-delivery-numero').value.trim() : '';
    const bairro = document.getElementById('lancar-delivery-bairro') ? document.getElementById('lancar-delivery-bairro').value.trim() : '';
    const payment = document.getElementById('lancar-delivery-pagamento') ? document.getElementById('lancar-delivery-pagamento').value : 'Dinheiro';
    const change = document.getElementById('lancar-delivery-troco') ? document.getElementById('lancar-delivery-troco').value.trim() : '';
    const obs = document.getElementById('lancar-delivery-obs') ? document.getElementById('lancar-delivery-obs').value.trim() : '';

    wppTelefone = phone.replace(/\D/g, '');

    customObs = `🛵 DELIVERY\n`;
    customObs += `👤 Cliente: ${name}\n`;
    if(phone) customObs += `📞 Tel: ${phone}\n`;
    customObs += `🏠 End: ${address}, ${number}\n`;
    if(bairro) customObs += `📍 Bairro/Ref: ${bairro}\n`;
    customObs += `💳 Pagamento: ${payment}`;
    if(payment === 'Dinheiro' && change) customObs += ` (Troco R$ ${parseFloat(change).toFixed(2)})`;
    if(obs) customObs += `\n📝 Obs: ${obs}`;

    formaPag = payment;
    vRecebido = (payment === 'Dinheiro' && change) ? parseFloat(change) : totalEstimado;
    vTroco = (payment === 'Dinheiro' && change) ? (parseFloat(change) - totalEstimado) : 0;
  }

  const url = pedidoExistente ? `/api/pedidos/${pedidoExistente.id}/adicionar` : '/api/pedidos';
  const method = pedidoExistente ? 'PUT' : 'POST';
  const body = pedidoExistente
    ? { itens: carrinhoLancar, cobrar_taxa: isDelivery ? true : cobrarTaxa }
    : { 
        mesa_id: mesaId, 
        garcom_id: garcomId, 
        itens: carrinhoLancar, 
        cobrar_taxa: isDelivery ? true : cobrarTaxa,
        taxa_entrega: isDelivery ? taxaDeliveryVal : undefined,
        endereco: isDelivery ? `${document.getElementById('lancar-delivery-endereco')?.value || ''}, ${document.getElementById('lancar-delivery-numero')?.value || ''}` : undefined,
        observacao: isDelivery ? customObs : undefined,
        cliente_telefone: isDelivery ? wppTelefone : undefined,
        forma_pagamento: isDelivery ? formaPag : undefined,
        valor_recebido: isDelivery ? vRecebido : undefined,
        troco: isDelivery ? vTroco : undefined,
        is_funcionario: isFuncionarioMesa ? 1 : undefined,
        funcionario_nome: isFuncionarioMesa ? (funcionarioNomeMesa || 'Funcionário') : undefined
      };

  try {
    window.adminEnviandoPedidoTimestamp = Date.now();
    window.adminEnviandoPedidoMesaId = valorMesaOriginal;
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (res.ok) {
      const data = await res.json();
      const novoPedidoId = data.id || (pedidoExistente ? pedidoExistente.id : null);
      window.ultimoPedidoCriadoPeloAdmin = novoPedidoId;
      setTimeout(() => { window.ultimoPedidoCriadoPeloAdmin = null; }, 7000);

      // Salva a escolha da taxa para este pedido
      pedidosStatusTaxa[novoPedidoId] = cobrarTaxa;

      const textoSelectLimpo = String(textoMesaOriginal || '')
        .replace(/^[\s🪑🍽️🏪🛵💼🚀]+/gu, '')
        .replace(/\([^)]*\)\s*$/, '')
        .trim();
      const rawNomeDestino = (mesaObj && mesaObj.numero) ? String(mesaObj.numero).trim() : textoSelectLimpo;
      const isComandaMesa = !isBalcao && !isFuncionarioMesa && !isDelivery && (
        tipoMesaSelecionada === 'comanda' ||
        (mesaObj && (Number(mesaObj.is_comanda) === 1 || mesaObj.tipo === 'comanda' || /^comanda\b/i.test(mesaObj.numero || ''))) ||
        /comanda/i.test(textoSelectLimpo)
      );
      const nomeLimpoDestino = rawNomeDestino
        .replace(/^((comanda\s*mesa|comanda\s*balc[aã]o|comanda|mesa|balc[aã]o)\s*:?\s*)+/gi, '')
        .trim();

      // Otimização Balcão Direto: pré-monta os dados do pedido recém-criado em memória para abrir o modal instantaneamente
      let dadosPrecarregadosBalcao = null;
      if (isBalcaoDireto) {
        const itensPrecarregados = (carrinhoLancar || []).map((i, idx) => {
          const menuItem = (typeof cardapio !== 'undefined' && Array.isArray(cardapio)) ? (cardapio.find(m => m.id === i.menu_id) || {}) : {};
          return {
            id: i.id || ('temp-' + idx),
            menu_id: i.menu_id,
            nome: i.nome || menuItem.nome || 'Item',
            preco: (i.preco !== undefined && i.preco !== null) ? Number(i.preco) : (Number(menuItem.preco) || 0),
            quantidade: Number(i.quantidade) || 1,
            observacao: i.observacao || '',
            status: 'pendente',
            categoria: menuItem.categoria || '',
            enviar_cozinha: menuItem.enviar_cozinha,
            enviar_churrasco: menuItem.enviar_churrasco,
            imagem: menuItem.imagem || 'https://placehold.co/50',
            selecionadoFechamento: true
          };
        });

        dadosPrecarregadosBalcao = {
          pedido: {
            id: novoPedidoId,
            mesa_id: null,
            mesa_numero: 'BALCÃO',
            mesa_tipo: 'balcao',
            garcom_id: 'ADMIN',
            status: 'recebido',
            total: totalEstimado,
            cobrar_taxa: cobrarTaxa,
            itens: itensPrecarregados,
            forma_pagamento: 'Dinheiro',
            num_pessoas: 1,
            acrescimo: 0,
            desconto: 0,
            pago_parcial: 0
          },
          itens: itensPrecarregados
        };
      }

      const resumoItensLancar = typeof formatarResumoItensNotificacao === 'function'
        ? formatarResumoItensNotificacao(carrinhoLancar)
        : '';
      const sufixoItensLancar = resumoItensLancar ? ` — ${resumoItensLancar}` : '';

      const isRetLancar = isDelivery && typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal({ observacao: customObs });
      if (typeof adicionarNotificacao === 'function' && Array.isArray(carrinhoLancar) && carrinhoLancar.length > 0) {
        const idSufixo = novoPedidoId ? ` (#${novoPedidoId})` : '';
        let localNotifCarrinho = 'Pedido';
        if (isDelivery) {
          localNotifCarrinho = `${isRetLancar ? 'Retirada' : 'Delivery'}${novoPedidoId ? ` #${novoPedidoId}` : ''}`;
        } else if (isBalcaoDireto) {
          localNotifCarrinho = `Balcão${idSufixo}`;
        } else if (isComandaBalcao) {
          localNotifCarrinho = `${nomeLimpoDestino ? `Comanda Balcão ${nomeLimpoDestino}` : 'Balcão'}${idSufixo}`;
        } else if (isFuncionarioMesa) {
          localNotifCarrinho = `Funcionário: ${funcionarioNomeMesa || nomeLimpoDestino || 'Colaborador'}${idSufixo}`;
        } else if (isComandaMesa) {
          localNotifCarrinho = `${nomeLimpoDestino ? `Comanda ${nomeLimpoDestino}` : 'Comanda'}${idSufixo}`;
        } else {
          localNotifCarrinho = `${nomeLimpoDestino ? `Mesa ${nomeLimpoDestino}` : `Mesa ${valorMesaOriginal}`}${idSufixo}`;
        }

        carrinhoLancar.forEach(ci => {
          if (!ci || Number(ci.quantidade) <= 0) return;
          const itemMenu = Array.isArray(cardapio) ? cardapio.find(m => String(m.id) === String(ci.menu_id)) : null;
          if (!itemMenu || itemMenu.preco === undefined || itemMenu.preco === null) return;
          const pPadrao = Number(parseFloat(itemMenu.preco).toFixed(2));
          const pItem = Number(parseFloat(ci.preco !== undefined && ci.preco !== null ? ci.preco : pPadrao).toFixed(2));
          if (!isNaN(pItem) && !isNaN(pPadrao) && Math.abs(pItem - pPadrao) >= 0.01) {
            adicionarNotificacao(
              '🏷️ PREÇO ESPECIAL',
              `${localNotifCarrinho} • ${ci.nome || itemMenu.nome}: Preço especial definido: R$ ${pItem.toFixed(2)}`,
              '🏷️'
            );
          }
        });
      }

      carrinhoLancar = [];
      limparCarrinhoLancarStorage();
      renderizarCarrinhoLancar();
      resetarMesaLancar();
      
      // Redirecionamento correto conforme o canal/tipo do pedido
      if (isDelivery) {
        window.isFechamentoImediatoBalcao = false;
        mostrarToast((isRetLancar ? "🛍️ Pedido de Retirada lançado com sucesso!" : "🛵 Pedido de Delivery lançado com sucesso!") + sufixoItensLancar);
        switchTab('ativos');
        switchSubTab('delivery');
      } else if (isBalcaoDireto) {
        window.isFechamentoImediatoBalcao = true;
        mostrarToast(`🏪 Pedido de Balcão lançado com sucesso!${sufixoItensLancar}`);
        await aprovarFechamento(novoPedidoId, mesaId, 'BALCÃO', dadosPrecarregadosBalcao);
      } else if (isComandaBalcao) {
        window.isFechamentoImediatoBalcao = false;
        mostrarToast((nomeLimpoDestino ? `🏪 Pedido lançado na Comanda Balcão ${nomeLimpoDestino}!` : "🏪 Pedido lançado no Balcão!") + sufixoItensLancar);
        switchTab('ativos');
        switchSubTab('balcao');
      } else if (isFuncionarioMesa) {
        window.isFechamentoImediatoBalcao = false;
        const nomeFuncToast = funcionarioNomeMesa || nomeLimpoDestino || 'Colaborador';
        mostrarToast(`💼 Pedido lançado com sucesso para Funcionário: ${nomeFuncToast}!${sufixoItensLancar}`);
        switchTab('ativos');
        switchSubTab('garcom');
      } else if (isComandaMesa) {
        window.isFechamentoImediatoBalcao = false;
        mostrarToast((nomeLimpoDestino ? `🍽️ Pedido lançado na Comanda ${nomeLimpoDestino}!` : "🍽️ Pedido lançado na Comanda!") + sufixoItensLancar);
        switchTab('ativos');
        switchSubTab('garcom');
      } else {
        window.isFechamentoImediatoBalcao = false;
        mostrarToast((nomeLimpoDestino ? `🍽️ Pedido lançado na Mesa ${nomeLimpoDestino}!` : "🍽️ Pedido lançado na Mesa!") + sufixoItensLancar);
        switchTab('ativos');
        switchSubTab('garcom');
      }
    } else {
      const err = await res.json();
      const msg = err.error || "Erro ao enviar pedido";
      if (err.error === 'DELIVERY_FECHADO') {
        enviandoPedidoLote = false;
        if (btn) { btn.disabled = false; btn.innerText = "🚀 LANÇAR PEDIDO AGORA"; }
        const ativar = await mostrarConfirmacao(
          "O canal de Delivery está desativado no momento.<br><br>Deseja ativá-lo agora para poder realizar este pedido de Delivery?",
          "Delivery Desativado",
          "Sim, Ativar",
          "Não",
          "🛵"
        );
        if (ativar) {
          const ativou = await ativarDeliveryDireto();
          if (ativou) {
            setTimeout(() => enviarPedidoLoteAdmin(true), 100);
          }
        }
        return;
      }
      if (msg.includes("⚠️")) {
        await mostrarAlerta(msg, "Aviso", "⚠️");
      } else {
        await mostrarAlerta("Erro: " + msg, "Erro", "❌");
      }
    }
  } catch (e) {
    await mostrarAlerta("Erro de conexão", "Erro", "❌");
  } finally {
    enviandoPedidoLote = false;
    window.adminEnviandoPedidoTimestamp = null;
    window.adminEnviandoPedidoMesaId = null;
    if (btn) { btn.disabled = false; btn.innerText = "🚀 LANÇAR PEDIDO AGORA"; }
  }
}
async function carregarStatusCaixa() {
  try {
    const res = await fetch('/api/caixa/status');
    if (!res.ok) return; // Proteção se falhar
    
    caixaAtual = await res.json();
    // Verifica se veio um objeto válido (pode vir null se não tiver caixa aberto, mas não erro)
  } catch (e) {
    console.error("Erro ao carregar caixa:", e);
    return;
  }
  
  const badge = document.getElementById('caixa-status-badge-admin');
  if (badge) {
    badge.style.display = 'inline-flex';
    const statusTxt = caixaAtual ? 'CAIXA ABERTO' : 'CAIXA FECHADO';
    badge.className = `badge-caixa ${caixaAtual ? 'aberto' : 'fechado'}`;
    const gorroAtivo = (elginConfig.gorroNatalAtivo !== false);
    const gorroHtml = gorroAtivo ? `
      <svg class="gorro-natal-svg" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" title="Feliz Natal!">
        <path d="M14 46 C 16 28, 28 12, 44 14 C 54 15, 59 22, 54 31 C 49 39, 42 41, 38 46 Z" fill="#E50914" />
        <path d="M38 24 C 45 18, 52 20, 52 28 C 48 35, 42 39, 38 46 C 41 40, 44 32, 40 25 Z" fill="#B20710" opacity="0.85" />
        <rect x="8" y="44" width="36" height="11" rx="5.5" fill="#FFFFFF" />
        <circle cx="12" cy="49.5" r="3" fill="#E2E8F0" />
        <circle cx="26" cy="49.5" r="3.5" fill="#E2E8F0" />
        <circle cx="40" cy="49.5" r="3" fill="#E2E8F0" />
        <circle cx="53" cy="33" r="6.5" fill="#FFFFFF" />
        <circle cx="51.5" cy="31.5" r="4.5" fill="#F1F5F9" />
      </svg>
    ` : '';
    badge.innerHTML = `${gorroHtml}<span>${statusTxt}</span>`;
  }

  const fechadoView = document.getElementById('caixa-fechado-view');
  const abertoView = document.getElementById('caixa-aberto-view');
  
  if (caixaAtual) {
    fechadoView.classList.add('hidden');
    abertoView.classList.remove('hidden');
    
    // Verifica se os campos existem antes de acessar .toFixed
    document.getElementById('resumo-caixa-inicial').innerText = `R$ ${(caixaAtual.valor_inicial || 0).toFixed(2)}`;
    document.getElementById('resumo-caixa-vendas').innerText = `R$ ${(caixaAtual.total_vendas || 0).toFixed(2)}`;
    document.getElementById('resumo-caixa-dinheiro').innerText = `R$ ${((caixaAtual.valor_inicial || 0) + (caixaAtual.total_dinheiro || 0)).toFixed(2)}`;
    
    document.getElementById('detalhe-caixa-dinheiro').innerText = `R$ ${(caixaAtual.total_dinheiro || 0).toFixed(2)}`;
    document.getElementById('detalhe-caixa-pix').innerText = `R$ ${(caixaAtual.total_pix || 0).toFixed(2)}`;
    document.getElementById('detalhe-caixa-cartao').innerText = `R$ ${(caixaAtual.total_cartao || 0).toFixed(2)}`;
    
    carregarMovimentacoesCaixa(caixaAtual.id);
  } else {
    fechadoView.classList.remove('hidden');
    abertoView.classList.add('hidden');
  }
}

async function abrirCaixa() {
  const inputValor = document.getElementById('caixa-valor-inicial');
  const valor = parseFloat(inputValor.value) || 0;

  if (valor <= 0) {
    return await mostrarAlerta("O valor inicial do caixa deve ser maior que zero (Fundo de troco).", "Aviso", "⚠️");
  }

  try {
    const res = await fetch('/api/caixa/abrir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valor_inicial: valor }),
      showLoadingTitle: "Abrindo Caixa...",
      showLoadingMsg: "Registrando fundo de troco e abrindo o caixa..."
    });
    if (res.ok) {
      carregarStatusCaixa(); // O toast é disparado pelo evento Pusher status-caixa-atualizado
    } else {
      const errRes = await res.json();
      mostrarAlerta(errRes.error || "Erro ao abrir caixa.", "Erro", "❌");
    }
  } catch (err) {
    mostrarAlerta("Erro ao se comunicar com o servidor: " + err.message, "Erro", "❌");
  }
}

async function confirmarFechamentoCaixa() {
  if (!await mostrarConfirmacao("Tem certeza que deseja FECHAR O CAIXA e encerrar o expediente?", "Fechar Caixa", "Confirmar", "Cancelar", "💰")) return;
  
  // Guardamos uma cópia dos dados do caixa antes de fechar para o relatório
  const dadosCaixaParaRelatorio = { ...caixaAtual };
  const valorFinal = caixaAtual.valor_inicial + caixaAtual.total_dinheiro + caixaAtual.total_pix + caixaAtual.total_cartao;
  
  try {
    const res = await fetch('/api/caixa/fechar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: caixaAtual.id, valor_final: valorFinal }),
      showLoadingTitle: "Fechando Caixa...",
      showLoadingMsg: "Processando encerramento do expediente, calculando totais e enviando relatórios para o WhatsApp..."
    });
    
    if (res.ok) {
      await mostrarAlerta(`Caixa fechado com sucesso!\n\nTotal de Vendas: R$ ${dadosCaixaParaRelatorio.total_vendas.toFixed(2)}\nDinheiro em Caixa: R$ ${(dadosCaixaParaRelatorio.valor_inicial + dadosCaixaParaRelatorio.total_dinheiro).toFixed(2)}`, "Sucesso", "✅");
      
      // Zera os indicadores de faturamento e vendas no topo imediatamente
      const elFat = document.getElementById('faturamento-resumo');
      const elVendas = document.getElementById('vendas-dia-resumo');
      if (elFat) elFat.innerText = `R$ 0,00`;
      if (elVendas) elVendas.innerText = `R$ 0,00`;
      
      // Pergunta se deseja imprimir o resumo (PDF)
      // Forçamos a variável global temporariamente para o imprimirResumoDiario usar os dados corretos
      const caixaOriginal = caixaAtual;
      caixaAtual = dadosCaixaParaRelatorio;
      
      await carregarHistorico(); // Garante que o histórico está carregado
      
      if (await mostrarConfirmacao("Deseja imprimir o resumo diário (PDF) do histórico de vendas?", "Imprimir Resumo", "Sim, Imprimir", "Não agora", "💰")) {
          await imprimirResumoDiario();
      }

      // Pergunta se deseja limpar o histórico
      if (await mostrarConfirmacao("Deseja LIMPAR o histórico de pedidos entregues e cancelados agora?", "Limpar Histórico", "Sim, Limpar", "Não", "🗑️")) {
          await limparHistoricoTotal();
      }

      // Restaura e atualiza o status real
      caixaAtual = caixaOriginal;
      carregarStatusCaixa();
    } else {
      const errRes = await res.json();
      await mostrarAlerta("⚠️ Erro ao fechar caixa: " + (errRes.error || "Erro desconhecido"), "Erro", "❌");
    }
  } catch (err) {
    await mostrarAlerta("Erro ao se comunicar com o servidor: " + err.message, "Erro", "❌");
  }
}

let _menuAdminInFlight = null;
let _menuAdminCacheData = null;
let _menuAdminCacheTs = 0;

function invalidarCacheMenuAdmin() {
  _menuAdminCacheData = null;
  _menuAdminCacheTs = 0;
}

async function fetchMenuAdminDeduplicado(forcar = false) {
  const agora = Date.now();
  if (!forcar && _menuAdminCacheData && (agora - _menuAdminCacheTs) < 5000) {
    return _menuAdminCacheData;
  }
  if (!forcar && _menuAdminInFlight) {
    return await _menuAdminInFlight;
  }
  const reqPromise = (async () => {
    const res = await fetch('/api/menu?admin=true');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    _menuAdminCacheData = data;
    _menuAdminCacheTs = Date.now();
    return data;
  })();
  _menuAdminInFlight = reqPromise;
  try {
    return await reqPromise;
  } finally {
    if (_menuAdminInFlight === reqPromise) {
      _menuAdminInFlight = null;
    }
  }
}

async function carregarDadosConfig() {
  await Promise.all([exibirMesasConfig(), exibirGarconsConfig(), exibirMenuConfig(), exibirConfigCategoriasCozinha(), exibirConfigCategoriasChurrasco(), exibirConfigOrdemCategorias()]);
}

// HELPER GLOBAL PARA CONTROLE DE BOTOES (HABILITADO / DESABILITADO)
function setBtnState(btnOrId, enabled, activeBg, activeText, disabledText) {
  const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
  if (!btn) return;
  if (enabled) {
    btn.disabled = false;
    btn.style.background = activeBg || '#27ae60';
    btn.style.opacity = '1';
    btn.style.cursor = 'pointer';
    btn.style.boxShadow = '0 4px 10px rgba(0,0,0,0.15)';
    if (activeText) btn.innerHTML = activeText;
  } else {
    btn.disabled = true;
    btn.style.background = '#94a3b8';
    btn.style.opacity = '0.45';
    btn.style.cursor = 'not-allowed';
    btn.style.boxShadow = 'none';
    if (disabledText) btn.innerHTML = disabledText;
  }
}
window.setBtnState = setBtnState;

// ORDEM DAS CATEGORIAS
let estadoOrdemCategorias = [];

async function exibirConfigOrdemCategorias() {
  const container = document.getElementById('config-ordem-categorias-lista');
  if (!container) return;

  try {
    const [resMenu, resOrdem] = await Promise.all([
      fetchMenuAdminDeduplicado().catch(() => []),
      fetch('/api/config/ordem-categorias').then(r => r.json()).catch(() => [])
    ]);

    const todasCategorias = [...new Set((resMenu || []).map(item => (item.categoria || '').trim()).filter(Boolean))];
    const ordemSalva = Array.isArray(resOrdem) ? resOrdem.map(c => String(c).trim()).filter(Boolean) : [];

    const categoriasOrdenadas = [];
    // 1. Mantém a ordem salva para as categorias existentes
    ordemSalva.forEach(catSalva => {
      const match = todasCategorias.find(c => c.toUpperCase() === catSalva.toUpperCase());
      if (match && !categoriasOrdenadas.some(c => c.toUpperCase() === match.toUpperCase())) {
        categoriasOrdenadas.push(match);
      }
    });

    // 2. Adiciona quaisquer novas categorias que ainda não estavam na lista salva
    todasCategorias.forEach(catReal => {
      if (!categoriasOrdenadas.some(c => c.toUpperCase() === catReal.toUpperCase())) {
        categoriasOrdenadas.push(catReal);
      }
    });

    estadoOrdemCategorias = categoriasOrdenadas;
    snapshotOrdemCategoriasOriginal = JSON.stringify(estadoOrdemCategorias);
    renderizarListaOrdemCategorias();
    atualizarEstadoBtnOrdemCategorias();
  } catch (e) {
    console.error('Erro ao carregar ordem das categorias:', e);
  }
}

let snapshotOrdemCategoriasOriginal = '';
function atualizarEstadoBtnOrdemCategorias() {
  const mudou = JSON.stringify(estadoOrdemCategorias) !== snapshotOrdemCategoriasOriginal;
  setBtnState('btn-salvar-ordem-categorias', mudou, '#3498db', 'SALVAR ORDEM', 'SALVAR ORDEM');
}

function renderizarListaOrdemCategorias() {
  const container = document.getElementById('config-ordem-categorias-lista');
  if (!container) return;

  if (estadoOrdemCategorias.length === 0) {
    container.innerHTML = '<p style="text-align:center; opacity:0.5; padding: 20px;">Nenhuma categoria encontrada no cardápio.</p>';
    return;
  }

  container.innerHTML = estadoOrdemCategorias.map((cat, index) => `
    <div style="display: flex; align-items: center; justify-content: space-between; background: white; padding: 10px 15px; border-radius: 8px; border: 1px solid #e2e8f0; box-shadow: 0 2px 4px rgba(0,0,0,0.02);">
      <div style="display: flex; align-items: center; gap: 12px;">
        <span style="background: #edf2f7; color: #4a5568; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 0.75rem; font-weight: bold;">${index + 1}</span>
        <strong style="color: #2c3e50; font-size: 0.9rem;">${cat}</strong>
      </div>
      <div style="display: flex; gap: 5px;">
        <button onclick="moverCategoria(${index}, -1)" ${index === 0 ? 'disabled style="opacity:0.3; cursor:default;"' : 'style="cursor:pointer;"'} title="Mover para cima" style="background: #f1f5f9; border: 1px solid #cbd5e0; padding: 5px 10px; border-radius: 4px; color: #2c3e50; font-weight: bold;">▲</button>
        <button onclick="moverCategoria(${index}, 1)" ${index === estadoOrdemCategorias.length - 1 ? 'disabled style="opacity:0.3; cursor:default;"' : 'style="cursor:pointer;"'} title="Mover para baixo" style="background: #f1f5f9; border: 1px solid #cbd5e0; padding: 5px 10px; border-radius: 4px; color: #2c3e50; font-weight: bold;">▼</button>
      </div>
    </div>
  `).join('');
}

function moverCategoria(index, direcao) {
  const novoIndex = index + direcao;
  if (novoIndex < 0 || novoIndex >= estadoOrdemCategorias.length) return;

  const temp = estadoOrdemCategorias[index];
  estadoOrdemCategorias[index] = estadoOrdemCategorias[novoIndex];
  estadoOrdemCategorias[novoIndex] = temp;

  renderizarListaOrdemCategorias();
  atualizarEstadoBtnOrdemCategorias();
}

async function salvarOrdemCategorias() {
  const mudou = JSON.stringify(estadoOrdemCategorias) !== snapshotOrdemCategoriasOriginal;
  if (!mudou) {
    mostrarToast("ℹ️ Nenhuma alteração na ordem das categorias.");
    return;
  }

  const btn = document.getElementById('btn-salvar-ordem-categorias');
  if (btn) {
    btn.disabled = true;
    btn.innerText = "⏳ SALVANDO...";
  }

  try {
    const res = await fetch('/api/config/ordem-categorias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ordem: estadoOrdemCategorias })
    });

    if (res.ok) {
      snapshotOrdemCategoriasOriginal = JSON.stringify(estadoOrdemCategorias);
      await mostrarAlerta("✅ Ordem das categorias salva com sucesso!", "Sucesso", "✅");
      // Recarrega o menu globalmente
      if (typeof carregarMenu === 'function') await carregarMenu();
    } else {
      await mostrarAlerta("❌ Erro ao salvar ordem das categorias.", "Erro", "❌");
    }
  } catch (e) {
    console.error('Erro ao salvar ordem:', e);
    await mostrarAlerta("❌ Erro de conexão ao salvar.", "Erro", "❌");
  } finally {
    atualizarEstadoBtnOrdemCategorias();
  }
}

// CONFIGURAÇÃO DE CATEGORIAS DA COZINHA
let snapshotConfigCozinhaOriginal = '';
function atualizarEstadoBtnConfigCozinha() {
  const checks = document.querySelectorAll('.check-cat-cozinha:checked');
  const atual = JSON.stringify(Array.from(checks).map(c => c.value.trim().toUpperCase()).sort());
  const mudou = atual !== snapshotConfigCozinhaOriginal;
  setBtnState('btn-salvar-config-cozinha', mudou, '#2c3e50', 'SALVAR CONFIGURAÇÃO', 'SALVAR CONFIGURAÇÃO');
}

async function exibirConfigCategoriasCozinha() {
  const container = document.getElementById('lista-categorias-cozinha-config');
  if (!container) return;

  if (!container.dataset.changeListenerAdded) {
    container.addEventListener('change', atualizarEstadoBtnConfigCozinha);
    container.dataset.changeListenerAdded = 'true';
  }

  try {
    // Busca todas as categorias existentes no menu
    const menu = await fetchMenuAdminDeduplicado();
    const categorias = [...new Set(menu.map(item => item.categoria.trim().toUpperCase()))].sort();

    // Busca as categorias configuradas para a cozinha
    await carregarConfigCategoriasCozinha();
    const configuradas = configCozinhaCategorias;

    if (categorias.length === 0) {
      container.innerHTML = '<p style="text-align:center; opacity:0.5; padding:10px;">Nenhuma categoria encontrada no cardápio.</p>';
      snapshotConfigCozinhaOriginal = JSON.stringify([]);
      atualizarEstadoBtnConfigCozinha();
      return;
    }

    container.innerHTML = categorias.map(cat => `
      <div style="display: flex; align-items: center; gap: 10px; background: white; padding: 10px; border-radius: 8px; border: 1px solid #e2e8f0;">
        <input type="checkbox" id="check-cat-cozinha-${cat}" class="check-cat-cozinha" value="${cat}" ${configuradas.includes(cat) ? 'checked' : ''} style="width: 18px; height: 18px; cursor: pointer;">
        <label for="check-cat-cozinha-${cat}" style="margin: 0; font-weight: bold; color: #2c3e50; cursor: pointer; flex: 1;">${cat}</label>
        <button onclick="editarCategoria('${cat}')" style="background: none; border: none; cursor: pointer; font-size: 1.1rem; padding: 5px;" title="Editar Nome da Categoria">✏️</button>
      </div>
    `).join('');

    const checks = container.querySelectorAll('.check-cat-cozinha:checked');
    snapshotConfigCozinhaOriginal = JSON.stringify(Array.from(checks).map(c => c.value.trim().toUpperCase()).sort());
    atualizarEstadoBtnConfigCozinha();
  } catch (e) {
    console.error('Erro ao carregar config de cozinha:', e);
    container.innerHTML = '<p style="color:red; padding:10px;">Erro ao carregar configurações.</p>';
  }
}

async function salvarConfigCategoriasCozinha() {
  const checks = document.querySelectorAll('.check-cat-cozinha:checked');
  const categorias = Array.from(checks).map(c => c.value.trim().toUpperCase());
  const atual = JSON.stringify([...categorias].sort());

  if (atual === snapshotConfigCozinhaOriginal) {
    mostrarToast("ℹ️ Nenhuma alteração na configuração da cozinha.");
    return;
  }

  const btn = document.getElementById('btn-salvar-config-cozinha');
  if (btn) {
    btn.disabled = true;
    btn.innerText = "⏳ SALVANDO...";
  }

  try {
    const res = await fetch('/api/config/categorias-cozinha', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categorias })
    });

    if (res.ok) {
      configCozinhaCategorias = categorias; // Atualiza localmente
      snapshotConfigCozinhaOriginal = atual;
      await carregarCardapio(); // RECARREGA O CARDÁPIO PARA SINCRONIZAR OS ITENS
      await mostrarAlerta("✅ Configuração de cozinha salva com sucesso! Todos os itens do cardápio foram sincronizados automaticamente.", "Sucesso", "✅");
    } else {
      throw new Error('Falha ao salvar');
    }
  } catch (e) {
    console.error(e);
    await mostrarAlerta("❌ Erro ao salvar configuração.", "Erro", "❌");
  } finally {
    atualizarEstadoBtnConfigCozinha();
  }
}

// CONFIGURAÇÃO DE CATEGORIAS DO CHURRASQUEIRO
let snapshotConfigChurrascoOriginal = '';
function atualizarEstadoBtnConfigChurrasco() {
  const checks = document.querySelectorAll('.check-cat-churrasco:checked');
  const atual = JSON.stringify(Array.from(checks).map(c => c.value.trim().toUpperCase()).sort());
  const mudou = atual !== snapshotConfigChurrascoOriginal;
  setBtnState('btn-salvar-config-churrasco', mudou, '#e67e22', 'SALVAR CONFIGURAÇÃO', 'SALVAR CONFIGURAÇÃO');
}

async function exibirConfigCategoriasChurrasco() {
  const container = document.getElementById('lista-categorias-churrasco-config');
  if (!container) return;

  if (!container.dataset.changeListenerAdded) {
    container.addEventListener('change', atualizarEstadoBtnConfigChurrasco);
    container.dataset.changeListenerAdded = 'true';
  }

  try {
    const menu = await fetchMenuAdminDeduplicado();
    const categorias = [...new Set(menu.map(item => item.categoria.trim().toUpperCase()))].sort();

    await carregarConfigCategoriasChurrasco();
    const configuradas = configChurrascoCategorias;

    if (categorias.length === 0) {
      container.innerHTML = '<p style="text-align:center; opacity:0.5; padding:10px;">Nenhuma categoria encontrada no cardápio.</p>';
      snapshotConfigChurrascoOriginal = JSON.stringify([]);
      atualizarEstadoBtnConfigChurrasco();
      return;
    }

    container.innerHTML = categorias.map(cat => `
      <div style="display: flex; align-items: center; gap: 10px; background: white; padding: 10px; border-radius: 8px; border: 1px solid #e2e8f0;">
        <input type="checkbox" id="check-cat-churrasco-${cat}" class="check-cat-churrasco" value="${cat}" ${configuradas.includes(cat) ? 'checked' : ''} style="width: 18px; height: 18px; cursor: pointer;">
        <label for="check-cat-churrasco-${cat}" style="margin: 0; font-weight: bold; color: #2c3e50; cursor: pointer; flex: 1;">${cat}</label>
      </div>
    `).join('');

    const checks = container.querySelectorAll('.check-cat-churrasco:checked');
    snapshotConfigChurrascoOriginal = JSON.stringify(Array.from(checks).map(c => c.value.trim().toUpperCase()).sort());
    atualizarEstadoBtnConfigChurrasco();
  } catch (e) {
    console.error('Erro ao carregar config de churrasqueiro:', e);
    container.innerHTML = '<p style="color:red; padding:10px;">Erro ao carregar configurações.</p>';
  }
}

async function salvarConfigCategoriasChurrasco() {
  const checks = document.querySelectorAll('.check-cat-churrasco:checked');
  const categorias = Array.from(checks).map(c => c.value.trim().toUpperCase());
  const atual = JSON.stringify([...categorias].sort());

  if (atual === snapshotConfigChurrascoOriginal) {
    mostrarToast("ℹ️ Nenhuma alteração na configuração do churrasqueiro.");
    return;
  }

  const btn = document.getElementById('btn-salvar-config-churrasco');
  if (btn) {
    btn.disabled = true;
    btn.innerText = "⏳ SALVANDO...";
  }

  try {
    const res = await fetch('/api/config/categorias-churrasco', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categorias })
    });

    if (res.ok) {
      configChurrascoCategorias = categorias;
      snapshotConfigChurrascoOriginal = atual;
      await carregarCardapio();
      await mostrarAlerta("✅ Configuração do churrasqueiro salva com sucesso!", "Sucesso", "✅");
    } else {
      throw new Error('Falha ao salvar');
    }
  } catch (e) {
    console.error(e);
    await mostrarAlerta("❌ Erro ao salvar configuração.", "Erro", "❌");
  } finally {
    atualizarEstadoBtnConfigChurrasco();
  }
}

// MESAS
async function exibirMesasConfig() {
  const res = await fetch('/api/mesas', { cache: 'no-cache' });
  if (!res.ok) return; // Proteção contra 401
  const mesas = await res.json();
  if (!Array.isArray(mesas)) return; // Garante que é array antes de mapear
  
  const container = document.getElementById('lista-mesas-config');
  if (!container) return;
  container.innerHTML = mesas.map(m => {
    const { isNum, isBalc, isFunc, isComMesa } = classificarMesaAdmin(m);

    let label = m.numero;
    if (isFunc) {
      // Na aba Mesas de Configurações já existe a tag 👤 FUNCIONÁRIO logo ao lado
      const nomeLimpo = typeof extrairNomeLimpoFuncionario === 'function'
        ? extrairNomeLimpoFuncionario(m)
        : String(m.funcionario_nome || m.numero || '').trim();
      label = nomeLimpo || 'Colaborador';
    } else if (isBalc) {
      // Na aba Mesas do Bar não precisa mostrar Balcão pois já tem na etiqueta
      const numLimpo = String(m.numero || '').replace(/^comanda\s*balc[aã]o\s*/i, '').replace(/^balc[aã]o\s*/i, '').replace(/^comanda\s*/i, '').trim();
      label = numLimpo || m.numero;
    } else if (isComMesa) {
      const numLimpo = String(m.numero || '').replace(/^comanda\s*mesa\s*/i, '').replace(/^comanda\s*/i, '').trim();
      label = (/^\d+$/.test(numLimpo)) ? `Mesa ${numLimpo}` : (numLimpo || m.numero);
    } else if (isNum) {
      label = `Mesa ${m.numero}`;
    }

    // TAG DO TIPO (Visual moderna e destacada)
    let tagTipoHtml = '';
    if (isFunc) {
      tagTipoHtml = `<span style="background: #f5f3ff; color: #8e44ad; border: 1px solid #ddd6fe; font-size: 0.72rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; letter-spacing: 0.3px;">👤 FUNCIONÁRIO</span>`;
    } else if (isBalc) {
      tagTipoHtml = `<span style="background: #e8f8f0; color: #16a34a; border: 1px solid #bbf7d0; font-size: 0.72rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; letter-spacing: 0.3px;">🏪 COMANDA DE BALCÃO</span>`;
    } else if (isComMesa) {
      tagTipoHtml = `<span style="background: #eef2ff; color: #4f46e5; border: 1px solid #c7d2fe; font-size: 0.72rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; letter-spacing: 0.3px;">🍽️ COMANDA DE MESA</span>`;
    } else {
      tagTipoHtml = `<span style="background: #f8fafc; color: #475569; border: 1px solid #cbd5e1; font-size: 0.72rem; font-weight: 700; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; letter-spacing: 0.3px;">🍽️ MESA FÍSICA</span>`;
    }

    // TAG DO STATUS
    const statusLower = String(m.status || 'livre').toLowerCase();
    let tagStatusHtml = '';
    if (statusLower === 'ocupada') {
      tagStatusHtml = `<span style="background: #fff7ed; color: #ea580c; border: 1px solid #fed7aa; font-size: 0.72rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 3px;">🟠 OCUPADA</span>`;
    } else if (statusLower === 'fechando') {
      tagStatusHtml = `<span style="background: #fefce8; color: #ca8a04; border: 1px solid #fef08a; font-size: 0.72rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 3px;">🟡 FECHANDO</span>`;
    } else {
      tagStatusHtml = `<span style="background: #f0fdf4; color: #15803d; border: 1px solid #bbf7d0; font-size: 0.72rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 3px;">🟢 LIVRE</span>`;
    }

    const badgeTitulo = isFunc ? '👤 ' : (isBalc ? '🏪 ' : '🍽️ ');
    const corTitulo = isFunc ? '#8e44ad' : '#1e293b';

    return `<div class="item-config" style="padding: 10px 14px; margin-bottom: 8px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; display: flex; justify-content: space-between; align-items: center; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
      <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
        <strong style="font-size: 0.98rem; color: ${corTitulo}; min-width: 90px;">${badgeTitulo}${label}</strong>
        ${tagTipoHtml}
        ${tagStatusHtml}
      </div>
      <div style="display: flex; gap: 6px;">
        <button class="btn-editar" onclick="editarNomeMesa(${m.id}, '${String(m.numero).replace(/'/g, "\\'")}', ${isFunc})" style="background:#f39c12; color:white; border:none; border-radius:6px; padding:6px 12px; cursor:pointer; font-weight:bold; font-size:0.8rem; box-shadow: 0 2px 0 #d68910;">Editar</button>
        <button class="btn-excluir" onclick="excluirMesa(${m.id})" style="background:#e74c3c; color:white; border:none; border-radius:6px; padding:6px 12px; cursor:pointer; font-weight:bold; font-size:0.8rem; box-shadow: 0 2px 0 #c0392b;">Excluir</button>
      </div>
    </div>`;
  }).join('');
}

async function adicionarMesa() {
  const inputEl = document.getElementById('nova-mesa-num');
  const numOuNome = (inputEl ? inputEl.value : '').trim();
  if (!numOuNome) return mostrarAlerta("Digite o número da mesa", "Atenção", "⚠️");
  
  if (!/^\d+$/.test(numOuNome)) {
    return Swal.fire({
      title: 'Apenas Números!',
      text: 'No cadastro fixo do bar, utilize apenas números para as Mesas. Para usar nomes ou comandas (ex: "João", "VIP"), utilize a aba "Lançar Pedido" e digite o nome diretamente ao lançar.',
      icon: 'info',
      confirmButtonColor: '#27ae60'
    });
  }

  try {
    const res = await fetch('/api/mesas', { 
      method: 'POST', 
      headers: { 'Content-Type': 'application/json' }, 
      body: JSON.stringify({ numero: numOuNome, tipo: 'mesa' }) 
    });
    if (res.ok) {
      if (inputEl) inputEl.value = '';
      mostrarToast(`✅ ${numOuNome} criada com sucesso!`);
      await exibirMesasConfig();
      await carregarMesasLancar();
    } else {
      const err = await res.json();
      mostrarAlerta(err.error || "Erro ao adicionar mesa", "Erro", "❌");
    }
  } catch(e) {
    mostrarAlerta("Erro de conexão ao adicionar mesa", "Erro", "❌");
  }
}

async function excluirMesa(id) {
  if (await mostrarConfirmacao("Remover mesa?", "Configuração", "Confirmar", "Cancelar", "🗑️")) { await fetch(`/api/mesas/${id}`, { method: 'DELETE' }); exibirMesasConfig(); }
}

window.editarNomeMesa = async function(id, nomeAtual, isFuncFlag = false) {
  const isFunc = Boolean(isFuncFlag) || /^(func|staff|f-)/i.test(nomeAtual);
  const nomeLimpoAtual = isFunc ? extrairNomeLimpoFuncionario(nomeAtual) : nomeAtual;
  const { value: novoNome } = await Swal.fire({
    title: isFunc ? 'Editar Nome do Funcionário' : 'Editar Nome da Mesa/Comanda',
    input: 'text',
    inputValue: nomeLimpoAtual,
    inputPlaceholder: isFunc ? 'Ex: Rike, Lucas, Carlos...' : 'Ex: 15, VIP, Comanda 05...',
    inputAttributes: {
      maxlength: '12'
    },
    showCancelButton: true,
    confirmButtonText: 'Salvar',
    cancelButtonText: 'Cancelar',
    inputValidator: (value) => {
      if (!value || !value.trim()) return 'O nome não pode ficar vazio!';
      if (value.trim().length > 12) return 'Máximo de 12 caracteres!';
    }
  });

  if (novoNome && novoNome.trim() !== nomeLimpoAtual) {
    const nomeLimpo = isFunc ? extrairNomeLimpoFuncionario(novoNome.trim()) : novoNome.trim();
    const nomeFinal = isFunc ? `FUNC: ${nomeLimpo}` : nomeLimpo;
    try {
      const res = await fetch(`/api/mesas/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          numero: nomeFinal,
          funcionario_nome: isFunc ? nomeLimpo : undefined,
          is_funcionario: isFunc ? 1 : 0
        })
      });
      if (res.ok) {
        mostrarToast(`${isFunc ? 'Funcionário' : 'Mesa/Comanda'} atualizado(a)!`);
        await exibirMesasConfig();
        if (typeof carregarMesasLancar === 'function') await carregarMesasLancar();
        if (typeof carregarPedidos === 'function') carregarPedidos();
      } else {
        mostrarAlerta('Erro ao editar a mesa');
      }
    } catch (e) {
      mostrarAlerta('Erro de conexão');
    }
  }
}

// GARÇONS
let idGarcomEdicao = null;
let _ultimoStatusToastChave = '';
let _ultimoStatusToastTimestamp = 0;

function notificarStatusEquipeAdmin(data) {
  if (!data) return;
  const isPausado = (data.pausado === true || data.pausado === 1 || data.pausado === 'true' || data.pausado === '1');
  let cargoRaw = (data.cargo || data.app_type || 'colaborador').toLowerCase().trim();
  if (cargoRaw === 'churrasco') cargoRaw = 'churrasqueiro';
  if (cargoRaw === 'cozinheiro') cargoRaw = 'cozinha';
  const usuario = String(data.usuario || data.user_id || '').toLowerCase().trim();
  const tipoAcao = data.tipo_acao || '';
  
  const chave = `${cargoRaw}_${usuario}_${isPausado}_${tipoAcao}`;
  const now = Date.now();
  if (_ultimoStatusToastChave === chave && (now - _ultimoStatusToastTimestamp) < 4000) {
    return; // Ignora evento duplicado dentro de 4 segundos
  }
  _ultimoStatusToastChave = chave;
  _ultimoStatusToastTimestamp = now;

  const nomesCargos = {
    cozinha: { nome: '👨‍🍳 Cozinha', fila: 'Fila de Pedidos' },
    churrasqueiro: { nome: '🥩 Churrasqueiro', fila: 'Fila do Churrasco' },
    churrasco: { nome: '🥩 Churrasqueiro', fila: 'Fila do Churrasco' },
    motoboy: { nome: '🛵 Motoboy', fila: 'Fila de Entregas' },
    garcom: { nome: '🍽️ Garçom', fila: 'Fila de Atendimento' },
    todos: { nome: '🔓 Colaborador', fila: 'Fila de Atendimento' }
  };

  const info = nomesCargos[cargoRaw] || { nome: `👤 ${usuario || 'Colaborador'}`, fila: 'Fila de Atendimento' };
  const identificador = usuario ? `${info.nome} (@${usuario})` : info.nome;
  
  let msg = '';
  if (tipoAcao === 'login') {
    msg = isPausado
      ? `${identificador} realizou LOGIN (Continua PAUSADO fora da ${info.fila})`
      : `${identificador} realizou LOGIN (Disponível na ${info.fila})`;
  } else if (tipoAcao === 'logout') {
    msg = `${identificador} realizou LOGOUT (Sessão encerrada)`;
  } else {
    msg = isPausado 
      ? `${identificador} entrou em MODO PAUSA (Fora da ${info.fila})` 
      : `${identificador} entrou na ${info.fila}`;
  }
  
  const tipoToast = (isPausado || tipoAcao === 'logout') ? 'warning' : 'success';
  mostrarToast(msg, tipoToast, '👥 EQUIPE');
  if (typeof adicionarNotificacao === 'function') {
    adicionarNotificacao('👥 STATUS EQUIPE', msg, (isPausado || tipoAcao === 'logout') ? '⏸️' : '🟢');
  }
}

async function exibirGarconsConfig() {
  const res = await fetch('/api/garcons');
  if (!res.ok) return;
  const garcons = await res.json();
  const container = document.getElementById('lista-garcons-config');
  if (!container) return;
  
  window.listaGarconsAtual = garcons; // Salva globalmente para acesso fácil

  container.innerHTML = garcons.map((g, index) => {
    const isOnline = !!g.is_online;
    const isPausado = !!g.pausado;
    const estaAtivo = g.ativo !== false;

    let statusLabel = '🟢 DISPONÍVEL';
    let statusColor = '#27ae60';
    let statusTitle = 'Colaborador ativo na fila. Clique para colocar em pausa';

    if (isPausado) {
      statusLabel = isOnline ? '⏸️ PAUSADO' : '⏸️ PAUSADO (OFF)';
      statusColor = '#e67e22';
      statusTitle = 'Colaborador fora da fila. Clique para ativar na fila';
    } else if (!isOnline) {
      statusLabel = '⚪ OFFLINE';
      statusColor = '#94a3b8';
      statusTitle = 'Colaborador deslogado. Clique para colocar em pausa antes de ele logar';
    }

    const cargoBadgeMap = {
      garcom: { label: '🍽️ Garçom', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
      churrasqueiro: { label: '🥩 Churrasqueiro', bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' },
      cozinha: { label: '👨‍🍳 Cozinha', bg: '#fefce8', color: '#a16207', border: '#fef08a' },
      motoboy: { label: '🛵 Motoboy', bg: '#f0fdf4', color: '#15803d', border: '#bbf7d0' },
      todos: { label: '🔓 Todos os Apps', bg: '#faf5ff', color: '#7e22ce', border: '#e9d5ff' }
    };
    const cargoInfo = cargoBadgeMap[g.cargo] || cargoBadgeMap.garcom;

    return `
    <div class="item-config" style="${!estaAtivo ? 'opacity: 0.85; background: #fff5f5; border: 1px dashed #fca5a5;' : ''}">
      <div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong>${g.nome}</strong> 
          <span style="font-size: 0.68rem; padding: 2px 7px; border-radius: 6px; background: ${cargoInfo.bg}; color: ${cargoInfo.color}; font-weight: 700; border: 1px solid ${cargoInfo.border};">
            ${cargoInfo.label}
          </span>
          ${!estaAtivo ? `
            <span style="font-size: 0.65rem; padding: 2px 6px; border-radius: 10px; background: #fee2e2; color: #b91c1c; font-weight: bold; border: 1px solid #fca5a5;">
              🔴 BLOQUEADO
            </span>
          ` : `
            <span style="font-size: 0.65rem; padding: 2px 6px; border-radius: 10px; background: ${statusColor}22; color: ${statusColor}; font-weight: bold; border: 1px solid ${statusColor}44; cursor: pointer;" 
                  onclick="toggleStatusGarcom(${g.id}, ${isPausado})" title="${statusTitle}">
              ${statusLabel}
            </span>
          `}
        </div>
        <small style="color:#7f8c8d;">@${g.usuario}</small>
        ${g.telefone ? `<br><small style="color:#25D366; cursor:pointer;" onclick="window.open('https://wa.me/${g.telefone.replace(/\D/g, '')}', '_blank')">📱 WhatsApp: ${g.telefone}</small>` : ''}
        <br><small style="color:#64748b; font-weight: bold;">💰 Comissão: ${g.comissao !== undefined ? g.comissao : 0}% · 📅 Diária: R$ ${(g.diaria !== undefined && g.diaria !== null ? parseFloat(g.diaria) : 0).toFixed(2)}</small>
      </div>
      <div style="display:flex; gap:0.5rem; align-items:center;">
        <button style="background:${estaAtivo ? '#10b981' : '#ef4444'}; color:white; padding:4px 8px; font-size:0.85rem; width:auto; border-radius:6px; cursor:pointer; border:none;" 
                onclick="toggleBloqueioGarcom(${g.id}, ${estaAtivo})" 
                title="${estaAtivo ? 'Acesso Ativo - Clique para Bloquear' : 'Acesso Bloqueado - Clique para Desbloquear'}">
          ${estaAtivo ? '🔓' : '🔒'}
        </button>
        <button style="background:#3498db; padding:4px 8px; font-size:0.8rem; width:auto; cursor:pointer;" onclick="prepararEdicaoGarcomByIndex(${index})" title="Editar usuário">✏️</button>
        <button class="btn-excluir" style="width:auto; cursor:pointer;" onclick="excluirGarcom(${g.id})" title="Excluir usuário">X</button>
      </div>
    </div>`;
  }).join('');
}

async function toggleStatusGarcom(id, isPausadoAtual) {
  const garcom = window.listaGarconsAtual ? window.listaGarconsAtual.find(g => g.id === id) : null;
  const nomeGarcom = garcom ? garcom.nome : "Colaborador";
  const cargoGarcom = garcom ? (garcom.cargo || 'garcom') : 'garcom';
  const estaPausado = garcom ? !!garcom.pausado : !!isPausadoAtual;
  const acao = estaPausado ? "ATIVAR NA FILA" : "PAUSAR (TIRAR DA FILA)";

  const labelSetor = (cargoGarcom === 'cozinha' || cargoGarcom === 'churrasqueiro')
    ? `Deseja realmente ${acao} a disponibilidade de ${nomeGarcom} (${cargoGarcom.toUpperCase()})? Isso atualizará o status da FILA no aplicativo dele em tempo real.`
    : `Deseja realmente ${acao} este garçom na fila de atendimento?`;

  const confirm = await mostrarConfirmacao(labelSetor, "Controle de Fila / Disponibilidade", "Confirmar", "Cancelar", "⚙️");
  if (!confirm) return;

  try {
    const res = await fetch(`/api/admin/garcons/${id}/toggle-status`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      notificarStatusEquipeAdmin({
        cargo: cargoGarcom,
        usuario: garcom?.usuario,
        user_id: garcom?.usuario,
        pausado: data.pausado,
        is_online: data.is_online
      });
      exibirGarconsConfig(); // Recarrega a lista
    } else {
      mostrarAlerta("Erro ao alterar status.", "Erro", "❌");
    }
  } catch (e) {
    mostrarAlerta("Erro de conexão.", "Erro", "❌");
  }
}

async function toggleBloqueioGarcom(id, currentAtivo) {
  const garcom = window.listaGarconsAtual ? window.listaGarconsAtual.find(g => g.id === id) : null;
  const nomeGarcom = garcom ? garcom.nome : "Colaborador";
  const acao = currentAtivo ? "BLOQUEAR" : "DESBLOQUEAR";
  const textoAviso = currentAtivo 
    ? `Deseja realmente BLOQUEAR ${nomeGarcom}? Ele será deslogado imediatamente em tempo real e não conseguirá mais acessar o sistema até ser desbloqueado.`
    : `Deseja DESBLOQUEAR o acesso de ${nomeGarcom}? Ele poderá voltar a fazer login no aplicativo correspondente.`;

  const confirm = await mostrarConfirmacao(textoAviso, `${acao} Colaborador`, "Confirmar", "Cancelar", currentAtivo ? "🔒" : "🔓");
  if (!confirm) return;

  try {
    const res = await fetch(`/api/admin/garcons/${id}/toggle-bloqueio`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      const msg = data.bloqueado ? `${nomeGarcom} foi BLOQUEADO e desconectado!` : `${nomeGarcom} foi DESBLOQUEADO com sucesso!`;
      mostrarToast(msg, data.bloqueado ? 'warning' : 'success', '🔒 ACESSO');
      adicionarNotificacao('🔒 ACESSO EQUIPE', msg, '🔒');
      exibirGarconsConfig();
    } else {
      mostrarAlerta("Erro ao alterar bloqueio do colaborador.", "Erro", "❌");
    }
  } catch (e) {
    mostrarAlerta("Erro de conexão.", "Erro", "❌");
  }
}

function prepararEdicaoGarcomByIndex(index) {
  const g = window.listaGarconsAtual[index];
  if (!g) return;
  prepararEdicaoGarcom(g);
}

function verificarFormGarcom() {
  const nome = (document.getElementById('garcom-nome')?.value || '').trim();
  const usuario = (document.getElementById('garcom-usuario')?.value || '').trim();
  const btn = document.getElementById('btn-acao-garcom');
  if (!btn) return;
  const modoEdicao = !!idGarcomEdicao;
  const habilitado = nome.length > 0 && usuario.length > 0;
  if (habilitado) {
    btn.disabled = false;
    btn.style.opacity = '1';
    btn.style.cursor = 'pointer';
    btn.style.background = modoEdicao ? '#e67e22' : '#27ae60';
  } else {
    btn.disabled = true;
    btn.style.opacity = '0.45';
    btn.style.cursor = 'not-allowed';
    btn.style.background = '#94a3b8';
  }
}

function prepararEdicaoGarcom(g) {
  idGarcomEdicao = g.id;
  document.getElementById('garcom-nome').value = g.nome;
  document.getElementById('garcom-usuario').value = g.usuario;
  const elCargo = document.getElementById('garcom-cargo');
  if (elCargo) elCargo.value = g.cargo || 'garcom';
  document.getElementById('garcom-telefone').value = g.telefone || '';
  document.getElementById('garcom-comissao').value = g.comissao || 0;
  document.getElementById('garcom-diaria').value = (g.diaria !== undefined && g.diaria !== null) ? g.diaria : 0;
  document.getElementById('garcom-senha').value = '';
  document.getElementById('garcom-senha').placeholder = 'Deixe em branco para manter';
  const btn = document.getElementById('btn-acao-garcom');
  if (btn) btn.textContent = '💾 Salvar Alterações';
  const btnCan = document.getElementById('btn-cancelar-garcom');
  if (btnCan) {
    btnCan.textContent = 'Fechar';
    btnCan.title = 'Fechar formulário de edição';
    btnCan.classList.remove('hidden');
  }
  verificarFormGarcom();

  // Rola suavemente a página até o formulário de edição de usuário
  const formElement = document.getElementById('garcom-nome') || document.querySelector('#config-sub-equipe .config-card');
  if (formElement) {
    formElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => {
      const inputNome = document.getElementById('garcom-nome');
      if (inputNome) inputNome.focus();
    }, 350);
  }
}

function cancelarEdicaoGarcom() {
  idGarcomEdicao = null;
  ['garcom-nome', 'garcom-usuario', 'garcom-telefone', 'garcom-comissao', 'garcom-diaria', 'garcom-senha'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.value = ''; el.placeholder = ''; }
  });
  const elCargo = document.getElementById('garcom-cargo');
  if (elCargo) elCargo.value = 'garcom';
  const btn = document.getElementById('btn-acao-garcom');
  if (btn) btn.textContent = 'Cadastrar';
  const btnCan = document.getElementById('btn-cancelar-garcom');
  if (btnCan) {
    btnCan.title = 'Fechar formulário de edição';
    btnCan.classList.add('hidden');
  }
  verificarFormGarcom();
}

async function processarAcaoGarcom() {
  const nome = document.getElementById('garcom-nome').value;
  const usuario = document.getElementById('garcom-usuario').value;
  const cargo = document.getElementById('garcom-cargo')?.value || 'garcom';
  const telefone = document.getElementById('garcom-telefone').value;
  const comissao = parseFloat(document.getElementById('garcom-comissao').value) || 0;
  const diaria = parseFloat(document.getElementById('garcom-diaria')?.value) || 0;
  const senha = document.getElementById('garcom-senha').value;

  if (!nome || !usuario) return await mostrarAlerta("Nome e usuário são obrigatórios", "Aviso", "⚠️");

  const payload = { nome, usuario, cargo, telefone, comissao, diaria, senha };
  const url = idGarcomEdicao ? `/api/garcons/${idGarcomEdicao}` : '/api/garcons';
  const method = idGarcomEdicao ? 'PUT' : 'POST';

  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (res.ok) {
    const msg = idGarcomEdicao ? "Colaborador atualizado!" : "Colaborador cadastrado!";
    mostrarToast(msg);
    adicionarNotificacao(idGarcomEdicao ? "👤 COLABORADOR ATUALIZADO" : "👤 NOVO COLABORADOR", `${nome} foi ${idGarcomEdicao ? 'atualizado' : 'cadastrado'} no sistema.`, "👤");
    cancelarEdicaoGarcom();
    exibirGarconsConfig();
  }
}
async function excluirGarcom(id) {
  // Busca o nome do garçom antes de excluir para a notificação
  const garcom = window.listaGarconsAtual ? window.listaGarconsAtual.find(g => g.id === id) : null;
  const nomeGarcom = garcom ? garcom.nome : "Garçom";

  if (await mostrarConfirmacao("Excluir este garçom?", "Configuração", "Confirmar", "Cancelar", "🗑️")) {
    const res = await fetch(`/api/garcons/${id}`, { method: 'DELETE' });
    if (res.ok) {
      mostrarToast(`Garçom ${nomeGarcom} removido.`, "info", "🗑️ CONFIG");
      adicionarNotificacao("🗑️ GARÇOM REMOVIDO", `O garçom ${nomeGarcom} foi excluído do sistema.`, "🗑️");
      exibirGarconsConfig();
    }
  }
}

// MENU
let idItemEdicaoMenu = null;
let itemMenuSnapshotOriginal = '';

function coletarEstadoFormularioItemMenu() {
  const nome = (document.getElementById('menu-nome')?.value || '').trim();
  const descricao = (document.getElementById('menu-descricao')?.value || '').trim();
  const selectCat = document.getElementById('menu-cat-select')?.value || '';
  const inputNovo = (document.getElementById('menu-cat-novo')?.value || '').trim();
  const categoria = (selectCat === 'NOVA_CATEGORIA' ? inputNovo : selectCat).trim().toUpperCase();
  const preco = (document.getElementById('menu-preco')?.value || '').trim();
  const preco_original = (document.getElementById('menu-preco-original')?.value || '').trim();
  const preco_custo = (document.getElementById('menu-preco-custo')?.value || '').trim();
  const unidade = document.getElementById('menu-unidade')?.value || 'un';
  const estoque = (document.getElementById('menu-estoque')?.value || '').trim();
  const validade = (document.getElementById('menu-validade')?.value || '').trim();
  const imagem = (document.getElementById('menu-img')?.value || '').trim();
  const enviar_cozinha = !!document.getElementById('menu-enviar-cozinha')?.checked;
  const enviar_churrasco = !!document.getElementById('menu-enviar-churrasco')?.checked;
  const visivel = !!document.getElementById('menu-visivel')?.checked;
  const visivel_delivery = !!document.getElementById('menu-visivel-delivery')?.checked;
  const em_promocao = !!document.getElementById('menu-promocao')?.checked;
  
  // Ficha técnica
  const fichaAtivo = !!document.getElementById('ficha-tecnica-ativo')?.checked;
  const fichaLinhas = [];
  if (fichaAtivo) {
    document.querySelectorAll('.ficha-linha').forEach(linha => {
      const ingId = linha.querySelector('.ficha-ingrediente-select')?.value || '';
      const qtd = linha.querySelector('.ficha-quantidade')?.value || '';
      const und = linha.querySelector('.ficha-unidade')?.value || 'un';
      fichaLinhas.push({ ingId, qtd, und });
    });
  }

  return JSON.stringify({
    nome,
    descricao,
    categoria,
    preco,
    preco_original,
    preco_custo,
    unidade,
    estoque,
    validade,
    imagem,
    enviar_cozinha,
    enviar_churrasco,
    visivel,
    visivel_delivery,
    em_promocao,
    fichaAtivo,
    fichaLinhas
  });
}

function verificarHouveAlteracoesItemMenu() {
  if (!idItemEdicaoMenu) {
    return true; // No modo novo item, permite submeter normalmente
  }
  const snapshotAtual = coletarEstadoFormularioItemMenu();
  return snapshotAtual !== itemMenuSnapshotOriginal;
}

function atualizarEstadoBotaoSalvarItemMenu() {
  const btn = document.getElementById('btn-acao-menu');
  if (!btn) return;

  if (!idItemEdicaoMenu) {
    // Modo Novo Item
    btn.disabled = false;
    btn.innerText = "🚀 CADASTRAR NO CARDÁPIO";
    btn.style.background = "#27ae60";
    btn.style.opacity = "1";
    btn.style.cursor = "pointer";
    btn.style.boxShadow = "none";
    btn.title = "Cadastrar novo produto no cardápio";
    return;
  }

  // Modo Editar Item
  const houveMudanca = verificarHouveAlteracoesItemMenu();
  btn.innerText = "💾 SALVAR ALTERAÇÕES";

  if (houveMudanca) {
    btn.disabled = false;
    btn.style.background = "#27ae60";
    btn.style.opacity = "1";
    btn.style.cursor = "pointer";
    btn.style.boxShadow = "0 4px 10px rgba(39, 174, 96, 0.4)";
    btn.title = "Clique para salvar as alterações do produto";
  } else {
    btn.disabled = true;
    btn.style.background = "#94a3b8";
    btn.style.opacity = "0.45";
    btn.style.cursor = "not-allowed";
    btn.style.boxShadow = "none";
    btn.title = "Nenhuma alteração foi realizada no item";
  }
}

function alternarNovaCategoria(valor) {
  const inputNovo = document.getElementById('menu-cat-novo');
  const checkCozinha = document.getElementById('menu-enviar-cozinha');
  const checkChurrasco = document.getElementById('menu-enviar-churrasco');
  
  const valNorm = (valor || "").trim().toUpperCase();
  console.log("🔍 [AUTO-CHECK] Selecionado:", valNorm);

  if (valor === 'NOVA_CATEGORIA') {
    inputNovo.classList.remove('hidden');
    inputNovo.focus();
    if (checkCozinha) checkCozinha.checked = false;
    if (checkChurrasco) checkChurrasco.checked = false;
  } else {
    inputNovo.classList.add('hidden');
    
    if (valor) {
      let isChurr = configChurrascoCategorias.includes(valNorm);
      if (!isChurr && (!configChurrascoLoaded || configChurrascoCategorias.length === 0)) {
        isChurr = (valNorm.includes('CHURRASCO') || valNorm.includes('ESPET') || valNorm.includes('ESPETINHO') || valNorm.includes('CARNE') || valNorm.includes('GRELH'));
      }
      
      if (checkChurrasco) checkChurrasco.checked = isChurr;
      if (checkCozinha) {
        checkCozinha.checked = isChurr ? false : configCozinhaCategorias.includes(valNorm);
      }
    }
  }
  atualizarEstadoBotaoSalvarItemMenu();
}
window.alternarNovaCategoria = alternarNovaCategoria;

// Listener para o input de nova categoria também
document.addEventListener('DOMContentLoaded', () => {
    const inputNovo = document.getElementById('menu-cat-novo');
    if (inputNovo) {
        inputNovo.addEventListener('input', (e) => {
            const valor = e.target.value.trim().toUpperCase();
            const checkCozinha = document.getElementById('menu-enviar-cozinha');
            const checkChurrasco = document.getElementById('menu-enviar-churrasco');
            
            if (valor) {
                let isChurr = configChurrascoCategorias.includes(valor);
                if (!isChurr && (!configChurrascoLoaded || configChurrascoCategorias.length === 0)) {
                    isChurr = (valor.includes('CHURRASCO') || valor.includes('ESPET') || valor.includes('ESPETINHO') || valor.includes('CARNE') || valor.includes('GRELH'));
                }
                
                if (checkChurrasco) checkChurrasco.checked = isChurr;
                if (checkCozinha) {
                    checkCozinha.checked = isChurr ? false : configCozinhaCategorias.includes(valor);
                }
            }
            atualizarEstadoBotaoSalvarItemMenu();
        });
    }
});

async function abrirModalItemMenu(item = null) {
  idItemEdicaoMenu = item ? item.id : null;
  const modal = document.getElementById('modal-item-menu');
  const titulo = document.getElementById('modal-item-titulo');
  const btn = document.getElementById('btn-acao-menu');
  const selectCat = document.getElementById('menu-cat-select');
  const inputNovo = document.getElementById('menu-cat-novo');

  if (modal && !modal.dataset.changeListenerAdded) {
    modal.addEventListener('input', atualizarEstadoBotaoSalvarItemMenu);
    modal.addEventListener('change', atualizarEstadoBotaoSalvarItemMenu);
    modal.dataset.changeListenerAdded = 'true';
  }

  // Popula o Select de categorias com as categorias existentes no cardápio
  if (selectCat) {
    const categoriasExistentes = [...new Set(cardapio.map(i => i.categoria.trim().toUpperCase()))].sort();
    let html = '<option value="">Selecione uma categoria...</option>';
    categoriasExistentes.forEach(cat => {
      html += `<option value="${cat}">${cat}</option>`;
    });
    html += '<option value="NOVA_CATEGORIA" style="font-weight: bold; color: #27ae60;">➕ CRIAR NOVA CATEGORIA...</option>';
    selectCat.innerHTML = html;
  }
  
  inputNovo.classList.add('hidden');
  inputNovo.value = '';

  if (item) {
    titulo.innerText = "✏️ Editar Item";
    btn.innerText = "💾 SALVAR ALTERAÇÕES";
    btn.style.background = "#27ae60";
    
    const btnExcluir = document.getElementById('btn-excluir-item-menu');
    if (btnExcluir) btnExcluir.classList.remove('hidden');

    if (document.getElementById('menu-nome')) document.getElementById('menu-nome').value = item.nome;
    if (document.getElementById('menu-descricao')) document.getElementById('menu-descricao').value = item.descricao || '';
    if (document.getElementById('menu-preco-original')) document.getElementById('menu-preco-original').value = item.preco_original || '';
    if (document.getElementById('menu-preco')) document.getElementById('menu-preco').value = item.preco;
    if (document.getElementById('menu-estoque')) document.getElementById('menu-estoque').value = item.estoque;
    if (document.getElementById('menu-validade')) {
      let valData = '';
      if (item.validade) {
        if (typeof item.validade === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.validade)) {
          valData = item.validade.substring(0, 10);
        } else {
          const d = new Date(item.validade);
          if (!isNaN(d.getTime())) {
            const ano = d.getFullYear();
            const mes = String(d.getMonth() + 1).padStart(2, '0');
            const dia = String(d.getDate()).padStart(2, '0');
            valData = `${ano}-${mes}-${dia}`;
          }
        }
      }
      document.getElementById('menu-validade').value = valData;
    }
    if (document.getElementById('menu-img')) document.getElementById('menu-img').value = item.imagem;
    if (document.getElementById('menu-enviar-cozinha')) {
        document.getElementById('menu-enviar-cozinha').checked = isItemParaCozinha(item);
    }
    if (document.getElementById('menu-enviar-churrasco')) {
        document.getElementById('menu-enviar-churrasco').checked = isItemParaChurrasco(item);
    }
    if (document.getElementById('menu-visivel')) document.getElementById('menu-visivel').checked = (item.visivel === true || item.visivel === 1 || item.visivel === null || item.visivel === undefined);
    if (document.getElementById('menu-visivel-delivery')) document.getElementById('menu-visivel-delivery').checked = (item.visivel_delivery === true || item.visivel_delivery === 1 || item.visivel_delivery === null || item.visivel_delivery === undefined);
    if (document.getElementById('menu-promocao')) document.getElementById('menu-promocao').checked = (item.em_promocao === true || item.em_promocao === 1);

    // ✅ Carrega preço de custo e unidade corretamente
    if (document.getElementById('menu-preco-custo')) document.getElementById('menu-preco-custo').value = item.preco_custo || '';
    if (document.getElementById('menu-unidade')) document.getElementById('menu-unidade').value = item.unidade || 'un';
    sinalizarUnidadeEstoque();

    // Tenta selecionar no dropdown
    const catUpper = item.categoria.trim().toUpperCase();
    if (selectCat.querySelector(`option[value="${catUpper}"]`)) {
        selectCat.value = catUpper;
    } else {
        // Se a categoria por algum motivo não estiver na lista (ex: todos os itens dela foram deletados)
        selectCat.value = 'NOVA_CATEGORIA';
        inputNovo.classList.remove('hidden');
        inputNovo.value = item.categoria;
    }
  } else {
    titulo.innerText = "➕ Novo Item no Menu";
    btn.innerText = "🚀 CADASTRAR NO CARDÁPIO";
    btn.style.background = "#27ae60";
    
    const btnExcluir = document.getElementById('btn-excluir-item-menu');
    if (btnExcluir) btnExcluir.classList.add('hidden');
    
    ['menu-nome', 'menu-descricao', 'menu-preco-original', 'menu-preco', 'menu-img', 'menu-validade', 'menu-preco-custo'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    if (document.getElementById('menu-estoque')) document.getElementById('menu-estoque').value = '-1';
    if (document.getElementById('menu-unidade')) document.getElementById('menu-unidade').value = 'un';
    if (document.getElementById('menu-enviar-cozinha')) document.getElementById('menu-enviar-cozinha').checked = true;
    if (document.getElementById('menu-enviar-churrasco')) document.getElementById('menu-enviar-churrasco').checked = false;
    if (document.getElementById('menu-visivel')) document.getElementById('menu-visivel').checked = true;
    if (document.getElementById('menu-visivel-delivery')) document.getElementById('menu-visivel-delivery').checked = true;
    if (document.getElementById('menu-promocao')) document.getElementById('menu-promocao').checked = false;
    if (selectCat) selectCat.value = '';
  }

  modal.style.display = 'flex';
  document.body.classList.add('modal-open');

  // Reseta e carrega ficha técnica
  const cbFicha = document.getElementById('ficha-tecnica-ativo');
  const listaFicha = document.getElementById('ficha-tecnica-lista');
  const corpoFicha = document.getElementById('ficha-tecnica-corpo');
  const chevronFicha = document.getElementById('ficha-tecnica-chevron');
  if (cbFicha) cbFicha.checked = false;
  if (listaFicha) listaFicha.innerHTML = '';
  if (corpoFicha) corpoFicha.style.display = 'none';
  if (chevronFicha) chevronFicha.innerText = '▼';
  const infoFicha = document.getElementById('ficha-tecnica-info');
  if (infoFicha) infoFicha.style.display = 'none';

  if (item && item.id) {
    try {
      const fichaRes = await fetch(`/api/menu/${item.id}/ficha-tecnica`);
      if (fichaRes.ok) {
        const fichaData = await fichaRes.json();
        if (fichaData && fichaData.length > 0) {
          if (cbFicha) cbFicha.checked = true;
          if (corpoFicha) corpoFicha.style.display = 'flex';
          if (chevronFicha) chevronFicha.innerText = '▲';
          fichaData.forEach(linha => adicionarLinhaFicha(linha));
          atualizarInfoFicha();
        }
      }
    } catch (e) { console.warn('Erro ao carregar ficha técnica:', e); }
  }

  itemMenuSnapshotOriginal = coletarEstadoFormularioItemMenu();
  atualizarEstadoBotaoSalvarItemMenu();
}

async function excluirDoMenuAtual() {
    if (!idItemEdicaoMenu) return;
    if (await mostrarConfirmacao("Deseja realmente excluir este item do cardápio permanentemente?", "Excluir Item", "Confirmar", "Cancelar", "🗑️")) {
        try {
            const res = await fetch(`/api/menu/${idItemEdicaoMenu}`, { method: 'DELETE' });
            if (res.ok) {
                mostrarToast("✅ Item removido do cardápio!");
                fecharModalItemMenu();
                carregarCardapio();
            } else {
                const err = await res.json();
                mostrarAlerta("Erro ao excluir: " + (err.error || "Erro desconhecido"), "Erro", "❌");
            }
        } catch (e) {
            mostrarAlerta("Erro de conexão ao excluir item.", "Erro", "❌");
        }
    }
}

function fecharModalItemMenu() {
  document.getElementById('modal-item-menu').style.display = 'none';
  idItemEdicaoMenu = null;
  itemMenuSnapshotOriginal = '';
  // Apenas remove se não estiver nas abas que exigem dashboard fixo
  if (abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
    document.body.classList.remove('modal-open');
  }
  atualizarEstadoBotaoSalvarItemMenu();
}

async function processarAcaoMenu() {
  if (idItemEdicaoMenu && !verificarHouveAlteracoesItemMenu()) {
    mostrarToast("ℹ️ Nenhuma alteração foi realizada no item.");
    return;
  }

  const nome = document.getElementById('menu-nome').value;
  const descricao = document.getElementById('menu-descricao') ? document.getElementById('menu-descricao').value : '';
  const selectCat = document.getElementById('menu-cat-select').value;
  const inputNovo = document.getElementById('menu-cat-novo').value;

  // Define a categoria final
  let categoria = selectCat;
  if (selectCat === 'NOVA_CATEGORIA') {
    categoria = inputNovo.trim();
  }

  const preco = parseFloat(document.getElementById('menu-preco').value);
  const preco_original = parseFloat(document.getElementById('menu-preco-original').value) || null;
  const estoque = parseInt(document.getElementById('menu-estoque').value);
  const validade = document.getElementById('menu-validade').value;
  const imagem = document.getElementById('menu-img').value || 'https://placehold.co/100';
  const checkCozinhaVal = document.getElementById('menu-enviar-cozinha').checked;
  const checkChurrascoVal = document.getElementById('menu-enviar-churrasco') ? document.getElementById('menu-enviar-churrasco').checked : false;
  const visivel = document.getElementById('menu-visivel').checked;
  const visivel_delivery = document.getElementById('menu-visivel-delivery') ? document.getElementById('menu-visivel-delivery').checked : true;
  const em_promocao = document.getElementById('menu-promocao').checked;

  if (!nome || !categoria || isNaN(preco) || isNaN(estoque)) {
    return await mostrarAlerta("Por favor, preencha o nome, categoria e preço corretamente.", "Aviso", "⚠️");
  }

  const preco_custo = parseFloat(document.getElementById('menu-preco-custo')?.value) || 0;
  const unidade = document.getElementById('menu-unidade')?.value || 'un';

  const catNorm = (categoria || '').trim().toUpperCase();
  let defaultChurrasco = false;
  if (configChurrascoLoaded && configChurrascoCategorias.length > 0) {
    defaultChurrasco = configChurrascoCategorias.includes(catNorm);
  } else {
    defaultChurrasco = (catNorm.includes('CHURRASCO') || catNorm.includes('ESPET') || catNorm.includes('ESPETINHO') || catNorm.includes('CARNE') || catNorm.includes('GRELH'));
  }

  let defaultCozinha = true;
  if (defaultChurrasco) {
    defaultCozinha = false;
  } else if (configCozinhaLoaded) {
    defaultCozinha = configCozinhaCategorias.includes(catNorm);
  }

  const enviar_cozinha = (checkCozinhaVal === defaultCozinha) ? null : checkCozinhaVal;
  const enviar_churrasco = (checkChurrascoVal === defaultChurrasco) ? null : checkChurrascoVal;

  const btnAcao = document.getElementById('btn-acao-menu');
  if (btnAcao) {
    btnAcao.disabled = true;
    btnAcao.innerText = "⏳ SALVANDO...";
    btnAcao.style.opacity = "0.6";
  }

  try {
    const payload = { nome, descricao, categoria: categoria.toUpperCase(), preco, preco_original, imagem, estoque, validade, enviar_cozinha, enviar_churrasco, visivel, visivel_delivery, em_promocao, preco_custo, unidade };
    const method = idItemEdicaoMenu ? 'PUT' : 'POST';
    const url = idItemEdicaoMenu ? `/api/menu/${idItemEdicaoMenu}` : '/api/menu';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const savedData = await res.json();
      const savedId = idItemEdicaoMenu || savedData.id;

      // Salva ficha técnica se ativa
      if (savedId) {
        const cbFicha = document.getElementById('ficha-tecnica-ativo');
        if (cbFicha && cbFicha.checked) {
          const linhas = document.querySelectorAll('.ficha-linha');
          const itens = [];
          linhas.forEach(linha => {
            const ingId = linha.querySelector('.ficha-ingrediente-select')?.value;
            const qtd = parseFloat(linha.querySelector('.ficha-quantidade')?.value);
            const und = linha.querySelector('.ficha-unidade')?.value || 'un';
            if (ingId && !isNaN(qtd) && qtd > 0) itens.push({ ingrediente_id: ingId, quantidade: qtd, unidade: und });
          });
          await fetch(`/api/menu/${savedId}/ficha-tecnica`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ itens }),
            showLoading: false
          });
        } else {
          // Limpa ficha se desmarcou
          await fetch(`/api/menu/${savedId}/ficha-tecnica`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ itens: [] }),
            showLoading: false
          });
        }
      }

      mostrarToast(idItemEdicaoMenu ? "Item atualizado com sucesso!" : "Item cadastrado com sucesso!");
      fecharModalItemMenu();
      carregarCardapio();
    } else {
      const err = await res.json();
      mostrarAlerta("Erro ao salvar: " + (err.error || "Desconhecido"), "Erro", "❌");
    }
  } catch (e) {
    mostrarAlerta("Erro de rede ao salvar item.", "Erro", "❌");
  } finally {
    atualizarEstadoBotaoSalvarItemMenu();
  }
}

function prepararEdicaoMenu(item) {
  abrirModalItemMenu(item);
}

function sinalizarUnidadeEstoque() {
  const select = document.getElementById('menu-unidade');
  const label = document.querySelector('label[for="menu-estoque"], label:has(+ #menu-estoque)');
  const unidade = select ? select.value : 'un';
  const labelEl = document.getElementById('menu-estoque')?.closest('.modal-form-group')?.querySelector('label');
  if (labelEl) {
    const textos = { un: 'Estoque em Unidades (-1 = ilimitado)', ml: 'Estoque em ml (-1 = ilimitado)', g: 'Estoque em g (-1 = ilimitado)' };
    labelEl.textContent = textos[unidade] || 'Estoque (-1 = ilimitado)';
  }
}

// ─── FICHA TÉCNICA / CONTROLE DE DOSE ────────────────────────────────────────
function toggleFichaTecnica() {
  const cb = document.getElementById('ficha-tecnica-ativo');
  const corpo = document.getElementById('ficha-tecnica-corpo');
  const chevron = document.getElementById('ficha-tecnica-chevron');
  if (!cb || !corpo) return;
  const ativo = cb.checked;
  corpo.style.display = ativo ? 'flex' : 'none';
  if (chevron) chevron.innerText = ativo ? '▲' : '▼';
  if (!ativo) {
    document.getElementById('ficha-tecnica-info') && (document.getElementById('ficha-tecnica-info').style.display = 'none');
  }
  atualizarEstadoBotaoSalvarItemMenu();
}

function adicionarLinhaFicha(dados = null) {
  const lista = document.getElementById('ficha-tecnica-lista');
  if (!lista) return;

  const div = document.createElement('div');
  div.className = 'ficha-linha';
  div.style.cssText = 'display:flex; gap:6px; align-items:center; background:#fff; padding:8px; border-radius:8px; border:1px solid #ddd6fe;';

  // Monta as opções de ingredientes a partir do cardapio (variável global)
  const optsHtml = (cardapio || []).map(i =>
    `<option value="${i.id}" ${dados && dados.ingrediente_id == i.id ? 'selected' : ''}>${i.nome} (${i.estoque === -1 ? '∞' : i.estoque} ${i.unidade || 'un'})</option>`
  ).join('');

  div.innerHTML = `
    <select class="ficha-ingrediente-select" onchange="atualizarInfoFicha()" style="flex:2; padding:6px 8px; border-radius:6px; border:1px solid #c4b5fd; font-size:0.82rem; max-width:200px;">
      <option value="">Selecione o ingrediente...</option>
      ${optsHtml}
    </select>
    <input type="number" class="ficha-quantidade" placeholder="Qtd" min="0.01" step="0.01"
      value="${dados ? dados.quantidade : ''}"
      onchange="atualizarInfoFicha()"
      style="flex:1; padding:6px; border-radius:6px; border:1px solid #c4b5fd; font-size:0.82rem; min-width:60px; max-width:80px;">
    <select class="ficha-unidade" onchange="atualizarInfoFicha()" style="flex:1; padding:6px; border-radius:6px; border:1px solid #c4b5fd; font-size:0.82rem; min-width:55px; max-width:70px;">
      <option value="un" ${dados && dados.unidade === 'un' ? 'selected' : ''}>un</option>
      <option value="ml" ${dados && dados.unidade === 'ml' ? 'selected' : ''}>ml</option>
      <option value="g" ${dados && dados.unidade === 'g' ? 'selected' : ''}>g</option>
    </select>
    <button type="button" onclick="removerLinhaFicha(this)" title="Remover"
      style="background:#fee2e2; color:#dc2626; border:none; border-radius:6px; padding:5px 9px; cursor:pointer; font-weight:bold; flex-shrink:0;">✕</button>
  `;

  lista.appendChild(div);
  atualizarInfoFicha();
}

function removerLinhaFicha(btn) {
  btn.closest('.ficha-linha').remove();
  atualizarInfoFicha();
}

function atualizarInfoFicha() {
  const infoDiv = document.getElementById('ficha-tecnica-info');
  if (!infoDiv) return;

  const linhas = document.querySelectorAll('.ficha-linha');
  if (linhas.length === 0) { 
    infoDiv.style.display = 'none'; 
    atualizarEstadoBotaoSalvarItemMenu();
    return; 
  }

  let textos = [];
  linhas.forEach(linha => {
    const select = linha.querySelector('.ficha-ingrediente-select');
    const qtdInput = linha.querySelector('.ficha-quantidade');
    const unidadeSelect = linha.querySelector('.ficha-unidade');
    if (!select || !select.value || !qtdInput.value) return;

    const nomeIngrediente = select.options[select.selectedIndex]?.text || '';
    const qtd = parseFloat(qtdInput.value);
    const und = unidadeSelect?.value || 'un';

    // Calcula quantas doses cabêm no estoque
    const itemCard = (cardapio || []).find(i => i.id == select.value);
    if (itemCard && itemCard.estoque > 0 && qtd > 0) {
      const doses = Math.floor(itemCard.estoque / qtd);
      textos.push(`🔹 ${nomeIngrediente}: ${qtd} ${und} / venda → ${doses} vendas possíveis no estoque atual`);
    } else {
      textos.push(`🔹 ${nomeIngrediente}: ${qtd} ${und} / venda`);
    }
  });

  if (textos.length > 0) {
    infoDiv.innerHTML = textos.join('<br>');
    infoDiv.style.display = 'block';
  } else {
    infoDiv.style.display = 'none';
  }
  atualizarEstadoBotaoSalvarItemMenu();
}

// --- CONTROLE DE FILTRO CUSTOMIZADO COM SCROLL ---
function toggleCustomSelect(event) {
  event.stopPropagation();
  const optionsDiv = document.getElementById('custom-select-options');
  const arrow = document.getElementById('custom-select-arrow');
  if (!optionsDiv || !arrow) return;
  
  const isOpen = optionsDiv.style.display === 'block';
  optionsDiv.style.display = isOpen ? 'none' : 'block';
  arrow.innerText = isOpen ? '▼' : '▲';
}

function sincronizarFiltroCustomizado() {
  const nativeSelect = document.getElementById('filtro-menu-categoria');
  const customOptionsDiv = document.getElementById('custom-select-options');
  const customLabel = document.getElementById('custom-select-label');
  if (!nativeSelect || !customOptionsDiv || !customLabel) return;

  // Sincroniza label inicial com o valor selecionado nativamente
  const selectedOpt = nativeSelect.options[nativeSelect.selectedIndex];
  customLabel.innerText = selectedOpt ? selectedOpt.innerText : 'Todas';

  customOptionsDiv.innerHTML = '';

  Array.from(nativeSelect.options).forEach(opt => {
    const item = document.createElement('div');
    item.innerText = opt.innerText;
    item.style.padding = '8px 20px 8px 12px';
    item.style.cursor = 'pointer';
    item.style.fontWeight = opt.style.fontWeight || 'normal';
    item.style.color = opt.style.color || '#2c3e50';
    item.style.fontSize = '0.9rem';
    item.style.transition = 'background 0.15s';
    item.style.whiteSpace = 'nowrap';
    
    item.addEventListener('mouseenter', () => { item.style.background = '#f1f2f6'; });
    item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });

    item.addEventListener('click', () => {
      nativeSelect.value = opt.value;
      customLabel.innerText = opt.innerText;
      customOptionsDiv.style.display = 'none';
      document.getElementById('custom-select-arrow').innerText = '▼';
      nativeSelect.dispatchEvent(new Event('change'));
    });

    customOptionsDiv.appendChild(item);
  });
}

function toggleCustomSelectMesas(event) {
  event.stopPropagation();
  const optionsDiv = document.getElementById('custom-select-options-mesas');
  const arrow = document.getElementById('custom-select-arrow-mesas');
  if (!optionsDiv || !arrow) return;
  
  const isOpen = optionsDiv.style.display === 'block';
  optionsDiv.style.display = isOpen ? 'none' : 'block';
  arrow.innerText = isOpen ? '▼' : '▲';
}

function sincronizarFiltroCustomizadoMesas() {
  const nativeSelect = document.getElementById('select-mesas-ativas');
  const customOptionsDiv = document.getElementById('custom-select-options-mesas');
  const customLabel = document.getElementById('custom-select-label-mesas');
  if (!nativeSelect || !customOptionsDiv || !customLabel) return;

  customOptionsDiv.innerHTML = '';
  
  // Sincroniza label inicial com o valor selecionado nativamente
  const selectedOpt = nativeSelect.options[nativeSelect.selectedIndex];
  customLabel.innerText = selectedOpt ? selectedOpt.innerText : 'Todas';

  Array.from(nativeSelect.options).forEach(opt => {
    const item = document.createElement('div');
    item.innerText = opt.innerText;
    item.style.padding = '10px 20px 10px 12px';
    item.style.cursor = 'pointer';
    item.style.fontWeight = 'bold';
    item.style.color = '#2d3748';
    item.style.fontSize = '0.9rem';
    item.style.transition = 'background 0.15s';
    item.style.whiteSpace = 'nowrap';
    
    item.addEventListener('mouseenter', () => { item.style.background = '#edf2f7'; });
    item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });

    item.addEventListener('click', () => {
      nativeSelect.value = opt.value;
      customLabel.innerText = opt.innerText;
      customOptionsDiv.style.display = 'none';
      document.getElementById('custom-select-arrow-mesas').innerText = '▼';
      nativeSelect.dispatchEvent(new Event('change'));
    });

    customOptionsDiv.appendChild(item);
  });
}

function toggleCustomSelectLancar(event) {
  event.stopPropagation();
  const optionsDiv = document.getElementById('custom-select-options-lancar');
  const arrow = document.getElementById('custom-select-arrow-lancar');
  if (!optionsDiv || !arrow) return;
  
  const isOpen = optionsDiv.style.display === 'block';
  optionsDiv.style.display = isOpen ? 'none' : 'block';
  arrow.innerText = isOpen ? '▼' : '▲';
}

function sincronizarFiltroCustomizadoLancar() {
  const nativeSelect = document.getElementById('lancar-mesa-select');
  const customOptionsDiv = document.getElementById('custom-select-options-lancar');
  const customLabel = document.getElementById('custom-select-label-lancar');
  const triggerBtn = document.getElementById('custom-select-trigger-lancar');
  if (!nativeSelect || !customOptionsDiv || !customLabel) return;

  const selectedOpt = nativeSelect.options[nativeSelect.selectedIndex];
  if (selectedOpt) {
    customLabel.innerText = selectedOpt.innerText;
    const isFunc = selectedOpt.dataset.funcionario === 'true' || selectedOpt.innerText.includes('Funcionário');
    if (triggerBtn) triggerBtn.style.borderColor = isFunc ? '#8e44ad' : '#3498db';
    if (customLabel) customLabel.style.color = isFunc ? '#8e44ad' : '#2c3e50';
  }

  customOptionsDiv.innerHTML = Array.from(nativeSelect.options).map(opt => {
    const isFunc = opt.dataset.funcionario === 'true' || opt.innerText.includes('Funcionário');
    const cor = isFunc ? '#8e44ad' : '#2c3e50';
    const bgHover = isFunc ? '#f5f3ff' : '#edf2f7';
    return `<div class="lancar-custom-opt" data-value="${opt.value}" style="padding:10px 20px 10px 12px; cursor:pointer; font-weight:bold; color:${cor}; font-size:0.95rem; white-space:nowrap; transition:background 0.15s;" onmouseenter="this.style.background='${bgHover}'" onmouseleave="this.style.background='transparent'">${opt.innerText}</div>`;
  }).join('');

  if (!customOptionsDiv.dataset.clickBound) {
    customOptionsDiv.addEventListener('click', (e) => {
      const target = e.target.closest('.lancar-custom-opt');
      if (!target) return;
      const val = target.getAttribute('data-value');
      nativeSelect.value = val;
      const optMatch = Array.from(nativeSelect.options).find(o => o.value === val);
      if (optMatch) {
        customLabel.innerText = optMatch.innerText;
        const isFuncOpt = optMatch.dataset.funcionario === 'true' || optMatch.innerText.includes('Funcionário');
        if (triggerBtn) triggerBtn.style.borderColor = isFuncOpt ? '#8e44ad' : '#3498db';
        if (customLabel) customLabel.style.color = isFuncOpt ? '#8e44ad' : '#2c3e50';
      }
      customOptionsDiv.style.display = 'none';
      const arrow = document.getElementById('custom-select-arrow-lancar');
      if (arrow) arrow.innerText = '▼';
      nativeSelect.dispatchEvent(new Event('change'));
    });
    customOptionsDiv.dataset.clickBound = 'true';
  }
}

function toggleCustomSelectHistorico(event) {
  event.stopPropagation();
  const optionsDiv = document.getElementById('custom-select-options-historico');
  const arrow = document.getElementById('custom-select-arrow-historico');
  if (!optionsDiv || !arrow) return;
  
  const isOpen = optionsDiv.style.display === 'block';
  optionsDiv.style.display = isOpen ? 'none' : 'block';
  arrow.innerText = isOpen ? '▼' : '▲';
}

function sincronizarFiltroCustomizadoHistorico() {
  const nativeSelect = document.getElementById('filtro-historico-select');
  const customOptionsDiv = document.getElementById('custom-select-options-historico');
  const customLabel = document.getElementById('custom-select-label-historico');
  if (!nativeSelect || !customOptionsDiv || !customLabel) return;

  customOptionsDiv.innerHTML = '';
  
  const selectedOpt = nativeSelect.options[nativeSelect.selectedIndex];
  customLabel.innerText = selectedOpt ? selectedOpt.innerText : 'Todas';

  Array.from(nativeSelect.options).forEach(opt => {
    const item = document.createElement('div');
    item.innerText = opt.innerText;
    item.style.padding = '10px 20px 10px 12px';
    item.style.cursor = 'pointer';
    item.style.fontWeight = 'bold';
    item.style.color = '#2d3748';
    item.style.fontSize = '0.9rem';
    item.style.transition = 'background 0.15s';
    item.style.whiteSpace = 'nowrap';
    
    item.addEventListener('mouseenter', () => { item.style.background = '#edf2f7'; });
    item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });

    item.addEventListener('click', () => {
      const inputHistoricoBusca = document.getElementById('filtro-historico-busca');
      if (inputHistoricoBusca) inputHistoricoBusca.value = '';
      nativeSelect.value = opt.value;
      customLabel.innerText = opt.innerText;
      customOptionsDiv.style.display = 'none';
      document.getElementById('custom-select-arrow-historico').innerText = '▼';
      nativeSelect.dispatchEvent(new Event('change'));
    });

    customOptionsDiv.appendChild(item);
  });
}

document.addEventListener('click', () => {
  const optionsDiv = document.getElementById('custom-select-options');
  const arrow = document.getElementById('custom-select-arrow');
  if (optionsDiv) optionsDiv.style.display = 'none';
  if (arrow) arrow.innerText = '▼';

  const optionsDivMesas = document.getElementById('custom-select-options-mesas');
  const arrowMesas = document.getElementById('custom-select-arrow-mesas');
  if (optionsDivMesas) optionsDivMesas.style.display = 'none';
  if (arrowMesas) arrowMesas.innerText = '▼';

  const optionsDivLancar = document.getElementById('custom-select-options-lancar');
  const arrowLancar = document.getElementById('custom-select-arrow-lancar');
  if (optionsDivLancar) optionsDivLancar.style.display = 'none';
  if (arrowLancar) arrowLancar.innerText = '▼';

  const optionsDivHistorico = document.getElementById('custom-select-options-historico');
  const arrowHistorico = document.getElementById('custom-select-arrow-historico');
  if (optionsDivHistorico) optionsDivHistorico.style.display = 'none';
  if (arrowHistorico) arrowHistorico.innerText = '▼';
});

async function exibirMenuConfig() {
  const container = document.getElementById('lista-menu-config');
  if (!container) return;

  try {
    const dadosMenu = await fetchMenuAdminDeduplicado();
    if (!Array.isArray(dadosMenu)) return;
    cardapio = dadosMenu; // Atualiza variável global
    renderizarListaMenuConfig(true); // Popula o select de categorias na primeira vez
    verificarStatusImagensBlobCardapio();
  } catch (e) {
    console.error("Erro ao carregar cardápio admin:", e);
  }
}

let _migracaoBlobEmAndamento = false;
async function verificarStatusImagensBlobCardapio() {
  const box = document.getElementById('box-migrar-blob-cardapio');
  const txt = document.getElementById('txt-migrar-blob-status');
  const btn = document.getElementById('btn-migrar-blob-cardapio');
  if (!box || !txt) return;

  try {
    const res = await fetch('/api/menu/imagens-base64-status', { showLoading: false });
    if (!res.ok) return;
    const data = await res.json();
    const pendentesBase64 = Number(data && (data.pendentesBase64 !== undefined ? data.pendentesBase64 : data.pendentes)) || 0;
    const pendentesExternas = Number(data && data.pendentesExternas) || 0;
    const pendentesTotal = Number(data && data.pendentesTotal !== undefined ? data.pendentesTotal : (pendentesBase64 + pendentesExternas)) || 0;
    const bytes = Number(data && data.bytesEstimados) || 0;
    if (pendentesTotal <= 0) {
      box.style.display = 'none';
      return;
    }

    const mb = (bytes / (1024 * 1024)).toFixed(2);
    const partes = [];
    if (pendentesBase64 > 0) partes.push(`${pendentesBase64} em Base64 (~${mb} MB no Postgres)`);
    if (pendentesExternas > 0) partes.push(`${pendentesExternas} em URL externa (ex.: postimg.cc sujeito a erro 503)`);

    box.style.display = 'flex';
    if (data.blobTokenConfigurado) {
      txt.innerText = `${partes.join(' e ')}. Migre para o Vercel Blob CDN para carregar sem erro 503 e zerar TOAST.`;
      if (btn && !_migracaoBlobEmAndamento) {
        btn.disabled = false;
        btn.style.opacity = '1';
      }
    } else {
      txt.innerText = `${partes.join(' e ')}, mas BLOB_READ_WRITE_TOKEN não está ativo neste servidor.`;
      if (btn) {
        btn.disabled = true;
        btn.style.opacity = '0.6';
      }
    }
  } catch (e) {}
}

async function migrarImagensCardapioParaBlob() {
  if (_migracaoBlobEmAndamento) return;
  const confirmar = await mostrarConfirmacao(
    'Deseja migrar as imagens Base64 e URLs externas (como postimg.cc) do cardápio para o Vercel Blob? As fotos ficarão no CDN da Vercel sem erros 503.',
    'Migrar Imagens para Vercel Blob',
    'Migrar Agora',
    'Cancelar',
    '☁️'
  );
  if (!confirmar) return;

  const btn = document.getElementById('btn-migrar-blob-cardapio');
  const txt = document.getElementById('txt-migrar-blob-status');
  _migracaoBlobEmAndamento = true;
  if (btn) {
    btn.disabled = true;
    btn.innerText = '⏳ MIGRANDO...';
  }

  let afterId = 0;
  let totalMigrados = 0;
  let totalBytes = 0;
  let totalErros = 0;

  try {
    while (true) {
      const res = await fetch('/api/menu/migrar-imagens-blob', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 5, afterId, incluirExternas: true, modo: 'todas' }),
        showLoading: false
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      totalMigrados += Number(data.migrados) || 0;
      totalBytes += Number(data.bytesLiberados) || 0;
      totalErros += Array.isArray(data.erros) ? data.erros.length : 0;

      if (txt) {
        const mbLib = (totalBytes / (1024 * 1024)).toFixed(2);
        const restTotal = data.restantesTotal !== undefined ? data.restantesTotal : (data.restantes || 0);
        txt.innerText = `Migradas: ${totalMigrados}${totalBytes > 0 ? ` (~${mbLib} MB liberados)` : ''} | Restantes: ${restTotal}...`;
      }

      const restTotal = data.restantesTotal !== undefined ? data.restantesTotal : (data.restantes || 0);
      if (!data.verificados || restTotal === 0 || (Number(data.lastId) || 0) <= afterId) {
        break;
      }
      afterId = Number(data.lastId);
    }

    const mbTotal = (totalBytes / (1024 * 1024)).toFixed(2);
    const resumoBytes = totalBytes > 0 ? ` (~${mbTotal} MB liberados)` : '';
    if (totalErros > 0) {
      mostrarAlerta(`Migração finalizada: ${totalMigrados} imagem(ns) migrada(s)${resumoBytes}, mas ${totalErros} item(ns) falharam (o host externo pode ter bloqueado/503 na hora). Tente clicar novamente para os restantes.`, 'Migração Parcial', '⚠️');
    } else {
      mostrarToast(`✅ ${totalMigrados} imagem(ns) migrada(s) para o Vercel Blob${resumoBytes}!`);
    }

    invalidarCacheMenuAdmin();
    await carregarCardapio();
    await verificarStatusImagensBlobCardapio();
  } catch (err) {
    mostrarAlerta('Falha ao migrar imagens: ' + err.message, 'Erro', '❌');
  } finally {
    _migracaoBlobEmAndamento = false;
    if (btn) {
      btn.disabled = false;
      btn.innerText = '☁️ Migrar para Blob';
    }
  }
}
window.migrarImagensCardapioParaBlob = migrarImagensCardapioParaBlob;

function renderizarListaMenuConfig(rebuildCategories = false) {
  const container = document.getElementById('lista-menu-config');
  const selectFiltroCat = document.getElementById('filtro-menu-categoria');
  const inputBusca = document.getElementById('filtro-menu-busca');
  
  if (!container) return;

  // 1. POPULA O SELECT DE CATEGORIAS (sempre reconstrói se solicitado para refletir novas categorias)
  if (rebuildCategories && selectFiltroCat) {
    let catSelecionadaAtual = selectFiltroCat.value; // preserva seleção atual
    
    // Se acabou de ser renomeada, usa a categoria forçada
    if (window.categoriaForcadaAposRenomear) {
      catSelecionadaAtual = window.categoriaForcadaAposRenomear;
      window.categoriaForcadaAposRenomear = null; // limpa após usar
    }
    
    const categoriasUnicas = [...new Set(cardapio.map(item => item.categoria.trim().toUpperCase()))].sort();

    // Reconstrói do zero
    selectFiltroCat.innerHTML = '<option value="">📂 Todas</option>';
    categoriasUnicas.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.innerText = cat;
      selectFiltroCat.appendChild(opt);
    });

    // Adiciona o filtro virtual de Produtos Vencidos no Dropdown
    const optVencido = document.createElement('option');
    optVencido.value = 'VENCIDOS';
    optVencido.innerText = '⏳ Produtos Vencidos';
    optVencido.style.fontWeight = 'bold';
    optVencido.style.color = '#e74c3c';
    selectFiltroCat.appendChild(optVencido);

    // Adiciona o filtro virtual de Itens em Promoção no Dropdown
    const optPromo = document.createElement('option');
    optPromo.value = 'EM_PROMOCAO';
    optPromo.innerText = '🔥 Em Promoção';
    optPromo.style.fontWeight = 'bold';
    optPromo.style.color = '#d35400';
    selectFiltroCat.appendChild(optPromo);

    // Adiciona o filtro virtual de Estoque Baixo no Dropdown
    const optEstoqueBaixo = document.createElement('option');
    optEstoqueBaixo.value = 'ESTOQUE_BAIXO';
    optEstoqueBaixo.innerText = '⚠️ Estoque Baixo (≤ 5)';
    optEstoqueBaixo.style.fontWeight = 'bold';
    optEstoqueBaixo.style.color = '#e67e22';
    selectFiltroCat.appendChild(optEstoqueBaixo);

    // Adiciona o filtro virtual de Próximo do Vencimento no Dropdown
    const optProxVencimento = document.createElement('option');
    optProxVencimento.value = 'PROXIMO_VENCIMENTO';
    optProxVencimento.innerText = '⏰ Próximo do Vencimento (≤ 7 dias)';
    optProxVencimento.style.fontWeight = 'bold';
    optProxVencimento.style.color = '#f39c12';
    selectFiltroCat.appendChild(optProxVencimento);

    // Restaura a seleção anterior (se ainda existir)
    if (catSelecionadaAtual) selectFiltroCat.value = catSelecionadaAtual;

    // Sincroniza com a interface customizada
    sincronizarFiltroCustomizado();
  }

  const hoje = new Date();
  hoje.setHours(0,0,0,0);
  let vencidosCount = 0;
  let proxVencimentoCount = 0;

  // 2. APLICA OS FILTROS (BUSCA E CATEGORIA)
  const termoBusca = inputBusca ? inputBusca.value.toLowerCase().trim() : '';
  const catSelecionada = selectFiltroCat ? selectFiltroCat.value.toUpperCase() : '';

  const cardapioFiltrado = cardapio.filter(m => {
    const matchBusca = m.nome.toLowerCase().includes(termoBusca) || (m.descricao && m.descricao.toLowerCase().includes(termoBusca));
    
    let matchCat = true;
    if (catSelecionada === 'EM_PROMOCAO') {
       matchCat = (m.em_promocao === true || m.em_promocao === 1 || m.em_promocao === 'true');
    } else if (catSelecionada === 'VENCIDOS') {
       if (!m.validade) return false;
       const dataVal = new Date(m.validade);
       dataVal.setHours(0,0,0,0);
       matchCat = dataVal < hoje;
    } else if (catSelecionada === 'ESTOQUE_BAIXO') {
       matchCat = m.estoque !== -1 && m.estoque !== null && m.estoque <= 5;
    } else if (catSelecionada === 'PROXIMO_VENCIMENTO') {
       if (!m.validade) return false;
       const dataVal = new Date(m.validade);
       dataVal.setHours(0,0,0,0);
       const diffDias = Math.ceil((dataVal - hoje) / (1000 * 60 * 60 * 24));
       matchCat = diffDias >= 0 && diffDias <= 7;
    } else if (catSelecionada !== '') {
       matchCat = m.categoria.trim().toUpperCase() === catSelecionada;
    }

    return matchBusca && matchCat;
  });

  if (cardapioFiltrado.length === 0) {
    container.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 4rem; opacity: 0.5;">
      <p style="font-size: 1.5rem;">🔍 Nenhum item encontrado.</p>
      <p>Tente mudar o filtro de categoria ou a busca.</p>
    </div>`;
    return;
  }

  // 3. AGRUPAR ITENS FILTRADOS POR CATEGORIA PARA RENDERIZAÇÃO
  const categoriasNoFiltro = [...new Set(cardapioFiltrado.map(item => item.categoria.trim().toUpperCase()))].sort();
  
  let htmlFinal = '';

  categoriasNoFiltro.forEach(cat => {
    const itensDaCat = cardapioFiltrado.filter(i => i.categoria.trim().toUpperCase() === cat);
    
    htmlFinal += `
      <div class="categoria-config-section" style="width: 100%; grid-column: 1 / -1; margin-top: 2rem;">
        <h2 style="background: #2c3e50; color: white; padding: 10px 20px; border-radius: 8px; font-size: 1.1rem; display: flex; justify-content: space-between; align-items: center;">
          <div style="display: flex; align-items: center; gap: 10px;">
            <span>📂 ${cat}</span>
            <button onclick="editarCategoria('${cat}')" style="background: #3498db; border: none; color: white; padding: 4px 8px; border-radius: 4px; font-size: 0.75rem; cursor: pointer; display: flex; align-items: center; gap: 3px;">
              ✏️ Editar
            </button>
            <small style="font-size: 0.8rem; opacity: 0.8;">${itensDaCat.length} itens</small>
          </div>
          <button onclick="excluirCategoria('${cat}')" style="background: #e74c3c; border: none; color: white; padding: 6px 12px; border-radius: 6px; font-size: 0.85rem; cursor: pointer; font-weight: bold; transition: 0.2s; display: flex; align-items: center; gap: 5px;" onmouseover="this.style.background='#c0392b'" onmouseout="this.style.background='#e74c3c'">
            🗑️ Excluir Categoria
          </button>
        </h2>
        <div class="menu-config-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 1rem; margin-top: 1rem;">
          ${itensDaCat.map(m => {
            let validadeHtml = '';
            let classeValidade = '';
            
            if (m.validade) {
              const dataVal = new Date(m.validade);
              dataVal.setHours(0,0,0,0);
              const diffDias = Math.ceil((dataVal - hoje) / (1000 * 60 * 60 * 24));
              const dataFormatada = dataVal.toLocaleDateString('pt-BR');
              
              if (diffDias < 0) {
                classeValidade = 'vencido';
                validadeHtml = `<span style="color:#e74c3c; font-weight:bold;">❌ VENCIDO EM ${dataFormatada}</span>`;
                vencidosCount++;
              } else if (diffDias <= 7) {
                classeValidade = 'alerta-validade';
                validadeHtml = `<span style="color:#f39c12; font-weight:bold;">⚠️ VENCE EM ${dataFormatada} (${diffDias} dias)</span>`;
                proxVencimentoCount++;
              } else {
                validadeHtml = `Validade: ${dataFormatada}`;
              }
            }

            const hasStatus = m.em_promocao || isItemParaCozinha(m) || isItemParaChurrasco(m) || (m.visivel === false || m.visivel === 0) || (m.visivel_delivery === false || m.visivel_delivery === 0);
            const statusHeader = hasStatus ? `
              <div style="display: flex; width: 100%; height: 22px;">
                ${m.em_promocao ? '<div style="flex: 1; background: #f1c40f; color: #2c3e50; font-size: 0.65rem; font-weight: 900; display: flex; align-items: center; justify-content: center; letter-spacing: 0.5px;">🔥 PROMOÇÃO</div>' : ''}
                ${isItemParaCozinha(m) ? '<div style="flex: 1; background: #3498db; color: white; font-size: 0.65rem; font-weight: 900; display: flex; align-items: center; justify-content: center; letter-spacing: 0.5px;">🍳 COZINHA</div>' : ''}
                ${isItemParaChurrasco(m) ? '<div style="flex: 1; background: #e67e22; color: white; font-size: 0.65rem; font-weight: 900; display: flex; align-items: center; justify-content: center; letter-spacing: 0.5px;">🍢 CHURRASCO</div>' : ''}
                ${(m.visivel === false || m.visivel === 0) ? '<div style="flex: 1; background: #e74c3c; color: white; font-size: 0.65rem; font-weight: 900; display: flex; align-items: center; justify-content: center; letter-spacing: 0.5px;">🚫 OCULTO</div>' : ''}
                ${(m.visivel_delivery === false || m.visivel_delivery === 0) ? '<div style="flex: 1; background: #64748b; color: white; font-size: 0.65rem; font-weight: 900; display: flex; align-items: center; justify-content: center; letter-spacing: 0.5px;">🚫 S/ DELIVERY</div>' : ''}
              </div>` : '';

            return `
            <div class="menu-item-config ${classeValidade}" id="item-menu-${m.id}" style="border-left: 5px solid ${classeValidade === 'vencido' ? '#e74c3c' : (classeValidade === 'alerta-validade' ? '#f39c12' : 'transparent')}; position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: stretch; padding: 0;">
              
              <!-- Tarjas de Status (Topo) -->
              ${statusHeader}

              <div style="display: flex; gap: 1.2rem; align-items: center; padding: 1.2rem;">
                <img src="${m.imagem || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" alt="${m.nome}" style="filter: ${(m.visivel === false || m.visivel === 0) ? 'grayscale(1) opacity(0.6)' : 'none'}">
                <div style="flex-grow: 1; display: flex; flex-direction: column; gap: 2px;">
                  <strong style="${(m.visivel === false || m.visivel === 0) ? 'color: #95a5a6;' : ''}">${m.nome}</strong>
                  <small>${m.categoria} - ${m.preco_original ? `<span style="text-decoration: line-through; opacity: 0.6; font-size: 0.8rem;">R$ ${m.preco_original.toFixed(2)}</span> ` : ''}<span style="${m.em_promocao ? 'color: #e74c3c; font-weight: bold;' : ''}">R$ ${m.preco.toFixed(2)}</span></small>
                  <small style="color: ${m.estoque === 0 ? '#e74c3c' : '#27ae60'}; font-weight: bold;">
                    Estoque: ${m.estoque === -1 ? 'Ilimitado' : `${m.estoque} ${m.unidade || 'un'}`}
                  </small>
                  <small>${validadeHtml}</small>
                </div>
                <div style="display:flex; flex-direction:column; gap:0.4rem; justify-content:center; align-items:stretch; min-width:80px;">
                  <button style="background:#3498db; padding:6px; font-size:0.8rem; border:none; border-radius:6px; color:white; cursor:pointer; height:max-content; box-shadow:0 2px 4px rgba(0,0,0,0.1);" onclick="prepararEdicaoMenuById(${m.id})">✏️ Editar</button>
                  <button style="background:#e74c3c; padding:6px; font-size:0.8rem; border:none; border-radius:6px; color:white; cursor:pointer; height:max-content; box-shadow:0 2px 4px rgba(0,0,0,0.1);" onclick="excluirDoMenu(${m.id})">Excluir</button>
                </div>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
    `;
  });

  container.innerHTML = htmlFinal || '<p style="text-align:center; padding: 2rem; opacity: 0.5;">Nenhum item cadastrado no cardápio.</p>';

  if (vencidosCount > 0 || proxVencimentoCount > 0) {
    const agora_ms = Date.now();
    if (agora_ms - ultimoAlertaValidadeMostrado > 30000) {
      exibirNotificacaoNativa('⚠️ Alerta de Validade', `🚨 ALERTA: ${vencidosCount} produtos vencidos e ${proxVencimentoCount} próximos da validade!`, 'validade-alerta');
      mostrarToast(`🚨 ALERTA: ${vencidosCount} produtos vencidos e ${proxVencimentoCount} próximos da validade!`);
      ultimoAlertaValidadeMostrado = agora_ms;
    }
  }
}

function prepararEdicaoMenuById(id) {
  const item = cardapio.find(m => m.id === id);
  if (item) prepararEdicaoMenu(item);
}

async function excluirDoMenu(id) {
  if (await mostrarConfirmacao("Excluir item do cardápio?", "Configuração", "Confirmar", "Cancelar", "🗑️")) { await fetch(`/api/menu/${id}`, { method: 'DELETE' }); carregarCardapio(); }
}

async function excluirCategoria(categoria) {
  if (await mostrarConfirmacao(`⚠️ ATENÇÃO: Deseja realmente EXCLUIR TODOS os itens da categoria "${categoria}"?\n\nEsta ação não pode ser desfeita.`, "Excluir Categoria", "Confirmar", "Cancelar", "🗑️")) {
    const res = await fetch(`/api/menu/categoria/${encodeURIComponent(categoria)}`, { method: 'DELETE' });
    if (res.ok) {
      mostrarToast(`✅ Categoria "${categoria}" e seus itens foram removidos.`);
      carregarCardapio();
    } else {
      const err = await res.json();
      mostrarAlerta("Erro ao excluir categoria: " + (err.error || "Erro desconhecido"), "Erro", "❌");
    }
  }
}

let snapshotRenomearCategoriaOriginal = '';

function atualizarEstadoBtnRenomearCategoria() {
  const inputNovo = document.getElementById('input-novo-nome-categoria');
  const val = (inputNovo?.value || '').trim();
  const mudou = val !== '' && val.toUpperCase() !== snapshotRenomearCategoriaOriginal.toUpperCase();
  setBtnState('btn-salvar-renomear-cat', mudou, '#27ae60', '💾 SALVAR ALTERAÇÃO', '💾 SALVAR ALTERAÇÃO');
}
window.atualizarEstadoBtnRenomearCategoria = atualizarEstadoBtnRenomearCategoria;

async function editarCategoria(categoriaAntiga) {
  const modal = document.getElementById('modal-renomear-categoria');
  const inputNovo = document.getElementById('input-novo-nome-categoria');
  const inputAntiga = document.getElementById('input-categoria-antiga');

  if (modal && inputNovo && inputAntiga) {
    snapshotRenomearCategoriaOriginal = categoriaAntiga || '';
    inputAntiga.value = categoriaAntiga;
    inputNovo.value = categoriaAntiga;
    modal.style.display = 'flex';
    atualizarEstadoBtnRenomearCategoria();
    inputNovo.focus();
    inputNovo.select();
  }
}

function fecharModalRenomearCategoria() {
  const modal = document.getElementById('modal-renomear-categoria');
  if (modal) modal.style.display = 'none';
}

async function confirmarRenomearCategoria() {
  const categoriaAntiga = document.getElementById('input-categoria-antiga').value;
  const novoNome = document.getElementById('input-novo-nome-categoria').value;

  if (!novoNome || novoNome.trim() === "" || novoNome.toUpperCase() === categoriaAntiga.toUpperCase()) {
    fecharModalRenomearCategoria();
    return;
  }

  const btn = document.getElementById('btn-salvar-renomear-cat');
  if (btn) {
    btn.disabled = true;
    btn.innerText = "⏳ SALVANDO...";
  }

  try {
    const res = await fetch(`/api/menu/categoria/${encodeURIComponent(categoriaAntiga)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ novoNome: novoNome.trim() })
    });

    if (res.ok) {
      mostrarToast("✅ Categoria renomeada com sucesso!");
      fecharModalRenomearCategoria();
      
      // Salva na variável global temporária para ser aplicada quando o select for reconstruído
      window.categoriaForcadaAposRenomear = novoNome.trim().toUpperCase();
      
      carregarCardapio();
    } else {
      const err = await res.json();
      mostrarAlerta("❌ Erro ao renomear: " + (err.error || "Desconhecido"), "Erro", "❌");
    }
  } catch (e) {
    console.error(e);
    mostrarAlerta("❌ Erro de conexão", "Erro", "❌");
  } finally {
    atualizarEstadoBtnRenomearCategoria();
  }
}

function isPedidoRetiradaLocal(p) {
  if (!p) return false;
  const obs = String(p.observacao || '').toUpperCase();
  const end = String(p.endereco || '').toUpperCase();
  return obs.includes('RETIRAR NO LOCAL') || obs.includes('RETIRADA') || end.includes('RETIRAR');
}

function formatarNomeMesaHistorico(p) {
  if (!p) return 'BALCÃO';
  if (p.garcom_id === 'DELIVERY') return isPedidoRetiradaLocal(p) ? 'RETIRADA' : 'DELIVERY';
  const isFunc = isPedidoFuncionario(p);
  if (isFunc) {
    let fNome = extrairNomeLimpoFuncionario(p);
    if (!fNome || fNome.toUpperCase() === 'BALCAO' || fNome.toUpperCase() === 'BALCÃO' || fNome === 'null') fNome = 'Colaborador';
    return `Funcionário: ${fNome}`;
  }
  const numRaw = p.mesa_numero || (p.mesa_id && String(p.mesa_id).toLowerCase() !== 'null' ? String(p.mesa_id) : '');
  if (!numRaw) return `BALCÃO #${p.id}`;
  let str = String(numRaw).trim();
  if (!str) return `BALCÃO #${p.id}`;

  if (p.mesa_tipo === 'balcao' || isPedidoBalcao(p)) {
    return formatarRotuloBalcaoAdmin(p, { comIcone: false, comPrefixoComanda: true, maiusculo: true });
  }

  const isCom = (p.is_comanda == 1 || p.is_comanda === true || (p.mesa_tipo && p.mesa_tipo.includes('comanda')));

  if (/^mesa\b/i.test(str)) {
    const numOnly = str.replace(/^mesa\s*/i, '').trim();
    const isNum = /^\d+$/.test(numOnly);
    if (isCom || !isNum) {
      return isCom ? `COMANDA ${numOnly.toUpperCase()}` : str.toUpperCase();
    }
    return str.toUpperCase();
  }

  if (/^comanda\b/i.test(str)) {
    return str.toUpperCase();
  }

  const isNum = /^\d+$/.test(str);
  if (isNum) {
    if (isCom) {
      return `COMANDA ${str}`;
    }
    return `MESA ${str}`;
  }

  return isCom ? `COMANDA ${str.toUpperCase()}` : str.toUpperCase();
}

function extrairDataLocalString(rawDate) {
  if (!rawDate) return null;
  let d = rawDate;
  if (typeof d === 'string' && d.includes('-') && d.includes(':') && !d.includes('Z') && !d.includes('+')) {
    d = d.replace(' ', 'T') + 'Z';
  }
  const dateObj = new Date(d);
  if (isNaN(dateObj.getTime())) return null;
  return dateObj.toLocaleDateString('pt-BR');
}

function verificarSePedidoEhDeHoje(p, dataHojeStr) {
  if (!p) return false;
  const hoje = dataHojeStr || new Date().toLocaleDateString('pt-BR');

  // 1. Verifica pela data do último pagamento (encerramento/pagamento do pedido)
  if (p.pagamentos && Array.isArray(p.pagamentos) && p.pagamentos.length > 0) {
    const ultimoPag = p.pagamentos[p.pagamentos.length - 1];
    if (ultimoPag && ultimoPag.data) {
      const dataPag = extrairDataLocalString(ultimoPag.data);
      if (dataPag === hoje) return true;
    }
  }

  // 2. Verifica pela data de criação do pedido
  if (p.created_at) {
    const dataCriacao = extrairDataLocalString(p.created_at);
    if (dataCriacao === hoje) return true;
  }

  // 3. Fallback para outros campos de data se existirem
  if (p.data) {
    const dataGen = extrairDataLocalString(p.data);
    if (dataGen === hoje) return true;
  }

  return false;
}

function normalizarTextoBuscaHistorico(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function obterChaveLocalSelectHistorico(p) {
  if (!p) return 'BALCÃO';
  if (p.garcom_id === 'DELIVERY') return isPedidoRetiradaLocal(p) ? 'RETIRADA' : 'DELIVERY';
  if (isPedidoFuncionario(p)) return formatarNomeMesaHistorico(p);
  const numRaw = p.mesa_numero !== undefined && p.mesa_numero !== null ? String(p.mesa_numero).trim() : '';
  if (isPedidoBalcao(p) || (!numRaw && (!p.mesa_id || String(p.mesa_id).toLowerCase() === 'null'))) {
    return formatarRotuloBalcaoAdmin(p, { comIcone: false, comPrefixoComanda: false, maiusculo: true });
  }
  return formatarNomeMesaHistorico(p);
}

async function carregarHistorico() {
  const res = await fetch('/api/pedidos/historico-detalhado', { cache: 'no-cache' });
  if (!res.ok) return;
  historico = await res.json();
  historicoDesatualizado = false;
  exibirHistorico();
}

async function exibirHistorico() {
  ITENS_POR_PAGINA_HISTORICO = window.innerHeight >= 640 ? 5 : 3;
  // console.log('[DEBUG] Histórico - innerHeight:', window.innerHeight, 'Limite:', ITENS_POR_PAGINA_HISTORICO);
  const containerFinalizados = document.getElementById('lista-finalizados');
  const containerCancelados = document.getElementById('lista-cancelados');
  if (!containerFinalizados || !containerCancelados) return;

  // 1. Filtrar Dados (Select Inteligente + Busca Texto normalizada sem acentos)
  const selectFiltro = document.getElementById('filtro-historico-select');
  const filtroMesa = selectFiltro?.value || '';
  const buscaRaw = document.getElementById('filtro-historico-busca')?.value || '';
  const buscaTexto = normalizarTextoBuscaHistorico(buscaRaw);
  const buscaIdSemHash = buscaTexto.replace(/^#/, '');
  
  let pedidosFiltrados = historico;
  
  if (filtroMesa || buscaTexto) {
    pedidosFiltrados = historico.filter(p => {
      const mesaIdentificador = formatarNomeMesaHistorico(p);
      const chaveLocal = obterChaveLocalSelectHistorico(p);
      const garcomNome = String(p.garcom_nome || '').trim();
      const garcomId = String(p.garcom_id || '').trim();
      const idPedido = String(p.id);
      
      let matchesSelect = true;
      if (filtroMesa) {
        if (filtroMesa.startsWith('local:')) {
          matchesSelect = (chaveLocal === filtroMesa.slice(6));
        } else if (filtroMesa.startsWith('garcom:')) {
          const alvoGarcom = filtroMesa.slice(7);
          matchesSelect = (garcomNome === alvoGarcom || (!garcomNome && garcomId === alvoGarcom));
        } else {
          matchesSelect = (mesaIdentificador === filtroMesa || chaveLocal === filtroMesa || garcomNome === filtroMesa);
        }
      }

      const matchesItens = !buscaTexto || (p.itens && p.itens.some(item => normalizarTextoBuscaHistorico(item.nome).includes(buscaTexto)));
      const matchesBusca = !buscaTexto || (
        (buscaIdSemHash && idPedido.includes(buscaIdSemHash)) || 
        normalizarTextoBuscaHistorico(mesaIdentificador).includes(buscaTexto) || 
        normalizarTextoBuscaHistorico(chaveLocal).includes(buscaTexto) || 
        normalizarTextoBuscaHistorico(garcomNome).includes(buscaTexto) ||
        normalizarTextoBuscaHistorico(garcomId).includes(buscaTexto) ||
        matchesItens
      );
      
      return matchesSelect && matchesBusca;
    });
  }

  pedidosFiltradosHistoricoFinalizados = pedidosFiltrados.filter(p => p.status === 'entregue');
  pedidosFiltradosHistoricoCancelados = pedidosFiltrados.filter(p => p.status === 'cancelado');

  // 2. Faturamento e População do Select (separa Locais de Garçons para evitar colisão de nomes)
  let faturamentoTotal = 0;
  const opcoesLocais = new Set();
  const opcoesGarcons = new Set();
  const dataHojeStr = new Date().toLocaleDateString('pt-BR');
  
  historico.forEach(p => {
    const valorConsolidado = (p.total || 0) + (p.pago_parcial || 0);
    // Somente soma no faturamento do dia se o pedido foi concluído HOJE
    if (p.status === 'entregue' && verificarSePedidoEhDeHoje(p, dataHojeStr)) {
      faturamentoTotal += valorConsolidado;
    }
    opcoesLocais.add(obterChaveLocalSelectHistorico(p));
    if (p.garcom_nome) opcoesGarcons.add(String(p.garcom_nome).trim());
  });
  
  const fatEl = document.getElementById('faturamento-total-dia');
  if (fatEl) fatEl.innerText = `R$ ${faturamentoTotal.toFixed(2)}`;
  
  const dataEl = document.getElementById('data-historico');
  if (dataEl) dataEl.innerText = dataHojeStr;

  if (selectFiltro) {
    const valAnterior = selectFiltro.value;
    const locaisOrdenados = Array.from(opcoesLocais)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map(l => ({ value: `local:${l}`, label: l }));
    const garconsOrdenados = Array.from(opcoesGarcons)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map(g => ({ value: `garcom:${g}`, label: `👤 ${g}` }));
    const newOptionsList = [...locaisOrdenados, ...garconsOrdenados];
    const currentSignature = Array.from(selectFiltro.options)
      .filter(o => o.value !== '')
      .map(o => `${o.value}::${o.textContent}`);
    const nextSignature = newOptionsList.map(o => `${o.value}::${o.label}`);
    
    if (JSON.stringify(currentSignature) !== JSON.stringify(nextSignature)) {
      selectFiltro.innerHTML = '<option value="">Todas</option>';
      newOptionsList.forEach(opt => {
        const o = document.createElement('option');
        o.value = opt.value;
        o.innerText = opt.label;
        selectFiltro.appendChild(o);
      });
      if (newOptionsList.some(o => o.value === valAnterior)) {
        selectFiltro.value = valAnterior;
      } else {
        selectFiltro.value = '';
      }
    }
  }
  sincronizarFiltroCustomizadoHistorico();

  // 3. Ajusta páginas válidas ANTES de renderizar as colunas
  const totalPaginasFinalizados = Math.ceil(pedidosFiltradosHistoricoFinalizados.length / ITENS_POR_PAGINA_HISTORICO);
  const totalPaginasCancelados = Math.ceil(pedidosFiltradosHistoricoCancelados.length / ITENS_POR_PAGINA_HISTORICO);
  if (pedidosFiltradosHistoricoFinalizados.length === 0) paginaAtualFinalizados = 0;
  else if (paginaAtualFinalizados < 1) paginaAtualFinalizados = 1;
  else if (paginaAtualFinalizados > totalPaginasFinalizados) paginaAtualFinalizados = totalPaginasFinalizados;

  if (pedidosFiltradosHistoricoCancelados.length === 0) paginaAtualCancelados = 0;
  else if (paginaAtualCancelados < 1) paginaAtualCancelados = 1;
  else if (paginaAtualCancelados > totalPaginasCancelados) paginaAtualCancelados = totalPaginasCancelados;

  // 4. Renderizar Colunas e UI de Paginação sincronizadas
  renderizarColunaHistorico('finalizados', pedidosFiltradosHistoricoFinalizados, paginaAtualFinalizados, containerFinalizados);
  renderizarColunaHistorico('cancelados', pedidosFiltradosHistoricoCancelados, paginaAtualCancelados, containerCancelados);
  atualizarPaginacaoHistorico();
}

function renderizarColunaHistorico(tipo, lista, pagina, container) {
  container.innerHTML = '';
  const inicio = (pagina - 1) * ITENS_POR_PAGINA_HISTORICO;
  const fim = inicio + ITENS_POR_PAGINA_HISTORICO;
  const itensPagina = lista.slice(inicio, fim);

  if (itensPagina.length === 0) {
    container.innerHTML = `<p style="text-align:center; padding: 2rem; opacity: 0.5; font-size: 0.8rem;">Nenhum pedido ${tipo}.</p>`;
    return;
  }

  itensPagina.forEach(p => {
    const isFunc = isPedidoFuncionario(p);
    const isCanc = p.status === 'cancelado';
    const card = document.createElement('div');
    card.className = `pedido-card status-${p.status}`;
    card.style.cursor = 'pointer';
    card.style.margin = '0 0 6px 0';
    card.style.padding = '8px 12px';
    card.style.borderRadius = '8px';
    card.style.borderLeft = `4px solid ${isCanc ? '#e74c3c' : (isFunc ? '#8e44ad' : '#27ae60')}`;
    card.style.background = isFunc && !isCanc ? '#fdfaff' : '#fff';
    card.style.boxShadow = '0 1px 3px rgba(0,0,0,0.05)';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.justifyContent = 'center';
    card.style.minHeight = '65px';
    
    const rawMesa = formatarNomeMesaHistorico(p);
    const isBalcHist = !isFunc && p.garcom_id !== 'DELIVERY' && (isPedidoBalcao(p) || /balc[aã]o|balcao/i.test(rawMesa));
    const mesaIcon = p.garcom_id === 'DELIVERY' 
      ? (isPedidoRetiradaLocal(p) ? '🛍️' : '🚚') 
      : (isFunc ? '👤' : (isBalcHist ? '🏪' : '🍽️'));
    const mesaNome = `${mesaIcon} ${rawMesa}`;
    const valor = (p.total || 0) + (p.pago_parcial || 0);
    const horaAberturaCard = formatarData(p.abertura_mesa || p.created_at).split(' ')[1] || '--:--';

    let valorCardHtml = '';
    let footerCardHtml = '';
    if (isFunc && isCanc) {
      valorCardHtml = `
        <div style="text-align: right; line-height: 1.1;">
          <div style="font-weight: 900; color: #e74c3c; font-size: 0.95rem; text-decoration: line-through;">R$ ${valor.toFixed(2)}</div>
          <small style="color: #e74c3c; font-size: 0.65rem; font-weight: bold;">CANCELADO</small>
        </div>
      `;
      footerCardHtml = `
        <div style="margin-top: 4px; border-top: 1px solid #fee2e2; padding-top: 3px; display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <span style="font-size: 0.7rem; font-weight: 800; color: #e74c3c;">❌ CONSUMO CANCELADO</span>
          <span style="font-size: 0.65rem; color: #e74c3c; font-weight: 900; text-transform: uppercase;">DETALHES</span>
        </div>
      `;
    } else if (isFunc && !isCanc) {
      const diariaVal = parseFloat(p.valor_diaria || p.valor_recebido || 0);
      const consumoVal = valor;
      const liquidoVal = diariaVal > 0 ? (diariaVal - consumoVal) : 0;
      valorCardHtml = `
        <div style="text-align: right; line-height: 1.1;">
          <div style="font-weight: 900; color: #8e44ad; font-size: 1.05rem;">${diariaVal > 0 ? `LÍQ: R$ ${liquidoVal.toFixed(2)}` : `R$ ${consumoVal.toFixed(2)}`}</div>
          <small style="color: #6b21a8; font-size: 0.65rem; font-weight: bold;">${diariaVal > 0 ? `DIÁRIA R$ ${diariaVal.toFixed(2)}` : 'CONSUMO'}</small>
        </div>
      `;
      footerCardHtml = `
        <div style="margin-top: 4px; border-top: 1px solid #f3e8ff; padding-top: 3px; display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <span style="font-size: 0.7rem; font-weight: 800; color: #8e44ad;">👤 ACERTO DE DIÁRIA</span>
          <span style="font-size: 0.65rem; color: #8e44ad; font-weight: 900; text-transform: uppercase;">RECIBO 📄</span>
        </div>
      `;
    } else if (isCanc) {
      valorCardHtml = `
        <div style="text-align: right; line-height: 1.1;">
          <div style="font-weight: 900; color: #e74c3c; font-size: 1.05rem; text-decoration: line-through;">R$ ${valor.toFixed(2)}</div>
          <small style="color: #e74c3c; font-size: 0.65rem; font-weight: bold;">CANCELADO</small>
        </div>
      `;
      footerCardHtml = `
        <div style="margin-top: 4px; border-top: 1px solid #fee2e2; padding-top: 3px; display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <span style="font-size: 0.7rem; font-weight: 800; color: #e74c3c;">❌ PEDIDO CANCELADO</span>
          <span style="font-size: 0.65rem; color: #e74c3c; font-weight: 900; text-transform: uppercase;">DETALHES</span>
        </div>
      `;
    } else {
      valorCardHtml = `
        <div style="text-align: right; line-height: 1.1;">
          <div style="font-weight: 900; color: #2c3e50; font-size: 1.05rem;">R$ ${valor.toFixed(2)}</div>
          <small style="color: #94a3b8; font-size: 0.65rem;">${horaAberturaCard}</small>
        </div>
      `;
      footerCardHtml = `
        <div style="margin-top: 4px; border-top: 1px solid #f1f5f9; padding-top: 3px; display: flex; justify-content: space-between; align-items: center; width: 100%;">
          <span style="font-size: 0.7rem; font-weight: 800; color: #94a3b8;">👤 ${p.garcom_nome || 'Admin'}</span>
          <span style="font-size: 0.65rem; color: #3498db; font-weight: 900; text-transform: uppercase;">DETALHES</span>
        </div>
      `;
    }

    card.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
        <div style="line-height: 1.1;">
          <h4 style="margin: 0; font-size: 0.95rem; color: #2c3e50; font-weight: 800;">${mesaNome}</h4>
          <small style="color: #94a3b8; font-size: 0.7rem;">ID #${p.id}</small>
        </div>
        ${valorCardHtml}
      </div>
      ${footerCardHtml}
    `;

    card.addEventListener('click', () => abrirModalDetalheHistorico(p));
    container.appendChild(card);
  });
}

function mudarPaginaHistorico(tipo, direcao) {
  if (tipo === 'finalizados') {
    paginaAtualFinalizados += direcao;
  } else {
    paginaAtualCancelados += direcao;
  }
  // Garantir que a página não seja menor que 1
  if (paginaAtualFinalizados < 1) paginaAtualFinalizados = 1;
  if (paginaAtualCancelados < 1) paginaAtualCancelados = 1;
  exibirHistorico();
}

function atualizarPaginacaoHistorico() {
  const totalFinalizados = (pedidosFiltradosHistoricoFinalizados || []).length;
  const totalCancelados = (pedidosFiltradosHistoricoCancelados || []).length;
  
  const totalPaginasFinalizados = Math.ceil(totalFinalizados / ITENS_POR_PAGINA_HISTORICO);
  const totalPaginasCancelados = Math.ceil(totalCancelados / ITENS_POR_PAGINA_HISTORICO);

  // Ajuste de segurança para a página atual
  if (totalFinalizados === 0) {
    paginaAtualFinalizados = 0;
  } else if (paginaAtualFinalizados < 1) {
    paginaAtualFinalizados = 1;
  } else if (paginaAtualFinalizados > totalPaginasFinalizados) {
    paginaAtualFinalizados = totalPaginasFinalizados;
  }

  if (totalCancelados === 0) {
    paginaAtualCancelados = 0;
  } else if (paginaAtualCancelados < 1) {
    paginaAtualCancelados = 1;
  } else if (paginaAtualCancelados > totalPaginasCancelados) {
    paginaAtualCancelados = totalPaginasCancelados;
  }

  // Badges
  const bFin = document.getElementById('count-historico-finalizados');
  const bCan = document.getElementById('count-historico-cancelados');
  if (bFin) bFin.innerText = totalFinalizados;
  if (bCan) bCan.innerText = totalCancelados;

  const pagFinEl = document.getElementById('paginacao-finalizados');
  const pagCanEl = document.getElementById('paginacao-cancelados');
  const txtFin = document.getElementById('texto-pag-finalizados');
  const txtCan = document.getElementById('texto-pag-cancelados');
  const btnAntFin = document.getElementById('btn-ant-finalizados');
  const btnProxFin = document.getElementById('btn-prox-finalizados');
  const btnAntCan = document.getElementById('btn-ant-cancelados');
  const btnProxCan = document.getElementById('btn-prox-cancelados');

  if (pagFinEl) {
    pagFinEl.style.display = 'flex';
    if (txtFin) {
      txtFin.textContent = totalFinalizados === 0 ? '0/0' : `${paginaAtualFinalizados}/${totalPaginasFinalizados}`;
    }
    
    if (btnAntFin) {
      const podeVoltar = paginaAtualFinalizados > 1;
      btnAntFin.disabled = !podeVoltar;
      btnAntFin.style.opacity = podeVoltar ? '1' : '0.15';
      btnAntFin.style.cursor = podeVoltar ? 'pointer' : 'default';
    }
    if (btnProxFin) {
      const podeAvancar = paginaAtualFinalizados > 0 && paginaAtualFinalizados < totalPaginasFinalizados;
      btnProxFin.disabled = !podeAvancar;
      btnProxFin.style.opacity = podeAvancar ? '1' : '0.15';
      btnProxFin.style.cursor = podeAvancar ? 'pointer' : 'default';
    }
  }

  if (pagCanEl) {
    pagCanEl.style.display = 'flex';
    if (txtCan) {
      txtCan.textContent = totalCancelados === 0 ? '0/0' : `${paginaAtualCancelados}/${totalPaginasCancelados}`;
    }
    
    if (btnAntCan) {
      const podeVoltar = paginaAtualCancelados > 1;
      btnAntCan.disabled = !podeVoltar;
      btnAntCan.style.opacity = podeVoltar ? '1' : '0.15';
      btnAntCan.style.cursor = podeVoltar ? 'pointer' : 'default';
    }
    if (btnProxCan) {
      const podeAvancar = paginaAtualCancelados > 0 && paginaAtualCancelados < totalPaginasCancelados;
      btnProxCan.disabled = !podeAvancar;
      btnProxCan.style.opacity = podeAvancar ? '1' : '0.15';
      btnProxCan.style.cursor = podeAvancar ? 'pointer' : 'default';
    }
  }
}

function filtrarHistorico(valor, origem = 'busca') {
  paginaAtualFinalizados = 1;
  paginaAtualCancelados = 1;
  if (origem === 'busca') {
    const selectFiltro = document.getElementById('filtro-historico-select');
    if (selectFiltro && selectFiltro.value) {
      selectFiltro.value = '';
      if (typeof sincronizarFiltroCustomizadoHistorico === 'function') {
        sincronizarFiltroCustomizadoHistorico();
      }
    }
  }
  exibirHistorico();
}

// --- FUNÇÕES DO MODAL DE DETALHES DO HISTÓRICO ---
let _detalheHistoricoSeq = 0;

function renderizarItensListaModalHistorico(p, htmlContent, isCanc, itens) {
  const lista = Array.isArray(itens) ? itens : [];
  if (lista.length > 0) {
    const itensHTML = lista.map(item => {
      const precoUnit = Number(item.preco) || 0;
      const qtd = Number(item.quantidade) || 0;
      return `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; font-size: 0.9rem; padding: 6px 0; border-bottom: 1px solid #f1f5f9; ${isCanc ? 'text-decoration: line-through; opacity: 0.65; color: #64748b;' : ''}">
        <span style="color: ${isCanc ? '#64748b' : '#334155'};"><b style="color: ${isCanc ? '#64748b' : '#0f172a'};">${qtd}x</b> ${item.nome}</span>
        <span style="font-weight: 600; color: ${isCanc ? '#94a3b8' : '#475569'}; white-space: nowrap; margin-left: 10px;">R$ ${(precoUnit * qtd).toFixed(2)}</span>
      </div>`;
    }).join('');
    return htmlContent + itensHTML;
  }

  const foiTransferido = String((p && p.observacao) || '').includes('Itens transferidos para Pedido');
  const msgVazio = foiTransferido
    ? '🔄 Os itens deste pedido foram transferidos/unificados para outro pedido.'
    : 'Nenhum item registrado.';
  return htmlContent + `<p style="text-align: center; opacity: 0.65; font-size: 0.85rem; padding: 10px 0;">${msgVazio}</p>`;
}

function abrirModalDetalheHistorico(p) {
  const modal = document.getElementById('modal-detalhe-historico');
  if (!modal) return;
  const seqAtual = ++_detalheHistoricoSeq;

  const header = document.getElementById('modal-historico-header');
  const titulo = document.getElementById('modal-historico-titulo');
  const info = document.getElementById('modal-historico-info');
  const horarios = document.getElementById('modal-historico-horarios');
  const responsavel = document.getElementById('modal-historico-responsavel');
  const itensLista = document.getElementById('modal-historico-itens-lista');
  const financeiro = document.getElementById('modal-historico-financeiro');
  const btnReimprimir = document.getElementById('btn-reimprimir-historico');
  const btnExcluirHeader = document.getElementById('btn-excluir-historico-header');

  const isFunc = isPedidoFuncionario(p);
  const isCanc = p.status === 'cancelado';
  const mesaLabel = formatarNomeMesaHistorico(p);
  const isBalcModalHist = !isFunc && p.garcom_id !== 'DELIVERY' && (isPedidoBalcao(p) || /balc[aã]o|balcao/i.test(mesaLabel));
  const iconModalHist = p.garcom_id === 'DELIVERY'
    ? (isPedidoRetiradaLocal(p) ? '🛍️ ' : '🚚 ')
    : (isFunc ? '👤 ' : (isBalcModalHist ? '🏪 ' : '🍽️ '));
  if (header) header.style.background = isCanc ? '#e74c3c' : (isFunc ? '#8e44ad' : '#27ae60');
  if (titulo) titulo.innerText = `${iconModalHist}${formatarCabecalhoComIdUnico(mesaLabel, p.id || '---')}`;
  const dataFormatada = p.created_at ? formatarData(p.created_at).split(' ')[0].replace(',', '').trim() : '--/--/----';
  if (info) {
    info.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; margin-bottom: 4px;">
        <span>STATUS: ${(p.status || 'FINALIZADO').toUpperCase()} - ID #${p.id}</span>
        <span style="background: #e2e8f0; color: #1e293b; font-size: 0.75rem; font-weight: 800; padding: 2px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px;">📅 ${dataFormatada}</span>
      </div>
    `;
  }
  
  // Horários Inteligentes
  let encerramentoRaw = p.data_hora_fechamento;
  if (!encerramentoRaw && p.status === 'entregue' && p.pagamentos && p.pagamentos.length > 0) {
    const ultimoPagamento = p.pagamentos[p.pagamentos.length - 1];
    if (ultimoPagamento.data) encerramentoRaw = ultimoPagamento.data;
  }

  const dataInicioReal = p.abertura_mesa || p.created_at;
  const aberturaFormatada = dataInicioReal ? formatarData(dataInicioReal).split(' ')[1] : '--:--';
  let encerramentoFormatado = '--:--';
  if (encerramentoRaw) encerramentoFormatado = formatarData(encerramentoRaw).split(' ')[1];
  else if (p.status === 'cancelado') encerramentoFormatado = 'Cancelado';

  let duracaoFormatada = '';
  if (dataInicioReal && encerramentoRaw && p.status !== 'cancelado') {
    const rawIni = String(dataInicioReal);
    const rawFim = String(encerramentoRaw);
    const iniIso = (rawIni.includes('Z') || rawIni.includes('+')) ? rawIni : (rawIni.replace(' ', 'T') + 'Z');
    const fimIso = (rawFim.includes('Z') || rawFim.includes('+')) ? rawFim : (rawFim.replace(' ', 'T') + 'Z');
    const iniMs = new Date(iniIso).getTime();
    const fimMs = new Date(fimIso).getTime();
    if (!isNaN(iniMs) && !isNaN(fimMs) && fimMs >= iniMs) {
      const diffMs = fimMs - iniMs;
      const diffSegundos = Math.max(0, Math.floor(diffMs / 1000));

      if (diffSegundos < 60) {
        duracaoFormatada = `${diffSegundos} seg`;
      } else if (diffSegundos < 3600) {
        const m = Math.floor(diffSegundos / 60);
        const s = diffSegundos % 60;
        duracaoFormatada = s > 0 ? `${m}m ${s}s` : `${m} min`;
      } else {
        const h = Math.floor(diffSegundos / 3600);
        const m = Math.floor((diffSegundos % 3600) / 60);
        duracaoFormatada = m > 0 ? `${h}h ${m}m` : `${h}h`;
      }
    }
  }

  if (horarios) {
    horarios.style.display = 'flex';
    horarios.style.gap = '10px';
    horarios.style.background = '#f1f5f9';
    horarios.style.padding = '12px';
    horarios.style.borderRadius = '10px';
    horarios.style.justifyContent = 'space-around';
    horarios.style.border = '1px dashed #cbd5e1';
    
    horarios.innerHTML = `
      <div style="text-align: center;">
        <div style="font-size: 0.65rem; text-transform: uppercase; color: #64748b; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 2px;">🕒 Abertura</div>
        <div style="font-size: 1.1rem; font-weight: 900; color: #1e293b;">${aberturaFormatada}</div>
      </div>
      <div style="width: 1px; background: #cbd5e1; height: 30px; align-self: center;"></div>
      ${duracaoFormatada ? `
      <div style="text-align: center;">
        <div style="font-size: 0.65rem; text-transform: uppercase; color: #0284c7; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 2px;">⏱️ Permanência</div>
        <div style="font-size: 1.05rem; font-weight: 900; color: #0284c7;">${duracaoFormatada}</div>
      </div>
      <div style="width: 1px; background: #cbd5e1; height: 30px; align-self: center;"></div>
      ` : ''}
      <div style="text-align: center;">
        <div style="font-size: 0.65rem; text-transform: uppercase; color: #64748b; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 2px;">${p.status === 'cancelado' ? '❌ Cancelamento' : '💳 Conta Paga'}</div>
        <div style="font-size: 1.1rem; font-weight: 900; color: ${p.status === 'cancelado' ? '#e74c3c' : '#1e293b'};">${encerramentoFormatado}</div>
      </div>
    `;
  }
  if (responsavel) responsavel.innerText = p.garcom_nome || p.garcom_id || 'Administrador';

  // --- SEÇÃO DE ITENS E OBSERVAÇÕES ---
  if (itensLista) {
    let htmlContent = '';
    
    // Aviso de Transferência no Histórico (se houver)
    if (p.transferencia_origem) {
      const isRecebido = String(p.transferencia_origem).toLowerCase().includes('recebeu');
      htmlContent += `
        <div style="margin-bottom: 12px; padding: 10px 14px; background: #eff6ff; border-radius: 8px; border: 1px solid #bfdbfe; border-left: 5px solid #3b82f6; font-size: 0.88rem; color: #1e40af; line-height: 1.4; display: flex; align-items: center; gap: 10px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
          <span style="font-size: 1.3rem;">🔄</span>
          <div>
            <b style="display: block; font-size: 0.72rem; text-transform: uppercase; color: #3b82f6; letter-spacing: 0.5px;">${isRecebido ? 'Unificação de Mesas' : 'Transferência de Mesa'}</b>
            <span style="font-weight: 700;">${p.transferencia_origem}</span>
          </div>
        </div>`;
    }

    // Acerto de Diária de Funcionário (se for comanda de staff)
    const isFuncHistorico = isPedidoFuncionario(p);
    if (isFuncHistorico) {
      const isCancH = (p.status === 'cancelado');
      if (isCancH) {
        htmlContent += `
          <div style="margin-bottom: 12px; padding: 12px; background: #fff5f5; border-radius: 8px; border: 1.5px solid #e74c3c; font-size: 0.88rem; color: #c0392b; line-height: 1.4;">
            <b style="display: flex; align-items: center; gap: 6px; margin-bottom: 6px; font-size: 0.95rem;">
              <span>❌</span> CONSUMO DE FUNCIONÁRIO CANCELADO
            </b>
            <div style="font-size: 0.82rem; color: #7f1d1d;">
              Este pedido foi cancelado no sistema. Nenhum valor foi debitado ou descontado da diária do funcionário.
            </div>
          </div>`;
      } else {
        const diariaH = parseFloat(p.valor_diaria || p.valor_recebido || 0);
        const totalConsumoH = (p.total || 0) + (p.pago_parcial || 0);
        const liquidoH = diariaH > 0 ? (diariaH - totalConsumoH) : 0;
        htmlContent += `
          <div style="margin-bottom: 12px; padding: 12px; background: #faf5ff; border-radius: 8px; border: 1.5px solid #8e44ad; font-size: 0.88rem; color: #6b21a8; line-height: 1.4;">
            <b style="display: flex; align-items: center; gap: 6px; margin-bottom: 6px; font-size: 0.95rem;">
              <span>👤</span> ACERTO DE DIÁRIA DO COLABORADOR
            </b>
            <div style="display: flex; justify-content: space-between; font-size: 0.82rem; margin-bottom: 3px;">
              <span>(+) Diária Bruta Combinada:</span>
              <strong>R$ ${diariaH.toFixed(2)}</strong>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: 0.82rem; margin-bottom: 3px; color: #c0392b;">
              <span>(-) Total Consumo no Turno:</span>
              <strong>- R$ ${totalConsumoH.toFixed(2)}</strong>
            </div>
            <div style="border-top: 1px dashed #d8b4fe; margin-top: 4px; padding-top: 4px; display: flex; justify-content: space-between; font-weight: 900; font-size: 0.95rem; color: #15803d;">
              <span>💰 Líquido Pago ao Colaborador:</span>
              <span>R$ ${liquidoH.toFixed(2)}</span>
            </div>
          </div>`;
      }
    }

    // Observação (se houver)
    if (p.observacao) {
      htmlContent += `
        <div style="margin-bottom: 12px; padding: 10px; background: #fff9db; border-radius: 8px; border: 1px solid #fab005; font-size: 0.85rem; color: #856404; line-height: 1.4; white-space: pre-line;">
          <b style="display: block; margin-bottom: 2px;">📝 OBSERVAÇÃO:</b>
          ${p.observacao}
        </div>`;
    }

    // Divisão (se houver)
    const numPessoas = p.num_pessoas || (p.pagamentos ? p.pagamentos.length : 1);
    if (numPessoas > 1) {
      let htmlDivisao = `
        <div style="margin-bottom: 12px; padding: 10px; background: #e7f5ff; border-radius: 8px; border: 1px solid #a5d8ff; font-size: 0.85rem; color: #1971c2;">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 5px; border-bottom: 1px solid rgba(25, 113, 194, 0.2); padding-bottom: 4px;">
            <span style="font-size: 1.1rem;">👥</span>
            <span><b>DIVISÃO:</b> Pedido entre <b>${numPessoas} pessoas</b></span>
          </div>`;
      
      if (p.pagamentos && p.pagamentos.length > 0) {
        p.pagamentos.forEach((pag, idx) => {
          htmlDivisao += `
            <div style="display: flex; justify-content: space-between; font-size: 0.75rem; margin-top: 2px; opacity: 0.9;">
              <span>Pessoa ${idx + 1} (${pag.forma_pagamento || 'N/A'}):</span>
              <span style="font-weight: bold;">R$ ${(pag.valor || 0).toFixed(2)}</span>
            </div>`;
        });
      }
      
      htmlDivisao += `</div>`;
      htmlContent += htmlDivisao;
    }

    // Título da Lista de Itens
    htmlContent += `<div style="font-size: 0.75rem; color: ${isCanc ? '#e74c3c' : '#64748b'}; font-weight: bold; text-transform: uppercase; margin-bottom: 8px; letter-spacing: 0.5px;">${isCanc ? '❌ Itens do Pedido (Cancelados)' : 'Itens do Pedido'}</div>`;

    const itensIniciais = Array.isArray(p.itens) ? p.itens : [];
    const foiTransferido = String(p.observacao || '').includes('Itens transferidos para Pedido');

    if (itensIniciais.length === 0 && !foiTransferido && p.id) {
      itensLista.innerHTML = htmlContent + '<p style="text-align: center; opacity: 0.55; font-size: 0.85rem; padding: 10px 0;">⏳ Carregando itens...</p>';
      fetch(`/api/pedidos/${p.id}/itens`, { cache: 'no-cache' })
        .then(r => (r.ok ? r.json() : []))
        .then(itensSrv => {
          if (seqAtual !== _detalheHistoricoSeq || modal.style.display === 'none') return;
          const listaFinal = Array.isArray(itensSrv) ? itensSrv : [];
          if (listaFinal.length > 0) p.itens = listaFinal;
          itensLista.innerHTML = renderizarItensListaModalHistorico(p, htmlContent, isCanc, listaFinal);
        })
        .catch(() => {
          if (seqAtual !== _detalheHistoricoSeq || modal.style.display === 'none') return;
          itensLista.innerHTML = renderizarItensListaModalHistorico(p, htmlContent, isCanc, []);
        });
    } else {
      itensLista.innerHTML = renderizarItensListaModalHistorico(p, htmlContent, isCanc, itensIniciais);
    }
  }

  // --- SEÇÃO FINANCEIRA ---
  if (financeiro) {
    const totalPedido = (p.total || 0) + (p.pago_parcial || 0);
    const subtotal = p.subtotal || totalPedido;
    const taxa = p.taxa_servico || 0;
    const isCancelado = p.status === 'cancelado';
    
    let htmlFin = '<div style="display: flex; flex-direction: column; gap: 6px;">';
    
    // Subtotal e Taxa
    if (taxa > 0 || subtotal !== totalPedido) {
      htmlFin += `
        <div style="display: flex; justify-content: space-between; font-size: 0.85rem; opacity: 0.8; ${isCancelado ? 'text-decoration: line-through;' : ''}">
          <span>Subtotal:</span><span>R$ ${subtotal.toFixed(2)}</span>
        </div>
        <div style="display: flex; justify-content: space-between; font-size: 0.85rem; opacity: 0.8; ${isCancelado ? 'text-decoration: line-through;' : ''}">
          <span>Taxa de Serviço:</span><span>R$ ${taxa.toFixed(2)}</span>
        </div>`;
    }

    // Listagem de Pagamentos (se houver múltiplos e não for cancelado)
    if (!isCancelado && p.pagamentos && p.pagamentos.length > 1) {
      htmlFin += `<div style="margin: 8px 0; padding: 8px 0; border-top: 1px solid rgba(255,255,255,0.1); border-bottom: 1px solid rgba(255,255,255,0.1);">`;
      p.pagamentos.forEach((pag, idx) => {
        htmlFin += `
          <div style="display: flex; justify-content: space-between; font-size: 0.75rem; margin-bottom: 2px;">
            <span style="opacity: 0.7;">P${idx + 1}: ${pag.forma_pagamento}</span>
            <span style="font-weight: bold;">R$ ${(pag.valor || 0).toFixed(2)}</span>
          </div>`;
      });
      htmlFin += `</div>`;
    } else {
       htmlFin += `<div style="margin-top: 5px;"></div>`;
    }

    // Total Final - Muda rótulo se for cancelado
    const labelTotal = isCancelado ? 'TOTAL DO PEDIDO (CANCELADO):' : 'TOTAL PAGO:';
    
    htmlFin += `
      <div style="display: flex; justify-content: space-between; font-weight: 900; font-size: 1.4rem; margin-top: 4px; border-top: 1px solid rgba(255,255,255,0.2); padding-top: 8px; ${isCancelado ? 'text-decoration: line-through; opacity: 0.85;' : ''}">
        <span>${labelTotal}</span><span>R$ ${totalPedido.toFixed(2)}</span>
      </div>`;

    if (!isCancelado) {
      htmlFin += `
        <div style="font-size: 0.8rem; margin-top: 5px; opacity: 0.9; text-align: right; font-style: italic;">
          💳 Forma Principal: ${p.forma_pagamento || 'N/A'}
        </div>`;
    } else {
      htmlFin += `
        <div style="font-size: 0.85rem; margin-top: 5px; color: #ffeb3b; text-align: right; font-weight: bold; text-transform: uppercase;">
          ⚠️ Pedido Cancelado
        </div>`;
    }
    
    htmlFin += '</div>';
    financeiro.innerHTML = htmlFin;
  }

  if (btnReimprimir) {
    btnReimprimir.innerHTML = isFunc ? '🖨️ Re-imprimir Acerto de Diária' : '🖨️ Re-imprimir Nota';
    btnReimprimir.style.background = isFunc ? '#8e44ad' : '';
    btnReimprimir.onclick = () => reimprimirCupomById(p.id);
  }
  if (btnExcluirHeader) btnExcluirHeader.onclick = () => excluirPedidoHistoricoIndividual(p.id);

  modal.classList.remove('hidden');
  modal.style.display = 'flex';
}

function fecharModalDetalheHistorico() {
  const modal = document.getElementById('modal-detalhe-historico');
  if (modal) modal.style.display = 'none';
}

async function excluirPedidoHistoricoIndividual(pedidoId) {
  if (!pedidoId) return;
  const p = (Array.isArray(historico) && historico.find(item => String(item.id) === String(pedidoId))) || { id: pedidoId };
  const mesaLabel = formatarNomeMesaHistorico(p);
  const statusLabel = p.status === 'cancelado' ? 'CANCELADO' : 'FINALIZADO';

  const confirmacao = await Swal.fire({
    title: 'Apagar do Histórico?',
    html: `Deseja realmente apagar o pedido <b>#${pedidoId}</b> (${mesaLabel} - ${statusLabel}) do histórico?<br><small style="color: #64748b; display: block; margin-top: 8px;">⚠️ Essa ação removerá este registro permanentemente do banco de dados.</small>`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#e74c3c',
    cancelButtonColor: '#94a3b8',
    confirmButtonText: '🗑️ Sim, apagar',
    cancelButtonText: 'Cancelar',
    reverseButtons: true
  });

  if (!confirmacao.isConfirmed) return;

  window._ultimoPedidoHistoricoExcluidoId = String(pedidoId);
  window._ultimoPedidoHistoricoExcluidoAt = Date.now();
  const infoHistExcl = montarDadosNotificacaoHistoricoExcluido(p, pedidoId);

  try {
    const res = await fetch(`/api/pedidos/${pedidoId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' }
    });

    if (res.ok) {
      fecharModalDetalheHistorico();
      // Remove imediatamente da lista local em memória para atualização instantânea da tela
      if (Array.isArray(historico)) {
        historico = historico.filter(item => String(item.id) !== String(pedidoId));
      }
      exibirHistorico();
      adicionarNotificacao(infoHistExcl.sinoTitulo, infoHistExcl.sinoDesc, infoHistExcl.sinoIcone);
      mostrarToast(infoHistExcl.toastMsg, 'success');
      // Sincroniza com o servidor em segundo plano
      if (typeof carregarHistorico === 'function') {
        carregarHistorico();
      }
    } else {
      window._ultimoPedidoHistoricoExcluidoId = null;
      const data = await res.json().catch(() => ({}));
      Swal.fire('Erro', data.error || 'Não foi possível apagar o pedido do histórico.', 'error');
    }
  } catch (err) {
    window._ultimoPedidoHistoricoExcluidoId = null;
    console.error("Erro ao apagar pedido do histórico:", err);
    Swal.fire('Erro de Conexão', 'Não foi possível conectar ao servidor para apagar o pedido.', 'error');
  }
}


async function limparHistoricoTotal() {
  if (historico.length === 0) return await mostrarAlerta("O histórico já está vazio!", "Aviso", "⚠️");

  if (await mostrarConfirmacao("⚠️ ATENÇÃO: Isso apagará TODO o histórico de pedidos entregues e cancelados. Deseja continuar?", "Limpar Histórico", "Confirmar", "Cancelar", "🗑️")) {
    const qtdHistoricoAntes = Array.isArray(historico) ? historico.length : 0;
    window._ultimoLimparHistoricoAdminAt = Date.now();
    try {
      const res = await fetch('/api/pedidos/limpar', { 
        method: 'DELETE',
        showLoadingTitle: "Limpando Histórico...",
        showLoadingMsg: "Apagando todos os registros de pedidos entregues e cancelados do banco de dados..."
      });
      if (res.ok) { 
        const resLimpar = await res.json().catch(() => ({}));
        const qtdRemovida = (resLimpar && resLimpar.quantidade_removida !== undefined)
          ? resLimpar.quantidade_removida
          : qtdHistoricoAntes;
        const infoHistLimpo = montarDadosNotificacaoHistoricoLimpo(qtdRemovida);
        adicionarNotificacao(infoHistLimpo.sinoTitulo, infoHistLimpo.sinoDesc, infoHistLimpo.sinoIcone);
        mostrarToast(infoHistLimpo.toastMsg); 
        carregarHistorico(); 
      } else {
        window._ultimoLimparHistoricoAdminAt = 0;
        mostrarAlerta("Não foi possível limpar o histórico.", "Erro", "❌");
      }
    } catch (e) {
      window._ultimoLimparHistoricoAdminAt = 0;
      mostrarAlerta("Erro ao limpar histórico: " + e.message, "Erro", "❌");
    }
  }
}
async function imprimirResumoDiario() {
  if (historico.length === 0) return await mostrarAlerta('Nenhum pedido no histórico para imprimir.', "Aviso", "⚠️");

  const container = document.getElementById('cupom-impressao');
  if (!container) return;
  aplicarConfiguracaoImpressao();

  const dataHoje = new Date().toLocaleDateString('pt-BR');
  
  // Se o caixa estiver aberto, usamos os totais REAIS do banco (que consideram divisões)
  // Caso contrário, usamos o cálculo manual do histórico
  let totalDinheiro = (caixaAtual && caixaAtual.total_dinheiro) || 0;
  let totalPix = (caixaAtual && caixaAtual.total_pix) || 0;
  let totalCartao = (caixaAtual && caixaAtual.total_cartao) || 0;
  let totalGeral = (caixaAtual && caixaAtual.total_vendas) || 0;
  let totalCancelado = 0;
  let qtdPedidos = 0;

  // Busca dados dos garçons para calcular comissões
  let garconsLista = [];
  try {
    const resG = await fetch('/api/garcons');
    if (resG.ok) {
      garconsLista = await resG.json();
    } else {
      console.warn('⚠️ Não foi possível carregar a lista de garçons para o relatório.');
    }
  } catch (err) {
    console.error('❌ Erro ao buscar garçons:', err);
  }

  const performanceGarcons = {};

  if (!Array.isArray(garconsLista)) {
    console.warn('⚠️ Lista de garçons não é um array válido.', garconsLista);
    garconsLista = [];
  }

  historico.forEach(p => {
    // Apenas pedidos de hoje entram no resumo diário impresso
    if (!verificarSePedidoEhDeHoje(p, dataHoje)) return;

    const valorTotalPedido = (p.total || 0) + (p.pago_parcial || 0);
    const garcomId = p.garcom_id || 'SISTEMA';
    const garcomNome = p.garcom_nome || p.garcom_id || 'Administrador';

    if (p.status === 'entregue') {
      qtdPedidos++;
      // Se não temos caixaAtual (caixa fechado), fazemos o cálculo manual aproximado
      if (!caixaAtual) {
          totalGeral += valorTotalPedido;
          if (p.forma_pagamento === 'Dinheiro') totalDinheiro += valorTotalPedido;
          else if (p.forma_pagamento === 'Pix') totalPix += valorTotalPedido;
          else if (p.forma_pagamento === 'Cartão') totalCartao += valorTotalPedido;
      }

      // Calcula performance do garçom
      if (!performanceGarcons[garcomId]) {
        const infoG = garconsLista.find(g => g && g.usuario === garcomId) || { comissao: 0, diaria: 0 };
        performanceGarcons[garcomId] = {
          id: garcomId,
          nome: garcomNome,
          vendas: 0,
          atendimentos: 0,
          percComissao: infoG.comissao || 0,
          valorDiaria: parseFloat(infoG.diaria) || 0,
          taxasEntrega: 0
        };
      }
      performanceGarcons[garcomId].vendas += valorTotalPedido;
      performanceGarcons[garcomId].atendimentos++;
      if (garcomId === 'DELIVERY') {
        const cobrarTaxaNoPedido = (p.cobrar_taxa == 1 || p.cobrar_taxa === true);
        const tDelVal = (p.taxa_entrega !== undefined && p.taxa_entrega !== null) ? parseFloat(p.taxa_entrega) : 3.00;
        performanceGarcons[garcomId].taxasEntrega += cobrarTaxaNoPedido ? tDelVal : 0;
      }
    } else if (p.status === 'cancelado') {
      totalCancelado += valorTotalPedido;
    }
  });

  const htmlPerformance = Object.values(performanceGarcons).map(g => {
    if (g.id === 'DELIVERY') {
      return `
        <div style="border-bottom: 1px dotted #ccc; padding: 5px 0;">
          <div style="display:flex; justify-content:space-between; font-weight: bold;">
            <span>🛵 ${g.nome.toUpperCase()}</span>
            <span>${g.atendimentos} atend.</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-size: 9pt; opacity: 0.8;">
            <span>Total Vendido:</span>
            <span>R$ ${g.vendas.toFixed(2)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-size: 9pt; color: #27ae60; font-weight: bold;">
            <span>Total Taxas de Entrega:</span>
            <span>R$ ${g.taxasEntrega.toFixed(2)}</span>
          </div>
        </div>
      `;
    }
    const vComissao = g.vendas * (g.percComissao / 100);
    const vDiaria = g.valorDiaria || 0;
    const vTotalReceber = vComissao + vDiaria;
    return `
      <div style="border-bottom: 1px dotted #ccc; padding: 5px 0;">
        <div style="display:flex; justify-content:space-between; font-weight: bold;">
          <span>👤 ${g.nome.toUpperCase()}</span>
          <span>${g.atendimentos} atend.</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size: 9pt; opacity: 0.8;">
          <span>Total Vendido:</span>
          <span>R$ ${g.vendas.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size: 9pt; color: #27ae60; font-weight: bold;">
          <span>Comissão (${g.percComissao}%):</span>
          <span>R$ ${vComissao.toFixed(2)}</span>
        </div>
        ${vDiaria > 0 ? `
        <div style="display:flex; justify-content:space-between; font-size: 9pt; color: #2980b9; font-weight: bold;">
          <span>Diária Fixa:</span>
          <span>R$ ${vDiaria.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size: 9.5pt; color: #2c3e50; font-weight: 900; border-top: 1px dashed #eee; margin-top: 2px; padding-top: 2px;">
          <span>Total a Receber:</span>
          <span>R$ ${vTotalReceber.toFixed(2)}</span>
        </div>
        ` : ''}
      </div>
    `;
  }).join('');

  const html = `
    <div style="width: 100%; font-size: 10pt; line-height: 1.3; color: #000; background: #fff; padding: 0; font-weight: 600;">
      <div style="text-align: center; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
        <h1 style="margin: 0; font-size: 12pt; font-weight: 900;">GuGA Bebidas</h1>
        <p style="margin: 2px 0; font-weight: bold;">*** RESUMO DE VENDAS ***</p>
        <p style="margin: 2px 0;">DATA: ${dataHoje}</p>
        ${caixaAtual ? `<p style="margin: 2px 0; font-size: 8pt;">(DADOS SINCRONIZADOS COM O CAIXA)</p>` : ''}
      </div>
      
      <div style="margin-bottom: 10px;">
        <p><strong>PEDIDOS CONCLUÍDOS:</strong> ${qtdPedidos}</p>
      </div>

      <div style="border-top: 1px solid #000; padding-top: 5px; margin-bottom: 10px;">
        <p style="font-weight: bold; border-bottom: 1px solid #000; margin-bottom: 5px;">FATURAMENTO POR MÉTODO:</p>
        <div style="display:flex; justify-content:space-between;">
          <span>💵 DINHEIRO:</span>
          <span>R$ ${totalDinheiro.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>📱 PIX:</span>
          <span>R$ ${totalPix.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>💳 CARTÃO:</span>
          <span>R$ ${totalCartao.toFixed(2)}</span>
        </div>
      </div>

      <div style="border-top: 1px solid #000; padding-top: 8px; margin-bottom: 10px;">
        <p style="font-weight: bold; border-bottom: 1px solid #000; margin-bottom: 5px;">DESEMPENHO POR GARÇOM:</p>
        ${htmlPerformance || '<p style="text-align:center; opacity:0.5;">Sem atendimentos registrados.</p>'}
      </div>

      <div style="border-top: 1px dashed #000; padding-top: 8px; margin-top: 10px;">
        <div style="display:flex; justify-content:space-between; font-size: 1.1rem; font-weight: bold; background: #eee; padding: 4px;">
          <span>TOTAL GERAL:</span>
          <span>R$ ${totalGeral.toFixed(2)}</span>
        </div>
      </div>

      ${totalCancelado > 0 ? `
      <div style="margin-top: 10px; color: #777; font-size: 8pt; border-top: 1px solid #ddd; padding-top: 5px;">
        <span>(Cancelados no período: R$ ${totalCancelado.toFixed(2)})</span>
      </div>` : ''}

      <div style="text-align: center; margin-top: 30px; border-top: 1px solid #000; padding-top: 10px;">
        <p style="font-size: 8pt;">Relatório Gerado em:</p>
        <p style="font-size: 8pt;">${new Date().toLocaleString('pt-BR')}</p>
        <br><br>.
      </div>
    </div>
  `;

  document.getElementById('conteudo-previa-bobina').innerHTML = html;
  window.dadosPreviaCupomAtual = { pedido: null, itens: null, html: html, isRelatorio: true };
  atualizarStatusElginUI();
  
  const btnReal = document.getElementById('btn-imprimir-real-previa');
  btnReal.onclick = async function() {
    if (elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable)) {
      const ok = await imprimirRelatorioElgin(html);
      fecharPreviaCupom();
      if (ok) {
        mostrarToast("⚡ Resumo impresso na Elgin i7!", "success", "Elgin i7");
        return;
      }
    }
    container.innerHTML = html;
    setTimeout(() => { window.print(); }, 250);
    fecharPreviaCupom();
  };
  
  document.getElementById('titulo-modal-previa').innerText = '📄 Prévia do Cupom (Resumo Diário)';
  document.getElementById('modal-previa-cupom').style.display = 'flex';

  // Sincroniza automaticamente os dados do Histórico e do Caixa em background
  try {
    await Promise.all([
      carregarHistorico(),
      carregarStatusCaixa()
    ]);
    mostrarToast('📊 Histórico e Caixa sincronizados!', 'success', 'Resumo Diário');
  } catch (e) {
    console.warn('⚠️ Erro ao sincronizar abas após Resumo Diário:', e);
  }
}

async function carregarPedidos() {
  try {
    const [resPedidos, resMesas] = await Promise.all([
      fetch('/api/pedidos/ativos-detalhado', { cache: 'no-cache' }),
      fetch('/api/mesas', { cache: 'no-cache' })
    ]);
    
    if (resPedidos.ok) pedidos = await resPedidos.json();
    if (resMesas.ok) mesasPainel = await resMesas.json();
    
    // Atualiza o select de mesas com os dados recém carregados
    atualizarSelectMesasAtivas();
    
    // Atualiza os indicadores do topo sempre que carregar os pedidos
    await atualizarIndicadoresTopo();
    atualizarContadorAtivos();
    
    exibirPedidos();
    
    // Atualização em Tempo Real para Modais Abertos no Painel Admin
    atualizarModaisAdminAbertosEmTempoReal();
  } catch (error) { console.error(error); }
}

async function atualizarModaisAdminAbertosEmTempoReal(opcoes = {}) {
  const apenasCronometro = Boolean(opcoes && opcoes.apenasCronometro);
  if (!apenasCronometro) {
    // 1. Modal de Edição / Visualização do Pedido (#modal-edicao)
  const modalEdicao = document.getElementById('modal-edicao');
  if (modalEdicao && modalEdicao.style.display === 'flex' && pedidoEmEdicao && pedidoEmEdicao.id) {
    const pedId = pedidoEmEdicao.id;
    try {
      const resItens = await fetch(`/api/pedidos/${pedId}/itens`, { cache: 'no-cache' });
      if (resItens.ok) {
        const novosItens = (await resItens.json()) || [];
        
        let houveMudancaStatus = false;
        (Array.isArray(novosItens) ? novosItens : []).forEach(novoItem => {
          if (!novoItem || !novoItem.id) return;
          const itemExistente = (itensEmEdicao || []).find(i => i && i.id === novoItem.id);
          if (itemExistente) {
            if (itemExistente.status !== novoItem.status) {
              itemExistente.status = novoItem.status;
              houveMudancaStatus = true;

              // ATUALIZAÇÃO DIRETA NO DOM EM TEMPO REAL (SEM PISCAR A TELA)
              const cardEl = document.getElementById(`card-item-edicao-db-${novoItem.id}`) || document.getElementById(`card-item-edicao-${novoItem.id}`);
              const badgeEl = document.getElementById(`badge-item-status-db-${novoItem.id}`) || document.getElementById(`badge-item-status-${novoItem.id}`);
              if (cardEl && badgeEl) {
                const isEntregue = novoItem.status === 'entregue';
                const isPronto = novoItem.status === 'pronto';
                const isFunc = isPedidoFuncionario(pedidoEmEdicao);
                
                if (isFunc) {
                  badgeEl.style.background = isEntregue ? '#dcfce7' : (isPronto ? '#e8f8f5' : '#f3e8ff');
                  badgeEl.style.color = isEntregue ? '#166534' : (isPronto ? '#27ae60' : '#7e22ce');
                  badgeEl.style.border = isEntregue ? 'none' : (isPronto ? 'none' : '1px solid #e9d5ff');
                  badgeEl.innerHTML = isEntregue ? '✅ Entregue' : (isPronto ? '🔥 Pronto' : '💼 CONSUMIDO');
                  
                  cardEl.style.background = isEntregue ? '#f0fff4' : (isPronto ? '#e8f8f5' : '#faf5ff');
                  cardEl.style.borderLeft = isEntregue ? '3px solid #27ae60' : (isPronto ? '3px solid #2ecc71' : '3px solid #8e44ad');
                } else {
                  badgeEl.style.background = isEntregue ? '#dcfce7' : (isPronto ? '#e8f8f5' : '#fef3c7');
                  badgeEl.style.color = isEntregue ? '#166534' : (isPronto ? '#27ae60' : '#92400e');
                  badgeEl.style.border = 'none';
                  badgeEl.innerHTML = isEntregue ? '✅ Entregue' : (isPronto ? '🔥 Pronto' : '⏳ Pendente');
                  
                  cardEl.style.background = isEntregue ? '#f0fff4' : (isPronto ? '#e8f8f5' : '#ffffff');
                  cardEl.style.borderLeft = isEntregue ? '3px solid #27ae60' : (isPronto ? '3px solid #2ecc71' : '3px solid #e67e22');
                }
                
                if (isEntregue) {
                  cardEl.style.boxShadow = '0 0 10px rgba(39, 174, 96, 0.4)';
                  setTimeout(() => { if (cardEl) cardEl.style.boxShadow = '0 1px 3px rgba(0,0,0,0.05)'; }, 2000);
                }
              }
            }
          } else {
            if (!temEdicoesLocaisNaoSalvas) {
              houveMudancaStatus = true;
            }
          }
        });

        const pAtualizado = Array.isArray(pedidos) ? pedidos.find(p => p && String(p.id) === String(pedId)) : null;
        if (pAtualizado && pedidoEmEdicao && pAtualizado.status && pedidoEmEdicao.status && pAtualizado.status !== pedidoEmEdicao.status) {
          pedidoEmEdicao.status = pAtualizado.status;
          houveMudancaStatus = true;
        }

        // Se o garçom entregou o pedido ou algum item mudou de status (apenas se o admin NÃO tiver edições locais pendentes):
        if (houveMudancaStatus && pedidoEmEdicao && !temEdicoesLocaisNaoSalvas) {
          const numMesa = formatarNomeLimpoPedidoModal(pedidoEmEdicao);
          const tituloEl = document.getElementById('modal-titulo');
          if (tituloEl) tituloEl.innerText = `Editar Pedido: ${numMesa}`;

          // Mapeia seleções ativas dos checkboxes para não perder o que o usuário marcou
          const selecoesAtuais = {};
          (itensEmEdicao || []).forEach(i => {
            if (i && i.id) selecoesAtuais[i.id] = i.selecionado;
          });

          // Atualiza itens mantendo seleções e preservando o foco se estiver digitando
          const activeEl = document.activeElement;
          const estaDigitando = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');

          if (!estaDigitando) {
            itensEmEdicao = novosItens.map(i => ({
              ...i,
              selecionado: !!(i && i.id && selecoesAtuais[i.id])
            }));
            if (typeof gerarSnapshotItens === 'function') {
              itensEdicaoSnapshotOriginal = gerarSnapshotItens(itensEmEdicao);
            }
            renderizarItensEdicao();
          }
        }
      }
    } catch (err) {
      console.error('Erro ao atualizar modal-edicao em tempo real:', err);
    }
  }

  // 2. Modal de Opções do Pedido (#modal-opcoes-mesa)
  const modalOpcoes = document.getElementById('modal-opcoes-mesa');
  if (modalOpcoes && (modalOpcoes.style.display === 'flex' || modalOpcoes.style.display === 'block') && typeof pedidoEmOpcoes !== 'undefined' && pedidoEmOpcoes && pedidoEmOpcoes.id) {
    if (pedidosCanceladosRecentemente.has(Number(pedidoEmOpcoes.id))) {
      fecharModalOpcoes();
      return;
    }
    if (typeof abrirModalOpcoes === 'function') {
      try {
        const pAtual = Array.isArray(pedidos) ? pedidos.find(p => p && String(p.id) === String(pedidoEmOpcoes.id)) : null;
        if (pAtual) {
          if (pAtual.status === 'cancelado' || pAtual.status === 'entregue' || pedidosCanceladosRecentemente.has(Number(pAtual.id))) {
            fecharModalOpcoes();
            return;
          }
          const resItens = await fetch(`/api/pedidos/${pAtual.id}/itens`, { cache: 'no-cache' });
          if (resItens.ok) {
            if (pedidosCanceladosRecentemente.has(Number(pAtual.id)) || !pedidoEmOpcoes || pedidoEmOpcoes.id != pAtual.id) {
              fecharModalOpcoes();
              return;
            }
            const novosItens = (await resItens.json()) || [];
            const itensAnteriores = Array.isArray(pedidoEmOpcoes.itens) ? pedidoEmOpcoes.itens : [];
            const statusMudou = JSON.stringify(novosItens.filter(Boolean).map(i => ({ id: i.id, status: i.status || '', quantidade: i.quantidade || 0, created_at: i.created_at || '' }))) !== JSON.stringify(itensAnteriores.filter(Boolean).map(i => ({ id: i.id, status: i.status || '', quantidade: i.quantidade || 0, created_at: i.created_at || '' })));
            const activeEl = document.activeElement;
            const estaDigitandoAjuste = activeEl && (activeEl.id === 'input-ajuste-acrescimo' || activeEl.id === 'input-ajuste-desconto');
            const ajustesMudaram = (Number(pAtual.acrescimo || 0) !== Number(pedidoEmOpcoes.acrescimo || 0)) || (Number(pAtual.desconto || 0) !== Number(pedidoEmOpcoes.desconto || 0));
            if (!estaDigitandoAjuste && (statusMudou || (pAtual.status && pedidoEmOpcoes.status && pAtual.status !== pedidoEmOpcoes.status) || ajustesMudaram)) {
              if (pAtual.status === 'cancelado' || pAtual.status === 'entregue' || pedidosCanceladosRecentemente.has(Number(pAtual.id))) {
                fecharModalOpcoes();
              } else {
                pAtual.itens = novosItens;
                abrirModalOpcoes(pAtual.id);
              }
            }
          }
        } else {
          // Pedido não existe mais na lista de pedidos ativos (cancelado ou finalizado)
          fecharModalOpcoes();
        }
      } catch(e){}
    }
  }
  }

  atualizarCronometrosModaisAdmin();

  // 3. Modal de Mesa Aguardando Cliente (#modal-mesa-aguardando)
  const modalMesaAguardando = document.getElementById('modal-mesa-aguardando');
  if (modalMesaAguardando && modalMesaAguardando.style.display === 'flex' && (window.mesaAguardandoIdAtual || (_mesaAguardandoAtual && _mesaAguardandoAtual.id))) {
    const idMesaAg = window.mesaAguardandoIdAtual || (_mesaAguardandoAtual && _mesaAguardandoAtual.id);
    const mesaExiste = (mesasPainel || []).find(x => x.id == idMesaAg && x.status === 'ocupada' && !x.pedido_id);
    if (!mesaExiste) {
      fecharModalMesaAguardando();
    } else if (typeof abrirModalMesaAguardando === 'function') {
      abrirModalMesaAguardando(idMesaAg);
    }
  }
}

let intervalModalAdminAutoRefresh = null;
let _modalAdminAutoRefreshTicks = 0;

function iniciarAutoRefreshModalAdmin() {
  if (intervalModalAdminAutoRefresh) return;
  _modalAdminAutoRefreshTicks = 0;
  intervalModalAdminAutoRefresh = setInterval(() => {
    if (document.hidden) return;

    const modalEdicao = document.getElementById('modal-edicao');
    const modalOpcoes = document.getElementById('modal-opcoes-mesa');
    const modalMesaAguardando = document.getElementById('modal-mesa-aguardando');

    const isEdicaoAberto = modalEdicao && modalEdicao.style.display === 'flex';
    const isOpcoesAberto = modalOpcoes && (modalOpcoes.style.display === 'flex' || modalOpcoes.style.display === 'block');
    const isAguardandoAberto = modalMesaAguardando && modalMesaAguardando.style.display === 'flex';

    if (isEdicaoAberto || isOpcoesAberto || isAguardandoAberto) {
      _modalAdminAutoRefreshTicks++;
      const pusherConectado = (typeof pusherInstancia !== 'undefined' && pusherInstancia && pusherInstancia.connection && pusherInstancia.connection.state === 'connected') ||
        (typeof pusher !== 'undefined' && pusher && pusher.connection && pusher.connection.state === 'connected');
      const intervaloTicks = pusherConectado ? 8 : 4; // 20s com Pusher conectado, 10s se desconectado
      const deveSincronizarHttp = (_modalAdminAutoRefreshTicks % intervaloTicks === 0);
      atualizarModaisAdminAbertosEmTempoReal({ apenasCronometro: !deveSincronizarHttp });
    } else {
      pararAutoRefreshModalAdmin();
    }
  }, 2500);
}

function pararAutoRefreshModalAdmin() {
  if (intervalModalAdminAutoRefresh) {
    clearInterval(intervalModalAdminAutoRefresh);
    intervalModalAdminAutoRefresh = null;
  }
  _modalAdminAutoRefreshTicks = 0;
}

function atualizarContadorAtivos() {
  const badge = document.getElementById('badge-ativos-contador');
  const icon = document.getElementById('ativos-tab-icon');
  if (!badge) return;

  const totalAtivos = pedidos.length;
  if (totalAtivos > 0) {
    badge.textContent = totalAtivos;
    badge.classList.remove('hidden');
    if (icon) icon.classList.add('hidden');
  } else {
    badge.classList.add('hidden');
    if (icon) icon.classList.remove('hidden');
  }
}

async function atualizarIndicadoresTopo() {
  const elFat = document.getElementById('faturamento-resumo');
  const elVendas = document.getElementById('vendas-dia-resumo');

  // 1. Busca o status do caixa
  try {
    const resCaixa = await fetch('/api/caixa/status');
    caixaAtual = await resCaixa.json();
  } catch (e) {
    console.error('Erro ao buscar status do caixa:', e);
  }

  if (!caixaAtual) {
    if (elFat) elFat.innerText = `R$ 0,00`;
    if (elVendas) elVendas.innerText = `R$ 0,00`;
    return;
  }

  // 2. Calcula o faturamento ativo (mesas, balcão e delivery) considerando taxa ligada/desligada
  let faturamentoRealAtivo = 0;
  for (const p of pedidos) {
    if (p.itens && Array.isArray(p.itens)) {
      const itensValidos = p.itens.filter(i => (i.status || '').toLowerCase() !== 'cancelado');
      const subtotalPedido = itensValidos.reduce((sum, i) => sum + ((i.preco || 0) * (i.quantidade || 1)), 0);
      
      const isDelivery = (p.garcom_id === 'DELIVERY' || (p.mesa_numero && String(p.mesa_numero).toUpperCase().includes('DELIVERY')));
      const isFuncionarioCard = !!p.is_funcionario || (p.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(p.mesa_numero || '');
      const taxaCobrada = isFuncionarioCard ? false : ((pedidosStatusTaxa[p.id] !== undefined) 
        ? pedidosStatusTaxa[p.id] 
        : (p.cobrar_taxa === undefined || p.cobrar_taxa === null ? true : (p.cobrar_taxa == 1 || p.cobrar_taxa === true)));
      
      let taxaValor = 0;
      if (taxaCobrada && subtotalPedido > 0) {
        if (isDelivery) {
          taxaValor = (p.taxa_entrega !== undefined && p.taxa_entrega !== null) ? parseFloat(p.taxa_entrega) : 3.00;
        } else {
          taxaValor = subtotalPedido * 0.10;
        }
      }
      
      const acrescimo = parseFloat(p.acrescimo) || 0;
      const desconto = parseFloat(p.desconto) || 0;
      const pagoParcial = p.pago_parcial || 0;
      const totalEstePedido = Math.max(0, subtotalPedido + taxaValor + acrescimo - desconto - pagoParcial);
      faturamentoRealAtivo += totalEstePedido;
    }
  }

  if (elFat) elFat.innerText = `R$ ${Number(faturamentoRealAtivo || 0).toFixed(2)}`;
  if (elVendas) elVendas.innerText = `R$ ${Number((caixaAtual && caixaAtual.total_vendas) || 0).toFixed(2)}`;
}

let pedidosStatusTaxa = {}; // Armazena se cada pedido cobra taxa ou não {pedidoId: true/false}

// Função para impressão rápida da parcial direto do card
async function imprimirParcialMesaRapido(idPedido) {
  const pedido = pedidos.find(p => p.id === idPedido);
  if (!pedido) return;
  
  mostrarToast("🖨️ Gerando Nota Parcial...");
  try {
    const res = await fetch(`/api/pedidos/${idPedido}/itens`);
    const itens = await res.json();
    const pedidoMock = { ...pedido, isImpressaoParcialMesa: true };

    const htmlPrevia = await imprimirCupom(pedidoMock, itens, true);
    document.getElementById('conteudo-previa-bobina').innerHTML = htmlPrevia;
    
    const btnReal = document.getElementById('btn-imprimir-real-previa');
    btnReal.onclick = function() {
      imprimirCupom(pedidoMock, itens);
      fecharPreviaCupom();
    };
    
    document.getElementById('titulo-modal-previa').innerText = '📄 Prévia do Cupom (Pré-Conta)';
    document.getElementById('modal-previa-cupom').style.display = 'flex';
  } catch (e) {
    console.error("Erro na impressão rápida:", e);
    mostrarAlerta("Erro ao gerar impressão.", "Erro", "❌");
  }
}

let isRenderingPedidos = false;
let expandedPedidoIds = new Set();
let filtroBuscaMesa = '';
let filtroSelectMesa = '';

// ESTADO DE PAGINAÇÃO PARA COLUNAS
let paginaAtualAtivos = {
  garcom: { pendentes: 1, servidos: 1, fechamento: 1 },
  balcao: { pendentes: 1, servidos: 1, fechamento: 1 },
  delivery: { pendentes: 1, servidos: 1, fechamento: 1 }
};
let ITENS_POR_PAGINA_ATIVOS = 4;

function mudarPagina(coluna, grupo, direcao) {
  paginaAtualAtivos[grupo][coluna] += direcao;
  if (paginaAtualAtivos[grupo][coluna] < 1) paginaAtualAtivos[grupo][coluna] = 1;
  aplicarFiltrosVisuais();
}

function filtrarMesasAtivas(valor) {
  filtroBuscaMesa = valor.toLowerCase().trim();
  aplicarFiltrosVisuais();
}

function filtrarPorSelect(valor) {
  filtroSelectMesa = valor;
  aplicarFiltrosVisuais();
}

function aplicarFiltrosVisuais() {
  ITENS_POR_PAGINA_ATIVOS = window.innerHeight >= 640 ? 5 : 4;
  // console.log('[DEBUG] Ativos - innerHeight:', window.innerHeight, 'Limite:', ITENS_POR_PAGINA_ATIVOS);
  const cards = document.querySelectorAll('.pedido-card');

  // Listas auxiliares para aplicar a paginação por coluna e grupo
  const itensFiltrados = {
    garcom: { pendentes: [], servidos: [], fechamento: [] },
    balcao: { pendentes: [], servidos: [], fechamento: [] },
    delivery: { pendentes: [], servidos: [], fechamento: [] }
  };

  const normBusca = (v) => String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const buscaNorm = normBusca(filtroBuscaMesa);
  const buscaIdSemHash = buscaNorm.replace(/^#/, '');

  cards.forEach(card => {
    const mesaNomeRaw = (card.dataset.mesa || '').trim().toLowerCase();
    const mesaNome = normBusca(card.dataset.mesa);
    const funcNome = normBusca(card.dataset.funcionario);
    const pedidoIdStr = String(card.dataset.pedidoId || '').trim();
    const matchesBusca = !buscaNorm ||
      (buscaIdSemHash && pedidoIdStr.includes(buscaIdSemHash)) ||
      mesaNome.includes(buscaNorm) ||
      funcNome.includes(buscaNorm) ||
      (buscaNorm === 'func' && !!card.dataset.funcionario);
    const matchesSelect = !filtroSelectMesa || mesaNomeRaw === filtroSelectMesa.toLowerCase();

    const listId = card.parentElement ? card.parentElement.id : '';
    let group = 'garcom';
    if (listId.includes('balcao')) group = 'balcao';
    else if (listId.includes('delivery')) group = 'delivery';

    let col = '';
    if (listId.includes('-pendentes-')) col = 'pendentes';
    else if (listId.includes('-servidos-')) col = 'servidos';
    else if (listId.includes('-fechamento-')) col = 'fechamento';

    if (!col) return;

    const isVisibleByFilter = (matchesBusca && matchesSelect);

    if (isVisibleByFilter) {
      itensFiltrados[group][col].push(card);
    } else {
      card.style.display = 'none';
      card.style.opacity = '0';
      card.style.transform = 'scale(0.95)';
    }
  });

  // APLICAÇÃO DA PAGINAÇÃO EM TODAS AS COLUNAS
  Object.keys(itensFiltrados).forEach(group => {
    Object.keys(itensFiltrados[group]).forEach(col => {
      const list = itensFiltrados[group][col];
      const totalItens = list.length;
      const totalPaginas = Math.ceil(totalItens / ITENS_POR_PAGINA_ATIVOS);

      // Garante que a página atual seja válida
      if (paginaAtualAtivos[group][col] > totalPaginas) paginaAtualAtivos[group][col] = Math.max(1, totalPaginas);
      
      const inicio = (paginaAtualAtivos[group][col] - 1) * ITENS_POR_PAGINA_ATIVOS;
      const fim = inicio + ITENS_POR_PAGINA_ATIVOS;

      list.forEach((card, index) => {
        const isNaPagina = index >= inicio && index < fim;
        if (isNaPagina) {
          card.style.display = 'block';
          card.style.opacity = '1';
          card.style.transform = 'scale(1)';
        } else {
          card.style.display = 'none';
        }
      });

      // ATUALIZA CONTROLES DE NAVEGAÇÃO
      const nav = document.getElementById(`nav-${col}-${group}`);
      const info = document.getElementById(`page-info-${col}-${group}`);
      
      if (nav && info) {
        // SEMPRE VISÍVEL em todas as colunas de pedidos ativos (pedido do usuário)
        const sempreVisivel = (col === 'pendentes' || col === 'servidos' || col === 'fechamento');
        
        if (sempreVisivel || totalItens > ITENS_POR_PAGINA_ATIVOS) {
          nav.style.display = 'flex';
          
          const pagExibicao = totalPaginas === 0 ? 0 : paginaAtualAtivos[group][col];
          info.textContent = `${pagExibicao} / ${totalPaginas}`;
          
          // Desativa botões se não houver para onde navegar
          const buttons = nav.querySelectorAll('button');
          if (buttons.length >= 2) {
            const btnPrev = buttons[0];
            const btnNext = buttons[1];
            
            const podeVoltar = paginaAtualAtivos[group][col] > 1;
            const podeAvancar = paginaAtualAtivos[group][col] < totalPaginas;
            
            btnPrev.disabled = !podeVoltar;
            btnNext.disabled = !podeAvancar;
            btnPrev.style.opacity = podeVoltar ? '1' : '0.2';
            btnNext.style.opacity = podeAvancar ? '1' : '0.2';
            btnPrev.style.cursor = podeVoltar ? 'pointer' : 'default';
            btnNext.style.cursor = podeAvancar ? 'pointer' : 'default';
            btnPrev.style.pointerEvents = podeVoltar ? 'auto' : 'none';
            btnNext.style.pointerEvents = podeAvancar ? 'auto' : 'none';
          }
        } else {
          nav.style.display = 'none';
        }
      }
      
      // ATUALIZA O BADGE DO TÍTULO COM O TOTAL REAL
      const badge = document.getElementById(`count-${col}-${group}`);
      if (badge) badge.textContent = totalItens;
    });
  });
}

function atualizarSelectMesasAtivas() {
  const select = document.getElementById('select-mesas-ativas');
  if (!select) return;

  const valorAtual = select.value;

  // Filtra os pedidos baseado na aba ativa (Garçom, Balcão ou Delivery)
  const pedidosFiltrados = pedidos.filter(p => {
    const isDelivery = (p.garcom_id === 'DELIVERY');
    const isBalcao = !isDelivery && isPedidoBalcao(p);
    const isMesa = (p.mesa_id !== null && p.mesa_id !== undefined && p.mesa_id !== '') && !isBalcao;

    if (subAbaAtiva === 'delivery') return isDelivery;
    if (subAbaAtiva === 'garcom') return isMesa && !isDelivery;
    return !isMesa && !isDelivery;
  });

  const nomesMesasPedidos = pedidosFiltrados.map(p => {
    if (p.garcom_id === 'DELIVERY') return isPedidoRetiradaLocal(p) ? `🛍️ RETIRADA #${p.id}` : `🛵 DELIVERY #${p.id}`;
    const isFunc = !!p.is_funcionario || (p.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(p.mesa_numero || '');
    if (isFunc) {
      const fNome = extrairNomeLimpoFuncionario(p);
      return `Funcionário: ${fNome}`;
    }
    if (isPedidoBalcao(p)) {
      return formatarRotuloBalcaoAdmin(p, { comIcone: true });
    }
    const numTrim = String(p.mesa_numero || '').replace(/^comanda\s*mesa\s*/i, '').replace(/^comanda\s*/i, '').replace(/^mesa\s*/i, '').trim();
    if (numTrim) return `Mesa ${numTrim}`;
    return p.mesa_numero ? `Mesa ${p.mesa_numero}` : `BALCÃO #${p.id}`;
  });

  // Também inclui comandas/mesas aguardando cliente da aba ativa
  const mesasAguardandoFiltradas = (mesasPainel || []).filter(m => {
    if (m.status !== 'ocupada' || m.pedido_id) return false;
    const isBalcao = (m.tipo === 'balcao') || isPedidoBalcao(m);
    if (subAbaAtiva === 'delivery') return false;
    if (subAbaAtiva === 'garcom') return !isBalcao;
    return isBalcao;
  });

  const nomesMesasAguardando = mesasAguardandoFiltradas.map(m => {
    const isFunc = !!m.is_funcionario || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '');
    if (isFunc) {
      const fNome = extrairNomeLimpoFuncionario(m);
      return `Funcionário: ${fNome}`;
    }
    if ((m.tipo === 'balcao') || isPedidoBalcao(m)) {
      const numTrim = String(m.numero || '').replace(/^comanda\s*balc[aã]o\s*/i, '').replace(/^balc[aã]o\s*/i, '').trim();
      return numTrim ? `🏪 Balcão ${numTrim}` : `🏪 Balcão`;
    }
    return `📱 Mesa ${m.numero}`;
  });

  const nomesMesas = [...new Set([...nomesMesasPedidos, ...nomesMesasAguardando])].sort((a, b) => {
    if (a.startsWith('BALCÃO') || a.startsWith('Pedido')) return -1;
    if (b.startsWith('BALCÃO') || b.startsWith('Pedido')) return 1;
    return a.localeCompare(b, undefined, {numeric: true});
  });

  let html = '<option value="">Todas</option>';
  nomesMesas.forEach(nome => {
    html += `<option value="${nome}">${nome}</option>`;
  });

  select.innerHTML = html;
  // Restaura a seleção se a mesa ainda estiver ativa na lista filtrada
  if (nomesMesas.includes(valorAtual)) {
    select.value = valorAtual;
  } else {
    filtroSelectMesa = '';
  }
  sincronizarFiltroCustomizadoMesas();
}

async function exibirPedidos() {
  if (isRenderingPedidos || abaAtiva !== 'ativos') return;
  
  // Seleciona todos os containers de lista
  const lists = {
    garcom: {
      pendentes: document.getElementById('list-pendentes-garcom'),
      servidos: document.getElementById('list-servidos-garcom'),
      fechamento: document.getElementById('list-fechamento-garcom')
    },
    balcao: {
      pendentes: document.getElementById('list-pendentes-balcao'),
      servidos: document.getElementById('list-servidos-balcao')
    },
    delivery: {
      pendentes: document.getElementById('list-pendentes-delivery'),
      servidos: document.getElementById('list-servidos-delivery'),
      fechamento: document.getElementById('list-fechamento-delivery')
    }
  };

  if (!lists.garcom.pendentes || !lists.balcao.pendentes || !lists.delivery.pendentes) return;
  
  isRenderingPedidos = true;
  const renderedCardIds = new Set();

  const counts = {
    garcom: { pendentes: 0, servidos: 0, fechamento: 0 },
    balcao: { pendentes: 0, servidos: 0 },
    delivery: { pendentes: 0, servidos: 0, fechamento: 0 }
  };

  // ORDENAÇÃO: Mais antigos primeiro, priorizando quem já pediu a conta (aguardando_fechamento ou solicitou_fechamento)
  const pedidosOrdenados = [...pedidos].sort((a, b) => {
    const isFechA = (a.status === 'aguardando_fechamento' || !!a.solicitou_fechamento);
    const isFechB = (b.status === 'aguardando_fechamento' || !!b.solicitou_fechamento);
    if (isFechA && !isFechB) return -1;
    if (!isFechA && isFechB) return 1;
    return new Date(a.created_at) - new Date(b.created_at);
  });

  try {
    for (const pedido of pedidosOrdenados) {
      const isDelivery = (pedido.garcom_id === 'DELIVERY');
      const isRetirada = isDelivery && isPedidoRetiradaLocal(pedido);
      const isBalcao = !isDelivery && isPedidoBalcao(pedido);
      const isMesa = (pedido.mesa_id !== null && pedido.mesa_id !== undefined && pedido.mesa_id !== '') && !isBalcao;
      const isFuncionario = !!pedido.is_funcionario || (pedido.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedido.mesa_numero || '');
      let funcionarioNome = extrairNomeLimpoFuncionario(pedido);

      let mesaNomeExibicao;
      if (isRetirada) {
        mesaNomeExibicao = `🛍️ RETIRADA #${pedido.id}`;
      } else if (isDelivery) {
        mesaNomeExibicao = `🛵 DELIVERY #${pedido.id}`;
      } else if (isFuncionario) {
        mesaNomeExibicao = `Funcionário: ${funcionarioNome}`;
      } else if (isBalcao) {
        mesaNomeExibicao = formatarRotuloBalcaoAdmin(pedido, { comIcone: true });
      } else if (pedido.mesa_numero) {
        const numTrim = String(pedido.mesa_numero || '').replace(/^comanda\s*mesa\s*/i, '').replace(/^comanda\s*/i, '').replace(/^mesa\s*/i, '').trim();
        mesaNomeExibicao = numTrim ? `Mesa ${numTrim}` : `Mesa ${pedido.mesa_numero}`;
      } else {
        mesaNomeExibicao = `BALCÃO #${pedido.id}`;
      }
      
      // Sincroniza o estado da taxa (preserva atualizações locais otimistas)
      if (isFuncionario) {
        pedidosStatusTaxa[pedido.id] = false;
        pedido.cobrar_taxa = false;
      } else if (pedidosStatusTaxa[pedido.id] === undefined) {
        pedidosStatusTaxa[pedido.id] = (pedido.cobrar_taxa === undefined || pedido.cobrar_taxa === null) 
          ? true 
          : (pedido.cobrar_taxa == 1 || pedido.cobrar_taxa === true);
      } else {
        pedido.cobrar_taxa = pedidosStatusTaxa[pedido.id];
      }
      const cobrarTaxaNoPedido = isFuncionario ? false : pedidosStatusTaxa[pedido.id];

      // USAR ITENS QUE JÁ VEM NO OBJETO PEDIDO (ECONOMIZA N FETCHS)
      const itens = pedido.itens || [];
      // FIX #2: itens prontos devem aparecer no card junto com pendentes (não ficavam invisíveis)
      const itensPendentes = itens.filter(i => i.status === 'pendente' || i.status === 'pronto');
      const itensProntos = itens.filter(i => i.status === 'pronto');
      const itensEntregues = itens.filter(i => i.status === 'entregue');
      
      const hasPend = (itensPendentes.length > 0 || itensProntos.length > 0);
      const statusGeral = hasPend ? 'recebido' : 'servido';
      const isAguardando = (pedido.status === 'aguardando_fechamento' || !!pedido.solicitou_fechamento);

      let minutosCronometro = null;
      let classeAlertaAtraso = '';
      const infoAtraso = calcularLimiteAtrasoPedido(pedido);

      // ALERTA DE ATRASO: Para pedidos recebidos ou mesas aguardando fechamento (pendências)
      let dataBaseCronometro = pedido.created_at;
      if (isAguardando && !isDelivery && pedido.fechamento_solicitado_em) {
        dataBaseCronometro = pedido.fechamento_solicitado_em;
      }
      if (!isFuncionario && (statusGeral === 'recebido' || (isAguardando && !isDelivery)) && dataBaseCronometro) {
        minutosCronometro = calcularMinutos(dataBaseCronometro);
        if (isAguardando) {
          if (minutosCronometro >= 5) classeAlertaAtraso = 'alerta-borda-pisca-amarela';
        } else {
          if (minutosCronometro >= infoAtraso.limite) classeAlertaAtraso = 'alerta-borda-pisca';
        }
      }

      const itensParaSoma = itens.filter(i => (i.status || '').toLowerCase() !== 'cancelado');
      const subtotal = itensParaSoma.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
      const taxaDeliveryVal = (pedido.taxa_entrega !== undefined && pedido.taxa_entrega !== null) ? parseFloat(pedido.taxa_entrega) : 3.00;
      const taxaServico = cobrarTaxaNoPedido ? (isDelivery ? taxaDeliveryVal : (subtotal * 0.10)) : 0;
      const acrescimo = parseFloat(pedido.acrescimo) || 0;
      const desconto = parseFloat(pedido.desconto) || 0;
      const pagoParcial = pedido.pago_parcial || 0;
      const totalConsumo = (subtotal + taxaServico + acrescimo - desconto);
      const totalExibicao = ((isAguardando && !isDelivery) ? (pedido.total || totalConsumo) : (totalConsumo - pagoParcial)) || 0;
      
      // INFORMAÇÕES DE PAGAMENTO (DELIVERY OU SOLICITAÇÃO DE CONTA)
      let htmlPagamento = '';
      if (pedido.forma_pagamento) {
          const fp = String(pedido.forma_pagamento).trim();
          const isDinheiro = fp.toLowerCase() === 'dinheiro';
          
          htmlPagamento = `
            <div class="info-pagamento-destaque" style="background:#fff3cd; padding:12px; border-radius:12px; margin:15px 0; font-size:1rem; border:3px solid #ffc107; box-shadow: 0 4px 6px rgba(0,0,0,0.1); color: #856404; animation: pulse-yellow 2s infinite;">
              <div style="display:flex; justify-content:space-between; align-items:center; border-bottom: 1px solid rgba(133, 100, 4, 0.2); padding-bottom: 8px; margin-bottom: 8px;">
                <strong style="color: #d35400; font-size: 1.1rem;">💰 ${isDelivery ? 'PAGAMENTO DELIVERY' : 'SOLICITAÇÃO DE CONTA'}</strong>
                <span style="background:#d35400; color:#fff; padding:4px 12px; border-radius:8px; font-size:0.85rem; font-weight:900; text-transform: uppercase;">${fp}</span>
              </div>
              <div style="line-height: 1.6;">
                <strong>Forma Escolhida:</strong> <span style="font-weight: 800;">${fp}</span><br>
                ${isDinheiro ? `<strong>Valor Recebido:</strong> R$ ${(pedido.valor_recebido || 0).toFixed(2)}<br><strong style="font-size: 1.2rem; color: #c0392b;">Troco: R$ ${(pedido.troco || 0).toFixed(2)}</strong>` : ''}
                ${(pedido.desconto > 0) ? `<br><span style="color:#e74c3c;"><strong>Desconto:</strong> - R$ ${pedido.desconto.toFixed(2)}</span>` : ''}
                ${(pedido.acrescimo > 0) ? `<br><span style="color:#27ae60;"><strong>Acréscimo:</strong> + R$ ${pedido.acrescimo.toFixed(2)}</span>` : ''}
              </div>
            </div>
            <style>
              @keyframes pulse-yellow {
                0% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0.4); }
                70% { box-shadow: 0 0 0 10px rgba(255, 193, 7, 0); }
                100% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0); }
              }
            </style>`;
      }

      const cardId = `pedido-card-${pedido.id}`;
      renderedCardIds.add(cardId);
      
      const isPronto = pedido.status === 'pronto';
      const isExpanded = expandedPedidoIds.has(String(pedido.id));
      const statusCardEfetivo = (isFuncionario && !isAguardando) ? 'servido' : statusGeral;
      let statusBadgeLabel = statusCardEfetivo === 'servido' ? 'EM ANDAMENTO' : 'PENDENTE';
      if (isDelivery) {
        if (isAguardando) statusBadgeLabel = isRetirada ? 'RETIRADO' : 'ENTREGUE';
        else if (statusGeral === 'servido') statusBadgeLabel = isRetirada ? 'PRONTO P/ RETIRADA' : 'A CAMINHO';
      }

      const newClassName = `pedido-card ${isExpanded ? '' : 'minimized'} status-${statusCardEfetivo} ${pedido.id === pedidoAtualizadoId ? 'destaque-atualizacao' : ''} ${classeAlertaAtraso} ${isAguardando ? 'alerta-fechamento' : ''} ${isPronto ? 'pedido-pronto-admin' : ''} ${isFuncionario ? 'pedido-funcionario' : ''}`;
      
      const cardInnerHTML = `
        <div class="pedido-header">
          <div>
            <h3 style="display:flex; align-items:center; gap:8px;">
              ${mesaNomeExibicao}
              ${!isFuncionario ? `
              <span class="pedido-cronometro" data-created-at="${dataBaseCronometro || ''}" style="font-size:0.8rem; background:#2c3e50; padding:2px 8px; border-radius:12px; color:#fff; ${minutosCronometro === null ? 'display:none;' : ''}">
                ⏱️ ${minutosCronometro === null ? '' : `${minutosCronometro} min`}${infoAtraso.icone && !isAguardando ? ` <small style="opacity:0.85; margin-left:3px; font-size:0.75rem;">${infoAtraso.icone} ${infoAtraso.limite}m</small>` : ''}
              </span>
              ` : ''}
            </h3>
            <span class="status-badge ${statusCardEfetivo}">${statusBadgeLabel}</span>
            <small style="display:block; margin-top:4px; opacity:0.6;">📅 ${formatarData(pedido.created_at)}</small>
            <small style="display:block; font-weight:bold; color: #34495e; margin-top:2px;">👤 Garçom: ${pedido.garcom_id || 'Admin'}</small>
          </div>
          <div style="text-align:right">
            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px;">
              <button class="btn-imprimir-parcial-rapido" data-role="btn-total" onclick="imprimirParcialMesaRapido(${pedido.id})" title="Imprimir Nota Parcial" style="background:#3498db; color:white; border-radius:8px; padding:6px 12px; font-weight:bold; font-size:0.9rem; border:none; cursor:pointer; box-shadow:0 3px 0 #2980b9;">
                🖨️ R$ ${Math.max(0, totalExibicao).toFixed(2)}
              </button>
              ${(acrescimo > 0 || desconto > 0) ? `
                <div style="font-size:0.7rem; font-weight:800; display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end;">
                  ${acrescimo > 0 ? `<span style="background:#e8f8f5; color:#27ae60; padding:1px 5px; border-radius:4px; border:1px solid #a3e4d7;">+R$ ${acrescimo.toFixed(2)}</span>` : ''}
                  ${desconto > 0 ? `<span style="background:#fde8e8; color:#e74c3c; padding:1px 5px; border-radius:4px; border:1px solid #f8b4b4;">-R$ ${desconto.toFixed(2)}</span>` : ''}
                </div>
              ` : ''}
              
              <button style="background: #34495e; color: white; border: none; padding: 6px 12px; border-radius: 8px; cursor: pointer; font-size: 0.75rem; font-weight: bold; width: 100%; display: flex; align-items: center; justify-content: center; gap: 5px; box-shadow: 0 2px 0 #2c3e50;" 
                      onclick="abrirModalEdicaoById(${pedido.id})">
                ✏️ EDITAR ITENS
              </button>

              <div class="toggle-container">
                <span style="font-size:0.7rem;">${isFuncionario ? 'TAXA ISENTA' : (isDelivery ? (isRetirada ? 'TAXA GRÁTIS' : `R$ ${taxaDeliveryVal.toFixed(2)} ENTREGA`) : '10% TAXA')}</span>
                <label class="switch" style="${pagoParcial > 0 ? 'opacity: 0.5; cursor: not-allowed;' : ''}">
                  <input type="checkbox" ${cobrarTaxaNoPedido ? 'checked' : ''} ${pagoParcial > 0 ? 'disabled' : ''} onchange="alternarTaxaPedido(${pedido.id}, this)">
                  <span class="slider"></span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <div class="pedido-itens" style="margin-top:12px;">
          ${itensPendentes.length > 0 ? `
            <div style="margin-bottom: 12px;">
              <small style="color: ${isFuncionario ? '#8e44ad' : '#e74c3c'}; font-weight: 900; text-transform: uppercase; letter-spacing: 0.5px; display:block; margin-bottom:5px;">${isFuncionario ? '💼 CONSUMO NO TURNO:' : '🔥 PARA ENTREGAR:'}</small>
              ${itensPendentes.map(item => {
                const isItemPronto = item.status === 'pronto';
                const isItemCoz = isItemParaCozinha(item);
                const isItemChur = isItemParaChurrasco(item);
                const emPrepSetor = !isItemPronto && (isItemCoz || isItemChur);
                let bordaCard = '#e74c3c';
                let bgCard = '#fff5f5';
                let badgeHtml = `<span style="font-size:0.65rem; font-weight:bold; background:#e74c3c; color:white; padding:2px 6px; border-radius:4px;">⏳ PENDENTE</span>`;

                if (isFuncionario) {
                  if (isItemPronto) {
                    bordaCard = '#27ae60';
                    bgCard = '#f0fdf4';
                    badgeHtml = `<span style="font-size:0.65rem; font-weight:bold; background:#27ae60; color:white; padding:2px 6px; border-radius:4px;">🔥 PRONTO</span>`;
                  } else if (emPrepSetor) {
                    bordaCard = '#e67e22';
                    bgCard = '#fff7ed';
                    badgeHtml = `<span style="font-size:0.65rem; font-weight:bold; background:#e67e22; color:white; padding:2px 6px; border-radius:4px;">${isItemChur ? '🍢 NA BRASA' : '🍳 PREPARANDO'}</span>`;
                  } else {
                    bordaCard = '#8e44ad';
                    bgCard = '#faf5ff';
                    badgeHtml = `<span style="font-size:0.65rem; font-weight:bold; background:#8e44ad; color:white; padding:2px 6px; border-radius:4px;">💼 CONSUMIDO</span>`;
                  }
                } else if (isItemPronto) {
                  bordaCard = '#27ae60';
                  bgCard = '#f0fdf4';
                  badgeHtml = `<span style="font-size:0.65rem; font-weight:bold; background:#27ae60; color:white; padding:2px 6px; border-radius:4px;">🔥 PRONTO</span>`;
                }

                return `
                <div class="pedido-item" style="border-left:4px solid ${bordaCard}; background:${bgCard}; border-radius:6px; padding:6px 10px; margin-bottom:5px; box-shadow:0 1px 3px rgba(0,0,0,0.05);">
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                    <strong style="font-size:0.95rem;">${item.quantidade}x ${item.nome} <span class="item-valor" data-base-valor="${(item.preco * item.quantidade).toFixed(2)}" style="font-size:0.75rem; color:#7f8c8d; font-weight:normal;">(R$ ${(item.preco * item.quantidade * (cobrarTaxaNoPedido && !isDelivery ? 1.1 : 1)).toFixed(2)})</span></strong>
                    ${badgeHtml}
                  </div>
                  ${item.observacao ? `<small style="color:#d35400; display:block; margin-top:2px; font-weight:bold;">📝 Obs: ${item.observacao}</small>` : ''}
                </div>`;
              }).join('')}
            </div>
          ` : ''}

          ${itensEntregues.length > 0 ? `
            <div style="opacity: 0.7;">
              <small style="color: #27ae60; font-weight: 900; text-transform: uppercase; letter-spacing: 0.5px; display:block; margin-bottom:5px;">${isFuncionario ? '✅ JÁ ENTREGUE:' : (isDelivery ? (isAguardando ? (isRetirada ? '✅ JÁ RETIRADO:' : '✅ JÁ ENTREGUE:') : (isRetirada ? '🛍️ PRONTO NO BALCÃO:' : '🛵 A CAMINHO:')) : (isBalcao ? '✅ NO BALCÃO:' : '✅ JÁ NA MESA:'))}</small>
              ${itensEntregues.map(item => `
                <div class="pedido-item" style="border-left:4px solid #27ae60; background:#f0fff4; border-radius:6px; padding:4px 10px; margin-bottom:4px; text-decoration: line-through;">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-size:0.85rem;">${item.quantidade}x ${item.nome} <span class="item-valor" data-base-valor="${(item.preco * item.quantidade).toFixed(2)}" style="font-size:0.7rem; color:#7f8c8d;">(R$ ${(item.preco * item.quantidade * (cobrarTaxaNoPedido && !isDelivery ? 1.1 : 1)).toFixed(2)})</span></span>
                    <span style="font-size:0.6rem; color:#27ae60; font-weight:bold; text-decoration:none !important;">✓</span>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
        
        <div class="pedido-footer">
          <div class="pedido-actions" style="width: 100%; margin-top: 8px;">
            ${isDelivery ?
              (isAguardando ?
                `<button style="background:#f1c40f; color:white; font-weight: 900; font-size:1.1rem; border:none; padding: 1.2rem; width: 100%; border-radius:12px; box-shadow:0 5px 0 #d68910; cursor:pointer;" onclick="aprovarFechamento(${pedido.id}, ${pedido.mesa_id})">${isRetirada ? '💰 FINALIZAR RETIRADA' : '💰 FINALIZAR DELIVERY'}</button>` :
                (hasPend ?
                  `<button style="background:#e74c3c; width: 100%; padding:12px; font-weight:bold; border-radius:10px; box-shadow:0 4px 0 #c0392b; border:none; color:white; cursor:pointer;" onclick="marcarPedidoEntregue(${pedido.id})">${isRetirada ? '🛍️ PRONTO P/ RETIRADA' : '🛵 ENVIAR PARA ENTREGA'}</button>` :
                  `<button style="background:#e67e22; width: 100%; padding:12px; font-weight:bold; border-radius:10px; box-shadow:0 4px 0 #d35400; border:none; color:white; cursor:pointer;" onclick="confirmarEntregaDelivery(${pedido.id})">${isRetirada ? '✅ CONFIRMAR RETIRADA' : '✅ CONFIRMAR ENTREGA'}</button>`
                )
              ) :
              (isFuncionario ?
                `<button style="background:#8e44ad; color:white; font-weight: 900; font-size:1.1rem; border:none; padding: 1.2rem; width: 100%; border-radius:12px; box-shadow:0 5px 0 #6c3483; cursor:pointer;" onclick="aprovarFechamento(${pedido.id}, ${pedido.mesa_id})">💼 FECHAR / ACERTAR DIÁRIA</button>` :
                (isAguardando ? 
                  `<button style="background:#f1c40f; color:white; font-weight: 900; font-size:1.1rem; border:none; padding: 1.2rem; width: 100%; border-radius:12px; box-shadow:0 5px 0 #d68910; cursor:pointer;" onclick="aprovarFechamento(${pedido.id}, ${pedido.mesa_id})">${isBalcao ? '💰 CONFIRMAR PAGAMENTO E FINALIZAR' : '💰 CONFIRMAR PAGAMENTO E LIBERAR'}</button>` : 
                  (hasPend ? 
                    `<button style="background:${pedido.garcom_id === 'ADMIN' ? '#e74c3c' : '#e67e22'}; width: 100%; padding:12px; font-weight:bold; border-radius:10px; box-shadow:0 4px 0 ${pedido.garcom_id === 'ADMIN' ? '#c0392b' : '#d35400'}; border:none; color:white; cursor:pointer;" onclick="marcarPedidoEntregue(${pedido.id})">🚚 ENTREGAR TUDO AGORA</button>` :
                    `<button style="background:#27ae60; width: 100%; padding:12px; font-weight:bold; border-radius:10px; box-shadow:0 4px 0 #219150; border:none; color:white; cursor:pointer;" onclick="liberarMesa(${pedido.id}, ${pedido.mesa_id}, false)">${isBalcao ? '🔓 LIBERAR BALCÃO' : '🔓 LIBERAR MESA'}</button>`
                  )
                )
              )
            }
          </div>
        </div>`;
      
      const group = isDelivery ? 'delivery' : (isMesa ? 'garcom' : 'balcao');
      let targetCol = 'pendentes';
      if (isAguardando) targetCol = 'fechamento';
      else if (isFuncionario || statusGeral === 'servido') targetCol = 'servidos';

      if (group === 'balcao' && targetCol === 'fechamento') targetCol = 'servidos';
      const targetList = (lists[group] && lists[group][targetCol]) || (lists[group] && lists[group]['servidos']) || (lists[group] && lists[group]['pendentes']);
      if (!targetList) continue;

      let card = document.getElementById(cardId);
      if (!card) {
        card = document.createElement('div');
        card.id = cardId;
        card.className = newClassName;
        card.dataset.pedidoId = pedido.id;
        card.dataset.mesa = mesaNomeExibicao;
        card.dataset.funcionario = isFuncionario ? (funcionarioNome || 'funcionario') : '';
        card.dataset.limiteAtraso = infoAtraso.limite;
        card.dataset.setorAtraso = infoAtraso.label;
        card.dataset.setorIcone = infoAtraso.icone || '';
        card.addEventListener('click', (e) => {
          if (e.target.closest('button') || e.target.closest('input') || e.target.closest('select') || e.target.closest('label') || e.target.closest('.slider')) return;
          if (pedidosCanceladosRecentemente.has(Number(pedido.id))) return;
          abrirModalOpcoes(pedido.id);
        });
        card.innerHTML = cardInnerHTML;
        if (targetList.querySelector('div[style*="opacity: 0.3"]')) targetList.innerHTML = '';
        targetList.appendChild(card);
      } else {
        if (card.className !== newClassName) card.className = newClassName;
        if (card.dataset.mesa !== mesaNomeExibicao) card.dataset.mesa = mesaNomeExibicao;
        const funcVal = isFuncionario ? (funcionarioNome || 'funcionario') : '';
        if (card.dataset.funcionario !== funcVal) card.dataset.funcionario = funcVal;
        if (card.dataset.limiteAtraso !== String(infoAtraso.limite)) card.dataset.limiteAtraso = infoAtraso.limite;
        if (card.dataset.setorAtraso !== infoAtraso.label) card.dataset.setorAtraso = infoAtraso.label;
        if (card.dataset.setorIcone !== (infoAtraso.icone || '')) card.dataset.setorIcone = infoAtraso.icone || '';
        const currentSig = card.getAttribute('data-content-signature');
        const newSig = `${newClassName}_${mesaNomeExibicao}_${isFuncionario}_${funcionarioNome}_${itens.length}_${itensPendentes.length}_${itensProntos.length}_${itensEntregues.length}_${totalExibicao}_${pedido.status}_${pedido.forma_pagamento}_${minutosCronometro}_${infoAtraso.limite}_${acrescimo}_${desconto}`;
        if (currentSig !== newSig) {
          card.innerHTML = cardInnerHTML;
          card.setAttribute('data-content-signature', newSig);
        }
        if (card.parentNode !== targetList) {
          if (targetList.querySelector('div[style*="opacity: 0.3"]')) targetList.innerHTML = '';
          targetList.appendChild(card);
        }
      }
      counts[group][targetCol]++;
    }

    // --- MESAS E COMANDAS DE BALCÃO OCUPADAS AGUARDANDO CLIENTE ---
    const mesasAguardando = (mesasPainel || []).filter(m => m.status === 'ocupada' && !m.pedido_id);
    for (const m of mesasAguardando) {
      const cardId = `mesa-virtual-card-${m.id}`;
      renderedCardIds.add(cardId);
      
      let card = document.getElementById(cardId);
      const minutosEspera = m.codigo_criado_at ? calcularMinutos(m.codigo_criado_at) : 0;
      const isMesaFunc = !!m.is_funcionario || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '');
      const isMesaBalcao = !isMesaFunc && ((m.tipo === 'balcao') || isPedidoBalcao(m));
      const funcNome = extrairNomeLimpoFuncionario(m);
      const numLimpoBalcao = String(m.numero || '').replace(/^comanda\s*balc[aã]o\s*/i, '').replace(/^balc[aã]o\s*/i, '').trim();
      const labelMesaAguardando = isMesaFunc
        ? `Funcionário: ${funcNome}`
        : (isMesaBalcao ? (numLimpoBalcao ? `🏪 Balcão ${numLimpoBalcao}` : '🏪 Balcão') : `📱 Mesa ${m.numero}`);
      const newClassName = `pedido-card minimized ${isMesaFunc ? 'status-servido pedido-funcionario' : 'status-recebido'}`;
      const cardStyleText = isMesaFunc 
        ? `border-left: 8px solid #8e44ad !important; background: linear-gradient(135deg, #ffffff 0%, #fbf9fd 100%); cursor: pointer;` 
        : (isMesaBalcao
            ? `border-left: 6px solid #27ae60; background: #f0fdf4; cursor: pointer;`
            : `border-left: 6px solid #3498db; background: #f0f7fc; cursor: pointer;`);
      
      const badgeColor = isMesaFunc ? '#8e44ad' : (isMesaBalcao ? '#27ae60' : '#3498db');
      const boxBg = isMesaFunc ? '#f4ecf7' : (isMesaBalcao ? '#dcfce7' : '#d6eaf8');
      const boxText = isMesaFunc ? '#6c3483' : (isMesaBalcao ? '#166534' : '#2980b9');
      const cardInnerHTML = `
        <div class="pedido-header">
          <div>
            <h3 style="display:flex; align-items:center; gap:8px;">
              ${labelMesaAguardando}
              ${!isMesaFunc ? `
              <span class="pedido-cronometro" data-created-at="${m.codigo_criado_at || ''}" style="font-size:0.8rem; background:#2c3e50; padding:2px 8px; border-radius:12px; color:#fff;">
                ⏱️ ${minutosEspera} min
              </span>
              ` : ''}
            </h3>
            <span class="status-badge" style="background:${badgeColor}; color:white;">${isMesaFunc ? 'FUNCIONÁRIO' : (isMesaBalcao ? '🏪 BALCÃO AGUARDANDO' : '📱 AGUARDANDO CLIENTE')}</span>
            <small style="display:block; margin-top:4px; opacity:0.6;">📅 Código ativo — aguardando pedido</small>
            <small style="display:block; font-weight:bold; color: #34495e; margin-top:2px;">👤 Garçom: ${m.garcom_id || 'Autônomo'}</small>
          </div>
          <div style="text-align:right">
            <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px;">
              <div style="background:${boxBg}; color:${boxText}; border-radius:8px; padding:6px 12px; font-weight:900; font-size:0.95rem; border:1px dashed ${badgeColor};">
                🔑 ${m.codigo_acesso || '----'}
              </div>
            </div>
          </div>
        </div>
        <div class="pedido-itens" style="margin-top:12px;">
          <div style="border-left:4px solid ${badgeColor}; background:${boxBg}; border-radius:6px; padding:10px 12px; font-size:0.9rem; color:${boxText}; font-style:italic;">
            ${isMesaFunc ? 'Comanda de consumo interno aberta para colaborador.' : 'O cliente está navegando no cardápio. O pedido aparecerá aqui automaticamente quando enviado.'}
          </div>
        </div>

        <div class="pedido-footer">
          <div class="pedido-actions" style="width: 100%; margin-top: 8px;">
            <button style="background:${badgeColor}; width: 100%; padding:12px; font-weight:bold; border-radius:10px; box-shadow:0 4px 0 ${boxText}; border:none; color:white; cursor:pointer;" onclick="event.stopPropagation(); abrirModalMesaAguardando(${m.id})">
              ${isMesaBalcao ? '🏪 VER DETALHES DO BALCÃO' : '📱 VER DETALHES DA MESA'}
            </button>
          </div>
        </div>
      `;

      const group = isMesaBalcao ? 'balcao' : 'garcom';
      const targetCol = isMesaFunc ? 'servidos' : 'pendentes';
      const targetList = lists[group][targetCol];

      if (targetList) {
        if (!card) {
          card = document.createElement('div');
          card.id = cardId;
          card.className = newClassName;
          card.setAttribute('style', cardStyleText);
          card.dataset.mesa = labelMesaAguardando;
          card.dataset.funcionario = isMesaFunc ? (funcNome || 'funcionario') : '';
          card.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            abrirModalMesaAguardando(m.id);
          });
          card.innerHTML = cardInnerHTML;
          if (targetList.querySelector('div[style*="opacity: 0.3"]')) targetList.innerHTML = '';
          targetList.appendChild(card);
        } else {
          if (card.className !== newClassName) card.className = newClassName;
          card.setAttribute('style', cardStyleText);
          if (card.dataset.mesa !== labelMesaAguardando) card.dataset.mesa = labelMesaAguardando;
          const mesaFuncVal = isMesaFunc ? (funcNome || 'funcionario') : '';
          if (card.dataset.funcionario !== mesaFuncVal) card.dataset.funcionario = mesaFuncVal;
          const currentSig = card.getAttribute('data-content-signature');
          const newSig = `virtual_${minutosEspera}_${m.codigo_acesso}_${m.garcom_id}_${isMesaFunc}_${isMesaBalcao}_${funcNome}`;
          if (currentSig !== newSig) {
            card.innerHTML = cardInnerHTML;
            card.setAttribute('data-content-signature', newSig);
          }
          if (card.parentNode !== targetList) {
            if (targetList.querySelector('div[style*="opacity: 0.3"]')) targetList.innerHTML = '';
            targetList.appendChild(card);
          }
        }
        counts[group][targetCol]++;
      }
    }

    // Remove cards órfãos (pedidos finalizados ou mesas liberadas) de todas as listas
    Object.values(lists).forEach(group => {
      Object.values(group).forEach(list => {
        Array.from(list.children).forEach(child => {
          if (child.id && !renderedCardIds.has(child.id)) {
            child.remove();
          }
        });
      });
    });

    // Atualiza contadores dos títulos das colunas
    Object.keys(counts).forEach(group => {
      Object.keys(counts[group]).forEach(col => {
        const badge = document.getElementById(`count-${col}-${group}`);
        if (badge) badge.textContent = counts[group][col];
      });
    });

    // Atualiza contadores das sub-tabs
    const bGarcom = document.getElementById('badge-sub-garcom');
    const bBalcao = document.getElementById('badge-sub-balcao');
    const bDelivery = document.getElementById('badge-sub-delivery');
    if (bGarcom) bGarcom.textContent = counts.garcom.pendentes + counts.garcom.servidos + counts.garcom.fechamento;
    if (bBalcao) bBalcao.textContent = counts.balcao.pendentes + counts.balcao.servidos;
    if (bDelivery) bDelivery.textContent = counts.delivery.pendentes + counts.delivery.servidos + counts.delivery.fechamento;

    // Estados vazios por coluna se necessário
    const checkEmpty = (group, col, icon, text) => {
      if (counts[group][col] === 0) {
        lists[group][col].innerHTML = `
          <div style="text-align:center; padding: 20px; opacity: 0.3; font-size: 0.8rem;">
            <div style="font-size: 2rem;">${icon}</div>
            <div>${text}</div>
          </div>
        `;
      }
    };

    checkEmpty('garcom', 'pendentes', '🔥', 'Sem pedidos pendentes');
    checkEmpty('garcom', 'servidos', '🍽️', 'Ninguém consumindo');
    checkEmpty('garcom', 'fechamento', '💰', 'Sem fechamentos');
    checkEmpty('balcao', 'pendentes', '🔥', 'Sem pedidos pendentes');
    checkEmpty('balcao', 'servidos', '🍽️', 'Ninguém consumindo');
    checkEmpty('delivery', 'pendentes', '🔥', 'Sem pedidos pendentes');
    checkEmpty('delivery', 'servidos', '🛵', 'Nada a caminho');
    checkEmpty('delivery', 'fechamento', '✅', 'Sem entregues');

    // RE-APLICA OS FILTROS APÓS RENDERIZAR TUDO
    aplicarFiltrosVisuais();

    // CHECA PEDIDOS ATRASADOS PARA PISCAR ABAS INATIVAS
    verificarAlertasSubTabs();

  } catch (e) { console.error('Erro ao renderizar pedidos:', e); }
  
  isRenderingPedidos = false;
  if (pedidoAtualizadoId) setTimeout(() => { pedidoAtualizadoId = null; }, 5000);
}

function verificarAlertasSubTabs() {
  // Limpa classes anteriores dos botões inativos
  document.querySelectorAll('.sub-tab-btn').forEach(btn => {
    if (!btn.classList.contains('active')) {
      btn.classList.remove('tab-pisca-atrasado');
      btn.style.border = 'none';
    }
  });

  let atrasoGarcom = false;
  let atrasoBalcao = false;
  let atrasoDelivery = false;

  (pedidos || []).forEach(pedido => {
    if (!pedido) return;

    // 1. Ignora pedidos de funcionários/colaboradores (permanecem abertos o turno todo)
    const isFuncionario = !!pedido.is_funcionario || (pedido.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedido.mesa_numero || '');
    if (isFuncionario) return;

    // 2. Ignora pedidos já entregues ou cancelados
    if (pedido.status === 'entregue' || pedido.status === 'cancelado') return;

    const isDelivery = (pedido.garcom_id === 'DELIVERY');
    const isBalcao = !isDelivery && isPedidoBalcao(pedido);
    const isMesa = (pedido.mesa_id !== null && pedido.mesa_id !== undefined && pedido.mesa_id !== '') && !isBalcao;
    const group = isDelivery ? 'delivery' : (isMesa ? 'garcom' : 'balcao');

    // 3. Apenas pedidos que realmente possuem itens para preparar ou entregar (pendente ou pronto)
    const itens = Array.isArray(pedido.itens) ? pedido.itens : [];
    const hasPend = itens.some(i => {
      const st = String(i.status || 'pendente').toLowerCase();
      return st === 'pendente' || st === 'pronto';
    });

    // Se todos os itens já foram servidos, não é atraso de preparo
    if (!hasPend) return;

    const dataBase = pedido.created_at;
    if (!dataBase) return;

    // 4. Usa a função oficial calcularMinutos() com fuso e relógio sincronizados com o servidor
    const diffMinutes = typeof calcularMinutos === 'function' ? calcularMinutos(dataBase) : 0;
    const info = calcularLimiteAtrasoPedido(pedido);

    if (diffMinutes >= info.limite) {
      if (group === 'garcom') atrasoGarcom = true;
      else if (group === 'balcao') atrasoBalcao = true;
      else if (group === 'delivery') atrasoDelivery = true;
    }
  });

  // Se houver atraso real de preparo na aba e ela não for a aba ativa
  if (atrasoGarcom && subAbaAtiva !== 'garcom') {
    const btn = document.getElementById('tab-sub-garcom');
    if (btn) btn.classList.add('tab-pisca-atrasado');
  }
  if (atrasoBalcao && subAbaAtiva !== 'balcao') {
    const btn = document.getElementById('tab-sub-balcao');
    if (btn) btn.classList.add('tab-pisca-atrasado');
  }
  if (atrasoDelivery && subAbaAtiva !== 'delivery') {
    const btn = document.getElementById('tab-sub-delivery');
    if (btn) btn.classList.add('tab-pisca-atrasado');
  }
}

async function atualizarPessoasPedido(id, numPessoas) {
  const n = parseInt(numPessoas) || 1;
  try {
    const res = await fetch(`/api/pedidos/${id}/pessoas`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ num_pessoas: n })
    });
    
    if (res.ok) {
      mostrarToast(`👥 Mesa ${id}: Divisão para ${n} pessoas salva.`);
      // Atualiza o dado local para refletir no subtotal sem precisar de reload completo
      const pedido = pedidos.find(p => p.id === id);
      if (pedido) pedido.num_pessoas = n;
      
      // Pequeno delay para o usuário ver a mudança e então recarrega para atualizar os cálculos
      setTimeout(() => carregarPedidos(), 500);
    }
  } catch (e) {
    console.error("Erro ao atualizar pessoas:", e);
  }
}

let taxaDebounceTimers = {};

async function alternarTaxaPedido(id, checkboxEl) {
  const novoEstado = checkboxEl ? checkboxEl.checked : !pedidosStatusTaxa[id];
  
  // 1. Atualização otimista imediata na memória local (0ms de atraso visual, nunca trava o clique)
  pedidosStatusTaxa[id] = novoEstado;
  const pedidoRef = pedidos.find(p => p.id === id);
  if (pedidoRef) pedidoRef.cobrar_taxa = novoEstado;

  // 2. Atualiza imediatamente o indicador "ATIVO AGORA" e os cards na tela
  atualizarIndicadoresTopo();
  renderizarCardsMesas();

  // 3. Atualiza os componentes do modal de opções se estiver aberto
  const modalOpcoes = document.getElementById('modal-opcoes-mesa');
  if (modalOpcoes && modalOpcoes.style.display !== 'none' && modalOpcoes.dataset.pedidoId == id) {
    if (typeof abrirModalOpcoes === 'function') {
      abrirModalOpcoes(id);
    }
  }

  // 4. Debounce de 250ms: se clicar várias vezes rápido, apenas o estado final é enviado ao servidor
  if (taxaDebounceTimers[id]) {
    clearTimeout(taxaDebounceTimers[id]);
  }

  taxaDebounceTimers[id] = setTimeout(async () => {
    try {
      const estadoFinal = pedidosStatusTaxa[id];
      const res = await fetch(`/api/pedidos/${id}/taxa`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cobrar_taxa: estadoFinal }),
        showLoading: false
      });
      
      if (res.ok) {
        await carregarPedidos();
      }
    } catch (e) {
      console.error("Erro ao sincronizar taxa com o servidor:", e);
    } finally {
      delete taxaDebounceTimers[id];
    }
  }, 250);
}

// Bloco de funções duplicadas removido. Usando definições em L1530+

// Funções de edição de itens consolidadas na parte inferior do arquivo (L1530+)

function alternarSelecaoItem(index) {
  itensEmEdicao[index].selecionado = !itensEmEdicao[index].selecionado;
}

function selecionarTodosItens(selecionar) {
  itensEmEdicao.forEach(i => i.selecionado = selecionar);
  renderizarItensEdicao();
}

async function removerItensSelecionados() {
  const selecionados = itensEmEdicao.filter(i => i.selecionado);
  if (selecionados.length === 0) return await mostrarAlerta("Selecione pelo menos um item!", "Aviso", "⚠️");
  
  if (await mostrarConfirmacao(`Deseja remover os ${selecionados.length} itens selecionados?`, "Remover Itens", "Confirmar", "Cancelar", "🗑️")) {
    itensEmEdicao = itensEmEdicao.filter(i => !i.selecionado);
    renderizarItensEdicao();
    mostrarToast("✅ Itens selecionados removidos!");
  }
}

// Funções de edição de itens consolidadas na parte inferior do arquivo

async function excluirPedido(id) {
  if (await mostrarConfirmacao("⚠️ EXCLUIR PERMANENTEMENTE?\n\nIsso removerá o pedido do banco de dados e do histórico. Esta ação não pode ser desfeita.", "Excluir Registro", "Confirmar", "Cancelar", "🗑️")) {
    const res = await fetch(`/api/pedidos/${id}`, { 
      method: 'DELETE',
      showLoadingTitle: "Excluindo Pedido...",
      showLoadingMsg: "Removendo o pedido permanentemente do banco de dados..."
    });
    if (res.ok) {
      mostrarToast("🗑️ Pedido excluído!");
      if (abaAtiva === 'ativos') carregarPedidos();
      else carregarHistorico();
    }
  }
}

async function atualizarStatus(id, status) {
  const pedido = pedidos.find(p => p.id == id);
  const isDelivery = pedido && pedido.garcom_id === 'DELIVERY';
  const isMesa = pedido && (pedido.mesa_id !== null && pedido.mesa_id !== undefined && pedido.mesa_id !== '') && (pedido.mesa_tipo !== 'balcao');
  const isBalcao = pedido && !isDelivery && ((pedido.mesa_tipo === 'balcao') || (pedido.garcom_id === 'ADMIN' && !isMesa) || !pedido.mesa_numero || String(pedido.mesa_numero).toUpperCase().includes('BALC'));

  if (status === 'cancelado') {
    const confirmPrompt = isDelivery 
      ? "Deseja realmente CANCELAR este pedido Delivery?"
      : (isBalcao 
          ? "Deseja realmente CANCELAR este pedido de Balcão? O balcão será liberado."
          : "Deseja realmente CANCELAR este pedido? A mesa será liberada.");
    if (!await mostrarConfirmacao(confirmPrompt, isBalcao ? "Cancelar Pedido Balcão" : "Cancelar Pedido", "Confirmar", "Cancelar", "🗑️")) return;
    window.ultimoCancelamentoComToastLocalId = id;
    setTimeout(() => { if (String(window.ultimoCancelamentoComToastLocalId) === String(id)) window.ultimoCancelamentoComToastLocalId = null; }, 10000);
    pedidosCanceladosRecentemente.add(Number(id));
    setTimeout(() => pedidosCanceladosRecentemente.delete(Number(id)), 20000);
    fecharModalOpcoes();
    if (typeof fecharModalFechamentoAdmin === 'function') fecharModalFechamentoAdmin(true);
    if (typeof fecharModal === 'function') fecharModal(true);
  }
  
  const isCancel = status === 'cancelado';
  const res = await fetch(`/api/pedidos/${id}/status`, { 
    method: 'PUT', 
    headers: { 'Content-Type': 'application/json' }, 
    body: JSON.stringify({ status }),
    showLoadingTitle: isCancel ? (isDelivery ? "Cancelando Delivery..." : (isBalcao ? "Cancelando Balcão..." : "Cancelando Pedido...")) : "Atualizando Status...",
    showLoadingMsg: isCancel 
      ? (isDelivery ? "Processando o cancelamento do delivery, aguarde por favor..." : (isBalcao ? "Cancelando o pedido e liberando o balcão, aguarde por favor..." : "Processando o cancelamento do pedido e liberando a mesa..."))
      : "Processando atualização de status do pedido..."
  });

  if (res.ok) {
    if (isCancel) {
      const pedCancRef = pedido || { id, mesa_numero: isDelivery ? `DELIVERY #${id}` : (isBalcao ? 'Balcão' : null), mesa_tipo: isBalcao ? 'balcao' : null, garcom_id: isDelivery ? 'DELIVERY' : null };
      const labelCanc = formatarLocalPedidoParaNotificacao(pedCancRef, id);
      const infoCancLocal = montarDadosNotificacaoCancelamento({ pedido_id: id }, labelCanc, pedido);
      mostrarToast(infoCancLocal.toastMsg);
    } else {
      mostrarToast("Atualizado!");
    }
    carregarPedidos();
  } else {
    if (isCancel && String(window.ultimoCancelamentoComToastLocalId) === String(id)) window.ultimoCancelamentoComToastLocalId = null;
    const err = await res.json();
    const msg = err.error || "Erro ao atualizar status";
    if (msg.includes("⚠️")) {
      await mostrarAlerta(msg, "Aviso", "⚠️");
    } else {
      await mostrarAlerta("Erro: " + msg, "Erro", "❌");
    }
  }
}

async function confirmarEntregaDelivery(id) {
  const pedido = pedidos.find(p => p.id == id);
  const isRetirada = pedido && isPedidoRetiradaLocal(pedido);
  const promptMsg = isRetirada ? "Confirmar que o cliente RETIROU o pedido no balcão?" : "Confirmar que o pedido foi ENTREGUE pelo motoboy?";
  const confirmBtn = isRetirada ? "Sim, Retirado" : "Sim, Entregue";
  const icon = isRetirada ? "🛍️" : "🛵";

  if (await mostrarConfirmacao(promptMsg, isRetirada ? "Confirmação de Retirada" : "Confirmação de Entrega", confirmBtn, "Não", icon)) {
    window.adminMarcandoEntregaDeliveryId = id;
    setTimeout(() => { if (String(window.adminMarcandoEntregaDeliveryId) === String(id)) window.adminMarcandoEntregaDeliveryId = null; }, 7000);
    try {
      // Move para aguardando_fechamento, que no Delivery/Retirada indica que o produto já está com o cliente
      const res = await fetch(`/api/pedidos/${id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'aguardando_fechamento' })
      });
      if (res.ok) {
        const labelDeliv = isRetirada ? `Retirada #${id}` : `DELIVERY #${id}`;
        const infoEntregaDeliv = montarDadosNotificacaoEntregaDeliveryRetirada({}, labelDeliv, isRetirada, pedido, false);
        mostrarToast(infoEntregaDeliv.toastMsg);
        adicionarNotificacao(infoEntregaDeliv.sinoTitulo, infoEntregaDeliv.sinoDesc, infoEntregaDeliv.sinoIcone);
        carregarPedidos();
      } else {
        if (String(window.adminMarcandoEntregaDeliveryId) === String(id)) window.adminMarcandoEntregaDeliveryId = null;
      }
    } catch (e) {
      if (String(window.adminMarcandoEntregaDeliveryId) === String(id)) window.adminMarcandoEntregaDeliveryId = null;
      console.error("Erro ao confirmar entrega:", e);
      mostrarAlerta("Erro ao confirmar entrega.");
    }
  }
}

function mostrarModalOpcoesEntregaAdmin(pedido, emPreparo, prontosOuForaCozinha, isDelivery) {
  return new Promise((resolve) => {
    let modalEl = document.getElementById('modal-opcao-entrega-admin');
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'modal-opcao-entrega-admin';
      modalEl.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px); z-index: 999999; display: flex; align-items: center; justify-content: center; padding: 15px;';
      document.body.appendChild(modalEl);
    }

    const listaHtml = emPreparo.map(i => `<div style="font-weight: 600; color: #334155; margin-bottom: 2px;">• ${i.quantidade}x ${i.nome}</div>`).join('');
    const temOutros = prontosOuForaCozinha.length > 0;

    modalEl.innerHTML = `
      <div style="background: white; border-radius: 16px; max-width: 440px; width: 100%; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.2), 0 10px 10px -5px rgba(0,0,0,0.04); overflow: hidden; animation: popInModal 0.25s ease-out;">
        <!-- CABEÇALHO COM BOTAO X DISCRETO -->
        <div style="display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid #f1f5f9; background: #fff;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 1.3rem;">🚚</span>
            <h3 style="margin: 0; font-size: 1.05rem; font-weight: 800; color: #1e293b;">Itens em Preparo</h3>
          </div>
          <span id="close-modal-opcao-admin" style="font-size: 1.5rem; font-weight: bold; color: #000; cursor: pointer; line-height: 1; padding: 2px 6px; border-radius: 4px; user-select: none;">&times;</span>
        </div>

        <!-- CORPO DO MODAL -->
        <div style="padding: 18px; text-align: left;">
          <p style="margin: 0 0 10px 0; font-size: 0.9rem; color: #475569; line-height: 1.4;">
            Existem <strong>${emPreparo.length} item(ns)</strong> aguardando finalização da Cozinha ou Churrasqueiro:
          </p>
          <div style="background: #fff5f5; border: 1px solid #fed7d7; border-radius: 10px; padding: 10px 12px; font-size: 0.85rem; max-height: 120px; overflow-y: auto; margin-bottom: 16px;">
            ${listaHtml}
          </div>
          <p style="margin: 0; font-size: 0.82rem; color: #64748b; text-align: center;">
            Escolha uma ação como Administrador:
          </p>
        </div>

        <!-- RODAPÉ COM 2 BOTÕES APENAS -->
        <div style="padding: 0 18px 18px 18px; display: flex; flex-direction: column; gap: 10px;">
          ${temOutros ? `
            <button id="btn-entregar-parcial-admin" style="width: 100%; padding: 12px; border-radius: 10px; border: none; background: #27ae60; color: white; font-weight: 800; font-size: 0.9rem; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 4px rgba(39,174,96,0.2);">
              <span>🚚</span> Entregar Apenas Prontos / Bebidas
            </button>
          ` : ''}
          <button id="btn-forcar-admin" style="width: 100%; padding: 12px; border-radius: 10px; border: none; background: #e67e22; color: white; font-weight: 800; font-size: 0.9rem; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 4px rgba(230,126,34,0.2);">
            <span>⚡</span> Forçar Entrega de Tudo (Admin)
          </button>
        </div>
      </div>
    `;

    modalEl.style.display = 'flex';

    const fechar = (opcao) => {
      modalEl.style.display = 'none';
      resolve(opcao);
    };

    const btnX = document.getElementById('close-modal-opcao-admin');
    if (btnX) btnX.onclick = () => fechar('cancelar');

    const btnParcial = document.getElementById('btn-entregar-parcial-admin');
    if (btnParcial) btnParcial.onclick = () => fechar('parcial');

    const btnForcar = document.getElementById('btn-forcar-admin');
    if (btnForcar) btnForcar.onclick = () => fechar('forcar');

    modalEl.onclick = (e) => {
      if (e.target === modalEl) fechar('cancelar');
    };
  });
}

async function marcarPedidoEntregue(id) {
  try {
    const pedido = pedidos.find(p => p.id == id);
    const isDelivery = pedido && pedido.garcom_id === 'DELIVERY';

    const resItens = await fetch(`/api/pedidos/${id}/itens`);
    const itens = await resItens.json();

    // VERIFICAÇÃO DE SEGURANÇA: Se todos os itens do pedido já tiverem sido entregues pelo garçom
    const todosEntregues = Array.isArray(itens) && itens.length > 0 && itens.every(i => i.status === 'entregue' || i.status === 'cancelado');
    if (todosEntregues) {
      await mostrarAlerta(`
        <div style="text-align: center;">
          <div style="font-size: 3rem; margin-bottom: 0.5rem;">🍽️</div>
          <p style="font-weight: bold; color: #27ae60; font-size: 1.2rem; margin-bottom: 10px;">PEDIDO JÁ ENTREGUE!</p>
          <p style="color: #2c3e50; margin-bottom: 15px;">Este pedido já foi entregue pelo garçom no aplicativo.</p>
          <p style="font-size: 0.85rem; color: #64748b;">O painel admin será atualizado com o status correto.</p>
        </div>
      `, "Pedido Já Entregue pelo Garçom", "🍽️");
      
      const modalEdit = document.getElementById('modal-editar-pedido');
      if (modalEdit && modalEdit.style.display !== 'none' && modalEdit.style.display !== '') {
        fecharModal(true);
      }
      carregarPedidos();
      return;
    }

    // Itens que ainda estão em produção (Pendente + Cozinha/Churrasco)
    const emPreparo = itens.filter(i => i.status === 'pendente' && (isItemParaCozinha(i) || isItemParaChurrasco(i)));
    // Itens que podem ser entregues agora (Prontos ou Bebidas/outros pendentes)
    const prontosOuForaCozinha = itens.filter(i => i.status === 'pronto' || (i.status === 'pendente' && !isItemParaCozinha(i) && !isItemParaChurrasco(i)));

    // CASO 1: Existem itens na cozinha/churrasqueira sendo feitos
    if (emPreparo.length > 0) {
      const opcao = await mostrarModalOpcoesEntregaAdmin(pedido, emPreparo, prontosOuForaCozinha, isDelivery);
      
      if (opcao === 'parcial') {
        window.ultimoPedidoServidoPeloAdmin = id;
        setTimeout(() => { window.ultimoPedidoServidoPeloAdmin = null; }, 7000);
        const res = await fetch(`/api/pedidos/${id}/marcar-entregue`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apenasProntos: true }),
          showLoadingTitle: isDelivery ? "Despachando Delivery..." : "Confirmando Entrega...",
          showLoadingMsg: "Registrando a entrega dos itens prontos, aguarde por favor..."
        });

        if (res.ok) {
          mostrarToast(obterMensagemToastEntregaAdmin(pedido, 'parcial', prontosOuForaCozinha));
          carregarPedidos();
        }
      } else if (opcao === 'forcar') {
        window.ultimoPedidoServidoPeloAdmin = id;
        setTimeout(() => { window.ultimoPedidoServidoPeloAdmin = null; }, 7000);
        const res = await fetch(`/api/pedidos/${id}/marcar-entregue`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apenasProntos: false, forcarAdmin: true }),
          showLoadingTitle: isDelivery ? "Despachando Delivery..." : "Confirmando Entrega...",
          showLoadingMsg: "Forçando confirmação de entrega como Admin, aguarde por favor..."
        });

        if (res.ok) {
          const itensForcados = itens.filter(i => i.status !== 'entregue' && i.status !== 'cancelado');
          mostrarToast(obterMensagemToastEntregaAdmin(pedido, 'forcar', itensForcados.length > 0 ? itensForcados : itens));
          carregarPedidos();
        } else {
          const errData = await res.json().catch(() => ({}));
          mostrarAlerta(errData.mensagem || "Erro ao entregar pedido", "Erro", "❌");
        }
      }
      return;
    }

    // CASO 2: Não há nada na cozinha em preparo, mas pode haver itens 'prontos' ou 'bebidas'
    const isRetirada = isDelivery && isPedidoRetiradaLocal(pedido);
    const confirmPrompt = isDelivery 
      ? (isRetirada ? "Confirmar que este pedido está PRONTO para o cliente retirar no balcão?" : "Confirmar o envio deste pedido para entrega com o motoboy?") 
      : "Confirmar a entrega de todos os itens deste pedido?";
    const titlePrompt = isDelivery ? (isRetirada ? "Pronto p/ Retirada" : "Enviar para Entrega") : "Entregar Tudo";
    const iconPrompt = isRetirada ? "🛍️" : "🚚";

    if (await mostrarConfirmacao(confirmPrompt, titlePrompt, "Confirmar", "Cancelar", iconPrompt)) {
      window.ultimoPedidoServidoPeloAdmin = id;
      setTimeout(() => { window.ultimoPedidoServidoPeloAdmin = null; }, 7000);
      const res = await fetch(`/api/pedidos/${id}/marcar-entregue`, { 
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apenasProntos: false }),
        showLoadingTitle: isDelivery ? (isRetirada ? "Avisando Retirada..." : "Despachando Delivery...") : "Confirmando Entrega...",
        showLoadingMsg: isDelivery ? (isRetirada ? "Atualizando status para pronto p/ retirada no balcão..." : "Registrando que o pedido saiu para entrega com o motoboy, aguarde por favor...") : "Registrando a entrega dos itens e atualizando o consumo, aguarde por favor..."
      });
      if (res.ok) {
        const itensEntreguesTotal = itens.filter(i => i.status !== 'entregue' && i.status !== 'cancelado');
        mostrarToast(obterMensagemToastEntregaAdmin(pedido, 'total', itensEntreguesTotal.length > 0 ? itensEntreguesTotal : itens));
        carregarPedidos();
      } else {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 409 || (errData && (errData.error === 'JA_ENTREGUE' || errData.mensagem?.includes('entregue')))) {
          await mostrarAlerta(`
            <div style="text-align: center;">
              <div style="font-size: 3rem; margin-bottom: 0.5rem;">🍽️</div>
              <p style="font-weight: bold; color: #27ae60; font-size: 1.2rem; margin-bottom: 10px;">PEDIDO JÁ ENTREGUE!</p>
              <p style="color: #2c3e50; margin-bottom: 15px;">Este pedido já foi entregue pelo garçom no aplicativo.</p>
              <p style="font-size: 0.85rem; color: #64748b;">O painel admin será atualizado com o status correto.</p>
            </div>
          `, "Pedido Já Entregue pelo Garçom", "🍽️");
          
          const modalEdit = document.getElementById('modal-editar-pedido');
          if (modalEdit && modalEdit.style.display !== 'none' && modalEdit.style.display !== '') {
            fecharModal(true);
          }
          carregarPedidos();
        }
      }
    }
  } catch (e) {
    console.error("Erro ao marcar entregue:", e);
    await mostrarAlerta("Erro ao processar entrega.", "Erro", "❌");
  }
}

async function liberarMesa(idPedido, idMesa, temPendentes = false) {
  const pedidoObj = (Array.isArray(pedidos) ? pedidos.find(p => p.id === idPedido) : null);
  const isDelivery = pedidoObj && pedidoObj.garcom_id === 'DELIVERY';
  const isBalcao = isPedidoBalcao(pedidoObj);
  const nomeIdentificacao = pedidoObj ? (typeof formatarNomeMesaHistorico === 'function' ? formatarNomeMesaHistorico(pedidoObj) : (pedidoObj.mesa_numero ? 'Mesa ' + pedidoObj.mesa_numero : (isBalcao ? 'Balcão' : 'Mesa'))) : (isBalcao ? 'Balcão' : 'Mesa');

  const tituloModal = isBalcao ? "Liberar Balcão" : `Liberar ${nomeIdentificacao}`;
  let msg = isBalcao ? "Liberar balcão agora?" : `Liberar ${nomeIdentificacao} agora?`;
  if (temPendentes) {
    msg = isBalcao
      ? "⚠️ ATENÇÃO: Este pedido de Balcão possui itens PENDENTES de entrega! Tem certeza que deseja LIBERAR e encerrar o pedido sem entregar tudo?"
      : `⚠️ ATENÇÃO: ${nomeIdentificacao} possui itens PENDENTES de entrega! Tem certeza que deseja LIBERAR e encerrar o pedido sem entregar tudo?`;
  }
  if (await mostrarConfirmacao(msg, tituloModal, "Confirmar", "Cancelar", "🔓")) {
    // Agora chama o modal de fechamento para conferência antes de liberar
    aprovarFechamento(idPedido, idMesa);
  }
}

async function irParaEdicaoDestePedido() {
  if (!pedidoParaFecharAdmin) return;
  const idPedido = pedidoParaFecharAdmin.id;

  // NOVA LÓGICA: Se estiver na aba de lançamento, "devolve" os itens para o carrinho principal
  if (abaAtiva === 'lancar') {
    try {
      const resItens = await fetch(`/api/pedidos/${idPedido}/itens`);
      const itens = await resItens.json();
      
      // 1. Coloca os itens de volta no carrinho de lançamento (com observações)
      carrinhoLancar = itens.map(i => ({
        menu_id: i.menu_id,
        nome: i.nome,
        preco: i.preco,
        quantidade: i.quantidade,
        observacao: i.observacao || ''
      }));

      // 2. Define a mesa do lançamento como BALCAO (ou a mesa original do pedido)
      const selectMesa = document.getElementById('lancar-mesa-select');
      if (selectMesa) {
        selectMesa.value = (pedidoParaFecharAdmin.mesa_id || 'BALCAO');
        if (typeof sincronizarFiltroCustomizadoLancar === 'function') {
          sincronizarFiltroCustomizadoLancar();
        }
      }

      // 3. Exclui esse pedido que acabou de ser gerado (pois vamos lançar um novo corrigido)
      await fetch(`/api/pedidos/${idPedido}`, { method: 'DELETE' });

      // 4. Fecha o modal e atualiza a tela de lançamento
      fecharModalFechamentoAdmin(true);
      window.isFechamentoImediatoBalcao = false;
      renderizarCarrinhoLancar();
      exibirMenuLancar('todas');
      mostrarToast("🔄 Itens retornados ao carrinho!");
    } catch (e) {
      console.error("Erro ao retornar itens:", e);
      mostrarAlerta("Erro ao recuperar itens do pedido.");
    }
    return;
  }

  // Comportamento padrão para as outras abas (abre o modal de edição)
  veioDoFechamento = true; // Flag para saber que deve voltar ao fechamento
  fecharModalFechamentoAdmin(true);
  // Otimização: Usa itens locais se já estiverem em memória para evitar requisição ao servidor
  const localItens = pedidoParaFecharAdmin && pedidoParaFecharAdmin.itens;
  if (localItens && localItens.length > 0) {
    abrirModalEdicao(pedidoParaFecharAdmin, localItens, "🔔");
  } else {
    fetch(`/api/pedidos/${idPedido}/itens`).then(res => res.json()).then(itens => abrirModalEdicao(pedidoParaFecharAdmin, itens, "🔔")).catch(() => {});
  }
}

let itensEdicaoSnapshotOriginal = '';

function gerarSnapshotItens(itens) {
  if (!Array.isArray(itens)) return '[]';
  const limpos = itens
    .filter(i => i && Number(i.quantidade) > 0)
    .map(i => {
      let precoNorm = null;
      if (i.preco !== undefined && i.preco !== null && !isNaN(parseFloat(i.preco))) {
        precoNorm = Number(parseFloat(i.preco).toFixed(2));
      } else {
        const itemMenu = Array.isArray(cardapio) ? cardapio.find(m => m.id === i.menu_id) : null;
        if (itemMenu && itemMenu.preco !== undefined && itemMenu.preco !== null) {
          precoNorm = Number(parseFloat(itemMenu.preco).toFixed(2));
        }
      }
      return {
        id: i.id || null,
        menu_id: Number(i.menu_id),
        quantidade: Number(i.quantidade),
        preco: precoNorm,
        observacao: String(i.observacao || '').trim(),
        status: i.status || 'pendente'
      };
    })
    .sort((a, b) => (a.id || 0) - (b.id || 0) || a.menu_id - b.menu_id);
  return JSON.stringify(limpos);
}

function verificarHouveAlteracoesEdicao() {
  if (!pedidoEmEdicao) return false;
  const snapshotAtual = gerarSnapshotItens(itensEmEdicao);
  return snapshotAtual !== itensEdicaoSnapshotOriginal;
}

function atualizarEstadoBotaoSalvarEdicao() {
  const btnSalvar = document.getElementById('btn-salvar-alteracoes-edicao') || document.querySelector("button[onclick='salvarAlteracoes()']");
  if (!btnSalvar) return;
  
  const houveMudanca = verificarHouveAlteracoesEdicao();
  temEdicoesLocaisNaoSalvas = houveMudanca;

  if (isSalvandoAlteracoesAdmin) {
    btnSalvar.disabled = true;
    btnSalvar.innerText = "⏳ SALVANDO...";
    btnSalvar.style.opacity = "0.6";
    btnSalvar.style.cursor = "wait";
    return;
  }

  btnSalvar.innerText = "💾 SALVAR ALTERAÇÕES";

  if (houveMudanca) {
    btnSalvar.disabled = false;
    btnSalvar.style.opacity = "1";
    btnSalvar.style.cursor = "pointer";
    btnSalvar.style.background = "#27ae60";
    btnSalvar.style.boxShadow = "0 4px 10px rgba(39, 174, 96, 0.4)";
    btnSalvar.title = "Clique para salvar as alterações do pedido";
  } else {
    btnSalvar.disabled = true;
    btnSalvar.style.opacity = "0.45";
    btnSalvar.style.cursor = "not-allowed";
    btnSalvar.style.background = "#94a3b8";
    btnSalvar.style.boxShadow = "none";
    btnSalvar.title = "Nenhuma alteração foi realizada no pedido";
  }
}

function abrirModalEdicao(pedido, itens) {
  pedidoEmEdicao = pedido;
  itensEmEdicao = itens.map(i => ({ ...i, selecionado: false }));
  itensEdicaoSnapshotOriginal = gerarSnapshotItens(itensEmEdicao);
  categoriaEdicaoAtual = 'todas';
  termoBuscaEdicao = '';
  temEdicoesLocaisNaoSalvas = false;
  const inputBusca = document.getElementById('input-busca-menu-edicao');
  if (inputBusca) inputBusca.value = '';
  const nomeExibEdicao = formatarNomeLimpoPedidoModal(pedido);
  document.getElementById('modal-titulo').innerText = `Editar Pedido: ${nomeExibEdicao}`;
  renderizarItensEdicao();
  renderizarMenuEdicao(categoriaEdicaoAtual);
  document.getElementById('modal-edicao').style.display = 'flex';
  
  // TRAVA DE SCROLL: Congela o fundo
  document.body.classList.add('modal-open');
  atualizarEstadoBotaoSalvarEdicao();
  iniciarAutoRefreshModalAdmin();
}

async function fecharModal(forcar = false) {
  if (!forcar && (verificarHouveAlteracoesEdicao() || temEdicoesLocaisNaoSalvas)) {
    const result = await Swal.fire({
      title: '⚠️ Alterações não salvas',
      html: `
        <div style="font-size: 0.95rem; color: #334155; line-height: 1.5; text-align: left;">
          Você realizou alterações neste pedido que ainda <strong>não foram salvas</strong>.<br><br>
          Deseja <strong>descartar</strong> as alterações ou <strong>manter / continuar editando</strong>?
        </div>
      `,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: '🗑️ Descartar Alterações',
      confirmButtonColor: '#ef4444',
      cancelButtonText: '✏️ Manter / Continuar',
      cancelButtonColor: '#3b82f6',
      reverseButtons: true,
      focusCancel: true
    });

    if (!result.isConfirmed) {
      return false; // Continua editando
    }
  }

  const modalEdicao = document.getElementById('modal-edicao');
  if (modalEdicao) modalEdicao.style.display = 'none';
  pedidoEmEdicao = null;
  itensEmEdicao = [];
  itensEdicaoSnapshotOriginal = '';
  termoBuscaEdicao = '';
  temEdicoesLocaisNaoSalvas = false;
  const inputBusca = document.getElementById('input-busca-menu-edicao');
  if (inputBusca) inputBusca.value = '';
  
  // LIBERA O SCROLL APENAS se não estiver nas abas que exigem trava
  if (abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
      document.body.classList.remove('modal-open');
  }
  pararAutoRefreshModalAdmin();
  atualizarEstadoBotaoSalvarEdicao();
  return true;
}

function configurarEventosModalEdicao() {
  const modalEdicaoEl = document.getElementById('modal-edicao');
  if (modalEdicaoEl && !modalEdicaoEl.dataset.fecharConfigurado) {
    modalEdicaoEl.dataset.fecharConfigurado = 'true';
    modalEdicaoEl.addEventListener('click', (e) => {
      if (e.target === modalEdicaoEl) {
        fecharModal();
      }
    });
  }
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', configurarEventosModalEdicao);
} else {
  configurarEventosModalEdicao();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const modalEdicaoEl = document.getElementById('modal-edicao');
    if (modalEdicaoEl && (modalEdicaoEl.style.display === 'flex' || modalEdicaoEl.style.display === 'block')) {
      fecharModal();
    }
  }
});

function renderizarItensEdicao() {
  const container = document.getElementById('itens-atuais');
  if (!container) return;

  // Ordena os itens: pronto/pendente no topo, entregue abaixo
  const prioridadeStatus = { 'pronto': 1, 'pendente': 2, 'entregue': 3, 'cancelado': 4 };
  itensEmEdicao.sort((a, b) => {
    const prioA = prioridadeStatus[a.status] || 99;
    const prioB = prioridadeStatus[b.status] || 99;
    if (prioA !== prioB) return prioA - prioB;
    return (a.id || 0) - (b.id || 0);
  });

  const isFuncionario = Boolean(pedidoEmEdicao && isPedidoFuncionario(pedidoEmEdicao));

  container.innerHTML = itensEmEdicao.map((item, index) => {
    const isEntregue = item.status === 'entregue';
    const isPronto = item.status === 'pronto';
    const infoMenu = cardapio.find(m => m.id === item.menu_id) || {};
    const urlImagem = infoMenu.imagem || 'https://placehold.co/50';
    const isItemCozinha = isItemParaCozinha(infoMenu);
    const isItemChurrasco = isItemParaChurrasco(infoMenu);

    const precoPadrao = (infoMenu.preco !== undefined && infoMenu.preco !== null) ? parseFloat(infoMenu.preco) : parseFloat(item.preco || 0);
    const precoUnitario = (item.preco !== undefined && item.preco !== null) ? parseFloat(item.preco) : precoPadrao;
    const isPrecoEspecial = Math.abs(precoUnitario - precoPadrao) > 0.001;

    const uniqueId = item.id ? 'db-' + item.id : 'new-' + index;

    const isPendentePuro = !isEntregue && !isPronto;
    const metaItem = (isPendentePuro && !isFuncionario && typeof obterMetaCronometroItemAdmin === 'function')
      ? obterMetaCronometroItemAdmin(item, pedidoEmEdicao ? pedidoEmEdicao.created_at : null)
      : null;
    const isItemAtrasado = Boolean(metaItem && metaItem.atrasado);

    let bordaItem = isEntregue ? '3px solid #27ae60' : (isPronto ? '3px solid #2ecc71' : (isFuncionario ? '3px solid #8e44ad' : (isItemAtrasado ? '3px solid #e74c3c' : '3px solid #e67e22')));
    let bgItem = isEntregue ? '#f0fff4' : (isPronto ? '#e8f8f5' : (isFuncionario ? '#faf5ff' : '#ffffff'));

    let badgeStatusHtml = '';
    if (isFuncionario) {
      if (isEntregue) {
        badgeStatusHtml = `<span id="badge-item-status-${uniqueId}" style="display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.65rem; font-weight: 900; text-transform: uppercase; background: #dcfce7; color: #166534;">✅ Entregue</span>`;
      } else if (isPronto) {
        badgeStatusHtml = `<span id="badge-item-status-${uniqueId}" style="display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.65rem; font-weight: 900; text-transform: uppercase; background: #e8f8f5; color: #27ae60;">🔥 Pronto</span>`;
      } else {
        badgeStatusHtml = `<span id="badge-item-status-${uniqueId}" style="display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.65rem; font-weight: 900; text-transform: uppercase; background: #f3e8ff; color: #7e22ce; border: 1px solid #e9d5ff;">💼 CONSUMIDO</span>`;
      }
    } else {
      if (isEntregue) {
        badgeStatusHtml = `<span id="badge-item-status-${uniqueId}" style="display: inline-block; padding: 0px 5px; border-radius: 3px; font-size: 0.6rem; font-weight: 900; text-transform: uppercase; background: #dcfce7; color: #166534;">✅ Entregue</span>`;
      } else if (isPronto) {
        badgeStatusHtml = `<span id="badge-item-status-${uniqueId}" style="display: inline-block; padding: 0px 5px; border-radius: 3px; font-size: 0.6rem; font-weight: 900; text-transform: uppercase; background: #e8f8f5; color: #27ae60;">🔥 Pronto</span>`;
      } else {
        badgeStatusHtml = `<span id="badge-item-status-${uniqueId}" data-pendente-badge="1" class="${isItemAtrasado ? 'admin-badge-pendente-anim' : ''}" style="display: inline-block; padding: 0px 5px; border-radius: 3px; font-size: 0.6rem; font-weight: 900; text-transform: uppercase; background: #fef3c7; color: #92400e;">⏳ Pendente</span>`;
      }
    }

    let badgesSetorHtml = '';
    if (isItemCozinha) {
      badgesSetorHtml += `<span style="display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.6rem; font-weight: 900; background: #fee2e2; color: #e74c3c; border: 1px solid #fecaca;">🍳 Cozinha</span>`;
    }
    if (isItemChurrasco) {
      badgesSetorHtml += `<span style="display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.6rem; font-weight: 900; background: #fff3e0; color: #e67e22; border: 1px solid #fed7aa;">🍢 Churrasco</span>`;
    }

    const animClassEdicao = isItemAtrasado ? ' admin-item-pendente-anim' : '';
    const bgStyleEdicao = isItemAtrasado ? '' : `background: ${bgItem}; `;
    const outerBorderEdicao = isItemAtrasado ? '#fecaca' : '#edf2f7';

    return `
    <div id="card-item-edicao-${uniqueId}" ${isPendentePuro && !isFuncionario ? 'data-pendente-card="1"' : ''} class="item-edicao${animClassEdicao}" style="${bgStyleEdicao}padding: 6px 10px; margin-bottom: 6px; border-radius: 10px; box-shadow: 0 1px 3px rgba(0,0,0,0.05); border: 1px solid ${outerBorderEdicao}; border-left: ${bordaItem}; display: flex; flex-direction: column; gap: 4px; transition: background 0.3s ease, border-color 0.3s ease, box-shadow 0.3s ease;">

      <!-- LINHA 1: CHECKBOX + IMAGEM + NOME + STATUS -->
      <div style="display: flex; align-items: flex-start; gap: 8px;">
        <input type="checkbox" ${item.selecionado ? 'checked' : ''} onchange="alternarSelecaoItemEdicao(${index})" style="width: 18px; height: 18px; cursor: pointer; flex-shrink: 0; margin-top: 2px;">

        <!-- ÍCONE DA IMAGEM -->
        <img src="${urlImagem || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" alt="${item.nome}" style="width: 40px; height: 40px; border-radius: 6px; object-fit: cover; border: 1px solid #eee; flex-shrink: 0;">

        <div style="flex: 1; min-width: 0;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 4px;">
            <div style="font-size: 0.9rem; color: #1e293b; font-weight: 800; line-height: 1.1; margin-bottom: 1px;">${item.nome}</div>
            <!-- BOTÃO REMOVER -->
            <button onclick="removerItemEdicao(${index})" 
                    style="background: #fef2f2; color: #ef4444; border: none; width: 22px; height: 22px; border-radius: 5px; cursor: pointer; font-weight: bold; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 0.7rem;">✕</button>
          </div>
          <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            ${badgeStatusHtml}
            ${badgesSetorHtml}
            ${renderizarBadgeTempoItemAdmin(item, pedidoEmEdicao ? pedidoEmEdicao.created_at : null, isFuncionario)}
            ${isPrecoEspecial ? `<span style="display: inline-block; padding: 0px 5px; border-radius: 3px; font-size: 0.6rem; font-weight: 900; background: #dbeafe; color: #1d4ed8; border: 1px solid #bfdbfe;">🏷️ Preço Especial</span>` : ''}
          </div>
        </div>
      </div>
      <!-- OBSERVAÇÃO -->
      <div style="margin: 0;">
        <input type="text" 
               placeholder="📝 Obs..." 
               maxlength="150"
               value="${item.observacao || ''}" 
               oninput="itensEmEdicao[${index}].observacao = this.value; atualizarEstadoBotaoSalvarEdicao();"
               style="width: 100%; padding: 4px 8px; border-radius: 6px; border: 1px solid #edf2f7; font-size: 0.75rem; background: #f8fafc;">
      </div>

      <!-- LINHA 2: CONTROLES + PREÇO TOTAL -->
      <div style="display: flex; align-items: center; justify-content: space-between; padding-top: 4px; border-top: 1px solid #f1f5f9; gap: 8px;">
        <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
          <!-- SELETOR DE QTD -->
          <div style="display: flex; align-items: center; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: #fff; height: 28px;">
            <button onclick="mudarQtdItem(${index}, ${item.quantidade - 1})" 
                    style="width: 28px; height: 100%; border: none; background: #fff; color: #ef4444; font-size: 1.1rem; font-weight: bold; cursor: pointer; border-right: 1px solid #e2e8f0;">-</button>
            
            <span style="min-width: 25px; text-align: center; font-weight: 900; font-size: 0.9rem; color: #0f172a;">${item.quantidade}</span>
            
            <button onclick="mudarQtdItem(${index}, ${item.quantidade + 1})" 
                    style="width: 28px; height: 100%; border: none; background: #fff; color: #22c55e; font-size: 1.1rem; font-weight: bold; cursor: pointer; border-left: 1px solid #e2e8f0;">+</button>
          </div>

          <!-- BOTÃO PREÇO UNITÁRIO / PREÇO ESPECIAL -->
          <button type="button" 
                  onclick="abrirModalPrecoEspecialEdicao(${index})" 
                  title="Clique para definir um preço especial para este item" 
                  style="display: inline-flex; align-items: center; gap: 4px; background: ${isPrecoEspecial ? '#eff6ff' : '#f8fafc'}; color: ${isPrecoEspecial ? '#1d4ed8' : '#334155'}; border: 1.5px ${isPrecoEspecial ? 'solid #3b82f6' : 'dashed #cbd5e1'}; border-radius: 6px; padding: 2px 7px; height: 28px; font-size: 0.75rem; font-weight: 800; cursor: pointer; transition: all 0.2s;">
            <span>${isPrecoEspecial ? '🏷️' : '🏷️'} R$ ${precoUnitario.toFixed(2)}</span>
            <span style="font-size: 0.65rem; opacity: 0.7;">✏️</span>
          </button>
        </div>

        <!-- PREÇO TOTAL DO ITEM -->
        <div style="text-align: right; min-width: 65px;">
          <small style="display: block; font-size: 0.6rem; color: #64748b; font-weight: bold; margin-bottom: -4px;">TOTAL</small>
          ${isPrecoEspecial ? `<small style="font-size: 0.65rem; color: #94a3b8; text-decoration: line-through; display: block; margin-bottom: -2px;">R$ ${(precoPadrao * item.quantidade).toFixed(2)}</small>` : ''}
          <strong style="color: ${isPrecoEspecial ? '#1d4ed8' : '#166534'}; font-size: 1.0rem; font-weight: 900;">R$ ${(precoUnitario * item.quantidade).toFixed(2)}</strong>
        </div>
      </div>

    </div>`;
  }).join('');
  
  const subtotal = itensEmEdicao.reduce((s, i) => {
    const p = (i.preco !== undefined && i.preco !== null) ? parseFloat(i.preco) : 0;
    return s + (p * i.quantidade);
  }, 0);
  document.getElementById('modal-total').textContent = `Total: R$ ${subtotal.toFixed(2)}`;
  atualizarEstadoBotaoSalvarEdicao();
}

async function abrirModalPrecoEspecialEdicao(index) {
  const item = itensEmEdicao[index];
  if (!item) return;

  const infoMenu = cardapio.find(m => m.id === item.menu_id) || {};
  const precoPadrao = (infoMenu.preco !== undefined && infoMenu.preco !== null) ? parseFloat(infoMenu.preco) : parseFloat(item.preco || 0);
  const precoAtual = (item.preco !== undefined && item.preco !== null) ? parseFloat(item.preco) : precoPadrao;
  const isPersonalizado = Math.abs(precoAtual - precoPadrao) > 0.001;

  const result = await Swal.fire({
    title: '🏷️ Preço Especial do Item',
    html: `
      <div style="text-align: left; font-size: 0.9rem; color: #334155; margin-bottom: 12px;">
        <div style="font-weight: 800; font-size: 1.05rem; color: #0f172a; margin-bottom: 6px;">${item.nome}</div>
        <div style="display: flex; justify-content: space-between; align-items: center; background: #f8fafc; padding: 6px 10px; border-radius: 6px; border: 1px solid #e2e8f0; margin-bottom: 6px;">
          <span style="color: #64748b;">Preço do cardápio:</span>
          <strong style="color: #0f172a;">R$ ${precoPadrao.toFixed(2)}</strong>
        </div>
        ${isPersonalizado ? `
        <div style="display: flex; justify-content: space-between; align-items: center; background: #eff6ff; padding: 6px 10px; border-radius: 6px; border: 1px solid #bfdbfe; margin-bottom: 6px;">
          <span style="color: #1d4ed8; font-weight: 700;">Preço especial atual:</span>
          <strong style="color: #1d4ed8;">R$ ${precoAtual.toFixed(2)}</strong>
        </div>` : ''}
        <label style="display: block; font-weight: 700; color: #1e293b; margin-top: 10px; margin-bottom: 4px;">Novo preço unitário (R$):</label>
      </div>
    `,
    input: 'number',
    inputValue: precoAtual.toFixed(2),
    inputAttributes: {
      step: '0.01',
      min: '0',
      placeholder: '0.00'
    },
    showDenyButton: isPersonalizado,
    denyButtonText: '🔄 Restaurar Padrão',
    denyButtonColor: '#64748b',
    showCancelButton: true,
    confirmButtonText: '💾 Salvar Preço',
    confirmButtonColor: '#2563eb',
    cancelButtonText: 'Cancelar',
    didOpen: () => {
      const input = Swal.getInput();
      const confirmBtn = Swal.getConfirmButton();
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.style.setProperty('opacity', '0.45', 'important');
        confirmBtn.style.setProperty('cursor', 'not-allowed', 'important');
        confirmBtn.style.setProperty('pointer-events', 'none', 'important');
      }
      if (input && confirmBtn) {
        const precoOriginal = parseFloat(precoAtual.toFixed(2));
        const validarMudanca = () => {
          const raw = String(input.value || '').trim();
          const val = parseFloat(raw);
          const mudou = raw !== '' && !isNaN(val) && val >= 0 && Math.abs(val - precoOriginal) > 0.001;
          confirmBtn.disabled = !mudou;
          confirmBtn.style.setProperty('opacity', mudou ? '1' : '0.45', 'important');
          confirmBtn.style.setProperty('cursor', mudou ? 'pointer' : 'not-allowed', 'important');
          confirmBtn.style.setProperty('pointer-events', mudou ? 'auto' : 'none', 'important');
        };
        input.addEventListener('input', validarMudanca);
        input.addEventListener('change', validarMudanca);
        input.addEventListener('keyup', validarMudanca);
      }
    },
    inputValidator: (value) => {
      if (value === '' || isNaN(value)) return 'Digite um valor válido!';
      const val = parseFloat(value);
      if (val < 0) return 'O preço não pode ser negativo!';
      if (Math.abs(val - precoAtual) < 0.001) {
        return 'O valor é igual ao preço atual. Altere o valor para salvar.';
      }
    }
  });

  if (result.isDenied) {
    const mudou = Math.abs(precoAtual - precoPadrao) > 0.001;
    if (mudou) {
      item.preco = precoPadrao;
      renderizarItensEdicao();
      mostrarToast(`🔄 Preço restaurado na edição (R$ ${precoPadrao.toFixed(2)}) — clique em Salvar Alterações para confirmar`);
    } else {
      mostrarToast(`Preço já é o padrão: R$ ${precoPadrao.toFixed(2)}`, 'info');
    }
  } else if (result.isConfirmed) {
    const novoPreco = parseFloat(result.value);
    if (!isNaN(novoPreco) && novoPreco >= 0) {
      const precoFinal = Math.round(novoPreco * 100) / 100;
      const mudou = Math.abs(precoFinal - precoAtual) > 0.001;
      if (mudou) {
        item.preco = precoFinal;
        renderizarItensEdicao();
        const dif = item.preco - precoPadrao;
        if (Math.abs(dif) > 0.001) {
          mostrarToast(`🏷️ Preço especial aplicado (R$ ${item.preco.toFixed(2)}) — clique em Salvar Alterações para confirmar`);
        } else {
          mostrarToast(`🔄 Preço igual ao padrão (R$ ${item.preco.toFixed(2)}) — clique em Salvar Alterações para confirmar`);
        }
      } else {
        mostrarToast(`Preço mantido em R$ ${precoAtual.toFixed(2)}`, 'info');
      }
    }
  }
}

function alternarSelecaoItemEdicao(index) {
  itensEmEdicao[index].selecionado = !itensEmEdicao[index].selecionado;
  renderizarItensEdicao();
}

function selecionarTodosItens(sel) {
  itensEmEdicao.forEach(i => i.selecionado = sel);
  renderizarItensEdicao();
}

function removerItensSelecionados() {
  const selecionados = itensEmEdicao.filter(i => i.selecionado);
  if (selecionados.length === 0) return mostrarAlerta("Selecione itens para remover");
  
  temEdicoesLocaisNaoSalvas = true;
  itensEmEdicao = itensEmEdicao.filter(i => !i.selecionado);
  renderizarItensEdicao();
}

function selecionarCategoriaEdicao(cat) {
  termoBuscaEdicao = '';
  const inputBusca = document.getElementById('input-busca-menu-edicao');
  if (inputBusca) inputBusca.value = '';
  renderizarMenuEdicao(cat);
}

async function renderizarMenuEdicao(categoria = 'todas') {
  categoriaEdicaoAtual = categoria;
  const container = document.getElementById('edit-menu-grid');
  const catContainer = document.getElementById('edit-menu-categorias');
  if (!container || !catContainer) return;

  if (!catContainer.dataset.wheelAdded) {
    catContainer.addEventListener('wheel', (e) => {
      e.preventDefault();
      catContainer.scrollLeft += e.deltaY;
    });
    catContainer.dataset.wheelAdded = 'true';
  }

  const cardapioAtivo = cardapio.filter(i => i.visivel !== false && i.visivel !== 0);
  const categoriasUnicas = [...new Set(cardapioAtivo.map(i => i.categoria.trim().toLowerCase()))];
  const categorias = ['todas', ...categoriasUnicas];
  
  catContainer.innerHTML = categorias.map(cat => {
    const nomeExibicao = cat === 'todas' ? 'Todos' : cat.charAt(0).toUpperCase() + cat.slice(1);
    const isAtiva = !termoBuscaEdicao && (cat.trim().toLowerCase() === categoriaEdicaoAtual.trim().toLowerCase());
    return `
      <div class="cat-mini ${isAtiva ? 'ativa' : ''}" 
           onclick="selecionarCategoriaEdicao('${cat}')">
        ${nomeExibicao}
      </div>
    `;
  }).join('');

  let itens;
  if (termoBuscaEdicao) {
    // Quando há busca, procura em todo o cardápio (todas as categorias)
    itens = cardapioAtivo.filter(i => 
      (i.nome || '').toLowerCase().includes(termoBuscaEdicao) || 
      (i.categoria || '').toLowerCase().includes(termoBuscaEdicao)
    );
  } else {
    // Quando não há busca, filtra pela categoria selecionada
    itens = (categoriaEdicaoAtual === 'todas')
      ? cardapioAtivo
      : cardapioAtivo.filter(i => i.categoria.trim().toLowerCase() === categoriaEdicaoAtual.trim().toLowerCase());
  }

  if (itens.length === 0) {
    container.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; padding: 25px 10px; color: #64748b; font-size: 0.9rem; font-weight: bold;">Nenhum produto encontrado.</div>`;
    return;
  }
  container.innerHTML = itens.map(item => {
    let estoqueNum = -1;
    if (item.estoque !== null && item.estoque !== undefined && item.estoque !== '') {
      estoqueNum = parseInt(item.estoque);
    }
    if (isNaN(estoqueNum)) estoqueNum = -1;
    
    // NOVO: Calcula quanto desse item já está na "mesa" (na lista de edição atual)
    const qtdNaEdicao = itensEmEdicao
      .filter(i => i.menu_id === item.id)
      .reduce((sum, i) => sum + i.quantidade, 0);
    
    const estoqueDisponivel = (estoqueNum !== -1) ? (estoqueNum - qtdNaEdicao) : -1;
    const temEstoqueDefinido = estoqueNum !== -1;
    
    return `
    <div class="item-menu-mini" onclick="adicionarItemNaEdicao(${item.id})" style="position: relative; display: flex; flex-direction: column; opacity: ${estoqueDisponivel === 0 ? '0.6' : '1'}; min-height: 155px !important; height: auto !important; background: white; border-radius: 12px; overflow: hidden; border: 1px solid #eee; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
      <!-- Container de Info (TOPO DIREITO) -->
      <div style="position: absolute; top: 6px; right: 6px; z-index: 10; display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
        <!-- Preço -->
        <div style="background: #27ae60; color: white; padding: 4px 8px; border-radius: 6px; font-weight: 900; font-size: 1.0rem; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">R$ ${item.preco.toFixed(2)}</div>
        
        <!-- Info de ESTOQUE -->
        <div style="background: ${estoqueDisponivel <= 0 ? '#e74c3c' : '#3498db'}; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 0.8rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">
          ${temEstoqueDefinido ? `<span>📦</span> ${estoqueDisponivel}` : '<span>♾️</span> Ilimitado'}
        </div>

        <!-- Promoção, Cozinha e Churrasco -->
        ${item.em_promocao ? `<div style="background: #f1c40f; color: #2c3e50; padding: 2px 6px; border-radius: 4px; font-weight: 900; font-size: 0.75rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); white-space: nowrap; width: max-content;">🔥 Promo ${item.preco_original ? `<span style="text-decoration: line-through; opacity: 0.75; font-weight: 600; margin-left: 2px;">R$ ${Number(item.preco_original).toFixed(2)}</span>` : ''}</div>` : ''}
        ${isItemParaCozinha(item) ? `<div style="background: #e74c3c; color: white; padding: 2px 6px; border-radius: 4px; font-weight: 900; font-size: 0.75rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">🍳 Cozinha</div>` : ''}
        ${isItemParaChurrasco(item) ? `<div style="background: #e67e22; color: white; padding: 2px 6px; border-radius: 4px; font-weight: 900; font-size: 0.75rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">🍢 Churrasco</div>` : ''}
      </div>

      <img src="${item.imagem || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" alt="${item.nome}" style="filter: ${estoqueDisponivel === 0 ? 'grayscale(1)' : 'none'}; height: 110px !important; width: 100%; object-fit: cover; display: block; border-bottom: 1px solid #f0f0f0;">
      <div style="padding: 4px 8px !important; display: flex; flex-direction: column; flex-grow: 1; justify-content: flex-start;">
        <h4 style="margin: 0 !important; font-size: 0.85rem !important; color: #2c3e50 !important; line-height: 1.1 !important; font-weight: 700 !important; white-space: normal !important; text-align: left !important;">${item.nome}</h4>
      </div>
    </div>
    `}).join('');
}

async function adicionarItemNaEdicao(itemId) {
  const menuItem = cardapio.find(m => m.id === itemId);
  if (!menuItem) return;
  temEdicoesLocaisNaoSalvas = true;

  // Verifica se existem itens selecionados para substituição
  const selecionadosIndices = itensEmEdicao.map((item, index) => item.selecionado ? index : -1).filter(index => index !== -1);

  if (selecionadosIndices.length > 0) {
    if (await mostrarConfirmacao(`Deseja substituir os ${selecionadosIndices.length} itens selecionados por ${menuItem.nome}?`, "Substituir Itens", "Confirmar", "Cancelar", "🔄")) {
      selecionadosIndices.forEach(index => {
        const itemOriginal = itensEmEdicao[index];
        if (menuItem.estoque !== -1 && itemOriginal.quantidade > menuItem.estoque) {
           mostrarToast(`⚠️ Estoque insuficiente de ${menuItem.nome}!`);
           return;
        }
        itensEmEdicao[index] = {
          ...itemOriginal,
          id: undefined,
          menu_id: menuItem.id,
          nome: menuItem.nome,
          preco: menuItem.preco,
          status: 'pendente',
          created_at: new Date().toISOString(),
          selecionado: false
        };
      });
      renderizarItensEdicao();
      renderizarMenuEdicao(categoriaEdicaoAtual);
      mostrarToast("🔄 Itens substituídos com sucesso!");
      return;
    }
  }

  const exist = itensEmEdicao.find(i => i.menu_id === itemId && i.status === 'pendente');
  const qtdAtual = exist ? exist.quantidade : 0;
  
  if (menuItem.estoque !== -1 && (qtdAtual + 1) > menuItem.estoque) {
    return await mostrarAlerta(`Estoque insuficiente! Restam apenas ${menuItem.estoque} unidades.`, "Estoque", "📦");
  }

  const agoraNovoItem = new Date().toISOString();
  if (exist) {
    exist.quantidade++;
    if (!exist.created_at) exist.created_at = agoraNovoItem;
  } else {
    itensEmEdicao.push({ 
      menu_id: menuItem.id, 
      nome: menuItem.nome, 
      preco: menuItem.preco, 
      quantidade: 1, 
      status: 'pendente',
      created_at: agoraNovoItem,
      selecionado: false 
    });
  }
  renderizarItensEdicao();
  if (menuItem.estoque !== -1) {
    renderizarMenuEdicao(categoriaEdicaoAtual);
  }
}

let ultimoPedidoEditadoPeloAdmin = null;
let timerIgnoreEdit = null;

let isSalvandoAlteracoesAdmin = false;

function detectarAlteracoesPrecoSalvasEdicao(itensAntes, itensDepois, menuList) {
  const antesPorId = new Map();
  const antesSemIdPorMenu = new Map();
  (Array.isArray(itensAntes) ? itensAntes : []).forEach(a => {
    if (!a) return;
    if (a.id !== null && a.id !== undefined) {
      antesPorId.set(String(a.id), a);
    } else {
      const mKey = String(a.menu_id);
      if (!antesSemIdPorMenu.has(mKey)) antesSemIdPorMenu.set(mKey, []);
      antesSemIdPorMenu.get(mKey).push(a);
    }
  });

  const alteracoes = [];
  (Array.isArray(itensDepois) ? itensDepois : []).forEach(d => {
    if (!d || Number(d.quantidade) <= 0) return;
    const itemMenu = (Array.isArray(menuList) ? menuList.find(m => String(m.id) === String(d.menu_id)) : null) || {};
    const temPrecoMenu = itemMenu.preco !== undefined && itemMenu.preco !== null && !isNaN(parseFloat(itemMenu.preco));
    const precoPadrao = temPrecoMenu
      ? Number(parseFloat(itemMenu.preco).toFixed(2))
      : null;
    const precoDepois = (d.preco !== undefined && d.preco !== null && !isNaN(parseFloat(d.preco)))
      ? Number(parseFloat(d.preco).toFixed(2))
      : precoPadrao;
    if (precoDepois === null) return;

    let itemAntes = null;
    if (d.id !== null && d.id !== undefined && antesPorId.has(String(d.id))) {
      itemAntes = antesPorId.get(String(d.id));
    } else {
      const listaSemId = antesSemIdPorMenu.get(String(d.menu_id));
      if (listaSemId && listaSemId.length > 0) {
        itemAntes = listaSemId.shift();
      }
    }

    if (itemAntes) {
      const precoAntes = (itemAntes.preco !== undefined && itemAntes.preco !== null && !isNaN(parseFloat(itemAntes.preco)))
        ? Number(parseFloat(itemAntes.preco).toFixed(2))
        : precoPadrao;
      if (precoAntes !== null && Math.abs(precoDepois - precoAntes) >= 0.01) {
        const isEspecial = temPrecoMenu ? Math.abs(precoDepois - precoPadrao) >= 0.01 : true;
        alteracoes.push({
          nome: d.nome || itemMenu.nome || 'Item',
          precoDepois,
          precoPadrao: precoPadrao !== null ? precoPadrao : precoDepois,
          isEspecial
        });
      }
    } else if (temPrecoMenu && Math.abs(precoDepois - precoPadrao) >= 0.01) {
      alteracoes.push({
        nome: d.nome || itemMenu.nome || 'Item',
        precoDepois,
        precoPadrao,
        isEspecial: true
      });
    }
  });
  return alteracoes;
}

async function salvarAlteracoes() {
  if (!pedidoEmEdicao || isSalvandoAlteracoesAdmin) return;
  
  if (!verificarHouveAlteracoesEdicao()) {
    mostrarToast("ℹ️ Nenhuma alteração foi realizada no pedido.");
    return;
  }

  const itensValidos = (itensEmEdicao || []).filter(i => i && Number(i.quantidade) > 0);
  if (itensValidos.length === 0) {
    const querCancelar = await mostrarConfirmacao(
      "Você removeu todos os itens deste pedido.\n\nDeseja CANCELAR o pedido inteiro? (Os itens atuais serão mantidos riscados no Histórico como cancelados.)",
      "Cancelar Pedido?",
      "Sim, Cancelar Pedido",
      "Não, Voltar",
      "❌"
    );
    if (querCancelar) {
      await confirmarCancelamento(true);
    }
    return;
  }

  isSalvandoAlteracoesAdmin = true;
  atualizarEstadoBotaoSalvarEdicao();

  const idEditado = pedidoEmEdicao.id;
  let itensAntesSnapshot = [];
  try {
    itensAntesSnapshot = JSON.parse(itensEdicaoSnapshotOriginal || '[]');
  } catch (_) {}

  ultimoPedidoEditadoPeloAdmin = idEditado;
  if (timerIgnoreEdit) clearTimeout(timerIgnoreEdit);
  timerIgnoreEdit = setTimeout(() => { ultimoPedidoEditadoPeloAdmin = null; }, 5000);
  markRecentAdditionNotified(idEditado);

  try {
    const itensPayload = itensValidos.map(({ created_at, ...rest }) => rest);
    const res = await fetch(`/api/pedidos/${pedidoEmEdicao.id}/atualizar-itens`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itens: itensPayload })
    });
    if (res.ok) {
      itensEdicaoSnapshotOriginal = gerarSnapshotItens(itensValidos);
      temEdicoesLocaisNaoSalvas = false;
      const data = await res.json();
      const idPed = pedidoEmEdicao.id;
      const idMesa = pedidoEmEdicao.mesa_id;
      const nmBase = formatarNomeLimpoPedidoModal(pedidoEmEdicao);
      const pMesaStr = (nmBase.includes(`#${idPed}`) || nmBase.includes('#')) ? nmBase : `${nmBase} (#${idPed})`;
      const pedEditRef = Object.assign({}, pedidoEmEdicao, { itens: itensValidos });
      const infoUpd = montarDadosNotificacaoAtualizacao(
        Object.assign({}, pedEditRef, { detalhes_edicao: data.detalhes_edicao }),
        pMesaStr,
        pedEditRef
      );

      markRecentAdditionNotified(idPed);

      const alteracoesPrecoSalvas = detectarAlteracoesPrecoSalvasEdicao(itensAntesSnapshot, itensValidos, cardapio);
      if (alteracoesPrecoSalvas.length > 0) {
        const segmentosRaw = String(data.detalhes_edicao || '')
          .split(/,\s*(?=[➕➖🔄📝✅🏷️])/)
          .filter(Boolean);
        const detalhesSemPreco = segmentosRaw
          .filter(s => !s.trim().startsWith('🏷️ Preço ('))
          .join(', ')
          .trim();

        if (detalhesSemPreco) {
          const infoOutros = montarDadosNotificacaoAtualizacao(
            Object.assign({}, pedEditRef, { detalhes_edicao: detalhesSemPreco }),
            pMesaStr,
            pedEditRef
          );
          if (infoOutros.detalhes) {
            adicionarNotificacao(infoOutros.sinoTitulo, infoOutros.sinoDesc, infoOutros.sinoIcone);
          }
        }

        alteracoesPrecoSalvas.forEach(alt => {
          if (typeof adicionarNotificacao !== 'function') return;
          if (alt.isEspecial) {
            adicionarNotificacao(
              '🏷️ PREÇO ESPECIAL',
              `${pMesaStr} • ${alt.nome}: Preço especial definido: R$ ${alt.precoDepois.toFixed(2)}`,
              '🏷️'
            );
          } else {
            adicionarNotificacao(
              '🔄 PREÇO RESTAURADO',
              `${pMesaStr} • ${alt.nome}: Preço padrão restaurado (R$ ${alt.precoPadrao.toFixed(2)})`,
              '🔄'
            );
          }
        });
      } else if (infoUpd.detalhes) {
        adicionarNotificacao(infoUpd.sinoTitulo, infoUpd.sinoDesc, infoUpd.sinoIcone);
      }

      mostrarToast(infoUpd.toastMsg, 'success');
      
      fecharModal(true);
      await carregarPedidos(); // Atualiza a lista global de pedidos

      if (veioDoFechamento) {
        veioDoFechamento = false;
        // Reabre o modal de fechamento com os dados atualizados
        setTimeout(() => {
          aprovarFechamento(idPed, idMesa);
        }, 100);
      }
    } else {
      if (typeof recentAdditionNotifiedMap !== 'undefined') recentAdditionNotifiedMap.delete(String(idEditado));
      const err = await res.json();
      const msg = err.error || "Erro ao salvar alterações";
      if (msg.includes("⚠️")) {
        await mostrarAlerta(msg, "Aviso", "⚠️");
      } else {
        await mostrarAlerta("Erro: " + msg, "Erro", "❌");
      }
    }
  } catch (e) {
    if (typeof recentAdditionNotifiedMap !== 'undefined') recentAdditionNotifiedMap.delete(String(idEditado));
    mostrarAlerta("Erro de rede");
  } finally {
    isSalvandoAlteracoesAdmin = false;
    atualizarEstadoBotaoSalvarEdicao();
  }
}

async function confirmarCancelamento(skipConfirm = false) {
  if (!pedidoEmEdicao) return;
  if (skipConfirm || await mostrarConfirmacao("Deseja realmente CANCELAR este pedido inteiro?", "Atenção", "SIM, CANCELAR", "NÃO")) {
    const idCancel = pedidoEmEdicao.id;
    pedidosCanceladosRecentemente.add(Number(idCancel));
    setTimeout(() => pedidosCanceladosRecentemente.delete(Number(idCancel)), 20000);
    fecharModal(true);
    fecharModalOpcoes();
    pedidoEmEdicao = null;
    itensEmEdicao = [];
    try {
      const res = await fetch(`/api/pedidos/${idCancel}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelado' }),
        showLoadingTitle: "Cancelando Pedido...",
        showLoadingMsg: "Cancelando o pedido e liberando a mesa, aguarde por favor..."
      });
      if (res.ok) {
        carregarPedidos();
      } else {
        pedidosCanceladosRecentemente.delete(Number(idCancel));
        mostrarAlerta("Erro ao cancelar pedido.");
      }
    } catch (e) {
      pedidosCanceladosRecentemente.delete(Number(idCancel));
      mostrarAlerta("Erro de conexão ao cancelar.");
    }
  }
}

// LOGICA DE FECHAMENTO NO ADMIN (NOVO)
let pedidoParaFecharAdmin = null;
let subtotalConsumoAdmin = 0;
let itensFechamentoAdmin = [];

async function aprovarFechamento(idPedido, idMesa, mesaNomeForcado = null, dadosPrecarregados = null) {
  if (mesaNomeForcado === null) {
    window.isFechamentoImediatoBalcao = false;
  }
  
  if (dadosPrecarregados && dadosPrecarregados.pedido) {
    pedidoParaFecharAdmin = dadosPrecarregados.pedido;
  } else {
    pedidoParaFecharAdmin = pedidos.find(p => p.id === idPedido);
    if (!pedidoParaFecharAdmin) {
      try {
        const resP = await fetch(`/api/pedidos/${idPedido}`);
        if (resP.ok) pedidoParaFecharAdmin = await resP.json();
      } catch (e) {
        console.error("Erro ao carregar dados do pedido:", e);
      }
    }
  }

  if (!pedidoParaFecharAdmin) {
    pedidoParaFecharAdmin = { 
      id: idPedido, 
      mesa_id: idMesa, 
      mesa_numero: mesaNomeForcado || 'BALCÃO' 
    };
  }

  // USAR ITENS QUE JÁ TEMOS SE POSSÍVEL (OU PRÉ-CARREGADOS)
  if (dadosPrecarregados && dadosPrecarregados.itens && dadosPrecarregados.itens.length > 0) {
    itensFechamentoAdmin = dadosPrecarregados.itens;
  } else if (pedidoParaFecharAdmin && pedidoParaFecharAdmin.itens && pedidoParaFecharAdmin.itens.length > 0) {
    itensFechamentoAdmin = pedidoParaFecharAdmin.itens;
  } else {
    const resItens = await fetch(`/api/pedidos/${idPedido}/itens`);
    itensFechamentoAdmin = await resItens.json();
  }

  // Garante a ordenação dos itens: pronto/pendente no topo, entregue abaixo
  const prioridadeStatus = { 'pronto': 1, 'pendente': 2, 'entregue': 3, 'cancelado': 4 };
  itensFechamentoAdmin.sort((a, b) => {
    const prioA = prioridadeStatus[a.status] || 99;
    const prioB = prioridadeStatus[b.status] || 99;
    if (prioA !== prioB) return prioA - prioB;
    return (a.id || 0) - (b.id || 0);
  });

  const isDelivery = (pedidoParaFecharAdmin.garcom_id === 'DELIVERY');
  const isBalcao = isPedidoBalcao(pedidoParaFecharAdmin);
  const isFuncionarioPreCheck = !!pedidoParaFecharAdmin.is_funcionario || (pedidoParaFecharAdmin.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedidoParaFecharAdmin.mesa_numero || '');

  // --- TRAVA DE COZINHA E CHURRASQUEIRA INTELIGENTE ---
  // Filtra itens pendentes (EM PREPARO) que SÃO da cozinha ou churrasqueira
  const itensCozinhaEmPreparo = itensFechamentoAdmin.filter(i => i.status === 'pendente' && (isItemParaCozinha(i) || isItemParaChurrasco(i)));
  // Filtra itens PRONTOS que ainda não foram marcados como entregues
  const itensProntosNaoEntregues = itensFechamentoAdmin.filter(i => i.status === 'pronto');
  // Filtra itens pendentes que NÃO são da cozinha nem churrasco (bebidas, etc)
  const itensForaCozinhaPend = itensFechamentoAdmin.filter(i => i.status === 'pendente' && !isItemParaCozinha(i) && !isItemParaChurrasco(i));

  const redirecionarBalcaoAberto = async (mensagemToast) => {
    if (window.isFechamentoImediatoBalcao) {
      window.isFechamentoImediatoBalcao = false;
      mostrarToast(mensagemToast);
    }
    if (isBalcao && !isFuncionarioPreCheck) {
      const estavaEmOutraAba = typeof abaAtiva === 'undefined' || abaAtiva !== 'ativos';
      if (estavaEmOutraAba && typeof switchTab === 'function') {
        await switchTab('ativos');
      }
      if ((estavaEmOutraAba || typeof subAbaAtiva === 'undefined' || subAbaAtiva !== 'balcao') && typeof switchSubTab === 'function') {
        switchSubTab('balcao');
      }
    }
  };

  if (itensCozinhaEmPreparo.length > 0) {
    const temChurrasco = itensCozinhaEmPreparo.some(i => isItemParaChurrasco(i));
    const temCozinha = itensCozinhaEmPreparo.some(i => isItemParaCozinha(i));
    const setorNome = (temCozinha && temChurrasco) ? 'COZINHA & CHURRASQUEIRA' : (temChurrasco ? 'CHURRASQUEIRA' : 'COZINHA');
    const iconeSetor = (temCozinha && temChurrasco) ? '🍳🥩' : (temChurrasco ? '🥩' : '🍳');

    // MODAL ESPECÍFICO PARA COZINHA / CHURRASQUEIRA
    const listaHtml = itensCozinhaEmPreparo.map(i => {
      const setorItem = isItemParaChurrasco(i) ? 'Churrasco' : 'Cozinha';
      const corBadge = isItemParaChurrasco(i) ? '#d35400' : '#e74c3c';
      return `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 6px 0; border-bottom: 1px solid rgba(0, 0, 0, 0.06);">
          <span style="font-weight: 600; color: #2c3e50;">• ${i.nome}</span>
          <div style="display: flex; gap: 6px; align-items: center;">
            <span style="background: ${corBadge}; color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.7rem; font-weight: bold;">${setorItem}</span>
            <span style="background: #2c3e50; color: white; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: bold;">${i.quantidade}x</span>
          </div>
        </div>
      `;
    }).join('');

    const tituloModal = isFuncionarioPreCheck ? `${setorNome} EM PREPARO` : `${setorNome} EM ANDAMENTO`;
    const perguntaTexto = isFuncionarioPreCheck
      ? `Este colaborador ainda possui <strong>${itensCozinhaEmPreparo.length} item(ns)</strong> em preparo.<br><br>Deseja <strong>acertar a diária e encerrar</strong> mesmo assim?`
      : (isBalcao 
        ? `Este pedido de <strong>BALCÃO</strong> possui <strong>${itensCozinhaEmPreparo.length} item(ns)</strong> em preparo na cozinha/churrasqueira.<br><br>Deseja <strong>fechar o pedido agora</strong> ou <strong>aguardar o preparo</strong>?`
        : `Existem <strong>${itensCozinhaEmPreparo.length} itens</strong> sendo preparados agora.<br>Deseja fechar a conta mesmo assim?`);

    const textoConfirmar = isFuncionarioPreCheck ? "Sim, Acertar Diária" : (isBalcao ? "Sim, Fechar Pedido" : "Sim, Fechar Conta");
    const textoCancelar = isFuncionarioPreCheck ? "Voltar" : (isBalcao ? "Não, Aguardar Preparo" : "Não, Esperar Cozinha");

    const msgHtml = `
      <div style="text-align: center; padding: 10px;">
        <div style="background: #fff5f5; width: 60px; height: 60px; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 15px;">
          <span style="font-size: 2.2rem;">${iconeSetor}</span>
        </div>
        <h3 style="color: #e74c3c; margin: 0 0 10px 0; font-size: 1.2rem;">${tituloModal}</h3>
        <p style="color: #636e72; font-size: 0.95rem; margin-bottom: 20px;">
          ${perguntaTexto}
        </p>
        <div style="background: #f8f9fa; padding: 12px 15px; border-radius: 12px; border-left: 4px solid #e74c3c; text-align: left; margin-bottom: 20px; max-height: 150px; overflow-y: auto;">
          <p style="font-size: 0.8rem; font-weight: bold; color: #e74c3c; margin-bottom: 8px; text-transform: uppercase;">${isFuncionarioPreCheck ? 'Itens ainda em preparo:' : 'Itens Pendentes:'}</p>
          ${listaHtml}
        </div>
      </div>
    `;

    const confirmou = await mostrarConfirmacao(
      msgHtml, 
      isFuncionarioPreCheck ? "Atenção: Colaborador com Preparo Ativo" : (isBalcao ? "Atenção: Balcão com Itens em Preparo" : "Atenção: Pedido Incompleto"), 
      textoConfirmar, 
      textoCancelar, 
      iconeSetor
    );

    if (!confirmou) {
      await redirecionarBalcaoAberto("⏳ Pedido de Balcão mantido em aberto para preparo!");
      return;
    }
  } else if (!isFuncionarioPreCheck && itensProntosNaoEntregues.length > 0) {
    const total = itensProntosNaoEntregues.length;
    const msgProntos = isBalcao
      ? `✅ A COZINHA/CHURRASQUEIRA já finalizou tudo! Há ${total} item(ns) pronto(s) aguardando entrega ao cliente. Deseja finalizar o pedido de Balcão agora?`
      : `✅ A COZINHA já finalizou tudo! No entanto, ainda há ${total} ${total === 1 ? 'item' : 'itens'} que não ${total === 1 ? 'foi marcado' : 'foram marcados'} como ENTREGUE${total === 1 ? '' : 'S'}. Deseja prosseguir com o fechamento?`;

    const confirmouProntos = await mostrarConfirmacao(
      msgProntos, 
      "Itens Prontos", 
      isBalcao ? "Sim, Finalizar Balcão" : "Sim, Prosseguir", 
      isBalcao ? "Não, Aguardar Entrega" : "Não, Cancelar", 
      "✅"
    );
    if (!confirmouProntos) {
      await redirecionarBalcaoAberto("⏳ Pedido mantido em aberto para entrega!");
      return;
    }
  }
  // ------------------------------------
  
  // Busca pagamentos já realizados para esta mesa
  if (dadosPrecarregados) {
    // Pedido novo de balcão imediato: não possui pagamentos parciais prévios
    const containerPagos = document.getElementById('fechamento-historico-pagamentos-container');
    if (containerPagos) containerPagos.style.display = 'none';
  } else {
    try {
      const resPagos = await fetch(`/api/pedidos/${idPedido}/pagamentos`);
      const pagamentos = await resPagos.json();
      const containerPagos = document.getElementById('fechamento-historico-pagamentos-container');
      const listaPagos = document.getElementById('fechamento-lista-pagamentos-admin');
      const totalPagoExib = document.getElementById('fechamento-total-ja-pago');

      if (pagamentos && pagamentos.length > 0) {
        if (containerPagos) containerPagos.style.display = 'block';
        const totalJaPago = pagamentos.reduce((s, p) => s + p.valor, 0);
        if (totalPagoExib) totalPagoExib.textContent = `R$ ${totalJaPago.toFixed(2)}`;
        if (listaPagos) {
          listaPagos.innerHTML = pagamentos.map((p, i) => `
            <div style="display:flex; justify-content:space-between; padding:2px 0; border-bottom:1px dashed #eee; color:#27ae60;">
              <span>${i+1}ª Parte (${p.forma_pagamento})</span>
              <span style="font-weight:bold;">R$ ${p.valor.toFixed(2)}</span>
            </div>
          `).join('');
        }
      } else {
        if (containerPagos) containerPagos.style.display = 'none';
      }
    } catch (e) { console.error("Erro ao carregar pagamentos:", e); }
  }

  // Marca todos como selecionados por padrão
  itensFechamentoAdmin.forEach(i => i.selecionadoFechamento = true);
  
  renderizarListaItensFechamento();
  
  const isFuncionario = !!pedidoParaFecharAdmin.is_funcionario || (pedidoParaFecharAdmin.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedidoParaFecharAdmin.mesa_numero || '');
  const funcNome = extrairNomeLimpoFuncionario(pedidoParaFecharAdmin);

  let titleHTML = '';
  if (isDelivery) {
      titleHTML = `Finalizar Delivery <span id="fechamento-mesa-admin">#${pedidoParaFecharAdmin.id}</span>`;
  } else if (isFuncionario) {
      titleHTML = `💼 Acerto de Diária: <span id="fechamento-mesa-admin">${funcNome}</span>`;
  } else if (isBalcao) {
      const numB = pedidoParaFecharAdmin.mesa_numero
        ? formatarTituloBalcaoLimpo(pedidoParaFecharAdmin.mesa_numero, true)
        : 'Balcão';
      titleHTML = `Finalizar Pedido <span id="fechamento-mesa-admin">${numB === 'Balcão' ? 'BALCÃO' : numB}</span>`;
  } else {
      const nomeMesa = typeof formatarNomeMesaHistorico === 'function' ? formatarNomeMesaHistorico(pedidoParaFecharAdmin) : (pedidoParaFecharAdmin.mesa_numero ? 'Mesa ' + pedidoParaFecharAdmin.mesa_numero : 'Mesa');
      titleHTML = `Finalizar e Liberar <span id="fechamento-mesa-admin">${nomeMesa}</span>`;
  }
  
  const spanMesaAdmin = document.getElementById('fechamento-mesa-admin');
  const tituloHeaderAdmin = document.getElementById('fechamento-titulo-admin') || (spanMesaAdmin ? spanMesaAdmin.parentElement : null);
  if (tituloHeaderAdmin) {
      tituloHeaderAdmin.innerHTML = titleHTML;
  }

  // CONTROLE VISUAL: Acerto de Diária (Staff) vs Divisão de Clientes
  const containerDiariaFunc = document.getElementById('container-acerto-diaria-funcionario');
  const blocoDivisaoClientes = document.getElementById('fechamento-bloco-divisao-clientes');
  const inputDiariaFunc = document.getElementById('fechamento-diaria-funcionario');

  if (isFuncionario) {
    if (containerDiariaFunc) containerDiariaFunc.style.display = 'block';
    if (blocoDivisaoClientes) blocoDivisaoClientes.style.display = 'none';
    if (inputDiariaFunc) {
      inputDiariaFunc.value = (pedidoParaFecharAdmin.valor_diaria && pedidoParaFecharAdmin.valor_diaria > 0)
        ? formatarMoedaInput(pedidoParaFecharAdmin.valor_diaria)
        : '';
    }
  } else {
    if (containerDiariaFunc) containerDiariaFunc.style.display = 'none';
    if (blocoDivisaoClientes) blocoDivisaoClientes.style.display = 'block';
    if (inputDiariaFunc) inputDiariaFunc.value = '';
  }

  const lblPagoParcial = document.getElementById('lbl-fechamento-pago-parcial');
  if (lblPagoParcial) {
      lblPagoParcial.textContent = isBalcao ? '(-) JÁ PAGO NESTE BALCÃO:' : (isDelivery ? '(-) JÁ PAGO NESTE DELIVERY:' : (isFuncionario ? '(-) JÁ PAGO PELO FUNCIONÁRIO:' : '(-) JÁ PAGO NESTA MESA:'));
  }

  const lblTaxaFechamento = document.getElementById('lbl-fechamento-taxa');
  if (lblTaxaFechamento) {
    if (isFuncionario) {
      lblTaxaFechamento.textContent = "Taxa de Serviço (Isenta):";
    } else if (isDelivery) {
      const taxaEntregaVal = (pedidoParaFecharAdmin && pedidoParaFecharAdmin.taxa_entrega !== undefined && pedidoParaFecharAdmin.taxa_entrega !== null)
        ? parseFloat(pedidoParaFecharAdmin.taxa_entrega)
        : 3.00;
      lblTaxaFechamento.textContent = `Taxa de Entrega (R$ ${taxaEntregaVal.toFixed(2)}):`;
    } else {
      lblTaxaFechamento.textContent = "Taxa de Serviço (10%):";
    }
  }
  
  let cobrarTaxaNoPedido = true;
  if (isFuncionario) {
    cobrarTaxaNoPedido = false;
    pedidosStatusTaxa[idPedido] = false;
    if (pedidoParaFecharAdmin) pedidoParaFecharAdmin.cobrar_taxa = false;
  } else if (pedidoParaFecharAdmin.cobrar_taxa !== undefined) {
    cobrarTaxaNoPedido = pedidoParaFecharAdmin.cobrar_taxa;
  } else if (pedidosStatusTaxa[idPedido] !== undefined) {
    cobrarTaxaNoPedido = pedidosStatusTaxa[idPedido];
  }
  
  const checkTaxaAdmin = document.getElementById('fechamento-taxa-admin');
  checkTaxaAdmin.checked = cobrarTaxaNoPedido;
  checkTaxaAdmin.disabled = isFuncionario;
  const acrescimoInicial = parseFloat(pedidoParaFecharAdmin.acrescimo) || 0;
  const descontoInicial = parseFloat(pedidoParaFecharAdmin.desconto) || 0;
  document.getElementById('fechamento-acrescimo-admin').value = acrescimoInicial > 0 ? formatarMoedaInput(acrescimoInicial) : '';
  document.getElementById('fechamento-desconto-admin').value = descontoInicial > 0 ? formatarMoedaInput(descontoInicial) : '';
  
  // MAPEA A FORMA DE PAGAMENTO PARA O SELECT DO ADMIN (Garante que Cartão/Cartao/Pix/Dinheiro fiquem pré-selecionados)
  const fpRaw = (pedidoParaFecharAdmin.forma_pagamento || pedidoParaFecharAdmin.metodo_pagamento || 'Dinheiro').trim();
  let fpFinal = 'Dinheiro';
  if (fpRaw.toLowerCase().includes('diária') || fpRaw.toLowerCase().includes('diaria')) {
    fpFinal = 'Desconto na Diária';
  } else if (fpRaw.toLowerCase() === 'pix' || fpRaw.toLowerCase().includes('pix')) {
    fpFinal = 'Pix';
  } else if (fpRaw === 'Cartão de Débito' || fpRaw.toLowerCase().includes('deb') || fpRaw.toLowerCase().includes('déb')) {
    fpFinal = 'Cartão de Débito';
  } else if (fpRaw === 'Cartão de Crédito' || fpRaw.toLowerCase().includes('cred') || fpRaw.toLowerCase().includes('créd') || fpRaw.toLowerCase().includes('cart')) {
    fpFinal = 'Cartão de Crédito';
  } else if (fpRaw.toLowerCase().includes('múltiplas') || fpRaw.toLowerCase().includes('multiplas')) {
    fpFinal = 'Múltiplas';
  } else if (fpRaw.toLowerCase().includes('dinh')) {
    fpFinal = 'Dinheiro';
  }

  const num_pessoas_ini = pedidoParaFecharAdmin.num_pessoas || 1;
  const selectForma = document.getElementById('fechamento-forma-admin');
  
  if (selectForma) {
    const optDiaria = selectForma.querySelector('option[value="Desconto na Diária"]');
    if (optDiaria) {
      optDiaria.hidden = !isFuncionario;
      optDiaria.disabled = !isFuncionario;
    }

    if (isFuncionario) {
      selectForma.value = 'Desconto na Diária';
      selectForma.disabled = false;
    } else {
      // SE VEIO DIVIDIDO DO GARÇOM
      if (fpFinal === 'Múltiplas' || (pedidoParaFecharAdmin.pagamentos_detalhados && num_pessoas_ini > 1)) {
          selectForma.value = 'Múltiplas';
          selectForma.disabled = true; // Trava pois é obrigatório usar o modal
      } 
      // SE É APENAS 1 PESSOA NO MOMENTO DE ABRIR
      else if (num_pessoas_ini === 1) {
          selectForma.value = (fpFinal === 'Múltiplas') ? 'Dinheiro' : fpFinal; // Previne erro lógico
          selectForma.disabled = false;
        
        // Remove 'Múltiplas' da tela temporariamente se num_pessoas = 1
        const optMulti = selectForma.querySelector('option[value="Múltiplas"]');
        if (optMulti) optMulti.disabled = true; 
    } 
    // SE O ADMIN JÁ TINHA COLOCADO > 1 PESSOA ANTES
    else {
        selectForma.value = fpFinal;
        selectForma.disabled = false;
        const optMulti = selectForma.querySelector('option[value="Múltiplas"]');
        if (optMulti) optMulti.disabled = false;
    }
    }
  }
  const inputRecebido = document.getElementById('fechamento-recebido-admin');
  let recebidoInicial = pedidoParaFecharAdmin.valor_recebido || '';
  if (!recebidoInicial && fpFinal === 'Dinheiro' && fpRaw.includes('Troco para R$')) {
      const match = fpRaw.match(/Troco para R\$ ([\d.]+)/);
      if (match && match[1]) {
          recebidoInicial = parseFloat(match[1]);
      }
  }
  inputRecebido.value = recebidoInicial;
  window.recebidoModificadoManualmente = !!recebidoInicial;
  inputRecebido.oninput = () => {
    window.recebidoModificadoManualmente = true;
    recalcularTotalFechamentoAdmin();
  };
  document.getElementById('fechamento-divisao-pessoas').value = pedidoParaFecharAdmin.num_pessoas || 1;
  
  // Reseta tipos de acréscimo e desconto para R$ ao abrir (Desativado por padrão)
  tipoAcrescimoAdmin = 'real';
  const checkTipoAcresc = document.getElementById('check-tipo-acrescimo');
  if (checkTipoAcresc) checkTipoAcresc.checked = false;
  const labelAcrescimo = document.getElementById('label-acrescimo-admin');
  if (labelAcrescimo) labelAcrescimo.textContent = 'Acréscimo (R$):';
  const inputAcrescimo = document.getElementById('fechamento-acrescimo-admin');
  if (inputAcrescimo) inputAcrescimo.placeholder = '0,00';

  tipoDescontoAdmin = 'real';
  const checkTipo = document.getElementById('check-tipo-desconto');
  if (checkTipo) checkTipo.checked = false;
  const labelDesconto = document.getElementById('label-desconto-admin');
  if (labelDesconto) labelDesconto.textContent = 'Desconto (R$):';
  const inputDesconto = document.getElementById('fechamento-desconto-admin');
  if (inputDesconto) inputDesconto.placeholder = '0,00';

  const pagoParcial = pedidoParaFecharAdmin.pago_parcial || 0;
  const elPagoContainer = document.getElementById('fechamento-pago-parcial-container');
  const elPagoValor = document.getElementById('fechamento-pago-parcial-admin');
  if (elPagoContainer && elPagoValor) {
    if (pagoParcial > 0) {
      elPagoValor.textContent = pagoParcial.toFixed(2);
      elPagoContainer.style.display = 'block';
    } else {
      elPagoContainer.style.display = 'none';
    }
  }

  recalcularTotalFechamentoAdmin();
  
  // RESET DA SELEÇÃO AO ABRIR (Sempre seleciona a próxima pessoa que falta pagar)
  pessoaSelecionadaFechamento = null; 

  renderizarAssentosFechamento();
  document.getElementById('modal-fechamento-admin').style.display = 'flex';
  document.body.classList.add('modal-open');
}

function renderizarListaItensFechamento() {
  const container = document.getElementById('fechamento-itens-lista-admin');
  if (!container) return;
  
  container.innerHTML = itensFechamentoAdmin.map((item, index) => `
    <div style="display: flex; align-items: center; gap: 10px; padding: 8px; border-bottom: 1px solid #f0f0f0; font-size: 0.85rem; ${item.status === 'entregue' ? 'background: #f0fff4;' : ''}">
      <input type="checkbox" ${item.selecionadoFechamento ? 'checked' : ''} onchange="alternarItemFechamento(${index})" style="width:18px; height:18px; cursor: pointer;">
      <img src="${obterImagemItemAdmin(item) || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" style="width: 35px; height: 35px; border-radius: 6px; object-fit: cover; border: 1px solid #eee; flex-shrink: 0;">
      <div style="flex-grow: 1; display: flex; flex-direction: column;">
        <span style="font-weight: 600; color: #1e293b;">${item.quantidade}x ${item.nome}</span>
        ${item.observacao ? `<small style="color: #d35400; font-weight: bold; font-size: 0.7rem;">📝 ${item.observacao}</small>` : ''}
      </div>
      <span style="font-weight: 800; color: #2c3e50; white-space: nowrap;">R$ ${(item.preco * item.quantidade).toFixed(2)}</span>
    </div>
  `).join('');
}

function alternarItemFechamento(index) {
  itensFechamentoAdmin[index].selecionadoFechamento = !itensFechamentoAdmin[index].selecionadoFechamento;
  recalcularTotalFechamentoAdmin();
}

function selecionarTodosItensFechamento(selecionar) {
  itensFechamentoAdmin.forEach(i => i.selecionadoFechamento = selecionar);
  renderizarListaItensFechamento();
  recalcularTotalFechamentoAdmin();
}

function mudarPessoasFechamento(delta) {
  const input = document.getElementById('fechamento-divisao-pessoas');
  if (!input) return;

  // TRAVA DE SEGURANÇA: Não permite mudar pessoas se houver pagamento parcial
  const pagoParcial = (pedidoParaFecharAdmin && pedidoParaFecharAdmin.pago_parcial) ? pedidoParaFecharAdmin.pago_parcial : 0;
  if (pagoParcial > 0) {
    mostrarAlerta("⚠️ Esta mesa já possui pagamentos parciais registrados. Para alterar o número de pessoas, é necessário concluir o fechamento atual.", "Ação Bloqueada");
    return;
  }

  let val = parseInt(input.value) || 1;
  val += delta;
  if (val < 1) val = 1;
  input.value = val;

  // SALVA O NÚMERO DE PESSOAS NO BANCO IMEDIATAMENTE (Sticky)
  if (pedidoParaFecharAdmin) {
    atualizarPessoasPedido(pedidoParaFecharAdmin.id, val);
  }

  // Lógica Dinâmica: Ativa/Desativa a opção "Múltiplas" baseado no número de pessoas
  const selectForma = document.getElementById('fechamento-forma-admin');
  if (selectForma) {
    const optMulti = selectForma.querySelector('option[value="Múltiplas"]');
    
    if (val > 1) {
      if (optMulti) optMulti.disabled = false;
      // Seleciona automaticamente para facilitar, mas deixa livre para mudar
      if (selectForma.value !== 'Múltiplas') {
          selectForma.value = 'Múltiplas';
      }
      selectForma.disabled = false; 
    } else {
      if (selectForma.value === 'Múltiplas') {
        selectForma.value = 'Dinheiro';
      }
      selectForma.disabled = false;
      if (optMulti) optMulti.disabled = true; // Esconde se for só 1 pessoa
    }
  }

  recalcularTotalFechamentoAdmin();
}

async function confirmarCancelamentoDesdeFechamento() {
  if (!pedidoParaFecharAdmin) return;
  
  const isDelivery = pedidoParaFecharAdmin.garcom_id === 'DELIVERY';
  const isMesaAdmin = (pedidoParaFecharAdmin.mesa_id !== null && pedidoParaFecharAdmin.mesa_id !== undefined && pedidoParaFecharAdmin.mesa_id !== '') && (pedidoParaFecharAdmin.mesa_tipo !== 'balcao');
  const isBalcao = !isDelivery && (
    window.isFechamentoImediatoBalcao ||
    isPedidoBalcao(pedidoParaFecharAdmin)
  );

  const pagoParcial = pedidoParaFecharAdmin.pago_parcial || 0;
  if (pagoParcial > 0) {
    const nomeDestino = isDelivery ? "Este delivery" : (isBalcao ? "Este balcão" : "Esta mesa");
    return await mostrarAlerta(`⚠️ ${nomeDestino} já possui pagamentos parciais (R$ ${pagoParcial.toFixed(2)}). Não é possível cancelar o pedido inteiro. Você deve concluir o recebimento ou estornar os pagamentos manualmente no banco.`, "Aviso de Segurança", "⚠️");
  }

  // NOVA TRAVA: Verifica se existem itens já entregues (servidos)
  const temEntregues = itensFechamentoAdmin.some(i => i.status === 'entregue');
  let mensagemConfirmacao = isDelivery
    ? "⚠️ DESEJA REALMENTE CANCELAR ESTE DELIVERY?\n\nO pedido será cancelado e irá para o histórico como CANCELADO."
    : (isBalcao
        ? "⚠️ DESEJA REALMENTE CANCELAR ESTE PEDIDO DE BALCÃO?\n\nO balcão será liberado e o pedido irá para o histórico como CANCELADO."
        : "⚠️ DESEJA REALMENTE CANCELAR TODO O PEDIDO?\n\nA mesa será liberada e o pedido irá para o histórico como CANCELADO.");
  
  if (temEntregues) {
    const localTexto = isDelivery ? "NESTE DELIVERY" : (isBalcao ? "NESTE BALCÃO" : "NESTA MESA");
    mensagemConfirmacao = `🚨 ATENÇÃO: EXISTEM ITENS JÁ SERVIDOS ${localTexto}!\n\nSe você cancelar, esses produtos terão saído do estoque sem registro de venda. \n\nCONFIRMA O CANCELAMENTO MESMO ASSIM?`;
  }

  if (await mostrarConfirmacao(mensagemConfirmacao, temEntregues ? "ALERTA CRÍTICO" : "Atenção", "SIM, CANCELAR", "NÃO")) {
    const idParaCancelar = pedidoParaFecharAdmin.id;
    pedidosCanceladosRecentemente.add(Number(idParaCancelar));
    setTimeout(() => pedidosCanceladosRecentemente.delete(Number(idParaCancelar)), 20000);
    fecharModalFechamentoAdmin(true);
    fecharModalOpcoes();
    pedidoParaFecharAdmin = null;
    try {
      const res = await fetch(`/api/pedidos/${idParaCancelar}/status`, { 
        method: 'PUT', 
        headers: { 'Content-Type': 'application/json' }, 
        body: JSON.stringify({ status: 'cancelado' }),
        showLoadingTitle: isDelivery ? "Cancelando Delivery..." : (isBalcao ? "Cancelando Balcão..." : "Cancelando Pedido..."),
        showLoadingMsg: isDelivery 
          ? "Processando o cancelamento do delivery, aguarde por favor..." 
          : (isBalcao ? "Cancelando o pedido e liberando o balcão, aguarde por favor..." : "Cancelando o pedido e liberando a mesa, aguarde por favor...")
      });
      if (res.ok) { 
        carregarPedidos(); 
      } else {
        pedidosCanceladosRecentemente.delete(Number(idParaCancelar));
        mostrarAlerta("Erro ao cancelar pedido.");
      }
    } catch (e) {
      pedidosCanceladosRecentemente.delete(Number(idParaCancelar));
      mostrarAlerta("Erro de conexão ao cancelar.");
    }
  }
}

function recalcularTotalFechamentoAdmin() {
  const formaPagamento = document.getElementById('fechamento-forma-admin')?.value || 'Dinheiro';
  if (formaPagamento !== 'Dinheiro') {
    const inputRecebido = document.getElementById('fechamento-recebido-admin');
    if (inputRecebido) inputRecebido.value = '';
    window.recebidoModificadoManualmente = false;
  }

  const selecionados = itensFechamentoAdmin.filter(i => i.selecionadoFechamento);
  subtotalConsumoAdmin = selecionados.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);

  const isFuncionarioFechamento = !!pedidoParaFecharAdmin && (!!pedidoParaFecharAdmin.is_funcionario || (pedidoParaFecharAdmin.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedidoParaFecharAdmin.mesa_numero || ''));
  const cobrarTaxa = isFuncionarioFechamento ? false : document.getElementById('fechamento-taxa-admin').checked;
  const isDelivery = (pedidoParaFecharAdmin && pedidoParaFecharAdmin.garcom_id === 'DELIVERY');
  const taxaEntregaVal = (pedidoParaFecharAdmin && pedidoParaFecharAdmin.taxa_entrega !== undefined && pedidoParaFecharAdmin.taxa_entrega !== null)
    ? parseFloat(pedidoParaFecharAdmin.taxa_entrega)
    : 3.00;
  const taxa = cobrarTaxa ? (isDelivery ? taxaEntregaVal : subtotalConsumoAdmin * 0.10) : 0;
  const rawAcrescimo = document.getElementById('fechamento-acrescimo-admin')?.value;
  const acrescimoInput = tipoAcrescimoAdmin === 'porcentagem'
    ? (parseFloat(rawAcrescimo) || 0)
    : converterMoedaParaFloat(rawAcrescimo);
  let acrescimo = acrescimoInput;
  if (tipoAcrescimoAdmin === 'porcentagem') {
    acrescimo = subtotalConsumoAdmin * (acrescimoInput / 100);
  }

  const rawDesconto = document.getElementById('fechamento-desconto-admin')?.value;
  const descontoInput = tipoDescontoAdmin === 'porcentagem'
    ? (parseFloat(rawDesconto) || 0)
    : converterMoedaParaFloat(rawDesconto);
  let desconto = descontoInput;
  if (tipoDescontoAdmin === 'porcentagem') {
    desconto = (subtotalConsumoAdmin + taxa + acrescimo) * (descontoInput / 100);
  }

  // BUSCA O VALOR JÁ PAGO SALVO NO OBJETO DO PEDIDO
  const pagoParcial = (pedidoParaFecharAdmin && pedidoParaFecharAdmin.pago_parcial) ? pedidoParaFecharAdmin.pago_parcial : 0;

  // O SALDO RESTANTE agora é o Total Bruto (itens+taxa+acres-desc) MENOS o que já foi pago antecipadamente
  const totalBruto = (subtotalConsumoAdmin + taxa + acrescimo - desconto);
  const saldoRestante = Math.max(0, totalBruto - pagoParcial);

  // Se o usuário não modificou o campo manualmente, mantém o valor recebido vazio (limpo)
  if (!window.recebidoModificadoManualmente) {
    document.getElementById('fechamento-recebido-admin').value = '';
  }

  const recebido = parseFloat(document.getElementById('fechamento-recebido-admin').value) || 0;
  const pessoas = parseInt(document.getElementById('fechamento-divisao-pessoas').value) || 1;
  const valorPessoa = saldoRestante / pessoas;
  
  const trocoTotal = recebido > saldoRestante ? recebido - saldoRestante : 0;
  const trocoCota = (recebido > valorPessoa && pessoas > 1) ? recebido - valorPessoa : 0;

  document.getElementById('fechamento-subtotal-admin').textContent = subtotalConsumoAdmin.toFixed(2);
  document.getElementById('fechamento-taxa-valor-admin').textContent = taxa.toFixed(2);
  
  // Exibe o Saldo Real que falta pagar
  document.getElementById('fechamento-total-admin').textContent = saldoRestante.toFixed(2);
  document.getElementById('fechamento-valor-pessoa-admin').textContent = valorPessoa.toFixed(2);

  const elTroco = document.getElementById('fechamento-troco-admin');
  if (pessoas > 1) {
      elTroco.style.fontSize = "0.9rem";
      elTroco.innerHTML = `Cota: <strong>R$ ${trocoCota.toFixed(2)}</strong><br><small style="opacity:0.6">Total: R$ ${trocoTotal.toFixed(2)}</small>`;
  } else {
      elTroco.style.fontSize = "1.1rem";
      elTroco.textContent = trocoTotal.toFixed(2);
  }

  // ATUALIZAÇÃO DOS NOVOS BOTÕES DE AÇÃO DIRETA
  const btnCota = document.getElementById('btn-pagar-cota-admin');
  const btnTudo = document.getElementById('btn-pagar-tudo-admin');
  const lblCota = document.getElementById('lbl-valor-cota-btn');
  const lblTudo = document.getElementById('lbl-valor-tudo-btn');
  const lblTextoTudo = document.getElementById('lbl-pagar-tudo-texto');
  const containerBotoes = document.getElementById('container-botoes-fechamento-dinamico');

  if (btnCota && btnTudo) {
    if (pessoas > 1) {
      btnCota.style.display = 'block';
      containerBotoes.style.gridTemplateColumns = '1fr 1fr';
      if (lblCota) lblCota.textContent = `R$ ${valorPessoa.toFixed(2)}`;
    } else {
      btnCota.style.display = 'none';
      containerBotoes.style.gridTemplateColumns = '1fr';
    }
    const isFuncionario = !!pedidoParaFecharAdmin && (!!pedidoParaFecharAdmin.is_funcionario || (pedidoParaFecharAdmin.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedidoParaFecharAdmin.mesa_numero || ''));

    if (isFuncionario) {
      const rawDiaria = document.getElementById('fechamento-diaria-funcionario')?.value;
      const diariaVal = converterMoedaParaFloat(rawDiaria) || 0;
      const lblDiariaBruta = document.getElementById('lbl-diaria-bruta-valor');
      if (lblDiariaBruta) lblDiariaBruta.textContent = diariaVal > 0 ? formatarMoedaInput(diariaVal) : '0,00';

      const lblDiariaConsumo = document.getElementById('lbl-diaria-consumo-valor');
      if (lblDiariaConsumo) lblDiariaConsumo.textContent = `- R$ ${saldoRestante.toFixed(2)}`;

      const saldoLiquidoColaborador = diariaVal - saldoRestante;
      const lblResultadoTitulo = document.getElementById('lbl-diaria-resultado-titulo');
      const lblResultadoValor = document.getElementById('lbl-diaria-resultado-valor');

      if (lblResultadoTitulo && lblResultadoValor) {
        if (saldoLiquidoColaborador >= 0) {
          lblResultadoTitulo.textContent = '💰 LÍQUIDO A PAGAR AO COLABORADOR:';
          lblResultadoTitulo.style.color = '#15803d';
          lblResultadoValor.textContent = `R$ ${saldoLiquidoColaborador.toFixed(2)}`;
          lblResultadoValor.style.color = '#15803d';
        } else {
          lblResultadoTitulo.textContent = '⚠️ SALDO DEVEDOR DO COLABORADOR:';
          lblResultadoTitulo.style.color = '#dc2626';
          lblResultadoValor.textContent = `R$ ${Math.abs(saldoLiquidoColaborador).toFixed(2)}`;
          lblResultadoValor.style.color = '#dc2626';
        }
      }

      btnCota.style.display = 'none';
      containerBotoes.style.gridTemplateColumns = '1fr';
      if (lblTextoTudo) lblTextoTudo.textContent = 'CONFIRMAR ACERTO & LIBERAR';
      if (lblTudo) {
        if (diariaVal > 0) {
          lblTudo.textContent = saldoLiquidoColaborador >= 0
            ? `PAGAR R$ ${saldoLiquidoColaborador.toFixed(2)}`
            : `RECEBER R$ ${Math.abs(saldoLiquidoColaborador).toFixed(2)}`;
        } else {
          lblTudo.textContent = `CONSUMO R$ ${saldoRestante.toFixed(2)}`;
        }
      }
    } else {
      const txtTrocoTudo = trocoTotal > 0 ? ` | TROCO: R$ ${trocoTotal.toFixed(2)}` : '';
      if (lblTudo) lblTudo.textContent = `R$ ${saldoRestante.toFixed(2)}${txtTrocoTudo}`;
      
      if (lblTextoTudo) lblTextoTudo.textContent = isDelivery ? 'FINALIZAR E LIBERAR DELIVERY' : 'FINALIZAR TUDO';
    }
  }

  // CONTROLE DINÂMICO DE VISIBILIDADE DO TROCO
  const secaoTroco = document.getElementById('secao-troco-admin');
  const inputRecebido = document.getElementById('fechamento-recebido-admin');

  if (secaoTroco) {
      const estavaEscondido = secaoTroco.style.display === 'none';
      const isFuncionario = !!pedidoParaFecharAdmin && (!!pedidoParaFecharAdmin.is_funcionario || (pedidoParaFecharAdmin.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedidoParaFecharAdmin.mesa_numero || ''));
      secaoTroco.style.display = (formaPagamento === 'Dinheiro' && !isFuncionario) ? 'block' : 'none';
      
      // SÓ FOCA se a seção acabou de aparecer (evita perder o foco enquanto digita)
      if (formaPagamento === 'Dinheiro' && estavaEscondido && inputRecebido) {
          setTimeout(() => {
              inputRecebido.focus();
              inputRecebido.select();
          }, 50);
      }
  }

  // Chama a renderização dos assentos de forma unificada
  renderizarAssentosFechamento();
}

let pessoaSelecionadaFechamento = null;

function selecionarPessoaDivisao(index) {
  console.log("👉 Selecionando pessoa:", index);
  pessoaSelecionadaFechamento = index;
  renderizarAssentosFechamento(); // Re-renderiza com o novo destaque
  mostrarToast(`🎯 Cobrando da PESSOA ${index}`);
}

async function renderizarAssentosFechamento() {
  const gridAssentos = document.getElementById('fechamento-grid-assentos');
  if (!gridAssentos) return;

  // numRestantes é o que está no input (pessoas que ainda faltam pagar)
  const numRestantes = parseInt(document.getElementById('fechamento-divisao-pessoas').value) || 1;
  const progressoTxt = document.getElementById('txt-progresso-divisao');
  const progressoPerc = document.getElementById('perc-progresso-divisao');
  const progressoBarra = document.getElementById('barra-progresso-divisao');

  try {
    const res = await fetch(`/api/pedidos/${pedidoParaFecharAdmin.id}/pagamentos`);
    const pagamentos = await res.json();
    const pagosCount = pagamentos ? pagamentos.length : 0;

    // O TOTAL real de pessoas é quem já pagou + quem falta pagar
    const totalPessoasOriginal = pagosCount + numRestantes;

    // Atualiza Barra de Progresso
    if (progressoBarra) {
      const percentual = Math.min(100, Math.round((pagosCount / totalPessoasOriginal) * 100));
      if (progressoTxt) progressoTxt.textContent = `Pagamento: ${pagosCount} de ${totalPessoasOriginal} ${totalPessoasOriginal > 1 ? 'pessoas' : 'pessoa'}`;
      if (progressoPerc) progressoPerc.textContent = `${percentual}%`;
      progressoBarra.style.width = `${percentual}%`;
    }

    // Lógica de Seleção: Foca no próximo que falta pagar (sempre logo após os já pagos)
    if (pessoaSelecionadaFechamento === null || pessoaSelecionadaFechamento <= pagosCount || pessoaSelecionadaFechamento > totalPessoasOriginal) {
      pessoaSelecionadaFechamento = (pagosCount < totalPessoasOriginal) ? pagosCount + 1 : totalPessoasOriginal;
    }

    let html = '';
    for (let i = 1; i <= totalPessoasOriginal; i++) {
      let bg = '#fff';
      let border = '#ffcc80';
      let corTexto = '#d35400';
      let icone = '👤';
      let cursor = 'pointer';
      let onclick = `onclick="selecionarPessoaDivisao(${i})"`;
      let escala = '1';
      let sombra = 'none';

      if (i <= pagosCount) {
        // JÁ PAGO
        bg = '#27ae60';
        border = '#219150';
        corTexto = '#fff';
        icone = '✅';
        cursor = 'default';
        onclick = ''; 
      } else if (i === pessoaSelecionadaFechamento) {
        // SELECIONADO ATUAL
        bg = '#e67e22';
        border = '#d35400';
        corTexto = '#fff';
        icone = '🎯';
        escala = '1.15';
        sombra = '0 6px 12px rgba(230, 126, 34, 0.4)';
      }

      html += `
        <div ${onclick} style="width: 50px; height: 55px; background: ${bg}; border: 3px solid ${border}; border-radius: 12px; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: ${cursor}; transition: 0.2s all; transform: scale(${escala}); box-shadow: ${sombra}; z-index: ${i === pessoaSelecionadaFechamento ? '10' : '1'};">
          <span style="font-size: 1.1rem;">${icone}</span>
          <span style="font-size: 0.75rem; font-weight: 900; color: ${corTexto};">P${i}</span>
        </div>
      `;
    }
    gridAssentos.innerHTML = html;
  } catch (e) { console.error("Erro ao renderizar:", e); }
}

let isConfirmandoPagamentoAdmin = false;
async function confirmarPagamentoAdmin(modo = 'tudo') {
  if (isConfirmandoPagamentoAdmin) return;
  isConfirmandoPagamentoAdmin = true;
  try {
  const idPedido = pedidoParaFecharAdmin.id;
  const idMesa = pedidoParaFecharAdmin.mesa_id;
  const selecionados = itensFechamentoAdmin.filter(i => i.selecionadoFechamento);

  if (selecionados.length === 0) return await mostrarAlerta("Selecione pelo menos um item para pagar!", "Aviso", "⚠️");

  const subtotalLocal = selecionados.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
  const todosItensSelecionados = selecionados.length === itensFechamentoAdmin.length;

  const forma_pagamento = document.getElementById('fechamento-forma-admin').value;
  const rawAcrescimo = document.getElementById('fechamento-acrescimo-admin')?.value;
  const acrescimoInput = tipoAcrescimoAdmin === 'porcentagem'
    ? (parseFloat(rawAcrescimo) || 0)
    : converterMoedaParaFloat(rawAcrescimo);
  let acrescimo = acrescimoInput;
  if (tipoAcrescimoAdmin === 'porcentagem') {
    acrescimo = subtotalLocal * (acrescimoInput / 100);
  }

  const rawDesconto = document.getElementById('fechamento-desconto-admin')?.value;
  const descontoInput = tipoDescontoAdmin === 'porcentagem'
    ? (parseFloat(rawDesconto) || 0)
    : converterMoedaParaFloat(rawDesconto);
  const isFuncionario = !!pedidoParaFecharAdmin && (!!pedidoParaFecharAdmin.is_funcionario || (pedidoParaFecharAdmin.mesa_tipo === 'funcionario') || /^(func|staff|f-)/i.test(pedidoParaFecharAdmin.mesa_numero || ''));
  const cobrarTaxa = isFuncionario ? false : document.getElementById('fechamento-taxa-admin').checked;
  const taxaServico = cobrarTaxa ? subtotalLocal * 0.10 : 0;

  let desconto = descontoInput;
  if (tipoDescontoAdmin === 'porcentagem') {
    desconto = (subtotalLocal + taxaServico + acrescimo) * (descontoInput / 100);
  }

  const valor_recebido = parseFloat(document.getElementById('fechamento-recebido-admin').value) || 0;
  const num_pessoas = parseInt(document.getElementById('fechamento-divisao-pessoas').value) || 1;
  const pagoParcial = (pedidoParaFecharAdmin && pedidoParaFecharAdmin.pago_parcial) ? pedidoParaFecharAdmin.pago_parcial : 0;

  const total = (subtotalLocal + taxaServico + acrescimo - desconto) - pagoParcial;
  const valor_por_pessoa = total / num_pessoas;

  const funcNome = pedidoParaFecharAdmin ? extrairNomeLimpoFuncionario(pedidoParaFecharAdmin) : 'Colaborador';
  let valorDiaria = 0;
  let valorLiquidoFuncionario = 0;
  if (isFuncionario) {
    const rawDiaria = document.getElementById('fechamento-diaria-funcionario')?.value;
    valorDiaria = converterMoedaParaFloat(rawDiaria) || 0;
    valorLiquidoFuncionario = valorDiaria - total;
  }

  // VALIDAÇÃO OBRIGATÓRIA DA DIÁRIA PARA FUNCIONÁRIO
  if (modo !== 'imprimir' && isFuncionario) {
    if (!valorDiaria || valorDiaria <= 0) {
      await mostrarAlerta("⚠️ Por favor, informe o valor da diária combinada do colaborador para realizar o acerto!", "Aviso", "⚠️");
      const inputDiaria = document.getElementById('fechamento-diaria-funcionario');
      if (inputDiaria) { 
        inputDiaria.focus(); 
        inputDiaria.select(); 
      }
      return;
    }
  }
  
  // CORREÇÃO DO TROCO: Se for apenas 1 cota, calcula troco sobre a cota. Se for tudo, sobre o total.
  const valorParaTroco = (modo === 'cota') ? valor_por_pessoa : total;
  const troco = valor_recebido > valorParaTroco ? valor_recebido - valorParaTroco : 0;

  // VALIDAÇÃO OBRIGATÓRIA PARA DINHEIRO
  // Só valida se for pagamento em dinheiro E (for pagamento de 1 cota OU fechamento total de apenas 1 pessoa)
  // Se for "FECHAR TUDO" com mais de 1 pessoa, o sistema abrirá o multi-pagamento e não precisa validar aqui.
  const isPagamentoUnicoDinheiro = forma_pagamento === 'Dinheiro' && (modo === 'cota' || (modo === 'tudo' && num_pessoas === 1));

  if (modo !== 'imprimir' && isPagamentoUnicoDinheiro) {
    const valorComparar = modo === 'cota' ? valor_por_pessoa : total;
    if (!valor_recebido || valor_recebido <= 0) {
      await mostrarAlerta("⚠️ O campo 'Valor Recebido' é obrigatório para pagamentos em Dinheiro!", "Aviso", "⚠️");
      const inputRec = document.getElementById('fechamento-recebido-admin');
      if (inputRec) { inputRec.focus(); inputRec.select(); }
      return;
    }
    if (valor_recebido < valorComparar) {
      await mostrarAlerta(`⚠️ Valor insuficiente! O valor a pagar é R$ ${valorComparar.toFixed(2)} e você informou R$ ${valor_recebido.toFixed(2)}.`, "Aviso", "⚠️");
      const inputRec = document.getElementById('fechamento-recebido-admin');
      if (inputRec) { inputRec.focus(); inputRec.select(); }
      return;
    }
  }

  // MODO: APENAS IMPRIMIR PRÉ-CONTA
  if (modo === 'imprimir') {
    const pedidoParcialMock = {
      ...pedidoParaFecharAdmin,
      num_pessoas: num_pessoas,
      valor_por_pessoa: valor_por_pessoa,
      acrescimo: acrescimo,
      desconto: desconto,
      cobrar_taxa: cobrarTaxa,
      pago_parcial: pagoParcial,
      isImpressaoParcialMesa: true,
      total: (subtotalLocal + taxaServico + acrescimo - desconto),
      valor_diaria: valorDiaria,
      valor_liquido_funcionario: valorLiquidoFuncionario
    };
    
    (async () => {
      const htmlPrevia = await imprimirCupom(pedidoParcialMock, selecionados, true);
      document.getElementById('conteudo-previa-bobina').innerHTML = htmlPrevia;
      
      const btnReal = document.getElementById('btn-imprimir-real-previa');
      btnReal.onclick = function() {
        imprimirCupom(pedidoParcialMock, selecionados);
        fecharPreviaCupom();
      };
      
      document.getElementById('titulo-modal-previa').innerText = '📄 Prévia do Cupom (Pré-Conta)';
      document.getElementById('modal-previa-cupom').style.display = 'flex';
    })();
    
    isConfirmandoPagamentoAdmin = false;
    return;
  }

  try {
    const isDeliveryModal = pedidoParaFecharAdmin && pedidoParaFecharAdmin.garcom_id === 'DELIVERY';
    const isRetiradaModal = isDeliveryModal && isPedidoRetiradaLocal(pedidoParaFecharAdmin);
    const isComandaModal = pedidoParaFecharAdmin && !isDeliveryModal && isPedidoOuMesaComanda(pedidoParaFecharAdmin);
    const isBalcaoModal = pedidoParaFecharAdmin && !isDeliveryModal && (
      window.isFechamentoImediatoBalcao ||
      isPedidoBalcao(pedidoParaFecharAdmin)
    );
    const localNomeModal = isFuncionario
      ? `Funcionário: ${funcNome}`
      : (isDeliveryModal
          ? (isRetiradaModal ? `Retirada #${idPedido}` : `DELIVERY #${idPedido}`)
          : (isBalcaoModal
              ? formatarNomeLimpoMesaOuComanda(pedidoParaFecharAdmin?.mesa_numero || 'Balcão', false, pedidoParaFecharAdmin)
              : formatarNomeLimpoMesaOuComanda(pedidoParaFecharAdmin?.mesa_numero || (idMesa ? String(idMesa) : ''), isComandaModal, pedidoParaFecharAdmin)));

    // MODO: PAGAR APENAS UMA COTA (FRAÇÃO)
    if (modo === 'cota') {
      let historicoAtual = [];
      try {
        const resH = await fetch(`/api/pedidos/${idPedido}/pagamentos`);
        if (resH.ok) historicoAtual = await resH.json();
      } catch(e) {}
      
      const proximaParte = historicoAtual.length + 1;

      window.adminPagamentoParcialPedidoId = idPedido;
      setTimeout(() => { if (String(window.adminPagamentoParcialPedidoId) === String(idPedido)) window.adminPagamentoParcialPedidoId = null; }, 7000);
      
      const resFracao = await fetch(`/api/pedidos/${idPedido}/pagamento-fracao`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          mesa_id: idMesa, 
          valor_pago: valor_por_pessoa,
          forma_pagamento, 
          num_pessoas_restantes: Math.max(1, num_pessoas - 1),
          recebido: valor_recebido, // ENVIA O RECEBIDO REAL
          troco: troco             // ENVIA O TROCO REAL
        })
      });

      if (resFracao.ok) {
        const valorCotaFmt = formatarValorNotificacaoBR(valor_por_pessoa);
        const formaCotaTxt = forma_pagamento ? ` (${forma_pagamento})` : '';
        mostrarToast(`✅ Parte ${proximaParte} paga • R$ ${valorCotaFmt}${formaCotaTxt}`);
        adicionarNotificacao('💳 PAGAMENTO PARCIAL', `${localNomeModal} (#${idPedido}) • Parte ${proximaParte}: R$ ${valorCotaFmt}${formaCotaTxt}`, '💳');
        const pedidoMock = {
          ...pedidoParaFecharAdmin,
          num_pessoas: num_pessoas,
          valor_por_pessoa: valor_por_pessoa,
          acrescimo: acrescimo,
          desconto: desconto,
          cobrar_taxa: cobrarTaxa,
          pago_parcial: pedidoParaFecharAdmin.pago_parcial || 0,
          forma_pagamento: forma_pagamento,
          valor_recebido: valor_recebido,
          troco: troco,
          isFracaoPagamento: true,
          total: (subtotalLocal + taxaServico + acrescimo - desconto),
          pagamentos_detalhados_lista: [{ // Adiciona à lista para o cupom ler na hora
            forma_pagamento: forma_pagamento,
            valor: valor_por_pessoa,
            recebido: valor_recebido,
            troco: troco
          }]
        };
        imprimirCupom(pedidoMock, itensFechamentoAdmin);
        fecharModalFechamentoAdmin(true);
        await carregarStatusCaixa();
        setTimeout(() => carregarPedidos(), 300);
        return;
      }
    }

    // MODO: FECHAMENTO TOTAL OU PARCIAL POR ITENS
    if (!todosItensSelecionados) {
      window.adminPagamentoParcialPedidoId = idPedido;
      window.ultimaMesaLiberadaPeloAdmin = idMesa;
      setTimeout(() => {
        if (String(window.adminPagamentoParcialPedidoId) === String(idPedido)) window.adminPagamentoParcialPedidoId = null;
        if (String(window.ultimaMesaLiberadaPeloAdmin) === String(idMesa)) window.ultimaMesaLiberadaPeloAdmin = null;
      }, 7000);

      // PAGAMENTO PARCIAL POR ITENS
      const resParcial = await fetch(`/api/pedidos/${idPedido}/pagamento-parcial`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          mesa_id: idMesa, 
          itens: selecionados,
          forma_pagamento, 
          acrescimo, 
          desconto, 
          valor_recebido, 
          troco, 
          total,
          num_pessoas,
          valor_por_pessoa
        })
      });

      if (!resParcial.ok) throw new Error("Erro no pagamento parcial");

      const valorParcialFmt = formatarValorNotificacaoBR(total);
      const formaParcialTxt = forma_pagamento ? ` (${forma_pagamento})` : '';
      mostrarToast(`✅ Pagamento parcial pago • R$ ${valorParcialFmt}${formaParcialTxt}`);
      adicionarNotificacao('💳 PAGAMENTO PARCIAL', `${localNomeModal} (#${idPedido}) • Itens: R$ ${valorParcialFmt}${formaParcialTxt}`, '💳');
      imprimirCupomParcialItens(pedidoParaFecharAdmin, selecionados, total, cobrarTaxa);
    } else {
      // FECHAMENTO TOTAL DA MESA
      let formasPagamentoPessoas = null;
      let finalFormaPagamento = forma_pagamento;
      
      if (num_pessoas > 1 && modo === 'tudo') {
        // Tenta usar os pagamentos detalhados enviados pelo garçom primeiro
        let pagamentosGarcom = null;
        if (pedidoParaFecharAdmin.pagamentos_detalhados) {
            try {
                pagamentosGarcom = typeof pedidoParaFecharAdmin.pagamentos_detalhados === 'string' 
                                            ? JSON.parse(pedidoParaFecharAdmin.pagamentos_detalhados) 
                                            : pedidoParaFecharAdmin.pagamentos_detalhados;
                console.log("💰 Usando pagamentos detalhados definidos pelo garçom:", pagamentosGarcom);
            } catch (e) {
                console.error("Erro ao fazer parse de pagamentos_detalhados:", e);
            }
        }
        
        // SEMPRE abre o modal para conferência (seja do garçom ou novo)
        formasPagamentoPessoas = await mostrarModalMultiPagamento(num_pessoas, valor_por_pessoa, pagamentosGarcom);
        if (!formasPagamentoPessoas) return; // Se cancelar no modal, interrompe

        finalFormaPagamento = 'Múltiplas';
      }

      const isDelivery = isDeliveryModal;
      const isRetirada = isRetiradaModal;
      const isComanda = isComandaModal;
      const isBalcao = isBalcaoModal;
      const isFuncFechamento = isFuncionario;

      window.ultimoPedidoFinalizadoPeloAdmin = idPedido;
      window.ultimaMesaLiberadaPeloAdmin = idMesa;
      window.adminFinalizandoPedidoId = idPedido;
      window.ultimoFechamentoAdminResumo = {
        pedidoId: idPedido,
        total: total,
        formaPagamento: isFuncFechamento ? 'Acerto de Diária' : finalFormaPagamento
      };
      setTimeout(() => {
        if (String(window.ultimoPedidoFinalizadoPeloAdmin) === String(idPedido)) window.ultimoPedidoFinalizadoPeloAdmin = null;
        if (String(window.ultimaMesaLiberadaPeloAdmin) === String(idMesa)) window.ultimaMesaLiberadaPeloAdmin = null;
        if (String(window.adminFinalizandoPedidoId) === String(idPedido)) window.adminFinalizandoPedidoId = null;
        if (window.ultimoFechamentoAdminResumo && String(window.ultimoFechamentoAdminResumo.pedidoId) === String(idPedido)) window.ultimoFechamentoAdminResumo = null;
      }, 15000);

      const loadingTitle = isDelivery ? "Finalizando Delivery..." : (isBalcao ? "Finalizando Balcão..." : (isFuncFechamento ? "Finalizando Acerto de Diária..." : "Finalizando Conta..."));
      const loadingMsg = isDelivery 
        ? "Processando fechamento do delivery e registrando o pagamento, aguarde..." 
        : (isBalcao ? "Fechando pedido e liberando o balcão, aguarde por favor..." : (isFuncFechamento ? "Registrando acerto de diária do colaborador, aguarde..." : "Fechando conta e liberando mesa, aguarde por favor..."));
      mostrarLoading(loadingTitle, loadingMsg);
      try {
        const resFechamento = await fetch(`/api/pedidos/${idPedido}/solicitar-fechamento`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            mesa_id: idMesa, 
            forma_pagamento: isFuncFechamento ? 'Acerto de Diária' : finalFormaPagamento, 
            desconto, acrescimo, 
            valor_recebido: isFuncFechamento ? valorDiaria : valor_recebido, 
            troco: isFuncFechamento ? valorLiquidoFuncionario : troco, 
            total,
            num_pessoas, valor_por_pessoa, cobrar_taxa: cobrarTaxa,
            balcao_imediato: window.isFechamentoImediatoBalcao ? 1 : 0,
            finalizacao_direta: true,
            is_funcionario: isFuncFechamento ? 1 : 0,
            funcionario_nome: isFuncFechamento ? funcNome : null,
            mesa_numero: isFuncFechamento ? `FUNC: ${funcNome}` : undefined
          }),
          showLoading: false
        });
        if (!resFechamento.ok) throw new Error("Erro ao atualizar dados de fechamento");

        const resStatus = await fetch(`/api/pedidos/${idPedido}/status`, { 
          method: 'PUT', 
          headers: { 'Content-Type': 'application/json' }, 
          body: JSON.stringify({ status: 'entregue', pagamentos_detalhados: formasPagamentoPessoas }),
          showLoading: false
        });

        if (!resStatus.ok) throw new Error("Erro ao finalizar pedido");
        if (idMesa) await fetch(`/api/mesas/${idMesa}/liberar`, { method: 'PUT', showLoading: false });
      } catch (errFinal) {
        window.ultimoPedidoFinalizadoPeloAdmin = null;
        window.ultimaMesaLiberadaPeloAdmin = null;
        window.adminFinalizandoPedidoId = null;
        window.ultimoFechamentoAdminResumo = null;
        throw errFinal;
      } finally {
        ocultarLoading();
      }

      const msgFechamentoLimpa = montarDadosNotificacaoFechamento({
        pedidoId: idPedido,
        localNome: localNomeModal,
        valor: total,
        formaPagamento: isFuncFechamento ? 'Acerto de Diária' : finalFormaPagamento,
        isDelivery: isDelivery,
        isRetirada: isRetirada,
        isBalcao: isBalcao,
        isComanda: isComanda,
        isFuncionario: isFuncFechamento
      });

      mostrarToast(msgFechamentoLimpa.toastMsg, msgFechamentoLimpa.tipoToast);
      if (!window._ultimosFechamentosNoSino || !window._ultimosFechamentosNoSino.has(String(idPedido))) {
        marcarFechamentoNotificadoNoSino(idPedido, idMesa);
        adicionarNotificacao(msgFechamentoLimpa.sinoTitulo, msgFechamentoLimpa.sinoDesc, msgFechamentoLimpa.sinoIcone);
      }
      const novosPagamentosCount = (formasPagamentoPessoas && formasPagamentoPessoas.length) ? formasPagamentoPessoas.length : 1;
      
      const pedidoFinal = { 
        ...pedidoParaFecharAdmin, 
        num_pessoas: num_pessoas, 
        valor_por_pessoa: valor_por_pessoa, 
        total: total, 
        cobrar_taxa: cobrarTaxa, 
        acrescimo: acrescimo, 
        desconto: desconto, 
        pago_parcial: pagoParcial, 
        forma_pagamento: finalFormaPagamento,
        valor_recebido: valor_recebido,
        troco: troco,
        isFechamentoFinal: true,
        novosPagamentosCount: novosPagamentosCount,
        pagamentos_detalhados_lista: formasPagamentoPessoas,
        valor_diaria: valorDiaria,
        valor_liquido_funcionario: valorLiquidoFuncionario
      };
      
      // NOVA PREVIA DE IMPRESSÃO DO CUPOM FINAL
      console.log("📄 Gerando HTML para prévia do cupom final...");
      const htmlPrevia = await imprimirCupom(pedidoFinal, itensFechamentoAdmin, true);
      document.getElementById('conteudo-previa-bobina').innerHTML = htmlPrevia;
      
      const btnReal = document.getElementById('btn-imprimir-real-previa');
      btnReal.onclick = function() {
          console.log("🖨️ Disparando impressão final detalhada...");
          imprimirCupom(pedidoFinal, itensFechamentoAdmin);
          fecharPreviaCupom();
      };
      
      document.getElementById('titulo-modal-previa').innerText = '📄 Conta Final';
      document.getElementById('modal-previa-cupom').style.display = 'flex';
    }
    
    fecharModalFechamentoAdmin(true);
    window.isFechamentoImediatoBalcao = false;
    await carregarStatusCaixa();
    if (abaAtiva === 'lancar') await carregarMesasLancar(); else carregarPedidos();

  } catch (error) {
    console.error(error);
    await mostrarAlerta("❌ Erro: " + error.message, "Erro", "❌");
  }
  } finally { isConfirmandoPagamentoAdmin = false; }
}

function imprimirCupomParcialFracao(pedido, itens, valorPago, saldoRestante, pessoasRestantes, cobrarTaxa) {
  const container = document.getElementById('cupom-impressao');
  if (!container) return;
  aplicarConfiguracaoImpressao();

  const subtotal = itens.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
  const isDelivery = (pedido.garcom_id === 'DELIVERY');
  const taxa = cobrarTaxa ? (isDelivery ? 3.00 : subtotal * 0.10) : 0;
  const totalMesa = subtotal + taxa;
  const numPessoasTotal = (pessoasRestantes + 1);
  const mesaNomeCupom = isDelivery ? `DELIVERY #${pedido.id}` : formatarCabecalhoComIdUnico(formatarNomeMesaHistorico(pedido), pedido.id);

  const html = `
    <div class="cupom-header">
      <h2 style="margin:0; font-size: 12pt; font-weight: 900;">GuGA Bebidas</h2>
      <p style="margin:2px 0; font-size: 9pt; font-weight: 700;">Comprovante de Pedido</p>
      <p style="margin:2px 0; font-weight: 900; font-size: 11pt;">${mesaNomeCupom}</p>
      <p style="margin:2px 0; font-size: 9pt;"><strong>ABERTURA:</strong> ${formatarData(pedido.created_at)}</p>
      <p style="margin:2px 0; font-size: 8pt;"><strong>EMISSÃO:</strong> ${new Date().toLocaleString('pt-BR')}</p>
      <p style="margin:2px 0; font-size: 9pt; font-weight:900;">DIVIDIDO POR: ${numPessoasTotal} PESSOAS</p>
    </div>
    
    <div style="font-size: 10pt;">
      ${itens.map(i => `
        <div style="display:flex; justify-content:space-between; margin-bottom: 2px;">
          <span style="flex:1; padding-right:6px; overflow:hidden; text-overflow: ellipsis; white-space:nowrap; font-weight:700;">${i.quantidade}x ${i.nome}</span>
          <span style="flex:0 0 auto; white-space:nowrap; font-weight:900;">R$ ${(i.preco * i.quantidade).toFixed(2)}</span>
        </div>
        ${i.observacao ? `<div style="font-size:9pt; margin-bottom:4px; font-weight:700;">&nbsp;&nbsp;- ${i.observacao}</div>` : ''}
      `).join('')}
    </div>

    <div class="cupom-footer" style="font-size: 10pt;">
      <div style="display:flex; justify-content:space-between; margin-top:5px;">
        <span style="font-weight:900;">SUBTOTAL:</span>
        <span style="font-weight:900;">R$ ${subtotal.toFixed(2)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-weight: 900; font-size: 10pt; background: #f1f2f6; padding: 2px 4px; border-radius: 4px; margin: 2px 0;">
        <span>${isDelivery ? 'TAXA ENTREGA' : `TAXA SERV (${cobrarTaxa ? '10%' : 'OFF'})`}:</span>
        <span>R$ ${taxa.toFixed(2)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size: 12pt; font-weight: 900; border-top: 2px solid #000; padding-top: 4px; margin-top: 4px;">
        <span>TOTAL PAGO:</span>
        <span>R$ ${totalMesa.toFixed(2)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-weight:bold; margin-top:2px;">
        <span>VALOR POR PESSOA:</span>
        <span>R$ ${valorPago.toFixed(2)}</span>
      </div>
    </div>

    <div class="cupom-central">
      <p style="margin: 5px 0;">OBRIGADO PELA PREFERÊNCIA!</p>
      <p style="margin: 2px 0; font-size: 7pt;">GuGA Bebidas - Sistema de Gestão</p>
      <br><br>.
    </div>
  `;

  if (elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable)) {
    imprimirRelatorioElgin(html);
    return;
  }

  container.innerHTML = html;
  setTimeout(() => { window.print(); }, 250);
}

function imprimirCupomParcialItens(pedido, itensPagos, totalPago, cobrarTaxa) {
  const container = document.getElementById('cupom-impressao');
  if (!container) return;
  aplicarConfiguracaoImpressao();

  const isDelivery = (pedido.garcom_id === 'DELIVERY');
  const subtotalPagos = itensPagos.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
  const taxaPagos = cobrarTaxa ? (isDelivery ? 0 : subtotalPagos * 0.10) : 0;
  // O totalPago já vem calculado com taxa/desconto/acréscimo da função chamadora

  const html = `
    <div class="cupom-header">
      <h2 style="margin:0; font-size: 12pt; font-weight: 900;">GuGA Bebidas</h2>
      <p style="margin:2px 0; font-weight: 900; font-size: 10pt;">*** PAGAMENTO DE ITENS ***</p>
      <p style="margin:2px 0; font-weight: 900; font-size: 11pt;">${isDelivery ? `DELIVERY #${pedido.id}` : formatarCabecalhoComIdUnico(formatarNomeMesaHistorico(pedido), pedido.id)}</p>
      <p style="margin:2px 0; font-size: 9pt;"><strong>ABERTURA:</strong> ${formatarData(pedido.created_at)}</p>
      <p style="margin:2px 0; font-size: 8pt;"><strong>EMISSÃO:</strong> ${new Date().toLocaleString('pt-BR')}</p>
    </div>

    <div style="font-size: 10pt; margin-top: 10px; border-bottom: 1px solid #000; padding-bottom: 5px;">
      <p style="margin:0 0 5px 0; font-weight:900; text-align:center;">ITENS PAGOS NESTA PARCIAL</p>
      ${itensPagos.map(i => `
        <div style="display:flex; justify-content:space-between; margin-bottom: 2px;">
          <span style="flex:1; padding-right:6px; overflow:hidden; text-overflow: ellipsis; white-space: nowrap; font-weight:700;">${i.quantidade}x ${i.nome}</span>
          <span style="flex:0 0 auto; white-space:nowrap; font-weight:900;">R$ ${(i.preco * i.quantidade).toFixed(2)}</span>
        </div>
      `).join('')}
    </div>

    <div class="cupom-footer" style="font-size: 10pt;">
      <div style="display:flex; justify-content:space-between; margin-top:5px;">
        <span style="font-weight:900;">SUBTOTAL ITENS:</span>
        <span style="font-weight:900;">R$ ${subtotalPagos.toFixed(2)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-weight: 900; font-size: 10pt; background: #f1f2f6; padding: 2px 4px; border-radius: 4px; margin: 2px 0;">
        <span>${isDelivery ? 'TAXA ENTREGA' : `TAXA SERV (${cobrarTaxa ? '10%' : 'OFF'})`}:</span>
        <span>R$ ${taxaPagos.toFixed(2)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size: 12pt; font-weight: 900; border-top: 2px solid #000; padding-top: 4px; margin-top: 4px;">
        <span>TOTAL PAGO:</span>
        <span>R$ ${totalPago.toFixed(2)}</span>
      </div>
    </div>

    <div class="cupom-central" style="margin-top: 20px;">
      <p style="margin: 5px 0; font-size: 8pt;">Os demais itens continuam na conta da mesa.</p>
      <p style="margin: 2px 0; font-size: 7pt;">GuGA Bebidas - Sistema de Gestão</p>
      <br><br>.
    </div>
  `;

  if (elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable)) {
    imprimirRelatorioElgin(html);
    return;
  }

  container.innerHTML = html;
  setTimeout(() => { window.print(); }, 250);
}

async function fecharModalFechamentoAdmin(forcar = false) { 
  if (!forcar && window.isFechamentoImediatoBalcao && pedidoParaFecharAdmin) {
    await tratarSaidaFechamentoBalcao();
    return;
  }
  window.isFechamentoImediatoBalcao = false;
  document.getElementById('modal-fechamento-admin').style.display = 'none'; 
  
  // LIBERA O SCROLL APENAS se não estiver nas abas que exigem trava
  if (abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
      document.body.classList.remove('modal-open');
  }
}
window.fecharModalFechamentoAdmin = fecharModalFechamentoAdmin;

async function tratarSaidaFechamentoBalcao() {
  const idPedido = pedidoParaFecharAdmin?.id;
  if (!idPedido) {
    fecharModalFechamentoAdmin(true);
    return;
  }

  let acaoEscolhida = 'voltar';

  const htmlConteudo = `
    <div style="text-align: left; font-size: 0.95rem; color: #334155; line-height: 1.5; padding: 5px 0;">
      <p style="margin-bottom: 14px; font-weight: 500;">
        O pagamento do pedido <strong>#${idPedido} (Balcão)</strong> ainda não foi confirmado. O que você deseja fazer com este pedido?
      </p>
      
      <div style="display: flex; flex-direction: column; gap: 10px;">
        <button id="btn-swal-balcao-manter" type="button" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: #f8fafc; border: 1.5px solid #3b82f6; border-radius: 8px; cursor: pointer; text-align: left; transition: all 0.2s; font-family: inherit;">
          <span style="font-size: 1.5rem;">⏳</span>
          <div>
            <div style="font-weight: 700; color: #1d4ed8; font-size: 0.95rem;">Manter Aberto no Balcão</div>
            <div style="font-size: 0.8rem; color: #64748b;">Deixa o pedido ativo na aba Balcão para o cliente pagar depois.</div>
          </div>
        </button>

        <button id="btn-swal-balcao-carrinho" type="button" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: #f8fafc; border: 1.5px solid #f59e0b; border-radius: 8px; cursor: pointer; text-align: left; transition: all 0.2s; font-family: inherit;">
          <span style="font-size: 1.5rem;">🛒</span>
          <div>
            <div style="font-weight: 700; color: #b45309; font-size: 0.95rem;">Devolver ao Carrinho (Corrigir)</div>
            <div style="font-size: 0.8rem; color: #64748b;">Devolve os itens ao carrinho do Lançar Pedido para ajustar ou adicionar itens.</div>
          </div>
        </button>

        <button id="btn-swal-balcao-cancelar" type="button" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: #fef2f2; border: 1.5px solid #ef4444; border-radius: 8px; cursor: pointer; text-align: left; transition: all 0.2s; font-family: inherit;">
          <span style="font-size: 1.5rem;">❌</span>
          <div>
            <div style="font-weight: 700; color: #b91c1c; font-size: 0.95rem;">Cancelar Pedido</div>
            <div style="font-size: 0.8rem; color: #64748b;">Cancela definitivamente o pedido e devolve os produtos ao estoque.</div>
          </div>
        </button>
      </div>
    </div>
  `;

  await Swal.fire({
    title: 'Finalização do Pedido Balcão',
    html: htmlConteudo,
    icon: 'question',
    showCancelButton: true,
    showConfirmButton: false,
    cancelButtonText: '↩️ Voltar à Tela de Pagamento',
    cancelButtonColor: '#64748b',
    allowOutsideClick: false,
    didOpen: () => {
      const bManter = document.getElementById('btn-swal-balcao-manter');
      const bCarrinho = document.getElementById('btn-swal-balcao-carrinho');
      const bCancelar = document.getElementById('btn-swal-balcao-cancelar');

      if (bManter) {
        bManter.onmouseover = () => { bManter.style.background = '#eff6ff'; };
        bManter.onmouseout = () => { bManter.style.background = '#f8fafc'; };
        bManter.onclick = () => {
          acaoEscolhida = 'manter';
          Swal.close();
        };
      }
      if (bCarrinho) {
        bCarrinho.onmouseover = () => { bCarrinho.style.background = '#fffbeb'; };
        bCarrinho.onmouseout = () => { bCarrinho.style.background = '#f8fafc'; };
        bCarrinho.onclick = () => {
          acaoEscolhida = 'carrinho';
          Swal.close();
        };
      }
      if (bCancelar) {
        bCancelar.onmouseover = () => { bCancelar.style.background = '#fee2e2'; };
        bCancelar.onmouseout = () => { bCancelar.style.background = '#fef2f2'; };
        bCancelar.onclick = () => {
          acaoEscolhida = 'cancelar';
          Swal.close();
        };
      }
    }
  });

  if (acaoEscolhida === 'manter') {
    window.isFechamentoImediatoBalcao = false;
    fecharModalFechamentoAdmin(true);
    switchTab('ativos');
    switchSubTab('balcao');
    mostrarToast("⏳ Pedido mantido em aberto na comanda do Balcão!", "info", "Balcão");
  } else if (acaoEscolhida === 'carrinho') {
    window.isFechamentoImediatoBalcao = false;
    await irParaEdicaoDestePedido();
  } else if (acaoEscolhida === 'cancelar') {
    window.isFechamentoImediatoBalcao = false;
    window.ultimoCancelamentoComToastLocalId = idPedido;
    setTimeout(() => { if (String(window.ultimoCancelamentoComToastLocalId) === String(idPedido)) window.ultimoCancelamentoComToastLocalId = null; }, 10000);
    pedidosCanceladosRecentemente.add(Number(idPedido));
    setTimeout(() => pedidosCanceladosRecentemente.delete(Number(idPedido)), 20000);
    const pedMemBalcao = Array.isArray(pedidos) ? pedidos.find(p => String(p.id) === String(idPedido)) : null;
    const pedCancelSnapshot = pedidoParaFecharAdmin
      ? Object.assign({}, pedidoParaFecharAdmin, {
          itens: (Array.isArray(itensFechamentoAdmin) && itensFechamentoAdmin.length > 0)
            ? itensFechamentoAdmin
            : (pedidoParaFecharAdmin.itens || (pedMemBalcao ? pedMemBalcao.itens : []))
        })
      : pedMemBalcao;
    fecharModalFechamentoAdmin(true);
    fecharModalOpcoes();
    pedidoParaFecharAdmin = null;
    try {
      const res = await fetch(`/api/pedidos/${idPedido}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelado' }),
        showLoadingTitle: "Cancelando Pedido...",
        showLoadingMsg: "Cancelando o pedido de balcão e liberando o estoque..."
      });
      if (res.ok) {
        if (abaAtiva === 'lancar') {
          await carregarMesasLancar();
        } else {
          carregarPedidos();
        }
        const labelBalc = formatarLocalPedidoParaNotificacao(pedCancelSnapshot || { id: idPedido, mesa_numero: 'Balcão', mesa_tipo: 'balcao' }, idPedido);
        const infoCancBalcao = montarDadosNotificacaoCancelamento({ pedido_id: idPedido }, labelBalc, pedCancelSnapshot);
        mostrarToast(infoCancBalcao.toastMsg, "warning", "Cancelado");
      } else {
        pedidosCanceladosRecentemente.delete(Number(idPedido));
        mostrarAlerta("Erro ao cancelar pedido no servidor.", "Erro", "❌");
      }
    } catch (e) {
      pedidosCanceladosRecentemente.delete(Number(idPedido));
      console.error("Erro ao cancelar pedido balcao:", e);
      mostrarAlerta("Erro de conexão ao cancelar pedido.", "Erro", "❌");
    }
  } else {
    // 'voltar' -> permanece no modal de fechamento
  }
}

function fecharModalMultiPagamento() { 
  document.getElementById('modal-multi-pagamento').style.display = 'none'; 
  document.body.classList.remove('modal-open');
  if (window.resolveMultiPagamento) {
    const tempResolve = window.resolveMultiPagamento;
    window.resolveMultiPagamento = null;
    tempResolve(null);
  }
}

function mostrarModalMultiPagamento(numPessoas, valorPorPessoa, pagamentosGarcom = null) {
  return new Promise(resolve => {
    window.resolveMultiPagamento = resolve;
    const elV = document.getElementById('multi-pag-valor-pessoa');
    if (elV) elV.innerText = valorPorPessoa.toFixed(2);
    
    const container = document.getElementById('multi-pag-lista-pessoas');
    if (!container) {
      window.resolveMultiPagamento = null;
      return resolve(null);
    }

    container.innerHTML = '';
    for (let i = 1; i <= numPessoas; i++) {
      let formaAtual = 'Dinheiro';
      let recebidoAtual = valorPorPessoa.toFixed(2);
      
      if (pagamentosGarcom && pagamentosGarcom[i-1]) {
        formaAtual = pagamentosGarcom[i-1].forma_pagamento;
        if (formaAtual === 'Dinheiro') {
           recebidoAtual = (pagamentosGarcom[i-1].recebido || valorPorPessoa).toFixed(2);
        } else {
           recebidoAtual = '';
        }
      }

      container.innerHTML += `
        <div class="multi-pag-card" style="background: #f8f9fa; padding: 12px; border-radius: 10px; border: 1px solid #dee2e6; margin-bottom: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="color: #2c3e50; font-size: 1rem;">👤 Pessoa ${i}:</strong>
            <select class="multi-pag-forma-select" data-index="${i}" onchange="toggleMultiPagDinheiro(${i}, this.value)" style="padding: 8px; border-radius: 6px; border: 1px solid #cbd5e0; font-size: 0.95rem; font-weight: bold; background: white;">
              <option value="Dinheiro" ${formaAtual === 'Dinheiro' ? 'selected' : ''}>💵 Dinheiro</option>
              <option value="Pix" ${formaAtual === 'Pix' ? 'selected' : ''}>📱 Pix</option>
              <option value="Cartão de Crédito" ${formaAtual === 'Cartão de Crédito' || formaAtual === 'Cartão' ? 'selected' : ''}>💳 Cartão de Crédito</option>
              <option value="Cartão de Débito" ${formaAtual === 'Cartão de Débito' ? 'selected' : ''}>💳 Cartão de Débito</option>
            </select>
          </div>
          
          <div id="multi-pag-dinheiro-container-${i}" style="display: flex; gap: 10px; align-items: center; padding-top: 8px; border-top: 1px dashed #cbd5e0; transition: 0.3s opacity; opacity: ${formaAtual === 'Dinheiro' ? '1' : '0.3'};">
            <div style="flex: 1;">
              <label style="display:block; font-size: 0.7rem; font-weight: bold; color: #64748b; margin-bottom: 2px;">VALOR RECEBIDO:</label>
              <input type="number" step="0.01" class="multi-pag-recebido-input" 
                     oninput="calcularTrocoMultiPag(${i}, ${valorPorPessoa})" 
                     id="multi-pag-recebido-${i}" 
                     value="${recebidoAtual}" 
                     ${formaAtual === 'Dinheiro' ? '' : 'disabled'}
                     style="width: 100%; padding: 8px; border-radius: 6px; border: 1px solid #cbd5e0; font-weight: 800; font-size: 1rem; color: #27ae60; box-sizing: border-box;">
            </div>
            <div style="flex: 1; text-align: right;">
              <label style="display:block; font-size: 0.7rem; font-weight: bold; color: #64748b; margin-bottom: 2px;">TROCO:</label>
              <strong id="multi-pag-troco-${i}" style="font-size: 1.1rem; color: #27ae60;">R$ 0,00</strong>
            </div>
          </div>
        </div>`;
    }

    const modal = document.getElementById('modal-multi-pagamento');
    modal.style.display = 'flex';
    document.body.classList.add('modal-open');

    setTimeout(() => {
        for (let i = 1; i <= numPessoas; i++) {
            if (pagamentosGarcom && pagamentosGarcom[i-1] && pagamentosGarcom[i-1].forma_pagamento === 'Dinheiro') {
                calcularTrocoMultiPag(i, valorPorPessoa);
            }
        }
    }, 50);

    // Garante que o botão de confirmar capture os dados exatos da tela
    const btnFinalizar = document.getElementById('btn-confirmar-multi-pagamento');
    btnFinalizar.onclick = () => {
      const pagamentosDetalhados = [];
      const selects = container.querySelectorAll('.multi-pag-forma-select');
      
      for (let sel of selects) {
        const i = sel.dataset.index;
        const forma = sel.value;
        const inputRec = document.getElementById(`multi-pag-recebido-${i}`);
        
        // Valor que foi efetivamente digitado (ou o valor da cota se não digitou nada)
        const valorDigitado = inputRec ? parseFloat(inputRec.value) : 0;
        const recebido = (forma === 'Dinheiro') ? (valorDigitado || valorPorPessoa) : valorPorPessoa;
        const troco = (forma === 'Dinheiro') ? Math.max(0, recebido - valorPorPessoa) : 0;
        
        if (forma === 'Dinheiro' && recebido < (valorPorPessoa - 0.01)) {
          mostrarAlerta(`⚠️ Pessoa ${i}: Valor recebido insuficiente!`, "Aviso", "⚠️");
          return;
        }
        
        pagamentosDetalhados.push({
          pessoa: parseInt(i),
          forma_pagamento: forma,
          valor: valorPorPessoa,
          recebido: recebido,
          troco: troco
        });
      }
      
      console.log("✅ Dados capturados para o cupom:", pagamentosDetalhados);
      window.resolveMultiPagamento = null; // Limpa para evitar resolve(null) ao fechar
      fecharModalMultiPagamento();
      resolve(pagamentosDetalhados);
    };
  });
}

// FUNÇÕES AUXILIARES PARA O MULTI-PAGAMENTO
function toggleMultiPagDinheiro(index, forma) {
  const container = document.getElementById(`multi-pag-dinheiro-container-${index}`);
  if (container) {
    container.style.opacity = (forma === 'Dinheiro') ? '1' : '0.3';
    const input = document.getElementById(`multi-pag-recebido-${index}`);
    if (input) input.disabled = (forma !== 'Dinheiro');
  }
}

function calcularTrocoMultiPag(index, valorCota) {
  const recebido = parseFloat(document.getElementById(`multi-pag-recebido-${index}`).value) || 0;
  const elTroco = document.getElementById(`multi-pag-troco-${index}`);
  if (elTroco) {
    const troco = Math.max(0, recebido - valorCota);
    elTroco.innerText = `R$ ${troco.toFixed(2)}`;
    elTroco.style.color = troco > 0 ? '#27ae60' : '#e74c3c';
  }
}

async function carregarCardapio() {
  invalidarCacheMenuAdmin();
  cardapio = await fetchMenuAdminDeduplicado(true);
  const select = document.getElementById('menu-select');
  if (select) {
    const cardapioAtivo = cardapio.filter(i => i.visivel !== false && i.visivel !== 0);
    select.innerHTML = cardapioAtivo.map(item => `<option value="${item.id}">${item.nome} - R$ ${item.preco.toFixed(2)}</option>`).join('');
  }
  
  // Atualiza as interfaces que dependem do cardápio/estoque em tempo real
  if (abaAtiva === 'configuracoes') {
      renderizarListaMenuConfig(true); // Recria o select de categorias + renderiza
      exibirConfigCategoriasCozinha();
      exibirConfigCategoriasChurrasco();
  }
  if (abaAtiva === 'lancar') {
      const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
      const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
      exibirMenuLancar(catNome);
  }
  
  // Se o modal de edição estiver aberto, atualiza o cardápio de lá também
  const modalEdicao = document.getElementById('modal-edicao');
  if (modalEdicao && modalEdicao.style.display === 'flex') {
      const btnAtivo = document.querySelector('#edit-menu-categorias .categoria-mini.active');
      const catNomeEdicao = btnAtivo ? btnAtivo.innerText : 'Todos';
      renderizarMenuEdicao(catNomeEdicao === 'Todos' ? 'todas' : catNomeEdicao);
  }
}

function iniciarPiscarTitulo() {
  if (intervalPiscaTitulo) return;
  const naoLidas = (typeof notificacoesGerais !== 'undefined') ? notificacoesGerais.filter(n => !n.lida).length : 0;
  document.title = obterTituloNotificacaoAdmin(naoLidas);
}
function pararPiscarTitulo() {
  clearInterval(intervalPiscaTitulo);
  intervalPiscaTitulo = null;
  const naoLidas = (typeof notificacoesGerais !== 'undefined') ? notificacoesGerais.filter(n => !n.lida).length : 0;
  document.title = obterTituloNotificacaoAdmin(naoLidas);
}
function solicitarPermissaoNotificacao() { if ("Notification" in window) Notification.requestPermission(); }
function exibirNotificacaoNativa(tit, msg, tagId = 'geral', customIcone = null) { 
  const somWindows = localStorage.getItem('admin_som_windows') === 'true';
  
  let icone = customIcone;
  if (!icone) {
    const titStr = String(tit || '').trim();
    const emojiMatch = titStr.match(/^(🛎️|💰|🛵|🛍️|🏪|🍽️|💼|🚀|📦|🔓|✅|❌|🔄|🗑️|✏️|➕|🍳|🍢|⚠️|🛑|🏷️|💳|🔀|👥|🔒|👤)/);
    if (emojiMatch) {
      icone = emojiMatch[1];
    } else if (titStr.includes('CHAMADO')) icone = '🛎️';
    else if (titStr.includes('CONTA')) icone = '💰';
    else if (titStr.includes('DELIVERY')) icone = titStr.includes('DESATIVADO') ? '🛑' : '🛵';
    else if (titStr.includes('ENTREGUE')) icone = '✅';
    else if (titStr.includes('SUBSTITU')) icone = '🔄';
    else if (titStr.includes('REMOVID')) icone = '🗑️';
    else if (titStr.includes('ATUALIZADO')) icone = '✏️';
    else if (titStr.includes('ADICIONADO')) icone = '➕';
    else if (titStr.includes('PEDIDO')) icone = '🚀';
    else if (titStr.includes('PRONTO')) icone = '🍳';
    else if (titStr.includes('ESTOQUE')) icone = '⚠️';
    else icone = '🔔';
  }
  adicionarNotificacao(tit, msg, icone);

  // Evita duplicar notificações enviando para o WhatsApp do Admin apenas o que o backend não envia de forma nativa.
  // O backend gerencia 100% dos disparos de WhatsApp para o Admin com deduplicação centralizada no servidor.

  if ("Notification" in window && Notification.permission === "granted") {
    try {
      const v = obterVersaoWebAtual();
      const versaoTxt = v ? ` - V.${v}` : '';
      const naoLidas = (typeof notificacoesGerais !== 'undefined') ? notificacoesGerais.filter(n => !n.lida).length : 1;
      const titFormatado = `(${naoLidas}) Notificação Painel${versaoTxt} • ${tit}`;
      const n = new Notification(titFormatado, { 
        body: msg,
        tag: tagId, // Evita empilhamento: nova notificação da mesma tag substitui a antiga
        renotify: true,
        silent: !somWindows 
      });
      n.onclick = () => {
        window.focus();
        if (typeof switchTab === 'function') switchTab('ativos');
      };
    } catch (err) {
      console.warn("⚠️ [Notificação Browser] Bloqueada ou falhou no OS:", err.message);
    }
  } 
}

let timeoutPusher = null;
let pusherInstancia = null;
let pedidoAtualizadoId = null;

const realtimeEventDeduplicationMap = new Map();
function isDuplicateRealtimeEvent(event, data) {
  const dataKey = data ? (data.pedido_id || (data.pedido && data.pedido.id) || data.id || data.mesa_id || data.mesa_numero || JSON.stringify(data)) : '';
  const statusKey = data && data.status ? `:${data.status}` : '';
  const now = Date.now();
  const key = `${event}:${dataKey}${statusKey}`;
  const lastTime = realtimeEventDeduplicationMap.get(key) || 0;
  if (now - lastTime < 3000) {
    return true;
  }
  realtimeEventDeduplicationMap.set(key, now);
  if (realtimeEventDeduplicationMap.size > 200) {
    for (const [k, time] of realtimeEventDeduplicationMap.entries()) {
      if (now - time > 10000) realtimeEventDeduplicationMap.delete(k);
    }
  }
  return false;
}

const recentAdditionNotifiedMap = new Map();
function markRecentAdditionNotified(pedidoId) {
  if (!pedidoId) return;
  recentAdditionNotifiedMap.set(String(pedidoId), Date.now());
  if (recentAdditionNotifiedMap.size > 100) {
    const now = Date.now();
    for (const [k, time] of recentAdditionNotifiedMap.entries()) {
      if (now - time > 15000) recentAdditionNotifiedMap.delete(k);
    }
  }
}
function isRecentAdditionNotified(pedidoId) {
  if (!pedidoId) return false;
  const t = recentAdditionNotifiedMap.get(String(pedidoId));
  if (!t) return false;
  if (Date.now() - t < 7000) return true;
  return false;
}

const recentClosureNotifiedMap = new Map();
function markRecentClosureNotified(identificador) {
  if (!identificador) return;
  recentClosureNotifiedMap.set(String(identificador), Date.now());
}
function isRecentClosureNotified(identificador) {
  if (!identificador) return false;
  const t = recentClosureNotifiedMap.get(String(identificador));
  if (!t) return false;
  if (Date.now() - t < 7000) return true;
  recentClosureNotifiedMap.delete(String(identificador));
  return false;
}

let nativeSseAdmin = null;
function initNativeSSEAdmin() {
  if (nativeSseAdmin) return;
  try {
    nativeSseAdmin = new EventSource('/api/events');
    nativeSseAdmin.onmessage = function(e) {
      try {
        const payload = JSON.parse(e.data);
        if (payload && payload.event && window._adminChannelCallbacks && window._adminChannelCallbacks[payload.event]) {
          window._adminChannelCallbacks[payload.event](payload.data);
        }
      } catch(err) {}
    };
    nativeSseAdmin.onerror = function() {
      // Reconexão automática transparente do navegador
    };
  } catch(err) {
    console.warn('SSE Admin não suportado:', err);
  }
}

function formatarNomeMesaNotificacao(numero, isComanda, pObj) {
  if (!numero && !pObj) return 'Balcão';
  if (pObj && typeof isPedidoFuncionario === 'function' && isPedidoFuncionario(pObj)) {
    const fn = extrairNomeLimpoFuncionario(pObj);
    return `Funcionário: ${fn}`;
  }
  let str = String(numero || '').trim();
  if (!str || str === 'X') return 'Balcão';
  if (/^((funcion[aá]rio|func|staff|f-)\s*:?\s*)/i.test(str)) {
    const fn = extrairNomeLimpoFuncionario(str);
    return `Funcionário: ${fn}`;
  }
  const isBalcObj = !!(pObj && (pObj.mesa_tipo === 'balcao' || pObj.tipo === 'balcao'));
  if (isBalcObj || /^(comanda\s*)?balc[aã]o\b/i.test(str)) {
    return typeof formatarTituloBalcaoLimpo === 'function' ? formatarTituloBalcaoLimpo(str, true) : str;
  }
  const isCom = (isComanda == 1 || isComanda === true);
  if (/^mesa\b/i.test(str)) {
    if (isCom) str = str.replace(/^mesa\b/i, 'Comanda');
    return str;
  }
  if (/^(comanda|delivery)\b/i.test(str)) {
    return str;
  }
  const isNum = /^\d+$/.test(str);
  if (isNum) {
    return isCom ? `Comanda ${str}` : `Mesa ${str}`;
  }
  return isCom ? `Comanda ${str}` : str;
}

window._ultimosFechamentosNoSino = window._ultimosFechamentosNoSino || new Set();
window._ultimasMesasFechadasNoSino = window._ultimasMesasFechadasNoSino || new Set();

function marcarFechamentoNotificadoNoSino(pedidoId, mesaId) {
  if (pedidoId !== null && pedidoId !== undefined && pedidoId !== '') {
    const kPed = String(pedidoId);
    window._ultimosFechamentosNoSino.add(kPed);
    setTimeout(() => window._ultimosFechamentosNoSino.delete(kPed), 12000);
  }
  if (mesaId !== null && mesaId !== undefined && mesaId !== '') {
    const kMesa = String(mesaId);
    window._ultimasMesasFechadasNoSino.add(kMesa);
    setTimeout(() => window._ultimasMesasFechadasNoSino.delete(kMesa), 12000);
  }
}

function formatarValorNotificacaoBR(valor) {
  const num = Number(valor || 0);
  return isNaN(num) ? '0,00' : num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatarNomeLimpoMesaOuComanda(numero, isComanda, pObj) {
  let nome = formatarNomeMesaNotificacao(numero, isComanda, pObj);
  return String(nome)
    .replace(/^mesa\s+/i, 'Mesa ')
    .replace(/^comanda\s+/i, 'Comanda ')
    .replace(/^balc[aã]o\b/i, 'Balcão');
}

function montarDadosNotificacaoFechamento({ pedidoId, localNome, valor, formaPagamento, isDelivery, isRetirada, isBalcao, isComanda, isFuncionario }) {
  const temValor = valor !== null && valor !== undefined && !isNaN(Number(valor));
  const valorFmt = formatarValorNotificacaoBR(valor);
  const formaStr = formaPagamento && !String(formaPagamento).toLowerCase().includes('diária') ? ` (${formaPagamento})` : '';
  const resumoFinanceiro = temValor ? ` • R$ ${valorFmt}${formaStr}` : (formaPagamento ? ` (${formaPagamento})` : '');
  const idStr = pedidoId ? ` (#${pedidoId})` : '';

  if (isFuncionario) {
    const fn = extrairNomeLimpoFuncionario(localNome);
    const resumoFunc = temValor ? ` • R$ ${valorFmt}` : '';
    const descFunc = `Funcionário: ${fn}${idStr}${temValor ? ` • Consumo: R$ ${valorFmt}` : ''}`;
    return {
      toastMsg: `💼 Acerto: Funcionário: ${fn}${resumoFunc}`,
      sinoTitulo: '💼 ACERTO CONCLUÍDO',
      sinoDesc: descFunc,
      sinoIcone: '💼',
      tipoToast: 'success'
    };
  }
  if (isDelivery) {
    const labelDel = isRetirada ? 'Retirada' : 'Delivery';
    const iconeDel = isRetirada ? '🛍️' : '🛵';
    return {
      toastMsg: `${iconeDel} ${labelDel} #${pedidoId} concluíd${isRetirada ? 'a' : 'o'}${resumoFinanceiro}`,
      sinoTitulo: isRetirada ? '🛍️ RETIRADA CONCLUÍDA' : '🛵 DELIVERY CONCLUÍDO',
      sinoDesc: `${isRetirada ? 'Retirada' : 'DELIVERY'} #${pedidoId}${resumoFinanceiro}`,
      sinoIcone: iconeDel,
      tipoToast: 'success'
    };
  }
  if (isBalcao) {
    const baseBalcao = /^balc[aã]o\s*$/i.test(localNome || '') ? 'Balcão' : (localNome || 'Balcão');
    const labelBalcaoToast = baseBalcao === 'Balcão' && pedidoId ? `Balcão #${pedidoId}` : baseBalcao;
    return {
      toastMsg: `🏪 ${labelBalcaoToast} fechado${resumoFinanceiro}`,
      sinoTitulo: '🏪 BALCÃO FINALIZADO',
      sinoDesc: `${baseBalcao}${idStr}${resumoFinanceiro}`,
      sinoIcone: '🏪',
      tipoToast: 'success'
    };
  }

  const tituloFechada = isComanda ? '🍽️ COMANDA FECHADA' : '🍽️ MESA FECHADA';
  return {
    toastMsg: `🍽️ ${localNome} fechada e liberada${resumoFinanceiro}`,
    sinoTitulo: tituloFechada,
    sinoDesc: `${localNome}${idStr} liberada${resumoFinanceiro}`,
    sinoIcone: '🍽️',
    tipoToast: 'success'
  };
}

function obterCategoriaNotificacaoPedido(entityOrData, labelFallback = '') {
  const obj = entityOrData || {};
  const labelStr = String(labelFallback || obj.mesa_numero || obj.numero || '').trim();
  const isFunc = Boolean(
    obj.is_funcionario == 1 ||
    obj.is_funcionario === true ||
    obj.tipo === 'funcionario' ||
    obj.mesa_tipo === 'funcionario' ||
    (typeof isPedidoFuncionario === 'function' && isPedidoFuncionario(obj)) ||
    /^(funcion[aá]rio:|func|staff|f-)/i.test(labelStr)
  );
  if (isFunc) {
    return { categoria: 'funcionario', icone: '💼', isFuncionario: true, isDelivery: false, isRetirada: false, isBalcao: false };
  }

  const isDelivery = Boolean(
    obj.garcom_id === 'DELIVERY' ||
    /\b(delivery|retirada)\b/i.test(labelStr)
  );
  if (isDelivery) {
    const isRetirada = Boolean(
      (typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal(obj)) ||
      /\bretirad/i.test(labelStr) ||
      obj.tipo_entrega === 'retirada' ||
      obj.is_retirada
    );
    return {
      categoria: isRetirada ? 'retirada' : 'delivery',
      icone: isRetirada ? '🛍️' : '🛵',
      isFuncionario: false,
      isDelivery: true,
      isRetirada,
      isBalcao: false
    };
  }

  const temCamposMesa = Boolean(
    obj.mesa_id !== undefined ||
    obj.id !== undefined ||
    obj.mesa_numero !== undefined ||
    obj.numero !== undefined ||
    obj.mesa_tipo ||
    obj.tipo ||
    obj.balcao_imediato !== undefined
  );
  const isBalcao = Boolean(
    obj.mesa_tipo === 'balcao' ||
    obj.tipo === 'balcao' ||
    obj.balcao_imediato == 1 ||
    (temCamposMesa && typeof isPedidoBalcao === 'function' && isPedidoBalcao(obj)) ||
    /\bbalc[aã]o\b|\bbalcao\b/i.test(labelStr)
  );
  if (isBalcao) {
    return { categoria: 'balcao', icone: '🏪', isFuncionario: false, isDelivery: false, isRetirada: false, isBalcao: true };
  }

  return { categoria: 'mesa', icone: '🍽️', isFuncionario: false, isDelivery: false, isRetirada: false, isBalcao: false };
}
window.obterCategoriaNotificacaoPedido = obterCategoriaNotificacaoPedido;

function formatarResumoItensNotificacao(itensRaw) {
  if (!Array.isArray(itensRaw) || itensRaw.length === 0) return '';
  return itensRaw
    .filter(i => i && (Number(i.qtd !== undefined ? i.qtd : i.quantidade) || 0) > 0)
    .map(i => {
      const qtd = Number(i.qtd !== undefined ? i.qtd : i.quantidade) || 1;
      let nome = i.nome;
      if (!nome && typeof cardapio !== 'undefined' && Array.isArray(cardapio) && i.menu_id !== undefined) {
        const mItem = cardapio.find(m => m && String(m.id) === String(i.menu_id));
        if (mItem && mItem.nome) nome = mItem.nome;
      }
      return `${qtd}x ${nome || `Item #${i.menu_id || ''}`}`;
    })
    .join(', ');
}
window.formatarResumoItensNotificacao = formatarResumoItensNotificacao;

function montarDadosNotificacaoNovoPedido(data, p, nomeExibicao) {
  const merged = Object.assign({}, data || {}, p || {});
  if (!merged.mesa_tipo && data && data.mesa_tipo) merged.mesa_tipo = data.mesa_tipo;
  if (!merged.observacao && data && data.observacao) merged.observacao = data.observacao;
  const cat = obterCategoriaNotificacaoPedido(merged, nomeExibicao);

  const itensLista = (data && Array.isArray(data.itens) && data.itens.length > 0)
    ? data.itens
    : ((p && Array.isArray(p.itens) && p.itens.length > 0) ? p.itens : []);
  const resumoItens = formatarResumoItensNotificacao(itensLista);
  const sufixoItens = resumoItens ? ` — ${resumoItens}` : '';

  if (cat.isFuncionario) {
    return {
      sinoTitulo: '💼 CONSUMO DE FUNCIONÁRIO',
      sinoDesc: resumoItens ? `${nomeExibicao} — ${resumoItens}` : `${nomeExibicao} acabou de lançar um consumo.`,
      sinoIcone: '💼',
      toastMsg: `💼 Consumo: ${nomeExibicao}${sufixoItens}`
    };
  }
  if (cat.isRetirada) {
    return {
      sinoTitulo: '🛍️ NOVO PEDIDO',
      sinoDesc: resumoItens ? `${nomeExibicao} — ${resumoItens}` : `${nomeExibicao} acabou de fazer um pedido.`,
      sinoIcone: '🛍️',
      toastMsg: `🛍️ Nova Retirada: ${nomeExibicao}${sufixoItens}`
    };
  }
  if (cat.isDelivery) {
    return {
      sinoTitulo: '🛵 NOVO PEDIDO',
      sinoDesc: resumoItens ? `${nomeExibicao} — ${resumoItens}` : `${nomeExibicao} acabou de fazer um pedido.`,
      sinoIcone: '🛵',
      toastMsg: `🛵 Novo Delivery: ${nomeExibicao}${sufixoItens}`
    };
  }
  if (cat.isBalcao) {
    return {
      sinoTitulo: '🏪 NOVO PEDIDO',
      sinoDesc: resumoItens ? `${nomeExibicao} — ${resumoItens}` : `${nomeExibicao} acabou de fazer um pedido.`,
      sinoIcone: '🏪',
      toastMsg: `🏪 Novo Pedido: ${nomeExibicao}${sufixoItens}`
    };
  }
  return {
    sinoTitulo: '🍽️ NOVO PEDIDO',
    sinoDesc: resumoItens ? `${nomeExibicao} — ${resumoItens}` : `${nomeExibicao} acabou de fazer um pedido.`,
    sinoIcone: '🍽️',
    toastMsg: `🍽️ Novo Pedido: ${nomeExibicao}${sufixoItens}`
  };
}
window.montarDadosNotificacaoNovoPedido = montarDadosNotificacaoNovoPedido;

function mesclarMetaNotificacaoPedido(data, pedMemoria) {
  const merged = Object.assign({}, pedMemoria || {}, data || {});
  if (!merged.mesa_tipo && pedMemoria && pedMemoria.mesa_tipo) merged.mesa_tipo = pedMemoria.mesa_tipo;
  if (!merged.observacao && pedMemoria && pedMemoria.observacao) merged.observacao = pedMemoria.observacao;
  if (!merged.garcom_id && pedMemoria && pedMemoria.garcom_id) merged.garcom_id = pedMemoria.garcom_id;
  if (merged.is_comanda === undefined && pedMemoria && pedMemoria.is_comanda !== undefined) merged.is_comanda = pedMemoria.is_comanda;
  if (merged.is_funcionario === undefined && pedMemoria && pedMemoria.is_funcionario !== undefined) merged.is_funcionario = pedMemoria.is_funcionario;
  return merged;
}

function obterResumoItensNotificacaoComFallback(data, pedMemoria, preferActiveOnly = true) {
  let itensLista = [];
  if (data && Array.isArray(data.itens) && data.itens.length > 0) {
    itensLista = data.itens;
  } else if (pedMemoria && Array.isArray(pedMemoria.itens) && pedMemoria.itens.length > 0) {
    const ativos = pedMemoria.itens.filter(i => i && String(i.status || '').toLowerCase() !== 'cancelado');
    itensLista = (ativos.length > 0 || preferActiveOnly) ? ativos : pedMemoria.itens;
  }
  return formatarResumoItensNotificacao(itensLista);
}

function montarDadosNotificacaoServido(data, nMesa, pedMemoria) {
  const merged = mesclarMetaNotificacaoPedido(data, pedMemoria);
  const cat = obterCategoriaNotificacaoPedido(merged, nMesa);
  const resumoItens = obterResumoItensNotificacaoComFallback(data, pedMemoria, true);
  const sufixoItens = resumoItens ? ` — ${resumoItens}` : '';

  if (cat.isFuncionario) {
    return {
      titulo: '💼 Consumo Entregue',
      desc: `${nMesa} foi entregue ao colaborador!${sufixoItens}`,
      icone: '💼',
      toast: `💼 Entregue: ${nMesa}${sufixoItens}`
    };
  }
  if (cat.isRetirada) {
    return {
      titulo: '🛍️ Pronto para Retirada',
      desc: `${nMesa} está pronto para retirada no balcão!${sufixoItens}`,
      icone: '🛍️',
      toast: `🛍️ Pronto para Retirada: ${nMesa}${sufixoItens}`
    };
  }
  if (cat.isDelivery) {
    return {
      titulo: '🛵 Saiu para Entrega',
      desc: `${nMesa} está a caminho do cliente!${sufixoItens}`,
      icone: '🛵',
      toast: `🛵 Saiu para Entrega: ${nMesa}${sufixoItens}`
    };
  }
  if (cat.isBalcao) {
    return {
      titulo: '🏪 Pedido Servido',
      desc: `${nMesa} foi entregue no balcão!${sufixoItens}`,
      icone: '🏪',
      toast: `🏪 Servido: ${nMesa}${sufixoItens}`
    };
  }
  return {
    titulo: '🍽️ Pedido Servido',
    desc: `${nMesa} foi entregue na mesa!${sufixoItens}`,
    icone: '🍽️',
    toast: `🍽️ Servido: ${nMesa}${sufixoItens}`
  };
}
window.montarDadosNotificacaoServido = montarDadosNotificacaoServido;

function obterMensagemToastEntregaAdmin(pedido, tipoAcao = 'total', itensEntrega = null) {
  const cat = obterCategoriaNotificacaoPedido(pedido);
  const listaItens = Array.isArray(itensEntrega) && itensEntrega.length > 0
    ? itensEntrega
    : ((pedido && Array.isArray(pedido.itens) && pedido.itens.length > 0)
        ? pedido.itens.filter(i => i && String(i.status || '').toLowerCase() !== 'cancelado')
        : []);
  const resumoItens = formatarResumoItensNotificacao(listaItens);
  const sufixoItens = resumoItens ? ` — ${resumoItens}` : '';

  let baseMsg = '🍽️ Pedido entregue na mesa!';
  if (cat.isFuncionario) {
    if (tipoAcao === 'parcial') baseMsg = '💼 Itens prontos entregues ao colaborador!';
    else if (tipoAcao === 'forcar') baseMsg = '💼 Entrega total confirmada ao colaborador!';
    else baseMsg = '💼 Consumo entregue ao colaborador!';
  } else if (cat.isRetirada) {
    baseMsg = (tipoAcao === 'parcial') ? '🛍️ Itens prontos para retirada!' : '🛍️ Pedido pronto para retirada no balcão!';
  } else if (cat.isDelivery) {
    baseMsg = (tipoAcao === 'forcar') ? '🛵 Entrega total de delivery confirmada!' : '🛵 Enviado para entrega!';
  } else if (cat.isBalcao) {
    if (tipoAcao === 'parcial') baseMsg = '🏪 Itens prontos entregues no balcão!';
    else if (tipoAcao === 'forcar') baseMsg = '🏪 Entrega total confirmada no balcão!';
    else baseMsg = '🏪 Pedido entregue no balcão!';
  } else {
    if (tipoAcao === 'parcial') baseMsg = '🍽️ Itens prontos entregues na mesa!';
    else if (tipoAcao === 'forcar') baseMsg = '🍽️ Entrega total confirmada na mesa!';
  }
  return `${baseMsg}${sufixoItens}`;
}
window.obterMensagemToastEntregaAdmin = obterMensagemToastEntregaAdmin;

function montarDadosNotificacaoAtualizacao(data, localLabel, pedMemoria = null) {
  const merged = Object.assign({}, pedMemoria || {}, data || {});
  if (!merged.mesa_tipo && pedMemoria && pedMemoria.mesa_tipo) merged.mesa_tipo = pedMemoria.mesa_tipo;
  if (!merged.observacao && pedMemoria && pedMemoria.observacao) merged.observacao = pedMemoria.observacao;
  if (!merged.garcom_id && pedMemoria && pedMemoria.garcom_id) merged.garcom_id = pedMemoria.garcom_id;
  if (merged.is_comanda === undefined && pedMemoria && pedMemoria.is_comanda !== undefined) merged.is_comanda = pedMemoria.is_comanda;
  if (merged.is_funcionario === undefined && pedMemoria && pedMemoria.is_funcionario !== undefined) merged.is_funcionario = pedMemoria.is_funcionario;

  const cat = obterCategoriaNotificacaoPedido(merged, localLabel);
  let det = String((data && data.detalhes_edicao) || '').trim();

  if (!det && Array.isArray(data && data.itens_removidos) && data.itens_removidos.length > 0) {
    const itensRemovidosStr = formatarResumoItensNotificacao(data.itens_removidos);
    if (itensRemovidosStr) det = `➖ ${itensRemovidosStr}`;
  }

  if (!det && Array.isArray(data && data.itens) && data.itens.length > 0) {
    const itensPayload = formatarResumoItensNotificacao(data.itens);
    if (itensPayload) {
      const prefixoItem = (data && data.is_removal) ? '➖ ' : ((data && data.is_addition) ? '➕ ' : 'Itens: ');
      det = `${prefixoItem}${itensPayload}`;
    }
  }

  if (!det && pedMemoria && Array.isArray(pedMemoria.itens) && pedMemoria.itens.length > 0) {
    const resumoItens = formatarResumoItensNotificacao(pedMemoria.itens);
    if (resumoItens) det = `Itens atuais: ${resumoItens}`;
  }

  const hasSub = det.includes('🔄') || Boolean(data && (data.is_substitution || data.tipo_edicao === 'substituicao'));
  const hasEnt = det.startsWith('✅ Entregue:');
  const hasAdd = det.includes('➕');
  const hasRem = det.includes('➖');
  const hasAjuste = det.includes('📝') || det.includes('🏷️');

  let sinoTitulo = '✏️ PEDIDO ATUALIZADO';
  let sinoIcone = '✏️';
  let acaoLabel = 'Pedido Atualizado';

  if (hasSub && !hasAdd && !hasRem && !hasAjuste) {
    sinoTitulo = '🔄 ITEM SUBSTITUÍDO';
    sinoIcone = '🔄';
    acaoLabel = 'Item Substituído';
  } else if (hasEnt && !hasAdd && !hasRem && !hasSub && !hasAjuste) {
    sinoTitulo = '✅ ITEM ENTREGUE';
    sinoIcone = '✅';
    acaoLabel = 'Item Entregue';
  } else if ((hasAdd || (data && data.is_addition && !det)) && !hasRem && !hasSub && !hasAjuste) {
    sinoTitulo = '➕ ITEM ADICIONADO';
    sinoIcone = '➕';
    acaoLabel = 'Item Adicionado';
  } else if ((hasRem || (data && data.is_removal && !det)) && !hasAdd && !hasSub && !hasAjuste) {
    sinoTitulo = '🗑️ ITEM REMOVIDO';
    sinoIcone = '🗑️';
    acaoLabel = 'Item Removido';
  }

  const sinoDesc = det ? `${localLabel} — ${det}` : `${localLabel}: Pedido atualizado`;
  const toastMsg = det
    ? `${cat.icone} ${acaoLabel}: ${localLabel} — ${det}`
    : `${cat.icone} ${acaoLabel}: ${localLabel}`;

  return {
    sinoTitulo,
    sinoIcone,
    sinoDesc,
    acaoLabel,
    toastMsg,
    catIcone: cat.icone,
    detalhes: det
  };
}
window.montarDadosNotificacaoAtualizacao = montarDadosNotificacaoAtualizacao;

function formatarLocalPedidoParaNotificacao(pedido, fallbackId = null) {
  const ped = pedido || {};
  const idRef = ped.id || ped.pedido_id || fallbackId || null;
  if (ped.garcom_id === 'DELIVERY') {
    const isRet = typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal(ped);
    return `${isRet ? 'Retirada' : 'DELIVERY'}${idRef ? ` #${idRef}` : ''}`;
  }
  const base = typeof formatarNomeLimpoPedidoModal === 'function'
    ? formatarNomeLimpoPedidoModal(ped)
    : (ped.mesa_numero || 'Balcão');
  return formatarCabecalhoComIdUnico(base, idRef);
}
window.formatarLocalPedidoParaNotificacao = formatarLocalPedidoParaNotificacao;

function montarDadosNotificacaoCancelamento(data, localLabel, pedMemoria = null) {
  const merged = mesclarMetaNotificacaoPedido(data, pedMemoria);
  const cat = obterCategoriaNotificacaoPedido(merged, localLabel);

  let resumoItens = obterResumoItensNotificacaoComFallback(data, pedMemoria, false);
  if (!resumoItens && data && data.detalhes_edicao) {
    resumoItens = String(data.detalhes_edicao).replace(/^[❌🗑️➖\s]+/, '').trim();
  }

  if (cat.isFuncionario) {
    const sinoDesc = resumoItens
      ? `${localLabel}: Consumo cancelado — ${resumoItens}`
      : `${localLabel}: Consumo cancelado.`;
    const toastMsg = resumoItens
      ? `❌ ${localLabel}: Consumo cancelado — ${resumoItens}`
      : `❌ ${localLabel}: Consumo cancelado`;
    return {
      sinoTitulo: '❌ CONSUMO CANCELADO',
      sinoIcone: '❌',
      sinoDesc,
      toastMsg,
      catIcone: cat.icone,
      resumoItens
    };
  }

  const sinoDesc = resumoItens
    ? `${localLabel}: Pedido cancelado — ${resumoItens}`
    : `${localLabel}: Pedido cancelado.`;
  const toastMsg = resumoItens
    ? `❌ ${localLabel} cancelado — ${resumoItens}`
    : `❌ ${localLabel} cancelado`;

  return {
    sinoTitulo: '❌ PEDIDO CANCELADO',
    sinoIcone: '❌',
    sinoDesc,
    toastMsg,
    catIcone: cat.icone,
    resumoItens
  };
}
window.montarDadosNotificacaoCancelamento = montarDadosNotificacaoCancelamento;

function montarDadosNotificacaoPronto(data, labelMesa, pedMemoria = null) {
  const merged = mesclarMetaNotificacaoPedido(data, pedMemoria);
  const cat = obterCategoriaNotificacaoPedido(merged, labelMesa);
  const msgCompleta = (data && data.mensagem) ? String(data.mensagem) : '';
  const isChurrasco = Boolean(
    (data && data.setor === 'churrasqueiro') ||
    msgCompleta.includes('Churrasqueiro') ||
    msgCompleta.includes('🍢') ||
    msgCompleta.toLowerCase().includes('churrasco')
  );
  const emoji = isChurrasco ? '🍢' : '🍳';
  const local = isChurrasco ? 'Churrasqueiro' : 'Cozinha';
  const resumoItens = obterResumoItensNotificacaoComFallback(data, pedMemoria, true);
  const sufixoItens = resumoItens ? ` — ${resumoItens}` : '';
  const msgBase = cat.isFuncionario ? `${labelMesa} está pronto para consumo!` : `${labelMesa} está pronto!`;

  return {
    sinoTitulo: `${emoji} PEDIDO PRONTO`,
    sinoIcone: emoji,
    sinoDesc: `${msgBase}${sufixoItens}`,
    toastMsg: `${emoji} PRONTO: ${labelMesa}${sufixoItens}`,
    alertaTitulo: `${emoji} ${local}`,
    local,
    resumoItens
  };
}
window.montarDadosNotificacaoPronto = montarDadosNotificacaoPronto;

function montarDadosNotificacaoEntregaDeliveryRetirada(data, localLabel, isRetirada, pedMemoria = null, viaMotoboy = false) {
  const resumoItens = obterResumoItensNotificacaoComFallback(data, pedMemoria, true);
  const sufixoItens = resumoItens ? ` — ${resumoItens}` : '';
  if (isRetirada) {
    return {
      sinoTitulo: '🛍️ RETIRADA CONFIRMADA',
      sinoIcone: '🛍️',
      sinoDesc: `${localLabel} retirada no balcão pelo cliente.${sufixoItens}`,
      toastMsg: `🛍️ Retirada confirmada: ${localLabel}${sufixoItens}`
    };
  }
  return {
    sinoTitulo: '📦 PEDIDO ENTREGUE',
    sinoIcone: '📦',
    sinoDesc: viaMotoboy
      ? `📍 Local: ${localLabel}${sufixoItens}\n✓ O motoboy confirmou a entrega ao cliente.`
      : `${localLabel} marcado como entregue ao cliente.${sufixoItens}`,
    toastMsg: viaMotoboy
      ? `📦 Pedido Entregue: ${localLabel}${sufixoItens}`
      : `📦 Delivery ${localLabel} marcado como entregue!${sufixoItens}`
  };
}
window.montarDadosNotificacaoEntregaDeliveryRetirada = montarDadosNotificacaoEntregaDeliveryRetirada;

function montarDadosNotificacaoHistoricoExcluido(pedidoObj, fallbackId = null) {
  const p = pedidoObj || {};
  const pid = p.pedido_id || p.id || fallbackId || '';
  const merged = (typeof mesclarMetaNotificacaoPedido === 'function')
    ? mesclarMetaNotificacaoPedido(p, null)
    : Object.assign({}, p);
  const refComId = Object.assign({}, merged, pid ? { id: pid } : {});
  const localLabel = (typeof formatarLocalPedidoParaNotificacao === 'function')
    ? formatarLocalPedidoParaNotificacao(refComId, pid)
    : `${p.mesa_numero || 'Pedido'}${pid ? ` (#${pid})` : ''}`;

  const statusRaw = String(p.status_anterior || p.status || '').toLowerCase();
  const statusTexto = statusRaw === 'cancelado'
    ? 'Cancelado'
    : (statusRaw === 'entregue' ? 'Finalizado' : '');
  const valorNum = (p.valor !== undefined && p.valor !== null)
    ? Number(p.valor)
    : (Number(p.total || 0) + Number(p.pago_parcial || 0));
  const valorTxt = (!isNaN(valorNum) && valorNum > 0)
    ? `R$ ${typeof formatarValorNotificacaoBR === 'function' ? formatarValorNotificacaoBR(valorNum) : valorNum.toFixed(2)}`
    : '';
  const detalhes = [statusTexto, valorTxt].filter(Boolean).join(' • ');
  const sufixoDet = detalhes ? ` (${detalhes})` : '';

  return {
    sinoTitulo: '🗑️ HISTÓRICO EXCLUÍDO',
    sinoIcone: '🗑️',
    sinoDesc: `${localLabel}${sufixoDet} foi apagado do histórico.`,
    toastMsg: pid
      ? `🗑️ Pedido #${pid} apagado do histórico com sucesso!`
      : `🗑️ ${localLabel}${sufixoDet} apagado do histórico.`
  };
}
window.montarDadosNotificacaoHistoricoExcluido = montarDadosNotificacaoHistoricoExcluido;

function montarDadosNotificacaoHistoricoLimpo(qtd = null) {
  const q = Number(qtd);
  const temQtd = qtd !== null && qtd !== undefined && !isNaN(q) && q > 0;
  const descQtd = temQtd
    ? (q === 1 ? '1 registro foi removido' : `${q} registros foram removidos`)
    : 'Todos os registros finalizados e cancelados foram removidos';
  return {
    sinoTitulo: '🗑️ HISTÓRICO LIMPO',
    sinoIcone: '🗑️',
    sinoDesc: `${descQtd} do histórico.`,
    toastMsg: 'Histórico limpo!'
  };
}
window.montarDadosNotificacaoHistoricoLimpo = montarDadosNotificacaoHistoricoLimpo;

async function configurarPusher() {
  if (pusherInstancia) return;

  try {
    const configRes = await fetch('/api/pusher-config');
    const pusherConfig = await configRes.json();

    console.log('📡 Inicializando Pusher no Admin...', pusherConfig.key);
    pusherInstancia = new Pusher(pusherConfig.key, {
      cluster: pusherConfig.cluster,
      forceTLS: true,
      enabledTransports: ['ws', 'wss', 'xhr_streaming', 'xhr_polling'],
      disableStats: true
    });

    pusherInstancia.connection.bind('connected', () => {
      console.log('✅ Admin conectado ao Pusher com sucesso!');
      const statusLed = document.getElementById('pusher-status');
      if (statusLed) {
        statusLed.style.background = '#2ecc71';
        statusLed.style.boxShadow = '0 0 8px rgba(46, 204, 113, 0.6)';
        statusLed.title = 'Conectado em tempo real';
      }
      mostrarToast("Sincronização em tempo real ativa.", "success", "Rede Conectada", 3000);
    });

    pusherInstancia.connection.bind('disconnected', () => {
      console.warn('⚠️ Admin desconectado do Pusher');
      const statusLed = document.getElementById('pusher-status');
      if (statusLed) {
        statusLed.style.background = '#ff4444';
        statusLed.style.boxShadow = '0 0 5px rgba(255, 0, 0, 0.5)';
        statusLed.title = 'Desconectado';
      }
      mostrarToast("A conexão com o servidor foi interrompida.", "error", "Sem Conexão");
    });

    pusherInstancia.connection.bind('error', function(err) {
      console.warn('❌ Erro de conexão no Pusher (Admin):', err);
      const statusLed = document.getElementById('pusher-status');
      if (statusLed) {
        statusLed.style.background = '#f1c40f';
        statusLed.style.boxShadow = '0 0 5px rgba(241, 196, 15, 0.5)';
        statusLed.title = 'Erro de Conexão';
      }
      mostrarToast("Houve um erro na comunicação com o servidor.", "warning", "Erro de Rede");
    });

    const channel = pusherInstancia.subscribe('garconnexpress');
    console.log('📺 Admin inscrito no canal: garconnexpress');

    window._adminChannelCallbacks = window._adminChannelCallbacks || {};
    const originalBindAdmin = channel.bind.bind(channel);
    channel.bind = function(event, callback) {
      const wrappedCallback = function(data) {
        if (isDuplicateRealtimeEvent(event, data)) {
          console.log(`⚡ [Deduplicador] Ignorando evento duplicado em tempo real: ${event}`);
          return;
        }
        return callback(data);
      };
      window._adminChannelCallbacks[event] = wrappedCallback;
      return originalBindAdmin(event, wrappedCallback);
    };

    // initNativeSSEAdmin(); // Desativado para economizar Fluid CPU na Vercel (Pusher ativo)

    // EVENTO: CHAMADO DE CLIENTE (🛎️) - PRIORIDADE (com trava anti-undefined)
    channel.bind('chamado-garcom', (data) => {
      if (!data || !data.mesa_id || !data.mesa_numero || String(data.mesa_numero) === 'undefined' || String(data.mesa_numero).trim() === '') {
        console.warn('⚠️ [Admin] Chamado de cliente ignorado: mesa_id ou mesa_numero inválidos (possível chamado fantasma):', data);
        return;
      }

      console.log('📢 Admin: Chamado de cliente recebido!', data);
      tocarNotificacao('campainha');
      iniciarPiscarTitulo();

      const mesaNum = data.mesa_numero;
      const nomeChamado = formatarNomeMesaNotificacao(mesaNum, data.is_comanda, data);
      const msg = data.mensagem || `${nomeChamado} está solicitando atendimento agora!`;
      
      exibirNotificacaoNativa('🛎️ CHAMADO DE CLIENTE', msg, `chamado-${data.mesa_id}`, '🛎️');
      mostrarToast(`🛎️ CHAMADO: ${nomeChamado}`, 'erro'); // Usa cor de destaque
      
      mostrarAlerta(msg, "🛎️ CHAMADO DE CLIENTE", "🛎️");
    });

    // EVENTO: SOLICITAÇÃO DE FECHAMENTO PELO CLIENTE (💰)
    channel.bind('solicitacao-fechamento-cliente', (data) => {
      const mesaNum = data.mesa_numero || 'X';
      if (String(mesaNum).toUpperCase().includes('DELIVERY')) {
        return; // Delivery não gera alerta de fechamento de conta de mesa
      }
      console.log('📢 Admin: Solicitação de fechamento recebida!', data);

      // Marca para deduplicar com o evento status-atualizado (aguardando_fechamento)
      if (data.pedido_id) markRecentClosureNotified(data.pedido_id);
      if (data.mesa_id) markRecentClosureNotified(`mesa-${data.mesa_id}`);
      if (data.mesa_numero) markRecentClosureNotified(`mesa-num-${data.mesa_numero}`);

      tocarNotificacao('campainha');
      iniciarPiscarTitulo();

      const nomeConta = formatarNomeMesaNotificacao(mesaNum, data.is_comanda, data);
      const msg = data.mensagem || `💰 ${nomeConta} solicitou o fechamento da conta!`;
      
      exibirNotificacaoNativa('💰 SOLICITAÇÃO DE CONTA', msg, `fechamento-${data.mesa_id}`, '💰');
      mostrarToast(`💰 CONTA: ${nomeConta}`, 'sucesso');
      
      // Recarrega imediatamente para já posicionar a mesa na coluna Fechamento em background
      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => {
        carregarPedidos();
      }, 50);

      // E ao clicar em OK no modal, força nova atualização visual imediata
      mostrarAlerta(msg, "💰 FECHAMENTO DE CONTA", "💰").then(() => {
        carregarPedidos();
        if (abaAtiva === 'lancar') carregarMesasLancar();
      });
    });

    // EVENTO: NOVO PEDIDO
    channel.bind('novo-pedido', (data) => {
      console.log('📢 Admin: Novo pedido recebido!', data);
      
      const p = data.pedido;
      const isAddition = !!data.is_addition;
      const isPropriaEdicaoAdmin = (ultimoPedidoEditadoPeloAdmin !== null) && (
        (p && String(p.id) === String(ultimoPedidoEditadoPeloAdmin)) ||
        (data && String(data.pedido_id) === String(ultimoPedidoEditadoPeloAdmin))
      );
      const isProprioNovoPedidoAdmin = (window.ultimoPedidoCriadoPeloAdmin !== null && window.ultimoPedidoCriadoPeloAdmin !== undefined && (
        (p && String(p.id) === String(window.ultimoPedidoCriadoPeloAdmin)) ||
        (data && String(data.pedido_id) === String(window.ultimoPedidoCriadoPeloAdmin))
      )) || (
        Boolean(enviandoPedidoLote) && 
        Boolean(p) && 
        (p.garcom_id === 'ADMIN' || (window.adminEnviandoPedidoMesaId && String(p.mesa_id) === String(window.adminEnviandoPedidoMesaId))) &&
        (Date.now() - (window.adminEnviandoPedidoTimestamp || 0) < 7000)
      );

      const isDelivery = (p && p.garcom_id === 'DELIVERY') || (data && data.garcom_id === 'DELIVERY');
      const isRetirada = isDelivery && typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal(p || data);
      const isFuncPedido = (p && typeof isPedidoFuncionario === 'function' && isPedidoFuncionario(p)) || (data && (data.is_funcionario || (data.tipo === 'funcionario')));
      let nomeExibicao = 'X';
      
      if (p) {
        const pNorm = Object.assign({}, data || {}, p, {
          mesa_tipo: p.mesa_tipo || (data ? data.mesa_tipo : null),
          is_comanda: (p.is_comanda !== undefined && p.is_comanda !== null) ? p.is_comanda : (data ? data.is_comanda : 0)
        });
        if (isDelivery) nomeExibicao = `${isRetirada ? 'Retirada' : 'DELIVERY'} #${p.id}`;
        else if (isFuncPedido) nomeExibicao = `Funcionário: ${extrairNomeLimpoFuncionario(pNorm)} (#${p.id})`;
        else if (p.mesa_numero) nomeExibicao = `${formatarNomeMesaNotificacao(p.mesa_numero, pNorm.is_comanda, pNorm)} (#${p.id})`;
        else nomeExibicao = `Balcão (#${p.id})`;
      } else if (isFuncPedido) {
        nomeExibicao = `Funcionário: ${extrairNomeLimpoFuncionario(data.funcionario_nome || data.mesa_numero || 'Colaborador')}${data.pedido_id ? ` (#${data.pedido_id})` : ''}`;
      } else if (isDelivery && data.pedido_id) {
        nomeExibicao = `${isRetirada ? 'Retirada' : 'DELIVERY'} #${data.pedido_id}`;
      } else if (data.mesa_numero || data.pedido_id) {
        const mTmp = data.mesa_numero ? formatarNomeMesaNotificacao(data.mesa_numero, data.is_comanda, data) : 'Balcão';
        nomeExibicao = `${mTmp}${data.pedido_id ? ` (#${data.pedido_id})` : ''}`;
      }

      const mesaId = p ? p.mesa_id : 'geral';

      const pedMemNovo = (Array.isArray(pedidos) && (p ? p.id : (data.pedido_id || data.id)))
        ? pedidos.find(x => x && String(x.id) === String(p ? p.id : (data.pedido_id || data.id)))
        : null;
      const isRemoval = !!data.is_removal || (data.tipo_edicao === 'remocao') ||
        (data.detalhes_edicao && data.detalhes_edicao.includes('➖') && !data.detalhes_edicao.includes('➕') && !data.detalhes_edicao.includes('🔄'));
      const isSubstitution = !!data.is_substitution || (data.tipo_edicao === 'substituicao') ||
        (data.detalhes_edicao && data.detalhes_edicao.includes('🔄') && !data.detalhes_edicao.includes('➕') && !data.detalhes_edicao.includes('➖'));
      const isMixed = (data.tipo_edicao === 'misto') ||
        (data.detalhes_edicao && data.detalhes_edicao.includes('➕') && data.detalhes_edicao.includes('➖'));
      const isAdditionOrEdit = isAddition || isRemoval || isSubstitution || isMixed;

      if (isAdditionOrEdit) {
        const pedId = p ? p.id : (data.pedido_id || data.id);
        const isJaNotificado = isRecentAdditionNotified(pedId);
        markRecentAdditionNotified(pedId);

        if (!isJaNotificado) {
          const infoUpd = montarDadosNotificacaoAtualizacao(
            Object.assign({}, data || {}, p || {}),
            nomeExibicao,
            pedMemNovo || p
          );
          if (!isPropriaEdicaoAdmin) {
            tocarNotificacao(); 
            iniciarPiscarTitulo();
            exibirNotificacaoNativa(infoUpd.sinoTitulo, infoUpd.sinoDesc, `mod-ped-${pedId}`, infoUpd.sinoIcone);
            mostrarToast(infoUpd.toastMsg);
          } else {
            adicionarNotificacao(infoUpd.sinoTitulo, infoUpd.sinoDesc, infoUpd.sinoIcone);
          }
        }
      } else {
        const infoNovo = montarDadosNotificacaoNovoPedido(data, p, nomeExibicao);
        if (!isProprioNovoPedidoAdmin) {
          tocarNotificacao(); 
          iniciarPiscarTitulo();
          exibirNotificacaoNativa(infoNovo.sinoTitulo, infoNovo.sinoDesc, `mesa-${mesaId}`, infoNovo.sinoIcone);
          mostrarToast(infoNovo.toastMsg);
        } else {
          adicionarNotificacao(infoNovo.sinoTitulo, infoNovo.sinoDesc, infoNovo.sinoIcone);
        }
      }

      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => {
        carregarPedidos();
        atualizarModaisAdminAbertosEmTempoReal();
      }, 100);
      atualizarModaisAdminAbertosEmTempoReal();
    });

    // EVENTO: PEDIDO PRONTO (COZINHA / CHURRASQUEIRO)
    channel.bind('pedido-pronto', (data) => {
      console.log('📢 Admin: Pedido pronto!', data);
      tocarNotificacao(); 
      iniciarPiscarTitulo();

      const pedMemPronto = (Array.isArray(pedidos) && data.pedido_id)
        ? pedidos.find(x => x && String(x.id) === String(data.pedido_id))
        : null;
      const mergedPronto = mesclarMetaNotificacaoPedido(data, pedMemPronto);
      const mesa = data.mesa_numero || 'X';
      const isDelivPronto = mergedPronto.garcom_id === 'DELIVERY' || String(mesa).toUpperCase().includes('DELIVERY');
      const isRetPronto = isDelivPronto && typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal(mergedPronto);
      const isFuncPronto = !!data.is_funcionario || (data.tipo === 'funcionario') || (data.mesa_tipo === 'funcionario') || /^(funcion[aá]rio|func|staff|f-)/i.test(mesa) || (pedMemPronto && isPedidoFuncionario(pedMemPronto));
      let labelMesa = '';
      if (isFuncPronto) {
        const fn = extrairNomeLimpoFuncionario(data.funcionario_nome || (pedMemPronto ? extrairNomeLimpoFuncionario(pedMemPronto) : mesa));
        labelMesa = `Funcionário: ${fn} (#${data.pedido_id})`;
      } else if (isDelivPronto) {
        labelMesa = `${isRetPronto ? 'Retirada' : 'DELIVERY'} #${data.pedido_id}`;
      } else if (mesa === 'BALCÃO' || mesa === 'Balcão') {
        labelMesa = `Balcão (#${data.pedido_id})`;
      } else {
        labelMesa = `${formatarNomeMesaNotificacao(mesa, mergedPronto.is_comanda, { mesa_tipo: mergedPronto.mesa_tipo })} (#${data.pedido_id})`;
      }

      const infoPronto = montarDadosNotificacaoPronto(data, labelMesa, pedMemPronto);
      adicionarNotificacao(infoPronto.sinoTitulo, infoPronto.sinoDesc, infoPronto.sinoIcone);
      exibirNotificacaoNativa(infoPronto.sinoTitulo, infoPronto.sinoDesc, `mesa-${data.mesa_id || data.pedido_id}`, infoPronto.sinoIcone);
      mostrarToast(infoPronto.toastMsg);
      if (isFuncPronto || data.marcado_entregue_direto) {
        if (data.pedido_id) {
          window._ultimosProntosFuncAdmin = window._ultimosProntosFuncAdmin || new Map();
          const agoraPronto = Date.now();
          for (const [k, t] of window._ultimosProntosFuncAdmin.entries()) {
            if (agoraPronto - t > 10000) window._ultimosProntosFuncAdmin.delete(k);
          }
          window._ultimosProntosFuncAdmin.set(String(data.pedido_id), agoraPronto);
        }
      } else {
        mostrarAlerta(infoPronto.sinoDesc, infoPronto.alertaTitulo, infoPronto.sinoIcone);
      }

      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => {
        carregarPedidos();
        atualizarModaisAdminAbertosEmTempoReal();
      }, 100);
      atualizarModaisAdminAbertosEmTempoReal();
    });

      // EVENTO: MENU ATUALIZADO (SINCRONIZAÇÃO DE ESTOQUE)
      channel.bind('menu-atualizado', (data) => {
        console.log('🔄 Admin: Estoque/Cardápio atualizado via Pusher!', data);

        if (data && data.onlyStock && Array.isArray(data.stocks)) {
          aplicarAtualizacaoIncrementalEstoqueAdmin(data.stocks);
          return;
        }

        // Adiciona um pequeno delay para garantir que o banco terminou a gravação
        setTimeout(async () => {
          // Recarrega a variável global cardapio forçando bypass de qualquer cache
          try {
            invalidarCacheMenuAdmin();
            const res = await fetch('/api/menu?admin=true', { cache: 'no-cache' });
            if (res.ok) {
              cardapio = await res.json();
              _menuAdminCacheData = cardapio;
              _menuAdminCacheTs = Date.now();

              // Se estiver na aba de configurações, redesenha a lista
              if (abaAtiva === 'configuracoes') {
                  exibirMenuConfig();
              }
              // Se estiver na aba de lançamento, redesenha os itens
              if (abaAtiva === 'lancar') {
                  const catAtiva = document.querySelector('#lancar-menu-categorias .cat-mini.ativa');
                  const catNome = catAtiva ? catAtiva.id.replace('cat-lancar-', '') : 'todas';
                  exibirMenuLancar(catNome);
              }
            }
          } catch (err) {
            console.error('Erro ao atualizar menu via Pusher:', err);
          }
        }, 300);
      });

      channel.bind('mesas-atualizadas', () => {
        if (abaAtiva === 'lancar') carregarMesasLancar();
        carregarPedidos();
      });

      // EVENTO: STATUS ATUALIZADO (Mesa/Pedido)
    channel.bind('status-atualizado', (data) => {
      console.log('📢 Admin: Status status-atualizado recebido!', data);
      if (!data) return;

      const pedMemEvt = (Array.isArray(pedidos) && data.pedido_id)
        ? pedidos.find(x => x && String(x.id) === String(data.pedido_id))
        : null;
      const isFunc = !!data.is_funcionario || (data.tipo === 'funcionario') || (data.mesa_tipo === 'funcionario') ||
        /^(func|staff|f-)/i.test(data.mesa_numero || '') || (pedMemEvt && isPedidoFuncionario(pedMemEvt));
      const isDeliveryEvtBase = data.garcom_id === 'DELIVERY' || (pedMemEvt && pedMemEvt.garcom_id === 'DELIVERY') ||
        String(data.mesa_numero || '').toUpperCase().includes('DELIVERY');
      const isRetiradaEvtBase = isDeliveryEvtBase && typeof isPedidoRetiradaLocal === 'function' && isPedidoRetiradaLocal(pedMemEvt || data);
      let nMesa = '';
      if (isFunc) {
        const fn = extrairNomeLimpoFuncionario(data.funcionario_nome || data.mesa_numero || (pedMemEvt ? extrairNomeLimpoFuncionario(pedMemEvt) : ''));
        nMesa = `Funcionário: ${fn}${data.pedido_id ? ` (#${data.pedido_id})` : ''}`;
      } else if (isDeliveryEvtBase) {
        nMesa = `${isRetiradaEvtBase ? 'Retirada' : 'DELIVERY'} #${data.pedido_id || data.mesa_id}`;
      } else {
        const mesaData = data.mesa_numero || data.mesa_id;
        const pIdStr = data.pedido_id ? ` (#${data.pedido_id})` : '';
        const mesaTipoEvt = data.mesa_tipo || (pedMemEvt ? pedMemEvt.mesa_tipo : null);
        const isComEvtNome = (data.is_comanda !== undefined && data.is_comanda !== null) ? data.is_comanda : (pedMemEvt ? pedMemEvt.is_comanda : 0);
        if (!mesaData || mesaData === 'X' || /^(balc[aã]o|balcao)$/i.test(String(mesaData).trim())) {
          nMesa = `Balcão${pIdStr}`;
        } else {
          nMesa = formatarNomeMesaNotificacao(mesaData, isComEvtNome, { mesa_tipo: mesaTipoEvt }) + pIdStr;
        }
      }
      
      const tagMesa = `mesa-${data.mesa_id}`;

      if (data.status === 'transferida' || data.origem === 'transferencia' || data.tipo_atualizacao === 'transferencia') {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => { carregarPedidos(); }, 100);
        return; // Suprime completamente alertas de "mesa liberada" durante transferência de mesa
      }

      if (data.status === 'liberada') {
        const isPropriaLiberacao = (window.ultimaMesaLiberadaPeloAdmin !== null && window.ultimaMesaLiberadaPeloAdmin !== undefined) && (
          String(data.mesa_id) === String(window.ultimaMesaLiberadaPeloAdmin) ||
          String(data.mesa_numero) === String(window.ultimaMesaLiberadaPeloAdmin)
        );
        const mesaFechadaPorPagamento = data.mesa_id !== null && data.mesa_id !== undefined && window._ultimasMesasFechadasNoSino && window._ultimasMesasFechadasNoSino.has(String(data.mesa_id));

        if (data.origem_atualizacao === 'pagamento_parcial_total') {
          const isProprioParcial = (window.adminPagamentoParcialPedidoId !== null && window.adminPagamentoParcialPedidoId !== undefined) && (
            String(data.pedido_id) === String(window.adminPagamentoParcialPedidoId)
          );
          if (isProprioParcial || isPropriaLiberacao) {
            clearTimeout(timeoutPusher);
            timeoutPusher = setTimeout(() => { carregarPedidos(); atualizarHistoricoSeVisivel(); }, 100);
            return;
          }
          const isComParc = (data.is_comanda == 1 || data.is_comanda === true || /^comanda\b/i.test(nMesa));
          const isBalcaoParc = !isFunc && (data.mesa_tipo === 'balcao' || (pedMemEvt && pedMemEvt.mesa_tipo === 'balcao') || /balc[aã]o|balcao/i.test(nMesa) || /balc[aã]o|balcao/i.test(String(data.mesa_numero || '')));
          const localSemIdParc = formatarNomeLimpoMesaOuComanda(nMesa.replace(/\s*\(#\d+\)\s*$/, '').trim(), isComParc, isFunc ? { is_funcionario: true, funcionario_nome: data.funcionario_nome || nMesa } : null);
          const msgParcFinal = montarDadosNotificacaoFechamento({
            pedidoId: data.pedido_id,
            localNome: localSemIdParc,
            valor: data.valor_fechamento,
            formaPagamento: data.forma_pagamento,
            isDelivery: false,
            isRetirada: false,
            isBalcao: isBalcaoParc,
            isComanda: isComParc,
            isFuncionario: isFunc
          });
          adicionarNotificacao(msgParcFinal.sinoTitulo, msgParcFinal.sinoDesc, msgParcFinal.sinoIcone);
          tocarNotificacao();
          exibirNotificacaoNativa(msgParcFinal.sinoTitulo, msgParcFinal.sinoDesc, tagMesa, msgParcFinal.sinoIcone);
          mostrarToast(msgParcFinal.toastMsg, msgParcFinal.tipoToast);
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); atualizarHistoricoSeVisivel(); }, 100);
          return;
        }

        // Quando a mesa acabou de ser fechada pelo fluxo de pagamento ('entregue'), evita duplicar 'MESA LIBERADA' no Sininho
        if (mesaFechadaPorPagamento) {
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); }, 100);
          return;
        }

        const catLib = obterCategoriaNotificacaoPedido(Object.assign({}, pedMemEvt || {}, data || {}), nMesa);
        const tituloLib = isFunc ? '💼 CONSUMO ENCERRADO' : (catLib.isBalcao ? '🏪 BALCÃO LIBERADO' : '🔓 MESA LIBERADA');
        const descLib = isFunc
          ? `${nMesa} teve o consumo de turno finalizado.`
          : (catLib.isBalcao ? `${nMesa} foi liberado.` : `${nMesa} está livre para o próximo cliente.`);
        const iconeLib = isFunc ? '💼' : (catLib.isBalcao ? '🏪' : '🔓');
        adicionarNotificacao(tituloLib, descLib, iconeLib);

        if (isPropriaLiberacao) {
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); }, 100);
          return; // Suprime toast redundante pois o admin já confirmou no modal
        }

        tocarNotificacao();
        if (isFunc) {
          exibirNotificacaoNativa('💼 Consumo Finalizado', `${nMesa} finalizado com sucesso.`, tagMesa, '💼');
          mostrarToast(`💼 ${nMesa} finalizado com sucesso!`);
        } else if (catLib.isBalcao) {
          exibirNotificacaoNativa('🏪 Balcão Liberado', `${nMesa} foi liberado.`, tagMesa, '🏪');
          mostrarToast(`🏪 ${nMesa} liberado`);
        } else {
          exibirNotificacaoNativa('✅ Mesa Liberada', `${nMesa} está livre para o próximo cliente.`, tagMesa, '🔓');
          mostrarToast(`✅ ${nMesa} liberada`);
        }
      } 
      else if (data.status === 'itens_adicionados') {
        // Ignorado aqui para evitar alertas visuais, sonoros e envio de WhatsApp duplicados.
        // O evento 'novo-pedido' com (is_addition = true) já notifica o painel.
        pedidoAtualizadoId = data.pedido_id;
      }
      else if (data.status === 'aguardando_fechamento') {
        const isDelivery = isDeliveryEvtBase || (nMesa && nMesa.toUpperCase().includes('DELIVERY'));
        if (isDelivery) {
          const isPropriaEntregaDelivery = (window.adminMarcandoEntregaDeliveryId !== null && window.adminMarcandoEntregaDeliveryId !== undefined) && (
            String(data.pedido_id) === String(window.adminMarcandoEntregaDeliveryId)
          );
          if (isPropriaEntregaDelivery) {
            clearTimeout(timeoutPusher);
            timeoutPusher = setTimeout(() => { carregarPedidos(); }, 100);
            return;
          }
          const infoEntDeliv = montarDadosNotificacaoEntregaDeliveryRetirada(data, nMesa, isRetiradaEvtBase, pedMemEvt, true);
          adicionarNotificacao(infoEntDeliv.sinoTitulo, infoEntDeliv.sinoDesc, infoEntDeliv.sinoIcone);
          mostrarToast(infoEntDeliv.toastMsg);
          return;
        }

        // Se o próprio Admin está em processo de pagamento/finalização deste pedido ou é Balcão imediato, suprime toast/sino intermediário
        const isPropriaFinalizacao = (window.adminFinalizandoPedidoId !== null && window.adminFinalizandoPedidoId !== undefined) && (
          String(data.pedido_id) === String(window.adminFinalizandoPedidoId)
        );
        if (isPropriaFinalizacao || data.finalizacao_direta || data.balcao_imediato == 1) {
          return;
        }

        // Se já foi notificado recentemente pelo evento 'solicitacao-fechamento-cliente', suprime o toast duplicado
        const jaNotificado = (data.pedido_id && isRecentClosureNotified(data.pedido_id)) ||
                             (data.mesa_id && isRecentClosureNotified(`mesa-${data.mesa_id}`)) ||
                             (data.mesa_numero && isRecentClosureNotified(`mesa-num-${data.mesa_numero}`));
        if (jaNotificado) {
          return;
        }

        if (isFunc) {
          adicionarNotificacao('💼 ACERTO DE DIÁRIA', `${nMesa} está aguardando acerto de turno.`, '💼');
          tocarNotificacao();
          exibirNotificacaoNativa('💼 Acerto de Diária', `${nMesa} está aguardando acerto.`, tagMesa, '💼');
          mostrarToast(`💼 Acerto de Diária: ${nMesa}`);
        } else {
          adicionarNotificacao('🛎️ Fechamento', `${nMesa} está aguardando fechamento.`, '💰');
          tocarNotificacao();
          exibirNotificacaoNativa('🛎️ Fechamento', `${nMesa} está aguardando fechamento.`, tagMesa, '💰');
          mostrarToast(`🛎️ Fechamento: ${nMesa}`);
        }
      }
      else if (data.status === 'cancelado') {
        const isProprioCancelamentoToastLocal = (window.ultimoCancelamentoComToastLocalId !== null && window.ultimoCancelamentoComToastLocalId !== undefined) && (
          String(data.pedido_id) === String(window.ultimoCancelamentoComToastLocalId)
        );
        if (data.pedido_id) {
          pedidosCanceladosRecentemente.add(Number(data.pedido_id));
          setTimeout(() => pedidosCanceladosRecentemente.delete(Number(data.pedido_id)), 20000);
        }
        if (pedidoEmOpcoes && String(pedidoEmOpcoes.id) === String(data.pedido_id)) {
          fecharModalOpcoes();
        }
        if (pedidoParaFecharAdmin && String(pedidoParaFecharAdmin.id) === String(data.pedido_id)) {
          fecharModalFechamentoAdmin(true);
        }
        if (pedidoEmEdicao && String(pedidoEmEdicao.id) === String(data.pedido_id)) {
          fecharModal(true);
        }
        const infoCanc = montarDadosNotificacaoCancelamento(data, nMesa, pedMemEvt);
        adicionarNotificacao(infoCanc.sinoTitulo, infoCanc.sinoDesc, infoCanc.sinoIcone);
        if (isProprioCancelamentoToastLocal) {
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); atualizarHistoricoSeVisivel(); }, 100);
          return;
        }
        tocarNotificacao();
        exibirNotificacaoNativa(infoCanc.sinoTitulo, infoCanc.sinoDesc, tagMesa, infoCanc.sinoIcone);
        mostrarToast(infoCanc.toastMsg);
      }
      else if (data.status === 'servido') {
        const isProprioServido = (window.ultimoPedidoServidoPeloAdmin !== null && window.ultimoPedidoServidoPeloAdmin !== undefined) && (
          String(data.pedido_id) === String(window.ultimoPedidoServidoPeloAdmin)
        );
        const isConclusaoSetorFunc = Boolean(
          (isFunc || data.marcado_entregue_direto === true) && (
            data.origem_atualizacao === 'setor_concluido' ||
            data.marcado_entregue_direto === true ||
            (data.pedido_id && window._ultimosProntosFuncAdmin && (Date.now() - (window._ultimosProntosFuncAdmin.get(String(data.pedido_id)) || 0) < 10000))
          )
        );
        const infoServido = montarDadosNotificacaoServido(data, nMesa, pedMemEvt);
        if (isProprioServido) {
          adicionarNotificacao(infoServido.titulo, infoServido.desc, infoServido.icone);
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); }, 100);
          return; // Suprime toast redundante pois o admin já viu a confirmação da sua ação
        }

        if (!isConclusaoSetorFunc) {
          tocarNotificacao();
          exibirNotificacaoNativa(infoServido.titulo, infoServido.desc, tagMesa, infoServido.icone);
          mostrarToast(infoServido.toast);
        }
      }
      else if (data.status === 'entregue') {
        const isPropriaFinalizacao = (window.ultimoPedidoFinalizadoPeloAdmin !== null && window.ultimoPedidoFinalizadoPeloAdmin !== undefined) && (
          String(data.pedido_id) === String(window.ultimoPedidoFinalizadoPeloAdmin)
        );
        const jaNoSino = data.pedido_id !== null && data.pedido_id !== undefined && window._ultimosFechamentosNoSino && window._ultimosFechamentosNoSino.has(String(data.pedido_id));

        const pedMemoria = pedMemEvt;
        const isDeliveryEvt = isDeliveryEvtBase || (nMesa && nMesa.toUpperCase().includes('DELIVERY'));
        const isRetiradaEvt = isRetiradaEvtBase || (isDeliveryEvt && pedMemoria && isPedidoRetiradaLocal(pedMemoria));
        const isComEvt = (data.is_comanda == 1 || data.is_comanda === true || /^comanda\b/i.test(nMesa));
        const isBalcaoEvt = !isFunc && !isDeliveryEvt && (
          data.mesa_tipo === 'balcao' ||
          data.balcao_imediato == 1 ||
          /balc[aã]o|balcao/i.test(nMesa) ||
          /balc[aã]o|balcao/i.test(String(data.mesa_numero || '')) ||
          (pedMemoria && isPedidoBalcao(pedMemoria))
        );
        const localSemId = formatarNomeLimpoMesaOuComanda(nMesa.replace(/\s*\(#\d+\)\s*$/, '').trim(), isComEvt, isFunc ? { is_funcionario: true, funcionario_nome: data.funcionario_nome || nMesa } : null);

        const dadosLocalFallback = (window.ultimoFechamentoAdminResumo && String(window.ultimoFechamentoAdminResumo.pedidoId) === String(data.pedido_id))
          ? window.ultimoFechamentoAdminResumo
          : null;
        const valorFinalEvt = (data.valor_fechamento !== undefined && data.valor_fechamento !== null)
          ? data.valor_fechamento
          : (dadosLocalFallback ? dadosLocalFallback.total : null);
        const formaFinalEvt = data.forma_pagamento || (dadosLocalFallback ? dadosLocalFallback.formaPagamento : null);

        const msgLimpa = montarDadosNotificacaoFechamento({
          pedidoId: data.pedido_id,
          localNome: localSemId,
          valor: valorFinalEvt,
          formaPagamento: formaFinalEvt,
          isDelivery: isDeliveryEvt,
          isRetirada: isRetiradaEvt,
          isBalcao: isBalcaoEvt,
          isComanda: isComEvt,
          isFuncionario: isFunc
        });

        // Marca a mesa como recém-fechada pelo pagamento para o evento /liberar subsequente não duplicar no Sininho
        marcarFechamentoNotificadoNoSino(data.pedido_id, data.mesa_id);

        if (!jaNoSino) {
          adicionarNotificacao(msgLimpa.sinoTitulo, msgLimpa.sinoDesc, msgLimpa.sinoIcone);
        }

        if (isPropriaFinalizacao) {
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); atualizarHistoricoSeVisivel(); }, 100);
          return; // Suprime toast redundante pois o admin já viu a confirmação da sua ação
        }

        if (!isDeliveryEvt) tocarNotificacao();
        exibirNotificacaoNativa(msgLimpa.sinoTitulo, msgLimpa.sinoDesc, tagMesa, msgLimpa.sinoIcone);
        mostrarToast(msgLimpa.toastMsg, msgLimpa.tipoToast);
      }
      else if (data.cobrar_taxa !== undefined) {
        mostrarToast(`ℹ️ ${nMesa}: Taxa de 10% ${data.cobrar_taxa ? 'ativada' : 'desativada'}`);
      }
      else if (data.status === 'ajuste_conta') {
        const isProprioAjuste = (window.ultimoAjusteSalvoAdmin !== null && window.ultimoAjusteSalvoAdmin !== undefined) && (
          String(data.pedido_id) === String(window.ultimoAjusteSalvoAdmin)
        );

        const formataTotal = (val) => {
          const num = Number(val || 0);
          return isNaN(num) ? '0,00' : num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        };
        const textoTotal = ` (Novo Total: R$ ${formataTotal(data.total)})`;
        const descAjuste = data.detalhes_ajuste || 'Ajuste de conta realizado';
        const descCompleta = `${nMesa}: ${descAjuste}${textoTotal}`;

        // Registra sempre na central de notificações (Sininho)
        adicionarNotificacao('🏷️ AJUSTE DE CONTA', descCompleta, '🏷️');

        // Se NÃO foi este próprio operador/aba quem salvou agora, exibe Toast informativo na tela
        if (!isProprioAjuste) {
          mostrarToast(`🏷️ Ajuste: ${descCompleta}`, 'info', '🏷️ AJUSTE DE CONTA');
        }

        // Sem emissão de som (conforme aprovado: visual apenas no Toast + Sininho)
      }
      else if (data.status === 'mesa_transferida') {
        const orig = data.mesa_origem || 'Mesa';
        const dest = data.mesa_destino || 'Mesa';
        const transferKey = `${data.pedido_id}_${orig}_${dest}_${data.merged ? 'merge' : 'move'}`;

        window._ultimasTransferenciasNotificadas = window._ultimasTransferenciasNotificadas || new Set();
        if (window._ultimasTransferenciasNotificadas.has(transferKey)) {
          return; // Previne estritamente qualquer toast ou sininho duplicado
        }
        window._ultimasTransferenciasNotificadas.add(transferKey);
        setTimeout(() => {
          if (window._ultimasTransferenciasNotificadas) {
            window._ultimasTransferenciasNotificadas.delete(transferKey);
          }
        }, 10000);

        const isUnificacao = !!data.merged;
        const titulo = isUnificacao ? '🔀 MESAS UNIFICADAS' : '🔄 MESA TRANSFERIDA';
        const icone = isUnificacao ? '🔀' : '🔄';
        const pIdStr = data.pedido_id ? ` (#${data.pedido_id})` : '';
        const descTexto = data.detalhes_transferencia || (
          isUnificacao ? `${orig} unificada com ${dest}` : `${orig} transferida para ${dest}`
        );
        const descCompleta = `${descTexto}${pIdStr}`;

        // 1. Registra no Sininho (Central de Notificações)
        adicionarNotificacao(titulo, descCompleta, icone);

        // 2. Exibe o Toast visual na tela (sem som)
        mostrarToast(descCompleta, 'info', titulo);
      }
      else if (data.status === 'itens_atualizados') {
        if (data.origem_atualizacao === 'pagamento_fracao' || data.origem_atualizacao === 'pagamento_parcial') {
          const isProprioParcial = (window.adminPagamentoParcialPedidoId !== null && window.adminPagamentoParcialPedidoId !== undefined) && (
            String(data.pedido_id) === String(window.adminPagamentoParcialPedidoId)
          );
          if (!isProprioParcial) {
            const valorParcialFmt = formatarValorNotificacaoBR(data.valor_pago);
            const formaParc = data.forma_pagamento ? ` (${data.forma_pagamento})` : '';
            const msgParc = `${nMesa}: R$ ${valorParcialFmt}${formaParc}`;
            adicionarNotificacao('💳 PAGAMENTO PARCIAL', msgParc, '💳');
            mostrarToast(`💳 Pagamento parcial: ${msgParc}`, 'info');
          }
          clearTimeout(timeoutPusher);
          timeoutPusher = setTimeout(() => { carregarPedidos(); }, 100);
          return;
        }
        const isPropriaEdicaoAdmin = (ultimoPedidoEditadoPeloAdmin !== null) && (
          String(data.pedido_id) === String(ultimoPedidoEditadoPeloAdmin)
        );
        const isAdicaoRecente = isRecentAdditionNotified(data.pedido_id);
        markRecentAdditionNotified(data.pedido_id);
        const infoUpd = montarDadosNotificacaoAtualizacao(data, nMesa, pedMemEvt);
        if (!isPropriaEdicaoAdmin && !isAdicaoRecente) {
          exibirNotificacaoNativa(infoUpd.sinoTitulo, infoUpd.sinoDesc, `mod-ped-${data.pedido_id}`, infoUpd.sinoIcone);
          mostrarToast(infoUpd.toastMsg);
        } else if (isPropriaEdicaoAdmin && !isAdicaoRecente && infoUpd.detalhes) {
          adicionarNotificacao(infoUpd.sinoTitulo, infoUpd.sinoDesc, infoUpd.sinoIcone);
        }
      }

      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => {
        carregarPedidos();
        if (data.status === 'entregue' || data.status === 'cancelado') {
          atualizarHistoricoSeVisivel();
        }
        atualizarModaisAdminAbertosEmTempoReal();
      }, 100);
      atualizarModaisAdminAbertosEmTempoReal();
    });

    // EVENTO: CAIXA ATUALIZADO
    channel.bind('status-caixa-atualizado', (data) => {
      console.log('📢 Admin: Status do caixa atualizado', data);
      tocarNotificacao();
      carregarStatusCaixa();
      
      if (data.status === 'fechado') {
          limparNotificacoes();
          mostrarToast('Caixa fechado com sucesso!', 'warning', '💰 CAIXA');
      } else if (data.status === 'aberto') {
          mostrarToast('Caixa aberto com sucesso!', 'success', '💰 CAIXA');
      }

      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => {
        carregarPedidos();
        atualizarModaisAdminAbertosEmTempoReal();
      }, 100);
      atualizarModaisAdminAbertosEmTempoReal();
    });

    // EVENTO: STATUS DO DELIVERY
    channel.bind('cardapio-status-atualizado', (data) => { const check = document.getElementById('check-cardapio'); if (check) check.checked = data.cardapio_aberto; });
    channel.bind('config-mesas-compartilhadas-atualizada', (data) => { const check = document.getElementById('check-mesas-compartilhadas'); if (check) check.checked = !!data.mesas_compartilhadas; });
    channel.bind('som-global-atualizado', (data) => {
      if (!data) return;
      if (data.somAdmin) {
        localStorage.setItem('admin_som_global', data.somAdmin);
        const selAdm = document.getElementById('config-som-admin');
        if (selAdm) selAdm.value = data.somAdmin;
      }
      if (data.somWhatsapp) {
        localStorage.setItem('admin_som_whatsapp_tipo', data.somWhatsapp);
        const selZap = document.getElementById('config-som-whatsapp');
        if (selZap) selZap.value = data.somWhatsapp;
      }
    });
    channel.bind('delivery-status-atualizado', (data) => {
      console.log('📢 Status do Delivery atualizado:', data);
      const check = document.getElementById('check-delivery');
      if (check) {
        check.checked = data.delivery_aberto;
        atualizarIconeDelivery(data.delivery_aberto);
      }
      const enabled = !!data.delivery_aberto;
      const tit = enabled ? "🛵 DELIVERY ATIVADO" : "🛑 DELIVERY DESATIVADO";
      const msg = enabled ? "O sistema de delivery está aberto para novos pedidos." : "O sistema de delivery foi encerrado/pausado.";
      exibirNotificacaoNativa(tit, msg, 'delivery-status');
      mostrarToast(enabled ? "🛵 Delivery ATIVADO" : "🛑 Delivery DESATIVADO", enabled ? 'sucesso' : 'alerta');
    });

    channel.bind('estoque-baixo', (data) => {
      console.log('📢 Admin: Estoque baixo!', data);
      mostrarToast(data.mensagem, 'estoque');
      tocarNotificacao('windows');
      exibirNotificacaoNativa('⚠️ ESTOQUE BAIXO', data.mensagem, `estoque-${data.id}`);
    });

    // OBS: 'menu-atualizado' é tratado uma única vez acima (estoque/cardápio).
    // Um segundo bind do mesmo evento era descartado pelo deduplicador e nunca executava.

    // EVENTO: STATUS DO COLABORADOR ALTERADO (GARÇOM / MOTOBOY / COZINHA / CHURRASQUEIRO)
    channel.bind('garcom-status-alterado', (data) => {
      console.log('📢 Admin: Status de colaborador alterado!', data);
      notificarStatusEquipeAdmin(data);
      if (data && data.garcom_id && window.listaGarconsAtual) {
        const alvo = window.listaGarconsAtual.find(g => String(g.id) === String(data.garcom_id) || String(g.usuario) === String(data.usuario));
        if (alvo) {
          if (data.is_online !== undefined) alvo.is_online = data.is_online;
          if (data.pausado !== undefined) alvo.pausado = data.pausado;
        }
      }
      exibirGarconsConfig();
    });

    // EVENTO: STATUS DE FILA DO SETOR ALTERADO (COZINHA, CHURRASQUEIRO, MOTOBOY)
    channel.bind('setor-fila-alterada', (data) => {
      console.log('📢 Admin: Status de fila do setor alterado!', data);
      notificarStatusEquipeAdmin(data);
      if (data && (data.garcom_id || data.user_id) && window.listaGarconsAtual) {
        const alvo = window.listaGarconsAtual.find(g => String(g.id) === String(data.garcom_id) || String(g.usuario) === String(data.user_id));
        if (alvo) {
          if (data.is_online !== undefined) alvo.is_online = data.is_online;
          if (data.pausado !== undefined) alvo.pausado = data.pausado;
        }
      }
      exibirGarconsConfig();
    });

    // EVENTOS DE RASCUNHO (CARDÁPIO DIGITAL)
    channel.bind('rascunho-recebido', (data) => {
      console.log('📢 Admin: Rascunho recebido!', data);
      tocarNotificacao('campainha');
      mostrarRascunhoAdmin(data);
    });

    channel.bind('rascunho-cancelado', (data) => {
      console.log('📢 Admin: Rascunho cancelado!', data);
      const modalAberto = document.getElementById('modal-sistema') && document.getElementById('modal-sistema').style.display === 'flex';
      if (modalAberto) {
        const titulo = document.getElementById('modal-sistema-titulo').innerText;
        if (titulo === "📝 RASCUNHO RECEBIDO") {
          document.getElementById('modal-sistema').style.display = 'none';
          document.body.classList.remove('modal-open');
          mostrarToast("O rascunho desta mesa foi processado/cancelado.", "info");
        }
      }
    });

    channel.bind('versao-app-atualizada', (data) => {
      console.log('🔄 Versão do código web atualizada via Pusher!', data);
      if (data && data.web_version) {
        versaoWebAtualAdmin = String(data.web_version);
        localStorage.setItem('versao_web_admin', String(data.web_version));
        atualizarBadgeNotificacoes();
      }
      executarRecargaPorAtualizacao(data?.web_version);
    });

    channel.bind('sentinel-novo-log', (data) => {
      console.log('🛡️ [Sentinel AI] Novo log recebido via Pusher:', data);
      const subSec = document.getElementById('config-sub-monitoramento');
      if (subSec && subSec.classList.contains('active')) {
        carregarStatusMonitoramento();
      }
    });

    channel.bind('sentinel-logs-limpos', () => {
      const subSec = document.getElementById('config-sub-monitoramento');
      if (subSec && subSec.classList.contains('active')) {
        carregarStatusMonitoramento();
      }
    });

    channel.bind('historico-excluido', (data) => {
      if (!data) return;
      const pIdDel = data.pedido_id || data.id;
      const ehPropriaExclusao = Boolean(
        pIdDel &&
        window._ultimoPedidoHistoricoExcluidoId &&
        String(window._ultimoPedidoHistoricoExcluidoId) === String(pIdDel) &&
        (Date.now() - (window._ultimoPedidoHistoricoExcluidoAt || 0) < 7000)
      );
      if (Array.isArray(historico) && pIdDel) {
        historico = historico.filter(item => String(item.id) !== String(pIdDel));
        if (typeof exibirHistorico === 'function') exibirHistorico();
      }
      if (!ehPropriaExclusao) {
        const infoHistExcl = montarDadosNotificacaoHistoricoExcluido(data, pIdDel);
        adicionarNotificacao(infoHistExcl.sinoTitulo, infoHistExcl.sinoDesc, infoHistExcl.sinoIcone);
        mostrarToast(`🗑️ ${infoHistExcl.sinoDesc}`, 'info');
      }
      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => { atualizarHistoricoSeVisivel(); }, 100);
    });

    channel.bind('historico-limpo', (data) => {
      const ehPropriaLimpeza = Boolean(
        window._ultimoLimparHistoricoAdminAt &&
        (Date.now() - window._ultimoLimparHistoricoAdminAt < 7000)
      );
      if (!ehPropriaLimpeza) {
        const infoHistLimpo = montarDadosNotificacaoHistoricoLimpo(data && data.quantidade_removida);
        adicionarNotificacao(infoHistLimpo.sinoTitulo, infoHistLimpo.sinoDesc, infoHistLimpo.sinoIcone);
        mostrarToast(`🗑️ ${infoHistLimpo.sinoDesc}`, 'info');
      }
      if (Array.isArray(historico)) {
        historico = [];
        if (typeof exibirHistorico === 'function') exibirHistorico();
      }
      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => { atualizarHistoricoSeVisivel(); }, 100);
    });

    } catch (e) {
    console.warn('❌ Erro na inicialização do Pusher:', e);
    }
    }
function tocarBeepWebAudioAdmin() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.22, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    osc.onended = () => { try { ctx.close(); } catch (_) {} };
    return true;
  } catch (_) {
    return false;
  }
}

function reproduzirAudioComFallbackAdmin(somUrl) {
  if (!somUrl) return;
  audioNotificacao.src = somUrl;
  audioNotificacao.muted = false;
  audioNotificacao.volume = 1.0;
  audioNotificacao.currentTime = 0;
  audioNotificacao.play().then(() => {
    audioDesbloqueado = true;
  }).catch(e => {
    if (e && e.name === 'NotAllowedError') {
      console.warn('🔇 Áudio aguardando interação: clique em qualquer lugar da tela para ativar o som de pedidos.');
      return;
    }
    const fallbackUrl = String(somUrl).includes('notificacao.mp3')
      ? getSoundPath('campainha_classica')
      : (window.cordova || window.Capacitor || window.location.protocol === 'file:' ? 'notificacao.mp3' : '/notificacao.mp3');
    console.warn(`⚠️ Falha ao reproduzir "${somUrl}" (${e?.name || 'erro'}), tentando fallback "${fallbackUrl}"...`);
    const fallbackAudio = new Audio(fallbackUrl);
    fallbackAudio.muted = false;
    fallbackAudio.volume = 1.0;
    fallbackAudio.play().then(() => {
      audioDesbloqueado = true;
    }).catch(err => {
      if (err && err.name !== 'NotAllowedError') {
        if (!tocarBeepWebAudioAdmin()) {
          console.warn('⚠️ Áudio fallback indisponível no navegador:', err?.message || err);
        }
      }
    });
  });
}

function tocarNotificacao(tipo = 'ambos') {
  const somMP3 = localStorage.getItem('admin_som_mp3_ativo') !== 'false';
  const somWin = localStorage.getItem('admin_som_windows') === 'true';

  if (somMP3 && (tipo === 'ambos' || tipo === 'campainha')) {
    const somTipo = localStorage.getItem('admin_som_global') || 'alerta_digital';
    if (String(somTipo).trim().toLowerCase() === 'mudo') return;
    reproduzirAudioComFallbackAdmin(getSoundPath(somTipo));
  }

  if (somWin && (tipo === 'ambos' || tipo === 'windows')) {
      const winAudio = new Audio('https://actions.google.com/sounds/v1/alarms/beep_short.ogg');
      winAudio.play().catch(e => console.warn('Erro ao tocar som Windows:', e));
  }
}
function inicializarConfiguracaoSom() {
  atualizarIconesSom();
  
  const checkboxSomZap = document.getElementById('toggle-som-whatsapp');
  if (checkboxSomZap) {
    checkboxSomZap.checked = localStorage.getItem('admin_som_whatsapp') !== 'false';
  }
}

function atualizarIconesSom() {
  const checkMP3 = document.getElementById('check-som-mp3');
  const checkWin = document.getElementById('check-som-windows');
  const labelMP3 = document.getElementById('label-som-mp3');
  const labelWin = document.getElementById('label-som-win');
  
  const somMP3 = localStorage.getItem('admin_som_mp3_ativo') !== 'false';
  const somWin = localStorage.getItem('admin_som_windows') === 'true';

  if (checkMP3) checkMP3.checked = somMP3;
  if (checkWin) checkWin.checked = somWin;

  if (labelMP3) {
    labelMP3.innerText = somMP3 ? '🔔 CAMPANHA' : '🔕 MUDO';
    labelMP3.style.color = somMP3 ? '#fff' : '#bdc3c7';
  }
  if (labelWin) {
    labelWin.innerText = somWin ? '🔊 WIN' : '🔇 MUDO';
    labelWin.style.color = somWin ? '#fff' : '#bdc3c7';
  }

  // Sincroniza o mudo do objeto de áudio principal
  if (audioNotificacao) audioNotificacao.muted = !somMP3;
}

function alternarSomMP3() {
  const check = document.getElementById('check-som-mp3');
  const ativo = check ? check.checked : true;
  localStorage.setItem('admin_som_mp3_ativo', ativo);
  atualizarIconesSom();
  if (ativo) {
    tocarNotificacao('campainha'); // Som de teste
    mostrarToast("🔔 Som de Campainha ATIVADO");
  } else {
    mostrarToast("🔕 Som de Campainha DESATIVADO");
  }
}

function alternarSomWindows() {
  const check = document.getElementById('check-som-windows');
  const ativo = check ? check.checked : false;
  localStorage.setItem('admin_som_windows', ativo);
  atualizarIconesSom();
  if (ativo) {
    tocarNotificacao('windows'); // Som de teste
    exibirNotificacaoNativa("🔊 TESTE DE SOM", "O som do Windows está agora ativado para notificações.");
    mostrarToast("🔊 Som do Windows ATIVADO");
  } else {
    mostrarToast("🔇 Som do Windows DESATIVADO");
  }
}
/**
 * Exibe uma notificação elegante no canto da tela (Toast)
 * @param {string} msg - Mensagem da notificação
 * @param {string} tipo - 'success', 'error', 'warning', 'info'
 * @param {string} titulo - Título opcional
 * @param {number} duracao - Tempo em ms (padrão 5s)
 */
window._recentToastsMap = window._recentToastsMap || new Map();
function mostrarToast(msg, tipo = 'success', titulo = '', duracao = 5000, customIcone = null) {
  const toastKey = `${tipo}:${titulo}:${msg}`;
  const now = Date.now();
  const lastTime = window._recentToastsMap.get(toastKey) || 0;
  if (now - lastTime < 3500) {
    return; // Ignora toast duplicado no mesmo intervalo de 3.5s
  }
  window._recentToastsMap.set(toastKey, now);
  if (window._recentToastsMap.size > 50) {
    for (const [k, t] of window._recentToastsMap.entries()) {
      if (now - t > 10000) window._recentToastsMap.delete(k);
    }
  }

  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const t = document.createElement('div');
  // Mapeamento de tipos antigos/PT-BR para os padronizados
  let classeTipo = tipo;
  if (tipo === 'sucesso') classeTipo = 'success';
  else if (tipo === 'erro') classeTipo = 'error';
  else if (tipo === 'estoque' || tipo === 'aviso' || tipo === 'alerta') classeTipo = 'warning';

  t.className = `toast-notificacao ${classeTipo}`;

  const icones = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: 'ℹ️'
  };

  const regexIconeInicio = /^(🍽️|🏪|🛵|🛍️|💼|📦|🔓|🛎️|💰|🔔|🔕|🔊|🔇|🚀|🍳|🍢|⚠️|🛑|🏷️|💳|🔀|👥|🔒|👤|✅|❌|🔄|🗑️|✏️|➕|⏳|⚡|🚨|🤖|🖨️|🔌|💾|⚙️|📊|🎯|🚫|💬)/;
  const matchMsg = String(msg || '').trim().match(regexIconeInicio);
  const matchTit = String(titulo || '').trim().match(regexIconeInicio);
  const iconeFinal = customIcone || (matchMsg ? matchMsg[1] : null) || (matchTit ? matchTit[1] : null) || icones[classeTipo] || '🔔';

  const html = `
    <div class="toast-icon">${iconeFinal}</div>
    <div class="toast-content">
      ${titulo ? `<strong class="toast-title">${titulo}</strong>` : ''}
      <span class="toast-msg">${msg}</span>
    </div>
    <button class="toast-close">&times;</button>
  `;

  t.innerHTML = html;
  container.appendChild(t);

  // Trigger animação de entrada
  setTimeout(() => t.classList.add('show'), 10);
  // Auto-close
  const autoClose = setTimeout(() => {
    fecharToast(t);
  }, duracao);

  // Botão fechar
  t.querySelector('.toast-close').onclick = () => {
    clearTimeout(autoClose);
    fecharToast(t);
  };
}

function fecharToast(el) {
  el.classList.remove('show');
  setTimeout(() => {
      if (el.parentNode) el.remove();
  }, 400);
}
// FUNÇÕES DE SISTEMA (SUBSTITUIÇÃO DE ALERT/CONFIRM)
function mostrarAlerta(msg, titulo = "Aviso", icone = "🔔") {
  return new Promise(resolve => {
    document.getElementById('modal-sistema-icon').innerText = icone;
    document.getElementById('modal-sistema-titulo').innerText = titulo;
    document.getElementById('modal-sistema-mensagem').innerHTML = msg;
    
    const btnCancel = document.getElementById('btn-sistema-cancelar');
    const btnConfirm = document.getElementById('btn-sistema-confirmar');
    
    btnCancel.style.background = '';
    btnCancel.style.color = '';
    btnConfirm.style.background = '';
    btnConfirm.style.color = '';

    btnCancel.classList.add('hidden');
    btnConfirm.innerText = "OK";
    btnConfirm.style.background = "#27ae60";

    const modal = document.getElementById('modal-sistema');
    modal.style.display = 'flex';
    document.body.classList.add('modal-open');

    btnConfirm.onclick = () => {
      modal.style.display = 'none';
      if (typeof abaAtiva !== 'undefined' && abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
          document.body.classList.remove('modal-open');
      }
      resolve(true);
    };
  });
}

function mostrarConfirmacao(msg, titulo = "Confirmação", txtConfirmar = "Confirmar", txtCancelar = "Cancelar", icone = "❓") {
  return new Promise(resolve => {
    document.getElementById('modal-sistema-icon').innerText = icone;
    document.getElementById('modal-sistema-titulo').innerText = titulo;
    document.getElementById('modal-sistema-mensagem').innerHTML = msg;
    
    const btnCancel = document.getElementById('btn-sistema-cancelar');
    const btnConfirm = document.getElementById('btn-sistema-confirmar');
    
    btnCancel.style.background = '';
    btnCancel.style.color = '';
    btnConfirm.style.background = '';
    btnConfirm.style.color = '';

    btnCancel.classList.remove('hidden');
    btnCancel.innerText = txtCancelar;
    btnConfirm.innerText = txtConfirmar;
    btnConfirm.style.background = "#e74c3c";

    const modal = document.getElementById('modal-sistema');
    modal.style.display = 'flex';
    document.body.classList.add('modal-open');

    btnConfirm.onclick = () => {
      modal.style.display = 'none';
      if (typeof abaAtiva !== 'undefined' && abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
          document.body.classList.remove('modal-open');
      }
      resolve(true);
    };

    btnCancel.onclick = () => {
      modal.style.display = 'none';
      if (typeof abaAtiva !== 'undefined' && abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
          document.body.classList.remove('modal-open');
      }
      resolve(false);
    };
  });
}
function mostrarLoading(titulo = "Aguarde...", mensagem = "Processando requisição...") {
  // Trava de segurança: garante que NENHUM modal de loading fique travado por mais de 10 segundos
  if (window._loadingSafetyTimeout) clearTimeout(window._loadingSafetyTimeout);
  window._loadingSafetyTimeout = setTimeout(() => {
    if (typeof Swal !== 'undefined' && Swal.isVisible()) {
      Swal.close();
      console.warn("⚠️ [Safety Timeout] Modal de carregamento fechado automaticamente para evitar bloqueio da tela.");
    }
  }, 10000);

  if (typeof Swal !== 'undefined') {
    Swal.fire({
      title: titulo,
      html: `<div style="font-size: 0.95rem; margin-top: 5px;">${mensagem}</div>`,
      allowOutsideClick: true, // Permite clicar fora para não travar a tela do usuário
      showConfirmButton: false,
      showCloseButton: true, // Permite fechar pelo 'X' caso demore
      didOpen: () => {
        Swal.showLoading();
      }
    });
  } else {
    // Fallback simples caso SweetAlert2 não esteja carregado
    const btnConfirm = document.getElementById('btn-sistema-confirmar');
    if (btnConfirm) btnConfirm.disabled = true;
    mostrarAlerta(mensagem, titulo, "⏳");
  }
}

function ocultarLoading() {
  if (window._loadingSafetyTimeout) {
    clearTimeout(window._loadingSafetyTimeout);
    window._loadingSafetyTimeout = null;
  }
  if (window.bloqueiaOcultarLoading) {
    return; // Protege modais persistentes customizados (como o progresso do APK)
  }
  if (typeof Swal !== 'undefined') {
    Swal.close();
  } else {
    const modal = document.getElementById('modal-sistema');
    if (modal) modal.style.display = 'none';
    const btnConfirm = document.getElementById('btn-sistema-confirmar');
    if (btnConfirm) btnConfirm.disabled = false;
    document.body.classList.remove('modal-open');
  }
}

function formatarData(dataIso) {
  if (!dataIso) return '--/--/---- --:--';
  
  let d = dataIso;
  // Se for string no formato YYYY-MM-DD HH:MM:SS (padrão do backend)
  // Adicionamos 'Z' para que o navegador trate como UTC e converta para o fuso local
  if (typeof d === 'string' && d.includes('-') && d.includes(':') && !d.includes('Z') && !d.includes('+')) {
    d = d.replace(' ', 'T') + 'Z';
  }

  const data = new Date(d);
  if (isNaN(data.getTime())) return 'Data Inválida';

  return data.toLocaleString('pt-BR', { 
    day: '2-digit', 
    month: '2-digit', 
    year: 'numeric',
    hour: '2-digit', 
    minute: '2-digit' 
  }).replace(',', '');
}

function copiarPedido(btn, texto) {
  navigator.clipboard.writeText(texto).then(() => {
    const orig = btn.innerHTML; btn.innerHTML = "✅ Copiado!";
    setTimeout(() => btn.innerHTML = orig, 2000);
  });
}

async function reimprimirCupomById(id) {
  // Fecha o modal de detalhes do historico para deixar a tela limpa
  if (typeof fecharModalDetalheHistorico === 'function') {
    fecharModalDetalheHistorico();
  }

  mostrarToast("Gerando nota de reimpressão...", "info");

  try {
    const res = await fetch(`/api/pedidos/${id}`);
    if (!res.ok) throw new Error("Erro ao buscar dados do pedido");
    const pedido = await res.json();
    
    const resItens = await fetch(`/api/pedidos/${id}/itens`);
    if (!resItens.ok) throw new Error("Erro ao buscar itens do pedido");
    const itens = await resItens.json();
    
    // Chama a função principal de impressão com o pedido e seus itens
    // Passamos como re-impressão (isFechamentoFinal=false para não calcular "pago agora" como saldo)
    const pedidoParaImprimir = { ...pedido, isReimpressao: true };
    const htmlPrevia = await imprimirCupom(pedidoParaImprimir, itens, true);
    
    document.getElementById('conteudo-previa-bobina').innerHTML = htmlPrevia;
    
    const btnReal = document.getElementById('btn-imprimir-real-previa');
    btnReal.onclick = function() {
        imprimirCupom(pedidoParaImprimir, itens);
        fecharPreviaCupom();
    };
    
    const isFuncImp = isPedidoFuncionario(pedido);
    const isCancImp = (pedido.status === 'cancelado');
    document.getElementById('titulo-modal-previa').innerText = isFuncImp 
      ? (isCancImp ? '❌ Cupom do Consumo Cancelado' : '👤 Comprovante de Acerto de Diária') 
      : (isCancImp ? '❌ Prévia do Cupom (Pedido Cancelado)' : '📄 Prévia do Cupom (Reimpressão)');
    document.getElementById('modal-previa-cupom').style.display = 'flex';
  } catch (e) {
    console.error("Erro ao re-imprimir cupom:", e);
    mostrarAlerta("Não foi possível re-imprimir o cupom: " + e.message, "Erro", "❌");
  }
}

async function imprimirCupom(pedido, itens, isOnlyHtml = false, forcarNavegador = false) {
  const container = document.getElementById('cupom-impressao');
  if (!container) return;
  aplicarConfiguracaoImpressao();

  const isCancelado = (pedido.status === 'cancelado');
  const isConferencia = !!(pedido.isImpressaoParcialItens || pedido.isImpressaoParcialMesa);
  
  const isBalcaoOuDelivery = pedido.garcom_id === 'DELIVERY' || !pedido.mesa_numero || String(pedido.mesa_numero).toUpperCase().includes('BALC') || pedido.mesa_tipo === 'balcao' || (!pedido.mesa_id && !pedido.mesa_numero);
  
  // Mostra todos os itens da mesa (se o pedido estiver cancelado ou todos cancelados, exibe os itens que foram cancelados)
  const itensFiltrados = (isCancelado || itens.every(i => i.status === 'cancelado'))
    ? itens
    : itens.filter(i => i.status !== 'cancelado');

  // Busca histórico de pagamentos deste pedido no servidor
  let historicoPagos = [];
  try {
    const resPagos = await fetch(`/api/pedidos/${pedido.id}/pagamentos`);
    if (resPagos.ok) historicoPagos = await resPagos.json();
    console.log("📜 Histórico de Pagamentos (Banco):", historicoPagos);
    console.log("📑 Detalhes Imediatos (Memória):", pedido.pagamentos_detalhados_lista);
  } catch (e) { console.error("Erro ao buscar pagamentos:", e); }

  const subtotal = itensFiltrados.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);

  const isFuncionario = isPedidoFuncionario(pedido);
  let funcNome = extrairNomeLimpoFuncionario(pedido);
  if (!funcNome || funcNome.toUpperCase() === 'BALCAO' || funcNome.toUpperCase() === 'BALCÃO' || funcNome === 'null') funcNome = 'Colaborador';

  if (isFuncionario) {
    const acrescimo = pedido.acrescimo || 0;
    const desconto = pedido.desconto || 0;
    let diariaVal = (pedido.valor_diaria !== undefined && pedido.valor_diaria !== null && pedido.valor_diaria !== '') ? parseFloat(pedido.valor_diaria) : 0;
    if (!diariaVal && pedido.valor_recebido) {
      diariaVal = parseFloat(pedido.valor_recebido) || 0;
    }
    const totalConsumo = subtotal + acrescimo - desconto;
    const liquidoVal = diariaVal > 0 ? (diariaVal - totalConsumo) : 0;
    const isSaldoPositivo = liquidoVal >= 0;

    const htmlStaff = `
      <div class="cupom-header" style="text-align: center; border-bottom: 2px dashed #000; padding-bottom: 8px; margin-bottom: 10px;">
        <h2 style="margin:0; font-size: 14pt; font-weight: 900;">GuGA Bebidas</h2>
        <div style="margin: 4px auto; font-size: 9pt; font-weight: 800; background: ${isCancelado ? '#c0392b' : '#000'}; color: #fff; padding: 3px 8px; display: inline-block; border-radius: 3px; letter-spacing: 0.5px;">
          ${isCancelado ? 'PEDIDO FUNCIONÁRIO CANCELADO' : '*** ACERTO DE DIARIA (STAFF) ***'}
        </div>
        <p style="margin: 4px 0 2px 0; font-weight: 900; font-size: 12pt;">FUNCIONÁRIO: ${funcNome}</p>
        <p style="margin: 2px 0; font-size: 8.5pt;"><strong>DATA:</strong> ${new Date().toLocaleString('pt-BR')}</p>
        <p style="margin: 2px 0; font-size: 8.5pt;"><strong>COMANDA:</strong> #${pedido.id}</p>
      </div>

      <div style="font-size: 9.5pt; margin-bottom: 10px; ${isCancelado ? 'text-decoration: line-through; opacity: 0.85;' : ''}">
        <div style="font-weight: 900; border-bottom: 1px solid #000; padding-bottom: 2px; margin-bottom: 5px; font-size: 9pt;">
          ${isCancelado ? 'ITENS DO CONSUMO (CANCELADOS):' : 'ITENS CONSUMIDOS NO TURNO:'}
        </div>
        ${itensFiltrados.map(i => `
          <div style="display:flex; justify-content:space-between; margin-bottom: 3px; align-items: flex-start;">
            <span style="flex:1; text-align: left; padding-right: 5px;">
              <strong style="margin-right: 5px;">${i.quantidade}x</strong>${i.nome}
            </span>
            <span style="font-weight:bold; flex-shrink: 0;">R$ ${(i.preco * i.quantidade).toFixed(2)}</span>
          </div>
          ${i.observacao ? `<div style="font-size:8pt; margin-bottom:4px; margin-left: 12px; font-style: italic;">* ${i.observacao}</div>` : ''}
        `).join('')}
      </div>

      <div class="cupom-footer" style="font-size: 9.5pt; border-top: 2px dashed #000; padding-top: 6px;">
        <div style="display:flex; justify-content:space-between; margin-bottom: 3px;">
          <span>TOTAL DO CONSUMO:</span>
          <span style="font-weight:bold;">R$ ${totalConsumo.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; margin-bottom: 3px; color: ${isCancelado ? '#c0392b' : '#27ae60'}; font-weight:bold;">
          <span>TAXA DE SERVIÇO:</span>
          <span>ISENTA (0%)</span>
        </div>
        ${acrescimo > 0 ? `<div style="display:flex; justify-content:space-between;"><span>ACRÉSCIMO:</span><span>R$ ${acrescimo.toFixed(2)}</span></div>` : ''}
        ${desconto > 0 ? `<div style="display:flex; justify-content:space-between;"><span>DESCONTO:</span><span>- R$ ${desconto.toFixed(2)}</span></div>` : ''}

        <div style="border-top: 1px dashed #000; margin: 6px 0;"></div>

        ${isCancelado ? `
          <div style="display:flex; justify-content:space-between; font-weight: 900; margin-top: 6px; font-size: 11pt; border: 2px solid #c0392b; padding: 5px 6px; background: #fff5f5; color: #c0392b; text-transform: uppercase;">
            <span>STATUS:</span>
            <span>CONSUMO CANCELADO</span>
          </div>
          <div style="margin-top: 6px; font-size: 8.5pt; color: #475569;">
            <span>SITUAÇÃO:</span>
            <strong>NENHUM VALOR DESCONTADO DA DIÁRIA</strong>
          </div>
        ` : (diariaVal > 0 ? `
          <div style="display:flex; justify-content:space-between; font-weight:bold; margin-bottom: 3px;">
            <span>(+) DIÁRIA BRUTA:</span>
            <span>R$ ${diariaVal.toFixed(2)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-weight:bold; margin-bottom: 4px; color: #c0392b;">
            <span>(-) DESCONTO CONSUMO:</span>
            <span>- R$ ${totalConsumo.toFixed(2)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-weight: 900; margin-top: 6px; font-size: 12pt; border: 2px solid #000; padding: 5px 6px; background: #fff;">
            <span>${isSaldoPositivo ? 'LÍQUIDO A PAGAR:' : 'SALDO DEVEDOR:'}</span>
            <span>R$ ${Math.abs(liquidoVal).toFixed(2)}</span>
          </div>
        ` : `
          <div style="display:flex; justify-content:space-between; font-weight: 900; margin-top: 6px; font-size: 12pt; border: 2px solid #000; padding: 5px 6px; background: #fff;">
            <span>TOTAL DESCONTADO:</span>
            <span>R$ ${totalConsumo.toFixed(2)}</span>
          </div>
        `)}

        ${!isCancelado ? `
        <div style="margin-top: 6px; font-size: 8.5pt;">
          <span>FORMA DE LIQUIDAÇÃO:</span>
          <strong>DESCONTO NA DIÁRIA</strong>
        </div>

        <!-- Campo de Assinatura do Colaborador -->
        <div style="margin-top: 30px; text-align: center;">
          <div style="border-top: 1px solid #000; width: 85%; margin: 0 auto 5px auto;"></div>
          <div style="font-size: 8.5pt; font-weight: bold; text-transform: uppercase;">
            ${funcNome}
          </div>
          <div style="font-size: 7.5pt; color: #444;">
            Assinatura do Colaborador
          </div>
        </div>
        ` : ''}
      </div>

      <div class="cupom-central" style="text-align: center; margin-top: 18px;">
        <p style="margin: 3px 0; font-weight: bold; font-size: 8.5pt;">${isCancelado ? 'PEDIDO FUNCIONÁRIO CANCELADO' : 'COMPROVANTE DE ACERTO DE TURNO'}</p>
        <p style="margin: 2px 0; font-size: 7.5pt;">GuGA Bebidas - Gestão Interna</p>
      </div>
    `;

    if (isOnlyHtml) {
      window.dadosPreviaCupomAtual = { pedido, itens, html: htmlStaff, isRelatorio: false };
      atualizarStatusElginUI();
      return htmlStaff;
    }

    if (!forcarNavegador && elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable)) {
      await imprimirDiretoElgin(pedido, itens);
      return;
    }

    container.innerHTML = htmlStaff;
    setTimeout(() => { window.print(); }, 250);
    return;
  }
  
  // Verifica se a taxa está ativa para este pedido (Prioridade para o que está no Banco)
  let cobrarTaxaNoCupom = true;
  
  if (pedido.cobrar_taxa !== undefined && pedido.cobrar_taxa !== null) {
    // No SQLite/Postgres vem 1 ou 0, no JS transformamos em boolean
    cobrarTaxaNoCupom = (pedido.cobrar_taxa == 1 || pedido.cobrar_taxa === true);
  } else if (pedidosStatusTaxa[pedido.id] !== undefined) {
    cobrarTaxaNoCupom = pedidosStatusTaxa[pedido.id];
  }

  const acrescimo = pedido.acrescimo || 0;
  const desconto = pedido.desconto || 0;
  const isDeliveryCupom = (pedido.garcom_id === 'DELIVERY');
  const taxaDeliveryCupomVal = (pedido.taxa_entrega !== undefined && pedido.taxa_entrega !== null) ? parseFloat(pedido.taxa_entrega) : 3.00;
  const taxa = cobrarTaxaNoCupom ? (isDeliveryCupom ? taxaDeliveryCupomVal : subtotal * 0.10) : 0;
  const pagoAnterior = pedido.pago_parcial || 0;
  
  const totalGeralMesa = subtotal + taxa + acrescimo - desconto;
  
  // Define o que será exibido como "PAGO AGORA"
  let pagoAgora = totalGeralMesa; // Padrão: pagamento total
  
  if (pedido.isFracaoPagamento) {
    pagoAgora = pedido.valor_por_pessoa || (totalGeralMesa / (pedido.num_pessoas || 1));
  } else if (pedido.isFechamentoFinal) {
    pagoAgora = totalGeralMesa - (pagoAnterior - (pedido.isFracaoPagamento ? 0 : 0)); // Ajuste se necessário
    // Se for fechamento final, o que está sendo pago agora é o total menos o que já foi pago anteriormente
    pagoAgora = totalGeralMesa - pagoAnterior;
  }

  const mesaNomeCupom = formatarNomeMesaHistorico(pedido);
  
  const numPessoasNoPedido = pedido.num_pessoas || 1;
  
  // Se for uma impressão imediata após pagar, o último item (ou itens) do histórico é o pagamento atual.
  // Se for uma RE-IMPRESSÃO do histórico, todos os itens já são pagamentos passados.
  const isImpressaoImediata = !!(pedido.isFracaoPagamento || pedido.isFechamentoFinal);
  const novosPagamentosCount = pedido.novosPagamentosCount || 1;
  
  const jaPagosAnteriormente = isImpressaoImediata 
    ? historicoPagos.slice(0, -novosPagamentosCount) 
    : historicoPagos;

  // isConferencia já foi definida no início da função

  // No fechamento total ou re-impressão, o total de pessoas é exatamente a quantidade de pagamentos.
  // No pagamento de fração (apenas 1 parte) ou Nota Parcial, o total é quem já pagou + quem falta.
  let numPessoasExibicao = (pedido.isFracaoPagamento) 
    ? (jaPagosAnteriormente.length + numPessoasNoPedido)
    : Math.max(numPessoasNoPedido, historicoPagos.length);

  // SE FOR CONFERÊNCIA: Se já houve pagamentos, garantimos que mostre pelo menos as partes pagas + 1 a pagar
  if (isConferencia && historicoPagos.length > 0 && numPessoasNoPedido <= 1) {
      numPessoasExibicao = historicoPagos.length + 1;
  }

  // Define se é re-impressão do histórico
  const isReimpressaoHistorico = (pedido.status === 'entregue' && !pedido.isFracaoPagamento);

  // Lógica para exibição da divisão no cupom
  let htmlDivisao = '';
  if (numPessoasExibicao > 1) {
      let linhasDivisao = '';

      // Se for Re-impressão, Fração, Fechamento Final OU Nota Parcial (Conferência)
      if (isReimpressaoHistorico || pedido.isFracaoPagamento || pedido.isFechamentoFinal || isConferencia) {
          const valorParte = totalGeralMesa / numPessoasExibicao;

          for (let i = 0; i < numPessoasExibicao; i++) {
              const numParte = i + 1;
              let status = '';
              let style = '';

              if (isReimpressaoHistorico) {
                  status = '(JÁ PAGO)';
                  style = '';
              } else if (pedido.isFracaoPagamento) {
                  const jaPago = i < jaPagosAnteriormente.length;
                  const sendoPaga = i === jaPagosAnteriormente.length;

                  if (jaPago) {
                      status = '(JÁ PAGO)';
                      style = '';
                  } else if (sendoPaga) {
                      status = '(PAGANDO AGORA)';
                      style = 'font-weight: bold; color: #000;';
                  } else {
                      status = '(A PAGAR)';
                      style = '';
                  }
              } else if (pedido.isFechamentoFinal) {
                  const jaPago = i < jaPagosAnteriormente.length;
                  if (jaPago) {
                      status = '(JÁ PAGO)';
                      style = '';
                  } else {
                      status = '(PAGANDO AGORA)';
                      style = 'font-weight: bold; color: #000;';
                  }
              } else if (isConferencia) {
                  // Na Nota Parcial (Conferência), mostramos apenas JÁ PAGO ou A PAGAR
                  const jaPago = i < historicoPagos.length;
                  if (jaPago) {
                      status = '(JÁ PAGO)';
                      style = '';
                  } else {
                      status = '(A PAGAR)';
                      style = '';
                  }
              }

              // LÓGICA DE BUSCA DE DADOS (CORRIGIDA)
              let formaExibicao = '';
              let valorRecebidoParte = 0;
              let trocoParte = 0;
              let valorRealDaParte = valorParte; // Fallback para a divisão simples

              // Se a parte i já foi paga anteriormente (está no início do histórico)
              if (i < jaPagosAnteriormente.length) {
                const h = jaPagosAnteriormente[i];
                formaExibicao = h.forma_pagamento;
                valorRecebidoParte = h.recebido || h.valor || 0;
                trocoParte = h.troco || 0;
                valorRealDaParte = h.valor || valorParte;
              } 
              // Se a parte i está sendo paga AGORA (está na lista detalhada atual)
              else {
                const indiceNoNovo = i - jaPagosAnteriormente.length;
                if (pedido.pagamentos_detalhados_lista && pedido.pagamentos_detalhados_lista[indiceNoNovo]) {
                  const d = pedido.pagamentos_detalhados_lista[indiceNoNovo];
                  formaExibicao = d.forma_pagamento;
                  valorRecebidoParte = d.recebido || 0;
                  trocoParte = d.troco || 0;
                  valorRealDaParte = d.valor || valorParte;
                } else if (historicoPagos && historicoPagos[i]) {
                  // Fallback para re-impressão total do histórico
                  const h = historicoPagos[i];
                  formaExibicao = h.forma_pagamento;
                  valorRecebidoParte = h.recebido || h.valor || 0;
                  trocoParte = h.troco || 0;
                  valorRealDaParte = h.valor || valorParte;
                }
              }
              
              let infoExtra = '';
              if (formaExibicao === 'Dinheiro') {
                  // Se os valores forem 0 mas for dinheiro, tentamos usar o valor da parte como recebido (fallback)
                  const exibRec = valorRecebidoParte > 0 ? valorRecebidoParte : valorRealDaParte;
                  const exibTrc = trocoParte;
                  
                  infoExtra = `
                    <div style="font-size: 8pt; margin-top: 2px; padding-left: 10px; opacity: 0.9;">
                      <div style="display:flex; justify-content:space-between;">
                        <span>VALOR RECEBIDO:</span>
                        <span>R$ ${exibRec.toFixed(2)}</span>
                      </div>
                      <div style="display:flex; justify-content:space-between; font-weight:bold;">
                        <span>TROCO:</span>
                        <span>R$ ${exibTrc.toFixed(2)}</span>
                      </div>
                    </div>
                  `;
              }

              linhasDivisao += `
                <div style="margin-bottom: 8px; ${style} border-bottom: 1px dotted #ccc; padding-bottom: 4px;">
                  <div style="display:flex; justify-content:space-between; font-weight:bold;">
                    <span>PARTE ${numParte} ${formaExibicao ? '(' + formaExibicao.toUpperCase() + ')' : ''} ${status}:</span>
                    <span>R$ ${valorRealDaParte.toFixed(2)}</span>
                  </div>
                  ${infoExtra}
                </div>
              `;
          }
      }

      if (linhasDivisao) {        htmlDivisao = `
          <div style="margin-top: 10px; border: 1px solid #000; padding: 5px; background: #fff; border-style: dashed;">
            <p style="margin: 0 0 5px 0; font-weight: bold; text-align: center; font-size: 10pt; border-bottom: 1px solid #000; padding-bottom: 3px;">
              DETALHAMENTO DA DIVISÃO
            </p>
            <div style="font-size: 9pt;">
              ${linhasDivisao}
            </div>
          </div>
        `;
    }
  }

  const isDelivery = (pedido.garcom_id === 'DELIVERY');
  const nomeExibicaoCupom = isDelivery ? `🛵 PEDIDO DELIVERY #${pedido.id}` : formatarCabecalhoComIdUnico(formatarNomeMesaHistorico(pedido), pedido.id);

  let dadosDeliveryHtml = '';
  if (isDelivery && pedido.observacao) {
      // Converte as quebras de linha da observação para <br>
      const obsFormatada = pedido.observacao.replace(/\n/g, '<br>');
      dadosDeliveryHtml = `
        <div style="margin: 10px 0; padding: 10px; border: 1px solid #000; font-size: 9pt; text-align: left;">
            <strong style="display:block; text-align:center; border-bottom: 1px dashed #000; padding-bottom: 5px; margin-bottom: 5px;">DADOS DA ENTREGA</strong>
            ${obsFormatada}
        </div>
      `;
  }

  // --- Lógica de parse para pagamento/troco ---
  let exibForma = pedido.forma_pagamento || '';
  let valRecExib = pedido.valor_recebido ? Number(pedido.valor_recebido) : 0;
  let trocoCalcExib = pedido.troco ? Number(pedido.troco) : 0;

  const trocoMatchAdm = exibForma.match(/Dinheiro \(Troco para R\$ ([\d.]+)\)/);
  if (trocoMatchAdm) {
      exibForma = 'Dinheiro';
      if (!valRecExib) valRecExib = Number(trocoMatchAdm[1]);
  }
  
  if (!exibForma) exibForma = 'N/A';
  let isDinheiroExib = (exibForma === 'Dinheiro' || exibForma.toLowerCase().includes('dinheiro'));

  if (isDinheiroExib && valRecExib > 0 && trocoCalcExib === 0) {
      trocoCalcExib = Math.max(0, valRecExib - pagoAgora);
  }
  
  const exibirBlocoPagamento = (!isConferencia) || (pedido.forma_pagamento && pedido.forma_pagamento !== 'N/A');
  // --------------------------------------------

  const html = `
    <div class="cupom-header" style="text-align: center; border-bottom: 2px dashed #000; padding-bottom: 10px; margin-bottom: 10px;">
      <h2 style="margin:0; font-size: 14pt; font-weight: 900;">GuGA Bebidas</h2>
      <p style="margin:2px 0; font-size: 10pt; font-weight: 700;">
        ${pedido.status === 'cancelado' ? (isFuncionario ? 'PEDIDO FUNCIONÁRIO CANCELADO' : '*** PEDIDO CANCELADO ***') : (isConferencia ? '*** CONTA PARCIAL ***' : 'Comprovante de Pedido')}
      </p>
      <p style="margin:2px 0; font-weight: 900; font-size: 12pt;">${nomeExibicaoCupom}</p>
      <p style="margin:2px 0; font-size: 9pt;"><strong>ABERTURA:</strong> ${formatarData(pedido.created_at)}</p>
      <p style="margin:2px 0; font-size: 8pt;"><strong>EMISSÃO:</strong> ${new Date().toLocaleString('pt-BR')}</p>
      ${numPessoasExibicao > 1 && !isDelivery ? `<p style="margin:2px 0; font-size: 10pt; font-weight:bold;">DIVIDIDO POR: ${numPessoasExibicao} PESSOAS</p>` : ''}
    </div>

    ${dadosDeliveryHtml}
    
    <div style="font-size: 10pt; margin-bottom: 10px; ${pedido.status === 'cancelado' ? 'text-decoration: line-through;' : ''}">
      ${itensFiltrados.map(i => `
        <div style="display:flex; justify-content:space-between; margin-bottom: 3px; align-items: flex-start;">
          <span style="flex:1; text-align: left; padding-right: 5px;">
            <strong style="margin-right: 5px;">${i.quantidade}x</strong>${i.nome}
          </span>
          <span style="font-weight:bold; flex-shrink: 0;">R$ ${(i.preco * i.quantidade).toFixed(2)}</span>
        </div>
        ${i.observacao ? `<div style="font-size:8.5pt; margin-bottom:5px; margin-left: 15px; font-style: italic;">* ${i.observacao}</div>` : ''}
      `).join('')}
    </div>

    <div class="cupom-footer" style="font-size: 10pt; border-top: 2px dashed #000; padding-top: 5px;">
      <div style="display:flex; justify-content:space-between; font-size: 9pt;">
        <span>SUBTOTAL CONSUMO:</span>
        <span>R$ ${subtotal.toFixed(2)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-weight: 900; font-size: 10pt; background: #f1f2f6; padding: 2px 4px; border-radius: 4px; margin: 2px 0;">
        <span>${isDeliveryCupom ? 'TAXA ENTREGA' : `TAXA SERV (${cobrarTaxaNoCupom ? '10%' : 'OFF'})`}:</span>
        <span>R$ ${taxa.toFixed(2)}</span>
      </div>
      ${acrescimo > 0 ? `<div style="display:flex; justify-content:space-between; font-size: 9pt;"><span>ACRÉSCIMO:</span><span>R$ ${acrescimo.toFixed(2)}</span></div>` : ''}
      ${desconto > 0 ? `<div style="display:flex; justify-content:space-between; font-size: 9pt;"><span>DESCONTO:</span><span>- R$ ${desconto.toFixed(2)}</span></div>` : ''}
      
      <div style="display:flex; justify-content:space-between; font-weight: bold; margin-top: 2px; border-top: 1px solid #eee; padding-top: 2px; font-size: 9pt;">
        <span>${isReimpressaoHistorico ? 'VALOR TOTAL DA MESA:' : 'TOTAL DA CONTA:'}</span>
        <span>R$ ${totalGeralMesa.toFixed(2)}</span>
      </div>

      <div style="display:flex; justify-content:space-between; font-weight: 900; margin-top: 6px; font-size: 13pt; border: 2px solid #000; padding: 4px 6px; background: #fff; text-transform: uppercase;">
        <span>${(isReimpressaoHistorico || pedido.isFechamentoFinal) ? 'TOTAL PAGO:' : 'TOTAL A PAGAR:'}</span>
        <span>R$ ${pagoAgora.toFixed(2)}</span>
      </div>

      <!-- Detalhes de Pagamento (Forma, Recebido, Troco) -->
      ${exibirBlocoPagamento ? `
        <div style="margin-top: 5px; border-top: 2px dashed #000; padding-top: 5px; font-size: 9pt;">
          <div style="display:flex; justify-content:space-between;">
            <span>FORMA DE PAGAMENTO:</span>
            <span style="font-weight:bold;">${(pedido.pagamentos_detalhados_lista || (historicoPagos && historicoPagos.length > 1)) ? 'MÚLTIPLAS / DIVIDIDO' : (exibForma)}</span>
          </div>
          ${(isDinheiroExib && !pedido.pagamentos_detalhados_lista && (!historicoPagos || historicoPagos.length <= 1)) ? `
            <div style="display:flex; justify-content:space-between;">
              <span>VALOR RECEBIDO:</span>
              <span>R$ ${valRecExib.toFixed(2)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; font-weight:bold;">
              <span>TROCO:</span>
              <span>R$ ${trocoCalcExib.toFixed(2)}</span>
            </div>
          ` : ''}
        </div>
      ` : ''}

      ${htmlDivisao}
    </div>

    <div class="cupom-central" style="text-align: center; margin-top: 15px;">
      ${(typeof elginConfig !== 'undefined' && elginConfig.msgFestivaAtiva && elginConfig.msgFestivaTexto) ? `
        <div style="margin: 8px 0 12px 0; padding: 6px 4px; border-top: 1px dashed #000; border-bottom: 1px dashed #000; font-weight: 900; font-size: 10pt; text-transform: uppercase;">
          ${elginConfig.msgFestivaTexto}
        </div>
      ` : ''}
      <p style="margin: 5px 0; font-weight: bold;">OBRIGADO PELA PREFERÊNCIA!</p>
      <p style="margin: 2px 0; font-size: 8pt;">GuGA Bebidas - Sistema de Gestão</p>
    </div>
  `;

  if (isOnlyHtml) {
    window.dadosPreviaCupomAtual = { pedido, itens, html, isRelatorio: false };
    atualizarStatusElginUI();
    return html;
  }

  // Se a Elgin estiver conectada e NÃO foi forçada a impressão pelo navegador:
  if (!forcarNavegador && elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable)) {
    await imprimirDiretoElgin(pedido, itens);
    return;
  }

  container.innerHTML = html;
  setTimeout(() => { window.print(); }, 250);
}

// FUNÇÃO PARA IMPRIMIR RELATÓRIO DE CAIXA
async function imprimirRelatorioCaixa() {
  if (!caixaAtual) return await mostrarAlerta('Nenhum caixa aberto para imprimir.', "Aviso", "⚠️");

  const container = document.getElementById('cupom-impressao');
  if (!container) return;
  aplicarConfiguracaoImpressao();

  const totalEsperadoDinheiro = caixaAtual.valor_inicial + caixaAtual.total_dinheiro;
  const totalGeral = caixaAtual.total_vendas;

  // Busca dados dos garçons para calcular comissões no relatório parcial
  let garconsLista = [];
  try {
    const resG = await fetch('/api/garcons');
    if (resG.ok) garconsLista = await resG.json();
  } catch (err) { console.error(err); }

  // No relatório de caixa, buscamos os dados mais recentes do servidor para garantir precisão total
  let historicoAtualizado = [];
  const performanceGarcons = {}; // Declare o objeto aqui para evitar erro de referência
  try {
    const resH = await fetch('/api/pedidos/historico-detalhado', { cache: 'no-cache' });
    if (resH.ok) historicoAtualizado = await resH.json();
  } catch (err) { 
    console.error("Erro ao buscar histórico para relatório:", err);
    historicoAtualizado = historico; // Fallback para o estado local se a rede falhar
  }

  let totalTaxasRelatorio = 0;
  historicoAtualizado.forEach(p => {
    if (p.status === 'entregue') {
      const valorTotalPedido = (p.total || 0) + (p.pago_parcial || 0);
      const garcomId = p.garcom_id || 'SISTEMA';
      const garcomNome = p.garcom_nome || p.garcom_id || 'Administrador';

      const isDelivery = (garcomId === 'DELIVERY');
      let taxaPedido = 0;
      if (p.cobrar_taxa) {
        if (isDelivery) {
          taxaPedido = (p.taxa_entrega !== undefined && p.taxa_entrega !== null) ? parseFloat(p.taxa_entrega) : 3.00;
        } else {
          taxaPedido = valorTotalPedido - (valorTotalPedido / 1.1);
        }
        totalTaxasRelatorio += taxaPedido;
      }

      if (!performanceGarcons[garcomId]) {
        const infoG = (Array.isArray(garconsLista) ? garconsLista : []).find(g => g && g.usuario === garcomId) || { comissao: 0, diaria: 0 };
        performanceGarcons[garcomId] = {
          id: garcomId,
          nome: garcomNome,
          vendas: 0,
          atendimentos: 0,
          percComissao: infoG.comissao || 0,
          valorDiaria: parseFloat(infoG.diaria) || 0,
          taxasGeradas: 0
        };
      }
      performanceGarcons[garcomId].vendas += valorTotalPedido;
      performanceGarcons[garcomId].atendimentos++;
      
      if (p.cobrar_taxa) {
        performanceGarcons[garcomId].taxasGeradas += taxaPedido;
      }
    }
  });

  const htmlPerformance = Object.values(performanceGarcons).map(g => {
    if (g.id === 'DELIVERY') {
      return `
        <div style="border-bottom: 1px dotted #ccc; padding: 4px 0; font-size: 9pt;">
          <div style="display:flex; justify-content:space-between; font-weight: bold; margin-bottom: 2px;">
            <span>🛵 ${g.nome.toUpperCase()}</span>
            <span>${g.atendimentos} atend.</span>
          </div>
          <div style="display:flex; justify-content:space-between; opacity: 0.9; margin-bottom: 2px;">
            <span>Vendas:</span>
            <span>R$ ${g.vendas.toFixed(2)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; opacity: 0.9;">
            <span>Taxas de Entrega:</span>
            <span style="font-weight: 900; color: #27ae60;">R$ ${g.taxasGeradas.toFixed(2)}</span>
          </div>
        </div>
      `;
    }
    const vDiaria = g.valorDiaria || 0;
    const vTotalReceber = (g.taxasGeradas || 0) + vDiaria;
    return `
      <div style="border-bottom: 1px dotted #ccc; padding: 4px 0; font-size: 9pt;">
        <div style="display:flex; justify-content:space-between; font-weight: bold; margin-bottom: 2px;">
          <span>👤 ${g.nome.toUpperCase()}</span>
          <span>${g.atendimentos} atend.</span>
        </div>
        <div style="display:flex; justify-content:space-between; opacity: 0.9; margin-bottom: 2px;">
          <span>Vendas:</span>
          <span>R$ ${g.vendas.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; opacity: 0.9;">
          <span>Comissão (10%):</span>
          <span style="font-weight: 900; color: #27ae60;">R$ ${g.taxasGeradas.toFixed(2)}</span>
        </div>
        ${vDiaria > 0 ? `
        <div style="display:flex; justify-content:space-between; opacity: 0.9; color: #2980b9; font-weight: bold;">
          <span>Diária Fixa:</span>
          <span>R$ ${vDiaria.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size: 9.5pt; color: #2c3e50; font-weight: 900; border-top: 1px dashed #eee; margin-top: 2px; padding-top: 2px;">
          <span>Total a Receber:</span>
          <span>R$ ${vTotalReceber.toFixed(2)}</span>
        </div>
        ` : ''}
      </div>
    `;
  }).join('');

  const html = `
    <div style="width: 100%; font-size: 10pt; line-height: 1.3; color: #000; background: #fff; padding: 0; font-weight: 600;">
      <div style="text-align: center; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
        <h1 style="margin: 0; font-size: 12pt; font-weight: 900;">GuGA Bebidas</h1>
        <p style="margin: 2px 0; font-weight: bold;">*** RELATÓRIO DE CAIXA ***</p>
        <p style="margin: 2px 0;">${caixaAtual.status === 'aberto' ? 'MOVIMENTO PARCIAL' : 'FECHAMENTO DEFINITIVO'}</p>
      </div>
      
      <div style="margin-bottom: 10px; font-size: 10pt;">
        <p><strong>ABERTURA:</strong> ${formatarData(caixaAtual.data_abertura)}</p>
        ${caixaAtual.data_fechamento ? `<p><strong>FECHAMENTO:</strong> ${formatarData(caixaAtual.data_fechamento)}</p>` : ''}
        <p><strong>STATUS:</strong> ${caixaAtual.status.toUpperCase()}</p>
      </div>

      <div style="border-top: 1px solid #000; padding-top: 5px; margin-bottom: 10px;">
        <div style="display:flex; justify-content:space-between;">
          <span>VALOR INICIAL:</span>
          <span>R$ ${caixaAtual.valor_inicial.toFixed(2)}</span>
        </div>
      </div>

      <div style="margin-bottom: 10px;">
        <p style="font-weight: bold; border-bottom: 1px solid #000; margin-bottom: 5px;">VENDAS POR MÉTODOS:</p>
        <div style="display:flex; justify-content:space-between;">
          <span>💵 DINHEIRO:</span>
          <span>R$ ${caixaAtual.total_dinheiro.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>📱 PIX:</span>
          <span>R$ ${caixaAtual.total_pix.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>💳 CARTÃO:</span>
          <span>R$ ${caixaAtual.total_cartao.toFixed(2)}</span>
        </div>
      </div>

      <div style="border-top: 1px solid #000; padding-top: 5px; margin-bottom: 10px;">
        <p style="font-weight: bold; border-bottom: 1px solid #000; margin-bottom: 5px;">DESEMPENHO GARÇONS:</p>
        ${htmlPerformance || '<p style="text-align:center; opacity:0.5;">Sem vendas registradas.</p>'}
      </div>

      <div style="border-top: 1px dashed #000; padding-top: 8px; margin-top: 10px;">
        <div style="display:flex; justify-content:space-between; font-size: 0.9rem; opacity: 0.8; margin-bottom: 4px;">
          <span>TOTAL TAXAS / ENTREGAS:</span>
          <span>R$ ${totalTaxasRelatorio.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-weight: bold;">
          <span>TOTAL DE VENDAS:</span>
          <span>R$ ${totalGeral.toFixed(2)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size: 1.1rem; font-weight: bold; margin-top: 5px; background: #eee; padding: 2px;">
          <span>DINHEIRO EM CAIXA:</span>
          <span>R$ ${totalEsperadoDinheiro.toFixed(2)}</span>
        </div>
      </div>

      <div style="text-align: center; margin-top: 30px; border-top: 1px solid #000; padding-top: 10px;">
        <p style="margin-bottom: 40px;">__________________________</p>
        <p style="font-size: 8pt;">Assinatura do Responsável</p>
        <p style="margin-top: 15px; font-size: 7pt;">${new Date().toLocaleString('pt-BR')}</p>
      </div>
    </div>
  `;

  document.getElementById('conteudo-previa-bobina').innerHTML = html;
  window.dadosPreviaCupomAtual = { pedido: null, itens: null, html: html, isRelatorio: true };
  atualizarStatusElginUI();
  
  const btnReal = document.getElementById('btn-imprimir-real-previa');
  btnReal.onclick = async function() {
    if (elginSerialPort && (elginSerialPort.writable || elginSerialPort.readable)) {
      const ok = await imprimirRelatorioElgin(html);
      fecharPreviaCupom();
      if (ok) {
        mostrarToast("⚡ Relatório de Caixa impresso na Elgin i7!", "success", "Elgin i7");
        return;
      }
    }
    container.innerHTML = html;
    setTimeout(() => { window.print(); }, 250);
    fecharPreviaCupom();
  };
  
  document.getElementById('titulo-modal-previa').innerText = '📄 Prévia do Cupom (Relatório de Caixa)';
  document.getElementById('modal-previa-cupom').style.display = 'flex';

  mostrarToast(`💰 Relatório Parcial gerado — Vendas: R$ ${totalGeral.toFixed(2)}`, 'success', 'Relatório de Caixa');
}

// --- LOGICA DO NOVO MODAL DE OPÇÕES DA MESA ---
let pedidoEmOpcoes = null;

async function confirmarCancelamentoDesdeOpcoes() {
    if (!pedidoEmOpcoes) return;

    const isDelivery = pedidoEmOpcoes && pedidoEmOpcoes.garcom_id === 'DELIVERY';
    const isMesa = pedidoEmOpcoes && (pedidoEmOpcoes.mesa_id !== null && pedidoEmOpcoes.mesa_id !== undefined && pedidoEmOpcoes.mesa_id !== '') && (pedidoEmOpcoes.mesa_tipo !== 'balcao');
    const isFunc = isPedidoFuncionario(pedidoEmOpcoes);
    const funcNome = extrairNomeLimpoFuncionario(pedidoEmOpcoes);
    const isBalcao = !isFunc && pedidoEmOpcoes && !isDelivery && ((pedidoEmOpcoes.mesa_tipo === 'balcao') || (pedidoEmOpcoes.garcom_id === 'ADMIN' && !isMesa) || !pedidoEmOpcoes.mesa_numero || String(pedidoEmOpcoes.mesa_numero).toUpperCase().includes('BALC'));
    const confirmPrompt = isFunc
      ? `⚠️ DESEJA REALMENTE CANCELAR O CONSUMO DE FUNCIONÁRIO (${funcNome})?\n\nA comanda será encerrada e o pedido irá para o histórico como CANCELADO.`
      : (isDelivery 
          ? "⚠️ DESEJA REALMENTE CANCELAR ESTE PEDIDO DELIVERY?\n\nO pedido irá para o histórico como CANCELADO."
          : (isBalcao 
              ? "⚠️ DESEJA REALMENTE CANCELAR ESTE PEDIDO DE BALCÃO?\n\nO balcão será liberado e o pedido irá para o histórico como CANCELADO."
              : "⚠️ DESEJA REALMENTE CANCELAR TODO O PEDIDO?\n\nA mesa será liberada e o pedido irá para o histórico como CANCELADO."));

    if (await mostrarConfirmacao(confirmPrompt, isFunc ? "Cancelar Funcionário" : (isBalcao ? "Cancelar Balcão" : "Atenção"), "SIM, CANCELAR", "NÃO")) {
        const idParaCancelar = pedidoEmOpcoes.id;
        pedidosCanceladosRecentemente.add(Number(idParaCancelar));
        setTimeout(() => pedidosCanceladosRecentemente.delete(Number(idParaCancelar)), 20000);

        // Fecha o modal e invalida execuções assíncronas pendentes imediatamente antes do fetch
        fecharModalOpcoes();

        try {
            const res = await fetch(`/api/pedidos/${idParaCancelar}/status`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: 'cancelado' }),
                showLoadingTitle: isFunc ? `Cancelando Funcionário: ${funcNome}...` : (isDelivery ? "Cancelando Delivery..." : (isBalcao ? "Cancelando Balcão..." : "Cancelando Pedido...")),
                showLoadingMsg: isFunc 
                    ? `Cancelando o consumo e liberando a comanda do funcionário ${funcNome}, aguarde...` 
                    : (isDelivery 
                        ? "Processando o cancelamento do delivery, aguarde por favor..." 
                        : (isBalcao ? "Cancelando o pedido e liberando o balcão, aguarde por favor..." : "Cancelando o pedido e liberando a mesa, aguarde por favor..."))
            });
            if (res.ok) {
                fecharModalOpcoes();
                carregarPedidos();
            } else {
                pedidosCanceladosRecentemente.delete(Number(idParaCancelar));
                mostrarAlerta("Erro ao cancelar pedido.");
            }
        } catch (e) {
            pedidosCanceladosRecentemente.delete(Number(idParaCancelar));
            mostrarAlerta("Erro de conexão ao cancelar.");
        }
    }
}

function isPedidoOuMesaComanda(entity) {
  if (!entity) return false;
  // Se for delivery ou retirada, nunca é comanda
  if (entity.garcom_id === 'DELIVERY') return false;
  const nomeRaw = String(entity.mesa_numero || entity.numero || '').replace(/🏪|📱/g, '').trim();
  const nome = nomeRaw.toLowerCase();
  if (/^(delivery|retirada)\b/i.test(nome)) return false;

  // Comanda de Balcão só é comanda quando possui identificador além de "Balcão" puro
  const tipo = String(entity.mesa_tipo || entity.tipo || '').toLowerCase();
  if (tipo === 'balcao' || /\bbalc[aã]o\b/i.test(nome)) {
    const limpoBalc = typeof extrairNomeLimpoComanda === 'function'
      ? extrairNomeLimpoComanda(nomeRaw)
      : nomeRaw.replace(/^((comanda\s*balc[aã]o|comanda\s*mesa|balc[aã]o|balcao|comanda|mesa)\s*:?\s*)+/gi, '').trim();
    return Boolean(limpoBalc);
  }

  // Flag explícita is_comanda
  if (entity.is_comanda == 1 || entity.is_comanda === true || String(entity.is_comanda) === '1') {
    return true;
  }

  // Tipo explícito
  if (tipo.includes('comanda')) {
    return true;
  }

  // Se tiver mesa vinculada em mesasPainel
  if ((entity.mesa_id !== null && entity.mesa_id !== undefined && entity.mesa_id !== '') && typeof mesasPainel !== 'undefined' && Array.isArray(mesasPainel)) {
    const m = mesasPainel.find(x => String(x.id) === String(entity.mesa_id)) || mesasPainel.find(x => String(x.numero) === String(entity.mesa_numero));
    if (m) {
      if (m.tipo === 'balcao') {
        const limpoM = typeof extrairNomeLimpoComanda === 'function' ? extrairNomeLimpoComanda(m.numero) : String(m.numero || '').trim();
        return Boolean(limpoM);
      }
      if (m.is_comanda == 1 || m.is_comanda === true || String(m.is_comanda) === '1') return true;
      if (m.tipo && String(m.tipo).toLowerCase().includes('comanda')) return true;
      if (String(m.numero || '').trim().toLowerCase().startsWith('comanda')) return true;
    }
  }

  // Verifica o nome / identificador
  if (nome.startsWith('comanda')) {
    return true;
  }

  // Consumo de funcionário permite edição do nome
  if (typeof isPedidoFuncionario === 'function' && isPedidoFuncionario(entity)) {
    return true;
  }

  // Se começar com "mesa " seguido de nada ou número (ex: "mesa 1", "mesa 2"), é mesa fixa
  if (/^mesa(\s+\d+)?$/i.test(nome)) {
    return false;
  }

  // Se for número puro de mesa física (qualquer número: 1, 2, 12, 20, etc.)
  if (/^\d+$/.test(nome)) {
    return false; // Mesa física fixa
  }

  // Identificadores nominais customizados (ex: "Siene", "VIP") são comandas nominais
  return Boolean(nome);
}

async function abrirModalOpcoes(pedidoId) {
  if (pedidosCanceladosRecentemente.has(Number(pedidoId))) {
    fecharModalOpcoes();
    return;
  }
  const pedido = pedidos.find(p => p.id == pedidoId);
  if (!pedido || pedido.status === 'cancelado' || pedido.status === 'entregue') {
    fecharModalOpcoes();
    return;
  }
  
  const thisSeqToken = ++abrirModalOpcoesSeqToken;
  pedidoEmOpcoes = pedido;
  iniciarAutoRefreshModalAdmin();
  const isDelivery = (pedido.garcom_id === 'DELIVERY');
  const isRetirada = isDelivery && isPedidoRetiradaLocal(pedido);
  const isMesa = (pedido.mesa_id !== null && pedido.mesa_id !== undefined && pedido.mesa_id !== '') && (pedido.mesa_tipo !== 'balcao');
  const isBalcao = isPedidoBalcao(pedido);
  const isFuncionario = isPedidoFuncionario(pedido);
  let funcNome = extrairNomeLimpoFuncionario(pedido);
  if (!funcNome || funcNome.toUpperCase() === 'BALCAO' || funcNome.toUpperCase() === 'BALCÃO' || funcNome === 'null') funcNome = 'Colaborador';

  const mesaId = pedido.mesa_id;
  
  // 1. DADOS BÁSICOS E CORES
  const modalOpcoes = document.getElementById('modal-opcoes-mesa');
  if (modalOpcoes) modalOpcoes.dataset.pedidoId = pedidoId;
  const headerBg = document.getElementById('modal-opcoes-header-bg');
  const itens = (pedido.itens && pedido.itens.length > 0) ? pedido.itens : await fetch(`/api/pedidos/${pedidoId}/itens`).then(res => res.json()).catch(() => []);
  
  if (thisSeqToken !== abrirModalOpcoesSeqToken || !pedidoEmOpcoes || pedidoEmOpcoes.id != pedidoId || pedidosCanceladosRecentemente.has(Number(pedidoId))) {
    fecharModalOpcoes();
    return;
  }
  const hasPend = itens.some(i => i.status === 'pendente' || i.status === 'pronto');
  const isAguardando = pedido.status === 'aguardando_fechamento';
  
  const { isComanda } = aplicarCabecalhoModalOpcoes(pedido);
  
  const taxaDeliveryModalVal = (pedido.taxa_entrega !== undefined && pedido.taxa_entrega !== null) ? parseFloat(pedido.taxa_entrega) : 3.00;
  const lblTaxa = document.getElementById('modal-taxa-label-text');
  if (lblTaxa) {
    if (isFuncionario) lblTaxa.innerText = 'TAXA ISENTA';
    else if (isDelivery) lblTaxa.innerText = isRetirada ? 'TAXA GRÁTIS' : `R$ ${taxaDeliveryModalVal.toFixed(2)} ENTREGA`;
    else lblTaxa.innerText = '10% TAXA';
  }

  // Exibir aviso de transferência/unificação e observação do pedido se existirem
  const infoExtra = document.getElementById('modal-opcoes-info-extra');
  if (infoExtra) {
    let htmlExtra = '';
    if (pedido.transferencia_origem) {
      const isRecebido = String(pedido.transferencia_origem).toLowerCase().includes('recebeu');
      htmlExtra += `
        <div style="margin-bottom: 12px; padding: 10px 14px; background: #eff6ff; border-radius: 8px; border: 1px solid #bfdbfe; border-left: 5px solid #3b82f6; font-size: 0.88rem; color: #1e40af; line-height: 1.4; display: flex; align-items: center; gap: 10px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
          <span style="font-size: 1.3rem;">🔄</span>
          <div>
            <b style="display: block; font-size: 0.72rem; text-transform: uppercase; color: #3b82f6; letter-spacing: 0.5px;">${isRecebido ? 'Unificação de Mesas' : 'Transferência de Mesa'}</b>
            <span style="font-weight: 700;">${pedido.transferencia_origem}</span>
          </div>
        </div>`;
    }
    if (pedido.observacao) {
      htmlExtra += `
        <div style="margin-bottom: 12px; padding: 10px; background: #fff9db; border-radius: 8px; border: 1px solid #fab005; font-size: 0.85rem; color: #856404; line-height: 1.4; white-space: pre-line;">
          <b style="display: block; margin-bottom: 2px;">📝 OBSERVAÇÃO:</b>
          ${pedido.observacao}
        </div>`;
    }
    infoExtra.innerHTML = htmlExtra;
  }
  
  // Cores dinâmicas conforme status
  if (isFuncionario) headerBg.style.background = '#8e44ad'; // Roxo Funcionário
  else if (isAguardando) headerBg.style.background = '#f1c40f'; // Amarelo Atenção
  else if (hasPend) headerBg.style.background = '#e74c3c'; // Vermelho Pendente
  else headerBg.style.background = '#e67e22'; // Laranja Em Consumo

  // 2. TOTAIS E TAXA
  const cobrarTaxaNoPedido = isFuncionario 
    ? false 
    : ((pedidosStatusTaxa[pedidoId] !== undefined) 
        ? pedidosStatusTaxa[pedidoId] 
        : (pedido.cobrar_taxa === undefined || pedido.cobrar_taxa === null ? true : (pedido.cobrar_taxa == 1 || pedido.cobrar_taxa === true)));
  const itensParaSomaModal = itens.filter(i => (i.status || '').toLowerCase() !== 'cancelado');
  const subtotal = itensParaSomaModal.reduce((sum, i) => sum + ((i.preco || 0) * (i.quantidade || 1)), 0);
  window.subtotalModalOpcoes = subtotal;
  const taxaServico = cobrarTaxaNoPedido ? (isDelivery ? taxaDeliveryModalVal : (subtotal * 0.10)) : 0;
  const pagoParcial = pedido.pago_parcial || 0;
  const acrescimo = parseFloat(pedido.acrescimo) || 0;
  const desconto = parseFloat(pedido.desconto) || 0;
  const isAguardandoReal = isAguardando && !isDelivery;
  const totalExibicao = (isAguardandoReal ? (pedido.total || (subtotal + taxaServico + acrescimo - desconto)) : (subtotal + taxaServico + acrescimo - desconto - pagoParcial)) || 0;

  // DETALHES DA SOLICITAÇÃO DE CONTA / DELIVERY
  let htmlPagamentoModal = '';
  if (pedido.forma_pagamento) {
    const tituloLabel = isDelivery ? 'PAGAMENTO DELIVERY' : 'SOLICITAÇÃO DE CONTA';
    htmlPagamentoModal = `
      <div style="background:#fff9db; padding:12px; border-radius:10px; margin-top:10px; font-size:0.9rem; border:2px solid #d4af37; color:#854d0e;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
           <strong>💰 ${tituloLabel}</strong>
           <span style="background:#d4af37; color:white; padding:2px 8px; border-radius:5px; font-size:0.7rem; font-weight:900;">${pedido.forma_pagamento.toUpperCase()}</span>
        </div>
        ${(pedido.forma_pagamento === 'Dinheiro') ? `<div><strong>Recebido:</strong> R$ ${(pedido.valor_recebido || 0).toFixed(2)} | <strong>Troco:</strong> R$ ${(pedido.troco || 0).toFixed(2)}</div>` : ''}
        ${(pedido.desconto > 0) ? `<div style="color:#e74c3c;"><strong>Desconto:</strong> - R$ ${pedido.desconto.toFixed(2)}</div>` : ''}
        ${(pedido.acrescimo > 0) ? `<div style="color:#27ae60;"><strong>Acréscimo:</strong> + R$ ${pedido.acrescimo.toFixed(2)}</div>` : ''}
      </div>
    `;
  }

  let badgeAjustesValores = '';
  if (acrescimo > 0) {
    badgeAjustesValores += ` | <span style="color:#16a34a; font-weight:800;">ACRÉSC: +R$ ${acrescimo.toFixed(2)}</span>`;
  }
  if (desconto > 0) {
    badgeAjustesValores += ` | <span style="color:#dc2626; font-weight:800;">DESC: -R$ ${desconto.toFixed(2)}</span>`;
  }

  document.getElementById('modal-opcoes-valores').innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start;">
      <div>
        <div style="font-size: 1.6rem; font-weight: 900; color: #166534;">R$ ${Math.max(0, totalExibicao).toFixed(2)}</div>
        <div style="font-size: 0.75rem; color: #64748b; font-weight: bold;">SUB: R$ ${subtotal.toFixed(2)} | TAXA: R$ ${taxaServico.toFixed(2)}${badgeAjustesValores}</div>
      </div>
    </div>
    ${htmlPagamentoModal}
  `;

  // Preenche inputs e reseta switches de ajuste antecipado (acréscimo e desconto)
  tipoAjusteOpcoesAcrescimo = 'real';
  tipoAjusteOpcoesDesconto = 'real';
  const checkAcrescOpcoes = document.getElementById('check-ajuste-acrescimo-porcento');
  if (checkAcrescOpcoes) checkAcrescOpcoes.checked = false;
  const checkDescOpcoes = document.getElementById('check-ajuste-desconto-porcento');
  if (checkDescOpcoes) checkDescOpcoes.checked = false;
  const lblAcrescOpcoes = document.getElementById('lbl-tipo-ajuste-acrescimo');
  if (lblAcrescOpcoes) lblAcrescOpcoes.textContent = '➕ Acréscimo (R$)';
  const lblDescOpcoes = document.getElementById('lbl-tipo-ajuste-desconto');
  if (lblDescOpcoes) lblDescOpcoes.textContent = '➖ Desconto (R$)';

  const inputAcrescimo = document.getElementById('input-ajuste-acrescimo');
  const inputDesconto = document.getElementById('input-ajuste-desconto');
  const labelStatusAjustes = document.getElementById('label-status-ajustes');
  if (inputAcrescimo) {
    inputAcrescimo.placeholder = '0,00';
    inputAcrescimo.value = acrescimo > 0 ? formatarMoedaInput(acrescimo) : '';
  }
  if (inputDesconto) {
    inputDesconto.placeholder = '0,00';
    inputDesconto.value = desconto > 0 ? formatarMoedaInput(desconto) : '';
  }
  if (labelStatusAjustes) {
    labelStatusAjustes.style.color = '#16a34a';
    labelStatusAjustes.innerText = (acrescimo > 0 || desconto > 0) ? '✅ Salvo no pedido' : '';
  }

  // 3. CONFIGURAÇÃO DOS BOTÕES LATERAIS (IMPRIMIR, EDITAR, TAXA)
  document.getElementById('btn-modal-imprimir').onclick = () => { fecharModalOpcoes(); imprimirParcialMesaRapido(pedidoId); };
  document.getElementById('btn-modal-editar').onclick = () => { fecharModalOpcoes(); abrirModalEdicao(pedido, itens); };
  
  const checkboxTaxa = document.getElementById('modal-taxa-checkbox');
  if (isFuncionario) {
    checkboxTaxa.checked = false;
    checkboxTaxa.disabled = true;
  } else {
    checkboxTaxa.checked = cobrarTaxaNoPedido;
    checkboxTaxa.disabled = false;
  }
  checkboxTaxa.onchange = (e) => {
     if (isFuncionario) return;
     alternarTaxaPedido(pedidoId, e.target);
     // Recarrega o modal para atualizar valores
     setTimeout(() => abrirModalOpcoes(pedidoId), 300);
  };

  // 4. LISTA DE ITENS
  const itensPendentes = itens.filter(i => i.status === 'pendente' || i.status === 'pronto');
  const itensEntregues = itens.filter(i => i.status === 'entregue');
  
  let htmlItens = '';
  if (itensPendentes.length > 0) {
    const chipsSetoresHtml = !isFuncionario
      ? obterCronometrosSetoresPedidoAdmin(itensPendentes, pedido.created_at).map(s => {
          if (s.estado === 'pronto') {
            return `<span style="background:#dcfce7; color:#166534; border:1px solid #86efac; padding:2px 7px; border-radius:8px; font-size:0.68rem; font-weight:800; white-space:nowrap;">${s.icone} Pronto</span>`;
          }
          const bgChip = s.atrasado ? '#fee2e2' : '#f1f5f9';
          const colorChip = s.atrasado ? '#b91c1c' : '#334155';
          const borderChip = s.atrasado ? '#fca5a5' : '#cbd5e1';
          return `<span class="setor-modal-cronometro" data-created-at="${s.createdAt || ''}" data-icone="${s.icone}" data-limite="${s.limite}" style="background:${bgChip}; color:${colorChip}; border:1px solid ${borderChip}; padding:2px 7px; border-radius:8px; font-size:0.68rem; font-weight:800; white-space:nowrap;" title="${s.label}: ${s.minutos} min (limite ${s.limite}m)">${s.icone} ${s.minutos}/${s.limite}m</span>`;
        }).join('')
      : '';

    const temItemAtrasadoNaLista = !isFuncionario && itensPendentes.some(i => {
      const st = String(i.status || 'pendente').toLowerCase();
      if (st !== 'pendente') return false;
      return typeof obterMetaCronometroItemAdmin === 'function' && obterMetaCronometroItemAdmin(i, pedido.created_at).atrasado;
    });
    htmlItens += `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:6px;">
        <small id="modal-opcoes-pendentes-header" class="${temItemAtrasadoNaLista ? 'admin-badge-pendente-anim' : ''}" style="color: ${isFuncionario ? '#8e44ad' : '#e74c3c'}; font-weight: 900; display:inline-block;">${isFuncionario ? '💼 CONSUMO NO TURNO:' : '⏳ PENDENTES PARA ENTREGA:'}</small>
        ${chipsSetoresHtml ? `<div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">${chipsSetoresHtml}</div>` : ''}
      </div>
    `;
    itensPendentes.forEach(i => {
      const isPronto = i.status === 'pronto';
      const isPendentePuro = !isPronto;
      const isCozinha = isItemParaCozinha(i);
      const isChurrasco = isItemParaChurrasco(i);
      const emPreparoSetor = !isPronto && (isCozinha || isChurrasco);

      const metaItem = (isPendentePuro && !isFuncionario && typeof obterMetaCronometroItemAdmin === 'function')
        ? obterMetaCronometroItemAdmin(i, pedido.created_at)
        : null;
      const isItemAtrasado = Boolean(metaItem && metaItem.atrasado);

      let borderColor = isPronto ? '#2ecc71' : '#e74c3c';
      let outerBorder = isPronto ? '#d4edda' : (isItemAtrasado ? '#fecaca' : '#fee2e2');
      let rowBg = 'white';
      let priceColor = isPronto ? '#27ae60' : '#e74c3c';
      let statusBadgeFunc = '';

      if (isFuncionario) {
        if (isPronto) {
          borderColor = '#2ecc71';
          outerBorder = '#d4edda';
          priceColor = '#27ae60';
        } else {
          borderColor = '#8e44ad';
          outerBorder = '#e9d5ff';
          rowBg = '#faf5ff';
          priceColor = '#6b21a8';
          statusBadgeFunc = '<small style="background: #f3e8ff; color: #7e22ce; padding: 1px 6px; border-radius: 4px; font-weight: 900; font-size: 0.65rem;">💼 CONSUMIDO</small>';
        }
      }

      const tempoItemHtml = renderizarBadgeTempoItemAdmin(i, pedido.created_at, isFuncionario);
      const animClass = isItemAtrasado ? 'admin-item-pendente-anim' : '';
      const bgStyle = isItemAtrasado ? '' : `background:${rowBg}; `;
      const badgePendenteModalHtml = (isPendentePuro && !isFuncionario)
        ? `<small data-pendente-badge="1" class="${isItemAtrasado ? 'admin-badge-pendente-anim' : ''}" style="background: #fef3c7; color: #92400e; border: 1px solid #fde68a; padding: 1px 6px; border-radius: 4px; font-weight: 900; font-size: 0.65rem;">⏳ PENDENTE</small>`
        : '';

      htmlItens += `
        <div ${isPendentePuro && !isFuncionario ? 'data-pendente-card="1"' : ''} class="${animClass}" style="${bgStyle}border:1px solid ${outerBorder}; border-left:4px solid ${borderColor}; border-radius:8px; padding:8px 12px; margin-bottom:6px; display:flex; align-items:center; gap: 10px;">
          <img src="${obterImagemItemAdmin(i) || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" style="width: 45px; height: 45px; border-radius: 8px; object-fit: cover; flex-shrink: 0; border: 1px solid #eee;">
          <div style="flex: 1;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start;">
              <span style="font-weight: 700; font-size: 0.9rem;">${i.quantidade}x ${i.nome}</span>
              <span style="font-size: 0.8rem; font-weight: 900; color: ${priceColor};">R$ ${(i.preco * i.quantidade * (cobrarTaxaNoPedido ? 1.1 : 1)).toFixed(2)}</span>
            </div>
            <div style="display: flex; gap: 5px; align-items: center; margin-top: 3px; flex-wrap: wrap;">
              ${isPronto ? '<small style="background: #dcfce7; color: #166534; padding: 1px 6px; border-radius: 4px; font-weight: 900; font-size: 0.65rem;">🔥 PRONTO</small>' : (isFuncionario ? statusBadgeFunc : badgePendenteModalHtml)}
              ${isCozinha ? '<small style="background: #fee2e2; color: #e74c3c; padding: 1px 6px; border-radius: 4px; font-weight: 900; font-size: 0.65rem;">🍳 COZINHA</small>' : ''}
              ${isChurrasco ? '<small style="background: #fff3e0; color: #e67e22; padding: 1px 6px; border-radius: 4px; font-weight: 900; font-size: 0.65rem;">🍢 CHURRASCO</small>' : ''}
              ${tempoItemHtml}
            </div>
            ${i.observacao ? `<small style="color:#d35400; font-weight:bold; font-size:0.75rem; display:block; margin-top: 2px;">📝 ${i.observacao}</small>` : ''}
          </div>
        </div>
      `;
    });
  }
  if (itensEntregues.length > 0) {
    let tituloEntregues = isFuncionario ? '✅ JÁ ENTREGUE:' : (isBalcao ? '✅ NO BALCÃO:' : '✅ NA MESA:');
    if (isDelivery) {
        tituloEntregues = isAguardando ? (isRetirada ? '✅ JÁ RETIRADO:' : '✅ ENTREGUE:') : (isRetirada ? '🛍️ PRONTO NO BALCÃO:' : '🛵 A CAMINHO:');
    }
    
    htmlItens += `<small style="color: #27ae60; font-weight: 900; display:block; margin: 10px 0 5px 0;">${tituloEntregues}</small>`;
    itensEntregues.forEach(i => {
      htmlItens += `
        <div style="border-left:4px solid #27ae60; background:white; border-radius:8px; padding:8px 12px; margin-bottom:6px; border:1px solid #dcfce7; display:flex; align-items:center; gap: 10px; opacity: 0.85;">
          <img src="${obterImagemItemAdmin(i) || ADMIN_IMG_FALLBACK_SVG}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="aplicarFallbackImgAdmin(this)" style="width: 40px; height: 40px; border-radius: 6px; object-fit: cover; flex-shrink: 0; border: 1px solid #eee; filter: grayscale(0.5);">
          <div style="flex: 1;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start;">
              <span style="font-size: 0.85rem; font-weight: 600;">${i.quantidade}x ${i.nome}</span>
              <span style="font-size: 0.75rem; font-weight: bold; color: #27ae60;">R$ ${(i.preco * i.quantidade * (cobrarTaxaNoPedido ? 1.1 : 1)).toFixed(2)}</span>
            </div>
            ${i.observacao ? `<small style="color:#d35400; font-weight:bold; font-size:0.7rem; display:block;">📝 ${i.observacao}</small>` : ''}
          </div>
        </div>
      `;
    });
  }
  document.getElementById('modal-opcoes-itens-lista').innerHTML = htmlItens || '<p style="text-align:center; opacity:0.5;">Nenhum item.</p>';

  // 5. FOOTER DE AÇÕES (ENTREGAR / LIBERAR / FECHAR)
  let htmlFooter = '';
  if (isFuncionario) {
    htmlFooter = `
      <button onclick="fecharModalOpcoes(); aprovarFechamento(${pedidoId}, ${mesaId})" style="background:#8e44ad; color:white; border:none; padding: 1.2rem; width: 100%; border-radius:12px; font-weight: 900; font-size: 1.15rem; box-shadow:0 5px 0 #6c3483; cursor:pointer;">
        💼 FECHAR / ACERTAR DIÁRIA
      </button>
    `;
  } else if (isAguardando) {
    if (isDelivery) {
      htmlFooter = `
        <button onclick="fecharModalOpcoes(); aprovarFechamento(${pedidoId}, ${mesaId})" style="background:#f1c40f; color:white; border:none; padding: 1.2rem; width: 100%; border-radius:12px; font-weight: 900; font-size: 1.1rem; box-shadow:0 5px 0 #d68910; cursor:pointer;">
          ${isRetirada ? '💰 FINALIZAR RETIRADA' : '💰 FINALIZAR DELIVERY'}
        </button>
      `;
    } else {
      htmlFooter = `
        <button onclick="fecharModalOpcoes(); aprovarFechamento(${pedidoId}, ${mesaId})" style="background:#f1c40f; color:white; border:none; padding: 1.2rem; width: 100%; border-radius:12px; font-weight: 900; font-size: 1.1rem; box-shadow:0 5px 0 #d68910; cursor:pointer;">
          ${isBalcao ? '💰 CONFIRMAR PAGAMENTO E FINALIZAR' : '💰 CONFIRMAR PAGAMENTO E LIBERAR'}
        </button>
      `;
    }
  } else {
    if (hasPend) {
      if (isDelivery) {
        htmlFooter = `
          <button onclick="fecharModalOpcoes(); marcarPedidoEntregue(${pedidoId})" style="background:#e74c3c; color:white; border:none; padding: 1.2rem; width: 100%; font-weight: 900; border-radius:12px; font-size: 1.1rem; box-shadow:0 5px 0 #c0392b; cursor:pointer;">
            ${isRetirada ? '🛍️ PRONTO P/ RETIRADA' : '🛵 ENVIAR PARA ENTREGA'}
          </button>
        `;
      } else {
        htmlFooter = `
          <button onclick="fecharModalOpcoes(); marcarPedidoEntregue(${pedidoId})" style="background:${isBalcao ? '#e74c3c' : '#e67e22'}; color:white; border:none; padding: 1.2rem; width: 100%; font-weight: 900; border-radius:12px; font-size: 1.1rem; box-shadow:0 5px 0 ${isBalcao ? '#c0392b' : '#d35400'}; cursor:pointer;">
            🚚 ENTREGAR TUDO AGORA
          </button>
        `;
      }
    } else {
      if (isDelivery) {
        htmlFooter = `
          <button onclick="fecharModalOpcoes(); confirmarEntregaDelivery(${pedidoId})" style="background:#e67e22; color:white; border:none; padding: 1.2rem; width: 100%; border-radius:12px; font-weight: 900; font-size: 1.1rem; box-shadow:0 5px 0 #d35400; cursor:pointer;">
            ${isRetirada ? '✅ CONFIRMAR RETIRADA' : '✅ CONFIRMAR ENTREGA'}
          </button>
        `;
      } else {
        // Se tudo já foi entregue, mostra apenas o botão de Liberar Mesa / Balcão em destaque (Laranja Em Consumo)
        htmlFooter = `
          <button onclick="fecharModalOpcoes(); aprovarFechamento(${pedidoId}, ${mesaId})" style="background:#e67e22; color:white; border:none; padding: 1.2rem; width: 100%; border-radius:12px; font-weight: 900; font-size: 1.1rem; box-shadow:0 5px 0 #d35400; cursor:pointer;">
            ${isBalcao ? '🔓 LIBERAR BALCÃO' : '🔓 LIBERAR MESA'}
          </button>
        `;
      }
    }
  }
  document.getElementById('modal-opcoes-footer-acoes').innerHTML = htmlFooter;

  // Configuração do bloco de transferência de garçom
  const divTransferir = document.getElementById('modal-opcoes-transferir');
  if (divTransferir) {
    if (!isDelivery && !isFuncionario && pedido.mesa_id) {
      divTransferir.style.display = 'flex';
      // Buscar garçons online
      try {
        const resG = await fetch('/api/garcons');
        if (thisSeqToken !== abrirModalOpcoesSeqToken || !pedidoEmOpcoes || pedidosCanceladosRecentemente.has(Number(pedidoId))) return;
        if (resG.ok) {
          const garcons = await resG.json();
          const garconsOnline = garcons.filter(g => g.is_online === true || g.is_online === 1);
          const selectG = document.getElementById('select-transferir-garcom');
          const btnTransf = document.getElementById('btn-transferir-garcom');
          const lblTransf = document.getElementById('label-transferir-garcom');
          if (selectG) {
            selectG.innerHTML = '';
            if (garconsOnline.length === 0) {
              selectG.innerHTML = '<option value="">Sem garçons online</option>';
              if (btnTransf) {
                btnTransf.disabled = true;
                btnTransf.style.opacity = '0.5';
              }
            } else {
              if (btnTransf) {
                btnTransf.disabled = false;
                btnTransf.style.opacity = '1';
              }

              // Checa se já existe um garçom atribuído à mesa (desconsidera ADMIN e QRCODE)
              const garcomAtualValido = pedido.garcom_id && pedido.garcom_id !== 'ADMIN' && pedido.garcom_id !== 'DELIVERY' && pedido.garcom_id !== 'QRCODE';
              const garcomEncontrado = garcomAtualValido ? garcons.find(g => g.usuario === pedido.garcom_id) : null;
              const temGarcomAtribuido = Boolean(garcomEncontrado);

              if (lblTransf) {
                lblTransf.textContent = temGarcomAtribuido ? 'Garçom da Mesa (Transferir)' : 'Atribuir Garçom';
              }
              if (btnTransf) {
                btnTransf.textContent = temGarcomAtribuido ? 'Transferir' : 'Atribuir';
              }

              // Se a mesa ainda NÃO tem garçom atribuído, exibe "Selecione um garçom..." na caixa
              if (!temGarcomAtribuido) {
                const optPlaceholder = document.createElement('option');
                optPlaceholder.value = '';
                optPlaceholder.textContent = 'Selecione um garçom...';
                optPlaceholder.disabled = true;
                optPlaceholder.selected = true;
                selectG.appendChild(optPlaceholder);
              }

              // Se o garçom atual está atribuído mas está offline no momento, mantém na lista para visualização
              if (garcomEncontrado && !garconsOnline.some(g => g.usuario === garcomEncontrado.usuario)) {
                const optAtualOffline = document.createElement('option');
                optAtualOffline.value = garcomEncontrado.usuario;
                optAtualOffline.textContent = `${garcomEncontrado.nome} (Atual - Offline)`;
                optAtualOffline.selected = true;
                selectG.appendChild(optAtualOffline);
              }

              garconsOnline.forEach(g => {
                const opt = document.createElement('option');
                opt.value = g.usuario;
                opt.textContent = g.nome;
                if (temGarcomAtribuido && pedido.garcom_id === g.usuario) {
                  opt.selected = true;
                }
                selectG.appendChild(opt);
              });
            }
          }
        }
      } catch (err) {
        console.error("Erro ao buscar garçons para transferência:", err);
      }
      
      document.getElementById('btn-transferir-garcom').onclick = async () => {
        const selectG = document.getElementById('select-transferir-garcom');
        const garcomSelecionado = selectG.value;
        if (!garcomSelecionado) {
          return mostrarAlerta("Selecione um garçom na lista para atribuir à mesa.", "Atenção", "⚠️");
        }
        
        try {
          const resTransf = await fetch(`/api/pedidos/${pedidoId}/transferir`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ garcom_id: garcomSelecionado })
          });
          
          if (resTransf.ok) {
            fecharModalOpcoes();
            carregarPedidos();
            const garcomAtualValido = pedido.garcom_id && pedido.garcom_id !== 'ADMIN' && pedido.garcom_id !== 'DELIVERY' && pedido.garcom_id !== 'QRCODE';
            const msgSucesso = garcomAtualValido ? "Mesa transferida com sucesso!" : "Garçom atribuído com sucesso!";
            mostrarAlerta(msgSucesso, "Sucesso", "✅");
          } else {
            const dataErr = await resTransf.json();
            mostrarAlerta(dataErr.error || "Erro ao atribuir garçom.");
          }
        } catch (err) {
          mostrarAlerta("Erro de conexão ao atribuir garçom.");
        }
      };
    } else {
      divTransferir.style.display = 'none';
    }
  }

  // Configuração do bloco de transferência de mesa
  const divTransferirMesa = document.getElementById('modal-opcoes-transferir-mesa');
  if (divTransferirMesa) {
    if (!isDelivery && !isFuncionario) {
      divTransferirMesa.style.display = 'flex';
      try {
        const resM = await fetch('/api/mesas', { cache: 'no-cache' });
        if (thisSeqToken !== abrirModalOpcoesSeqToken || !pedidoEmOpcoes || pedidosCanceladosRecentemente.has(Number(pedidoId))) return;
        if (resM.ok) {
          const mesas = await resM.json();
          const selectM = document.getElementById('select-transferir-mesa');
          if (selectM) {
            selectM.innerHTML = '<option value="">Selecione a Mesa de Destino...</option>';
            
            // Mesas disponíveis (exceto a mesa atual do pedido)
            const outrasMesas = (mesas || []).filter(m => {
              if (pedido.mesa_id && String(m.id) === String(pedido.mesa_id)) return false;
              if (pedido.mesa_numero && String(m.numero).trim().toLowerCase() === String(pedido.mesa_numero).trim().toLowerCase()) return false;
              return true;
            });

            // Separa livres de ocupadas
            const livres = outrasMesas.filter(m => (m.status || 'livre').toLowerCase() === 'livre');
            const ocupadas = outrasMesas.filter(m => (m.status || 'livre').toLowerCase() !== 'livre');

            if (livres.length > 0) {
              const grpLivre = document.createElement('optgroup');
              grpLivre.label = '🟢 MESAS LIVRES';
              livres.forEach(m => {
                const opt = document.createElement('option');
                opt.value = m.id;
                opt.dataset.status = 'livre';
                opt.dataset.numero = m.numero;
                const rawNumL = String(m.numero || '').trim();
                const isComL = !!(Number(m.is_comanda) === 1 || m.tipo === 'comanda' || /^comanda\b/i.test(rawNumL));
                const prefL = m.tipo === 'balcao' ? (/^balc[aã]o\b/i.test(rawNumL) ? '🏪 ' : '🏪 Balcão ') : (isComL ? (/^comanda\b/i.test(rawNumL) ? '🧾 ' : '🧾 Comanda ') : (/^mesa\b/i.test(rawNumL) ? '🍽️ ' : '🍽️ Mesa '));
                opt.textContent = `${prefL}${rawNumL} (LIVRE)`;
                grpLivre.appendChild(opt);
              });
              selectM.appendChild(grpLivre);
            }

            if (ocupadas.length > 0) {
              const grpOcupada = document.createElement('optgroup');
              grpOcupada.label = '🟡 MESAS OCUPADAS (JUNTAR/UNIR)';
              ocupadas.forEach(m => {
                const opt = document.createElement('option');
                opt.value = m.id;
                opt.dataset.status = 'ocupada';
                opt.dataset.numero = m.numero;
                const rawNumO = String(m.numero || '').trim();
                const isComO = !!(Number(m.is_comanda) === 1 || m.tipo === 'comanda' || /^comanda\b/i.test(rawNumO));
                const prefO = m.tipo === 'balcao' ? (/^balc[aã]o\b/i.test(rawNumO) ? '🏪 ' : '🏪 Balcão ') : (isComO ? (/^comanda\b/i.test(rawNumO) ? '🧾 ' : '🧾 Comanda ') : (/^mesa\b/i.test(rawNumO) ? '🍽️ ' : '🍽️ Mesa '));
                opt.textContent = `${prefO}${rawNumO} (OCUPADA - JUNTAR)`;
                grpOcupada.appendChild(opt);
              });
              selectM.appendChild(grpOcupada);
            }

            // Opção para criar nova comanda (Mesa ou Balcão)
            const grpNova = document.createElement('optgroup');
            grpNova.label = '✨ CRIAR NOVA COMANDA';
            const optNova = document.createElement('option');
            optNova.value = '__NOVA__';
            optNova.textContent = '➕ Criar Nova Comanda...';
            grpNova.appendChild(optNova);
            selectM.appendChild(grpNova);
          }
        }
      } catch (errM) {
        console.error("Erro ao carregar mesas para transferência:", errM);
      }

      document.getElementById('btn-transferir-mesa').onclick = async () => {
        const selectM = document.getElementById('select-transferir-mesa');
        const mesaDestinoVal = selectM ? selectM.value : '';
        if (!mesaDestinoVal) {
          return Swal.fire('Aviso', 'Selecione uma mesa ou comanda de destino para transferir.', 'warning');
        }

        let mesaDestinoId = mesaDestinoVal;
        let novoNomeComanda = null;
        let novoTipoComanda = null;
        let isOcupada = false;
        let nomeExibicaoDestino = '';

        if (mesaDestinoVal === '__NOVA__') {
          const { value: dadosNovaComanda } = await Swal.fire({
            title: 'Criar Nova Comanda',
            html: `
              <div style="text-align: left;">
                <p style="font-size: 0.9rem; color: #64748b; margin-bottom: 12px;">
                  Digite o número ou nome da nova comanda de destino:
                </p>
                <label style="display: block; font-weight: 700; color: #334155; font-size: 0.85rem; margin-bottom: 5px;">
                  Número ou Nome da Nova Comanda:
                </label>
                <input type="text" id="swal-admin-nova-comanda-nome" maxlength="12" placeholder="Ex: 15, Balcão 2, VIP 3"
                       style="width: 100%; padding: 11px 12px; border-radius: 8px; border: 1.5px solid #cbd5e1; font-size: 1rem; font-weight: bold; background: #f8fafc; color: #1e293b; box-sizing: border-box; margin-bottom: 14px;">
                <label style="display: block; font-weight: 700; color: #334155; font-size: 0.85rem; margin-bottom: 5px;">
                  Criar Comanda de Balcão ou Mesa:
                </label>
                <select id="swal-admin-nova-comanda-tipo"
                        style="width: 100%; padding: 11px 12px; border-radius: 8px; border: 1.5px solid #cbd5e1; font-size: 1rem; font-weight: bold; background: #f8fafc; color: #1e293b; box-sizing: border-box;">
                  <option value="comanda">🍽️ Comanda de Mesa</option>
                  <option value="balcao">🏪 Comanda de Balcão</option>
                </select>
              </div>
            `,
            showCancelButton: true,
            confirmButtonText: 'Criar e Transferir',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#3498db',
            didOpen: () => {
              const inp = document.getElementById('swal-admin-nova-comanda-nome');
              if (inp) setTimeout(() => inp.focus(), 100);
            },
            preConfirm: () => {
              const nome = (document.getElementById('swal-admin-nova-comanda-nome')?.value || '').trim();
              const tipoSel = document.getElementById('swal-admin-nova-comanda-tipo')?.value || 'comanda';
              if (!nome) {
                Swal.showValidationMessage('Informe o nome ou número da nova comanda!');
                return false;
              }
              if (nome.length > 12) {
                Swal.showValidationMessage('O nome ou número da comanda não pode ter mais de 12 caracteres!');
                return false;
              }
              return { nome, tipo: tipoSel };
            }
          });

          if (!dadosNovaComanda) return;
          novoNomeComanda = dadosNovaComanda.nome;
          novoTipoComanda = dadosNovaComanda.tipo || 'comanda';
          mesaDestinoId = null;
          const nomeLimpoNova = extrairNomeLimpoComanda(novoNomeComanda) || novoNomeComanda;
          nomeExibicaoDestino = novoTipoComanda === 'balcao'
            ? `Comanda Balcão ${nomeLimpoNova}`
            : `Comanda ${nomeLimpoNova}`;
        } else {
          const selectedOpt = selectM.options[selectM.selectedIndex];
          isOcupada = selectedOpt && selectedOpt.dataset.status === 'ocupada';
          nomeExibicaoDestino = selectedOpt ? selectedOpt.textContent : 'Mesa selecionada';

          if (isOcupada) {
            const confirmMerge = await Swal.fire({
              title: 'Juntar Pedidos?',
              html: `A <b>${nomeExibicaoDestino}</b> já está ocupada.<br><br>Deseja <b>juntar os itens</b> deste pedido na mesa de destino e unificar a conta?`,
              icon: 'question',
              showCancelButton: true,
              confirmButtonText: 'Sim, Juntar Mesas',
              cancelButtonText: 'Cancelar',
              confirmButtonColor: '#e67e22'
            });
            if (!confirmMerge.isConfirmed) return;
          } else {
            const confirmTransf = await Swal.fire({
              title: 'Confirmar Transferência',
              html: `Deseja transferir este pedido para <b>${nomeExibicaoDestino}</b>?`,
              icon: 'question',
              showCancelButton: true,
              confirmButtonText: 'Sim, Transferir',
              cancelButtonText: 'Cancelar',
              confirmButtonColor: '#3498db'
            });
            if (!confirmTransf.isConfirmed) return;
          }
        }

        try {
          const btnTransf = document.getElementById('btn-transferir-mesa');
          btnTransf.disabled = true;
          btnTransf.innerText = 'Transferindo...';

          const resTransf = await fetch(`/api/pedidos/${pedidoId}/transferir-mesa`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mesa_destino_id: mesaDestinoId,
              novo_nome_comanda: novoNomeComanda,
              ...(novoTipoComanda ? { tipo: novoTipoComanda } : {})
            })
          });

          const dataRes = await resTransf.json();
          btnTransf.disabled = false;
          btnTransf.innerText = 'Transferir';

          if (resTransf.ok) {
            fecharModalOpcoes();
            await Swal.fire({
              icon: 'success',
              title: dataRes.merged ? 'Mesas Unidas!' : 'Transferido!',
              text: dataRes.mensagem || `Pedido transferido com sucesso para ${nomeExibicaoDestino}!`,
              timer: 2000,
              showConfirmButton: false
            });
            carregarPedidos();
            if (typeof carregarMesasLancar === 'function') carregarMesasLancar();
          } else {
            Swal.fire('Erro', dataRes.error || 'Erro ao realizar a transferência de mesa.', 'error');
          }
        } catch (err) {
          console.error("Erro na transferência de mesa:", err);
          const btnTransf = document.getElementById('btn-transferir-mesa');
          if (btnTransf) {
            btnTransf.disabled = false;
            btnTransf.innerText = 'Transferir';
          }
          Swal.fire('Erro de Conexão', 'Não foi possível conectar ao servidor.', 'error');
        }
      };
    } else {
      divTransferirMesa.style.display = 'none';
    }
  }

  if (thisSeqToken !== abrirModalOpcoesSeqToken || !pedidoEmOpcoes || pedidoEmOpcoes.id != pedidoId || pedidosCanceladosRecentemente.has(Number(pedidoId))) {
    return;
  }

  document.getElementById('modal-opcoes-mesa').style.display = 'flex';
  document.body.classList.add('modal-open');
}

function fecharModalOpcoes() {
  abrirModalOpcoesSeqToken++;
  const m = document.getElementById('modal-opcoes-mesa');
  if (m) {
    m.style.display = 'none';
    delete m.dataset.pedidoId;
  }
  pedidoEmOpcoes = null;
  if (abaAtiva !== 'lancar' && abaAtiva !== 'ativos') {
      document.body.classList.remove('modal-open');
  }
  pararAutoRefreshModalAdmin();
}

window.salvarAjustesMesaOpcoes = async function() {
  const modalOpcoes = document.getElementById('modal-opcoes-mesa');
  const pedidoId = (pedidoEmOpcoes && pedidoEmOpcoes.id) || (modalOpcoes ? modalOpcoes.dataset.pedidoId : null);
  if (!pedidoId) {
    mostrarToast("Nenhum pedido selecionado.", "error");
    return;
  }

  const inputAcrescimo = document.getElementById('input-ajuste-acrescimo');
  const inputDesconto = document.getElementById('input-ajuste-desconto');
  const btnSalvar = document.getElementById('btn-salvar-ajustes-mesa');
  const labelStatus = document.getElementById('label-status-ajustes');

  const subtotal = window.subtotalModalOpcoes || 0;

  let acrescimo = 0;
  if (tipoAjusteOpcoesAcrescimo === 'porcentagem') {
    const perc = parseFloat(inputAcrescimo ? inputAcrescimo.value : 0) || 0;
    acrescimo = Math.max(0, Math.round(subtotal * (perc / 100) * 100) / 100);
  } else {
    acrescimo = Math.max(0, converterMoedaParaFloat(inputAcrescimo ? inputAcrescimo.value : 0));
  }

  let desconto = 0;
  if (tipoAjusteOpcoesDesconto === 'porcentagem') {
    const perc = parseFloat(inputDesconto ? inputDesconto.value : 0) || 0;
    desconto = Math.max(0, Math.round(subtotal * (perc / 100) * 100) / 100);
  } else {
    desconto = Math.max(0, converterMoedaParaFloat(inputDesconto ? inputDesconto.value : 0));
  }

  const textoOriginalBtn = btnSalvar ? btnSalvar.innerHTML : '💾 SALVAR';
  if (btnSalvar) {
    btnSalvar.disabled = true;
    btnSalvar.innerHTML = '⏳ Salvando...';
  }

  try {
    const res = await fetch(`/api/pedidos/${pedidoId}/ajustes`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ acrescimo, desconto })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Erro HTTP ${res.status}`);
    }

    const data = await res.json();

    // Registra ID para evitar toast redundante pelo Pusher nesta mesma aba
    window.ultimoAjusteSalvoAdmin = pedidoId;
    setTimeout(() => {
      if (window.ultimoAjusteSalvoAdmin === pedidoId) {
        window.ultimoAjusteSalvoAdmin = null;
      }
    }, 7000);

    // Atualiza o pedido local se estiver na memória
    if (typeof pedidos !== 'undefined' && Array.isArray(pedidos)) {
      const p = pedidos.find(item => item && String(item.id) === String(pedidoId));
      if (p) {
        p.acrescimo = data.acrescimo;
        p.desconto = data.desconto;
        p.total = data.total;
      }
    }
    if (pedidoEmOpcoes && String(pedidoEmOpcoes.id) === String(pedidoId)) {
      pedidoEmOpcoes.acrescimo = data.acrescimo;
      pedidoEmOpcoes.desconto = data.desconto;
      pedidoEmOpcoes.total = data.total;
    }

    if (labelStatus) {
      labelStatus.style.color = '#16a34a';
      labelStatus.innerText = '✅ Salvo no pedido!';
    }
    mostrarToast("✅ Acréscimo / Desconto salvos com sucesso!", "success");

    // Recarrega o modal para exibir os valores recalculados em tempo real
    abrirModalOpcoes(pedidoId);

    // Recarrega lista de pedidos no admin para atualizar o card
    if (typeof carregarPedidos === 'function') {
      carregarPedidos();
    }
  } catch (err) {
    console.error('Erro ao salvar ajustes:', err);
    if (labelStatus) {
      labelStatus.style.color = '#dc2626';
      labelStatus.innerText = '❌ Erro ao salvar';
    }
    mostrarToast("Erro ao salvar ajustes: " + err.message, "error");
  } finally {
    if (btnSalvar) {
      btnSalvar.disabled = false;
      btnSalvar.innerHTML = textoOriginalBtn;
    }
  }
};

window.editarNomeMesaComandaDesdeModal = async function() {
  const pedido = pedidoEmOpcoes;
  if (!pedido) return;

  if (!isPedidoOuMesaComanda(pedido)) {
    mostrarToast("Mesas fixas não podem ter sua identificação alterada.", "info");
    return;
  }

  const isFunc = isPedidoFuncionario(pedido);

  // Identifica o nome atual da comanda (sempre limpo se for funcionário)
  let nomeAtual = '';
  if (isFunc) {
    nomeAtual = extrairNomeLimpoFuncionario(pedido);
  } else {
    nomeAtual = pedido.mesa_numero || '';
    if (!nomeAtual && pedido.mesa_id) {
      const mesaObj = (typeof mesasPainel !== 'undefined' && Array.isArray(mesasPainel)) ? mesasPainel.find(m => m.id == pedido.mesa_id) : null;
      if (mesaObj) nomeAtual = mesaObj.numero;
    }
    if (!nomeAtual) nomeAtual = String(pedido.mesa_id || '');
  }

  // Alvo para atualizar na API (ID da mesa ou ID do pedido)
  const targetId = pedido.mesa_id || pedido.id;

  const { value: novoNome } = await Swal.fire({
    title: isFunc ? 'Editar Nome do Funcionário' : 'Editar Nome da Comanda',
    text: isFunc ? 'Altere o nome do colaborador:' : 'Altere a identificação desta comanda:',
    input: 'text',
    inputValue: nomeAtual,
    inputPlaceholder: isFunc ? 'Ex: Rike, Lucas, Carlos...' : 'Ex: Comanda 10, Comanda João...',
    inputAttributes: {
      maxlength: '12',
      autocapitalize: 'words',
      autocorrect: 'off'
    },
    showCancelButton: true,
    confirmButtonText: '💾 Salvar',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#27ae60',
    cancelButtonColor: '#95a5a6',
    didOpen: () => {
      const container = Swal.getContainer();
      if (container) container.style.zIndex = '9999999';
    },
    inputValidator: (value) => {
      if (!value || !value.trim()) return 'O nome não pode ficar vazio!';
      if (value.trim().length > 12) return 'Máximo de 12 caracteres!';
    }
  });

  if (novoNome && novoNome.trim() && novoNome.trim() !== nomeAtual) {
    const nomeLimpo = isFunc ? extrairNomeLimpoFuncionario(novoNome.trim()) : novoNome.trim();
    const nomeFinal = isFunc ? `FUNC: ${nomeLimpo}` : nomeLimpo;
    try {
      const res = await fetch(`/api/mesas/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + (localStorage.getItem('admin_token') || '')
        },
        body: JSON.stringify({ 
          numero: nomeFinal,
          funcionario_nome: isFunc ? nomeLimpo : undefined,
          is_funcionario: isFunc ? 1 : 0,
          pedido_id: pedido.id
        })
      });

      if (res.ok) {
        mostrarToast(`✅ ${isFunc ? 'Funcionário' : 'Comanda'} renomeado para "${nomeLimpo}"!`);
        
        // Atualiza localmente no objeto do pedido
        pedido.mesa_numero = nomeFinal;
        if (isFunc) pedido.funcionario_nome = nomeLimpo;
        if (pedidoEmOpcoes && pedidoEmOpcoes.id === pedido.id) {
          pedidoEmOpcoes.mesa_numero = nomeFinal;
          if (isFunc) pedidoEmOpcoes.funcionario_nome = nomeLimpo;
        }

        // Atualiza o cabeçalho do modal aberto imediatamente
        aplicarCabecalhoModalOpcoes(pedido);

        // Atualiza os dados em background sem fechar o modal
        if (typeof carregarPedidos === 'function') await carregarPedidos();
        if (typeof carregarMesasLancar === 'function') await carregarMesasLancar();
        if (typeof exibirMesasConfig === 'function') await exibirMesasConfig();
      } else {
        const errData = await res.json().catch(() => ({}));
        mostrarAlerta(errData.error || "Erro ao renomear comanda", "Aviso", "⚠️");
      }
    } catch (err) {
      console.error('Erro ao renomear comanda:', err);
      mostrarAlerta("Erro de conexão ao renomear.", "Erro", "❌");
    }
  }
};

window.editarNomeMesaAguardandoDesdeModal = async function() {
  const m = (typeof _mesaAguardandoAtual !== 'undefined') ? _mesaAguardandoAtual : null;
  if (!m) return;

  if (!isPedidoOuMesaComanda(m)) {
    mostrarToast("Mesas fixas não podem ter sua identificação alterada.", "info");
    return;
  }

  const isFunc = !!m.is_funcionario || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '');
  const nomeAtual = isFunc ? extrairNomeLimpoFuncionario(m) : (m.numero || '');

  const { value: novoNome } = await Swal.fire({
    title: isFunc ? 'Editar Nome do Funcionário' : 'Editar Nome da Comanda',
    text: isFunc ? 'Altere o nome do colaborador:' : 'Altere a identificação desta comanda:',
    input: 'text',
    inputValue: nomeAtual,
    inputPlaceholder: isFunc ? 'Ex: Rike, Lucas...' : 'Ex: Comanda 10, Comanda João...',
    inputAttributes: {
      maxlength: '12',
      autocapitalize: 'words',
      autocorrect: 'off'
    },
    showCancelButton: true,
    confirmButtonText: '💾 Salvar',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#27ae60',
    cancelButtonColor: '#95a5a6',
    didOpen: () => {
      const container = Swal.getContainer();
      if (container) container.style.zIndex = '9999999';
    },
    inputValidator: (value) => {
      if (!value || !value.trim()) return 'O nome não pode ficar vazio!';
      if (value.trim().length > 12) return 'Máximo de 12 caracteres!';
    }
  });

  if (novoNome && novoNome.trim() && novoNome.trim() !== nomeAtual) {
    const nomeLimpo = isFunc ? extrairNomeLimpoFuncionario(novoNome.trim()) : novoNome.trim();
    const nomeFinal = isFunc ? `FUNC: ${nomeLimpo}` : nomeLimpo;
    try {
      const res = await fetch(`/api/mesas/${encodeURIComponent(m.id)}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + (localStorage.getItem('admin_token') || '')
        },
        body: JSON.stringify({ 
          numero: nomeFinal,
          funcionario_nome: isFunc ? nomeLimpo : undefined,
          is_funcionario: isFunc ? 1 : 0
        })
      });

      if (res.ok) {
        mostrarToast(`✅ ${isFunc ? 'Funcionário' : 'Comanda'} renomeado para "${nomeLimpo}"!`);
        m.numero = nomeFinal;
        if (isFunc) m.funcionario_nome = nomeLimpo;

        aplicarCabecalhoModalAguardando(m);

        if (typeof carregarPedidos === 'function') await carregarPedidos();
        if (typeof carregarMesasLancar === 'function') await carregarMesasLancar();
        if (typeof exibirMesasConfig === 'function') await exibirMesasConfig();
      } else {
        const errData = await res.json().catch(() => ({}));
        mostrarAlerta(errData.error || "Erro ao renomear comanda", "Aviso", "⚠️");
      }
    } catch (err) {
      console.error('Erro ao renomear comanda:', err);
      mostrarAlerta("Erro de conexão ao renomear.", "Erro", "❌");
    }
  }
};

async function acaoOpcoesMesa(acao) {
  // Mantido para compatibilidade se houver algum listener direto, mas o abrirModalOpcoes agora é autossuficiente
  fecharModalOpcoes();
}

function alternarSomWhatsApp(checked) {
  localStorage.setItem('admin_som_whatsapp', checked ? 'true' : 'false');
  mostrarToast(checked ? 'Som de novas mensagens ativado!' : 'Som de novas mensagens desativado!', 'info', '💬 Som WhatsApp');
  if (checked) {
    const somTipo = localStorage.getItem('admin_som_whatsapp_tipo') || localStorage.getItem('admin_som_global') || 'campainha_classica';
    if (somTipo !== 'mudo') {
      const audioZap = new Audio(getSoundPath(somTipo));
      audioZap.play().catch(e => console.log('Erro ao tocar som ao ativar WhatsApp:', e.message));
    }
  }
}

function formatarTelefone(tel) {
  if (!tel) return '';
  const limpo = tel.replace(/\D/g, '');
  if (limpo.startsWith('55') && limpo.length >= 12) {
    const ddd = limpo.substring(2, 4);
    const parte1 = limpo.substring(4, limpo.length - 4);
    const parte2 = limpo.substring(limpo.length - 4);
    return `(${ddd}) ${parte1}-${parte2}`;
  }
  return tel;
}

// Escuta mensagens do iframe do WhatsApp para atualizar o contador de não lidas e notificações
window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'whatsapp_unread') {

        const count = parseInt(event.data.count) || 0;
        
        mensagensNaoLidasWhatsapp = count;

        const badge = document.getElementById('badge-whatsapp-contador');
        const icon = document.getElementById('whatsapp-tab-icon');
        
        if (badge) {
            badge.innerText = mensagensNaoLidasWhatsapp;
            if (mensagensNaoLidasWhatsapp > 0) {
                badge.classList.remove('hidden');
                if (icon) icon.classList.add('hidden');
            } else {
                badge.classList.add('hidden');
                if (icon) icon.classList.remove('hidden');
            }
        }
    }

    if (event.data && event.data.type === 'whatsapp_new_activity') {

        
        // Só notifica se a mensagem NÃO for enviada por nós (ou seja, é um cliente enviando)
        if (!event.data.fromMe) {
            // Toca o som de notificação se o toque do WhatsApp estiver ativado
            const somZapAtivo = localStorage.getItem('admin_som_whatsapp') !== 'false';
            if (somZapAtivo) {
                // Toca o som configurado para o WhatsApp
                const somTipo = localStorage.getItem('admin_som_whatsapp_tipo') || localStorage.getItem('admin_som_global') || 'campainha_classica';
                if (somTipo !== 'mudo') {
                    const audioZap = new Audio(getSoundPath(somTipo));
                    audioZap.play().catch(e => console.log('Erro ao tocar som do WhatsApp:', e.message));
                }
            }
            


            // Exibe um Toast na tela do Admin indicando a nova mensagem do WhatsApp
            // Resolução robusta do nome do remetente (oculta o número de telefone para design mais limpo)
            let remetente = event.data.name || event.data.pushName || event.data.pushname || event.data.senderName;
            if (!remetente) remetente = 'Cliente';

            mostrarToast("Nova mensagem whatsapp chegou", 'info', `💬 WhatsApp: ${remetente}`, 6000);
        }
    }

    if (event.data && event.data.type === 'open_image_fullscreen') {
        console.log('🖼️ Solicitada visualização em tela cheia:', event.data.url);
        abrirVisualizadorGlobal(event.data.url);
    }
});

// Funções do Visualizador de Imagem Global
function abrirVisualizadorGlobal(url) {
    const viewer = document.getElementById('global-image-viewer');
    const target = document.getElementById('global-image-target');
    if (viewer && target) {
        target.src = url;
        viewer.style.display = 'flex';
        document.body.classList.add('modal-open');
    }
}

// Função para o Dropdown de Acessos Rápidos
function toggleDropdownAcessos() {
    const dropdown = document.getElementById('dropdown-acessos');
    if (dropdown) {
        dropdown.classList.toggle('show');
    }
}

// Fechar dropdown ao clicar fora
window.addEventListener('click', function(event) {
    if (!event.target.closest('.dropdown-menu-header')) {
        const dropdowns = document.getElementsByClassName("dropdown-content-header");
        for (let i = 0; i < dropdowns.length; i++) {
            const openDropdown = dropdowns[i];
            if (openDropdown.classList.contains('show')) {
                openDropdown.classList.remove('show');
            }
        }
    }
});

function fecharVisualizadorGlobal() {
    const viewer = document.getElementById('global-image-viewer');
    const target = document.getElementById('global-image-target');
    if (viewer && target) {
        viewer.style.display = 'none';
        target.src = '';
        if (abaAtiva !== 'lancar' && abaAtiva !== 'ativos' && abaAtiva !== 'whatsapp') {
            document.body.classList.remove('modal-open');
        }
    }
}

// Controle Independente do Cardápio Digital (Mesas)
async function carregarStatusCardapio() {
  try {
    const res = await fetch('/api/configs/cardapio-status');
    const data = await res.json();
    const check = document.getElementById('check-cardapio');
    if (check) {
      check.checked = data.cardapio_aberto;
    }
  } catch (e) {
    console.error('Erro ao carregar status do cardápio:', e);
  }
}

async function alternarCardapio() {
  const check = document.getElementById('check-cardapio');
  if (!check) return;
  const enabled = check.checked;
  
  try {
    const res = await fetch('/api/configs/cardapio-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    const data = await res.json();
    if (data.success) {
      mostrarToast(`Cardápio Digital (Mesas) ${enabled ? 'Aberto' : 'Fechado'}!`);
    } else {
      check.checked = !enabled; // revert on fail
    }
  } catch (e) {
    console.error('Erro ao alternar cardápio:', e);
    check.checked = !enabled;
  }
}

// Controle de Mesas Compartilhadas (Liberar para Todos os Garçons)
async function carregarStatusMesasCompartilhadas() {
  try {
    const res = await fetch('/api/configs/mesas-compartilhadas-status');
    const data = await res.json();
    const check = document.getElementById('check-mesas-compartilhadas');
    if (check) {
      check.checked = !!data.mesas_compartilhadas;
    }
  } catch (e) {
    console.error('Erro ao carregar status de mesas compartilhadas:', e);
  }
}

async function alternarMesasCompartilhadas() {
  const check = document.getElementById('check-mesas-compartilhadas');
  if (!check) return;
  const enabled = check.checked;
  
  try {
    const res = await fetch('/api/configs/mesas-compartilhadas-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    const data = await res.json();
    if (data.success) {
      mostrarToast(`Mesas ${enabled ? 'Liberadas para Todos os Garçons' : 'Bloqueadas por Garçom da Fila'}!`);
    } else {
      check.checked = !enabled; // reverte em caso de falha
    }
  } catch (e) {
    console.error('Erro ao alternar mesas compartilhadas:', e);
    check.checked = !enabled;
  }
}

// Controle Independente do Delivery
async function carregarStatusDelivery() {
  try {
    const res = await fetch('/api/configs/delivery-status');
    const data = await res.json();
    const check = document.getElementById('check-delivery');
    if (check) {
      check.checked = data.delivery_aberto;
      atualizarIconeDelivery(data.delivery_aberto);
    }
  } catch (e) {
    console.error('Erro ao carregar status delivery:', e);
  }
}

async function alternarDelivery() {
  const check = document.getElementById('check-delivery');
  if (!check) return;
  const enabled = check.checked;
  
  try {
    const res = await fetch('/api/configs/delivery-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    const data = await res.json();
    if (data.success) {
      atualizarIconeDelivery(enabled);
    } else {
      check.checked = !enabled;
    }
  } catch (e) {
    console.error('Erro ao alternar delivery:', e);
    check.checked = !enabled;
  }
}

async function ativarDeliveryDireto() {
  try {
    const res = await fetch('/api/configs/delivery-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true })
    });
    const data = await res.json();
    if (data.success) {
      const check = document.getElementById('check-delivery');
      if (check) check.checked = true;
      atualizarIconeDelivery(true);
      mostrarToast("🛵 Delivery ATIVADO", 'sucesso');
      return true;
    }
  } catch (e) {
    console.error('Erro ao ativar delivery direto:', e);
  }
  return false;
}

function atualizarIconeDelivery(enabled) {
  const label = document.getElementById('label-delivery');
  if (label) {
    label.style.color = enabled ? '#2ecc71' : '#e74c3c';
  }
}

// --- CENTRAL DE NOTIFICAÇÕES (NOTIFICAÇÃO GERAL NO CABEÇALHO) ---
let notificacoesGerais = [];

function toggleDropdownNotificacoes() {
  const dropdown = document.getElementById('dropdown-notificacoes');
  if (!dropdown) return;
  const isVisible = dropdown.style.display === 'flex';
  
  // Fecha o dropdown de acessos se estiver aberto
  const acessos = document.getElementById('dropdown-acessos');
  if (acessos) acessos.classList.remove('show');

  if (isVisible) {
    dropdown.style.display = 'none';
  } else {
    dropdown.style.display = 'flex';
    // Ao abrir, marcamos as visíveis como lidas
    notificacoesGerais.forEach(n => n.lida = true);
    atualizarBadgeNotificacoes();
    salvarNotificacoes();
    renderizarNotificacoes();
  }
}

function adicionarNotificacao(titulo, descricao, icone = '🔔') {
  // Deduplicação: Se uma notificação com o mesmo conteúdo ou do mesmo pedido foi gravada nos últimos 7 segundos, ignora
  const now = Date.now();
  if (Array.isArray(notificacoesGerais) && notificacoesGerais.length > 0) {
    const duvidosa = notificacoesGerais.slice(0, 8).find(n => {
      const timeDiff = now - new Date(n.data).getTime();
      if (timeDiff >= 7000) return false;
      const descLimpa1 = (n.descricao || '').replace(/[\s\r\n]+/g, ' ').trim();
      const descLimpa2 = (descricao || '').replace(/[\s\r\n]+/g, ' ').trim();
      if (descLimpa1 === descLimpa2) return true;
      if (n.titulo === titulo && descLimpa1.includes(descLimpa2)) return true;

      // Deduplica se for o mesmo número de pedido (#1234) com evento de itens adicionados ou atualizados
      const id1 = (descLimpa1.match(/#(\d+)/) || [])[1];
      const id2 = (descLimpa2.match(/#(\d+)/) || [])[1];
      if (id1 && id2 && id1 === id2) {
        const isItem1 = (n.titulo || '').includes('ADICIONADO') || (n.titulo || '').includes('ATUALIZADO');
        const isItem2 = (titulo || '').includes('ADICIONADO') || (titulo || '').includes('ATUALIZADO');
        if (isItem1 && isItem2) return true;
      }
      return false;
    });
    if (duvidosa) {
      console.log(`⚡ [Deduplicador Sino] Notificação duplicada ignorada: ${titulo} - ${descricao}`);
      return;
    }
  }

  const dropdownNotif = document.getElementById('dropdown-notificacoes');
  const isSinoAberto = dropdownNotif && (dropdownNotif.style.display === 'flex' || dropdownNotif.style.display === 'block');

  const nova = {
    id: Date.now() + Math.random(),
    titulo,
    descricao,
    icone,
    data: new Date().toISOString(),
    lida: Boolean(isSinoAberto)
  };

  notificacoesGerais.unshift(nova);
  // Limite de 40 notificações para não pesar o storage
  if (notificacoesGerais.length > 40) notificacoesGerais.pop();

  salvarNotificacoes();
  renderizarNotificacoes();
  atualizarBadgeNotificacoes();
}

function renderizarNotificacoes() {
  const lista = document.getElementById('notificacoes-lista');
  if (!lista) return;

  if (notificacoesGerais.length === 0) {
    lista.innerHTML = `
      <div style="padding: 40px 20px; text-align: center; color: #94a3b8; font-size: 0.85rem;">
        <i class="fa-solid fa-circle-check" style="display: block; font-size: 2.5rem; margin-bottom: 12px; opacity: 0.2;"></i>
        Tudo em dia por aqui!
      </div>`;
    return;
  }

  lista.innerHTML = notificacoesGerais.map(n => {
    const dataObj = new Date(n.data);
    const hora = dataObj.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    
    return `
      <div class="notificacao-item ${n.lida ? '' : 'nao-lida'}" onclick="marcarNotificacaoComoLida(${n.id})">
        <div class="notificacao-icon">${n.icone}</div>
        <div class="notificacao-content">
          <strong class="notificacao-title">${n.titulo}</strong>
          <div class="notificacao-desc" style="white-space: pre-line;">${n.descricao}</div>
          <span class="notificacao-time">🕒 ${hora}</span>
        </div>
      </div>
    `;
  }).join('');
}

function atualizarBadgeNotificacoes() {
  const naoLidas = Array.isArray(notificacoesGerais) ? notificacoesGerais.filter(n => !n.lida).length : 0;
  if (!intervalPiscaTitulo) {
    document.title = obterTituloNotificacaoAdmin(naoLidas);
  }

  const badge = document.getElementById('notificacoes-badge');
  if (!badge) return;

  const changeFavicon = (src) => {
    let link = document.getElementById('dynamic-favicon');
    if (link) document.head.removeChild(link);
    link = document.createElement('link');
    link.id = 'dynamic-favicon';
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    link.href = src;
    document.head.appendChild(link);
  };

  if (naoLidas > 0) {
    badge.innerText = naoLidas > 99 ? '99+' : naoLidas;
    badge.classList.remove('hidden');
    
    const numTxt = naoLidas > 9 ? '9+' : naoLidas;
    // Bolinha vermelha centralizada no ícone
    const svgAlert = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="#2c3e50"/><path d="M20 70 L80 70 Q80 30 50 30 Q20 30 20 70 Z" fill="#27ae60"/><rect x="18" y="70" width="64" height="5" rx="2" fill="#ecf0f1"/><circle cx="50" cy="50" r="45" fill="#e74c3c"/><text x="50" y="67" font-family="Arial" font-size="50" font-weight="bold" fill="white" text-anchor="middle">${numTxt}</text></svg>`;
    changeFavicon("data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svgAlert))));
  } else {
    badge.classList.add('hidden');
    changeFavicon("favicon.svg");
  }
}

function limparNotificacoes() {
  notificacoesGerais = [];
  salvarNotificacoes();
  renderizarNotificacoes();
  atualizarBadgeNotificacoes();
}

function marcarNotificacaoComoLida(id) {
  const n = notificacoesGerais.find(item => item.id === id);
  if (n) n.lida = true;
  salvarNotificacoes();
  renderizarNotificacoes();
  atualizarBadgeNotificacoes();
}

function salvarNotificacoes() {
  localStorage.setItem('admin_notificacoes_v1', JSON.stringify(notificacoesGerais));
}

function carregarNotificacoes() {
  try {
    const salvas = localStorage.getItem('admin_notificacoes_v1');
    if (salvas) {
      notificacoesGerais = JSON.parse(salvas);
      renderizarNotificacoes();
      atualizarBadgeNotificacoes();
    }
  } catch(e) { console.error('Erro ao carregar notificações:', e); }
}

// Fecha dropdown ao clicar fora
document.addEventListener('click', (e) => {
  const container = document.getElementById('notificacoes-container');
  const dropdown = document.getElementById('dropdown-notificacoes');
  if (container && !container.contains(e.target) && dropdown) {
    dropdown.style.display = 'none';
  }
});
// ==========================================
// TEXTOS DO ROBO
// ==========================================
const defaultsBot = {
    welcome: "Olá {nome}! 👋 Seja muito bem-vindo ao *GuGA Bebidas*! 🍻\n\nComo podemos deixar o seu dia melhor hoje?\n\n1️⃣ - Ver nosso Cardápio 📋\n2️⃣ - Fazer um Pedido agora 🛵\n3️⃣ - Ver Promoções do Dia 🤑\n4️⃣ - Endereço e Horários 📍\n5️⃣ - Falar com um Atendente 👨‍💻\n\n_Basta digitar o número da opção desejada._",
    delivery: "Olá {nome}! 👋\n\nIdentificamos que você tem um pedido ativo conosco! 🛵🍔\n\nComo posso te ajudar agora?\n\n1️⃣ - Ver Status Atual 🕒\n2️⃣ - Falar com Atendente 👨‍💻",
    delivery_opt1: "🚚 *ACOMPANHAMENTO DO PEDIDO #{pId}*\n\nOlá {nome}, identificamos o seu pedido em nosso sistema! 🔍\n\n📌 *Status Atual:* *{status}*\n\n💡 *Dica:* Fique tranquilo(a), te avisaremos assim que ele sair para entrega! 🛵💨",
    delivery_opt2: "👨‍💻 *ATENDIMENTO HUMANO*\n\nEntendido! Já acionei nossa equipe. Um de nossos atendentes falará com você em instantes para tirar suas dúvidas ou resolver qualquer problema. 💬\n\n⏳ *Tempo médio de espera:* 2 a 5 minutos.\n\n_Por favor, aguarde um momento..._",
    menu1: "📋 *NOSSO CARDÁPIO DIGITAL*\n\nExplore todas as nossas bebidas e delícias diretamente pelo link abaixo:\n🔗 https://garconnexpress.vercel.app/delivery\n\n_Dê uma olhadinha e escolha o seu preferido!_ 😋",
    menu2: "🛵 *FAZER UM PEDIDO AGORA*\n\nJá escolheu? Então não perca tempo! Peça agora pelo nosso sistema de Delivery:\n🔗 https://garconnexpress.vercel.app/delivery\n\n💡 *Dica:* Seus dados ficam salvos para o próximo pedido ser ainda mais rápido!",
    menu3: "No momento não temos promoções ativas, mas nossos preços continuam os melhores da região! 😉\n\nConfira tudo aqui: https://garconnexpress.vercel.app/delivery",
    menu4: "📍 *ONDE ESTAMOS E QUANDO ABRIMOS*\n\n🏢 *Endereço:* Rua Demócrito Gracindo, 132 - Ponta Grossa\n\n🕒 *Horário de Funcionamento:*\nTerça a Domingo: das 18h às 02h\n\n_Venha nos visitar ou peça no conforto do seu sofá!_ 🛵🍻",
    menu5: "👨‍💻 *ATENDIMENTO HUMANO*\n\nEntendi! Já avisei a nossa equipe. Um de nossos atendentes falará com você em instantes.\n\n_Por favor, aguarde um momento..._",
    store_closed: "Olá {nome}! No momento estamos *FECHADOS* 🌙\n\n⏰ *Horário de Funcionamento:*\nTerça a Domingo: das 18h às 02h\n\n🏠 *Endereço:* Rua Demócrito Gracindo, 132 - Ponta Grossa\n\n_Aguardamos seu pedido em breve!_ 🛵"
};

// Estado dos menus dinâmicos
let customMenusMain = [];
let customMenusDelivery = [];

function renderCustomMenus() {
  const renderList = (list, containerId, type) => {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';
    
    if (list.length === 0) {
      container.innerHTML = `<div style="font-size:0.85rem; color:#94a3b8; font-style:italic;">Nenhuma opção dinâmica cadastrada.</div>`;
      return;
    }
    
    list.forEach((item, index) => {
      const row = document.createElement('div');
      row.style.cssText = "display: flex; gap: 15px; align-items: flex-start; background: #ffffff; padding: 15px; border: 1px solid #e2e8f0; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.02); margin-bottom: 10px; transition: border-color 0.2s;";
      row.onmouseover = () => row.style.borderColor = '#94a3b8';
      row.onmouseout = () => row.style.borderColor = '#e2e8f0';
      
      row.innerHTML = `
        <div style="flex: 0 0 70px;">
          <label style="font-size:0.75rem; font-weight: 600; color:#475569; margin-bottom: 5px; display: block;">Opção (Nº)</label>
          <input type="text" value="${item.option || ''}" onchange="updateCustomMenu('${type}', ${index}, 'option', this.value)" style="width:100%; padding:10px; border:1px solid #cbd5e1; border-radius:6px; text-align:center; font-weight:bold; font-size: 1rem; color: #0f172a; box-shadow: inset 0 1px 2px rgba(0,0,0,0.02);">
        </div>
        <div style="flex: 1;">
          <label style="font-size:0.75rem; font-weight: 600; color:#475569; margin-bottom: 5px; display: block;">Título no Menu</label>
          <input type="text" value="${item.title || ''}" onchange="updateCustomMenu('${type}', ${index}, 'title', this.value)" placeholder="Ex: Promoções do Dia" style="width:100%; padding:10px; border:1px solid #cbd5e1; border-radius:6px; font-size: 0.95rem; color: #0f172a; box-shadow: inset 0 1px 2px rgba(0,0,0,0.02);">
        </div>
        <div style="flex: 2;">
          <label style="font-size:0.75rem; font-weight: 600; color:#475569; margin-bottom: 5px; display: block;">Mensagem de Resposta do Robô</label>
          <textarea rows="3" onchange="updateCustomMenu('${type}', ${index}, 'response', this.value)" placeholder="Digite a resposta que o robô deve enviar quando o cliente escolher esta opção..." style="width:100%; padding:10px 12px; border:1px solid #cbd5e1; border-radius:6px; font-family: inherit; font-size: 0.95rem; line-height: 1.4; color: #0f172a; resize: vertical; min-height: 80px; box-shadow: inset 0 1px 2px rgba(0,0,0,0.02);">${item.response || ''}</textarea>
        </div>
        <div style="flex: 0 0 45px; display: flex; align-items: center; justify-content: center; padding-top: 25px;">
          <button onclick="removeCustomMenu('${type}', ${index})" style="background: #fee2e2; color: #ef4444; border: 1px solid #fecaca; width: 36px; height: 36px; border-radius: 6px; cursor: pointer; transition: 0.2s; display: flex; align-items: center; justify-content: center;" onmouseover="this.style.background='#fecaca'" onmouseout="this.style.background='#fee2e2'" title="Remover Opção"><i class="fa-solid fa-trash-can" style="font-size: 1.1rem;"></i></button>
        </div>
      `;
      container.appendChild(row);
    });
  };

  renderList(customMenusMain, 'custom-menus-main-container', 'main');
  renderList(customMenusDelivery, 'custom-menus-delivery-container', 'delivery');
}

window.addCustomMenu = function(type) {
  const newItem = { option: '', title: '', response: '' };
  if (type === 'main') {
    customMenusMain.push(newItem);
  } else {
    customMenusDelivery.push(newItem);
  }
  renderCustomMenus();
  atualizarEstadoBtnTextosBot();
};

window.removeCustomMenu = async function(type, index) {
  if (await mostrarConfirmacao('Tem certeza que deseja excluir permanentemente esta opção extra do menu?', 'Excluir Opção', 'Sim, Excluir', 'Cancelar', '🗑️')) {
    if (type === 'main') {
      customMenusMain.splice(index, 1);
    } else {
      customMenusDelivery.splice(index, 1);
    }
    renderCustomMenus();
    atualizarEstadoBtnTextosBot();
  }
};

window.updateCustomMenu = function(type, index, field, value) {
  if (type === 'main') {
    customMenusMain[index][field] = value;
  } else {
    customMenusDelivery[index][field] = value;
  }
};

// ─── SNAPSHOT: ROBÔ ZAP (NÚMERO) ────────────────────────────────────────────
let snapshotNumeroBotOriginal = '';

function coletarEstadoNumeroBot() {
  const el = document.getElementById('config-bot-numero');
  return el ? el.value.trim() : '';
}

function atualizarEstadoBtnNumeroBot() {
  const mudou = coletarEstadoNumeroBot() !== snapshotNumeroBotOriginal;
  setBtnState('btn-salvar-numero-bot', mudou, '#25d366', '💾 SALVAR NÚMERO', '💾 SALVAR NÚMERO');
}

// ─── SNAPSHOT: TEXTOS DO ROBÔ ────────────────────────────────────────────────
let snapshotTextosBotOriginal = '';

function coletarEstadoTextosBot() {
  const ids = ['bot-txt-welcome','bot-txt-delivery','bot-txt-delivery-opt1',
                'bot-txt-delivery-opt2','bot-txt-menu1','bot-txt-menu2',
                'bot-txt-menu3','bot-txt-menu4','bot-txt-menu5','bot-txt-store-closed'];
  const valores = ids.map(id => { const el = document.getElementById(id); return el ? el.value : ''; });
  return JSON.stringify({ valores, main: customMenusMain, delivery: customMenusDelivery });
}

function atualizarEstadoBtnTextosBot() {
  const mudou = coletarEstadoTextosBot() !== snapshotTextosBotOriginal;
  setBtnState('btn-salvar-textos-bot', mudou, '#25d366', '💾 SALVAR TEXTOS', '💾 SALVAR TEXTOS');
}

async function carregarTextosBot() {
  try {
    const res = await fetch('/api/bot-responses');
    let data = {};
    if (res.ok) {
      data = await res.json();
    }
    
    if (document.getElementById('bot-txt-welcome')) {
      document.getElementById('bot-txt-welcome').value = data.welcome || defaultsBot.welcome;
      document.getElementById('bot-txt-delivery').value = data.delivery || defaultsBot.delivery;
      document.getElementById('bot-txt-delivery-opt1').value = data.delivery_opt1 || defaultsBot.delivery_opt1;
      document.getElementById('bot-txt-delivery-opt2').value = data.delivery_opt2 || defaultsBot.delivery_opt2;
      document.getElementById('bot-txt-menu1').value = data.menu1 || defaultsBot.menu1;
      document.getElementById('bot-txt-menu2').value = data.menu2 || defaultsBot.menu2;
      document.getElementById('bot-txt-menu3').value = data.menu3 || defaultsBot.menu3;
      document.getElementById('bot-txt-menu4').value = data.menu4 || defaultsBot.menu4;
      document.getElementById('bot-txt-menu5').value = data.menu5 || defaultsBot.menu5;
      document.getElementById('bot-txt-store-closed').value = data.store_closed || defaultsBot.store_closed;
      
      customMenusMain = data.customMenusMain || [];
      customMenusDelivery = data.customMenusDelivery || [];
      renderCustomMenus();

      // Snapshot após popular todos os campos
      snapshotTextosBotOriginal = coletarEstadoTextosBot();
      atualizarEstadoBtnTextosBot();

      // Listener de mudanças no container (event delegation)
      const container = document.getElementById('config-sub-bottexts');
      if (container && !container._textosBotListenerAdded) {
        container._textosBotListenerAdded = true;
        container.addEventListener('input', atualizarEstadoBtnTextosBot);
        container.addEventListener('change', atualizarEstadoBtnTextosBot);
      }
    }
  } catch (e) {
    console.error('Erro ao carregar textos do bot:', e);
  }
}


async function salvarTextosBot() {
  const atual = coletarEstadoTextosBot();
  if (atual === snapshotTextosBotOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  setBtnState('btn-salvar-textos-bot', false, '#25d366', '⏳ SALVANDO...', '⏳ SALVANDO...');
  const responses = {
    welcome: document.getElementById('bot-txt-welcome').value,
    delivery: document.getElementById('bot-txt-delivery').value,
    delivery_opt1: document.getElementById('bot-txt-delivery-opt1').value,
    delivery_opt2: document.getElementById('bot-txt-delivery-opt2').value,
    menu1: document.getElementById('bot-txt-menu1').value,
    menu2: document.getElementById('bot-txt-menu2').value,
    menu3: document.getElementById('bot-txt-menu3').value,
    menu4: document.getElementById('bot-txt-menu4').value,
    menu5: document.getElementById('bot-txt-menu5').value,
    store_closed: document.getElementById('bot-txt-store-closed').value,
    customMenusMain: customMenusMain,
    customMenusDelivery: customMenusDelivery
  };

  try {
    const res = await fetch('/api/bot-responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ responses })
    });
    const data = await res.json();
    if (data.success) {
      snapshotTextosBotOriginal = coletarEstadoTextosBot();
      mostrarToast('Textos do robô atualizados com sucesso!', 'sucesso');
    } else {
      mostrarToast('Erro ao atualizar textos do robô', 'erro');
    }
  } catch (e) {
    console.error('Erro ao salvar textos do bot:', e);
    mostrarToast('Erro de conexão ao salvar textos', 'erro');
  } finally {
    atualizarEstadoBtnTextosBot();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  carregarTextosBot();
});

async function salvarNumeroBotZap() {
  const numInput = document.getElementById('config-bot-numero');
  if (!numInput) return;
  const number = numInput.value.trim();
  const atual = number;
  if (atual === snapshotNumeroBotOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  setBtnState('btn-salvar-numero-bot', false, '#25d366', '⏳ SALVANDO...', '⏳ SALVANDO...');
  try {
    const res = await fetch('/api/whatsapp-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number })
    });
    const data = await res.json();
    if (data.success) {
      snapshotNumeroBotOriginal = number;
      mostrarToast('Número do robô atualizado com sucesso!', 'sucesso');
      if (typeof carregarStatusWhatsApp === 'function') carregarStatusWhatsApp();
    } else {
      mostrarToast('Erro ao atualizar número', 'erro');
    }
  } catch (e) {
    console.error('Erro ao salvar número do robô:', e);
    mostrarToast('Erro ao salvar número', 'erro');
  } finally {
    atualizarEstadoBtnNumeroBot();
  }
}

// --- AGENDAMENTO DO CARDÁPIO DIGITAL ---
function toggleAutoCardapioCampos() {
    const isAuto = document.getElementById('check-auto-cardapio').checked;
    document.getElementById('campos-agendamento-cardapio').style.display = isAuto ? 'block' : 'none';
}

function abrirModalAgendamentoCardapio() {
    fetch('/api/configs/cardapio-horarios')
        .then(res => res.json())
        .then(data => {
            document.getElementById('check-auto-cardapio').checked = data.cardapio_auto || false;
            document.getElementById('cardapio-hora-abrir').value = data.hora_abrir || '';
            document.getElementById('cardapio-hora-fechar').value = data.hora_fechar || '';
            toggleAutoCardapioCampos();
            document.getElementById('modal-agendamento-cardapio').style.display = 'flex';
        })
        .catch(e => {
            console.error('Erro ao carregar agendamento:', e);
            mostrarToast('Erro ao carregar agendamento', 'erro');
        });
}

function fecharModalAgendamentoCardapio() {
    document.getElementById('modal-agendamento-cardapio').style.display = 'none';
}

function salvarAgendamentoCardapio() {
    const auto = document.getElementById('check-auto-cardapio').checked;
    const hora_abrir = document.getElementById('cardapio-hora-abrir').value;
    const hora_fechar = document.getElementById('cardapio-hora-fechar').value;

    if (auto && (!hora_abrir || !hora_fechar)) {
        return Swal.fire('Aviso', 'Preencha o horário de abertura e fechamento para ativar a automação.', 'warning');
    }

    fetch('/api/configs/cardapio-horarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto, hora_abrir, hora_fechar })
    })
    .then(res => res.json())
    .then(data => {
        if(data.success) {
            mostrarToast('Agendamento salvo com sucesso!', 'sucesso');
            fecharModalAgendamentoCardapio();
            setTimeout(carregarStatusCardapio, 1000);
        } else {
            mostrarToast(data.error || 'Erro ao salvar', 'erro');
        }
    })
    .catch(e => {
        console.error('Erro ao salvar agendamento:', e);
        mostrarToast('Erro ao salvar agendamento', 'erro');
    });
}

async function liberarMesaSemPedido(mesaId, mesaNumero) {
  const confirmado = await mostrarConfirmacao(
    `Deseja realmente cancelar o código da Mesa ${mesaNumero}? O acesso do cliente será encerrado.`,
    "Cancelar Código",
    "Sim, Cancelar",
    "Voltar",
    "⚠️"
  );
  
  if (!confirmado) return;
  
  try {
    window.ultimaMesaLiberadaPeloAdmin = mesaId;
    setTimeout(() => {
      if (String(window.ultimaMesaLiberadaPeloAdmin) === String(mesaId)) {
        window.ultimaMesaLiberadaPeloAdmin = null;
      }
    }, 7000);
    const res = await fetch(`/api/mesas/${mesaId}/liberar`, { method: 'PUT' });
    if (res.ok) {
      mostrarToast(`🚫 Código da Mesa ${mesaNumero} cancelado!`);
      carregarPedidos(); // Recarrega o painel
    } else {
      const err = await res.json();
      await mostrarAlerta("Erro ao cancelar código: " + err.error, "Erro", "❌");
    }
  } catch (error) {
    await mostrarAlerta("Erro de conexão", "Erro", "❌");
  }
}

// --- MODAL: MESA AGUARDANDO CLIENTE ---
let _mesaAguardandoAtual = null;

function abrirModalMesaAguardando(mesaId) {
  const m = (mesasPainel || []).find(x => x.id == mesaId);
  if (!m) return;

  _mesaAguardandoAtual = m;
  window.mesaAguardandoIdAtual = mesaId;

  const minutosEspera = m.codigo_criado_at ? calcularMinutos(m.codigo_criado_at) : 0;
  aplicarCabecalhoModalAguardando(m);
  document.getElementById('mma-codigo').innerText = m.codigo_acesso || '----';
  document.getElementById('mma-tempo').innerText = `${minutosEspera} min`;
  document.getElementById('mma-garcom').innerText = m.garcom_id || 'Autônomo';

  document.getElementById('modal-mesa-aguardando').style.display = 'flex';
}

function renderDestinationsBadges(destInput) {
  if (!destInput) destInput = 'todos';
  let list = [];
  if (Array.isArray(destInput)) {
    list = destInput;
  } else if (typeof destInput === 'string') {
    list = destInput.split(',').map(s => s.trim());
  }
  
  return list.map(d => {
    const badge = FCM_DEST_BADGES[d] || FCM_DEST_BADGES.todos;
    return `<span style="font-size: 0.75rem; background: ${badge.color}22; color: ${badge.color}; padding: 2px 8px; border-radius: 20px; font-weight: 600; white-space: nowrap;">${badge.emoji} ${badge.label}</span>`;
  }).join(' ');
}

function renderizarEventosSistema(eventos) {
  const container = document.getElementById('fcm-eventos-sistema');
  if (!container || !Array.isArray(eventos) || !eventos.length) return;
  
  container.innerHTML = eventos.map(ev => {
    const destBadgesHtml = renderDestinationsBadges(ev.destinatario);
    const varsHtml = (ev.variaveis || []).map(v => `<code style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-size:0.75rem;color:#6366f1;">{${v}}</code>`).join(' ');
    const tituloVal = (ev.titulo || ev.tituloPadrao || '').replace(/"/g, '&quot;');
    const corpoVal = (ev.corpo || ev.corpoPadrao || '').replace(/"/g, '&quot;');
    return `
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 15px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; flex-wrap: wrap; gap: 8px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-weight: 700; color: #1e293b; font-size: 0.9rem;">${ev.tituloPadrao.split(' ')[0]} ${ev.evento.replace(/-/g, ' ').toUpperCase()}</span>
            <div style="display: flex; gap: 4px; flex-wrap: wrap;">${destBadgesHtml}</div>
          </div>
          <div style="display: flex; gap: 10px; align-items: center;">
            <label style="display: flex; align-items: center; gap: 4px; font-size: 0.75rem; font-weight: 600; cursor: pointer; color: ${ev.som !== false ? '#f59e0b' : '#94a3b8'};">
              <input type="checkbox" id="fcm-sys-sound-${ev.evento}" ${ev.som !== false ? 'checked' : ''} onchange="this.parentElement.style.color = this.checked ? '#f59e0b' : '#94a3b8'; this.nextElementSibling.innerText = this.checked ? '🔊 Som' : '🔇 Mudo';" style="accent-color: #f59e0b; cursor: pointer; width: 14px; height: 14px; margin: 0;">
              <span>${ev.som !== false ? '🔊 Som' : '🔇 Mudo'}</span>
            </label>
          </div>
        </div>
        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 8px;">
          <div style="flex: 1; min-width: 180px;">
            <label style="font-size: 0.75rem; font-weight: 600; color: #64748b; display: block; margin-bottom: 3px;">Título</label>
            <input type="text" id="fcm-sys-title-${ev.evento}" value="${tituloVal}" placeholder="${ev.tituloPadrao}" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.85rem;">
          </div>
          <div style="flex: 2; min-width: 220px;">
            <label style="font-size: 0.75rem; font-weight: 600; color: #64748b; display: block; margin-bottom: 3px;">Mensagem</label>
            <input type="text" id="fcm-sys-body-${ev.evento}" value="${corpoVal}" placeholder="${ev.corpoPadrao}" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.85rem;">
          </div>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div style="font-size: 0.75rem; color: #94a3b8;">Variáveis: ${varsHtml || '<span style="opacity:0.5">nenhuma</span>'}</div>
          <div style="display: flex; gap: 8px;">
            <button onclick="testarFCMSistema('${ev.evento}', '${ev.destinatario || 'todos'}')" style="padding: 5px 12px; background: #10b981; border: none; border-radius: 6px; color: white; font-size: 0.75rem; font-weight: 600; cursor: pointer;">🚀 Testar</button>
            <button onclick="restaurarPadraoFCM('${ev.evento}')" style="padding: 5px 12px; background: #e2e8f0; border: none; border-radius: 6px; color: #64748b; font-size: 0.75rem; font-weight: 600; cursor: pointer;">↺ Padrão</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderizarTemplatesToasts() {
  const container = document.getElementById('toast-templates-lista');
  if (!container) return;
  
  container.innerHTML = _toastTemplates.map(t => {
    const varsHtml = (t.variaveis || []).map(v => `<code style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-size:0.75rem;color:#10b981;font-weight:bold;">{${v}}</code>`).join(' ');
    const destBadgesHtml = renderDestinationsBadges(t.destinatario);
    
    const somAtivo = t.som !== false;
    return `
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 15px; transition: all 0.2s;" onmouseover="this.style.borderColor='#10b981';this.style.boxShadow='0 2px 8px rgba(16,185,129,0.15)'" onmouseout="this.style.borderColor='#e2e8f0';this.style.boxShadow=''">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; flex-wrap: wrap; gap: 8px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-weight: 700; color: #1e293b; font-size: 0.9rem;">${t.label}</span>
            <div style="display: flex; gap: 4px; flex-wrap: wrap;">${destBadgesHtml}</div>
          </div>
          <div style="display: flex; gap: 12px; align-items: center;">
            <label style="display: flex; align-items: center; gap: 5px; font-size: 0.78rem; font-weight: 600; cursor: pointer; color: ${somAtivo ? '#f59e0b' : '#94a3b8'};" title="Tocar som ao exibir este alerta">
              <input type="checkbox" id="toast-sound-${t.evento}" ${somAtivo ? 'checked' : ''} onchange="atualizarSomCardToast('${t.evento}', this.checked)" style="accent-color: #f59e0b; cursor: pointer; width: 14px; height: 14px;">
              <span id="toast-sound-label-${t.evento}">${somAtivo ? '🔊 Som' : '🔇 Mudo'}</span>
            </label>
            <label style="display: flex; align-items: center; gap: 5px; font-size: 0.78rem; font-weight: 600; cursor: pointer; color: ${t.ativo ? '#10b981' : '#64748b'};">
              <input type="checkbox" id="toast-active-${t.evento}" ${t.ativo ? 'checked' : ''} onchange="atualizarStatusCardToast('${t.evento}', this.checked)" style="accent-color: #10b981; cursor: pointer; width: 14px; height: 14px;">
              <span>${t.ativo ? '🟢 Ativo' : '🔴 Inativo'}</span>
            </label>
          </div>
        </div>
        <div style="margin-bottom: 8px;">
          <label style="font-size: 0.75rem; font-weight: 600; color: #64748b; display: block; margin-bottom: 3px;">Mensagem do Balão</label>
          <input type="text" id="toast-text-${t.evento}" value="${(t.texto || t.textoPadrao || '').replace(/"/g, '&quot;')}" placeholder="${t.textoPadrao}" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.85rem; background: white;">
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div style="font-size: 0.72rem; color: #94a3b8;">Variáveis: ${varsHtml || '<span style="opacity:0.5">nenhuma</span>'}</div>
          <div style="display: flex; gap: 8px;">
            <button onclick="testarLocalToast('${t.evento}')" style="padding: 5px 12px; background: #10b981; border: none; border-radius: 6px; color: white; font-size: 0.75rem; font-weight: 600; cursor: pointer; transition: all 0.2s;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform=''">💬 Testar</button>
            <button onclick="restaurarPadraoToast('${t.evento}')" style="padding: 5px 12px; background: #e2e8f0; border: none; border-radius: 6px; color: #64748b; font-size: 0.75rem; font-weight: 600; cursor: pointer; transition: all 0.2s;" onmouseover="this.style.background='#cbd5e1'" onmouseout="this.style.background='#e2e8f0'">↺ Padrão</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function fecharModalMesaAguardando() {
  document.getElementById('modal-mesa-aguardando').style.display = 'none';
  _mesaAguardandoAtual = null;
  window.mesaAguardandoIdAtual = null;
}

async function liberarMesaSemPedidoFromModal() {
  if (!_mesaAguardandoAtual) return;
  const { id, numero } = _mesaAguardandoAtual;
  fecharModalMesaAguardando();
  await liberarMesaSemPedido(id, numero);
}

function fecharPreviaCupom() {
  document.getElementById('modal-previa-cupom').style.display = 'none';
}

// ─── LÓGICA DO PAINEL FCM (SEGURO E BLINDADO) ───────────────────────────────────

// ─── SNAPSHOT: PUSH FCM ──────────────────────────────────────────────────────
let snapshotFCMSistemaOriginal = '';

function coletarEstadoFCMSistema() {
  const inputs = document.querySelectorAll('[id^="fcm-sys-title-"]');
  const estado = [];
  inputs.forEach(input => {
    const ev = input.id.replace('fcm-sys-title-', '');
    const somEl = document.getElementById(`fcm-sys-sound-${ev}`);
    estado.push({
      evento: ev,
      titulo: input.value,
      corpo: (document.getElementById(`fcm-sys-body-${ev}`) || {}).value || '',
      som: somEl ? somEl.checked : true
    });
  });
  return JSON.stringify(estado);
}

function atualizarEstadoBtnTemplatesFCM() {
  const mudou = coletarEstadoFCMSistema() !== snapshotFCMSistemaOriginal;
  setBtnState('btn-salvar-templates-fcm', mudou, '#6366f1', '💾 SALVAR EVENTOS DO SISTEMA', '💾 SALVAR EVENTOS DO SISTEMA');
}

let _fcmCustomEventos = [];
const FCM_DEST_BADGES = {
  garcom: { label: 'Garçom', color: '#10b981', emoji: '🤵' },
  cozinha: { label: 'Cozinha', color: '#f59e0b', emoji: '👨‍🍳' },
  motoboy: { label: 'Motoboy', color: '#3b82f6', emoji: '🛵' },
  churrasqueiro: { label: 'Churrasqueiro', color: '#e67e22', emoji: '🔥' },
  todos: { label: 'Todos', color: '#8b5cf6', emoji: '📢' }
};

async function carregarNotificacoesFCM() {
  const containerSys = document.getElementById('fcm-eventos-sistema');
  const containerCustom = document.getElementById('fcm-eventos-custom');
  const alertBox = document.getElementById('fcm-alerta-erro');
  
  alertBox.style.display = 'none';
  containerSys.innerHTML = '<p style="text-align: center; color: #94a3b8; padding: 20px;"><i class="fa-solid fa-spinner fa-spin"></i> Carregando eventos...</p>';
  containerCustom.innerHTML = '<p style="text-align: center; color: #94a3b8; padding: 20px;"><i class="fa-solid fa-spinner fa-spin"></i> Carregando customizados...</p>';

  try {
    const ts = new Date().getTime();
    const token = localStorage.getItem('admin_token');
    if (!token) throw new Error('Token de administrador ausente! Recarregue a página.');

    const res = await fetch(`/api/fcm-config/listar?t=${ts}`, { 
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      throw new Error(`Erro na rede (Vercel): Status ${res.status}`);
    }

    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || 'Erro desconhecido retornado pelo servidor');
    }

    renderizarEventosSistema(data.sistema);
    _fcmCustomEventos = data.customizados || [];
    renderizarEventosCustom(_fcmCustomEventos);

    // Snapshot após renderizar os eventos do sistema
    snapshotFCMSistemaOriginal = coletarEstadoFCMSistema();
    atualizarEstadoBtnTemplatesFCM();

    // Listener de mudanças no container (event delegation)
    const ctrFCM = document.getElementById('fcm-eventos-sistema');
    if (ctrFCM && !ctrFCM._fcmListenerAdded) {
      ctrFCM._fcmListenerAdded = true;
      ctrFCM.addEventListener('input', atualizarEstadoBtnTemplatesFCM);
      ctrFCM.addEventListener('change', atualizarEstadoBtnTemplatesFCM);
    }

  } catch (err) {
    console.error('[FCM ERRO]', err);
    alertBox.textContent = `FALHA GRAVE: ${err.message}. A Vercel bloqueou a requisição ou o servidor caiu.`;
    alertBox.style.display = 'block';
    containerSys.innerHTML = `<p style="color:red; text-align:center;">Operação abortada para evitar travamento.</p>`;
    containerCustom.innerHTML = `<p style="color:red; text-align:center;">Operação abortada para evitar travamento.</p>`;
  }
}

// Helper para Caixa de Confirmação Customizada (FCM)
function mostrarConfirmacaoFCM(titulo, mensagem, tipo = 'pergunta', somenteConfirmar = false) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-confirmacao-fcm');
    const header = document.getElementById('confirmacao-fcm-header');
    const icon = document.getElementById('confirmacao-fcm-icon');
    const titleEl = document.getElementById('confirmacao-fcm-titulo');
    const msgEl = document.getElementById('confirmacao-fcm-mensagem');
    const btnConfirmar = document.getElementById('confirmacao-fcm-btn-confirmar');
    const btnCancelar = document.getElementById('confirmacao-fcm-btn-cancelar');

    titleEl.textContent = titulo;
    msgEl.textContent = mensagem;

    if (somenteConfirmar) {
      btnCancelar.style.display = 'none';
      btnConfirmar.textContent = 'Ok';
    } else {
      btnCancelar.style.display = 'block';
      btnConfirmar.textContent = 'Confirmar';
    }

    if (tipo === 'perigo') {
      header.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
      btnConfirmar.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
      icon.className = 'fa-solid fa-triangle-exclamation';
    } else if (tipo === 'sucesso') {
      header.style.background = 'linear-gradient(135deg, #10b981, #059669)';
      btnConfirmar.style.background = 'linear-gradient(135deg, #10b981, #059669)';
      icon.className = 'fa-solid fa-circle-check';
    } else if (tipo === 'aviso') {
      header.style.background = 'linear-gradient(135deg, #f59e0b, #d97706)';
      btnConfirmar.style.background = 'linear-gradient(135deg, #f59e0b, #d97706)';
      icon.className = 'fa-solid fa-circle-exclamation';
    } else {
      header.style.background = 'linear-gradient(135deg, #6366f1, #8b5cf6)';
      btnConfirmar.style.background = 'linear-gradient(135deg, #6366f1, #8b5cf6)';
      icon.className = 'fa-solid fa-circle-question';
    }

    modal.style.display = 'flex';

    const fechar = (confirmado) => {
      modal.style.display = 'none';
      btnConfirmar.onclick = null;
      btnCancelar.onclick = null;
      resolve(confirmado);
    };

    btnConfirmar.onclick = () => fechar(true);
    btnCancelar.onclick = () => fechar(false);
  });
}

async function salvarTemplatesFCM() {
  const atual = coletarEstadoFCMSistema();
  if (atual === snapshotFCMSistemaOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  const btn = event.currentTarget;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> SALVANDO...';
  const inputs = document.querySelectorAll('[id^="fcm-sys-title-"]');
  const templates = [];
  inputs.forEach(input => {
    const ev = input.id.replace('fcm-sys-title-', '');
    const somEl = document.getElementById(`fcm-sys-sound-${ev}`);
    templates.push({
      evento: ev,
      titulo: input.value,
      corpo: document.getElementById(`fcm-sys-body-${ev}`)?.value,
      som: somEl ? somEl.checked : true
    });
  });
  try {
    const res = await fetch('/api/fcm-config/salvar-sistema', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ templates })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    snapshotFCMSistemaOriginal = coletarEstadoFCMSistema();
    await mostrarConfirmacaoFCM('Sucesso', '✅ Eventos do sistema salvos com sucesso!', 'sucesso', true);
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Erro ao salvar: ' + err.message, 'perigo', true);
  } finally {
    atualizarEstadoBtnTemplatesFCM();
  }
}

async function restaurarPadraoFCM(evento) {
  const confirmou = await mostrarConfirmacaoFCM('Restaurar Padrão', `Deseja realmente restaurar o evento '${evento}' para o padrão original?`, 'pergunta');
  if (!confirmou) return;
  try {
    const res = await fetch('/api/fcm-config/salvar-sistema', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ templates: [{ evento, restaurar: true }] })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    await mostrarConfirmacaoFCM('Sucesso', '↺ Restaurado ao padrão original com sucesso!', 'sucesso', true);
    carregarNotificacoesFCM();
  } catch (err) { await mostrarConfirmacaoFCM('Erro', 'Erro: ' + err.message, 'perigo', true); }
}

async function testarFCMSistema(evento, targetDest) {
  const titulo = document.getElementById(`fcm-sys-title-${evento}`).value || document.getElementById(`fcm-sys-title-${evento}`).placeholder;
  let corpo = document.getElementById(`fcm-sys-body-${evento}`).value || document.getElementById(`fcm-sys-body-${evento}`).placeholder;
  corpo = corpo.replace('{mesa}', 'Mesa Teste').replace('{item}', 'Pizza').replace('{qtd}', '1').replace('{status}', 'Aberto').replace('{itens}', 'Pizza, Suco');
  
  let destinatario = targetDest || 'todos';
  if (!targetDest) {
    const eventoDiv = document.getElementById(`fcm-sys-title-${evento}`)?.closest('div')?.parentElement?.parentElement;
    if (eventoDiv) {
      if (eventoDiv.innerHTML.includes('Cozinha')) destinatario = 'cozinha';
      else if (eventoDiv.innerHTML.includes('Motoboy')) destinatario = 'motoboy';
      else if (eventoDiv.innerHTML.includes('Churrasqueiro')) destinatario = 'churrasqueiro';
      else if (eventoDiv.innerHTML.includes('Todos')) destinatario = 'todos';
    }
  }

  enviarTesteFCM(titulo, corpo, destinatario);
}

function renderizarEventosCustom(eventos) {
  const container = document.getElementById('fcm-eventos-custom');
  if (!container) return;
  if (!Array.isArray(eventos) || !eventos.length) {
    container.innerHTML = '<p style="text-align: center; color: #94a3b8; padding: 20px;">Nenhum evento criado.</p>';
    return;
  }
  container.innerHTML = eventos.map(ev => {
    const dest = FCM_DEST_BADGES[ev.destinatario] || FCM_DEST_BADGES.todos;
    
    let statusAgendaHtml = '';
    if (ev.agendadoPara) {
      const dataFormatada = new Date(ev.agendadoPara).toLocaleString('pt-BR');
      if (ev.recorrente) {
        let txtFrequencia = 'Diária';
        if (ev.frequencia === 'semanal') txtFrequencia = 'Semanal';
        else if (ev.frequencia === 'customizada' && Array.isArray(ev.diasSemana)) {
          const nomesDias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
          txtFrequencia = ev.diasSemana.map(d => nomesDias[d]).join(', ');
        }
        statusAgendaHtml = `<span style="font-size:0.72rem;background:#e0f2fe;color:#0369a1;padding:2px 8px;border-radius:12px;font-weight:600;display:inline-block;margin-top:5px;">🔁 Repetir: ${txtFrequencia} | Próximo: ${dataFormatada}</span>`;
      } else {
        if (ev.enviado) {
          statusAgendaHtml = `<span style="font-size:0.72rem;background:#dcfce7;color:#15803d;padding:2px 8px;border-radius:12px;font-weight:600;display:inline-block;margin-top:5px;">⏰ Disparado em: ${dataFormatada} (${ev.alcanceTotal || 0} aparelhos)</span>`;
        } else {
          statusAgendaHtml = `<span style="font-size:0.72rem;background:#fef3c7;color:#b45309;padding:2px 8px;border-radius:12px;font-weight:600;display:inline-block;margin-top:5px;">⏰ Agendado para: ${dataFormatada}</span>`;
        }
      }
    } else {
      statusAgendaHtml = `<span style="font-size:0.72rem;background:#f1f5f9;color:#64748b;padding:2px 8px;border-radius:12px;font-weight:600;display:inline-block;margin-top:5px;">🚀 Envio Imediato (Manual)</span>`;
    }

    return `
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 15px; position: relative; opacity: ${ev.ativo ? '1' : '0.6'};">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <h5 style="margin: 0; color: #1e293b; font-size: 0.95rem;">${ev.nome} ${!ev.ativo ? '(Inativo)' : ''}</h5>
          <span style="font-size: 0.75rem; background: ${dest.color}22; color: ${dest.color}; padding: 2px 10px; border-radius: 20px; font-weight: 600;">${dest.emoji} ${dest.label}</span>
        </div>
        <p style="font-size: 0.8rem; color: #475569; margin: 0 0 5px 0;"><strong>T:</strong> ${ev.titulo}</p>
        <p style="font-size: 0.8rem; color: #475569; margin: 0 0 8px 0;"><strong>M:</strong> ${ev.corpo}</p>
        <div style="margin-bottom: 12px;">${statusAgendaHtml}</div>
        <div style="display: flex; gap: 8px;">
          <button onclick="testarFCMCustom('${ev.id}')" style="padding: 5px 12px; background: #10b981; border: none; border-radius: 6px; color: white; font-size: 0.75rem; font-weight: 600; cursor: pointer;">🚀 Testar</button>
          <button onclick="abrirModalEventoFCM('${ev.id}')" style="padding: 5px 12px; background: #6366f1; border: none; border-radius: 6px; color: white; font-size: 0.75rem; font-weight: 600; cursor: pointer;">✏️ Editar</button>
          <button onclick="excluirEventoCustomFCM('${ev.id}')" style="padding: 5px 12px; background: #ef4444; border: none; border-radius: 6px; color: white; font-size: 0.75rem; font-weight: 600; cursor: pointer;">🗑️</button>
        </div>
      </div>
    `;
  }).join('');
}

function abrirModalEventoFCM(id = null) {
  document.getElementById('modal-fcm-titulo').textContent = id ? '✏️ Editar Evento' : '✨ Novo Evento Customizado';
  document.getElementById('fcm-custom-id').value = id || '';
  
  const checkAgenda = document.getElementById('fcm-custom-agendar-check');
  const agendaContainer = document.getElementById('fcm-custom-agenda-container');
  const agendaInput = document.getElementById('fcm-custom-agendado-para');
  
  checkAgenda.checked = false;
  agendaContainer.style.display = 'none';
  agendaInput.value = '';

  document.getElementById('fcm-custom-recorrente').checked = false;
  document.getElementById('fcm-custom-recorrencia-detalhes').style.display = 'none';
  document.getElementById('fcm-custom-frequencia').value = 'diaria';
  document.getElementById('fcm-custom-dias-semana-container').style.display = 'none';
  document.querySelectorAll('input[name="fcm-custom-dia"]').forEach(cb => cb.checked = false);

  if (id) {
    const ev = _fcmCustomEventos.find(e => e.id === id);
    if (ev) {
      document.getElementById('fcm-custom-nome').value = ev.nome;
      document.getElementById('fcm-custom-titulo').value = ev.titulo;
      document.getElementById('fcm-custom-corpo').value = ev.corpo;
      document.getElementById('fcm-custom-destinatario').value = ev.destinatario;
      document.querySelector(`input[name="fcm-custom-status"][value="${ev.ativo}"]`).checked = true;
      
      if (ev.agendadoPara) {
        checkAgenda.checked = true;
        agendaContainer.style.display = 'block';
        
        const d = new Date(ev.agendadoPara);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const hours = String(d.getHours()).padStart(2, '0');
        const minutes = String(d.getMinutes()).padStart(2, '0');
        agendaInput.value = `${year}-${month}-${day}T${hours}:${minutes}`;
      }
      if (ev.recorrente) {
        document.getElementById('fcm-custom-recorrente').checked = true;
        document.getElementById('fcm-custom-recorrencia-detalhes').style.display = 'block';
        document.getElementById('fcm-custom-frequencia').value = ev.frequencia || 'diaria';
        if (ev.frequencia === 'customizada') {
          document.getElementById('fcm-custom-dias-semana-container').style.display = 'block';
        }
        if (Array.isArray(ev.diasSemana)) {
          document.querySelectorAll('input[name="fcm-custom-dia"]').forEach(cb => {
            cb.checked = ev.diasSemana.includes(parseInt(cb.value));
          });
        }
      }
    }
  } else {
    document.getElementById('fcm-custom-nome').value = '';
    document.getElementById('fcm-custom-titulo').value = '';
    document.getElementById('fcm-custom-corpo').value = '';
    document.getElementById('fcm-custom-destinatario').value = 'garcom';
    document.querySelector('input[name="fcm-custom-status"][value="true"]').checked = true;
  }
  document.getElementById('modal-evento-fcm').style.display = 'flex';
}

function fecharModalEventoFCM() {
  document.getElementById('modal-evento-fcm').style.display = 'none';
}

async function salvarEventoCustomFCM() {
  const id = document.getElementById('fcm-custom-id').value;
  const nome = document.getElementById('fcm-custom-nome').value;
  const titulo = document.getElementById('fcm-custom-titulo').value;
  const corpo = document.getElementById('fcm-custom-corpo').value;
  const destinatario = document.getElementById('fcm-custom-destinatario').value;
  const ativo = document.querySelector('input[name="fcm-custom-status"]:checked').value === 'true';

  const checkAgenda = document.getElementById('fcm-custom-agendar-check').checked;
  const agendaInput = document.getElementById('fcm-custom-agendado-para').value;
  
  let agendadoPara = null;
  if (checkAgenda && agendaInput) {
    agendadoPara = new Date(agendaInput).toISOString();
  }

  const recorrente = document.getElementById('fcm-custom-recorrente').checked;
  const frequencia = document.getElementById('fcm-custom-frequencia').value;
  const diasSemana = [];
  document.querySelectorAll('input[name="fcm-custom-dia"]:checked').forEach(cb => {
    diasSemana.push(parseInt(cb.value));
  });

  try {
    const res = await fetch('/api/fcm-config/salvar-custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ id, nome, titulo, corpo, destinatario, ativo, agendadoPara, recorrente, frequencia, diasSemana })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    fecharModalEventoFCM();
    await mostrarConfirmacaoFCM('Sucesso', '✅ Evento customizado salvo com sucesso!', 'sucesso', true);
    carregarNotificacoesFCM();
  } catch (err) { await mostrarConfirmacaoFCM('Erro', 'Erro: ' + err.message, 'perigo', true); }
}

async function excluirEventoCustomFCM(id) {
  const confirmou = await mostrarConfirmacaoFCM('Excluir Evento', 'Deseja realmente excluir este evento customizado? Esta ação não pode ser desfeita.', 'perigo');
  if (!confirmou) return;
  try {
    const res = await fetch('/api/fcm-config/salvar-custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ id, deletar: true })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    await mostrarConfirmacaoFCM('Sucesso', '🗑️ Evento excluído com sucesso!', 'sucesso', true);
    carregarNotificacoesFCM();
  } catch (err) { await mostrarConfirmacaoFCM('Erro', 'Erro: ' + err.message, 'perigo', true); }
}

function testarFCMCustom(id) {
  const ev = _fcmCustomEventos.find(e => e.id === id);
  if (ev) enviarTesteFCM(ev.titulo, ev.corpo, ev.destinatario);
}

async function enviarTesteFCM(titulo, corpo, destinatario) {
  const confirmou = await mostrarConfirmacaoFCM('Enviar Teste', `Deseja disparar uma notificação de teste para o perfil [${destinatario}]?`, 'pergunta');
  if (!confirmou) return;
  try {
    const res = await fetch('/api/fcm-config/testar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ titulo, corpo, destinatario })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    await mostrarConfirmacaoFCM('Sucesso', `🚀 Teste enviado! Alcançou ${data.enviados} dispositivos logados como ${destinatario}.`, 'sucesso', true);
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao testar push: ' + err.message, 'perigo', true);
  }
}

// ─── CONFIGURAÇÃO DE TOASTS/POPUPS ──────────────────────────────────────────

// ─── SNAPSHOT: ALERTAS DO APP (TOASTS) ──────────────────────────────────────
let snapshotToastTemplatesOriginal = '';

function coletarEstadoToastTemplates() {
  return JSON.stringify(_toastTemplates.map(t => {
    const textoEl = document.getElementById(`toast-text-${t.evento}`);
    const ativoEl = document.getElementById(`toast-active-${t.evento}`);
    const somEl = document.getElementById(`toast-sound-${t.evento}`);
    return {
      evento: t.evento,
      texto: textoEl ? textoEl.value.trim() : (t.texto || ''),
      ativo: ativoEl ? ativoEl.checked : t.ativo,
      som: somEl ? somEl.checked : (t.som !== false)
    };
  }));
}

function atualizarEstadoBtnToastTemplates() {
  const mudou = coletarEstadoToastTemplates() !== snapshotToastTemplatesOriginal;
  setBtnState('btn-salvar-templates-toast', mudou, '#10b981', '💾 SALVAR ALERTAS', '💾 SALVAR ALERTAS');
}

let _toastTemplates = [];

async function carregarConfiguracoesToasts() {
  try {
    const res = await fetch('/api/toast-config/listar');
    const data = await res.json();
    if (data.success) {
      _toastTemplates = data.templates;
      renderizarTemplatesToasts();
    }
  } catch (err) {
    console.error('Erro ao carregar configurações de Toasts:', err);
  }
}

function renderizarTemplatesToasts() {
  const container = document.getElementById('toast-templates-lista');
  if (!container) return;
  
  container.innerHTML = _toastTemplates.map(t => {
    const varsHtml = (t.variaveis || []).map(v => `<code style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-size:0.75rem;color:#10b981;font-weight:bold;">{${v}}</code>`).join(' ');
    
    const somAtivo = t.som !== false;
    return `
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 15px; transition: all 0.2s;" onmouseover="this.style.borderColor='#10b981';this.style.boxShadow='0 2px 8px rgba(16,185,129,0.15)'" onmouseout="this.style.borderColor='#e2e8f0';this.style.boxShadow=''">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
          <span style="font-weight: 700; color: #1e293b; font-size: 0.9rem;">${t.label}</span>
          <div style="display: flex; gap: 12px; align-items: center;">
            <label style="display: flex; align-items: center; gap: 5px; font-size: 0.78rem; font-weight: 600; cursor: pointer; color: ${somAtivo ? '#f59e0b' : '#94a3b8'};" title="Tocar som ao exibir este alerta">
              <input type="checkbox" id="toast-sound-${t.evento}" ${somAtivo ? 'checked' : ''} onchange="atualizarSomCardToast('${t.evento}', this.checked); atualizarEstadoBtnToastTemplates();" style="accent-color: #f59e0b; cursor: pointer; width: 14px; height: 14px;">
              <span id="toast-sound-label-${t.evento}">${somAtivo ? '🔊 Som' : '🔇 Mudo'}</span>
            </label>
            <label style="display: flex; align-items: center; gap: 5px; font-size: 0.78rem; font-weight: 600; cursor: pointer; color: ${t.ativo ? '#10b981' : '#64748b'};">
              <input type="checkbox" id="toast-active-${t.evento}" ${t.ativo ? 'checked' : ''} onchange="atualizarStatusCardToast('${t.evento}', this.checked); atualizarEstadoBtnToastTemplates();" style="accent-color: #10b981; cursor: pointer; width: 14px; height: 14px;">
              <span>${t.ativo ? '🟢 Ativo' : '🔴 Inativo'}</span>
            </label>
          </div>
        </div>
        <div style="margin-bottom: 8px;">
          <label style="font-size: 0.75rem; font-weight: 600; color: #64748b; display: block; margin-bottom: 3px;">Mensagem do Balão</label>
          <input type="text" id="toast-text-${t.evento}" value="${(t.texto || t.textoPadrao || '').replace(/"/g, '&quot;')}" placeholder="${t.textoPadrao}" oninput="atualizarEstadoBtnToastTemplates()" style="width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.85rem; background: white;">
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div style="font-size: 0.72rem; color: #94a3b8;">Variáveis: ${varsHtml || '<span style="opacity:0.5">nenhuma</span>'}</div>
          <div style="display: flex; gap: 8px;">
            <button onclick="testarLocalToast('${t.evento}')" style="padding: 5px 12px; background: #10b981; border: none; border-radius: 6px; color: white; font-size: 0.75rem; font-weight: 600; cursor: pointer; transition: all 0.2s;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform=''">💬 Testar</button>
            <button onclick="restaurarPadraoToast('${t.evento}')" style="padding: 5px 12px; background: #e2e8f0; border: none; border-radius: 6px; color: #64748b; font-size: 0.75rem; font-weight: 600; cursor: pointer; transition: all 0.2s;" onmouseover="this.style.background='#cbd5e1'" onmouseout="this.style.background='#e2e8f0'">↺ Padrão</button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  // Snapshot após renderizar todos os cards
  snapshotToastTemplatesOriginal = coletarEstadoToastTemplates();
  atualizarEstadoBtnToastTemplates();
}

function atualizarStatusCardToast(evento, checked) {
  const label = document.querySelector(`#toast-active-${evento}`).parentElement.querySelector('span');
  if (label) {
    label.innerText = checked ? '🟢 Ativo' : '🔴 Inativo';
    label.parentElement.style.color = checked ? '#10b981' : '#64748b';
  }
}

function atualizarSomCardToast(evento, checked) {
  const label = document.getElementById(`toast-sound-label-${evento}`);
  if (label) {
    label.innerText = checked ? '🔊 Som' : '🔇 Mudo';
    label.parentElement.style.color = checked ? '#f59e0b' : '#94a3b8';
  }
}

async function salvarTemplatesToast() {
  const atual = coletarEstadoToastTemplates();
  if (atual === snapshotToastTemplatesOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  setBtnState('btn-salvar-templates-toast', false, '#10b981', '⏳ SALVANDO...', '⏳ SALVANDO...');
  const templates = _toastTemplates.map(t => {
    const texto = document.getElementById(`toast-text-${t.evento}`).value.trim();
    const ativo = document.getElementById(`toast-active-${t.evento}`).checked;
    const somEl = document.getElementById(`toast-sound-${t.evento}`);
    const som = somEl ? somEl.checked : true;
    return { evento: t.evento, texto, ativo, som };
  });

  try {
    const res = await fetch('/api/toast-config/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ templates })
    });
    const data = await res.json();
    if (data.success) {
      snapshotToastTemplatesOriginal = coletarEstadoToastTemplates();
      await mostrarConfirmacaoFCM('Sucesso', '✅ Alertas do aplicativo salvos com sucesso!', 'sucesso', true);
      carregarConfiguracoesToasts();
    } else {
      throw new Error(data.error);
    }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao salvar alertas: ' + err.message, 'perigo', true);
  } finally {
    atualizarEstadoBtnToastTemplates();
  }
}

async function restaurarPadraoToast(evento) {
  const confirmou = await mostrarConfirmacaoFCM('Restaurar Padrão', `Deseja restaurar o alerta [${evento}] ao texto original de fábrica?`, 'pergunta');
  if (!confirmou) return;
  
  try {
    const res = await fetch(`/api/toast-config/restaurar/${evento}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` }
    });
    const data = await res.json();
    if (data.success) {
      await mostrarConfirmacaoFCM('Sucesso', '✅ Restaurado com sucesso!', 'sucesso', true);
      carregarConfiguracoesToasts();
    } else {
      throw new Error(data.error);
    }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao restaurar padrão: ' + err.message, 'perigo', true);
  }
}

async function testarLocalToast(evento) {
  const t = _toastTemplates.find(x => x.evento === evento);
  if (!t) return;
  
  const textInput = document.getElementById(`toast-text-${evento}`).value || t.textoPadrao;
  
  // Resolve variáveis teste
  let msg = textInput
    .replace('{mesa}', 'Mesa 5')
    .replace('{cliente}', 'Carlos')
    .replace('{itens}', 'Hamburger, Refrigerante')
    .replace('{status}', 'ABERTO')
    .replace('{mensagem}', 'Estoque mínimo de Coca-Cola atingido (Restam 2 unidades)');
    
  const confirmou = await mostrarConfirmacaoFCM('Enviar Teste de Alerta', `Deseja disparar este alerta de teste para a tela dos aplicativos da equipe (Garçom, Cozinha, Motoboy)?\n\nMensagem: ${msg}`, 'pergunta');
  if (!confirmou) return;

  try {
    const res = await fetch('/api/toast-config/testar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ evento, mensagem: msg, tipo: t.tipo })
    });
    const data = await res.json();
    if (data.success) {
      const somEl = document.getElementById(`toast-sound-${evento}`);
      const deveTocarLocal = somEl ? somEl.checked : true;
      if (deveTocarLocal && typeof tocarNotificacao === 'function') tocarNotificacao('campainha');
      await mostrarConfirmacaoFCM('Sucesso', '🚀 Alerta de teste disparado via websocket para todos os apps ativos!', 'sucesso', true);
    } else {
      throw new Error(data.error);
    }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao disparar teste: ' + err.message, 'perigo', true);
  }
}

async function enviarComunicadoBroadcast() {
  const mensagemInput = document.getElementById('broadcast-mensagem');
  const destinatarioInput = document.getElementById('broadcast-destinatario');
  if (!mensagemInput || !destinatarioInput) return;
  
  const mensagem = mensagemInput.value.trim();
  const destinatario = destinatarioInput.value;
  
  if (!mensagem) {
    await mostrarConfirmacaoFCM('Aviso', '⚠️ Digite uma mensagem para o comunicado!', 'alerta', true);
    return;
  }
  
  const confirmou = await mostrarConfirmacaoFCM('Enviar Comunicado', `Deseja disparar este comunicado geral para os aplicativos selecionados?`, 'pergunta');
  if (!confirmou) return;
  
  try {
    const res = await fetch('/api/config/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ mensagem, destinatario })
    });
    const data = await res.json();
    if (data.success) {
      mensagemInput.value = ''; // Limpa campo
      await mostrarConfirmacaoFCM('Sucesso', '📢 Comunicado enviado com sucesso para os dispositivos!', 'sucesso', true);
    } else {
      throw new Error(data.error || 'Erro desconhecido');
    }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao enviar comunicado: ' + err.message, 'perigo', true);
  }
}

// ─── CONFIGURAÇÃO DE SONS SEPARADOS DOS APLICATIVOS ──────────────────────────────

// ─── SNAPSHOT: TOQUES DE ALERTA (SONS) ───────────────────────────────────────
let snapshotSonsAppsOriginal = '';

function coletarEstadoSonsApps() {
  const ids = ['config-som-garcom','config-som-cozinha','config-som-motoboy',
                'config-som-admin','config-som-churrasqueiro','config-som-whatsapp'];
  return JSON.stringify(ids.map(id => { const el = document.getElementById(id); return el ? el.value : ''; }));
}

function atualizarEstadoBtnSonsApps() {
  const mudou = coletarEstadoSonsApps() !== snapshotSonsAppsOriginal;
  setBtnState('btn-salvar-sons-apps', mudou, '#f59e0b', '💾 SALVAR CONFIGURAÇÕES', '💾 SALVAR CONFIGURAÇÕES');
}

async function carregarSonsApps() {
  try {
    const res = await fetch('/api/config/som-global');
    const data = await res.json();
    if (data.success) {
      const selectGarcom = document.getElementById('config-som-garcom');
      const selectCozinha = document.getElementById('config-som-cozinha');
      const selectMotoboy = document.getElementById('config-som-motoboy');
      const selectAdmin = document.getElementById('config-som-admin');
      const selectChurrasqueiro = document.getElementById('config-som-churrasqueiro');
      const selectWhatsapp = document.getElementById('config-som-whatsapp');
      
      if (selectGarcom) selectGarcom.value = data.somGarcom;
      if (selectCozinha) selectCozinha.value = data.somCozinha;
      if (selectMotoboy) selectMotoboy.value = data.somMotoboy;
      if (selectAdmin) selectAdmin.value = data.somAdmin;
      if (selectChurrasqueiro) selectChurrasqueiro.value = data.somChurrasco || 'sino_moderno';
      if (selectWhatsapp) selectWhatsapp.value = data.somWhatsapp || 'campainha_classica';
      
      localStorage.setItem('admin_som_global', data.somAdmin || 'alerta_digital');
      localStorage.setItem('admin_som_whatsapp_tipo', data.somWhatsapp || 'campainha_classica');

      // Snapshot após popular os selects
      snapshotSonsAppsOriginal = coletarEstadoSonsApps();
      atualizarEstadoBtnSonsApps();

      // Listener de mudanças nos selects
      ['config-som-garcom','config-som-cozinha','config-som-motoboy',
       'config-som-admin','config-som-churrasqueiro','config-som-whatsapp'].forEach(id => {
        const el = document.getElementById(id);
        if (el && !el._sonsListenerAdded) {
          el._sonsListenerAdded = true;
          el.addEventListener('change', atualizarEstadoBtnSonsApps);
        }
      });
    }
  } catch (err) {
    console.error('Erro ao carregar configurações de som dos apps:', err);
  }
}

async function salvarSonsApps() {
  const atual = coletarEstadoSonsApps();
  if (atual === snapshotSonsAppsOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  setBtnState('btn-salvar-sons-apps', false, '#f59e0b', '⏳ SALVANDO...', '⏳ SALVANDO...');
  const somGarcom = document.getElementById('config-som-garcom')?.value || 'campainha_classica';
  const somCozinha = document.getElementById('config-som-cozinha')?.value || 'sino_moderno';
  const somMotoboy = document.getElementById('config-som-motoboy')?.value || 'campainha_classica';
  const somAdmin = document.getElementById('config-som-admin')?.value || 'alerta_digital';
  const somChurrasco = document.getElementById('config-som-churrasqueiro')?.value || 'sino_moderno';
  const somWhatsapp = document.getElementById('config-som-whatsapp')?.value || 'campainha_classica';
  
  try {
    const res = await fetch('/api/config/som-global', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('admin_token')}` },
      body: JSON.stringify({ somGarcom, somCozinha, somAdmin, somMotoboy, somChurrasco, somWhatsapp })
    });
    const data = await res.json();
    if (data.success) {
      localStorage.setItem('admin_som_global', somAdmin);
      localStorage.setItem('admin_som_whatsapp_tipo', somWhatsapp);
      snapshotSonsAppsOriginal = coletarEstadoSonsApps();
      await mostrarConfirmacaoFCM('Sucesso', '🔔 Configuração de sons salva com sucesso!', 'sucesso', true);
      carregarSonsApps();
    } else {
      throw new Error(data.error || 'Erro ao salvar');
    }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao salvar sons: ' + err.message, 'perigo', true);
  } finally {
    atualizarEstadoBtnSonsApps();
  }
}

const ADMIN_SONS_VALIDOS = new Set([
  'original', 'mudo', 'campainha_classica', 'sino_moderno',
  'alerta_digital', 'alerta_urgente', 'suave', 'sino_cristal', 'alerta_moderno'
]);
const ADMIN_SONS_MP3_RENOMEADOS = new Set(['sino_cristal', 'alerta_moderno']);

function normalizarSomTipoAdmin(somTipo) {
  const raw = String(somTipo || '').trim();
  if (!raw || raw === 'undefined' || raw === 'null') return 'alerta_digital';
  if (raw === 'notificacao') return 'original';
  return ADMIN_SONS_VALIDOS.has(raw) ? raw : 'campainha_classica';
}

function getSoundPath(somTipo) {
  const somNorm = normalizarSomTipoAdmin(somTipo);
  const isCordova = window.cordova || window.Capacitor || window.location.protocol === 'file:';
  if (somNorm === 'original') {
    return isCordova ? 'notificacao.mp3' : '/notificacao.mp3';
  }
  const ext = (!isCordova && ADMIN_SONS_MP3_RENOMEADOS.has(somNorm)) ? 'mp3' : 'wav';
  const file = `${somNorm}.${ext}`;
  return isCordova ? `sons/${file}` : `/sons/${file}`;
}

function tocarPreviewSomApp(selectId) {
  const select = document.getElementById(selectId);
  const val = select ? select.value : 'campainha_classica';
  if (String(val).trim().toLowerCase() === 'mudo') return;
  const audio = new Audio(getSoundPath(val));
  audio.play().catch(e => {
    if (e && e.name === 'NotAllowedError') return;
    const fallback = new Audio('/notificacao.mp3');
    fallback.play().catch(() => tocarBeepWebAudioAdmin());
  });
}

// ─── SNAPSHOT: ATUALIZAR APPS ────────────────────────────────────────────────
let snapshotVersaoWebOriginal = '';
let snapshotVersaoApksOriginal = '';

function coletarEstadoVersaoWeb() {
  const el = document.getElementById('config-web-version');
  return el ? el.value.trim() : '';
}

function coletarEstadoVersaoApks() {
  const ids = ['config-garcom-apk-version','config-garcom-apk-url',
                'config-cozinha-apk-version','config-cozinha-apk-url',
                'config-motoboy-apk-version','config-motoboy-apk-url',
                'config-churrasqueiro-apk-version','config-churrasqueiro-apk-url'];
  return JSON.stringify(ids.map(id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; }));
}

function atualizarEstadoBtnVersaoApp() {
  const mudouWeb = coletarEstadoVersaoWeb() !== snapshotVersaoWebOriginal;
  setBtnState('btn-salvar-versao-app', mudouWeb, '#6366f1', '💾 SALVAR VERSÃO WEB', '💾 SALVAR VERSÃO WEB');
  const mudouApks = coletarEstadoVersaoApks() !== snapshotVersaoApksOriginal;
  setBtnState('btn-salvar-config-apks', mudouApks, '#3b82f6', '💾 SALVAR CONFIG APKs', '💾 SALVAR CONFIG APKs');
}

/** Busca as configurações de versões atuais do app no servidor */
async function carregarVersaoApp() {
  try {
    const res = await fetch('/api/config/versao-app');
    if (res.ok) {
      const data = await res.json();
      const inWeb = document.getElementById('config-web-version');
      
      const inGarcomApk = document.getElementById('config-garcom-apk-version');
      const inGarcomUrl = document.getElementById('config-garcom-apk-url');
      
      const inCozinhaApk = document.getElementById('config-cozinha-apk-version');
      const inCozinhaUrl = document.getElementById('config-cozinha-apk-url');
      
      const inMotoboyApk = document.getElementById('config-motoboy-apk-version');
      const inMotoboyUrl = document.getElementById('config-motoboy-apk-url');

      const inChurrasqueiroApk = document.getElementById('config-churrasqueiro-apk-version');
      const inChurrasqueiroUrl = document.getElementById('config-churrasqueiro-apk-url');

      if (inWeb && data.web_version) {
        const vFinal = (data.web_version === '1.0.0' || data.web_version === '1.3.1') ? '4.0.0' : data.web_version;
        inWeb.value = vFinal;
        versaoWebAtualAdmin = String(vFinal);
        localStorage.setItem('versao_web_admin', String(vFinal));
        atualizarBadgeNotificacoes();
      }
      
      if (inGarcomApk && data.garcom_apk_version) inGarcomApk.value = data.garcom_apk_version;
      if (inGarcomUrl && data.garcom_apk_url) inGarcomUrl.value = data.garcom_apk_url;
      
      if (inCozinhaApk && data.cozinha_apk_version) inCozinhaApk.value = data.cozinha_apk_version;
      if (inCozinhaUrl && data.cozinha_apk_url) inCozinhaUrl.value = data.cozinha_apk_url;
      
      if (inMotoboyApk && data.motoboy_apk_version) inMotoboyApk.value = data.motoboy_apk_version;
      if (inMotoboyUrl && data.motoboy_apk_url) inMotoboyUrl.value = data.motoboy_apk_url;

      if (inChurrasqueiroApk && data.churrasqueiro_apk_version) inChurrasqueiroApk.value = data.churrasqueiro_apk_version;
      if (inChurrasqueiroUrl && data.churrasqueiro_apk_url) inChurrasqueiroUrl.value = data.churrasqueiro_apk_url;

      // Snapshots após popular os campos
      snapshotVersaoWebOriginal = coletarEstadoVersaoWeb();
      snapshotVersaoApksOriginal = coletarEstadoVersaoApks();
      atualizarEstadoBtnVersaoApp();

      // Listeners de input para os campos
      const camposWeb = ['config-web-version'];
      const camposApks = ['config-garcom-apk-version','config-garcom-apk-url',
                          'config-cozinha-apk-version','config-cozinha-apk-url',
                          'config-motoboy-apk-version','config-motoboy-apk-url',
                          'config-churrasqueiro-apk-version','config-churrasqueiro-apk-url'];
      [...camposWeb, ...camposApks].forEach(id => {
        const el = document.getElementById(id);
        if (el && !el._versaoListenerAdded) {
          el._versaoListenerAdded = true;
          el.addEventListener('input', atualizarEstadoBtnVersaoApp);
        }
      });
    }
  } catch (err) {
    console.error('Erro ao carregar configurações de versão:', err);
  }
}

function converterParaLinkDireto(url) {
  if (!url) return '';
  url = url.trim();

  // 1. Google Drive (Ex: https://drive.google.com/file/d/ID/view?usp=sharing)
  const driveRegex = /\/file\/d\/([a-zA-Z0-9_-]+)/;
  const driveMatch = url.match(driveRegex);
  if (driveMatch && driveMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  
  const driveQueryRegex = /[?&]id=([a-zA-Z0-9_-]+)/;
  const driveQueryMatch = url.match(driveQueryRegex);
  if (url.includes('drive.google.com') && driveQueryMatch && driveQueryMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${driveQueryMatch[1]}`;
  }

  // 2. Dropbox (Ex: https://www.dropbox.com/s/abcdef/file.apk?dl=0)
  if (url.includes('dropbox.com')) {
    return url.replace('?dl=0', '?raw=1').replace('&dl=0', '&raw=1');
  }

  return url;
}

/** Salva apenas a versão Web */
async function salvarVersaoAppWeb() {
  if (coletarEstadoVersaoWeb() === snapshotVersaoWebOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  setBtnState('btn-salvar-versao-app', false, '#6366f1', '⏳ SALVANDO...', '⏳ SALVANDO...');
  const web_version = document.getElementById('config-web-version')?.value?.trim() || '4.0.0';
  const garcom_apk_version = document.getElementById('config-garcom-apk-version')?.value || '2.0.0';
  const garcom_apk_url = converterParaLinkDireto(document.getElementById('config-garcom-apk-url')?.value || '');
  const cozinha_apk_version = document.getElementById('config-cozinha-apk-version')?.value || '2.0.0';
  const cozinha_apk_url = converterParaLinkDireto(document.getElementById('config-cozinha-apk-url')?.value || '');
  const motoboy_apk_version = document.getElementById('config-motoboy-apk-version')?.value || '2.0.0';
  const motoboy_apk_url = converterParaLinkDireto(document.getElementById('config-motoboy-apk-url')?.value || '');
  const churrasqueiro_apk_version = document.getElementById('config-churrasqueiro-apk-version')?.value || '1.0.0';
  const churrasqueiro_apk_url = converterParaLinkDireto(document.getElementById('config-churrasqueiro-apk-url')?.value || '');
  try {
    const res = await fetch('/api/config/versao-app', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (localStorage.getItem('admin_token') || '') },
      body: JSON.stringify({ web_version, garcom_apk_version, garcom_apk_url, cozinha_apk_version, cozinha_apk_url, motoboy_apk_version, motoboy_apk_url, churrasqueiro_apk_version, churrasqueiro_apk_url })
    });
    const data = await res.json();
    if (data.success) {
      snapshotVersaoWebOriginal = coletarEstadoVersaoWeb();
      versaoWebAtualAdmin = String(web_version);
      localStorage.setItem('versao_web_admin', String(web_version));
      atualizarBadgeNotificacoes();
      await mostrarConfirmacaoFCM('Sucesso', '⚙️ Versão Web atualizada com sucesso!', 'sucesso', true);
      carregarVersaoApp();
    } else { throw new Error(data.error || 'Erro desconhecido'); }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao salvar versão Web: ' + err.message, 'perigo', true);
  } finally {
    atualizarEstadoBtnVersaoApp();
  }
}

/** Salva apenas as configs de APKs */
async function salvarVersaoAppApks() {
  if (coletarEstadoVersaoApks() === snapshotVersaoApksOriginal) {
    mostrarToast('ℹ️ Nenhuma alteração para salvar.', 'info');
    return;
  }
  setBtnState('btn-salvar-config-apks', false, '#3b82f6', '⏳ SALVANDO...', '⏳ SALVANDO...');
  const web_version = document.getElementById('config-web-version')?.value || '1.0.0';
  const garcom_apk_version = document.getElementById('config-garcom-apk-version')?.value || '2.0.0';
  const garcom_apk_url = converterParaLinkDireto(document.getElementById('config-garcom-apk-url')?.value || '');
  const cozinha_apk_version = document.getElementById('config-cozinha-apk-version')?.value || '2.0.0';
  const cozinha_apk_url = converterParaLinkDireto(document.getElementById('config-cozinha-apk-url')?.value || '');
  const motoboy_apk_version = document.getElementById('config-motoboy-apk-version')?.value || '2.0.0';
  const motoboy_apk_url = converterParaLinkDireto(document.getElementById('config-motoboy-apk-url')?.value || '');
  const churrasqueiro_apk_version = document.getElementById('config-churrasqueiro-apk-version')?.value || '1.0.0';
  const churrasqueiro_apk_url = converterParaLinkDireto(document.getElementById('config-churrasqueiro-apk-url')?.value || '');
  try {
    const res = await fetch('/api/config/versao-app', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (localStorage.getItem('admin_token') || '') },
      body: JSON.stringify({ web_version, garcom_apk_version, garcom_apk_url, cozinha_apk_version, cozinha_apk_url, motoboy_apk_version, motoboy_apk_url, churrasqueiro_apk_version, churrasqueiro_apk_url })
    });
    const data = await res.json();
    if (data.success) {
      snapshotVersaoApksOriginal = coletarEstadoVersaoApks();
      await mostrarConfirmacaoFCM('Sucesso', '⚙️ Configurações dos APKs atualizadas com sucesso!', 'sucesso', true);
      carregarVersaoApp();
    } else { throw new Error(data.error || 'Erro desconhecido'); }
  } catch (err) {
    await mostrarConfirmacaoFCM('Erro', '❌ Falha ao salvar APKs: ' + err.message, 'perigo', true);
  } finally {
    atualizarEstadoBtnVersaoApp();
  }
}

/** Compatibilidade: salva tudo (chamado de contextos legados) */
async function salvarVersaoApp() {
  await salvarVersaoAppWeb();
}

/** Dispara o input de arquivo oculto para a aplicação selecionada */
function triggerApkUpload(appTipo) {
  const input = document.getElementById(`upload-${appTipo}-file`);
  if (input) input.click();
}

/** Lida com o upload do arquivo APK utilizando o Vercel Blob */
async function handleApkUpload(input, appTipo) {
  const file = input.files[0];
  if (!file) return;

  if (!file.name.endsWith('.apk')) {
    Swal.fire('Formato Inválido', 'Por favor, selecione apenas arquivos com a extensão .apk', 'error');
    input.value = '';
    return;
  }

  let isUploading = true; // Controla se o upload ainda está ativo para evitar updates pós-fechamento
  window.bloqueiaOcultarLoading = true; // Impede requisições em segundo plano de fechar este modal

  Swal.fire({
    title: 'Enviando APK para o Vercel Blob...',
    text: `Carregando "${file.name}" diretamente do seu computador. Por favor, não feche esta página até a confirmação.`,
    icon: 'info',
    allowOutsideClick: false,
    showConfirmButton: false,
    didOpen: () => {
      Swal.showLoading();
    }
  });

  try {
    // Importa o módulo do Vercel Blob dinamicamente de forma segura
    const blobSdk = await import('https://esm.sh/@vercel/blob/client');
    
    // Faz o upload direto do navegador para o Vercel Blob
    const blobResult = await blobSdk.upload(file.name, file, {
      access: 'public',
      handleUploadUrl: '/api/config/upload-apk-vercel',
      multipart: true, // Habilita upload em partes para arquivos muito grandes
      headers: {
        // Envia o token do admin para o nosso backend validar que quem está solicitando o upload é admin
        'Authorization': 'Bearer ' + (localStorage.getItem('admin_token') || '')
      },
      onUploadProgress: (progressEvent) => {
        if (!isUploading) return;
        const percentage = Math.round(progressEvent.percentage || 0);
        Swal.update({
          text: `Enviando "${file.name}": ${percentage}% concluído.`
        });
      }
    });

    isUploading = false; // Desativa updates antes de abrir o modal de conclusão
    window.bloqueiaOcultarLoading = false; // Libera fechamento de modais

    const directUrl = blobResult.url;
    
    const urlInput = document.getElementById(`config-${appTipo}-apk-url`);
    if (urlInput) {
      urlInput.value = directUrl;
    }

    Swal.fire({
      title: 'Upload Concluído!',
      text: `O APK foi carregado com sucesso no Vercel Blob! Lembre-se de clicar em "Salvar Configurações de APKs" para aplicar.`,
      icon: 'success',
      confirmButtonColor: '#10b981'
    });
  } catch (err) {
    isUploading = false; // Desativa updates antes de abrir o modal de erro
    window.bloqueiaOcultarLoading = false; // Libera fechamento de modais
    console.error('Erro no upload Vercel Blob:', err);
    Swal.fire('Erro no Upload', 'Ocorreu um erro ao enviar para a Vercel: ' + err.message, 'error');
  } finally {
    input.value = '';
    window.bloqueiaOcultarLoading = false; // Garante que será liberado em qualquer cenário
  }
}

// --- MOVIMENTAÇÕES DE CAIXA (SANGRIA / SUPRIMENTO) ---
function abrirModalMovimentacaoCaixa(tipo) {
  if (!caixaAtual || caixaAtual.status !== 'aberto') {
    return mostrarAlerta("O caixa precisa estar aberto para realizar movimentações.", "Caixa Fechado", "⚠️");
  }
  const modal = document.getElementById('modal-movimentacao-caixa');
  const titulo = document.getElementById('movimentacao-caixa-titulo');
  const header = document.getElementById('movimentacao-caixa-header');
  const inputTipo = document.getElementById('movimentacao-caixa-tipo');
  const btn = document.getElementById('btn-confirmar-movimentacao');

  inputTipo.value = tipo;
  document.getElementById('movimentacao-caixa-valor').value = '';
  document.getElementById('movimentacao-caixa-motivo').value = '';

  if (tipo === 'suprimento') {
    titulo.innerText = '📥 Lançar Suprimento (Entrada de Troco)';
    header.style.background = 'linear-gradient(135deg, #27ae60, #2ecc71)';
    btn.style.background = '#27ae60';
  } else {
    titulo.innerText = '📤 Lançar Sangria (Retirada de Dinheiro)';
    header.style.background = 'linear-gradient(135deg, #d35400, #e67e22)';
    btn.style.background = '#d35400';
  }

  modal.style.display = 'flex';
}

function fecharModalMovimentacaoCaixa() {
  document.getElementById('modal-movimentacao-caixa').style.display = 'none';
}

async function salvarMovimentacaoCaixa() {
  if (!caixaAtual || caixaAtual.status !== 'aberto') {
    return mostrarAlerta("O caixa precisa estar aberto para realizar movimentações.", "Caixa Fechado", "⚠️");
  }
  const tipo = document.getElementById('movimentacao-caixa-tipo').value;
  const valorInput = document.getElementById('movimentacao-caixa-valor');
  const motivoInput = document.getElementById('movimentacao-caixa-motivo');

  const valor = parseFloat(valorInput.value) || 0;
  const motivo = motivoInput.value.trim();

  if (valor <= 0) {
    return mostrarAlerta("O valor da movimentação deve ser maior que zero.", "Valor inválido", "⚠️");
  }

  // Se for sangria, verificar se há saldo suficiente
  if (tipo === 'sangria' && caixaAtual && caixaAtual.total_dinheiro < valor) {
    return mostrarAlerta("Não há dinheiro suficiente no caixa para esta sangria. Disponível: R$ " + caixaAtual.total_dinheiro.toFixed(2), "Saldo insuficiente", "❌");
  }

  try {
    const res = await fetch('/api/caixa/movimentacao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caixa_id: caixaAtual.id,
        tipo,
        valor,
        motivo
      })
    });

    const data = await res.json();
    if (res.ok) {
      mostrarAlerta("Movimentação registrada com sucesso!", "Sucesso", "✅");
      fecharModalMovimentacaoCaixa();
      carregarStatusCaixa();
    } else {
      mostrarAlerta(data.error || 'Erro ao salvar movimentação.', "Erro", "❌");
    }
  } catch (error) {
    console.error('Erro ao salvar movimentação:', error);
    mostrarAlerta("Não foi possível se comunicar com o servidor.", "Erro de conexão", "❌");
  }
}

async function carregarMovimentacoesCaixa(caixaId) {
  try {
    const res = await fetch(`/api/caixa/${caixaId}/movimentacoes`);
    if (!res.ok) return;

    const movimentacoes = await res.json();
    const tbody = document.getElementById('lista-movimentacoes-caixa');
    
    if (movimentacoes.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #7f8c8d; padding: 15px;">Nenhuma movimentação lançada neste caixa.</td></tr>`;
      return;
    }

    tbody.innerHTML = movimentacoes.map(mov => {
      const dataFormatada = new Date(mov.data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      const badgeClass = mov.tipo === 'suprimento' ? 'style="color:#27ae60;font-weight:bold;"' : 'style="color:#d35400;font-weight:bold;"';
      const label = mov.tipo === 'suprimento' ? '📥 SUPRIMENTO' : '📤 SANGRIA';
      return `
        <tr style="border-bottom: 1px solid #edf2f7;">
          <td style="padding: 10px;">${dataFormatada}</td>
          <td style="padding: 10px;" ${badgeClass}>${label}</td>
          <td style="padding: 10px; font-weight: bold;">R$ ${mov.valor.toFixed(2)}</td>
          <td style="padding: 10px; color: #4a5568;">${mov.motivo || '-'}</td>
        </tr>
      `;
    }).join('');
  } catch (error) {
    console.error('Erro ao carregar movimentações do caixa:', error);
  }
}

async function limparRelatoriosEstoque() {
  const confirmacao = await mostrarConfirmacao(
    "Tem certeza que deseja APAGAR permanentemente todo o histórico de movimentações de estoque, vendas e pagamentos do banco de dados? Isso resetará os produtos mais vendidos e faturamento do sistema. Esta ação não pode ser desfeita!",
    "Confirmar Reset do Sistema",
    "Sim, Resetar Sistema",
    "Cancelar",
    "⚠️"
  );
  if (!confirmacao) return;

  try {
    const res = await fetch('/api/estoque/resetar-movimentacoes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    
    if (res.ok) {
      mostrarAlerta("Todo o histórico de movimentações de estoque foi apagado com sucesso!", "Histórico Limpo", "✅");
      document.getElementById('rel-data-inicio').value = '';
      document.getElementById('rel-data-fim').value = '';
      
      const relContainer = document.getElementById('rel-container');
      if (relContainer) relContainer.classList.add('hidden');
      
      const relLoading = document.getElementById('rel-loading');
      if (relLoading) relLoading.classList.add('hidden');

      // Reseta todos os valores e cards visualmente
      const elementsToReset = {
        'rel-valor-estoque': 'R$ 0,00',
        'rel-total-entradas': '0',
        'rel-valor-entradas': 'R$ 0,00',
        'rel-total-perdas': '0',
        'rel-valor-perdas': 'R$ 0,00',
        'rel-lucro-total': 'R$ 0,00'
      };

      for (const [id, value] of Object.entries(elementsToReset)) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
      }

      const placeholders = {
        'rel-mais-vendidos': '<p style="color: #94a3b8; text-align: center; padding: 20px;">Clique em "Gerar Relatório" para visualizar.</p>',
        'rel-parados': '<p style="color: #94a3b8; text-align: center; padding: 20px;">Clique em "Gerar Relatório" para visualizar.</p>',
        'rel-consumo': '<p style="color: #94a3b8; text-align: center; padding: 20px;">Clique em "Gerar Relatório" para visualizar.</p>'
      };

      for (const [id, html] of Object.entries(placeholders)) {
        const el = document.getElementById(id);
        if (el) el.innerHTML = html;
      }
    } else {
      const data = await res.json();
      mostrarAlerta(data.error || 'Erro ao apagar histórico do estoque.', "Erro", "❌");
    }
  } catch (error) {
    console.error('Erro ao resetar estoque:', error);
    mostrarAlerta("Não foi possível se comunicar com o servidor.", "Erro de conexão", "❌");
  }
}

async function pingWhatsAppBot() {
  let url = window.whatsappBotUrl;
  if (!url) {
    try {
      const res = await fetch('/api/whatsapp-status?_=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const status = await res.json();
        if (status.botUrl) {
          window.whatsappBotUrl = status.botUrl;
          url = status.botUrl;
        }
      }
    } catch (e) {}
  }
  
  if (!url) url = 'https://meu-zap-bot.onrender.com';
  
  console.log(`🔌 [WhatsApp Keep-Alive] Iniciando ping silencioso para manter o bot acordado na URL: ${url}`);
  try {
    const startTime = Date.now();
    const res = await fetch(url);
    const duration = Date.now() - startTime;
    console.log(`✅ [WhatsApp Keep-Alive] Bot respondeu com status ${res.status} em ${duration}ms.`);
  } catch (error) {
    console.warn("❌ [WhatsApp Keep-Alive] Falha ao tentar contato com o bot da Render:", error.message);
  }
}

// Dispara o primeiro ping imediatamente após carregar o painel
pingWhatsAppBot();

// Agenda os próximos pings para rodarem a cada 5 minutos
setInterval(() => {
  if (document.hidden) return;
  pingWhatsAppBot();
}, 5 * 60 * 1000);

// ==========================================
// LÓGICA DO WIDGET DE CHAT FLUTUANTE DO WHATSAPP
// ==========================================
let waWidgetChats = [];
let waWidgetActiveJid = null;
let waWidgetSocket = null;
let waWidgetBotBaseUrl = '';
let waWidgetBotToken = '';
let waWidgetPollInterval = null;
let waWidgetLastDateLabel = null; // Rastreia o agrupador de data da última mensagem exibida no widget
let waWidgetChatsPollInterval = null;
let waWidgetExibindoArquivados = false;

function toggleWhatsAppWidget() {

    const card = document.getElementById('wa-widget-card');
    const bubble = document.getElementById('wa-widget-bubble');
    if (!card) {
        console.error('❌ [Widget Error] Elemento #wa-widget-card não encontrado!');
        return;
    }

    const isOpen = card.classList.contains('active');


    if (!isOpen) {
        card.classList.add('active');

        if (bubble) bubble.classList.remove('wa-pulse-active');
        
        if (!waWidgetSocket) {
            console.log('🔌 [Widget Socket] Inicializando socket...');
            inicializarWhatsAppWidget();
        } else {

            carregarWidgetChats();
        }
    } else {
        card.classList.remove('active');

        voltarParaListaChats();
    }
}

async function obterCredenciaisBot() {
    try {
        let rawUrl = window.whatsappBotUrl;
        if (!rawUrl) {
            const res = await fetch('/api/whatsapp-status?_=' + Date.now(), { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data.botUrl) {
                    window.whatsappBotUrl = data.botUrl;
                    rawUrl = data.botUrl;
                }
            }
        }

        if (rawUrl) {
            // Normaliza protocolo se estiver ausente (ex: "localhost:3002" -> "http://localhost:3002")
            if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
                rawUrl = 'http://' + rawUrl;
            }
            const botUrlObj = new URL(rawUrl);
            waWidgetBotBaseUrl = botUrlObj.origin;
            waWidgetBotToken = botUrlObj.searchParams.get('token') || '';
            return true;
        }
    } catch (e) {
        console.error('Erro ao ler credenciais do bot para o widget:', e.message);
    }
    return false;
}

async function inicializarWhatsAppWidget() {
    const credsLoaded = await obterCredenciaisBot();
    if (!credsLoaded || !waWidgetBotBaseUrl) {
        const textEl = document.getElementById('wa-widget-status-text');
        if (textEl) textEl.innerText = 'Buscando conexão do robô...';
        
        // Tenta reconectar a cada 4 segundos
        setTimeout(inicializarWhatsAppWidget, 4000);
        return;
    }

    try {
        if (!waWidgetSocket && typeof io !== 'undefined') {
            // Força transporte WebSocket e anexa o token de autenticação
            waWidgetSocket = io(waWidgetBotBaseUrl, { 
                transports: ['websocket', 'polling'],
                auth: { token: waWidgetBotToken },
                query: { token: waWidgetBotToken },
                reconnection: true,
                reconnectionAttempts: Infinity,
                reconnectionDelay: 2000,
                reconnectionDelayMax: 10000
            });

            waWidgetSocket.on('connect_error', (err) => {
                const dot = document.getElementById('wa-widget-status-dot');
                const txt = document.getElementById('wa-widget-status-text');
                if (dot) dot.style.background = '#ef4444';
                if (txt) txt.innerText = 'Desconectado (Offline)';
            });

            waWidgetSocket.on('connect', () => {
                const dot = document.getElementById('wa-widget-status-dot');
                const txt = document.getElementById('wa-widget-status-text');
                if (dot) {
                    dot.style.background = '#25d366';
                    dot.style.border = '1.5px solid #075e54';
                }
                if (txt) txt.innerText = 'Online (Tempo Real)';
                iniciarPollingChatsWidget();
                if (waWidgetActiveJid) iniciarPollingMensagensWidget(waWidgetActiveJid);
                carregarWidgetChats();
            });

            waWidgetSocket.on('disconnect', () => {
                const dot = document.getElementById('wa-widget-status-dot');
                const txt = document.getElementById('wa-widget-status-text');
                if (dot) dot.style.background = '#ef4444';
                if (txt) txt.innerText = 'Desconectado (Reconectando...)';
                iniciarPollingChatsWidget();
                if (waWidgetActiveJid) iniciarPollingMensagensWidget(waWidgetActiveJid);
            });

            waWidgetSocket.on('new_msg', (data) => {

                
                if (waWidgetActiveJid && (data.jid === waWidgetActiveJid || data.from === waWidgetActiveJid)) {
                    adicionarMensagemWidgetNaTela(data);
                    zerarNotificacoesChat(waWidgetActiveJid);
                } else {
                    if (!data.fromMe) {
                        reproduzirSomNotificacaoWidget();
                    }
                    carregarWidgetChats(true);
                }
            });

            waWidgetSocket.on('status_atendimento', (data) => {
                if (waWidgetActiveJid && data.jid === waWidgetActiveJid) {
                    atualizarModoAtendimentoTela(data.atendimentoManual);
                }
                const chat = waWidgetChats.find(c => c.jid === data.jid);
                if (chat) {
                    chat.atendimentoManual = data.atendimentoManual;
                    if (typeof data.unreadCount !== 'undefined') {
                        chat.unreadCount = data.unreadCount;
                    }
                    renderizarListaChats();
                    atualizarBadgeUnreadGlobal();
                }
            });

            waWidgetSocket.on('chat_deleted', (deletedJid) => {
                console.log('🗑️ Widget recebeu chat_deleted via Socket:', deletedJid);
                waWidgetChats = waWidgetChats.filter(c => c.jid !== deletedJid);
                renderizarListaChats();
                atualizarBadgeUnreadGlobal();
                if (waWidgetActiveJid === deletedJid) {
                    voltarParaListaChats();
                }
            });

            waWidgetSocket.on('chat_hidden', (hiddenJid) => {
                console.log('📥 Widget recebeu chat_hidden via Socket:', hiddenJid);
                const chat = waWidgetChats.find(c => c.jid === hiddenJid);
                if (chat) chat.hidden = true;
                renderizarListaChats();
                atualizarBadgeUnreadGlobal();
                if (waWidgetActiveJid === hiddenJid) {
                    voltarParaListaChats();
                }
            });

            waWidgetSocket.on('chat_unhidden', (unhiddenJid) => {
                console.log('📤 Widget recebeu chat_unhidden via Socket:', unhiddenJid);
                const chat = waWidgetChats.find(c => c.jid === unhiddenJid);
                if (chat) chat.hidden = false;
                renderizarListaChats();
                atualizarBadgeUnreadGlobal();
            });

            waWidgetSocket.on('msg_deleted', (data) => {
                const { jid, id } = data;
                console.log('🗑️ Widget recebeu msg_deleted:', jid, id);
                const chat = waWidgetChats.find(c => c.jid === jid);
                if (chat && chat.messages) {
                    chat.messages = chat.messages.filter(m => m.id !== id);
                }
                if (waWidgetActiveJid === jid) {
                    const msgEl = document.getElementById(`wa-msg-${id}`);
                    if (msgEl) msgEl.remove();
                }
            });

            // Ativa o Modo Humano automaticamente no widget quando o admin começa a digitar
            const widgetInput = document.getElementById('wa-widget-input');
            if (widgetInput) {
                widgetInput.addEventListener('input', async () => {
                    if (waWidgetActiveJid) {
                        const chat = waWidgetChats.find(c => c.jid === waWidgetActiveJid);
                        if (chat && !chat.atendimentoManual) {
                            console.log('✍️ [Widget] Admin digitando. Ativando Modo Humano automaticamente para:', waWidgetActiveJid);
                            chat.atendimentoManual = true;
                            
                            // Atualiza a tela localmente
                            atualizarModoAtendimentoTela(true);
                            renderizarListaChats();
                            
                            // Envia para o servidor
                            try {
                                await fetch(`${waWidgetBotBaseUrl}/api/chats/${waWidgetActiveJid}/toggle-human?token=${waWidgetBotToken}`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ atendimentoManual: true })
                                });
                            } catch (e) {
                                console.error('Erro ao ativar modo humano automaticamente no widget:', e.message);
                            }
                        }
                    }
                });
            }
        }
    } catch (err) {
        console.error('Erro ao conectar Socket do widget:', err.message);
    }

    carregarWidgetChats();

    // Polling redundante em segundo plano para manter a lista e os badges atualizados (30s com socket ativo, 15s se desconectado)
    iniciarPollingChatsWidget();
}

function iniciarPollingChatsWidget() {
    if (waWidgetChatsPollInterval) clearInterval(waWidgetChatsPollInterval);
    const intervaloChats = (waWidgetSocket && waWidgetSocket.connected) ? 30000 : 15000;
    waWidgetChatsPollInterval = setInterval(() => {
        if (document.hidden) return;
        carregarWidgetChats(true);
    }, intervaloChats);
}

async function carregarWidgetChats(isBackground = false) {
    if (!waWidgetBotBaseUrl) return;

    try {
        const res = await fetch(`${waWidgetBotBaseUrl}/api/chats?token=${waWidgetBotToken}&include_hidden=true`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        
        waWidgetChats = await res.json();
        renderizarListaChats();
        atualizarBadgeUnreadGlobal();
    } catch (e) {
        if (!isBackground) {
            console.warn('Erro ao carregar lista de chats do robô:', e.message);
            const container = document.getElementById('wa-widget-chats-container');
            if (container) {
                container.innerHTML = `
                    <div style="padding: 30px; text-align: center; color: #ef4444;">
                        <i class="fa-solid fa-triangle-exclamation" style="font-size: 1.5rem; margin-bottom: 10px;"></i>
                        <p style="margin:0; font-size: 0.85rem;">Erro ao conectar com o robô.</p>
                    </div>
                `;
            }
        }
    }
}

function renderizarListaChats() {
    const container = document.getElementById('wa-widget-chats-container');
    if (!container) return;

    // Contar chats arquivados
    let archivedCount = 0;
    waWidgetChats.forEach(c => { if (c.hidden) archivedCount++; });

    // Atualiza o banner de arquivados e botão de voltar no topo
    const banner = document.getElementById('wa-widget-archived-banner');
    const badge = document.getElementById('wa-widget-archived-count');
    const backBtn = document.getElementById('wa-widget-btn-back-archived');

    if (waWidgetExibindoArquivados) {
        if (banner) banner.style.display = 'none';
        if (backBtn) backBtn.style.display = 'flex';
    } else {
        if (banner) {
            if (archivedCount > 0) {
                banner.style.display = 'flex';
                if (badge) badge.innerText = archivedCount;
            } else {
                banner.style.display = 'none';
            }
        }
        if (backBtn) backBtn.style.display = 'none';
    }

    const searchInput = document.getElementById('wa-widget-search');
    const query = searchInput ? searchInput.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : '';
    const isSearching = query.length > 0;



    const chatsToRender = waWidgetChats.filter(chat => {
        if (isSearching) {
            const name = (chat.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cleanJid = (chat.jid || '').toLowerCase();
            const matches = name.includes(query) || cleanJid.includes(query);

            return matches;
        }
        return waWidgetExibindoArquivados ? chat.hidden : !chat.hidden;
    });



    if (chatsToRender.length === 0) {
        container.innerHTML = `
            <div style="padding: 30px; text-align: center; color: #94a3b8;">
                <i class="fa-regular fa-comments" style="font-size: 1.5rem; margin-bottom: 10px;"></i>
                <p style="margin:0; font-size: 0.85rem;">${waWidgetExibindoArquivados ? 'Nenhuma conversa arquivada.' : 'Nenhuma conversa ativa.'}</p>
            </div>
        `;
        return;
    }

    container.innerHTML = '';
    chatsToRender.forEach(chat => {
        const div = document.createElement('div');
        div.className = `wa-widget-contact-item ${waWidgetActiveJid === chat.jid ? 'active' : ''}`;
        div.dataset.jid = chat.jid;
        div.onclick = () => abrirConversaWidget(chat);

        const modeBadge = chat.atendimentoManual 
            ? '<span style="font-size: 0.65rem; color: #b45309; background: #fef3c7; border: 1px solid #fde68a; border-radius: 4px; padding: 1px 4px; font-weight: bold;">Humano</span>' 
            : '<span style="font-size: 0.65rem; color: #475569; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 4px; padding: 1px 4px;">Robô</span>';

        const lastMsgTime = chat.lastUpdate ? new Date(chat.lastUpdate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';

        // Ação de Arquivar / Desarquivar
        const archiveActionHtml = chat.hidden
            ? `<button onclick="desarquivarConversaWidget(event, '${chat.jid}')" title="Desarquivar conversa" style="background: none; border: none; color: #64748b; font-size: 0.95rem; cursor: pointer; opacity: 0.6; transition: opacity 0.2s, transform 0.1s; padding: 4px; display: flex; align-items: center; justify-content: center; outline: none;" onmouseover="this.style.transform='scale(1.2)'" onmouseout="this.style.transform='scale(1)'">
                    📤
               </button>`
            : `<button onclick="ocultarConversaWidget(event, '${chat.jid}')" title="Ocultar/Arquivar conversa" style="background: none; border: none; color: #64748b; font-size: 0.95rem; cursor: pointer; opacity: 0.6; transition: opacity 0.2s, transform 0.1s; padding: 4px; display: flex; align-items: center; justify-content: center; outline: none;" onmouseover="this.style.transform='scale(1.2)'" onmouseout="this.style.transform='scale(1)'">
                    📥
               </button>`;

        const archiveBadgeHtml = (isSearching && chat.hidden) ? '<span style="font-size: 0.6rem; background: #94a3b8; color: white; padding: 1px 4px; border-radius: 4px; margin-left: 4px; font-weight: bold;">Arquivada</span>' : '';

        div.innerHTML = `
            <div style="flex: 1; min-width: 0; text-align: left;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                    <strong style="font-size: 0.85rem; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; max-width: 70%;">${chat.name}${archiveBadgeHtml}</strong>
                    <span style="font-size: 0.68rem; color: #94a3b8;">${lastMsgTime}</span>
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center; min-width: 0;">
                    <span style="font-size: 0.75rem; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; max-width: 70%;">${chat.lastMessage || 'Sem mensagens'}</span>
                    <div style="display: flex; align-items: center; gap: 5px;">
                        ${modeBadge}
                        <span style="background: #25d366; color: white; border-radius: 50%; font-size: 0.65rem; font-weight: bold; width: 18px; height: 18px; display: ${chat.unreadCount > 0 ? 'flex' : 'none'}; align-items: center; justify-content: center;">${chat.unreadCount}</span>
                    </div>
                </div>
            </div>
            <div style="display: flex; align-items: center; gap: 5px; margin-left: 8px;">
                ${archiveActionHtml}
                <button onclick="apagarConversaWidget(event, '${chat.jid}')" title="Apagar conversa" style="background: none; border: none; color: #ef4444; font-size: 0.95rem; cursor: pointer; opacity: 0.5; transition: opacity 0.2s, transform 0.1s; padding: 4px; display: flex; align-items: center; justify-content: center; outline: none;">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        `;
        container.appendChild(div);
    });


}

function filtrarWidgetChats() {
    renderizarListaChats();
}

async function abrirConversaWidget(chat) {
    waWidgetActiveJid = chat.jid;
    waWidgetLastDateLabel = null; // Reseta o agrupador de data ao abrir a conversa no widget
    renderizarListaChats();

    const nameEl = document.getElementById('wa-widget-chat-name');
    const statusEl = document.getElementById('wa-widget-chat-status');
    if (nameEl) nameEl.innerText = chat.name;
    if (statusEl) statusEl.innerText = 'Visualizando conversa';
    
    const listEl = document.getElementById('wa-widget-list-view');
    const chatEl = document.getElementById('wa-widget-chat-view');
    if (listEl) listEl.style.display = 'none';
    if (chatEl) chatEl.style.display = 'flex';

    const container = document.getElementById('wa-widget-messages-container');
    if (container) {
        container.innerHTML = `
            <div style="padding: 30px; text-align: center; color: #94a3b8;">
                <i class="fa-solid fa-spinner fa-spin" style="font-size: 1.5rem; margin-bottom: 10px;"></i>
                <p style="margin:0; font-size: 0.85rem;">Carregando mensagens...</p>
            </div>
        `;
    }

    atualizarModoAtendimentoTela(chat.atendimentoManual);
    zerarNotificacoesChat(chat.jid);

    // Polling de fallback em segundo plano (15s com socket conectado, 6s se desconectado)
    iniciarPollingMensagensWidget(chat.jid);

    try {
        const res = await fetch(`${waWidgetBotBaseUrl}/api/chats/${chat.jid}/messages?token=${waWidgetBotToken}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        
        const messages = await res.json();
        if (container) {
            container.innerHTML = '';
            if (messages.length === 0) {
                container.innerHTML = `<div style="text-align: center; font-size: 0.75rem; color: #748897; background: #ffeaa7; padding: 6px 12px; border-radius: 8px; margin: 10px auto; max-width: 80%;">Sem mensagens no histórico. Digite abaixo para iniciar!</div>`;
            } else {
                messages.forEach(msg => adicionarMensagemWidgetNaTela(msg, false));
            }
        }

        rolarChatWidgetParaBaixo();
    } catch (e) {
        console.error('Erro ao carregar histórico de mensagens:', e.message);
        if (container) {
            container.innerHTML = `
                <div style="padding: 20px; text-align: center; color: #ef4444; font-size: 0.85rem;">
                    Falha ao carregar mensagens.
                </div>
            `;
        }
    }
}

function voltarParaListaChats() {
    waWidgetActiveJid = null;
    if (waWidgetPollInterval) {
        clearInterval(waWidgetPollInterval);
        waWidgetPollInterval = null;
    }
    const chatEl = document.getElementById('wa-widget-chat-view');
    const listEl = document.getElementById('wa-widget-list-view');
    if (chatEl) chatEl.style.display = 'none';
    if (listEl) listEl.style.display = 'flex';
    carregarWidgetChats();
}

function iniciarPollingMensagensWidget(jid) {
    if (waWidgetPollInterval) {
        clearInterval(waWidgetPollInterval);
        waWidgetPollInterval = null;
    }
    if (!jid) return;
    const intervaloMsgs = (waWidgetSocket && waWidgetSocket.connected) ? 15000 : 6000;
    waWidgetPollInterval = setInterval(async () => {
        if (document.hidden) return;
        if (waWidgetActiveJid === jid) {
            try {
                const res = await fetch(`${waWidgetBotBaseUrl}/api/chats/${jid}/messages?token=${waWidgetBotToken}`);
                if (res.ok) {
                    const messages = await res.json();
                    const mc = document.getElementById('wa-widget-messages-container');
                    if (mc) {
                        // Se era o indicador de carregamento, limpa
                        if (mc.innerHTML.includes('fa-spinner')) {
                            mc.innerHTML = '';
                        }
                        if (messages.length === 0 && mc.children.length === 0) {
                            mc.innerHTML = `<div style="text-align: center; font-size: 0.75rem; color: #748897; background: #ffeaa7; padding: 6px 12px; border-radius: 8px; margin: 10px auto; max-width: 80%;">Sem mensagens no histórico. Digite abaixo para iniciar!</div>`;
                        } else {
                            // Se houver mensagens novas, adiciona na tela sem duplicar
                            messages.forEach(msg => adicionarMensagemWidgetNaTela(msg, true));
                        }
                    }
                }
            } catch (e) {
                console.warn('Erro ao atualizar histórico em background:', e.message);
            }
        }
    }, intervaloMsgs);
}

let waWidgetMsgToDelete = null;
let waWidgetMsgFromMe = null;
let waWidgetChatToDelete = null;

function apagarConversaWidget(event, jid) {
    event.stopPropagation();
    waWidgetChatToDelete = jid;
    
    const modal = document.getElementById('wa-widget-confirm-modal');
    const title = document.getElementById('wa-widget-modal-title');
    const text = document.getElementById('wa-widget-modal-text');
    const btnConfirm = document.getElementById('wa-widget-btn-modal-confirm');
    
    if (modal && title && text && btnConfirm) {
        title.innerText = 'Apagar Conversa?';
        text.innerText = 'Deseja realmente apagar esta conversa permanentemente?';
        btnConfirm.innerText = 'Apagar';
        btnConfirm.style.background = '#ef4444';
        btnConfirm.onclick = executarApagarConversaWidget;
        modal.style.display = 'flex';
    }
}

function ocultarConversaWidget(event, jid) {
    event.stopPropagation();
    const modal = document.getElementById('wa-widget-confirm-modal');
    const title = document.getElementById('wa-widget-modal-title');
    const text = document.getElementById('wa-widget-modal-text');
    const btnConfirm = document.getElementById('wa-widget-btn-modal-confirm');
    if (modal && title && text && btnConfirm) {
        title.innerText = 'Arquivar Conversa?';
        text.innerText = 'Deseja realmente ocultar/arquivar esta conversa? Ela reaparecerá automaticamente se houver nova atividade.';
        btnConfirm.innerText = 'Confirmar';
        btnConfirm.style.background = '#00a884';
        btnConfirm.onclick = () => {
            if (waWidgetSocket && waWidgetSocket.connected) {
                waWidgetSocket.emit('hide_chat', { jid: jid, hidden: true });
            } else {
                fetch(`${waWidgetBotBaseUrl}/api/chats/${jid}/hide?token=${waWidgetBotToken}`, { method: 'POST' })
                    .then(res => { if (res.ok) { carregarWidgetChats(true); if (waWidgetActiveJid === jid) voltarParaListaChats(); } })
                    .catch(err => console.error('Erro ao ocultar conversa via HTTP:', err));
            }
            fecharWidgetModal();
        };
        modal.style.display = 'flex';
    }
}

function desarquivarConversaWidget(event, jid) {
    event.stopPropagation();
    const modal = document.getElementById('wa-widget-confirm-modal');
    const title = document.getElementById('wa-widget-modal-title');
    const text = document.getElementById('wa-widget-modal-text');
    const btnConfirm = document.getElementById('wa-widget-btn-modal-confirm');
    if (modal && title && text && btnConfirm) {
        title.innerText = 'Desarquivar Conversa?';
        text.innerText = 'Deseja realmente desarquivar esta conversa?';
        btnConfirm.innerText = 'Confirmar';
        btnConfirm.style.background = '#00a884';
        btnConfirm.onclick = () => {
            if (waWidgetSocket && waWidgetSocket.connected) {
                waWidgetSocket.emit('hide_chat', { jid: jid, hidden: false });
            } else {
                fetch(`${waWidgetBotBaseUrl}/api/chats/${jid}/hide?token=${waWidgetBotToken}&unhide=true`, { method: 'POST' })
                    .then(res => { if (res.ok) carregarWidgetChats(true); })
                    .catch(err => console.error('Erro ao desarquivar conversa via HTTP:', err));
            }
            fecharWidgetModal();
        };
        modal.style.display = 'flex';
    }
}

function toggleWidgetArchivedView() {
    waWidgetExibindoArquivados = !waWidgetExibindoArquivados;
    renderizarListaChats();
}

function executarApagarConversaWidget() {
    if (waWidgetChatToDelete && waWidgetSocket) {
        waWidgetSocket.emit('delete_chat', waWidgetChatToDelete);
    }
    fecharWidgetModal();
}

function fecharWidgetModal() {
    const modal = document.getElementById('wa-widget-confirm-modal');
    if (modal) modal.style.display = 'none';
    waWidgetMsgToDelete = null;
    waWidgetMsgFromMe = null;
    waWidgetChatToDelete = null;
}

function waWidgetFormatDateLabel(date) {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    
    const isSameDay = (d1, d2) => 
        d1.getDate() === d2.getDate() &&
        d1.getMonth() === d2.getMonth() &&
        d1.getFullYear() === d2.getFullYear();
        
    if (isSameDay(date, today)) {
        return 'HOJE';
    } else if (isSameDay(date, yesterday)) {
        return 'ONTEM';
    } else {
        return date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
    }
}

function waWidgetRenderDateHeader(dateStr) {
    const container = document.getElementById('wa-widget-messages-container');
    if (!container) return;
    
    const div = document.createElement('div');
    div.className = 'wa-widget-date-header';
    div.style.zIndex = '10';
    div.style.display = 'flex';
    div.style.justifyContent = 'center';
    div.style.width = '100%';
    div.style.margin = '10px 0';
    div.style.pointerEvents = 'none';
    
    div.innerHTML = `<span style="pointer-events: auto; background: rgba(255, 255, 255, 0.95); color: #64748b; font-size: 0.65rem; font-weight: 700; padding: 4px 10px; border-radius: 6px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); text-transform: uppercase; letter-spacing: 0.5px; border: 1px solid #cbd5e1; display: inline-block;">${dateStr}</span>`;
    
    container.appendChild(div);
}

function adicionarMensagemWidgetNaTela(msg, scroll = true) {
    const container = document.getElementById('wa-widget-messages-container');
    if (!container) return;

    const idExistente = document.getElementById(`wa-msg-${msg.id}`);
    if (idExistente) return;

    // Agrupamento por data (Hoje/Ontem)
    const msgDate = msg.timestamp ? new Date(msg.timestamp) : new Date();
    const dateStr = waWidgetFormatDateLabel(msgDate);
    if (dateStr !== waWidgetLastDateLabel) {
        // Se a mensagem no container era a de histórico vazio, limpa
        if (container.innerHTML.includes('Sem mensagens no histórico')) {
            container.innerHTML = '';
        }
        waWidgetRenderDateHeader(dateStr);
        waWidgetLastDateLabel = dateStr;
    }

    const div = document.createElement('div');
    div.id = `wa-msg-${msg.id}`;
    div.className = `wa-bubble-msg ${msg.fromMe ? 'sent' : 'received'}`;
    
    let contentHtml = '';
    
    // Se tiver imagem, adiciona a tag img
    if (msg.imageUrl) {
        let imgUrl = msg.imageUrl;
        if (imgUrl.startsWith('/media/')) {
            imgUrl = `${waWidgetBotBaseUrl}${imgUrl}`;
        }
        contentHtml += `<img src="${imgUrl}" style="max-width: 100%; border-radius: 8px; margin-bottom: 5px; cursor: pointer; display: block;" onclick="window.parent.postMessage({ type: 'open_image_fullscreen', url: '${imgUrl}' }, '*')" title="Clique para ampliar" /><br>`;
    }
    
    // Se tiver áudio, adiciona a tag audio
    if (msg.audioUrl) {
        let audUrl = msg.audioUrl;
        if (audUrl.startsWith('/media/')) {
            audUrl = `${waWidgetBotBaseUrl}${audUrl}`;
        }
        contentHtml += `<audio controls style="max-width: 100%; margin-bottom: 5px; display: block;"><source src="${audUrl}" type="audio/ogg"></audio><br>`;
    }

    // Se tiver texto e não for apenas o placeholder de imagem/áudio
    const isMediaPlaceholder = msg.text === '📷 Imagem recebida' || msg.text === '🖼️ Imagem' || msg.text === '🎵 Áudio recebido';
    if (msg.text && (!isMediaPlaceholder || (!msg.imageUrl && !msg.audioUrl))) {
        const textHtml = msg.text.replace(/\n/g, '<br>');
        contentHtml += `<span>${textHtml}</span>`;
    }

    contentHtml += `<span class="wa-bubble-time">${msg.time || ''}</span>`;
    
    // Botão de deletar mensagem no Widget (exibido ao passar o mouse)
    contentHtml += `
        <button class="wa-widget-msg-del" onclick="apagarMensagemWidget(event, '${msg.id}', ${msg.fromMe})" title="Apagar mensagem" style="background: none; border: none; color: #ef4444; font-size: 0.75rem; cursor: pointer; opacity: 0; transition: opacity 0.2s; position: absolute; top: 5px; right: 5px; outline: none; padding: 2px; z-index: 10;">
            <i class="fa-solid fa-trash-can"></i>
        </button>
    `;

    div.innerHTML = contentHtml;

    container.appendChild(div);

    if (scroll) {
        rolarChatWidgetParaBaixo();
    }
}

function apagarMensagemWidget(event, msgId, fromMe) {
    event.stopPropagation();
    waWidgetMsgToDelete = msgId;
    waWidgetMsgFromMe = fromMe;
    
    const modal = document.getElementById('wa-widget-confirm-modal');
    const title = document.getElementById('wa-widget-modal-title');
    const text = document.getElementById('wa-widget-modal-text');
    const btnConfirm = document.getElementById('wa-widget-btn-modal-confirm');
    
    if (modal && title && text && btnConfirm) {
        title.innerText = 'Apagar Mensagem?';
        text.innerText = 'Deseja realmente apagar esta mensagem para você e para o cliente?';
        btnConfirm.innerText = 'Apagar';
        btnConfirm.style.background = '#ef4444';
        btnConfirm.onclick = executarApagarMensagemWidget;
        modal.style.display = 'flex';
    }
}

function executarApagarMensagemWidget() {
    if (waWidgetMsgToDelete && waWidgetSocket && waWidgetActiveJid) {
        waWidgetSocket.emit('delete_msg', { jid: waWidgetActiveJid, id: waWidgetMsgToDelete, fromMe: waWidgetMsgFromMe });
    }
    fecharWidgetModal();
}

function rolarChatWidgetParaBaixo() {
    const container = document.getElementById('wa-widget-messages-container');
    if (container) {
        setTimeout(() => {
            container.scrollTop = container.scrollHeight;
        }, 50);
    }
}

function checarEnterMensagemWidget(event) {
    if (event.key === 'Enter') {
        enviarMensagemWidget();
    }
}

async function enviarMensagemWidget() {
    const input = document.getElementById('wa-widget-input');
    if (!input) return;

    const text = input.value.trim();
    if (!text || !waWidgetActiveJid) return;

    input.value = '';

    try {
        const res = await fetch(`${waWidgetBotBaseUrl}/api/send-message?token=${waWidgetBotToken}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jid: waWidgetActiveJid, text })
        });

        if (!res.ok) {
            const errData = await res.json();
            throw new Error(errData.error || `HTTP ${res.status}`);
        }

        const data = await res.json();
        if (waWidgetActiveJid === data.message.jid || data.message.jid === waWidgetActiveJid) {
            adicionarMensagemWidgetNaTela(data.message);
        }
        
        atualizarModoAtendimentoTela(true);
    } catch (e) {
        console.error('Erro ao enviar mensagem no widget:', e.message);
        mostrarToast('Erro ao enviar mensagem: ' + e.message, 'error');
    }
}

async function toggleWidgetAtendimentoManual() {
    if (!waWidgetActiveJid) return;

    const btn = document.getElementById('wa-widget-btn-toggle-mode');
    if (!btn) return;
    const isCurrentlyHuman = btn.innerText === 'Devolver';
    const novoEstado = !isCurrentlyHuman;

    try {
        const res = await fetch(`${waWidgetBotBaseUrl}/api/chats/${waWidgetActiveJid}/toggle-human?token=${waWidgetBotToken}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ atendimentoManual: novoEstado })
        });

        if (res.ok) {
            atualizarModoAtendimentoTela(novoEstado);
        }
    } catch (e) {
        console.error('Erro ao alterar modo do robô no widget:', e.message);
    }
}

function atualizarModoAtendimentoTela(atendimentoManual) {
    const label = document.getElementById('wa-widget-mode-label');
    const btn = document.getElementById('wa-widget-btn-toggle-mode');
    if (!label || !btn) return;

    if (atendimentoManual) {
        label.innerText = 'Humano';
        label.style.background = '#fef3c7';
        label.style.color = '#b45309';
        label.style.border = '1px solid #fde68a';
        
        btn.innerText = 'Devolver';
        btn.style.background = '#ef4444';
    } else {
        label.innerText = 'Robô';
        label.style.background = '#e2e8f0';
        label.style.color = '#475569';
        label.style.border = '1px solid #cbd5e1';

        btn.innerText = 'Assumir';
        btn.style.background = '#25d366';
    }
}

function zerarNotificacoesChat(jid) {
    const chat = waWidgetChats.find(c => c.jid === jid);
    if (chat) {
        chat.unreadCount = 0;
        renderizarListaChats();
        atualizarBadgeUnreadGlobal();
    }
    
    // Envia sinal para o servidor do robô zerar o contador dele também
    if (waWidgetSocket && waWidgetSocket.connected) {
        waWidgetSocket.emit('mark_seen', jid);
    } else if (waWidgetBotBaseUrl && waWidgetBotToken) {
        fetch(`${waWidgetBotBaseUrl}/api/chats/${jid}/messages?token=${waWidgetBotToken}`).catch(() => {});
    }
}

function atualizarBadgeUnreadGlobal() {
    const badge = document.getElementById('wa-widget-badge');
    const bubble = document.getElementById('wa-widget-bubble');
    if (!badge) return;

    const totalUnread = waWidgetChats.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
    badge.innerText = totalUnread;

    if (totalUnread > 0) {
        badge.style.display = 'block';
        if (bubble) bubble.classList.add('wa-pulse-active');
    } else {
        badge.style.display = 'none';
        if (bubble) bubble.classList.remove('wa-pulse-active');
    }
}

function reproduzirSomNotificacaoWidget() {
    const somZapAtivo = localStorage.getItem('admin_som_whatsapp') !== 'false';
    if (somZapAtivo) {
        const somTipo = localStorage.getItem('admin_som_whatsapp_tipo') || localStorage.getItem('admin_som_global') || 'campainha_classica';
        if (somTipo !== 'mudo') {
            const audio = new Audio(getSoundPath(somTipo));
            audio.play().catch(e => console.log('Erro ao tocar som no widget:', e.message));
        }
    }
}

// Dispara a inicialização após um delay
setTimeout(inicializarWhatsAppWidget, 3000);





// --- RASCUNHOS CARDÁPIO DIGITAL NO ADMIN ---
function mostrarRascunhoAdmin(data) {
  const itensHtml = data.itens.map(i => `<li>${i.quantidade}x ${i.nome}</li>`).join('');
  const msgHtml = `
    <div style="text-align: left; background: #2f3542; padding: 15px; border-radius: 10px; border: 1px solid #34495e; color: #ffffff;">
      <p style="margin-bottom: 10px; font-weight: bold; color: #f1c40f;">Mesa ${data.mesa_numero} enviou um rascunho pelo Cardápio Digital:</p>
      <ul style="padding-left: 20px; margin-bottom: 15px; color: #ffffff;">${itensHtml}</ul>
      <p style="font-size: 0.85rem; color: #bdc3c7; border-top: 1px dashed #57606f; padding-top: 10px;">Deseja carregar estes itens no carrinho de lançamento?</p>
    </div>
  `;

  document.getElementById('modal-sistema-titulo').innerText = "📝 RASCUNHO RECEBIDO";
  document.getElementById('modal-sistema-mensagem').innerHTML = msgHtml;
  document.getElementById('modal-sistema-icon').innerText = "";
  
  const btnCancelar = document.getElementById('btn-sistema-cancelar');
  const btnConfirmar = document.getElementById('btn-sistema-confirmar');
  
  btnCancelar.classList.remove('hidden');
  btnCancelar.innerText = "RECUSAR";
  btnCancelar.style.background = "#e74c3c";
  btnCancelar.style.color = "white";
  
  btnConfirmar.innerText = "ACEITAR";
  btnConfirmar.style.background = "#2ecc71";
  btnConfirmar.style.color = "white";

  const modal = document.getElementById('modal-sistema');
  modal.style.display = 'flex';
  document.body.classList.add('modal-open');

  btnConfirmar.onclick = () => {
    modal.style.display = 'none';
    document.body.classList.remove('modal-open');
    aceitarRascunhoAdmin(data);
  };

  btnCancelar.onclick = () => {
    modal.style.display = 'none';
    document.body.classList.remove('modal-open');
    recusarRascunhoAdmin(data);
  };
}

async function aceitarRascunhoAdmin(data) {
  // Notifica o backend para fechar o rascunho
  try {
    const res = await fetch('/api/pedidos/aceitar-rascunho', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mesa_id: data.mesa_id })
    });
    if (!res.ok) throw new Error("Falha na requisição");
  } catch (e) {
    console.warn("Erro ao notificar aceite do rascunho:", e);
  }

  // Prepara os itens para enviar à API diretamente, sem depender do DOM
  const itensParaEnviar = [];
  for (const itemDraft of data.itens) {
    const menuItem = cardapio.find(m => m.id === itemDraft.menu_id);
    if (menuItem) {
      itensParaEnviar.push({
        menu_id: menuItem.id,
        nome: menuItem.nome,
        preco: menuItem.preco,
        quantidade: itemDraft.quantidade,
        observacao: itemDraft.observacoes || ''
      });
    }
  }

  if (itensParaEnviar.length === 0) {
    return mostrarToast("Erro: Itens do rascunho não encontrados no cardápio.", "error");
  }

  const catRasc = typeof obterCategoriaNotificacaoPedido === 'function'
    ? obterCategoriaNotificacaoPedido(data)
    : { icone: '🍽️' };
  const nomeRasc = typeof formatarNomeMesaNotificacao === 'function'
    ? formatarNomeMesaNotificacao(data.mesa_numero, data.is_comanda, data)
    : `Mesa ${data.mesa_numero}`;

  mostrarToast(`${catRasc.icone} Processando rascunho de ${nomeRasc}...`, 'info');

  // Envia diretamente para a rota de pedidos
  try {
    const res = await fetch('/api/pedidos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mesa_id: data.mesa_id,
        garcom_id: 'ADMIN',
        itens: itensParaEnviar,
        cobrar_taxa: true // Assumindo taxa padrão ativada
      })
    });

    if (res.ok) {
      const respData = await res.json();
      window.ultimoPedidoCriadoPeloAdmin = respData.id;
      setTimeout(() => { window.ultimoPedidoCriadoPeloAdmin = null; }, 7000);
      pedidosStatusTaxa[respData.id] = true;
      const resumoRasc = typeof formatarResumoItensNotificacao === 'function'
        ? formatarResumoItensNotificacao(itensParaEnviar)
        : '';
      const sufixoRasc = resumoRasc ? ` — ${resumoRasc}` : '';
      mostrarToast(`${catRasc.icone} Pedido de ${nomeRasc} lançado com sucesso!${sufixoRasc}`);
    } else {
      const err = await res.json();
      mostrarAlerta(err.error || "Erro ao processar pedido", "Erro", "❌");
    }
  } catch (e) {
    console.error("Erro ao enviar pedido do rascunho:", e);
    mostrarAlerta("Erro de conexão ao processar rascunho.", "Erro", "❌");
  }
}

async function recusarRascunhoAdmin(data) {
  const confirmar = await mostrarConfirmacao(`Deseja realmente RECUSAR o rascunho da Mesa ${data.mesa_numero}?`, "Aviso de Recusa", "Sim, Recusar", "Cancelar", "⚠️");
  if (!confirmar) return;

  try {
    const res = await fetch('/api/pedidos/rejeitar-rascunho', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mesa_id: data.mesa_id })
    });
    if (res.ok) {
      mostrarToast(`Rascunho da Mesa ${data.mesa_numero} recusado com sucesso.`, 'success');
    } else {
      mostrarToast('Erro ao recusar rascunho.', 'error');
    }
  } catch (e) {
    mostrarToast('Erro ao se conectar ao servidor.', 'error');
  }
}

// ─── SENTINEL AI: MONITORAMENTO 24H E DIAGNÓSTICO INTELIGENTE ──────────────
let sentinelPollingTimer = null;

async function carregarStatusMonitoramento(manual = false) {
  try {
    const resStatus = await fetch('/api/sentinel/status');
    if (resStatus.ok) {
      const s = await resStatus.json();
      
      const badgeStatus = document.getElementById('sentinel-badge-status');
      const labelStatus = document.getElementById('sentinel-label-status');
      if (badgeStatus && labelStatus) {
        if (s.saude === 'operacional') {
          badgeStatus.style.background = '#dcfce7';
          badgeStatus.style.color = '#166534';
          badgeStatus.style.border = '1px solid #bbf7d0';
          labelStatus.textContent = 'Operacional 24h';
        } else {
          badgeStatus.style.background = '#fef3c7';
          badgeStatus.style.color = '#92400e';
          badgeStatus.style.border = '1px solid #fde68a';
          labelStatus.textContent = 'Atenção Operacional';
        }
      }

      const elLat = document.getElementById('sentinel-db-latencia');
      if (elLat) elLat.textContent = `${s.latencia_db_ms} ms`;

      const elDbTipo = document.getElementById('sentinel-db-tipo');
      if (elDbTipo) elDbTipo.textContent = s.banco_tipo;

      const elUp = document.getElementById('sentinel-uptime');
      if (elUp) elUp.textContent = s.uptime_formatado;

      const elMem = document.getElementById('sentinel-memoria');
      if (elMem) elMem.textContent = `${s.memoria_rss_mb} MB`;

      const elPed = document.getElementById('sentinel-pedidos-ativos');
      if (elPed) elPed.textContent = s.pedidos_ativos;

      const elInc = document.getElementById('sentinel-incidentes-hoje');
      if (elInc) elInc.textContent = s.incidentes_hoje;

      const groqBadge = document.getElementById('sentinel-groq-badge');
      if (groqBadge) {
        if (s.groq_ativo) {
          groqBadge.textContent = 'IA Groq Conectada (Llama 3.3)';
          groqBadge.style.background = '#ede9fe';
          groqBadge.style.color = '#6d28d9';
        } else {
          groqBadge.textContent = 'Motor Local Fallback (Sem Chave)';
          groqBadge.style.background = '#f1f5f9';
          groqBadge.style.color = '#64748b';
        }
      }
    }

    const resLogs = await fetch('/api/sentinel/logs');
    if (resLogs.ok) {
      const logs = await resLogs.json();
      renderizarLogsSentinel(logs);
    }

    if (manual) {
      mostrarToast('Métricas do Sentinel AI atualizadas com sucesso!', 'sucesso');
    }
  } catch (err) {
    console.error('Erro ao carregar métricas do Sentinel AI:', err);
    if (manual) mostrarAlerta('Falha ao comunicar com o Sentinel AI.', 'Erro', '❌');
  }
}

function renderizarLogsSentinel(logs) {
  const tbody = document.getElementById('sentinel-logs-tbody');
  if (!tbody) return;

  if (!Array.isArray(logs) || logs.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; padding: 35px 20px; color: #166534; background: #f0fdf4;">
          <i class="fa-solid fa-circle-check" style="font-size: 2rem; color: #22c55e; display: block; margin-bottom: 8px;"></i>
          <b>Nenhum incidente registrado!</b><br>
          <span style="font-size: 0.8rem; color: #64748b;">Todos os subsistemas do GarçomExpress estão operando com 100% de estabilidade.</span>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = logs.map(l => {
    const dataObj = new Date(l.created_at);
    const dataStr = dataObj.toLocaleDateString('pt-BR');
    const horaStr = dataObj.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    let badgeGravidade = '';
    if (l.gravidade === 'critica') {
      badgeGravidade = '<span style="background: #fee2e2; color: #dc2626; padding: 3px 8px; border-radius: 4px; font-weight: bold; font-size: 0.75rem;">Crítica</span>';
    } else if (l.gravidade === 'info') {
      badgeGravidade = '<span style="background: #e0f2fe; color: #0284c7; padding: 3px 8px; border-radius: 4px; font-weight: bold; font-size: 0.75rem;">Info</span>';
    } else {
      badgeGravidade = '<span style="background: #fef3c7; color: #d97706; padding: 3px 8px; border-radius: 4px; font-weight: bold; font-size: 0.75rem;">Atenção</span>';
    }

    return `
      <tr style="border-bottom: 1px solid #f1f5f9; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='white'">
        <td style="padding: 10px 12px; color: #64748b; font-size: 0.8rem; font-weight: 500;">
          ${dataStr} <b style="color: #0f172a;">${horaStr}</b>
        </td>
        <td style="padding: 10px 12px; font-weight: bold; color: #334155; font-size: 0.8rem;">
          <span style="background: #f1f5f9; padding: 2px 6px; border-radius: 4px; border: 1px solid #e2e8f0;">${l.modulo}</span>
        </td>
        <td style="padding: 10px 12px;">
          ${badgeGravidade}
        </td>
        <td style="padding: 10px 12px; color: #1e293b; max-width: 250px; word-break: break-word;">
          <div style="font-weight: 600; font-size: 0.83rem;">${l.mensagem || '--'}</div>
          ${l.detalhes ? `<div style="font-size: 0.75rem; color: #64748b; margin-top: 2px;">${l.detalhes}</div>` : ''}
        </td>
        <td style="padding: 10px 12px; color: #4338ca; background: #faf5ff; font-size: 0.82rem; line-height: 1.4; border-left: 2px solid #a855f7;">
          <div style="display: flex; gap: 6px; align-items: flex-start;">
            <i class="fa-solid fa-robot" style="margin-top: 3px; color: #9333ea;"></i>
            <div>${l.diagnostico_ia || 'Diagnóstico em processamento...'}</div>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

async function testarIASentinel() {
  const btn = document.getElementById('btn-testar-sentinel-ia');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Consultando IA...';
  }

  try {
    const res = await fetch('/api/sentinel/testar-ia', { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      Swal.fire({
        title: '🧪 Diagnóstico Sentinel AI',
        html: `
          <div style="text-align: left; font-size: 0.9rem; line-height: 1.5; color: #334155;">
            <p><b>Modelo Utilizado:</b> <span style="color: #6d28d9; font-weight: bold;">${data.modelo}</span></p>
            <div style="background: #f5f3ff; border: 1.5px solid #c4b5fd; border-radius: 8px; padding: 12px; margin-top: 10px; color: #4c1d95;">
              <b>Resposta da IA:</b><br>
              ${data.diagnostico}
            </div>
            <p style="font-size: 0.78rem; color: #64748b; margin-top: 10px;">
              ✓ O teste foi concluído com sucesso e gravado na linha do tempo do painel.
            </p>
          </div>
        `,
        icon: 'success',
        confirmButtonColor: '#8b5cf6',
        confirmButtonText: 'Entendido'
      });
      await carregarStatusMonitoramento();
    } else {
      mostrarAlerta(data.error || 'Erro no teste da IA.', 'Falha', '❌');
    }
  } catch (err) {
    mostrarAlerta('Erro ao conectar ao Sentinel AI.', 'Erro', '❌');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-flask"></i> Testar Diagnóstico IA';
    }
  }
}

async function salvarChaveGroqSentinel() {
  const input = document.getElementById('input-sentinel-groq-key');
  const chave = input ? input.value.trim() : '';

  try {
    const res = await fetch('/api/sentinel/salvar-chave-groq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chave })
    });
    if (res.ok) {
      if (input) input.value = '';
      mostrarToast(chave ? 'Chave da Groq salva com sucesso!' : 'Chave da Groq removida.', 'sucesso');
      await carregarStatusMonitoramento();
    } else {
      mostrarAlerta('Erro ao salvar chave da Groq.', 'Erro', '❌');
    }
  } catch (err) {
    mostrarAlerta('Erro de conexão ao salvar chave.', 'Erro', '❌');
  }
}

async function limparLogsSentinel() {
  const confirmar = await mostrarConfirmacao(
    'Deseja realmente limpar todo o histórico de ocorrências do Sentinel AI?',
    'Limpar Histórico',
    'Sim, Limpar',
    'Cancelar',
    '🗑️'
  );
  if (!confirmar) return;

  try {
    const res = await fetch('/api/sentinel/limpar-logs', { method: 'POST' });
    if (res.ok) {
      mostrarToast('Histórico do Sentinel limpo com sucesso!', 'sucesso');
      await carregarStatusMonitoramento();
    } else {
      mostrarAlerta('Erro ao limpar histórico.', 'Erro', '❌');
    }
  } catch (err) {
    mostrarAlerta('Erro de conexão ao limpar histórico.', 'Erro', '❌');
  }
}

window.carregarStatusMonitoramento = carregarStatusMonitoramento;
window.testarIASentinel = testarIASentinel;
window.salvarChaveGroqSentinel = salvarChaveGroqSentinel;
window.limparLogsSentinel = limparLogsSentinel;

// Telemetria inteligente para o Sentinel AI (silenciosa e otimizada)
window.addEventListener('error', function(event) {
  try {
    if (!event || !event.message) return;
    if (!localStorage.getItem('admin_token')) return;
    if (event.filename && !event.filename.includes(window.location.host) && !event.filename.startsWith('/')) return;
    
    const agora = Date.now();
    if (window._ultimoEnvioTelemetriaSentinel && (agora - window._ultimoEnvioTelemetriaSentinel < 30000)) return;
    window._ultimoEnvioTelemetriaSentinel = agora;

    fetch('/api/sentinel/telemetria', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modulo: 'ADMIN_FRONTEND',
        gravidade: 'atencao',
        mensagem: String(event.message).slice(0, 250),
        detalhes: `${event.filename || 'app'}:${event.lineno || 0}:${event.colno || 0}`
      })
    }).catch(function() {});
  } catch (e) {}
});
