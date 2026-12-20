const API_BASE_URL = 'https://garconnexpress.vercel.app';

(function detectarVersaoAndroid() {
  try {
    const match = navigator.userAgent.match(/Android\s+([0-9]+)/i);
    const version = match ? parseInt(match[1], 10) : null;
    if (version && version >= 15) {
      document.documentElement.classList.add('android-edge-to-edge');
      document.documentElement.classList.remove('android-legacy');
    } else {
      document.documentElement.classList.add('android-legacy');
      document.documentElement.classList.remove('android-edge-to-edge');
    }
  } catch(e) {}
})();

function exibirTelaCarregamentoSistema(titulo = 'Carregando...', mensagem = 'Aguarde um instante enquanto preparamos o aplicativo.') {
  let modal = document.getElementById('screen-loading-overlay');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'screen-loading-overlay';
    modal.style.cssText = `
      position: fixed; inset: 0; width: 100vw; height: 100vh;
      background: linear-gradient(135deg, #0f172a, #1e293b);
      z-index: 9999999; display: flex; flex-direction: column;
      align-items: center; justify-content: center; padding: 24px;
      box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif;
    `;
    document.body.appendChild(modal);
  }

  modal.innerHTML = `
    <div style="background: rgba(30, 41, 59, 0.95); border: 1px solid rgba(255,255,255,0.12); border-radius: 24px; padding: 36px 28px; max-width: 380px; width: 100%; text-align: center; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.6); backdrop-filter: blur(16px); box-sizing: border-box;">
      <div style="position: relative; width: 70px; height: 70px; margin: 0 auto 20px auto; display: flex; align-items: center; justify-content: center;">
        <div style="position: absolute; inset: 0; border: 4px solid rgba(230,126,34,0.2); border-top: 4px solid #e67e22; border-radius: 50%; animation: spinOverlay 0.8s linear infinite;"></div>
        <span style="font-size: 2rem; user-select: none;">⚡</span>
      </div>
      <style>
        @keyframes spinOverlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
      </style>
      <h2 style="margin: 0 0 8px 0; font-size: 1.35rem; font-weight: 800; color: #f8fafc; text-transform: uppercase; letter-spacing: 0.5px;">${titulo}</h2>
      <p style="margin: 0; font-size: 0.9rem; color: #94a3b8; line-height: 1.5;">${mensagem}</p>
    </div>
  `;
  modal.style.display = 'flex';
}

function ocultarTelaCarregamentoSistema() {
  const modal = document.getElementById('screen-loading-overlay');
  if (modal) modal.style.display = 'none';
}

let isNativeApp = (window.Capacitor && window.Capacitor.isNativePlatform()) || 
                  navigator.userAgent.includes('Capacitor') || 
                  navigator.userAgent.includes('GarconnExpress') || 
                  window.location.protocol === 'capacitor:' || 
                  (window.location.hostname === 'localhost' && (window.location.protocol === 'http:' || window.location.protocol === 'https:') && !window.location.port);

if (isNativeApp && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(registrations => {
    for (const registration of registrations) {
      registration.unregister().then(success => {
        if (success) console.log("🧹 Service Worker antigo desregistrado com sucesso no ambiente nativo!");
      });
    }
  });
}

// Interceptador global do fetch para colocar a API_BASE_URL no app nativo e adicionar Authorization Header
const originalFetch = window.fetch;
let _encerrandoSessao401Churrasco = false;
window.fetch = async (...args) => {
    let url = args[0];
    const token = localStorage.getItem('churrasqueiro_token');
    
    // Se for app nativo e a URL for interna, coloca a API_BASE_URL na frente
    if (isNativeApp && typeof url === 'string' && url.startsWith('/api/')) {
        url = API_BASE_URL + url;
        args[0] = url;
    }

    if (token) {
        if (!args[1]) args[1] = {};
        if (!args[1].headers) args[1].headers = {};
        args[1].headers['Authorization'] = `Bearer ${token}`;
    }

    const method = (args[1] && args[1].method) ? args[1].method.toUpperCase() : 'GET';
    const isMutatingCall = (method === 'POST' || method === 'PUT' || method === 'DELETE') && typeof url === 'string' && url.includes('/api/');
    if (isMutatingCall && typeof showLoading === 'function') {
        showLoading(true, 'Processando...');
    }

    try {
        const response = await originalFetch(...args);

        // Se sessão expirar ou for invalidada pelo servidor (401)
        const reqUrlStr = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url ? args[0].url : '');
        if (response.status === 401 && !reqUrlStr.includes('/api/login') && !reqUrlStr.includes('/api/admin/login')) {
            if (!_encerrandoSessao401Churrasco) {
                _encerrandoSessao401Churrasco = true;
                let motivo401 = 'Sessão expirada ou encerrada pelo servidor.';
                try {
                    const errBody = await response.clone().json();
                    if (errBody && errBody.error) motivo401 = String(errBody.error);
                } catch (e) {}
                console.warn(`⚠️ Sessão encerrada (401) em [${reqUrlStr}]: ${motivo401}`);
                try {
                    sessionStorage.setItem('churrasqueiro_ultimo_logout_motivo', motivo401);
                } catch (e) {}
                localStorage.removeItem('churrasqueiro_logado');
                localStorage.removeItem('churrasqueiro_token');
                window.location.reload();
            }
        }
        return response;
    } catch (error) {
        console.error("❌ ERRO DE REDE/FETCH:", error, "URL:", args[0]);
        throw error;
    } finally {
        if (isMutatingCall && typeof showLoading === 'function') {
            showLoading(false);
        }
    }
};

let pusher;
let canal;
let timeoutPusher;
const container = document.getElementById('pedidos-container');
const somTiposDisponiveis = ['original', 'campainha_classica', 'sino_moderno', 'alerta_digital', 'alerta_urgente', 'suave', 'sino_cristal', 'alerta_moderno'];
const audiosNotificacao = {};
function inicializarAudios() {
  for (const som of somTiposDisponiveis) {
    const audio = new Audio(getSoundPath(som));
    audio.preload = 'auto';
    audio.load();
    audiosNotificacao[som] = audio;
  }
}
inicializarAudios();
const statusConexao = document.getElementById('status-conexao');

let somAtivo = localStorage.getItem('churrasqueiro_som_ativo') !== 'false';
let audioDesbloqueado = false;

let churrasqueiroPausado = localStorage.getItem('churrasqueiro_pausado') === 'true';
let _ultimoToggleLocalFilaChurrasqueiro = 0;
let _ultimaNotificacaoStatusChurrasqueiro = 0;

function atualizarInterfaceFilaChurrasqueiro() {
    const check = document.getElementById('check-fila');
    const label = document.getElementById('label-fila');
    const slider = document.getElementById('slider-fila') || (check && check.nextElementSibling);
    const pausaScreen = document.getElementById('pausa-screen');
    const pedidosContainer = document.getElementById('pedidos-container');

    if (check) check.checked = !churrasqueiroPausado;
    if (label) {
        label.innerText = !churrasqueiroPausado ? 'FILA ON' : 'PAUSA';
        label.style.color = !churrasqueiroPausado ? '#2ecc71' : '#e74c3c';
    }
    if (slider) {
        slider.style.backgroundColor = !churrasqueiroPausado ? '#2ecc71' : '#e74c3c';
    }

    if (churrasqueiroPausado) {
        if (pausaScreen) pausaScreen.style.display = 'flex';
        if (pedidosContainer) pedidosContainer.style.display = 'none';
    } else {
        if (pausaScreen) pausaScreen.style.display = 'none';
        if (pedidosContainer) pedidosContainer.style.display = 'grid';
    }
}

async function toggleFilaChurrasqueiro() {
    churrasqueiroPausado = !churrasqueiroPausado;
    const now = Date.now();
    _ultimoToggleLocalFilaChurrasqueiro = now;
    _ultimaNotificacaoStatusChurrasqueiro = now;
    localStorage.setItem('churrasqueiro_pausado', churrasqueiroPausado);
    atualizarInterfaceFilaChurrasqueiro();

    const statusTexto = churrasqueiroPausado ? "⏸️ Modo Pausa ativado (Fora da Fila)" : "🟢 Você está na Fila de Atendimento!";
    mostrarToast(statusTexto, churrasqueiroPausado ? 'warning' : 'success');

    if (!churrasqueiroPausado) {
        carregarPedidos();
    }

    try {
        const token = localStorage.getItem('churrasqueiro_token');
        await fetch('/api/setor/toggle-fila', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { 'Authorization': `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
                app_type: 'churrasqueiro',
                pausado: churrasqueiroPausado,
                endpoint: window._ultimoTokenFcm || null
            })
        });
    } catch (err) {
        console.warn('⚠️ Erro ao atualizar status de fila no servidor:', err);
    }
}

async function sincronizarStatusFilaServidorChurrasqueiro() {
    try {
        const token = localStorage.getItem('churrasqueiro_token');
        if (!token) return;
        const res = await fetch('/api/setor/status-fila?app_type=churrasqueiro');
        const data = await res.json();
        if (data && data.success) {
            const wasPausado = churrasqueiroPausado;
            churrasqueiroPausado = !!data.pausado;
            localStorage.setItem('churrasqueiro_pausado', churrasqueiroPausado);
            atualizarInterfaceFilaChurrasqueiro();
            if (wasPausado && !churrasqueiroPausado) {
                carregarPedidos();
            }
        }
    } catch (err) {
        console.warn('⚠️ Erro ao obter status de fila do servidor:', err);
    }
}

function atualizarIconeSom() {
    const check = document.getElementById('check-som');
    const label = document.getElementById('label-som');
    if (check) check.checked = somAtivo;
    if (label) {
        label.innerText = somAtivo ? '🔔 SOM' : '🔕 MUDO';
        label.style.color = somAtivo ? '#2ecc71' : '#bdc3c7';
    }
    for (const som in audiosNotificacao) {
      if (audiosNotificacao[som]) {
        audiosNotificacao[som].muted = !somAtivo;
      }
    }
}

function alternarSom() {
    const check = document.getElementById('check-som');
    somAtivo = check ? check.checked : !somAtivo;
    localStorage.setItem('churrasqueiro_som_ativo', somAtivo);
    atualizarIconeSom();
    
    // Notificação visual (balão/toast)
    mostrarToast(somAtivo ? "🔊 Som Ativado" : "🔇 Som Desativado");

    // Testa o som ao ativar
    if (somAtivo) {
        tocarCampainha();
    }
}

function tocarCampainha() {
    if (churrasqueiroPausado) return;
    if (document.hidden) return; // Android FCM toca o som pesado quando oculto

    const somTipo = localStorage.getItem('churrasqueiro_som_global') || 'sino_moderno';
    if (somTipo === 'mudo') return;

    if (somAtivo) {
        let audioObj = audiosNotificacao[somTipo];
        if (!audioObj) {
            audioObj = new Audio(getSoundPath(somTipo));
            audiosNotificacao[somTipo] = audioObj;
        }
        audioObj.muted = false;
        audioObj.currentTime = 0;
        audioObj.play().then(() => {
            audioDesbloqueado = true;
        }).catch(err => {
            console.log('Áudio bloqueado:', err);
            const fallbackAudio = new Audio(getSoundPath(somTipo));
            fallbackAudio.muted = false;
            fallbackAudio.play().catch(e => console.error(e));
        });
    }
}

function getSoundPath(somTipo) {
  if (somTipo === 'original') {
    return 'notificacao.mp3';
  }
  const file = somTipo ? `${somTipo}.wav` : 'sino_moderno.wav';
  return `sons/${file}`;
}

async function carregarSomGlobalChurrasco() {
  try {
    const res = await fetch('/api/config/som-global');
    const data = await res.json();
    if (data.success) {
      localStorage.setItem('churrasqueiro_som_global', data.somChurrasco || 'sino_moderno');
    }
  } catch (err) {
    console.error('Erro ao carregar som global churrasqueiro:', err);
  }
}

let pedidosAtrasadosNotificados = new Set();

// Elemento auxiliar global para evitar erro com o bind do clique
const audioNotificacao = new Audio('/notificacao.mp3');

function solicitarPermissaoNotificacao() {
    if ("Notification" in window) Notification.requestPermission();
}

function exibirNotificacaoNativa(tit, msg, tagId = 'geral') {
    if ("Notification" in window && Notification.permission === "granted") {
        const n = new Notification(tit, {
            body: msg,
            tag: tagId,
            renotify: true
        });
        n.onclick = () => {
            window.focus();
        };
    }
}

function isItemFuncionarioSetor(item) {
    if (!item) return false;
    const mesaTipo = String(item.mesa_tipo || item.tipo || '').toLowerCase().trim();
    const mesaRaw = String(item.mesa_numero || item.mesa || '').trim();
    return Boolean(item.is_funcionario) || mesaTipo === 'funcionario' || /^(funcion[aá]rio|func|staff|f-)\b/i.test(mesaRaw);
}

function formatarLabelPedidoSetor(dados = {}, pedidoId = null, incluirIdNoBalcao = true) {
    const d = dados || {};
    const pId = String(pedidoId || d.pedido_id || d.id || '').trim();
    const mesaRaw = String(d.mesa_numero || d.mesa || '').trim();
    const garcomRaw = String(d.garcom_id || '').trim();
    const mesaTipo = String(d.mesa_tipo || '').toLowerCase().trim();
    const isDelivery = garcomRaw === 'DELIVERY' || /^delivery\b/i.test(mesaRaw);
    const isFunc = Boolean(d.is_funcionario) || mesaTipo === 'funcionario' || /^(funcion[aá]rio|func|staff|f-)\b/i.test(mesaRaw);

    if (isDelivery) {
        if (pId && !mesaRaw.includes('#' + pId)) return `DELIVERY #${pId}`;
        return mesaRaw || 'DELIVERY';
    }
    if (isFunc) {
        const nomeLimpo = d.funcionario_nome || mesaRaw.replace(/^((funcion[aá]rio|func|staff|f-)\s*:?\s*)+/gi, '').trim() || 'Colaborador';
        const base = `Funcionário: ${nomeLimpo}`;
        return (incluirIdNoBalcao && pId && !base.includes('#' + pId)) ? `${base} (#${pId})` : base;
    }

    const isBalcao = mesaTipo === 'balcao' || !mesaRaw || /^(comanda\s*)?balc[aã]o\b/i.test(mesaRaw);
    if (isBalcao) {
        if (/^comanda\s*balc[aã]o\b/i.test(mesaRaw) || (mesaRaw && !/^balc[aã]o$/i.test(mesaRaw))) {
            return (incluirIdNoBalcao && pId && !mesaRaw.includes('#' + pId)) ? `${mesaRaw} (#${pId})` : mesaRaw;
        }
        return (incluirIdNoBalcao && pId) ? `BALCÃO #${pId}` : 'BALCÃO';
    }

    if (Number(d.is_comanda) === 1 || /^comanda\b/i.test(mesaRaw)) {
        return /^comanda\b/i.test(mesaRaw) ? mesaRaw : `Comanda ${mesaRaw}`;
    }
    if (/^mesa\b/i.test(mesaRaw)) {
        return mesaRaw;
    }
    return `Mesa ${mesaRaw}`;
}

async function dispararNotificacaoLocalNativa(titulo, mensagem, opcoes = {}) {
    const pId = opcoes.pedidoId ? String(opcoes.pedidoId).trim() : '';
    const tagId = opcoes.tagId || (pId ? `atraso-churrasco-${pId}` : 'atraso-churrasco');

    if (isNativeApp && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) {
        try {
            const { LocalNotifications } = window.Capacitor.Plugins;
            if (typeof LocalNotifications.checkPermissions === 'function') {
                let perm = await LocalNotifications.checkPermissions();
                if (perm && perm.display !== 'granted' && typeof LocalNotifications.requestPermissions === 'function') {
                    perm = await LocalNotifications.requestPermissions();
                }
                if (perm && perm.display === 'denied') return;
            }
            const somGlobal = localStorage.getItem('churrasqueiro_som_global') || 'sino_moderno';
            const channelId = opcoes.channelId || (somGlobal !== 'mudo' ? `churrasqueiro_canal_${somGlobal}` : 'pedidos');
            const soundName = opcoes.sound !== undefined ? opcoes.sound : (somGlobal === 'original' ? 'notificacao' : (somGlobal === 'mudo' ? '' : somGlobal));
            const notifNumId = ((Math.abs(parseInt(pId, 10) || 0) % 90000) + 10000) || (Math.floor(Date.now() % 90000) + 10000);
            await LocalNotifications.schedule({
                notifications: [{
                    id: notifNumId,
                    title: titulo,
                    body: mensagem,
                    channelId,
                    ...(soundName ? { sound: soundName } : {}),
                    smallIcon: 'ic_stat_notification',
                    extra: { event: 'pedido-atrasado-churrasco', pedido_id: pId }
                }]
            });
            return;
        } catch (errLoc) {
            console.warn('⚠️ Falha ao agendar LocalNotifications no Churrasqueiro:', errLoc);
        }
    }

    if (!isNativeApp && typeof exibirNotificacaoNativa === 'function') {
        exibirNotificacaoNativa(titulo, mensagem, tagId);
    }
}

async function notificarAtrasoForeground(opcoes = {}) {
    if (churrasqueiroPausado) return false;
    const pId = opcoes.pedidoId ? String(opcoes.pedidoId).trim() : '';
    const dadosBase = Object.assign({}, opcoes.dados || {}, { pedido_id: pId });
    const labelMesa = opcoes.mesa || formatarLabelPedidoSetor(dadosBase, pId, true);
    const bodyFallback = opcoes.body || (pId ? `O pedido #${pId} (${labelMesa}) do churrasco está aguardando há mais de 25 minutos!` : `${labelMesa} está aguardando há mais de 25 minutos!`);
    const titleFinal = opcoes.title || '⚠️ ATRASO NA CHURRASQUEIRA';
    const atrasoKey = pId ? `atraso_${pId}` : `atraso_${normalizarTextoToast(bodyFallback)}`;

    if (jaAlertouPedidoRecentemente(atrasoKey, 180000)) {
        return false;
    }
    marcarPedidoAlertado(atrasoKey);
    if (pId) pedidosAtrasadosNotificados.add(pId);

    const isBalcaoAtraso = !dadosBase.mesa_numero || String(dadosBase.mesa_tipo || '').toLowerCase() === 'balcao' || /\bbalc[aã]o\b/i.test(labelMesa);
    const toastExibido = dispararToastSistema(
        'pedido-atrasado-churrasco',
        { ...dadosBase, mesa: labelMesa, mesa_numero: labelMesa, pedido_id: pId, is_balcao: isBalcaoAtraso, mensagem: bodyFallback },
        bodyFallback,
        'error'
    );

    if (toastExibido && deveTocarSom('pedido-atrasado-churrasco')) {
        tocarSomNotificacao('campainha');
    }
    if (isNativeApp && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics) {
        try { await window.Capacitor.Plugins.Haptics.vibrate(); } catch (e) {}
    }

    const msgNativa = pId && !bodyFallback.includes('#' + pId)
        ? (/\bbalc[aã]o\b/i.test(bodyFallback) ? bodyFallback.replace(/\b(balc[aã]o)\b/i, `$1 #${pId}`) : `#${pId} • ${bodyFallback}`)
        : bodyFallback;
    await dispararNotificacaoLocalNativa(titleFinal, msgNativa, {
        pedidoId: pId,
        channelId: opcoes.channelId,
        sound: opcoes.sound
    });
    return true;
}

function tocarSomNotificacao(tipo = 'campainha') {
    tocarCampainha();
}

const _ultimosToastsExibidos = new Map();
function normalizarTextoToast(str) {
  if (!str) return '';
  return str.toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, '')
    .trim();
}

function mostrarToast(msg, tipo = 'success', titulo = '', duracao = 5000) {
    const msgNormalizada = normalizarTextoToast(msg);
    const agora = Date.now();
    
    for (const [key, value] of _ultimosToastsExibidos.entries()) {
        if (agora - value > 4000) {
            _ultimosToastsExibidos.delete(key);
            continue;
        }
        const keyNormalizada = normalizarTextoToast(key);
        if (msgNormalizada === keyNormalizada || 
            (msgNormalizada.length >= 10 && keyNormalizada.includes(msgNormalizada)) ||
            (keyNormalizada.length >= 10 && msgNormalizada.includes(keyNormalizada))) {
            console.log('⚠️ Ignorando toast duplicado (comparação inteligente):', msg);
            return;
        }
    }
    _ultimosToastsExibidos.set(msg, agora);

    if (typeof adicionarNotificacaoPainel === 'function') adicionarNotificacaoPainel(msg, titulo, tipo);
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    const t = document.createElement('div');
    let classeTipo = tipo;
    if (tipo === 'sucesso') classeTipo = 'success';
    if (tipo === 'erro' || tipo === 'cancelado') classeTipo = 'error';
    
    t.className = `toast-notificacao ${classeTipo}`;
    
    const icones = {
        success: '✅',
        error: '❌',
        warning: '⚠️',
        info: 'ℹ️'
    };

    const html = `
        <div class="toast-icon">${icones[classeTipo] || '🔔'}</div>
        <div class="toast-content">
            ${titulo ? `<strong class="toast-title">${titulo}</strong>` : ''}
            <span class="toast-msg">${msg}</span>
        </div>
        <button class="toast-close">&times;</button>
    `;

    t.innerHTML = html;
    container.appendChild(t);

    if (!isNativeApp && document.hidden && typeof exibirNotificacaoNativa === 'function') {
        exibirNotificacaoNativa(titulo || (classeTipo.toUpperCase() + ": " + (icones[classeTipo] || "")), msg, 'toast-' + Date.now());
    }

    setTimeout(() => t.classList.add('show'), 10);

    const autoClose = setTimeout(() => fecharToast(t), duracao);

    t.querySelector('.toast-close').onclick = () => {
        clearTimeout(autoClose);
        fecharToast(t);
    };
}

function fecharToast(el) {
    el.classList.remove('show');
    setTimeout(() => { if (el.parentNode) el.remove(); }, 400);
}

// IDs de pedidos do churrasco já conhecidos (para detectar novos com segurança)
let _churrascoPedidosConhecidos = null;
let _primeiroCarregamentoChurrasco = true;
// IDs já notificados pelo FCM (evita tocar o som duas vezes se for notificado via Push em background)
const _fcmPedidosJaNotificados = new Set();
const _churrascoAlertasRecentes = new Map();
let _carregandoPedidosInFlight = null;
let _recarregarPedidosPendente = false;
let _pendenteVerificarNovosChurrasco = false;
let _pendenteFreshCaixaChurrasco = false;
const _churrascoRetryDelays = [10000, 20000, 40000, 60000];
let _churrascoRetryAttempt = 0;
let _churrascoRetryTimeout = null;
let _ultimoAlertaCaixaChurrascoKey = '';
let _ultimoAlertaCaixaChurrascoAt = 0;

function jaAlertouPedidoRecentemente(chave, janelaMs = 8000) {
    if (!chave) return false;
    const ts = _churrascoAlertasRecentes.get(String(chave));
    return Boolean(ts && (Date.now() - ts) < janelaMs);
}

function marcarPedidoAlertado(chave) {
    if (!chave) return;
    const agora = Date.now();
    _churrascoAlertasRecentes.set(String(chave), agora);
    if (_churrascoAlertasRecentes.size > 100) {
        for (const [k, t] of _churrascoAlertasRecentes.entries()) {
            if (agora - t > 60000) _churrascoAlertasRecentes.delete(k);
        }
    }
}

function agendarCarregarPedidos(verificarNovos = false, freshCaixa = false) {
    if (verificarNovos) _pendenteVerificarNovosChurrasco = true;
    if (freshCaixa) _pendenteFreshCaixaChurrasco = true;
    clearTimeout(timeoutPusher);
    timeoutPusher = setTimeout(() => {
        const flag = _pendenteVerificarNovosChurrasco;
        const fresh = _pendenteFreshCaixaChurrasco;
        _pendenteVerificarNovosChurrasco = false;
        _pendenteFreshCaixaChurrasco = false;
        carregarPedidos({ verificarNovos: flag, freshCaixa: fresh });
    }, 60);
}

async function carregarPedidos(opcoes = {}) {
    if (!localStorage.getItem('churrasqueiro_token') || !localStorage.getItem('churrasqueiro_logado')) {
        return;
    }
    if (churrasqueiroPausado) {
        atualizarInterfaceFilaChurrasqueiro();
        return;
    }
    const { verificarNovos = false, freshCaixa = false } = opcoes;
    if (_carregandoPedidosInFlight) {
        _recarregarPedidosPendente = true;
        if (verificarNovos) _pendenteVerificarNovosChurrasco = true;
        if (freshCaixa) _pendenteFreshCaixaChurrasco = true;
        return await _carregandoPedidosInFlight;
    }

    const container = document.getElementById('pedidos-container');
    if (_primeiroCarregamentoChurrasco) {
        if (typeof showLoading === 'function') {
            showLoading(true, 'Carregando pedidos...');
        }
    }

    _carregandoPedidosInFlight = (async () => {
    clearTimeout(_churrascoRetryTimeout);
    _churrascoRetryTimeout = null;
    try {
        const [caixaRes, pedidosRes] = await Promise.all([
            fetch(`/api/caixa/status?t=${Date.now()}${freshCaixa ? '&fresh=1' : ''}`, { cache: 'no-store' }),
            fetch('/api/pedidos/churrasco')
        ]);
        
        const closedScreen = document.getElementById('closed-screen');
        const header = document.getElementById('main-header');

        if (caixaRes.ok) {
            const caixa = await caixaRes.json();
            if (!caixa) {
                _churrascoRetryAttempt = 0;
                if (container) container.style.display = 'none';
                if (closedScreen) closedScreen.style.display = 'flex';
                if (header) header.style.display = 'none';
                document.body.style.overflow = 'hidden';
                if (typeof limparNotificacoes === 'function') limparNotificacoes();
                return;
            }
        }

        if (container) container.style.display = 'grid';
        if (closedScreen) closedScreen.style.display = 'none';
        if (header) {
            header.style.display = '';
            header.style.opacity = '1';
        }
        document.body.style.overflow = '';
        
        if (pedidosRes.ok) {
            if (caixaRes.ok) _churrascoRetryAttempt = 0;
            const itens = await pedidosRes.json();
            const itensValidos = Array.isArray(itens) ? itens : [];

            if (_churrascoPedidosConhecidos !== null) {
                const idsAtuais = new Set(itensValidos.map(i => String(i.pedido_id)));
                const novosIds = [...idsAtuais].filter(id => !_churrascoPedidosConhecidos.has(String(id)));
                const idsParaAlertar = novosIds.filter(id => !_fcmPedidosJaNotificados.has(String(id)) && !jaAlertouPedidoRecentemente(id));
                if (idsParaAlertar.length > 0) {
                    idsParaAlertar.forEach(marcarPedidoAlertado);
                    console.log(`🍢 [Churrasco] Novos pedidos detectados pela API: ${idsParaAlertar.join(', ')}`);
                    const primeiroNovo = itensValidos.find(i => idsParaAlertar.includes(String(i.pedido_id)));
                    const pedidoIdNovo = primeiroNovo?.pedido_id || idsParaAlertar[0];
                    const isBalcaoNovo = !primeiroNovo?.mesa_numero ||
                      String(primeiroNovo?.mesa_tipo || '').toLowerCase() === 'balcao' ||
                      /^(comanda\s*)?balc[aã]o\b/i.test(String(primeiroNovo?.mesa_numero || '').trim());
                    const labelMesa = formatarLabelPedidoSetor(primeiroNovo, pedidoIdNovo, true);
                    const itensNovosChurrasco = itensValidos.filter(i => idsParaAlertar.includes(String(i.pedido_id)));
                    const nomesItens = itensNovosChurrasco.slice(0, 3).map(i => `${i.quantidade || 1}x ${i.item_nome || i.nome || 'Item'}`);
                    const restantes = itensNovosChurrasco.length - nomesItens.length;
                    const resumoItens = nomesItens.length > 0 
                        ? (restantes > 0 ? `${nomesItens.join(', ')} (+${restantes} ${restantes === 1 ? 'item' : 'itens'})` : nomesItens.join(', '))
                        : '';
                    const fallbackTexto = `🍢 NOVO PEDIDO: ${labelMesa}${resumoItens ? ' • ' + resumoItens : ''}`;
                    dispararToastSistema('novo-pedido', { mesa: labelMesa, itens: resumoItens, pedido_id: pedidoIdNovo, is_balcao: isBalcaoNovo }, fallbackTexto, 'success');
                    if (deveTocarSom('novo-pedido')) tocarSomNotificacao('campainha');
                }
                _churrascoPedidosConhecidos = idsAtuais;
            } else {
                // Primeira carga: memoriza os IDs existentes + os já notificados pelo FCM, sem notificar nada
                _churrascoPedidosConhecidos = new Set(itensValidos.map(i => String(i.pedido_id)));
                _fcmPedidosJaNotificados.forEach(id => _churrascoPedidosConhecidos.add(String(id)));
                console.log('🔕 [Churrasco] Pedidos do FCM absorvidos no carregamento inicial:', [..._fcmPedidosJaNotificados]);
            }

            renderizarPedidos(itensValidos);
        } else {
            console.warn('⚠️ Resposta da API de pedidos não OK:', pedidosRes.status);
            renderizarPedidos([]);
        }
    } catch (e) {
        console.error('❌ Erro ao carregar pedidos:', e);
        const container = document.getElementById('pedidos-container');
        if (container && container.innerHTML.includes('Carregando pedidos...')) {
            renderizarPedidos([]);
        }
        clearTimeout(_churrascoRetryTimeout);
        _churrascoRetryTimeout = null;
        if (!document.hidden) {
            const delay = _churrascoRetryDelays[Math.min(_churrascoRetryAttempt, _churrascoRetryDelays.length - 1)];
            _churrascoRetryAttempt = Math.min(_churrascoRetryAttempt + 1, _churrascoRetryDelays.length - 1);
            _churrascoRetryTimeout = setTimeout(() => {
                _churrascoRetryTimeout = null;
                if (!document.hidden) carregarPedidos();
            }, delay);
        }
    } finally {
        _primeiroCarregamentoChurrasco = false;
        _carregandoPedidosInFlight = null;
        if (typeof ocultarTelaCarregamentoSistema === 'function') {
            ocultarTelaCarregamentoSistema();
        }
        if (typeof showLoading === 'function') {
            showLoading(false);
        }
        if (_recarregarPedidosPendente) {
            const flag = _pendenteVerificarNovosChurrasco;
            _recarregarPedidosPendente = false;
            _pendenteVerificarNovosChurrasco = false;
            setTimeout(() => carregarPedidos({ verificarNovos: flag }), 30);
        }
    }
    })();

    return await _carregandoPedidosInFlight;
}

function aplicarEstadoCaixaChurrasqueiro(aberto) {
    const container = document.getElementById('pedidos-container');
    const closedScreen = document.getElementById('closed-screen');
    const header = document.getElementById('main-header');

    if (!aberto) {
        if (churrasqueiroPausado) {
            if (closedScreen) closedScreen.style.display = 'none';
            if (header) {
                header.style.display = '';
                header.style.opacity = '1';
            }
            document.body.style.overflow = '';
            return false;
        }
        if (container) container.style.display = 'none';
        if (closedScreen) closedScreen.style.display = 'flex';
        if (header) header.style.display = 'none';
        document.body.style.overflow = 'hidden';
        if (typeof limparNotificacoes === 'function') limparNotificacoes();
        return false;
    }

    if (container) container.style.display = 'grid';
    if (closedScreen) closedScreen.style.display = 'none';
    if (header) {
        header.style.display = '';
        header.style.opacity = '1';
    }
    document.body.style.overflow = '';
    return true;
}

async function verificarCaixa(fresh = false) {
    try {
        const res = await fetch(`/api/caixa/status?t=${Date.now()}${fresh ? '&fresh=1' : ''}`, { cache: 'no-store' });
        if (!res.ok) return true;
        const caixa = await res.json();
        return aplicarEstadoCaixaChurrasqueiro(!!caixa);
    } catch (err) {
        console.error('Erro ao verificar caixa:', err);
        return true; 
    }
}

async function verificarCaixaManual(btn) {
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> VERIFICANDO...';
  }
  try {
    const res = await fetch(`/api/caixa/status?fresh=1&t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const caixa = await res.json();
    const aberto = !!caixa;
    if (!aberto) {
      aplicarEstadoCaixaChurrasqueiro(false);
      if (typeof dispararToastSistema === 'function') {
        dispararToastSistema('status-caixa-atualizado', { status: 'FECHADO' }, "O caixa continua fechado no momento.", 'error');
      }
    } else {
      aplicarEstadoCaixaChurrasqueiro(true);
      carregarPedidos({ freshCaixa: true });
    }
  } catch (e) {
    console.error('Erro ao verificar caixa:', e);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-sync-alt"></i> ATUALIZAR STATUS';
    }
  }
}

function renderizarPedidos(itens) {
    const container = document.getElementById('pedidos-container');
    if (!container) return;
    const t0 = performance.now();

    const checkFuncRender = (obj) => {
        if (typeof isItemFuncionarioSetor === 'function') return isItemFuncionarioSetor(obj);
        if (!obj) return false;
        const t = String(obj.mesa_tipo || obj.tipo || '').toLowerCase().trim();
        const m = String(obj.mesa_numero || obj.mesa || '').trim();
        return Boolean(obj.is_funcionario) || t === 'funcionario' || /^(funcion[aá]rio|func|staff|f-)\b/i.test(m);
    };

    const itensValidos = itens.filter(item => {
        const pStatus = (item.pedido_status || '').toLowerCase();
        const iStatus = (item.item_status || '').toLowerCase();

        if (pStatus === 'cancelado' || iStatus === 'cancelado') return false;
        const isFuncItem = checkFuncRender(item);
        const statusPermitidos = isFuncItem
            ? ['recebido', 'aguardando_fechamento', 'pronto', 'servido']
            : ['recebido', 'aguardando_fechamento', 'pronto'];
        if (pStatus && !statusPermitidos.includes(pStatus)) return false;

        return true;
    });

    if (!itensValidos || itensValidos.length === 0) {
        container.innerHTML = '<div class="sem-pedidos"><h2>🍢 Nenhum pedido pendente</h2></div>';
        const t1 = performance.now();
        console.log(`⚡ [Performance Churrasqueiro] Vazio. Tempo: ${(t1 - t0).toFixed(2)}ms. Nós recriados: 1.`);
        return;
    }

    const pedidosMap = {};
    itensValidos.forEach(item => {
        if (!pedidosMap[item.pedido_id]) {
            console.log(`📦 [Churrasqueiro] Agrupando Pedido #${item.pedido_id}`);
            
            const isDelivery = item.garcom_id === 'DELIVERY';
            const isCliente = item.garcom_id === 'CLIENTE';
            const mesaNome = typeof formatarLabelPedidoSetor === 'function'
                ? formatarLabelPedidoSetor(item, item.pedido_id, false)
                : (isDelivery ? `DELIVERY #${item.pedido_id}` : (item.mesa_numero ? `Mesa ${item.mesa_numero}` : 'BALCÃO'));
            let garcomDisplay = item.garcom_nome || item.garcom_id || 'Garçom';
            if (isDelivery) garcomDisplay = 'Delivery';
            else if (isCliente) garcomDisplay = 'Cardápio Digital';
            else if (garcomDisplay === 'ADMIN') garcomDisplay = 'Painel Admin';

            pedidosMap[item.pedido_id] = {
                id: item.pedido_id,
                mesa: mesaNome,
                garcom_nome: garcomDisplay,
                is_delivery: isDelivery,
                is_funcionario: checkFuncRender(item),
                created_at: item.created_at,
                pedido_observacao: item.pedido_observacao,
                itens: []
            };
        }
        pedidosMap[item.pedido_id].itens.push(item);
    });

    const pedidosSorted = Object.values(pedidosMap).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    const semPedidos = container.querySelector('.sem-pedidos');
    if (semPedidos) {
        semPedidos.remove();
    }

    const currentCardIds = new Set(pedidosSorted.map(p => String(p.id)));
    const existingCards = Array.from(container.querySelectorAll('.card-pedido'));

    let nosRecriados = 0;
    let nosDeletados = 0;

    // 1. Remove cards obsoletos
    existingCards.forEach(card => {
        const id = card.dataset.id;
        if (!currentCardIds.has(id)) {
            const itemRowsCount = card.querySelectorAll('.item-pedido').length;
            nosDeletados += 8 + (itemRowsCount * 4);
            card.remove();
        }
    });

    // 2. Insere ou atualiza os cards ativos na ordem correta
    pedidosSorted.forEach(pedido => {
        let card = document.getElementById(`pedido-card-${pedido.id}`);
        const headerStyle = pedido.is_funcionario
            ? 'background: #8e44ad; color: #fff; border-bottom-color: #6c3483;'
            : (pedido.is_delivery ? 'background: #e67e22;' : '');
        const badgeFuncHtml = pedido.is_funcionario
            ? `<span style="display:inline-block; background:rgba(255,255,255,0.22); color:#fff; font-size:0.7rem; font-weight:800; padding:2px 7px; border-radius:6px; margin-bottom:4px; letter-spacing:0.4px;">💼 CONSUMO FUNCIONÁRIO</span>`
            : '';
        const tempoInicialHtml = pedido.is_funcionario ? '00:00' : calcularTempo(pedido.created_at);
        const tempoStyleInicial = pedido.is_funcionario ? 'color:#d8b4fe; font-weight:bold;' : '';
        const cardInnerHTML = `
            <div class="card-header" style="${headerStyle}">
                <div>
                    ${badgeFuncHtml}
                    <span class="mesa-num" style="${pedido.is_funcionario ? 'color:#fff; display:block;' : ''}">${pedido.mesa}</span>
                    <span class="garcom-nome" style="display: block; font-size: 0.8rem; opacity: 0.95; margin-top: 2px; font-weight: 600; ${pedido.is_funcionario ? 'color:#f3e8ff;' : ''}">🤵 ${pedido.garcom_nome}</span>
                </div>
                <span class="pedido-id" style="${pedido.is_funcionario ? 'color:#f3e8ff;' : ''}">#${pedido.id} - <span class="pedido-tempo" data-created-at="${pedido.created_at}" style="${tempoStyleInicial}">${tempoInicialHtml}</span></span>
            </div>
            <div class="card-body">
                ${pedido.pedido_observacao ? `<div class="pedido-obs-global" style="margin-bottom:10px; padding:8px; background:#fff3e0; border-left:4px solid #ff9800; border-radius:4px; font-size:0.95rem; color:#d35400;"><strong>OBS:</strong> ${pedido.pedido_observacao}</div>` : ''}
                ${pedido.itens.map(item => `
                    <div class="item-pedido">
                        <div class="item-info">
                            <div class="item-nome">${item.item_nome}</div>
                            ${item.observacao && item.observacao.trim() !== '' ? `<div class="item-obs" style="color:#e67e22; font-style:italic; font-size:0.9rem; margin-top:2px;">"${item.observacao}"</div>` : ''}
                        </div>
                        <div class="item-qtd" style="${pedido.is_funcionario ? 'background:#8e44ad;' : ''}">${item.quantidade}</div>
                    </div>
                `).join('')}
            </div>
            <div class="card-footer">
                <button class="btn-pronto" onclick="marcarComoPronto(${pedido.id}, this)">CONCLUIR PEDIDO</button>
            </div>
        `;

        const itemsStateKey = JSON.stringify(pedido.itens.map(i => `${i.item_id}-${i.item_status}-${i.quantidade}-${i.observacao}`));
        const cardNodesCount = 8 + (pedido.itens.length * 4);
        const funcFlag = pedido.is_funcionario ? '1' : '0';

        if (!card) {
            // Novo card (Criação de nós)
            card = document.createElement('div');
            card.className = pedido.is_funcionario ? 'card-pedido card-funcionario' : 'card-pedido';
            if (pedido.is_funcionario && card.style) card.style.border = '2px solid #8e44ad';
            card.id = `pedido-card-${pedido.id}`;
            card.dataset.id = pedido.id;
            card.dataset.mesa = pedido.mesa;
            card.dataset.funcionario = funcFlag;
            card.dataset.obs = pedido.pedido_observacao || '';
            card.dataset.itemsState = itemsStateKey;
            card.innerHTML = cardInnerHTML;
            container.appendChild(card);

            nosRecriados += cardNodesCount;
        } else {
            // Card existente - verifica se houve mudança real
            const lastState = card.dataset.itemsState;
            if (lastState !== itemsStateKey || card.dataset.mesa !== pedido.mesa || card.dataset.obs !== (pedido.pedido_observacao || '') || (card.dataset.funcionario || '0') !== funcFlag) {
                card.className = pedido.is_funcionario ? 'card-pedido card-funcionario' : 'card-pedido';
                if (card.style) card.style.border = pedido.is_funcionario ? '2px solid #8e44ad' : '';
                card.dataset.itemsState = itemsStateKey;
                card.dataset.mesa = pedido.mesa;
                card.dataset.funcionario = funcFlag;
                card.dataset.obs = pedido.pedido_observacao || '';
                card.innerHTML = cardInnerHTML;

                nosRecriados += cardNodesCount;
            }
            // Reposiciona o card mantendo-o no DOM
            container.appendChild(card);
        }
    });

    const t1 = performance.now();
    console.log(`⚡ [Performance Churrasqueiro] Diffing DOM em ${(t1 - t0).toFixed(2)}ms. Nós recriados: ${nosRecriados}. Nós deletados: ${nosDeletados}.`);
}

function calcularTempo(createdAt) {
    const diff = Math.floor((new Date() - new Date(createdAt)) / 1000);
    if (diff < 0) return '00:00';

    const min = Math.floor(diff / 60);
    const seg = diff % 60;

    return `${String(min).padStart(2, '0')}:${String(seg).padStart(2, '0')}`;
}

function atualizarCronometros() {
    document.querySelectorAll('.pedido-tempo').forEach(span => {
        const createdAt = span.getAttribute('data-created-at');
        const card = span.closest('.card-pedido');
        const pedidoId = card ? card.dataset.id : null;
        const mesa = card ? card.dataset.mesa : '';

        const isFuncionarioCard = Boolean(card && card.dataset.funcionario === '1');
        if (isFuncionarioCard) {
            span.innerText = '00:00';
            span.style.color = '#d8b4fe';
            span.style.fontWeight = 'bold';
            if (card) card.classList.remove('card-atrasado');
            if (pedidoId) pedidosAtrasadosNotificados.delete(String(pedidoId));
            return;
        }

        if (createdAt) {
            span.innerText = calcularTempo(createdAt);

            // Tempo oficial Churrasco: alerta amarelo aos 20 min, atraso crítico aos 25 min
            const diffMin = Math.floor((new Date() - new Date(createdAt)) / 60000);

            if (diffMin >= 25) {
                span.style.color = '#e67e22'; // Destaque Laranja-escuro/Vermelho
                span.style.fontWeight = 'bold';
                if (card) card.classList.add('card-atrasado');

                // NOTIFICAÇÃO DE ATRASO CRÍTICO (25 MIN)
                if (pedidoId && !pedidosAtrasadosNotificados.has(String(pedidoId))) {
                    const labelMesaAtraso = formatarLabelPedidoSetor({ mesa: mesa }, pedidoId, true);
                    notificarAtrasoForeground({
                        pedidoId,
                        title: '⚠️ ATRASO NA CHURRASQUEIRA',
                        body: `O pedido #${pedidoId} (${labelMesaAtraso}) está esperando há ${diffMin} min!`,
                        mesa: labelMesaAtraso,
                        dados: { mesa_numero: mesa }
                    });
                }
            } else if (diffMin >= 20) {
                span.style.color = '#f39c12'; // Laranja
                span.style.fontWeight = 'bold';
                if (card) card.classList.remove('card-atrasado');
            } else {
                span.style.color = '#2ecc71'; // Verde (Padrão)
                span.style.fontWeight = 'bold';
                if (card) card.classList.remove('card-atrasado');
                if (pedidoId) pedidosAtrasadosNotificados.delete(String(pedidoId));
            }
        }
    });
}
let pedidoParaConcluir = null;
let botaoParaConcluir = null;

function marcarComoPronto(pedidoId, btn) {
    const card = btn.closest('.card-pedido');
    const mesa = card ? card.dataset.mesa : 'Desconhecida';
    
    pedidoParaConcluir = pedidoId;
    botaoParaConcluir = btn;

    const modal = document.getElementById('modal-confirmacao-pronto');
    const msg = document.getElementById('confirmacao-pronto-msg');
    
    if (modal && msg) {
        const mesaStr = String(mesa || '').trim();
        const jaTemPrefixo = /^(delivery|mesa|comanda|balc[aã]o|funcion[aá]rio|func|staff)\b/i.test(mesaStr);
        const labelMesa = jaTemPrefixo ? mesaStr : `Mesa ${mesaStr}`;
        const isFuncCard = Boolean(card && card.dataset.funcionario === '1');
        msg.innerHTML = isFuncCard
            ? `Deseja concluir e marcar como entregue o pedido de <strong>${labelMesa}</strong>?`
            : `Deseja marcar o pedido do <strong>${labelMesa}</strong> como pronto?`;
        modal.classList.add('active');
        
        document.getElementById('btn-confirmar-pronto').onclick = confirmarConclusaoPedido;
    }
}

function fecharModalPronto() {
    const modal = document.getElementById('modal-confirmacao-pronto');
    if (modal) modal.classList.remove('active');
    pedidoParaConcluir = null;
    botaoParaConcluir = null;
}

async function confirmarConclusaoPedido() {
    if (!pedidoParaConcluir || !botaoParaConcluir) return;
    
    const pedidoId = pedidoParaConcluir;
    const btn = botaoParaConcluir;
    
    fecharModalPronto();
    
    const originalText = btn.innerText;
    btn.innerText = 'CONCLUINDO...';
    btn.disabled = true;

    try {
        showLoading(true, "Concluindo pedido...");
        const res = await fetch(`/api/pedidos/${pedidoId}/churrasco-pronto`, { method: 'PUT' });
        const result = await res.json();
        
        if (result.success) {
            showLoading(false);
            mostrarToast(`Pedido #${pedidoId} enviado!`, 'success');
            carregarPedidos();
        } else {
            showLoading(false);
            mostrarToast('Erro ao concluir pedido: ' + (result.error || 'Erro desconhecido'), 'error');
            btn.innerText = originalText;
            btn.disabled = false;
        }
    } catch (e) {
        showLoading(false);
        console.error('Erro:', e);
        mostrarToast('Erro de conexão ao concluir pedido.', 'error');
        btn.innerText = originalText;
        btn.disabled = false;
    }
}

function mostrarNotificacaoCancelamento(mensagem, pedidoId, dadosEvento = null) {
    console.log(`🗑️ Verificando cancelamento do pedido ${pedidoId}...`);
    
    let estavaNaTela = false;

    if (pedidoId) {
        const card = document.getElementById(`pedido-card-${pedidoId}`);
        if (card) {
            card.remove();
            estavaNaTela = true;
        }
        
        const todosCards = document.querySelectorAll('.card-pedido');
        todosCards.forEach(c => {
            if (c.innerText.includes(`#${pedidoId}`)) {
                c.remove();
                estavaNaTela = true;
            }
        });
    }

    if (estavaNaTela) {
        let localIdentificado = '';
        if (dadosEvento && dadosEvento.mesa_numero) {
            localIdentificado = dadosEvento.mesa_numero;
        } else {
            const parenMatch = mensagem && mensagem.match(/\((.*?)\)/);
            if (parenMatch && parenMatch[1]) {
                localIdentificado = parenMatch[1];
            } else if (mensagem && mensagem.includes('Mesa ')) {
                localIdentificado = `Mesa ${mensagem.split('Mesa ')[1].split(' ')[0]}`;
            } else if (mensagem && mensagem.includes('Comanda ')) {
                localIdentificado = `Comanda ${mensagem.split('Comanda ')[1].split(' ')[0]}`;
            } else {
                localIdentificado = pedidoId ? `#${pedidoId}` : 'Pedido';
            }
        }

        mostrarToast(`❌ PEDIDO CANCELADO: ${localIdentificado}`, 'erro');
        const modal = document.getElementById('modal-cancelamento');
        const modalMsg = document.getElementById('modal-mensagem');
        
        if (modal && modalMsg) {
            modalMsg.innerText = mensagem;
            modal.classList.add('active');
            tocarSomNotificacao('campainha');
        }
    }
}

function fecharModalCancelamento() {
    const modal = document.getElementById('modal-cancelamento');
    if (modal) {
        modal.classList.remove('active');
    }
    carregarPedidos();
}

async function configurarPusher() {
    try {
        const res = await fetch('/api/pusher-config');
        const config = await res.json();

        pusher = new Pusher(config.key, { cluster: config.cluster });
        canal = pusher.subscribe('garconnexpress');

        canal.bind('toast-config-atualizado', () => {
            console.log('🔄 Configurações de Toasts atualizadas!');
            if (typeof carregarConfiguracoesToasts === 'function') carregarConfiguracoesToasts();
        });

        canal.bind('versao-app-atualizada', (data) => {
            console.log('🔄 Versão do código atualizada pelo Admin!', data);
            const vRaw = data && (data.web_version || data.versao) ? String(data.web_version || data.versao).trim() : '';
            if (vRaw && !['1.0.0', '1.3.1', '5.0.5'].includes(vRaw)) {
                try { localStorage.setItem('versao_web_churrasqueiro', vRaw); } catch (e) {}
            }
            if (isNativeApp) {
                verificarAtualizacaoApk('churrasqueiro', true);
            } else {
                exibirTelaCarregamentoSistema('⚡ Atualizando Churrasqueiro', 'O administrador aplicou novas configurações. Atualizando sistema...');
                setTimeout(() => location.reload(true), 1500);
            }
        });

        canal.bind('som-global-atualizado', (data) => {
            console.log('🔄 Som global atualizado:', data);
            localStorage.setItem('churrasqueiro_som_global', data.somChurrasco || 'sino_moderno');
            // Os 8 canais de som já são pré-registrados no Android na inicialização; não re-registrar listeners FCM
        });

        canal.bind('teste-toast', (data) => {
            if (churrasqueiroPausado) return;
            console.log('🔔 Evento recebido: teste-toast', data);
            if (deveTocarSom(data.evento || 'teste-toast')) tocarSomNotificacao('campainha');
            mostrarToast(data.mensagem, data.tipo === 'erro' ? 'erro' : (data.tipo === 'sucesso' ? 'success' : 'info'));
        });

        canal.bind('comunicado-geral', (data) => {
            if (churrasqueiroPausado) return;
            console.log('📢 Evento recebido: comunicado-geral', data);
            if (data.destinatario === 'todos' || data.destinatario === 'churrasco' || data.destinatario === 'churrasqueiro') {
                if (deveTocarSom('comunicado-geral')) tocarSomNotificacao('campainha');
                mostrarToast(data.mensagem || '', 'info', '📢 COMUNICADO GERAL');
            }
        });

        canal.bind('setor-fila-alterada', (data) => {
            if (data && (data.app_type === 'churrasqueiro' || data.app_type === 'churrasco')) {
                console.log('🔄 Status de fila do churrasqueiro alterado externamente:', data);
                if (data.tipo_acao === 'logout') {
                    console.log('⚡ [Churrasqueiro] Evento setor-fila-alterada suprimido por ser logout.');
                    return;
                }
                if (typeof data.pausado === 'boolean') {
                    const now = Date.now();
                    const ehEcoLocal = (now - _ultimoToggleLocalFilaChurrasqueiro) < 4000;
                    const jaNotificado = (now - _ultimaNotificacaoStatusChurrasqueiro) < 3000;

                    churrasqueiroPausado = data.pausado;
                    localStorage.setItem('churrasqueiro_pausado', churrasqueiroPausado);
                    atualizarInterfaceFilaChurrasqueiro();

                    if (!ehEcoLocal && !jaNotificado) {
                        _ultimaNotificacaoStatusChurrasqueiro = now;
                        mostrarToast(churrasqueiroPausado ? "⏸️ Modo Pausa ativado pelo Admin" : "🟢 Modo Fila ativado pelo Admin", churrasqueiroPausado ? 'warning' : 'success');
                    }
                    if (!churrasqueiroPausado) {
                        carregarPedidos();
                    }
                } else if (typeof sincronizarStatusFilaServidorChurrasqueiro === 'function') {
                    sincronizarStatusFilaServidorChurrasqueiro();
                }
            }
        });

        canal.bind('usuario-bloqueado', (data) => {
            console.log('🔒 Evento usuario-bloqueado recebido:', data);
            if (data && (data.cargo === 'churrasqueiro' || data.cargo === 'todos')) {
                desativarPushAoEncerrarSessao();
                localStorage.removeItem('churrasqueiro_logado');
                localStorage.removeItem('churrasqueiro_token');
                localStorage.removeItem('churrasqueiro_user_nome');
                if (typeof Swal !== 'undefined') {
                    Swal.fire({
                        title: 'Acesso Bloqueado',
                        text: 'Seu acesso foi suspenso pela administração do restaurante.',
                        icon: 'error',
                        confirmButtonColor: '#e74c3c',
                        confirmButtonText: 'OK',
                        allowOutsideClick: false
                    }).then(() => {
                        location.reload();
                    });
                } else {
                    alert('Acesso Bloqueado: Seu acesso foi suspenso pela administração.');
                    location.reload();
                }
            }
        });

        canal.bind('novo-pedido', (data) => {
            console.log('🍢 [Churrasco] novo-pedido recebido. para_churrasco=', data?.para_churrasco);
            if (churrasqueiroPausado) {
                console.log('⏸️ [Churrasco] Pedido ignorado: Churrasqueiro está em PAUSA (fora da fila).');
                return;
            }
            if (data && data.para_churrasco === false) {
                console.log('🍢 [Churrasco] Ignorando novo-pedido: pedido sem itens para o churrasco.');
                return;
            }
            // A notificação é controlada pelo carregarPedidos: só dispara se a API retornar itens NOVOS
            agendarCarregarPedidos(true);
        });

        canal.bind('pedido-cancelado', (data) => {
            console.log('📢 Pedido cancelado recebido:', data);
            if (churrasqueiroPausado) {
                console.log('⏸️ [Churrasco] Cancelamento ignorado: Churrasqueiro em PAUSA (fora da fila).');
                agendarCarregarPedidos(false);
                return;
            }
            const idParaCancelar = data && (data.id || data.pedido_id || (data.pedido ? data.pedido.id : null));
            const cardExisteNaTela = idParaCancelar && (document.getElementById(`pedido-card-${idParaCancelar}`) || Array.from(document.querySelectorAll('.card-pedido')).some(c => c.innerText.includes(`#${idParaCancelar}`)));

            if (data && data.para_churrasco === false && !cardExisteNaTela) {
                console.log('🍢 [Churrasco] Ignorando cancelamento: pedido sem itens pendentes para o churrasco.');
                return;
            }

            if (data && (data.para_churrasco === true || cardExisteNaTela || data.para_churrasco === undefined)) {
                if (idParaCancelar) {
                    mostrarNotificacaoCancelamento(data.mensagem || `Pedido #${idParaCancelar} cancelado`, idParaCancelar, data);
                }
            }
            
            agendarCarregarPedidos(false);
        });

        canal.bind('pedido-atrasado-churrasco', (data) => {
            if (churrasqueiroPausado) {
                console.log('⏸️ [Churrasqueiro] Notificação de pedido atrasado ignorada: Churrasqueiro em PAUSA (fora da fila).');
                return;
            }
            if (isItemFuncionarioSetor(data)) {
                console.log('💼 [Churrasqueiro] Alerta de atraso ignorado para pedido de funcionário (prioridade para clientes).');
                return;
            }
            console.log('📢 Evento: pedido-atrasado-churrasco', data);
            const pId = data && (data.pedido_id || data.id);
            const labelMesa = formatarLabelPedidoSetor(data || {}, pId, true);
            notificarAtrasoForeground({
                pedidoId: pId,
                title: (data && data.titulo) || '🔥 CHURRASCO: PEDIDO ATRASADO!',
                body: (data && data.mensagem) || `O pedido #${pId || ''} (${labelMesa}) do churrasco está aguardando há mais de 25 minutos!`,
                mesa: labelMesa,
                dados: data || {},
                channelId: data && data.channel_id
            });
        });

        canal.bind('estoque-baixo', (data) => {
            if (churrasqueiroPausado) return;
            console.log('📢 Evento: estoque-baixo', data);
            const toastExibido = dispararToastSistema('estoque-baixo', { mensagem: data.mensagem }, data.mensagem, 'warning');
            if (toastExibido && deveTocarSom('estoque-baixo')) tocarSomNotificacao('campainha');
        });

        canal.bind('menu-atualizado', (data) => {
            if (data && data.onlyStock) return;
            agendarCarregarPedidos(false);
        });

        function tratarEventoCaixaPusherChurrasqueiro(data, forcandoFechado = false) {
            const statusEv = forcandoFechado ? 'fechado' : (data && data.status ? String(data.status).toLowerCase() : '');
            if (statusEv === 'fechado') {
                aplicarEstadoCaixaChurrasqueiro(false);
            } else if (statusEv === 'aberto') {
                aplicarEstadoCaixaChurrasqueiro(true);
            }

            if (churrasqueiroPausado) {
                verificarCaixa(true);
                console.log('⏸️ [Churrasqueiro] Alerta de caixa suprimido: Churrasqueiro em PAUSA (fora da fila).');
                return;
            }

            verificarCaixa(true);
            if (statusEv === 'aberto') {
                agendarCarregarPedidos(false, true);
            }

            if (statusEv === 'fechado' || statusEv === 'aberto') {
                const agora = Date.now();
                if (_ultimoAlertaCaixaChurrascoKey === statusEv && (agora - _ultimoAlertaCaixaChurrascoAt) < 4000) {
                    return;
                }
                _ultimoAlertaCaixaChurrascoKey = statusEv;
                _ultimoAlertaCaixaChurrascoAt = agora;

                if (statusEv === 'fechado') {
                    if (deveTocarSom('status-caixa-atualizado')) tocarCampainha();
                    dispararToastSistema('status-caixa-atualizado', { status: 'FECHADO' }, "O caixa foi fechado! Bom descanso.", 'error');
                } else {
                    tocarCampainha();
                    dispararToastSistema('status-caixa-atualizado', { status: 'ABERTO' }, "O caixa foi aberto! Bom trabalho.", 'success');
                }
            }
        }

        canal.bind('status-caixa-atualizado', (data) => {
            console.log('📢 Status do Caixa atualizado:', data);
            tratarEventoCaixaPusherChurrasqueiro(data, false);
        });

        canal.bind('caixa-encerrado', (data) => {
            console.log('📢 Evento caixa-encerrado recebido:', data);
            tratarEventoCaixaPusherChurrasqueiro(data, true);
        });

        canal.bind('status-atualizado', (data) => {
            console.log('📢 Status atualizado recebido:', data);
            if (churrasqueiroPausado) {
                console.log('⏸️ [Churrasco] Status atualizado ignorado: Churrasqueiro está em PAUSA.');
                return;
            }

            // Só processa alertas/toasts/sons se for um pedido do churrasco
            if (data && data.para_churrasco !== true) {
                agendarCarregarPedidos(false);
                return;
            }

            if (data && (data.status === 'itens_atualizados' || data.status === 'itens_adicionados')) {
                const pIdEd = data.pedido_id || data.id;
                const card = document.getElementById(`pedido-card-${pIdEd}`);
                if (card && !jaAlertouPedidoRecentemente(pIdEd, 6000)) {
                    marcarPedidoAlertado(pIdEd);
                    const mesa = data.mesa_numero || 'X';
                    const detalhes = data.detalhes_edicao ? ` • ${data.detalhes_edicao}` : '';
                    dispararToastSistema('item-adicionado', { mesa, detalhes: data.detalhes_edicao || '' }, `📝 Mesa ${mesa}: Itens atualizados${detalhes}`, 'info');
                    if (deveTocarSom('status-atualizado')) tocarSomNotificacao('campainha');
                }
            }

            agendarCarregarPedidos(false);
        });

        let _churrasqueiroPusherJaConectou = false;
        pusher.connection.bind('connected', () => {
            statusConexao.innerText = 'Online';
            statusConexao.classList.add('online');
            if (_churrasqueiroPusherJaConectou && localStorage.getItem('churrasqueiro_token') && localStorage.getItem('churrasqueiro_logado')) {
                verificarCaixa(true);
                if (!churrasqueiroPausado) agendarCarregarPedidos(false, true);
            }
            _churrasqueiroPusherJaConectou = true;
        });

        pusher.connection.bind('disconnected', () => {
            statusConexao.innerText = 'Offline';
            statusConexao.classList.remove('online');
        });

    } catch (e) {
        console.error('Erro ao configurar Pusher:', e);
    }
}

// Inicialização
verificarSessao();

async function limparNotificacoesNativas() {
  try {
    if (window.Capacitor && window.Capacitor.Plugins) {
      const { PushNotifications } = window.Capacitor.Plugins;
      if (PushNotifications && typeof PushNotifications.removeAllDeliveredNotifications === 'function') {
        await PushNotifications.removeAllDeliveredNotifications();
        console.log("🧹 Notificações FCM limpas da barra de status.");
      }
    }
  } catch (e) {
    console.error("Erro ao limpar notificações:", e);
  }
}

async function desativarPushAoEncerrarSessao() {
  try {
    await limparNotificacoesNativas();
    if (isNativeApp && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications) {
      const { PushNotifications } = window.Capacitor.Plugins;
      if (typeof PushNotifications.unregister === 'function') {
        await PushNotifications.unregister().catch(() => {});
      }
    }
  } catch (e) {
    console.warn('Aviso ao desregistrar push no logout (Churrasqueiro):', e);
  }
  try {
    if (pusher && typeof pusher.disconnect === 'function') {
      pusher.disconnect();
    }
  } catch (e) {}
  pusher = null;
  canal = null;
  window._ultimoTokenFcm = null;
  _ultimoTokenFcmSynced = null;
  _ultimoTokenFcmSyncAt = 0;
  _nativePushRegistrado = false;
}

let _nativePushCanaisCriados = false;
let _nativePushListenersRegistrados = false;
let _nativePushRegistrado = false;
let _ultimoTokenFcmSynced = null;
let _ultimoTokenFcmSyncAt = 0;

async function registerNativePush() {
  try {
    const { PushNotifications } = window.Capacitor.Plugins;
    if (!PushNotifications) return;

    if (window.Capacitor.getPlatform() === 'android' && !_nativePushCanaisCriados) {
      // Remove canal legado inválido
      try { await PushNotifications.deleteChannel({ id: 'pedidos_v4' }); } catch(e) {}

      // Pré-registra o canal padrão
      await PushNotifications.createChannel({
        id: 'pedidos',
        name: 'Pedidos Churrasqueiro (Padrão)',
        description: 'Canal padrão para notificações urgentes',
        sound: 'notificacao',
        importance: 5,
        visibility: 1,
        vibration: true
      });

      // Pré-registra TODOS os canais de som disponíveis no Android
      const todosOsSons = ['sino_moderno', 'campainha_classica', 'alerta_digital', 'alerta_urgente', 'suave', 'sino_cristal', 'alerta_moderno', 'notificacao'];
      for (const som of todosOsSons) {
        try {
          await PushNotifications.createChannel({
            id: 'churrasqueiro_canal_' + som,
            name: 'Churrasqueiro - ' + som.replace(/_/g, ' '),
            description: 'Canal de notificação com som: ' + som,
            sound: som,
            importance: 5,
            visibility: 1,
            vibration: true
          });
        } catch(e) { console.warn('Canal já existe ou erro:', som, e); }
      }
      _nativePushCanaisCriados = true;
      console.log('✅ Todos os canais FCM do Churrasqueiro registrados no Android.');
    }

    let permStatus = await PushNotifications.checkPermissions();
    if (permStatus.receive !== 'granted') {
      permStatus = await PushNotifications.requestPermissions();
    }

    if (permStatus.receive !== 'granted') {
      console.warn('❌ Permissão de notificação negada no Android.');
      return;
    }

    if (!_nativePushListenersRegistrados) {
      _nativePushListenersRegistrados = true;
      try {
        if (typeof PushNotifications.removeAllListeners === 'function') {
          await PushNotifications.removeAllListeners();
        }
      } catch (e) {}

      PushNotifications.addListener('registration', async (token) => {
        console.log('🔥 Token FCM recebido (Churrasqueiro):', token.value);
        window._ultimoTokenFcm = token.value;
        const agora = Date.now();
        if (_ultimoTokenFcmSynced === token.value && (agora - _ultimoTokenFcmSyncAt) < 10000) {
          return;
        }
        _ultimoTokenFcmSynced = token.value;
        _ultimoTokenFcmSyncAt = agora;
        const authToken = localStorage.getItem('churrasqueiro_token');
        await fetch('/api/subscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
          },
          body: JSON.stringify({
            endpoint: token.value,
            keys: { p256dh: '', auth: '' },
            app_type: 'churrasqueiro',
            isNative: true,
            pausado: churrasqueiroPausado
          })
        }).catch(err => console.warn('Erro ao sincronizar FCM Churrasqueiro:', err));
      });

      PushNotifications.addListener('pushNotificationReceived', async (notification) => {
        console.log('📩 Notificação recebida (Churrasqueiro):', notification);
        if (!localStorage.getItem('churrasqueiro_token') || !localStorage.getItem('churrasqueiro_logado')) {
          console.log('🔒 [Churrasqueiro FCM Foreground] Notificação ignorada: usuário deslogado.');
          return;
        }
        
        const ev = notification.data ? (notification.data.event || notification.data.evento) : null;
        if (ev === 'status-fila-alterado' || ev === 'garcom-status-alterado') {
          const isPausado = notification.data.pausado === 'true' || notification.data.pausado === true || notification.data.pausado === 1 || notification.data.pausado === '1';
          const now = Date.now();
          const ehEcoLocal = (now - _ultimoToggleLocalFilaChurrasqueiro) < 4000;
          const jaNotificado = (now - _ultimaNotificacaoStatusChurrasqueiro) < 3000;

          churrasqueiroPausado = isPausado;
          localStorage.setItem('churrasqueiro_pausado', churrasqueiroPausado);
          atualizarInterfaceFilaChurrasqueiro();

          if (!ehEcoLocal && !jaNotificado) {
            _ultimaNotificacaoStatusChurrasqueiro = now;
            mostrarToast(churrasqueiroPausado ? "⏸️ Modo Pausa ativado pelo Admin" : "🟢 Modo Fila ativado pelo Admin", churrasqueiroPausado ? 'warning' : 'success');
          }
          return;
        }

        if (churrasqueiroPausado) {
          console.log('⏸️ [Churrasqueiro FCM Foreground] Notificação ignorada: Churrasqueiro em PAUSA.');
          return;
        }
        const pedidoId = notification.data && (notification.data.pedido_id || notification.data.id);

        if (ev === 'pedido-atrasado' || ev === 'pedido-atrasado-churrasco') {
          const notifData = notification.data || {};
          const labelMesaFcm = formatarLabelPedidoSetor(notifData, pedidoId, true);
          await notificarAtrasoForeground({
            pedidoId,
            title: notification.title || notifData.title || '🔥 CHURRASCO: PEDIDO ATRASADO!',
            body: notification.body || notifData.body || `O pedido #${pedidoId || ''} (${labelMesaFcm}) do churrasco está aguardando há mais de 25 minutos!`,
            mesa: labelMesaFcm,
            dados: notifData,
            channelId: notifData.channel_id,
            sound: notifData.sound
          });
          agendarCarregarPedidos(false);
          return;
        }

        // Eventos em tempo real já gerenciados pelo Pusher no foreground (não duplicam som/banner)
        const eventosPusher = ['novo-pedido', 'pedido-cancelado', 'status-caixa-atualizado', 'caixa-encerrado', 'status-atualizado', 'estoque-baixo', 'comunicado-geral', 'teste-toast'];
        if (ev === 'status-caixa-atualizado' || ev === 'caixa-encerrado') {
          const statusFcm = ev === 'caixa-encerrado' ? 'fechado' : String(notification.data?.status || '').toLowerCase();
          if (statusFcm === 'fechado') aplicarEstadoCaixaChurrasqueiro(false);
          else if (statusFcm === 'aberto') aplicarEstadoCaixaChurrasqueiro(true);
          verificarCaixa(true);
          agendarCarregarPedidos(false, true);
        }
        if (ev && eventosPusher.includes(ev)) {
          console.log("🔕 Ignorando FCM foreground para evento '" + ev + "' (tratado em tempo real via Pusher).");
          if (document.hidden && pedidoId) {
            _fcmPedidosJaNotificados.add(String(pedidoId));
          }
          if (ev === 'novo-pedido' || ev === 'pedido-cancelado' || ev === 'status-atualizado') {
            agendarCarregarPedidos(ev === 'novo-pedido');
          }
          return;
        }

        if (pedidoId) {
          _fcmPedidosJaNotificados.add(String(pedidoId));
          if (jaAlertouPedidoRecentemente('fcm_' + pedidoId, 8000)) return;
          marcarPedidoAlertado('fcm_' + pedidoId);
        }

        // Eventos exclusivos FCM em foreground (ex.: comunicados agendados)
        if (deveTocarSom(ev || 'status-atualizado')) tocarCampainha();
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics) {
          try {
            await window.Capacitor.Plugins.Haptics.vibrate();
          } catch (e) { console.error("Erro vibração:", e); }
        }

        agendarCarregarPedidos(false);
      });

      PushNotifications.addListener('pushNotificationActionPerformed', (notification) => {
        console.log('🖱️ Clique na notificação detectado:', notification);
        // Marca o pedido como já notificado via FCM em background para evitar tocar o som novamente ao abrir o app
        const data = notification.notification && notification.notification.data;
        const pedidoId = data && (data.pedido_id || data.id);
        if (pedidoId) {
          _fcmPedidosJaNotificados.add(String(pedidoId));
          marcarPedidoAlertado(pedidoId);
          if (_churrascoPedidosConhecidos !== null) {
            _churrascoPedidosConhecidos.add(String(pedidoId));
          }
          console.log('🔕 [Churrasco] Pedido', pedidoId, 'marcado via clique FCM para evitar dupla notificação');
        }
        verificarCaixa(true);
        agendarCarregarPedidos(false, true);
      });
    }

    if (!_nativePushRegistrado && !window._ultimoTokenFcm) {
      _nativePushRegistrado = true;
      await PushNotifications.register();
    }

  } catch (error) {
    console.error('❌ Erro Push Nativo:', error);
  }
}

function inicializar() {
    console.log('App Churrasqueiro iniciado.');
}

// --- SINO DE NOTIFICAÇÕES ---
let historicoNotificacoes = [];

function adicionarNotificacaoPainel(mensagem, titulo, tipo) {
  historicoNotificacoes.unshift({
    id: Date.now(),
    mensagem: mensagem,
    titulo: titulo || 'Notificação',
    tipo: tipo,
    hora: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  });
  if (historicoNotificacoes.length > 50) historicoNotificacoes.pop();
  atualizarBadgeNotificacoes();
  renderizarListaNotificacoes();
}

function atualizarBadgeNotificacoes() {
  const badge = document.getElementById('badge-notificacoes');
  if (!badge) return;
  if (historicoNotificacoes.length > 0) {
    badge.innerText = historicoNotificacoes.length > 99 ? '99+' : historicoNotificacoes.length;
    badge.style.display = 'flex';
  } else {
    badge.style.display = 'none';
  }
}

function renderizarListaNotificacoes() {
  const lista = document.getElementById('lista-notificacoes');
  if (!lista) return;
  if (historicoNotificacoes.length === 0) {
    lista.innerHTML = '<div id="notificacao-vazia" style="text-align: center; color: #7f8c8d; padding: 20px 0; font-size: 0.9rem;">Nenhuma nova notificação.</div>';
    return;
  }
  
  lista.innerHTML = historicoNotificacoes.map(notif => {
    let corBorda = '#3498db';
    if (notif.tipo === 'success' || notif.tipo === 'sucesso') corBorda = '#2ecc71';
    if (notif.tipo === 'error' || notif.tipo === 'erro') corBorda = '#e67e22';
    if (notif.tipo === 'warning') corBorda = '#f1c40f';
    
    return `<div style="background: white; border-left: 4px solid ${corBorda}; padding: 10px; border-radius: 6px; box-shadow: 0 2px 5px rgba(0,0,0,0.05); display: flex; flex-direction: column; gap: 4px;">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <strong style="font-size: 0.85rem; color: #2c3e50;">${notif.titulo}</strong>
        <span style="font-size: 0.7rem; color: #95a5a6;">${notif.hora}</span>
      </div>
      <span style="font-size: 0.85rem; color: #555;">${notif.mensagem}</span>
    </div>`;
  }).join('');
}

function togglePainelNotificacoes() {
  const painel = document.getElementById('painel-notificacoes');
  const badge = document.getElementById('badge-notificacoes');
  if (painel.style.display === 'none') {
    painel.style.display = 'flex';
    if (badge) badge.style.display = 'none'; // Zera visualmente o contador ao abrir
  } else {
    painel.style.display = 'none';
  }
}

function limparNotificacoes() {
  historicoNotificacoes = [];
  atualizarBadgeNotificacoes();
  renderizarListaNotificacoes();
  document.getElementById('painel-notificacoes').style.display = 'none';
}

async function iniciarApp() {
    exibirTelaCarregamentoSistema('Carregando...', 'Sincronizando pedidos e configurações...');
    solicitarPermissaoNotificacao();
    try {
        // Carrega o som global PRIMEIRO, pois registerNativePush usa essa configuração para criar os canais do Android
        await carregarSomGlobalChurrasco();
        await Promise.all([
            carregarConfiguracoesToasts(),
            carregarPedidos(),
            configurarPusher()
        ]);
    } catch (e) {
        console.error('Erro na inicialização do app:', e);
    }
    atualizarIconeSom();
    atualizarInterfaceFilaChurrasqueiro();
    sincronizarStatusFilaServidorChurrasqueiro();
    
    if (isNativeApp) {
        limparNotificacoesNativas();
        registerNativePush();
        verificarAtualizacaoApk('churrasqueiro');
    }
    ocultarTelaCarregamentoSistema();
}

async function realizarLogin(forcarLogin = false) {
    const usuario = document.getElementById('login-usuario').value;
    const senha = document.getElementById('login-senha').value;
    const btn = document.getElementById('btn-login');
    const btnText = document.getElementById('btn-login-text');
    
    if (!usuario || !senha) {
        exibirErroLogin("Preencha todos os campos!");
        return;
    }
    
    const errorDiv = document.getElementById('login-error');
    if (errorDiv) errorDiv.style.display = 'none';

    if (btn) btn.disabled = true;
    if (btnText) btnText.innerText = "Entrando...";
    
    exibirTelaCarregamentoSistema('Conectando...', 'Autenticando churrasqueiro e carregando dados...');
    
    try {
        let res = await fetch('/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usuario, senha })
        });
        
        let data;
        if (res.ok) {
            data = await res.json();
            const nome = data.admin?.nome || data.admin?.usuario || 'Administrador';
            localStorage.setItem('churrasqueiro_logado', 'true');
            localStorage.setItem('churrasqueiro_token', data.token);
            localStorage.setItem('churrasqueiro_user_nome', nome);
            atualizarNomeUsuarioChurrasqueiro(nome);
            mostrarToast("Login realizado com sucesso!", "success");
            setTimeout(() => { location.reload(); }, 1500);
            return;
        }
        
        // Se falhar como admin, tenta como equipe (Churrasqueiro)
        res = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usuario, senha, app: 'churrasqueiro', forcarLogin })
        });
        
        if (res.ok) {
            data = await res.json();
            const nome = data.garcom?.nome || data.garcom?.usuario || 'Operador';
            localStorage.setItem('churrasqueiro_logado', 'true');
            localStorage.setItem('churrasqueiro_token', data.token);
            localStorage.setItem('churrasqueiro_user_nome', nome);
            atualizarNomeUsuarioChurrasqueiro(nome);
            mostrarToast("Login realizado com sucesso!", "success");
            setTimeout(() => { location.reload(); }, 1500);
        } else if (res.status === 409) {
            ocultarTelaCarregamentoSistema();
            if (btn) btn.disabled = false;
            if (btnText) btnText.innerText = "Entrar";
            const resConfirm = await Swal.fire({
                title: '🔒 Conta em Uso',
                html: `O usuário <strong>${usuario}</strong> já está conectado em outro aparelho.<br><br>Deseja <strong>desconectar o outro aparelho</strong> e entrar neste?`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: '⚡ Desconectar Outro e Entrar',
                confirmButtonColor: '#e67e22',
                cancelButtonText: 'Cancelar'
            });
            if (resConfirm.isConfirmed) {
                return await realizarLogin(true);
            }
        } else if (res.status === 429) {
            ocultarTelaCarregamentoSistema();
            Swal.fire({
                title: 'Sistema de Segurança',
                text: 'Muitas tentativas incorretas. Conta bloqueada por 15 minutos.',
                icon: 'warning',
                confirmButtonColor: '#e67e22',
                confirmButtonText: 'OK'
            });
            if (btn) btn.disabled = false;
            if (btnText) btnText.innerText = "Entrar";
        } else {
            ocultarTelaCarregamentoSistema();
            const errData = await res.json().catch(() => ({}));
            exibirErroLogin(errData.error || "Usuário ou senha incorretos.\n\nPor favor, verifique os dados digitados e tente novamente. Caso o erro persista, confirme suas credenciais com a gerência.");
            if (btn) btn.disabled = false;
            if (btnText) btnText.innerText = "Entrar";
        }
    } catch (e) {
        ocultarTelaCarregamentoSistema();
        console.error(e);
        exibirErroLogin("Erro de conexão ao realizar login.");
        if (btn) btn.disabled = false;
        if (btnText) btnText.innerText = "Entrar";
    }
}

function exibirErroLogin(mensagem) {
    Swal.fire({
        title: 'Acesso Negado',
        text: mensagem,
        icon: 'error',
        confirmButtonColor: '#e67e22',
        confirmButtonText: 'Tentar Novamente'
    });
}

async function logout() {
    const result = await Swal.fire({
        title: 'Sair do Sistema?',
        text: 'Deseja realmente encerrar sua sessão?',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#e67e22',
        cancelButtonColor: '#bdc3c7',
        confirmButtonText: 'SIM, SAIR',
        cancelButtonText: 'CANCELAR'
    });

    if (!result.isConfirmed) return;

    _ultimoToggleLocalFilaChurrasqueiro = Date.now();
    const token = localStorage.getItem('churrasqueiro_token');
    const fcmEndpointLogout = window._ultimoTokenFcm || null;
    await desativarPushAoEncerrarSessao();
    if (token) {
        await Promise.race([
            fetch('/api/setor/toggle-fila', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    app_type: 'churrasqueiro',
                    pausado: true,
                    tipo_acao: 'logout',
                    endpoint: fcmEndpointLogout
                })
            }).catch(() => {}),
            new Promise(resolve => setTimeout(resolve, 2500))
        ]);
    }
    localStorage.removeItem('churrasqueiro_logado');
    localStorage.removeItem('churrasqueiro_token');
    localStorage.removeItem('churrasqueiro_pausado');
    localStorage.removeItem('churrasqueiro_user_nome');
    mostrarToast("Sessão encerrada com sucesso!", "info");
    exibirTelaCarregamentoSistema('Desconectando...', 'Limpando dados da sessão...');
    setTimeout(() => {
        location.reload();
    }, 1200);
}

(async () => {
    if (isNativeApp) {
        try {
            const { BatteryOptimization } = Capacitor.Plugins;
            if (BatteryOptimization) {
                const { enabled } = await BatteryOptimization.isBatteryOptimizationEnabled();
                if (enabled) {
                    Swal.fire({
                        title: 'Atenção à Bateria 🔋',
                        text: 'Para não perder pedidos com a tela desligada, o aplicativo não pode sofrer economia de energia. Clique abaixo e permita ignorar as otimizações.',
                        icon: 'warning',
                        confirmButtonText: 'CONFIGURAR BATERIA',
                        confirmButtonColor: '#e67e22',
                        allowOutsideClick: false
                    }).then(async (result) => {
                        if (result.isConfirmed) {
                            try {
                                await BatteryOptimization.requestIgnoreBatteryOptimization();
                            } catch(e) {
                                await BatteryOptimization.openBatteryOptimizationSettings();
                            }
                        }
                    });
                }
            }
        } catch(e) { console.warn('Aviso Bateria:', e); }
    }
})();

function extrairNomeDoToken(token) {
    if (!token || typeof token !== 'string') return null;
    try {
        const partes = token.split('.');
        if (partes.length < 2) return null;
        const base64 = partes[1].replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(
            atob(base64)
                .split('')
                .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                .join('')
        );
        const decoded = JSON.parse(jsonPayload);
        return decoded.nome || decoded.usuario || (decoded.role === 'admin' ? 'Administrador' : null);
    } catch (e) {
        try {
            const decoded = JSON.parse(atob(token.split('.')[1]));
            return decoded.nome || decoded.usuario || (decoded.role === 'admin' ? 'Administrador' : null);
        } catch (err) {
            return null;
        }
    }
}

function atualizarNomeUsuarioChurrasqueiro(nomeFornecido) {
    let nome = nomeFornecido;
    if (!nome) {
        nome = localStorage.getItem('churrasqueiro_user_nome');
    }
    if (!nome) {
        const token = localStorage.getItem('churrasqueiro_token');
        nome = extrairNomeDoToken(token);
    }
    if (!nome) {
        nome = 'Operador';
    }
    try {
        localStorage.setItem('churrasqueiro_user_nome', nome);
    } catch (e) {}

    const el = document.getElementById('nome-operador-churrasqueiro');
    if (el) {
        el.textContent = nome;
        el.title = `Operador: ${nome}`;
    }
}

function verificarSessao() {
    const logado = localStorage.getItem('churrasqueiro_logado');
    const token = localStorage.getItem('churrasqueiro_token');
    const telaLogin = document.getElementById('tela-login');
    const header = document.getElementById('main-header');
    const container = document.getElementById('pedidos-container');
    
    if (logado && token) {
        atualizarNomeUsuarioChurrasqueiro();
        if (telaLogin) telaLogin.style.display = 'none';
        if (header) header.style.display = 'block';
        if (container) container.style.display = 'grid';
        iniciarApp();
    } else {
        if (telaLogin) telaLogin.style.display = 'flex';
        if (header) header.style.display = 'none';
        if (container) container.style.display = 'none';
        ocultarTelaCarregamentoSistema();
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SplashScreen) {
            window.Capacitor.Plugins.SplashScreen.hide();
        }
        let motivoSaida = null;
        try {
            motivoSaida = sessionStorage.getItem('churrasqueiro_ultimo_logout_motivo');
            if (motivoSaida) sessionStorage.removeItem('churrasqueiro_ultimo_logout_motivo');
        } catch (e) {}
        if (motivoSaida) {
            if (typeof Swal !== 'undefined') {
                Swal.fire({
                    title: '🔒 Sessão Encerrada',
                    text: motivoSaida,
                    icon: 'warning',
                    confirmButtonColor: '#e67e22',
                    confirmButtonText: 'OK'
                });
            } else {
                alert(motivoSaida);
            }
        }
    }
}

let _churrascoUltimoResumeSyncAt = 0;
function sincronizarChurrascoAoRetomarFoco() {
  if (!localStorage.getItem('churrasqueiro_token') || !localStorage.getItem('churrasqueiro_logado')) return;
  const now = Date.now();
  if (now - _churrascoUltimoResumeSyncAt < 3000) return;
  _churrascoUltimoResumeSyncAt = now;

  if (typeof pusher !== 'undefined' && pusher && pusher.connection && pusher.connection.state !== 'connected') {
    pusher.connect();
  }
  verificarCaixa(true);
  if (!churrasqueiroPausado) {
    agendarCarregarPedidos(false, true);
  }
}

document.addEventListener('visibilitychange', () => {
  if (isNativeApp && (document.visibilityState === 'visible' || document.visibilityState === 'hidden')) {
    limparNotificacoesNativas();
  }
  if (document.visibilityState === 'visible') {
    sincronizarChurrascoAoRetomarFoco();
  }
});

if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
  try {
    window.Capacitor.Plugins.App.addListener('appStateChange', (state) => {
      if (state && state.isActive) {
        sincronizarChurrascoAoRetomarFoco();
      }
    });
  } catch (e) {
    console.warn('Erro ao configurar listener App.appStateChange (Churrasqueiro):', e);
  }
}

setInterval(atualizarCronometros, 1000);
let _churrascoPollTicks = 0;
setInterval(() => {
    if (document.hidden) return;
    _churrascoPollTicks++;
    const pusherConectado = typeof pusher !== 'undefined' && pusher && pusher.connection && pusher.connection.state === 'connected';
    if (!pusherConectado || (_churrascoPollTicks % 3 === 0)) {
        carregarPedidos({ freshCaixa: !pusherConectado });
    }
}, 60000);

async function verificarAtualizacaoApk(appTipo, isFromPusher = false) {
  const ua = navigator.userAgent;
  let currentVersion = null;
  let userAgentKey = '';

  if (appTipo === 'garcom') userAgentKey = 'GarconnExpressGarcom/';
  else if (appTipo === 'cozinha') userAgentKey = 'GarconnExpressCozinha/';
  else if (appTipo === 'motoboy') userAgentKey = 'GarconnExpressMotoboy/';
  else if (appTipo === 'churrasqueiro') userAgentKey = 'GarconnExpressChurrasqueiro/';

  if (ua.includes(userAgentKey)) {
    currentVersion = ua.split(userAgentKey)[1].split(' ')[0];
  } else {
    if (window.Capacitor && window.Capacitor.isNativePlatform()) {
      currentVersion = '1.0.0'; // Fallback se rodar no Capacitor nativo sem UA injetado
    } else {
      return; // Se não for app nativo, não verifica APK
    }
  }

  try {
    const res = await fetch('/api/config/versao-app?_t=' + Date.now());
    const data = await res.json();
    if (!data.success) return;

    const serverVersion = data[`${appTipo}_apk_version`];
    const apkUrl = data[`${appTipo}_apk_url`];

    // Se o Admin voltou a versão para a mesma instalada (ou se o app já está atualizado)
    if (serverVersion === currentVersion) {
      console.log(`[APK Update] Aplicativo ${appTipo} já está com o APK atualizado (${currentVersion}).`);
      if (typeof Swal !== 'undefined' && Swal.isVisible()) {
        Swal.close();
      }
      if (isFromPusher) {
        exibirTelaCarregamentoSistema('⚡ Atualizando Churrasqueiro', 'O administrador aplicou novas configurações. Atualizando sistema...');
        setTimeout(() => location.reload(true), 1500);
      } else {
        if (typeof ocultarTelaCarregamentoSistema === 'function') {
          ocultarTelaCarregamentoSistema();
        }
      }
      return;
    }

    if (serverVersion && apkUrl && serverVersion !== currentVersion) {
      console.log(`[APK Update] Nova versão detectada para ${appTipo}: ${serverVersion} (Atual: ${currentVersion})`);
      
      const downloadEndpoint = `/api/config/download-apk/${appTipo}`;
      const rawUrl = apkUrl.startsWith('http') ? apkUrl : downloadEndpoint;
      const baseOrigin = (window.location.protocol === 'file:' || window.location.protocol === 'capacitor:') ? API_BASE_URL : window.location.origin;
      const finalDownloadUrl = new URL(rawUrl, baseOrigin).href;

      if (typeof Swal !== 'undefined') {
        Swal.fire({
          title: '⚠️ Atualização Obrigatória',
          text: `Uma nova versão do aplicativo (${serverVersion}) está disponível. Você precisa atualizar para continuar utilizando o sistema.`,
          icon: 'warning',
          showCancelButton: false,
          confirmButtonText: 'Baixar e Instalar Agora',
          confirmButtonColor: '#27ae60',
          allowOutsideClick: false,
          allowEscapeKey: false,
          allowEnterKey: false
        }).then((result) => {
          if (result.isConfirmed) {
            // Abre o link do APK usando o browser do Capacitor ou window.open
            if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser) {
              window.Capacitor.Plugins.Browser.open({ url: finalDownloadUrl });
            } else {
              window.open(finalDownloadUrl, '_system');
            }
            
            // Cria elemento <a> com atributo download para garantir o disparo
            const a = document.createElement('a');
            a.href = finalDownloadUrl;
            a.target = '_system';
            a.download = `${appTipo}-v${serverVersion}.apk`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);

            // Bloqueia a tela de forma persistente
            if (typeof exibirTelaCarregamentoSistema === 'function') {
              exibirTelaCarregamentoSistema('⚡ Aplicativo Bloqueado', 'Baixando nova versão do sistema. Instale o APK baixado para poder voltar a utilizar o ChurrasqueiroExpress.');
            }
          }
        });
      }
    }
  } catch (err) {
    console.warn('[APK Update] Falha ao verificar atualização do APK:', err);
  }
}

const CLIENT_VERSION = '4.0.0';
let _recarregandoPorVersaoChurrasco = false;
async function verificarVersaoSistema() {
    if (_recarregandoPorVersaoChurrasco) return;
    try {
        const baseVersao = (window.location.protocol === 'file:' || window.location.protocol === 'capacitor:')
            ? API_BASE_URL
            : '';
        const res = await fetch(`${baseVersao}/api/versao`);
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.versao) {
            const vServidor = String(data.versao).trim();
            const versaoSalva = localStorage.getItem('versao_web_churrasqueiro') || CLIENT_VERSION;
            if (vServidor !== versaoSalva) {
                try {
                    localStorage.setItem('versao_web_churrasqueiro', vServidor);
                } catch (storageErr) {
                    console.warn('⚠️ Falha ao salvar versao_web_churrasqueiro no localStorage:', storageErr);
                    return;
                }
                if (localStorage.getItem('versao_web_churrasqueiro') !== vServidor) return;
                _recarregandoPorVersaoChurrasco = true;
                console.log(`🔄 Nova versão do sistema encontrada (${vServidor} vs ${versaoSalva}). Recarregando...`);
                exibirTelaCarregamentoSistema('⚡ Atualizando Churrasqueiro', 'Nova versão do sistema detectada. Aplicando atualizações...');
                setTimeout(() => window.location.reload(true), 1500);
            }
        }
    } catch (e) {
        console.error('Erro ao verificar versão do sistema:', e);
    }
}
verificarVersaoSistema();
setInterval(() => {
    if (document.hidden) return;
    verificarVersaoSistema();
}, 5 * 60 * 1000);

document.addEventListener('click', () => {
    if (audioDesbloqueado) return;
    audioDesbloqueado = true;
    
    audioNotificacao.muted = true;
    audioNotificacao.play().then(() => {
        audioNotificacao.pause();
        audioNotificacao.currentTime = 0;
        if (somAtivo) {
            audioNotificacao.muted = false;
        }
        console.log('🔊 Áudio preparado!');
    }).catch(e => console.log('Erro ao preparar áudio:', e));
}, { once: true });

document.addEventListener('click', function(event) {
    const painel = document.getElementById('painel-notificacoes');
    if (!painel || painel.style.display === 'none') return;
    
    if (!painel.contains(event.target)) {
        const clicouNoSino = event.target.closest('[onclick*="togglePainelNotificacoes"]');
        if (!clicouNoSino) {
            painel.style.display = 'none';
        }
    }
});

let _toastTemplates = [];

async function carregarConfiguracoesToasts() {
  try {
    const res = await fetch('/api/toast-config/listar');
    const data = await res.json();
    if (data.success) {
      _toastTemplates = data.templates;
    }
  } catch (err) {
    console.error('Erro ao carregar configurações de Toasts:', err);
  }
}

function deveTocarSom(evento) {
  if (churrasqueiroPausado) return false;
  const c = typeof _toastTemplates !== 'undefined' ? _toastTemplates.find(x => x.evento === evento) : null;
  return c ? c.som !== false : true;
}

function dispararToastSistema(evento, dados = {}, fallbackText = '', fallbackTipo = 'success') {
  if (churrasqueiroPausado) {
    console.log(`⏸️ [Toast Alertas Churrasqueiro] Evento [${evento}] suprimido: Churrasqueiro em PAUSA (fora da fila).`);
    return false;
  }
  const config = _toastTemplates.find(x => x.evento === evento);
  const ativo = config ? config.ativo : true;
  if (!ativo) {
    console.log(`💬 [Toast Alertas] Evento [${evento}] está desativado pelo administrador.`);
    return false;
  }
  
  // Se config.texto for vazio/nulo, usa o fallbackText (padrão do código)
  const template = (config && config.texto) ? config.texto : fallbackText;
  if (!template) {
    console.warn(`💬 [Toast Alertas] Evento [${evento}] sem texto configurado e sem fallback.`);
    return false;
  }
  
  const mesaVal = dados.mesa_numero || dados.mesaNum || dados.mesa_id || dados.nMesa || dados.mesa || '';
  const clienteVal = dados.cliente || dados.nomeExibicao || '';
  const itensVal = dados.itens || '';
  const statusVal = dados.status || '';
  const msgVal = dados.mensagem || '';
  const pedidoIdVal = dados.pedido_id || dados.id || dados.pedidoId || '';
  
  let msgFinal = template
    .replace(/{mesa}/g, mesaVal)
    .replace(/{cliente}/g, clienteVal)
    .replace(/{itens}/g, itensVal)
    .replace(/{status}/g, statusVal)
    .replace(/{pedido_id}/g, pedidoIdVal)
    .replace(/{mensagem}/g, msgVal)
    .replace(/\bMesa\s+(?=(?:BALC[ÃA]O|DELIVERY|Comanda\b|Mesa\b|Funcion[áa]rio\b))/gi, '');

  if (evento === 'pedido-atrasado-churrasco' && /há mais de 10 minutos/i.test(msgFinal)) {
    msgFinal = msgFinal.replace(/há mais de 10 minutos/gi, 'há mais de 25 minutos');
  }

  if (pedidoIdVal && !msgFinal.includes('#' + pedidoIdVal) && (dados.is_balcao || /\bbalc[aã]o\b/i.test(msgFinal) || String(evento).startsWith('pedido-atrasado'))) {
    if (/\bbalc[aã]o\b/i.test(msgFinal)) {
      msgFinal = msgFinal.replace(/\b(balc[aã]o)\b/i, `$1 #${pedidoIdVal}`);
    } else {
      msgFinal = `#${pedidoIdVal} • ${msgFinal}`;
    }
  }

  if (itensVal && !template.includes('{itens}') && !msgFinal.includes(itensVal)) {
    msgFinal += ` • ${itensVal}`;
  }
    
  const tipo = config ? (config.tipo === 'erro' ? 'error' : (config.tipo === 'sucesso' ? 'success' : 'info')) : fallbackTipo;
  mostrarToast(msgFinal, tipo);
  return true;
}

function showLoading(show = true, text = "Processando...") {
  const el = document.getElementById('loading-rapido');
  const txt = document.getElementById('loading-rapido-texto');
  if (el) {
    if (txt) txt.innerText = text;
    el.style.display = show ? 'flex' : 'none';
  }
}

// =============================================
// 🎵 MODAL DE SELEÇÃO DE TOQUE - CHURRASQUEIRO
// =============================================
const SONS_CHURRASQUEIRO = [
  { id: 'original',           label: '🔥 Original',          file: 'notificacao.mp3' },
  { id: 'sino_moderno',       label: '🔔 Sino Moderno',       file: 'sons/sino_moderno.wav' },
  { id: 'campainha_classica', label: '🎶 Campainha Clássica', file: 'sons/campainha_classica.wav' },
  { id: 'alerta_digital',     label: '📳 Alerta Digital',     file: 'sons/alerta_digital.wav' },
  { id: 'alerta_urgente',     label: '🚨 Alerta Urgente',     file: 'sons/alerta_urgente.wav' },
  { id: 'sino_cristal',       label: '🎵 Sino de Cristal',    file: 'sons/sino_cristal.wav' },
  { id: 'suave',              label: '🌿 Suave',              file: 'sons/suave.wav' },
  { id: 'mudo',               label: '🔕 Mudo',               file: null },
];

let _somPreviewAudio = null;
let _somSelecionadoTemp = null;

function abrirModalSom() {
  const modal = document.getElementById('modal-som-churrasqueiro');
  if (!modal) return;

  const somAtual = localStorage.getItem('churrasqueiro_som_global') || 'sino_moderno';
  _somSelecionadoTemp = somAtual;

  const lista = document.getElementById('lista-sons-churrasqueiro');
  lista.innerHTML = '';

  SONS_CHURRASQUEIRO.forEach(som => {
    const selecionado = som.id === somAtual;
    const item = document.createElement('div');
    item.id = `som-item-${som.id}`;
    item.style.cssText = `
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 16px; border-radius: 12px; cursor: pointer;
      border: 2px solid ${selecionado ? '#e67e22' : '#eee'};
      background: ${selecionado ? '#fff5eb' : '#fafafa'};
      transition: all 0.2s;
    `;
    item.innerHTML = `
      <div style="display:flex; align-items:center; gap:10px;">
        <div style="width:18px; height:18px; border-radius:50%; border:2px solid #e67e22;
          background:${selecionado ? '#e67e22' : 'transparent'}; flex-shrink:0;"></div>
        <span style="font-size:0.95rem; font-weight:${selecionado ? '700' : '500'}; color:#2c3e50;">${som.label}</span>
      </div>
      ${som.file ? `<button onclick="event.stopPropagation(); previewSomChurrasqueiro('${som.file}', this)" 
        style="background:#e67e22; border:none; border-radius:8px; padding:5px 10px; color:white; font-size:0.8rem; cursor:pointer; flex-shrink:0;">
        ▶ Ouvir
      </button>` : ''}
    `;
    item.addEventListener('click', () => selecionarSomChurrasqueiro(som.id));
    lista.appendChild(item);
  });

  modal.style.display = 'flex';
}

function fecharModalSom() {
  const modal = document.getElementById('modal-som-churrasqueiro');
  if (modal) modal.style.display = 'none';
  if (_somPreviewAudio) { _somPreviewAudio.pause(); _somPreviewAudio = null; }
}

function selecionarSomChurrasqueiro(somId) {
  _somSelecionadoTemp = somId;
  SONS_CHURRASQUEIRO.forEach(som => {
    const item = document.getElementById(`som-item-${som.id}`);
    if (!item) return;
    const selecionado = som.id === somId;
    item.style.borderColor = selecionado ? '#e67e22' : '#eee';
    item.style.background = selecionado ? '#fff5eb' : '#fafafa';
    const circulo = item.querySelector('div > div');
    const label = item.querySelector('div > span');
    if (circulo) circulo.style.background = selecionado ? '#e67e22' : 'transparent';
    if (label) label.style.fontWeight = selecionado ? '700' : '500';
  });
}

function previewSomChurrasqueiro(file, btn) {
  if (_somPreviewAudio) { _somPreviewAudio.pause(); _somPreviewAudio = null; }
  const basePath = isNativeApp ? '' : '/app-churrasqueiro/';
  _somPreviewAudio = new Audio(basePath + file);
  _somPreviewAudio.play().catch(e => console.warn('Preview bloqueado:', e));
  if (btn) { btn.textContent = '⏹ Stop'; btn.onclick = (ev) => { ev.stopPropagation(); if (_somPreviewAudio) { _somPreviewAudio.pause(); _somPreviewAudio = null; } btn.textContent = '▶ Ouvir'; btn.onclick = (e2) => { e2.stopPropagation(); previewSomChurrasqueiro(file, btn); }; }; }
}

async function salvarSomChurrasqueiro() {
  if (!_somSelecionadoTemp) return;
  try {
    localStorage.setItem('churrasqueiro_som_global', _somSelecionadoTemp);
    const res = await fetch('/api/config/som-global', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ somChurrasco: _somSelecionadoTemp })
    });
    const data = await res.json();
    if (data.success) {
      mostrarToast('🎵 Toque salvo com sucesso!', 'success');
    } else {
      mostrarToast('⚠️ Salvo localmente (sem sync).', 'warning');
    }
  } catch (e) {
    localStorage.setItem('churrasqueiro_som_global', _somSelecionadoTemp);
    mostrarToast('🎵 Toque salvo localmente!', 'success');
  }
  fecharModalSom();
}

// =============================================
// ⬆️ BOTÃO FLUTUANTE: SUBIR PARA O TOPO
// =============================================
function subirAoTopo() {
  window.scrollTo({
    top: 0,
    behavior: 'smooth'
  });
}

function inicializarBotaoScrollTopo() {
  const btn = document.getElementById('btn-scroll-top');
  if (!btn) return;
  const verificarScroll = () => {
    const scrollY = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
    if (scrollY > 250) {
      btn.classList.add('visible');
    } else {
      btn.classList.remove('visible');
    }
  };
  window.addEventListener('scroll', verificarScroll, { passive: true });
  verificarScroll();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', inicializarBotaoScrollTopo);
} else {
  inicializarBotaoScrollTopo();
}
