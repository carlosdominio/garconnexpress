const API_BASE_URL = 'https://garconnexpress.vercel.app'; // URL DO SEU SERVIDOR

let menu = [];
let mesas = [];
let timeoutPusher = null;
let configCozinhaCategorias = []; // Estado global das categorias da cozinha
let configChurrascoCategorias = []; // Estado global das categorias do churrasco
let mesasCompartilhadasAtivas = false; // Permite todos os garçons atenderem qualquer mesa

// --- INTEGRAÇÃO CAPACITOR NATIVA ---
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

document.addEventListener('DOMContentLoaded', async () => {
  // Re-checa se o Capacitor carregou depois
  if (window.Capacitor && !isNativeApp) {
    isNativeApp = window.Capacitor.isNativePlatform();
  }
  
  console.log(`📱 Ambiente Nativo detectado: ${isNativeApp} (Protocolo: ${window.location.protocol})`);
  
  if (isNativeApp) {
     document.body.classList.add('native-app');
     
     // VERIFICA OTIMIZAÇÃO DE BATERIA (Evita suspensão do Pusher e FCM)
     try {
         const { BatteryOptimization } = Capacitor.Plugins;
         if (BatteryOptimization) {
             const { enabled } = await BatteryOptimization.isBatteryOptimizationEnabled();
             if (enabled) {
                 const aceitou = await mostrarConfirmacao(
                     "Para não perder avisos de pedidos quando a tela estiver desligada, permita que o aplicativo funcione sem restrições de bateria.",
                     "Otimização de Bateria",
                     "Permitir",
                     "Agora não",
                     "🔋"
                 );
                 if (aceitou) {
                     try {
                         await BatteryOptimization.requestIgnoreBatteryOptimization();
                     } catch(e) {
                         console.warn('Aviso ao solicitar ignore battery optimization:', e);
                     }
                 }
             }
         }
     } catch(e) { console.warn('Aviso Bateria:', e); }

     limparNotificacoesNativas();
     if (window.Capacitor && window.Capacitor.Plugins && localStorage.getItem('garcom_token')) {
        await registerNativePush();
     }
  }

  if (!isNativeApp && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js')
        .then(reg => {
          console.log('🚀 Service Worker registrado!', reg);
          if (localStorage.getItem('garcom_token')) subscribeToPush();
        })
        .catch(err => console.log('❌ Erro ao registrar Service Worker:', err));
    });
  }

  // Verifica versão do sistema contra descompasso de deploy
  verificarVersaoSistema();
  setInterval(() => {
    if (document.hidden) return;
    verificarVersaoSistema();
  }, 5 * 60 * 1000);

  // Verifica atualização do APK nativo (Apenas no Android)
  const isAndroidDevice = (window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android') ||
                          /Android/i.test(navigator.userAgent);
  if (isNativeApp && isAndroidDevice) {
    verificarAtualizacaoApk('garcom');
  }
});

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

async function verificarAtualizacaoApk(appTipo, isFromPusher = false) {
  // APK é exclusivo para Android! No iOS ou navegadores web comuns, nunca verifica nem baixa APK.
  const isAndroid = (window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android') ||
                    /Android/i.test(navigator.userAgent);
  if (!isAndroid) {
    console.log('[APK Update] Dispositivo não é Android. Ignorando atualização de APK.');
    return;
  }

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
        exibirTelaCarregamentoSistema('⚡ Atualizando GarçomExpress', 'O administrador aplicou novas configurações. Atualizando sistema...');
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
              exibirTelaCarregamentoSistema('⚡ Aplicativo Bloqueado', 'Baixando nova versão do sistema. Instale o APK baixado para poder voltar a utilizar o GarçomExpress.');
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
async function verificarVersaoSistema() {
  try {
    const res = await fetch('/api/versao');
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.versao) {
      const vServidor = String(data.versao).trim();
      const versaoSalva = localStorage.getItem('versao_web_garcom') || CLIENT_VERSION;
      if (vServidor !== versaoSalva) {
        if (typeof pedidoAtual !== 'undefined' && pedidoAtual.length > 0) {
          console.log('⚠️ Nova versão disponível, mas aguardando esvaziamento do carrinho para recarregar.');
          return;
        }
        localStorage.setItem('versao_web_garcom', vServidor);
        console.log(`🔄 Nova versão do sistema encontrada (${vServidor} vs ${versaoSalva}). Recarregando...`);
        exibirTelaCarregamentoSistema('⚡ Atualizando Garçom', 'Nova versão do sistema detectada. Aplicando atualizações...');
        setTimeout(() => window.location.reload(true), 1500);
      }
    }
  } catch (e) {
    console.error('Erro ao verificar versão do sistema:', e);
  }
}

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
    if (!isNativeApp && 'serviceWorker' in navigator && 'PushManager' in window) {
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      if (reg && reg.pushManager) {
        const sub = await reg.pushManager.getSubscription().catch(() => null);
        if (sub && typeof sub.unsubscribe === 'function') {
          await sub.unsubscribe().catch(() => {});
        }
      }
    }
  } catch (e) {
    console.warn('Aviso ao desregistrar push no logout:', e);
  }
  try {
    if (pusherInstancia && typeof pusherInstancia.disconnect === 'function') {
      pusherInstancia.disconnect();
    }
  } catch (e) {}
  pusherInstancia = null;
  window._ultimoTokenFcm = null;
  _ultimoTokenFcmGarcomSynced = null;
  _ultimoTokenFcmGarcomSyncAt = 0;
  _nativePushGarcomRegistrado = false;
}

// Limpa notificações quando o app volta para primeiro plano OU quando vai para segundo plano (ao sair do app)
document.addEventListener('visibilitychange', () => {
  if (isNativeApp) {
    if (document.visibilityState === 'visible' || document.visibilityState === 'hidden') {
      limparNotificacoesNativas();
    }
  }
});

let _nativePushGarcomCanaisCriados = false;
let _nativePushGarcomListenersRegistrados = false;
let _nativePushGarcomRegistrado = false;
let _nativePushGarcomInFlight = null;
let _ultimoTokenFcmGarcomSynced = null;
let _ultimoTokenFcmGarcomSyncAt = 0;
let _ultimoPausadoFcmGarcomSynced = null;
const _fcmAlertasRecentesGarcom = new Map();

function jaAlertouFcmGarcomRecentemente(chave, janelaMs = 8000) {
  if (!chave) return false;
  const ts = _fcmAlertasRecentesGarcom.get(String(chave));
  return Boolean(ts && (Date.now() - ts) < janelaMs);
}

function marcarFcmGarcomAlertado(chave) {
  if (!chave) return;
  const agora = Date.now();
  _fcmAlertasRecentesGarcom.set(String(chave), agora);
  if (_fcmAlertasRecentesGarcom.size > 100) {
    for (const [k, t] of _fcmAlertasRecentesGarcom.entries()) {
      if (agora - t > 60000) _fcmAlertasRecentesGarcom.delete(k);
    }
  }
}

async function garantirCanaisSomNativoGarcom(forcarAtualizacao = false) {
  try {
    if (!window.Capacitor || !window.Capacitor.Plugins) return;
    const { PushNotifications } = window.Capacitor.Plugins;
    if (!PushNotifications || window.Capacitor.getPlatform() !== 'android') return;
    if (_nativePushGarcomCanaisCriados && !forcarAtualizacao) return;

    const somTipo = localStorage.getItem('garcom_som_global') || 'campainha_classica';
    const somRec = somTipo === 'original' ? 'notificacao' : somTipo;
    const canalId = 'garcom_canal_' + somTipo;

    try { await PushNotifications.deleteChannel({ id: 'pedidos' }); } catch(e) {}
    try { await PushNotifications.deleteChannel({ id: 'pedidos_v4' }); } catch(e) {}

    // Cria o canal padrão com alta importância para evitar fallback (Miscellaneous)
    await PushNotifications.createChannel({
      id: 'garcom_v1',
      name: 'Alertas de Pedidos (Padrão)',
      description: 'Canal padrão para notificações urgentes',
      sound: 'notificacao',
      importance: 5,
      visibility: 1,
      vibration: true
    });

    // Cria o canal com o som personalizado
    await PushNotifications.createChannel({
      id: canalId,
      name: 'Alertas de Pedidos (' + somTipo + ')',
      description: 'Notificações de novos pedidos e chamados',
      sound: somRec,
      importance: 5,
      visibility: 1,
      vibration: true
    });

    _nativePushGarcomCanaisCriados = true;
  } catch (e) {
    console.warn('Erro ao criar canais de som nativo (Garçom):', e);
  }
}

async function registerNativePush() {
  if (_nativePushGarcomInFlight) return _nativePushGarcomInFlight;
  _nativePushGarcomInFlight = (async () => {
    try {
      const { PushNotifications } = window.Capacitor.Plugins;
      if (!PushNotifications) return;

      // Cria o canal de notificação com o som personalizado no Android (apenas 1x ou via som-global-atualizado)
      await garantirCanaisSomNativoGarcom(false);

      let permStatus = await PushNotifications.checkPermissions();
      if (permStatus.receive !== 'granted') {
        permStatus = await PushNotifications.requestPermissions();
      }

      if (permStatus.receive !== 'granted') {
        console.warn('❌ Permissão de notificação negada no Android.');
        return;
      }

      if (!_nativePushGarcomListenersRegistrados) {
        if (typeof PushNotifications.removeAllListeners === 'function') {
          try { await PushNotifications.removeAllListeners(); } catch(e) {}
        }

        PushNotifications.addListener('registration', async (token) => {
          console.log('🔥 Token FCM recebido:', token.value);
          window._ultimoTokenFcm = token.value;
          const tokenGarcom = localStorage.getItem('garcom_token');
          if (!tokenGarcom) return;

          const agora = Date.now();
          if (
            _ultimoTokenFcmGarcomSynced === token.value &&
            _ultimoPausadoFcmGarcomSynced === !!garcomPausado &&
            (agora - _ultimoTokenFcmGarcomSyncAt) < 10000
          ) {
            return;
          }
          _ultimoTokenFcmGarcomSynced = token.value;
          _ultimoPausadoFcmGarcomSynced = !!garcomPausado;
          _ultimoTokenFcmGarcomSyncAt = agora;

          await fetch('/api/subscribe', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + tokenGarcom
            },
            body: JSON.stringify({
              endpoint: token.value,
              keys: { p256dh: '', auth: '' },
              isNative: true,
              pausado: !!garcomPausado
            })
          }).then(res => {
            if (!res.ok) _ultimoTokenFcmGarcomSyncAt = 0;
          }).catch(e => {
            _ultimoTokenFcmGarcomSyncAt = 0;
            console.error("Erro ao sincronizar token FCM:", e);
          });
        });

        PushNotifications.addListener('pushNotificationReceived', async (notification) => {
          console.log('📩 Notificação recebida:', notification);

          if (!localStorage.getItem('garcom_token') || !localStorage.getItem('garcom_logado')) {
            console.log("🔒 [Garçom FCM Foreground] Notificação ignorada: usuário deslogado.");
            return;
          }

          // Se o garçom estiver em MODO PAUSA, silencia e ignora qualquer notificação push recebida em primeiro plano
          if (garcomPausado) {
            console.log("⏸️ [Garçom FCM Foreground] Notificação ignorada: Garçom em MODO PAUSA.");
            return;
          }

          if (notification && notification.data && typeof isEventoBalcaoGarcom === 'function' && isEventoBalcaoGarcom(notification.data)) {
            console.log("🔕 [Garçom FCM Foreground] Notificação de Balcão/Comanda de Balcão ignorada no app do garçom.");
            return;
          }

          // Se for um evento em tempo real já gerenciado pelo Pusher no foreground, ignore completamente o FCM no foreground
          const eventosPusher = [
            'novo-pedido', 'pedido-cancelado', 'chamado-garcom', 'pedido-pronto',
            'rascunho-recebido', 'solicitacao-fechamento-cliente', 'status-atualizado',
            'status-caixa-atualizado', 'caixa-encerrado', 'garcom-status-alterado', 'status-fila-alterado',
            'pedido-atrasado-garcom', 'pedido-atrasado', 'fechamento-atrasado',
            'aguardando-cliente-atrasado', 'aguardando-cliente-registro-atrasado',
            'comunicado-geral', 'estoque-baixo', 'teste-toast'
          ];
          const eventoNotif = notification.data ? String(notification.data.event || '').trim() : '';
          if (eventoNotif === 'status-caixa-atualizado' || eventoNotif === 'caixa-encerrado') {
            if (typeof aplicarEstadoCaixaGarcom === 'function') {
              const statusFcm = eventoNotif === 'caixa-encerrado'
                ? 'fechado'
                : String(notification.data?.status || '').trim().toLowerCase();
              if (statusFcm === 'fechado' || statusFcm === 'aberto') {
                aplicarEstadoCaixaGarcom(statusFcm === 'aberto', false);
              }
            }
            if (typeof atualizarStatusCaixa === 'function') atualizarStatusCaixa(false, true);
          }
          if (!document.hidden && eventoNotif && eventosPusher.includes(eventoNotif)) {
            console.log("Ignorando FCM foreground para evento '" + eventoNotif + "' (já tratado pelo Pusher).");
            if (typeof carregarMesas === 'function') carregarMesas();
            return;
          }

          const pIdNotif = notification.data ? String(notification.data.pedido_id || notification.data.id || '') : '';
          const dedupeFcmKey = (eventoNotif || pIdNotif) ? `${eventoNotif || 'fcm'}:${pIdNotif || (notification.title || '')}` : null;
          if (dedupeFcmKey && jaAlertouFcmGarcomRecentemente(dedupeFcmKey)) {
            return;
          }
          if (dedupeFcmKey) marcarFcmGarcomAlertado(dedupeFcmKey);

          // Tenta tocar o som manualmente se estiver em primeiro plano
          try {
            if (!document.hidden && Date.now() - ultimoSomTocado > 2000) {
              ultimoSomTocado = Date.now();
              const audio = new Audio('notificacao.mp3');
              await audio.play();
            }
          } catch (e) { console.error("Erro ao tocar áudio foreground:", e); }

          // Vibração Nativa (Haptics)
          if (!document.hidden && window.Capacitor && window.Capacitor.Plugins.Haptics) {
            try {
              await window.Capacitor.Plugins.Haptics.vibrate();
            } catch (e) { console.error("Erro vibração:", e); }
          }

          if (typeof carregarMesas === 'function') carregarMesas();

          // Mostra Toast interno com as informações da notificação recebida no foreground
          try {
            if (notification && (notification.title || notification.body)) {
              const title = notification.title || 'Alerta';
              const body = notification.body || '';
              const tipo = title.includes('ATRASO') || title.includes('atraso') ? 'warning' : 'info';
              if (typeof mostrarToast === 'function') {
                mostrarToast(body, tipo, title);
              }
            }
          } catch (err) {
            console.error("Erro ao exibir toast de notificação foreground:", err);
          }
        });

        // --- NOVO: TRATAMENTO DE CLIQUE NA NOTIFICAÇÃO ---
        PushNotifications.addListener('pushNotificationActionPerformed', (notification) => {
          console.log('🖱️ Clique na notificação detectado:', notification);
          // Ao clicar, garante que os dados (incluindo status do caixa) estão atualizados
          if (typeof atualizarStatusCaixa === 'function') atualizarStatusCaixa(false, true);
          if (typeof carregarMesas === 'function') carregarMesas(true);
          // Tenta focar na janela do app (nativo já faz isso, mas aqui reforçamos)
        });

        _nativePushGarcomListenersRegistrados = true;
      }

      if (!_nativePushGarcomRegistrado) {
        _nativePushGarcomRegistrado = true;
        await PushNotifications.register();
      }
    } catch (error) {
      _nativePushGarcomRegistrado = false;
      console.error('❌ Erro Push Nativo:', error);
    } finally {
      _nativePushGarcomInFlight = null;
    }
  })();
  return _nativePushGarcomInFlight;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function subscribeToPush() {
  if (window.Capacitor && window.Capacitor.isNative) {
    console.log('Ambiente nativo detectado, ignorando Web Push para evitar duplicidade.');
    return;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  
  if ('Notification' in window && Notification.permission === 'denied') {
    console.warn('⚠️ Web Push desativado: Permissão de notificação foi bloqueada no navegador.');
    return;
  }

  if ('Notification' in window && Notification.permission === 'default') {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
    } catch(e) {}
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let subscription = await reg.pushManager.getSubscription();
    
    if (!subscription) {
      const response = await fetch('/api/vapid-publicKey');
      const data = await response.json();
      if (!data.publicKey || data.publicKey.trim() === '') {
        console.warn('⚠️ Web Push desativado: Chave VAPID_PUBLIC_KEY não configurada no servidor Vercel.');
        return;
      }
      const convertedVapidKey = urlBase64ToUint8Array(data.publicKey);
      
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey
      });
    }
    
    const subPayload = typeof subscription.toJSON === 'function' ? subscription.toJSON() : JSON.parse(JSON.stringify(subscription));
    subPayload.app_type = 'garcom';
    subPayload.pausado = !!garcomPausado;

    await fetch('/api/subscribe', {
      method: 'POST',
      body: JSON.stringify(subPayload),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + localStorage.getItem('garcom_token')
      }
    });
    console.log('✅ Web Push (Background Nativo) ativado com sucesso!');
  } catch (error) {
    if (error.name === 'NotAllowedError') {
      console.warn('⚠️ Web Push desativado pelo navegador: Permissão de notificações negada pelo usuário.');
    } else {
      console.error('❌ Falha ao inscrever no Web Push:', error);
    }
  }
}

let configCozinhaLoaded = false; // Flag para saber se já carregou do servidor
let configChurrascoLoaded = false; // Flag para saber se já carregou do servidor do churrasco

// Helper para fechar modal de opções ou resumo ao tocar no backdrop bloqueador
function fecharOpcoesOuResumo() {
  const resumo = document.getElementById('modal-resumo-mesa');
  if (resumo && resumo.style.display !== 'none' && resumo.style.display !== '') {
    fecharResumoMesa();
  } else {
    fecharOpcoes();
  }
}

let _garcomModalRefs = null;
function getGarcomModalRefs() {
  if (_garcomModalRefs && _garcomModalRefs.modalOpcoes && document.contains(_garcomModalRefs.modalOpcoes)) {
    return _garcomModalRefs;
  }
  const modalOpcoes = document.getElementById('modal-opcoes');
  _garcomModalRefs = {
    modalOpcoes,
    modalResumo: document.getElementById('modal-resumo-mesa'),
    modalFechamento: document.getElementById('modal-fechamento-garcom'),
    modalSistema: document.getElementById('modal-sistema'),
    modalCarrinho: document.getElementById('modal-carrinho'),
    backdrop: document.getElementById('modal-opcoes-backdrop'),
    screenFechado: document.getElementById('closed-screen'),
    tituloOpcoes: document.getElementById('modal-mesa-titulo'),
    bannerTransf: document.getElementById('banner-transferencia-garcom'),
    btnRascunho: document.getElementById('btn-opcoes-rascunho'),
    btnConfirmarEntrega: document.getElementById('btn-opcoes-confirmar-entrega'),
    btnVerItens: modalOpcoes ? modalOpcoes.querySelector('.btn-ver-itens') : null,
    btnFecharConta: modalOpcoes ? modalOpcoes.querySelector('.btn-fechar-conta') : null,
    btnAdd: modalOpcoes ? modalOpcoes.querySelector('.btn-adicionar') : null,
    btnGerarCodigo: modalOpcoes ? modalOpcoes.querySelector('.btn-gerar-codigo') : null,
    btnCancelarCodigo: modalOpcoes ? modalOpcoes.querySelector('.btn-cancelar-codigo') : null,
    btnGerarQr: modalOpcoes ? modalOpcoes.querySelector('.btn-gerar-qr') : null,
    btnExpandir: document.getElementById('btn-opcoes-expandir'),
    btnCriarComanda: document.getElementById('btn-opcoes-criar-comanda'),
    btnTransferirMesa: document.getElementById('btn-opcoes-transferir-mesa')
  };
  return _garcomModalRefs;
}

// Helper para travar/destravar o scroll do fundo de forma leve e sem reflow pesado
function atualizarBloqueioScroll() {
  const refs = getGarcomModalRefs();
  const isVisivel = (el) => Boolean(el && el.style.display !== 'none' && el.style.display !== '');

  const opcoesAberto = isVisivel(refs.modalOpcoes) || isVisivel(refs.modalResumo);
  if (refs.backdrop) {
    const targetDisplay = opcoesAberto ? 'block' : 'none';
    if (refs.backdrop.style.display !== targetDisplay) {
      refs.backdrop.style.display = targetDisplay;
    }
  }

  const algumAberto = opcoesAberto || isVisivel(refs.modalFechamento) || isVisivel(refs.modalSistema) || isVisivel(refs.modalCarrinho);
  const estaFechado = Boolean(refs.screenFechado && refs.screenFechado.style.display === 'flex');
  const precisaTravar = algumAberto || estaFechado;

  if (document.body.classList.contains('modal-open') !== precisaTravar) {
    document.body.classList.toggle('modal-open', precisaTravar);
    document.documentElement.classList.toggle('modal-open', precisaTravar);
  }
}

// Helper para verificar se um item deve ir para a cozinha (Sincronizado com Backend)
function isItemParaCozinha(item) {
    if (!item) return false;
    
    // Se estiver explicitamente ou por categoria no churrasco, nunca vai para a cozinha
    if (isItemParaChurrasco(item)) {
        return false;
    }

    const envCozinha = item.enviar_cozinha;
    const cat = (item.categoria || '').trim().toUpperCase();

    // 1. Override Manual: Se for explicitamente 0/false ou 1/true, esse valor manda.
    if (envCozinha === 0 || envCozinha === false || envCozinha === '0' || envCozinha === 'false') return false;
    if (envCozinha === 1 || envCozinha === true || envCozinha === '1' || envCozinha === 'true') return true;

    // 2. Regra por Categoria: Se for NULL/Indefinido e a config foi carregada do servidor, usa estritamente a lista do Admin.
    if (configCozinhaLoaded) {
        return configCozinhaCategorias.includes(cat);
    }

    // 3. Bloqueio de Bebidas/Bar quando não houver categorias específicas configuradas
    if (cat.includes('BEBIDA') || cat.includes('CERVEJA') || cat.includes('REFRIGERANTE') || cat.includes('SUCO') || cat.includes('DRINK') || cat.includes('AGUA') || cat.includes('ÁGUA') || cat.includes('DOSE') || cat.includes('BAR') || cat.includes('VINHO') || cat.includes('WHISKY') || cat.includes('VODKA') || cat.includes('CACHAÇA') || cat.includes('CACHACA') || cat.includes('CHOPP') || cat.includes('ENERGÉTICO') || cat.includes('ENERGETICO') || cat.includes('SOBREMESA')) {
        return false;
    }

    // 4. Fallback: Se não há categorias configuradas e não é bebida/bar, por padrão vai para a cozinha.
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

// --- SUPRESSÃO DE ERROS DE WEBSOCKET (Pusher/Socket.io) ---
window.onerror = function(msg, url, line) {
  if (msg && typeof msg === 'string' && (msg.includes('WebSocket') || msg.includes('CLOSING') || msg.includes('CLOSED'))) {
    return true; // Suprime o erro
  }
};

const originalWarn = console.warn;
console.warn = function(...args) {
  const msg = args[0] ? (args[0].message || args[0].toString()) : '';
  if (typeof msg === 'string' && (msg.includes('WebSocket') || msg.includes('CLOSING') || msg.includes('CLOSED'))) return;
  originalWarn.apply(console, args);
};

const originalError = console.error;
console.error = function(...args) {
  const msg = args[0] ? (args[0].message || args[0].toString()) : '';
  if (typeof msg === 'string' && (msg.includes('WebSocket') || msg.includes('CLOSING') || msg.includes('CLOSED'))) return;
  originalError.apply(console, args);
};
// ---------------------------------------------------------

// Interceptador global para redirecionar ao login se a sessão expirar
  let _encerrandoSessao401 = false;
  function extrairPayloadTokenGarcom(token) {
    if (!token || typeof token !== 'string') return null;
    const partes = token.split('.');
    if (partes.length !== 3) return null;
    try {
      const base64 = partes[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
      return JSON.parse(atob(padded));
    } catch (e) {
      return null;
    }
  }

  const originalFetch = window.fetch;
  window.fetch = async (...args) => {
    let url = args[0];
    const token = localStorage.getItem('garcom_token');
    
    // Se for app nativo e a URL for interna, coloca a API_BASE_URL na frente
    if (isNativeApp && typeof url === 'string' && url.startsWith('/api/')) {
        url = API_BASE_URL + url;
        args[0] = url;
    }
    
    const method = (args[1] && args[1].method) ? args[1].method.toUpperCase() : 'GET';
    const isMutatingCall = (method === 'POST' || method === 'PUT' || method === 'DELETE') && typeof url === 'string' && url.includes('/api/');

    // Tratamento OFFLINE-FIRST
    if (!navigator.onLine && typeof window.salvarPedidoOffline === 'function') {
        if (method === 'POST' || method === 'PUT') {
            console.log("🌐 Sem internet. Salvando requisição no IndexedDB para sincronizar depois:", url);
            return await window.salvarPedidoOffline(url, args[1]);
        }
    }

    if (token) {
      if (!args[1]) args[1] = {};
      if (!args[1].headers) args[1].headers = {};
      args[1].headers['Authorization'] = `Bearer ${token}`;
    }

    if (isMutatingCall && typeof showLoading === 'function') {
      showLoading(true, 'Processando...');
    }

    try {
      // console.log(`🌐 FETCH INICIADO: ${args[0]}`, args[1] || {});
      const response = await originalFetch(...args);

      if (!response.ok) {
        console.error(`❌ ERRO DE FETCH [${response.status}] URL:`, args[0]);
        const text = await response.clone().text().catch(() => 'Erro ao ler corpo da resposta');
        console.error('📄 CORPO DO ERRO:', text.substring(0, 200));
        
        if (response.status >= 500) {
            if (typeof mostrarToast === 'function') mostrarToast("Erro no servidor. Tente novamente.", 'error');
        }
      }

      // Se a sessão expirar ou for invalidada pelo servidor (401)
      const reqUrlStr = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url ? args[0].url : String(args[0] || ''));
      if (response.status === 401 && !reqUrlStr.includes('/api/login') && !reqUrlStr.includes('/api/admin/login')) {
        if (!_encerrandoSessao401) {
          _encerrandoSessao401 = true;
          let motivo401 = 'Sessão expirada ou encerrada pelo servidor.';
          try {
            const errBody = await response.clone().json();
            if (errBody && errBody.error) motivo401 = String(errBody.error);
          } catch (e) {}
          console.warn(`⚠️ Sessão encerrada (401) em [${reqUrlStr}]: ${motivo401}`);
          try {
            sessionStorage.setItem('garcom_ultimo_logout_motivo', motivo401);
          } catch (e) {}
          localStorage.removeItem('garcom_logado');
          localStorage.removeItem('garcom_token');
          window.location.reload();
        }
      }
      return response;
    } catch (error) {
      console.error("❌ ERRO DE REDE/FETCH:", error, "URL:", args[0]);

      // Fallback Offline: se a conexão falhar durante envio de pedidos, salva no IndexedDB
      if ((method === 'POST' || method === 'PUT') && typeof window.salvarPedidoOffline === 'function' && typeof url === 'string' && url.includes('/api/pedidos')) {
        console.warn("⚠️ Falha de rede ao enviar pedido. Salvando automaticamente no rascunho offline...");
        return await window.salvarPedidoOffline(url, args[1]);
      }

      // Não bloqueia com modal genérico. O chamador (ex: enviarPedido, login) trata com mensagem amigável.
      throw error;
    } finally {
      if (isMutatingCall && typeof showLoading === 'function') {
        showLoading(false);
      }
    }
  };

let mesaAtual = null;
let pedidoAtual = [];
let pedidoAbertoNaMesa = null;
let garcomLogado = null;
let caixaAberto = false;
let categoriaAtual = sessionStorage.getItem('garcom_categoria_atual') || 'todas';
let garcomPausado = localStorage.getItem('garcom_pausado') === 'true';
let pusherInstancia = null; // Instância global do Pusher para reconexão

// --- WAKE LOCK API (Evita que a tela desligue) ---
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      console.log('🔒 Wake Lock ativado! A tela não vai apagar.');
      wakeLock.addEventListener('release', () => {
        console.log('🔓 Wake Lock liberado.');
        wakeLock = null;
      });
    }
  } catch (err) {
    console.error(`❌ Erro Wake Lock: ${err.name}, ${err.message}`);
  }
}

// --- VISIBILITY & RESUME SYNC (Reconexão Agressiva ao voltar ao app) ---
const RESUME_LOADING_TEXTO = 'Conectando ao servidor...';
const RESUME_SYNC_TIMEOUT_MS = 6000;
const RESUME_MIN_VISUAL_MS = 280;
const RESUME_MIN_BLIP_MS = 400;

let lastSyncTime = 0;
let _appEsteveEmSegundoPlano = false;
let _foiParaHiddenSegundoPlano = false;
let _segundoPlanoDesdeAt = 0;
let _resumeSyncInFlight = null;
let _resumeLoadingSeq = 0;

/** Marca que o aplicativo foi para segundo plano para exibir o modal na retomada. */
function marcarSaidaParaSegundoPlano(viaHidden = false) {
  if (!garcomLogado || !localStorage.getItem('garcom_token')) return;
  if (!_appEsteveEmSegundoPlano) {
    _appEsteveEmSegundoPlano = true;
    _segundoPlanoDesdeAt = Date.now();
  }
  if (viaHidden) {
    _foiParaHiddenSegundoPlano = true;
  }
}

/** Garante que o modal rápido só apareça quando a tela inicial/boot não estiver ativa e houver rede. */
function podeExibirModalLoadingRetomada() {
  if (!navigator.onLine || typeof showLoading !== 'function') return false;
  const initialLoader = document.getElementById('initial-loading-screen');
  if (initialLoader && initialLoader.style.display !== 'none') return false;
  const bootOverlay = document.getElementById('screen-loading-overlay');
  if (bootOverlay && bootOverlay.style.display !== 'none') return false;
  const loadingAtual = document.getElementById('loading-rapido');
  if (loadingAtual && loadingAtual.style.display === 'flex') return false;
  return true;
}

/** Sincroniza caixa, mesas e Pusher ao retomar o app, exibindo modal durante a comunicação com o servidor. */
async function sincronizarAoRetomarFoco(origem = 'focus') {
  if (!garcomLogado || !localStorage.getItem('garcom_token')) return;
  requestWakeLock();
  if (_resumeSyncInFlight) return _resumeSyncInFlight;

  const now = Date.now();
  const retornouDeSegundoPlano = _appEsteveEmSegundoPlano;
  const viaHidden = _foiParaHiddenSegundoPlano;
  const tempoEmSegundoPlano = _segundoPlanoDesdeAt ? (now - _segundoPlanoDesdeAt) : 0;

  _appEsteveEmSegundoPlano = false;
  _foiParaHiddenSegundoPlano = false;
  _segundoPlanoDesdeAt = 0;

  const foiSaidaReal = retornouDeSegundoPlano && (viaHidden || tempoEmSegundoPlano >= RESUME_MIN_BLIP_MS);
  if (!foiSaidaReal && (now - lastSyncTime <= 4000)) return;
  if (foiSaidaReal && (now - lastSyncTime <= 1200)) return;

  lastSyncTime = now;
  console.log(`👀 App voltou ao foco (${origem})! Sincronizando dados e caixa...`);

  const exibirModal = foiSaidaReal && podeExibirModalLoadingRetomada();
  const syncToken = exibirModal ? ++_resumeLoadingSeq : 0;
  if (exibirModal) {
    showLoading(true, RESUME_LOADING_TEXTO);
  }

  _resumeSyncInFlight = (async () => {
    try {
      if (pusherInstancia && pusherInstancia.connection && pusherInstancia.connection.state !== 'connected') {
        console.log('🔌 Reconectando Pusher...');
        pusherInstancia.connect();
      }

      const tarefasSync = [carregarMesas(true)];
      if (typeof atualizarStatusCaixa === 'function') {
        tarefasSync.push(atualizarStatusCaixa(false, true));
      }

      const syncPromise = Promise.allSettled(tarefasSync);
      if (exibirModal) {
        let timeoutId = null;
        const timeoutPromise = new Promise(resolve => {
          timeoutId = setTimeout(resolve, RESUME_SYNC_TIMEOUT_MS);
        });
        const minVisualPromise = new Promise(resolve => setTimeout(resolve, RESUME_MIN_VISUAL_MS));
        await Promise.race([
          Promise.all([syncPromise, minVisualPromise]),
          timeoutPromise
        ]);
        if (timeoutId) clearTimeout(timeoutId);
      } else {
        await syncPromise;
      }
    } finally {
      _resumeSyncInFlight = null;
      if (exibirModal && _resumeLoadingSeq === syncToken) {
        const loadingEl = document.getElementById('loading-rapido');
        const loadingTxt = document.getElementById('loading-rapido-texto');
        const textoAtual = loadingTxt ? (loadingTxt.innerText || loadingTxt.textContent) : '';
        if (loadingEl && loadingEl.style.display === 'flex' && (!loadingTxt || textoAtual === RESUME_LOADING_TEXTO)) {
          showLoading(false);
        }
      }
    }
  })();

  return _resumeSyncInFlight;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    marcarSaidaParaSegundoPlano(true);
  } else if (document.visibilityState === 'visible') {
    sincronizarAoRetomarFoco('visibilitychange');
  }
});

// Listener nativo do Capacitor para ciclo de vida de app móvel
if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
  try {
    window.Capacitor.Plugins.App.addListener('appStateChange', (state) => {
      if (state && !state.isActive) {
        marcarSaidaParaSegundoPlano(false);
      } else if (state && state.isActive) {
        console.log('📱 Capacitor: App voltou ao primeiro plano (isActive: true)');
        sincronizarAoRetomarFoco('capacitor-appStateChange');
      }
    });
  } catch (e) {
    console.warn('Erro ao configurar listener App.appStateChange:', e);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  verificarSessao();
  atualizarInterfacePausa();

  if (!garcomLogado) {
    let motivoSaida = null;
    try {
      motivoSaida = sessionStorage.getItem('garcom_ultimo_logout_motivo');
      if (motivoSaida) sessionStorage.removeItem('garcom_ultimo_logout_motivo');
    } catch (e) {}
    if (motivoSaida) {
      if (typeof Swal !== 'undefined') {
        Swal.fire({
          title: '🔒 Sessão Encerrada',
          text: motivoSaida,
          icon: 'warning',
          confirmButtonColor: '#e74c3c',
          confirmButtonText: 'OK'
        });
      } else if (typeof mostrarAlerta === 'function') {
        mostrarAlerta(motivoSaida, 'Sessão Encerrada', '🔒');
      }
    }
  }
  
  // Ativa o Wake Lock no primeiro clique do usuário
  document.body.addEventListener('click', () => {
    if (!wakeLock) requestWakeLock();
  }, { once: true });
});

async function togglePausa() {
  if (!garcomLogado) return;
  
  const check = document.getElementById('check-pausa');
  // Se o checkbox está marcado, o garçom está ONLINE (Disponível na fila)
  // Se desmarcado, está PAUSADO.
  garcomPausado = !check.checked;
  localStorage.setItem('garcom_pausado', garcomPausado);
  
  try {
    const token = localStorage.getItem('garcom_token');
    await fetch('/api/garcom/pausar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        pausado: garcomPausado,
        endpoint: window._ultimoTokenFcm || null
      })
    });
    
    atualizarInterfacePausa();
    const status = garcomPausado ? "PAUSADO" : "DISPONÍVEL";
    console.log(`👤 Status do garçom: ${status}`);
  } catch (e) {
    console.error("Erro ao sincronizar pausa:", e);
  }
}

function atualizarInterfacePausa() {
  const check = document.getElementById('check-pausa');
  const label = document.getElementById('label-pausa');
  const slider = document.getElementById('slider-pausa');
  
  if (!check || !label) return;
  
  // check.checked = true significa que ele está NA FILA (Disponível)
  check.checked = !garcomPausado;
  
  if (garcomPausado) {
    label.textContent = 'PAUSADO';
    label.style.color = '#e67e22'; // Laranja
    if (slider) slider.style.backgroundColor = '#ccc';
  } else {
    label.textContent = 'NA FILA';
    label.style.color = '#2ecc71'; // Verde
    if (slider) slider.style.backgroundColor = '#27ae60';
  }
}

function verificarSessao() {
  const salvo = localStorage.getItem('garcom_logado');
  if (salvo) {
    garcomLogado = JSON.parse(salvo);
    const telaLogin = document.getElementById('tela-login');
    if (telaLogin) telaLogin.style.display = 'none';
    const nomeExib = document.getElementById('garcom-nome-exibicao');
    if (nomeExib) nomeExib.textContent = `Garçom: ${garcomLogado.nome}`;
    iniciarApp();
  }
}
// FUNÇÕES DE SISTEMA (SUBSTITUIÇÃO DE ALERT/CONFIRM)
function mostrarAlerta(msg, titulo = "Aviso", icone = "🔔", textoParaCopiar = null) {
  return new Promise(resolve => {
    const btnCancelar = document.getElementById('btn-sistema-cancelar');
    const btnConfirmar = document.getElementById('btn-sistema-confirmar');
    
    // Reseta larguras e estilos customizados para respeitar o flexbox/css original
    btnCancelar.style.width = '';
    btnCancelar.style.background = '';
    btnCancelar.style.color = '';
    btnConfirmar.style.width = '';
    btnConfirmar.style.background = '';
    btnConfirmar.style.color = '';

    document.getElementById('modal-sistema-icon').innerText = icone;
    document.getElementById('modal-sistema-titulo').innerText = titulo;
    document.getElementById('modal-sistema-mensagem').innerHTML = msg;
    btnCancelar.classList.add('hidden');
    
    const btnCopiar = document.getElementById('btn-sistema-copiar');
    if (textoParaCopiar && btnCopiar) {
      btnCopiar.style.display = 'block';
      btnCopiar.onclick = () => {
        navigator.clipboard.writeText(textoParaCopiar).then(() => {
          const originalText = btnCopiar.innerText;
          btnCopiar.innerText = "Copiado!";
          btnCopiar.style.background = "#27ae60";
          setTimeout(() => {
            btnCopiar.innerText = originalText;
            btnCopiar.style.background = "#3498db";
          }, 2000);
        });
      };
    } else if (btnCopiar) {
      btnCopiar.style.display = 'none';
    }

    btnConfirmar.innerText = "OK";
    btnConfirmar.style.background = "#27ae60";

    const modal = document.getElementById('modal-sistema');
    modal.style.display = 'flex';
    atualizarBloqueioScroll();

    btnConfirmar.onclick = () => {
      modal.style.display = 'none';
      atualizarBloqueioScroll();
      if (btnCopiar) btnCopiar.style.display = 'none';
      resolve(true);
    };
  });
}

function mostrarConfirmacao(msg, titulo = "Confirmação", txtConfirmar = "Confirmar", txtCancelar = "Cancelar", icone = "❓") {
  return new Promise(resolve => {
    const btnCancelar = document.getElementById('btn-sistema-cancelar');
    const btnConfirmar = document.getElementById('btn-sistema-confirmar');
    
    // Reseta larguras e estilos customizados para respeitar o flexbox/css original
    btnCancelar.style.width = '';
    btnCancelar.style.background = '';
    btnCancelar.style.color = '';
    btnConfirmar.style.width = '';
    btnConfirmar.style.background = '';
    btnConfirmar.style.color = '';

    document.getElementById('modal-sistema-icon').innerText = icone;
    document.getElementById('modal-sistema-titulo').innerText = titulo;
    document.getElementById('modal-sistema-mensagem').innerHTML = msg;
    btnCancelar.classList.remove('hidden');
    btnCancelar.innerText = txtCancelar;
    btnConfirmar.innerText = txtConfirmar;
    btnConfirmar.style.background = "#e74c3c";

    const modal = document.getElementById('modal-sistema');
    modal.style.display = 'flex';
    atualizarBloqueioScroll();

    btnConfirmar.onclick = () => {
      modal.style.display = 'none';
      atualizarBloqueioScroll();
      resolve(true);
    };

    btnCancelar.onclick = () => {
      modal.style.display = 'none';
      atualizarBloqueioScroll();
      resolve(false);
    };
  });
}

function showLoading(show = true, text = "Processando...") {
  const el = document.getElementById('loading-rapido');
  const txt = document.getElementById('loading-rapido-texto');
  if (el) {
    if (txt) txt.innerText = text;
    el.style.display = show ? 'flex' : 'none';
  }
}

async function realizarLogin(forcar = false) {
  const usuario = document.getElementById('login-usuario').value;
  const senha = document.getElementById('login-senha').value;
  const btnLogin = document.getElementById('btn-login');
  const spinner = btnLogin ? btnLogin.querySelector('.spinner') : null;
  const btnText = document.getElementById('btn-login-text');

  if (!usuario || !senha) {
    return await mostrarAlerta("Por favor, preencha o usuário e a senha antes de entrar.", "Campos Vazios", "⚠️");
  }

  // Ativar Loading
  if (btnLogin) btnLogin.disabled = true;
  if (spinner) spinner.style.display = 'inline-block';
  if (btnText) btnText.textContent = 'Entrando...';

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, senha, app: 'garcom', forcarLogin: !!forcar })
    });

    if (res.ok) {
      const data = await res.json();
      garcomLogado = data.garcom;
      localStorage.setItem('garcom_logado', JSON.stringify(garcomLogado));
      if (data.token) localStorage.setItem('garcom_token', data.token); // Salva token
      if (data.garcom && typeof data.garcom.pausado !== 'undefined') {
        garcomPausado = !!data.garcom.pausado;
        localStorage.setItem('garcom_pausado', garcomPausado);
        atualizarInterfacePausa();
      }
      if (typeof mostrarToast === 'function') mostrarToast("Login realizado com sucesso!", "success");
      
      const telaLogin = document.getElementById('tela-login');
      if (telaLogin) telaLogin.style.display = 'none';
      const nomeExib = document.getElementById('garcom-nome-exibicao');
      if (nomeExib) nomeExib.textContent = `Garçom: ${garcomLogado.nome}`;
      
      await iniciarApp();
    } else if (res.status === 409) {
      // Resetar Loading
      if (btnLogin) btnLogin.disabled = false;
      if (spinner) spinner.style.display = 'none';
      if (btnText) btnText.textContent = 'Entrar';

      const resConfirm = await Swal.fire({
        title: '🔒 Conta em Uso',
        html: `O usuário <strong>${usuario}</strong> já está conectado em outro aparelho.<br><br>Deseja <strong>desconectar o outro aparelho</strong> e acessar neste?`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: '⚡ Desconectar Outro e Entrar',
        confirmButtonColor: '#e74c3c',
        cancelButtonText: 'Não, Cancelar',
        cancelButtonColor: '#95a5a6'
      });

      if (resConfirm.isConfirmed) {
        return await realizarLogin(true);
      }
    } else if (res.status === 429) {
      await mostrarAlerta("Muitas tentativas incorretas. Conta bloqueada por 15 minutos.", "Atenção (Segurança)", "🔒");
      // Resetar Loading em caso de erro
      if (btnLogin) btnLogin.disabled = false;
      if (spinner) spinner.style.display = 'none';
      if (btnText) btnText.textContent = 'Entrar';
    } else {
      const errData = await res.json().catch(() => ({}));
      const msgErro = errData.error || "Usuário ou senha incorretos.\n\nPor favor, verifique os dados digitados e tente novamente. Caso o erro persista, confirme suas credenciais com a gerência do restaurante.";
      await mostrarAlerta(msgErro, "Acesso Negado", "❌");
      // Resetar Loading em caso de erro
      if (btnLogin) btnLogin.disabled = false;
      if (spinner) spinner.style.display = 'none';
      if (btnText) btnText.textContent = 'Entrar';
    }
  } catch (err) {
    console.error("Erro no login:", err);
    await mostrarAlerta("Erro de conexão com o servidor.", "Erro", "❌");
    // Resetar Loading em caso de erro de rede
    if (btnLogin) btnLogin.disabled = false;
    if (spinner) spinner.style.display = 'none';
    if (btnText) btnText.textContent = 'Entrar';
  }
}

async function logout() {
  const result = await Swal.fire({
    title: 'Sair do Sistema?',
    text: 'Deseja realmente encerrar sua sessão?',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#e74c3c',
    cancelButtonColor: '#bdc3c7',
    confirmButtonText: 'SIM, SAIR',
    cancelButtonText: 'CANCELAR'
  });

  if (!result.isConfirmed) return;

  mostrarToast("Sessão encerrada com sucesso!", "info");
  exibirTelaCarregamentoSistema('Desconectando...', 'Limpando dados da sessão...');

  const token = localStorage.getItem('garcom_token');
  const fcmEndpointLogout = window._ultimoTokenFcm || null;
  await desativarPushAoEncerrarSessao();
  try {
    await Promise.race([
      fetch('/api/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ endpoint: fcmEndpointLogout, app_type: 'garcom' })
      }).catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 2500))
    ]);
  } finally {
    localStorage.removeItem('garcom_logado');
    localStorage.removeItem('garcom_token');
    setTimeout(() => {
      location.reload();
    }, 1200);
  }
}

async function iniciarApp() {
  exibirTelaCarregamentoSistema('Conectando...', 'Autenticando e carregando configurações...');
  solicitarPermissaoNotificacao();
  try {
    if (window.Capacitor && window.Capacitor.Plugins && typeof registerNativePush === 'function') {
      await registerNativePush();
    }
    // Primeiro carrega as configurações de categorias
    await Promise.all([
      carregarConfigCozinha(),
      carregarConfigChurrasco(),
      carregarConfigMesasCompartilhadas(),
      carregarSomGlobalGarcom(),
      carregarConfiguracoesToasts(),
      atualizarStatusCaixa(false),
      calcularClockOffset()
    ]);

    exibirTelaCarregamentoSistema('Carregando...', 'Buscando cardápio digital e mesas atualizadas...');
    // Agora que as configurações de categorias estão 100% carregadas, podemos carregar o menu e as mesas
    await Promise.all([
      carregarMenu(),
      carregarMesas()
    ]);
    atualizarIconeSom();
    configurarEventos();
    configurarPusher();

    // Atualiza os cronômetros das mesas a cada 1 segundo (visual apenas)
    setInterval(() => {
      exibirMesas();
      atualizarCronometrosItensModalGarcom();
    }, 1000);

    // Recarrega os dados das mesas e status do caixa a cada 60s apenas se Pusher estiver desconectado; com Pusher ativo, faz sync de segurança a cada 3 min
    let _garcomMesasPollTicks = 0;
    setInterval(() => {
      if (document.hidden) return;
      _garcomMesasPollTicks++;
      const pusherConectado = typeof pusherInstancia !== 'undefined' && pusherInstancia && pusherInstancia.connection && pusherInstancia.connection.state === 'connected';
      if (!pusherConectado || (_garcomMesasPollTicks % 3 === 0)) {
        atualizarStatusCaixa(false, !pusherConectado);
        carregarMesas();
      }
    }, 60000);
  } catch (err) {
    console.error('❌ Erro ao inicializar Garçom:', err);
  } finally {
    ocultarTelaCarregamentoSistema();
  }
}

async function carregarConfigCozinha() {
    try {
        const res = await fetch('/api/config/categorias-cozinha');
        if (res.ok) {
            const cats = await res.json();
            if (cats !== null) {
                configCozinhaCategorias = cats.map(c => c.trim().toUpperCase());
                configCozinhaLoaded = true;
                console.log("🍳 Configurações de cozinha carregadas:", configCozinhaCategorias);
            } else {
                configCozinhaLoaded = false;
            }
        }
    } catch (e) { console.error("Erro ao carregar configs cozinha:", e); }
}

async function carregarConfigChurrasco() {
    try {
        const res = await fetch('/api/config/categorias-churrasco');
        if (res.ok) {
            const cats = await res.json();
            if (cats !== null) {
                configChurrascoCategorias = cats.map(c => c.trim().toUpperCase());
                configChurrascoLoaded = true;
                console.log("🍢 Configurações de churrasco carregadas:", configChurrascoCategorias);
            } else {
                configChurrascoLoaded = false;
            }
        }
    } catch (e) { console.error("Erro ao carregar configs churrasco:", e); }
}

async function carregarConfigMesasCompartilhadas() {
    try {
        const res = await fetch('/api/configs/mesas-compartilhadas-status');
        if (res.ok) {
            const data = await res.json();
            mesasCompartilhadasAtivas = !!data.mesas_compartilhadas;
            console.log("👥 Configurações de mesas compartilhadas:", mesasCompartilhadasAtivas);
        }
    } catch (e) { console.error("Erro ao carregar configs mesas compartilhadas:", e); }
}

let _caixaGarcomSincronizado = false;
let _ultimoAlertaCaixaGarcomKey = '';
let _ultimoAlertaCaixaGarcomAt = 0;

function aplicarEstadoCaixaGarcom(aberto, recarregarMesas = true) {
  const prevAberto = caixaAberto;
  caixaAberto = !!aberto;

  const badge = document.getElementById('caixa-status-badge');
  const screenFechado = document.getElementById('closed-screen');

  if (screenFechado) {
    if (!caixaAberto) {
      screenFechado.style.display = 'flex';
      if ((prevAberto || !_caixaGarcomSincronizado) && typeof limparNotificacoes === 'function') {
        limparNotificacoes();
      }
      atualizarBloqueioScroll();
    } else {
      screenFechado.style.display = 'none';
      atualizarBloqueioScroll();
    }
  }

  if (badge) {
    badge.style.display = 'inline-block';
    if (caixaAberto) {
      badge.textContent = 'CAIXA ABERTO';
      badge.className = 'badge-caixa aberto';
    } else {
      badge.textContent = 'CAIXA FECHADO';
      badge.className = 'badge-caixa fechado';
    }
  }

  _caixaGarcomSincronizado = true;

  if (recarregarMesas && typeof carregarMesas === 'function') {
    carregarMesas(true);
  } else if (typeof exibirMesas === 'function') {
    exibirMesas();
  }
}

async function atualizarStatusCaixa(recarregarMesas = true, fresh = false) {
  try {
    const res = await fetch(`/api/caixa/status?t=${Date.now()}${fresh ? '&fresh=1' : ''}`, { cache: 'no-store' });
    if (!res.ok) return caixaAberto;
    const caixa = await res.json();
    aplicarEstadoCaixaGarcom(!!caixa, recarregarMesas);
    return !!caixa;
  } catch (e) {
    console.error('Erro status caixa:', e);
    return caixaAberto;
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
      aplicarEstadoCaixaGarcom(false, false);
      if (typeof mostrarToast === 'function') {
        mostrarToast("O caixa continua fechado no momento.", "error", "🔒 CAIXA FECHADO");
      }
    } else {
      aplicarEstadoCaixaGarcom(true, true);
    }
  } catch (e) {
    console.error('Erro ao verificar caixa:', e);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-sync-alt"></i> Verificar Novamente';
    }
  }
}

let somAtivo = localStorage.getItem('garcom_som_ativo') !== 'false';
let audioDesbloqueado = false;
let ultimoSomTocado = 0;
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

function atualizarIconeSom() {
  const check = document.getElementById('check-som');
  const label = document.getElementById('label-som');
  if (check) check.checked = somAtivo;
  if (label) {
    label.innerText = somAtivo ? '🔔 SOM' : '🔕 MUDO';
    label.style.color = somAtivo ? '#2ecc71' : '#bdc3c7';
  }
  for (const som in audiosNotificacao) {
    audiosNotificacao[som].muted = !somAtivo;
  }
}

function alternarSom() {
  const check = document.getElementById('check-som');
  somAtivo = check ? check.checked : !somAtivo;
  localStorage.setItem('garcom_som_ativo', somAtivo);
  atualizarIconeSom();
  
  if (somAtivo) {
    audioDesbloqueado = true;
    const somTipo = localStorage.getItem('garcom_som_global') || 'campainha_classica';
    const aud = audiosNotificacao[somTipo] || audiosNotificacao['campainha_classica'];
    if (aud) {
      aud.volume = 1.0;
      aud.currentTime = 0;
      aud.play().catch(e => console.warn(e));
    }
  }
  
  // Notificação visual (balão/toast)
  mostrarToast(somAtivo ? "🔊 Som Ativado" : "🔇 Som Desativado");
}

function tocarCampainha(suave = false) {
  if (garcomPausado) return;
  // Se o app estiver minimizado (segundo plano), não toca o som JS,
  // pois o próprio Android já vai tocar o som da notificação FCM nativa.
  if (document.hidden) return;

  const somTipo = localStorage.getItem('garcom_som_global') || 'campainha_classica';
  if (somTipo === 'mudo') return;

  if (somAtivo) {
    if (Date.now() - ultimoSomTocado < 2000) return;
    ultimoSomTocado = Date.now();
    
    const audioObj = audiosNotificacao[somTipo] || audiosNotificacao['campainha_classica'];
    if (audioObj) {
      audioObj.muted = false;
      audioObj.volume = suave ? 0.3 : 1.0;
      audioObj.currentTime = 0;
      audioObj.play().then(() => {
          audioDesbloqueado = true;
      }).catch(err => {
          console.warn('Erro ao tocar áudio pré-carregado:', err);
          const fallbackAudio = new Audio(getSoundPath(somTipo));
          fallbackAudio.muted = false;
          fallbackAudio.volume = suave ? 0.3 : 1.0;
          fallbackAudio.play().then(() => {
              audioDesbloqueado = true;
          }).catch(e => console.error('Falha crítica de áudio:', e));
      });
    }
  }
}

function getSoundPath(somTipo) {
  const isNativeScope = window.location.protocol === 'file:' ||
                        window.location.protocol === 'capacitor:' ||
                        (window.location.pathname && window.location.pathname.startsWith('/app-'));
  if (somTipo === 'original') {
    return isNativeScope ? 'notificacao.mp3' : '/notificacao.mp3';
  }
  const file = somTipo ? `${somTipo}.wav` : 'campainha_classica.wav';
  return isNativeScope ? `sons/${file}` : `/sons/${file}`;
}

async function carregarSomGlobalGarcom() {
  try {
    const res = await fetch('/api/config/som-global');
    const data = await res.json();
    if (data.success) {
      localStorage.setItem('garcom_som_global', data.somGarcom || 'campainha_classica');
    }
  } catch (err) {
    console.error('Erro ao carregar som global:', err);
  }
}

// Verifica se a mesa pertence a outro garçom ativo (para filtrar notificações com app aberto)
let balcaoMesaIdsGarcom = new Set();
let funcionarioMesaIdsGarcom = new Set();

function isMesaBalcaoGarcom(entity) {
  if (!entity) return false;
  const numRaw = String(entity.numero !== undefined ? entity.numero : (entity.mesa_numero || '')).trim();
  const tipo = String(entity.tipo || entity.mesa_tipo || '').trim().toLowerCase();
  if (tipo === 'balcao') return true;
  if (Number(entity.is_balcao) === 1 || entity.is_balcao === true) return true;
  if (Number(entity.balcao_imediato) === 1 || entity.balcao_imediato === true) return true;
  if (/^((comanda\s*)?balc[aã]o)\b/i.test(numRaw)) return true;
  const mId = entity.mesa_id !== undefined && entity.mesa_id !== null ? entity.mesa_id : entity.id;
  if (mId !== undefined && mId !== null && balcaoMesaIdsGarcom.has(String(mId))) return true;
  return false;
}

function isEventoBalcaoGarcom(data) {
  if (!data) return false;
  const ped = data.pedido || null;
  if (data.garcom_id === 'ADMIN' || (ped && ped.garcom_id === 'ADMIN')) return true;
  if (data.balcao_imediato == 1 || data.balcao_imediato === true) return true;
  if (ped && (ped.balcao_imediato == 1 || ped.balcao_imediato === true)) return true;
  if (data.is_funcionario == 1 || data.is_funcionario === true || data.is_funcionario === 'true') return true;
  if (ped && (ped.is_funcionario == 1 || ped.is_funcionario === true || ped.is_funcionario === 'true')) return true;
  const tipoEv = String(data.mesa_tipo || data.tipo || (ped && (ped.mesa_tipo || ped.tipo)) || '').trim().toLowerCase();
  if (tipoEv === 'balcao' || tipoEv === 'funcionario') return true;
  const numEv = String(data.mesa_numero || (ped && ped.mesa_numero) || '').trim();
  if (/^((comanda\s*)?balc[aã]o|funcion[aá]rio|func|staff|f-)\b/i.test(numEv)) return true;
  const mId = data.mesa_id !== undefined && data.mesa_id !== null
    ? data.mesa_id
    : (ped && ped.mesa_id !== undefined && ped.mesa_id !== null ? ped.mesa_id : null);
  if (mId !== null && mId !== undefined && (balcaoMesaIdsGarcom.has(String(mId)) || funcionarioMesaIdsGarcom.has(String(mId)))) return true;
  return false;
}

function isMesaDeOutroGarcom(mesaIdOuNumero) {
  if (!garcomLogado || !mesaIdOuNumero) return false;
  
  // Acha a mesa na lista local de mesas
  const mesaObj = mesas.find(m => m.id == mesaIdOuNumero || m.numero == mesaIdOuNumero);
  
  // Se a mesa tem um garçom responsável e este garçom é DIFERENTE do garçom logado
  if (mesaObj && mesaObj.garcom_id && String(mesaObj.garcom_id).trim().toLowerCase() !== String(garcomLogado.usuario).trim().toLowerCase()) {
    return true; // Sim, pertence a outro garçom
  }
  return false; // Pertence a mim ou está livre
}

const _garcomAlertasEdicaoRecentes = new Map();
function marcarAlertaEdicaoGarcom(pedidoId) {
  if (!pedidoId) return;
  const agora = Date.now();
  _garcomAlertasEdicaoRecentes.set(String(pedidoId), agora);
  if (_garcomAlertasEdicaoRecentes.size > 100) {
    for (const [k, t] of _garcomAlertasEdicaoRecentes.entries()) {
      if (agora - t > 60000) _garcomAlertasEdicaoRecentes.delete(k);
    }
  }
}
function jaAlertouEdicaoGarcom(pedidoId, janelaMs = 6000) {
  if (!pedidoId) return false;
  const ts = _garcomAlertasEdicaoRecentes.get(String(pedidoId));
  return Boolean(ts && (Date.now() - ts) < janelaMs);
}

const realtimeEventDeduplicationMap = new Map();
function isDuplicateRealtimeEvent(event, data) {
  const dataKey = data ? (data.pedido_id || (data.pedido && data.pedido.id) || data.id || data.mesa_id || data.mesa_numero || JSON.stringify(data)) : '';
  const statusKey = data && data.status ? `:${data.status}` : '';
  const extraKey = data && (data.tipo_atualizacao || data.detalhes_edicao) ? `:${data.tipo_atualizacao || ''}:${data.detalhes_edicao || ''}` : '';
  const now = Date.now();
  const key = `${event}:${dataKey}${statusKey}${extraKey}`;
  const lastTime = realtimeEventDeduplicationMap.get(key) || 0;
  if (now - lastTime < 2500) {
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

let nativeSseGarcom = null;
function initNativeSSEGarcom() {
  if (nativeSseGarcom) return;
  try {
    nativeSseGarcom = new EventSource('/api/events');
    nativeSseGarcom.onmessage = function(e) {
      try {
        const payload = JSON.parse(e.data);
        if (payload && payload.event && window._channelBindCallbacks && window._channelBindCallbacks[payload.event]) {
          window._channelBindCallbacks[payload.event](payload.data);
        }
      } catch(err) {}
    };
    nativeSseGarcom.onerror = function() {
      // Reconexão automática transparente do navegador
    };
  } catch(err) {
    console.warn('SSE garçom não suportado:', err);
  }
}

async function configurarPusher() {
  if (pusherInstancia) {
    if (pusherInstancia.connection.state !== 'connected') {
      pusherInstancia.connect();
    }
    return;
  }
  try {
    const configRes = await fetch('/api/pusher-config');
    const pusherConfig = await configRes.json();

    console.log('📡 Inicializando Pusher no garçom...', pusherConfig.key);
    const pusher = new Pusher(pusherConfig.key, {
      cluster: pusherConfig.cluster,
      forceTLS: true
    });
    pusherInstancia = pusher;
    let _garcomPusherJaConectou = false;
    pusher.connection.bind('connected', () => {
      console.log('✅ Conectado ao Pusher com sucesso!');
      atualizarIconeSom();
      if (_garcomPusherJaConectou || (Date.now() - _lastMesasLoadedAt > 3000)) {
        atualizarStatusCaixa(false, true);
        carregarMesas();
      }
      _garcomPusherJaConectou = true;
    });

    pusher.connection.bind('error', function(err) {
      console.warn('❌ Erro de conexão no Pusher:', err);
    });

    const channel = pusher.subscribe('garconnexpress');
    console.log('📺 Inscrito no canal: garconnexpress');

    window._channelBindCallbacks = window._channelBindCallbacks || {};
    const originalBind = channel.bind.bind(channel);
    channel.bind = function(event, callback) {
      const wrappedCallback = function(data) {
        if (isDuplicateRealtimeEvent(event, data)) {
          console.log(`⚡ [Deduplicador Garçom] Ignorando evento duplicado: ${event}`);
          return;
        }
        return callback(data);
      };
      window._channelBindCallbacks[event] = wrappedCallback;
      return originalBind(event, wrappedCallback);
    };

    // initNativeSSEGarcom(); // Desativado para economizar Fluid CPU na Vercel (Pusher ativo)

    channel.bind('toast-config-atualizado', () => {
      console.log('🔄 Configurações de Toasts atualizadas!');
      if (typeof carregarConfiguracoesToasts === 'function') carregarConfiguracoesToasts();
    });

    channel.bind('som-global-atualizado', (data) => {
      console.log('🔔 Som global atualizado:', data);
      localStorage.setItem('garcom_som_global', data.somGarcom || 'campainha_classica');
      if (isNativeApp && typeof garantirCanaisSomNativoGarcom === 'function') {
        garantirCanaisSomNativoGarcom(true);
      }
    });

    channel.bind('teste-toast', (data) => {
      if (garcomPausado) return;
      console.log('📢 Evento recebido: teste-toast', data);
      if (deveTocarSom(data.evento || 'teste-toast')) tocarCampainha(false);
      mostrarToast(data.mensagem, data.tipo || 'info', data.titulo || 'Teste');
    });

    channel.bind('usuario-bloqueado', (data) => {
      console.log('🔒 Evento usuario-bloqueado recebido:', data);
      const meuUsuario = garcomLogado ? (garcomLogado.usuario || '') : '';
      const meuId = garcomLogado ? garcomLogado.id : null;
      if (data && (data.usuario === meuUsuario || (data.garcom_id && data.garcom_id == meuId))) {
        desativarPushAoEncerrarSessao();
        localStorage.removeItem('garcom_logado');
        localStorage.removeItem('garcom_token');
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

    channel.bind('garcom-sessao-encerrada', (data) => {
      console.log('🔒 Evento garcom-sessao-encerrada recebido:', data);
      const meuPayload = extrairPayloadTokenGarcom(localStorage.getItem('garcom_token'));
      const meuSessionId = meuPayload && meuPayload.session_id ? String(meuPayload.session_id) : '';
      const meuUsuario = garcomLogado ? (garcomLogado.usuario || '') : ((meuPayload && meuPayload.usuario) || '');
      const meuId = garcomLogado ? garcomLogado.id : (meuPayload ? meuPayload.id : null);
      const matchesUsuario = meuUsuario && data && data.usuario && String(data.usuario).trim().toLowerCase() === String(meuUsuario).trim().toLowerCase();
      const matchesId = meuId !== null && meuId !== undefined && data && data.garcom_id && String(data.garcom_id) === String(meuId);
      if (data && (matchesUsuario || matchesId)) {
        if (meuSessionId && data.novo_session_id && String(data.novo_session_id) === meuSessionId) {
          console.log('⚡ [Garçom] Evento garcom-sessao-encerrada ignorado: pertence à própria sessão atual.');
          return;
        }
        desativarPushAoEncerrarSessao();
        localStorage.removeItem('garcom_logado');
        localStorage.removeItem('garcom_token');
        if (typeof Swal !== 'undefined') {
          Swal.fire({
            title: '🔒 Sessão Finalizada',
            text: 'Sua conta foi conectada em outro aparelho. Esta sessão foi encerrada.',
            icon: 'warning',
            confirmButtonColor: '#e74c3c',
            confirmButtonText: 'OK',
            allowOutsideClick: false
          }).then(() => {
            location.reload();
          });
        } else {
          alert('Sua conta foi conectada em outro aparelho. Esta sessão foi encerrada.');
          location.reload();
        }
      }
    });

    channel.bind('comunicado-geral', (data) => {
      if (garcomPausado) return;
      console.log('📢 Evento recebido: comunicado-geral', data);
      if (data.destinatario === 'todos' || data.destinatario === 'garcom') {
        if (deveTocarSom('comunicado-geral')) tocarCampainha();
        mostrarToast(data.mensagem || '', 'info', '📢 COMUNICADO GERAL');
      }
    });

    channel.bind('fechamento-atrasado', (data) => {
      if (isEventoBalcaoGarcom(data)) return;
      console.log('📢 Evento: fechamento-atrasado', data);
      if (garcomPausado) {
        console.log("Ignorando som/toast de fechamento atrasado pois o garçom está PAUSADO.");
        return;
      }
      if (deveTocarSom('fechamento-atrasado')) tocarCampainha();
      dispararToastSistema('fechamento-atrasado', { mesa: data.mesa_numero || 'Mesa' }, data.mensagem, 'error');
    });

    channel.bind('aguardando-cliente-registro-atrasado', (data) => {
      if (isEventoBalcaoGarcom(data)) return;
      console.log('📢 Evento: aguardando-cliente-registro-atrasado', data);
      if (garcomPausado) {
        console.log("Ignorando som/toast de aguardando cliente atrasado pois o garçom está PAUSADO.");
        return;
      }
      if (deveTocarSom('aguardando-cliente-registro-atrasado')) tocarCampainha();
      dispararToastSistema('aguardando-cliente-registro-atrasado', { mesa: data.mesa_numero || 'Mesa' }, data.mensagem, 'error');
    });

    channel.bind('pedido-atrasado-garcom', (data) => {
      if (garcomPausado) return;
      if (isEventoBalcaoGarcom(data)) return;
      console.log('📢 Evento: pedido-atrasado-garcom', data);
      const mesaId = data ? (data.mesa_id || data.mesa_numero) : null;
      const respGarcom = data ? data.garcom_id : null;
      if (isMesaDeOutroGarcom(mesaId) || (respGarcom && String(respGarcom).trim().toLowerCase() !== String(garcomLogado?.usuario).trim().toLowerCase())) return;

      if (deveTocarSom('pedido-atrasado-garcom')) tocarCampainha();
      dispararToastSistema('pedido-atrasado-garcom', { mesa: formatarNomeMesaGarcom(data.mesa_numero ? data : 'Mesa', false), pedido_id: data.pedido_id }, data.mensagem, 'error');
    });

    channel.bind('pedido-pronto', (data) => {
      if (!data || isEventoBalcaoGarcom(data) || (!data.garcom_id && !(data.pedido && data.pedido.garcom_id)) || data.garcom_id === 'DELIVERY' || (data.pedido && data.pedido.garcom_id === 'DELIVERY')) {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }
      console.log('📢 Evento recebido: pedido-pronto', data);
      
      const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || data.mesa_numero;
      if (isMesaDeOutroGarcom(mesaId)) {
        console.log("Ignorando som/toast de pedido pronto para mesa de outro garçom.");
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      // Garçom sempre toca para pedidos prontos
      if (deveTocarSom('pedido-pronto')) tocarCampainha();

      // Mostra Toast em tempo real configurado no Admin
      const mesaVal = formatarNomeMesaGarcom(data.mesa_numero || (data.pedido ? data.pedido.mesa_numero : null) || 'Mesa', false);
      dispararToastSistema('pedido-pronto', { mesa: mesaVal, pedido_id: data.pedido_id || (data.pedido ? data.pedido.id : '') }, data.mensagem, 'success');

      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => carregarMesas(), 50);
    });

    channel.bind('novo-pedido', (data) => {
      // Se fui EU que criei esse pedido, ignora o alerta visual/sonoro para mim mesmo
      if (data.pedido && garcomLogado && data.pedido.garcom_id === garcomLogado.usuario) {
        console.log("Ignorando notificação de pedido criado por mim mesmo.");
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }
      if (!data || isEventoBalcaoGarcom(data) || (!data.garcom_id && !(data.pedido && data.pedido.garcom_id)) || data.garcom_id === 'DELIVERY' || (data.pedido && data.pedido.garcom_id === 'DELIVERY')) {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }
      console.log('📢 Evento recebido: novo-pedido', data);

      const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || data.mesa_numero;
      const respGarcom = data.garcom_id || (data.pedido && data.pedido.garcom_id);
      
      if (respGarcom && respGarcom !== 'ADMIN' && respGarcom !== 'DELIVERY' && 
          String(respGarcom).trim().toLowerCase() !== String(garcomLogado?.usuario || '').trim().toLowerCase()) {
        console.log("Ignorando novo-pedido porque pertence a outro garçom:", respGarcom);
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      if (isMesaDeOutroGarcom(mesaId)) {
        console.log("Ignorando som/toast de novo pedido para mesa de outro garçom.");
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      const isAddition = !!data.is_addition;
      const isPropriaEdicaoGarcom = (ultimoPedidoEditadoPeloGarcom !== null) && (
        (data.pedido && String(data.pedido.id) === String(ultimoPedidoEditadoPeloGarcom)) ||
        String(data.pedido_id) === String(ultimoPedidoEditadoPeloGarcom)
      );

      if (isAddition && isPropriaEdicaoGarcom) {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return; // Ignora o alerta para o próprio autor da edição
      }

      const isRemoval = !!data.is_removal || (data.tipo_edicao === 'remocao') ||
        (data.detalhes_edicao && data.detalhes_edicao.includes('➖') && !data.detalhes_edicao.includes('➕') && !data.detalhes_edicao.includes('🔄'));
      const isSubstitution = !!data.is_substitution || (data.tipo_edicao === 'substituicao') ||
        (data.detalhes_edicao && data.detalhes_edicao.includes('🔄') && !data.detalhes_edicao.includes('➕') && !data.detalhes_edicao.includes('➖'));
      const isRealAddition = !isRemoval && (isAddition || (data.detalhes_edicao && data.detalhes_edicao.includes('➕')));
      const evKey = isRemoval ? 'item-removido' : (isRealAddition ? 'item-adicionado' : 'novo-pedido');

      // Garçom toca som suave para novos pedidos / adições / remoções
      if (deveTocarSom(evKey) || (isRemoval && deveTocarSom('item-adicionado')) || deveTocarSom('novo-pedido')) tocarCampainha(true);

      const pIdEv = (data.pedido && data.pedido.id) || data.pedido_id || '';
      if (pIdEv && (isRemoval || isSubstitution || isRealAddition)) {
        marcarAlertaEdicaoGarcom(pIdEv);
      }

      // Extrai número da mesa/balcão se disponível
      let mesaRaw = data.mesa_numero || (data.pedido ? data.pedido.mesa_numero : null) || data.mesa_id || (data.pedido ? data.pedido.mesa_id : null) || 'X';
      let mesaStr = formatarNomeMesaGarcom(mesaRaw, false);

      // Mostra Toast e Notificação Nativa
      if (isRemoval) {
        dispararToastSistema('item-removido', { mesa: mesaStr, pedido_id: data.pedido ? data.pedido.id : '' }, `🗑️ Item removido em ${mesaStr}!`, 'info');
      } else if (isSubstitution) {
        dispararToastSistema('item-substituido', { mesa: mesaStr, pedido_id: data.pedido ? data.pedido.id : '' }, `🔄 Item substituído em ${mesaStr}!`, 'info');
      } else if (isRealAddition) {
        dispararToastSistema('item-adicionado', { mesa: mesaStr, pedido_id: data.pedido ? data.pedido.id : '' }, `➕ Novos itens adicionados em ${mesaStr}!`, 'info');
      } else {
        dispararToastSistema('novo-pedido', { mesa: mesaStr, pedido_id: data.pedido ? data.pedido.id : '' }, `Novo pedido recebido de ${mesaStr}`, 'info');
      }

      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => carregarMesas(), 50);
    });

    channel.bind('status-atualizado', (data) => {
      const isMesaAlvo = mesaAtual && data && (
        mesaAtual.id == data.mesa_id || 
        mesaAtual.numero == data.mesa_id || 
        mesaAtual.id == data.mesa_numero || 
        mesaAtual.numero == data.mesa_numero
      );

      // 1. Se a mesa foi LIBERADA, fecha os modais daquela mesa imediatamente (seja pelo Admin ou por qualquer garçom)
      if (data && data.status === 'liberada' && isMesaAlvo) {
        const modalResumo = document.getElementById('modal-resumo-mesa');
        const modalOpcoes = document.getElementById('modal-opcoes');
        if (modalResumo) modalResumo.style.display = 'none';
        if (modalOpcoes) modalOpcoes.style.display = 'none';
        voltarParaMesas();
      }

      // 2. Se o garçom está com o modal de resumo ABERTO para esta mesa, atualiza silenciosamente (sem piscar a tela)
      const modalResumo = document.getElementById('modal-resumo-mesa');
      const isModalAberto = modalResumo && modalResumo.style.display !== 'none' && modalResumo.style.display !== '';
      if (isModalAberto && isMesaAlvo) {
        if (data.tipo_atualizacao === 'renomear_mesa' && data.mesa_numero) {
          mesaAtual.numero = data.mesa_numero;
        }
        verItensDaMesa(true);
      }

      // 3. Se o garçom está com o modal de opções ABERTO para esta mesa, atualiza botões e status em tempo real
      const modalOpcoes = document.getElementById('modal-opcoes');
      const isOpcoesAberto = modalOpcoes && modalOpcoes.style.display !== 'none' && modalOpcoes.style.display !== '';
      if (isOpcoesAberto && isMesaAlvo) {
        if (data.tipo_atualizacao === 'renomear_mesa' && data.mesa_numero) {
          mesaAtual.numero = data.mesa_numero;
          const elTitulo = document.getElementById('modal-mesa-titulo');
          if (elTitulo) {
            const isF = !!mesaAtual.is_funcionario || (mesaAtual.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesaAtual.numero || '');
            if (isF) {
              const nLimpo = mesaAtual.funcionario_nome || String(mesaAtual.numero || '').replace(/^(func|staff|f-)\s*/i, '').trim();
              elTitulo.textContent = `Funcionário: ${nLimpo || 'Colaborador'}`;
            } else {
              elTitulo.textContent = formatarNomeMesaGarcom(mesaAtual);
            }
          }
        }
        if (data.status) {
          mesaAtual.pedido_status = data.status;
          if (data.status === 'servido') {
            mesaAtual.tem_itens_pendentes = 0;
            mesaAtual.tem_itens_prontos = 0;
          }
        }
        if (data.transferencia_origem) {
          mesaAtual.transferencia_origem = data.transferencia_origem;
          const bannerTransf = document.getElementById('banner-transferencia-garcom');
          if (bannerTransf) {
            const isRecebido = String(data.transferencia_origem).toLowerCase().includes('recebeu');
            bannerTransf.innerHTML = `
              <div style="display: flex; align-items: center; gap: 8px;">
                <span style="font-size: 1.2rem;">🔄</span>
                <div>
                  <b style="display: block; font-size: 0.72rem; text-transform: uppercase; color: #3b82f6; letter-spacing: 0.5px;">${isRecebido ? 'Unificação de Mesas' : 'Transferência de Mesa'}</b>
                  <span style="font-weight: 700;">${data.transferencia_origem}</span>
                </div>
              </div>
            `;
            bannerTransf.style.display = 'block';
          }
        }
        atualizarVisibilidadeOpcoesMesa(mesaAtual);
      }

      // Se foi renomeação de mesa/comanda pelo Admin, sincroniza imediatamente para todos os garçons
      if (data && data.tipo_atualizacao === 'renomear_mesa') {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      const mesaId = data ? (data.mesa_id || data.mesa_numero) : null;
      const respGarcom = data ? (data.garcom_id || (data.pedido && data.pedido.garcom_id)) : null;

      // Se a mesa/pedido pertence ao Balcão, ADMIN, DELIVERY ou a outro garçom, não exibe toast e ignora
      const eMesaDoAdmin = (!data || isEventoBalcaoGarcom(data) || respGarcom === 'ADMIN' || respGarcom === 'DELIVERY' || data.garcom_id === 'ADMIN' || data.garcom_id === 'DELIVERY' || (data.pedido && (data.pedido.garcom_id === 'ADMIN' || data.pedido.garcom_id === 'DELIVERY')));
      let eMesaDeOutroGarcom = isMesaDeOutroGarcom(mesaId) || (respGarcom && !eMesaDoAdmin && String(respGarcom).trim().toLowerCase() !== String(garcomLogado?.usuario).trim().toLowerCase());

      // Se a mesa acabou de ser transferida para ESTE garçom, não ignora
      if (data && data.status === 'transferido' && respGarcom && String(respGarcom).trim().toLowerCase() === String(garcomLogado?.usuario).trim().toLowerCase()) {
        eMesaDeOutroGarcom = false;
      }

      if (eMesaDoAdmin || eMesaDeOutroGarcom) {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      // Mostra o toast da taxa de 10% APENAS se a mesa pertencer ao garçom logado
      if (data && data.cobrar_taxa !== undefined) {
        const nMesa = data.mesa_numero || data.mesa_id || 'X';
        const strMesa = formatarNomeMesaGarcom(nMesa, false);
        dispararToastSistema('taxa-atualizada', { mesa: strMesa }, `ℹ️ ${strMesa}: Taxa de 10% ${data.cobrar_taxa ? 'ativada' : 'desativada'} pelo Admin`, 'info');
      }

      console.log('📢 Status updated in waiter:', data);
      
      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => {
        console.log('🔄 Recarregando mesas devido a atualização de status...');
        carregarMesas();
        if (data) {
          const nMesa = data.mesa_numero || data.mesa_id || 'X';
          const strMesa = formatarNomeMesaGarcom(nMesa, false);
          
          if (data.status === 'liberada') {
            if (deveTocarSom('mesa-liberada')) tocarCampainha(true);
            dispararToastSistema('mesa-liberada', { mesa: strMesa }, `✅ ${strMesa} liberada`, 'success');
          } else if (data.status === 'servido') {
            if (deveTocarSom('pedido-servido')) tocarCampainha(true);
            dispararToastSistema('pedido-servido', { mesa: strMesa, pedido_id: data.pedido_id || '' }, `🍽️ Pedido de ${strMesa} entregue!`, 'success');
          } else if (data.status === 'itens_atualizados') {
            const isPropriaEdicaoGarcom = (ultimoPedidoEditadoPeloGarcom !== null) && (
              String(data.pedido_id) === String(ultimoPedidoEditadoPeloGarcom)
            );
            const jaNotificadoViaNovoPedido = jaAlertouEdicaoGarcom(data.pedido_id);
            if (!isPropriaEdicaoGarcom && !jaNotificadoViaNovoPedido) {
              if (deveTocarSom('item-adicionado')) tocarCampainha(true);
              if (data.detalhes_edicao && data.detalhes_edicao.includes('🔄')) {
                mostrarToast(data.detalhes_edicao.replace('🔄', '🔄 ' + strMesa + ':'), 'success');
              } else {
                const det = data.detalhes_edicao ? `: ${data.detalhes_edicao}` : '';
                mostrarToast(`📝 Pedido da ${strMesa} atualizado pelo Admin${det}`, 'info');
              }
            }
          } else if (data.status === 'transferido') {
            tocarCampainha(true);
            dispararToastSistema('mesa-transferida', { mesa: strMesa }, `🙋‍♂️ A ${strMesa} foi transferida para você!`, 'success');
            // Animação na tela principal para chamar atenção
            const mesaCard = document.getElementById(`mesa-${data.mesa_id || data.mesa_numero}`);
            if (mesaCard) {
              mesaCard.style.animation = 'pulse-green 1.5s 3';
            }
          }

          if (data.status === 'liberada') {
             if (mesaAtual && (mesaAtual.id == data.mesa_id || mesaAtual.numero == data.mesa_numero)) {
                document.getElementById('modal-resumo-mesa').style.display = 'none';
                document.getElementById('modal-opcoes').style.display = 'none';
                voltarParaMesas();
             }
          }
        }
      }, 50);
    });

    channel.bind('pedido-cancelado', (data) => {
      if (!data || isEventoBalcaoGarcom(data) || (!data.garcom_id && !(data.pedido && data.pedido.garcom_id)) || data.garcom_id === 'DELIVERY' || (data.pedido && data.pedido.garcom_id === 'DELIVERY')) {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }
      console.log('📢 Evento recebido: pedido-cancelado', data);

      const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || data.mesa_numero;
      if (isMesaDeOutroGarcom(mesaId)) {
        console.log("Ignorando som/toast de pedido cancelado para mesa de outro garçom.");
        // Reset de estado se for a mesa atual
        if (mesaAtual && (mesaAtual.id == data.mesa_id || mesaAtual.numero == data.mesa_numero)) {
            document.getElementById('modal-resumo-mesa').style.display = 'none';
            document.getElementById('modal-opcoes').style.display = 'none';
            voltarParaMesas();
        }
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      const msg = data.mensagem || `🚨 Pedido #${data.pedido_id} foi REMOVIDO pelo Admin.`;

      // Extrai identificador da mesa/balcão se disponível
      const mesaRaw = data.mesa_numero || data.mesa_id || 'Mesa';
      const mesaStr = formatarNomeMesaGarcom(data.mesa_numero ? data : mesaRaw, false);

      if (deveTocarSom('pedido-cancelado')) tocarCampainha(); // Som normal (mais forte) para cancelamento
      dispararToastSistema('pedido-cancelado', { mesa: mesaStr }, msg, 'error');

      // Reset de estado se for a mesa atual
      if (mesaAtual && (mesaAtual.id == data.mesa_id || mesaAtual.numero == data.mesa_numero)) {
          document.getElementById('modal-resumo-mesa').style.display = 'none';
          document.getElementById('modal-opcoes').style.display = 'none';
          voltarParaMesas();
      }
      
      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => carregarMesas(), 50);
    });

    function tratarEventoCaixaPusherGarcom(data, forcandoFechado = false) {
      const hasExplicitStatus = forcandoFechado || (data && (data.status === 'aberto' || data.status === 'fechado' || typeof data.aberto === 'boolean'));
      const isAberto = !forcandoFechado && Boolean(data && (data.status === 'aberto' || data.aberto === true));

      if (hasExplicitStatus) {
        aplicarEstadoCaixaGarcom(isAberto, false);
      }
      atualizarStatusCaixa(true, true);

      if (garcomPausado) {
        console.log('⏸️ [Garçom] Alerta de caixa suprimido: garçom fora da fila (em pausa).');
        return;
      }

      const chaveAlerta = isAberto ? 'aberto' : 'fechado';
      const agoraAlerta = Date.now();
      if (_ultimoAlertaCaixaGarcomKey === chaveAlerta && (agoraAlerta - _ultimoAlertaCaixaGarcomAt) < 4000) {
        return;
      }
      _ultimoAlertaCaixaGarcomKey = chaveAlerta;
      _ultimoAlertaCaixaGarcomAt = agoraAlerta;

      if (!isAberto) {
        if (deveTocarSom('status-caixa-atualizado')) tocarCampainha();
        if (typeof limparNotificacoes === 'function') limparNotificacoes();
        dispararToastSistema('status-caixa-atualizado', { status: 'FECHADO', mensagem: 'O caixa foi fechado! Bom descanso.' }, "🔴 O caixa foi fechado! Atendimento encerrado.", "error");
      } else {
        if (deveTocarSom('status-caixa-atualizado')) tocarCampainha(true);
        dispararToastSistema('status-caixa-atualizado', { status: 'ABERTO', mensagem: 'O caixa foi aberto! Bom trabalho.' }, "🟢 O caixa foi aberto! Bom trabalho.", "success");
      }
    }

    channel.bind('status-caixa-atualizado', (data) => {
      console.log('🔗 Evento recebido: status-caixa-atualizado', data);
      tratarEventoCaixaPusherGarcom(data, false);
    });

    channel.bind('caixa-encerrado', (data) => {
      console.log('🔗 Evento recebido: caixa-encerrado', data);
      tratarEventoCaixaPusherGarcom(data, true);
    });
    
    // Deslogar garçom removido para manter a tela de bloqueio visível

    channel.bind('garcom-status-alterado', (data) => {
      console.log('📢 Status do garçom alterado remotamente:', data);
      if (data && data.tipo_acao === 'logout') {
        console.log('⚡ [Garçom] Evento garcom-status-alterado suprimido por ser logout.');
        return;
      }
      if (garcomLogado && parseInt(data.garcom_id) === parseInt(garcomLogado.id)) {
        garcomPausado = !!data.pausado;
        localStorage.setItem('garcom_pausado', garcomPausado);
        atualizarInterfacePausa();
        
        const statusTxt = garcomPausado ? 'PAUSADO' : 'DISPONÍVEL (NA FILA)';
        mostrarToast(`Status alterado pelo Admin: ${statusTxt}`);
      }
    });

    channel.bind('chamado-garcom', (data) => {
      if (isEventoBalcaoGarcom(data)) return;
      if (!data || !data.mesa_id || !data.mesa_numero || String(data.mesa_numero) === 'undefined' || String(data.mesa_numero).trim() === '') {
        console.warn('⚠️ [Garçom] Evento chamado-garcom ignorado por dados inválidos ou mesa undefined:', data);
        return;
      }
      console.log('📢 Evento recebido: chamado-garcom', data);
      
      const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || data.mesa_numero;
      if (isMesaDeOutroGarcom(mesaId)) {
        console.log("Ignorando chamado de garçom para mesa de outro garçom.");
        return;
      }

      if (garcomPausado) {
        console.log("Ignorando chamado de garçom pois o garçom está PAUSADO.");
        return;
      }

      if (deveTocarSom('chamado-garcom')) tocarCampainha();
      const mesaVal = data.mesa_numero || data.mesa_id || 'Mesa';
      dispararToastSistema('chamado-garcom', { mesa: mesaVal, mensagem: data.mensagem || '' }, `🛎️ Chamado de atendimento na ${mesaVal}!`, 'warning');
    });

    channel.bind('menu-atualizado', (data) => {
      console.log('📢 Evento recebido: menu-atualizado', data);
      if (data && data.onlyStock && Array.isArray(data.stocks) && Array.isArray(menu)) {
        let alterou = false;
        data.stocks.forEach(s => {
          if (!s || s.id === undefined || s.id === null) return;
          const itemMenu = menu.find(m => m && String(m.id) === String(s.id));
          if (itemMenu) {
            itemMenu.estoque = s.estoque;
            alterou = true;
          }
        });
      if (alterou) {
        _menuVersionSeq++;
        const pedidoScreen = document.getElementById('pedido');
        if (pedidoScreen && !pedidoScreen.classList.contains('hidden')) {
          exibirMenu(categoriaAtual);
        }
      }
        return;
      }
      carregarMenu();
    });

    channel.bind('mesas-atualizadas', () => {
      carregarMesas();
    });

    channel.bind('rascunho-recebido', (data) => {
      if (isEventoBalcaoGarcom(data)) return;
      console.log('📢 Evento recebido: rascunho-recebido', data);
      
      const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || data.mesa_numero;
      if (isMesaDeOutroGarcom(mesaId)) {
        console.log("Ignorando rascunho recebido para mesa de outro garçom.");
        return;
      }

      if (garcomPausado) {
        console.log("⏸️ [Garçom] Notificação de rascunho ignorada: garçom em PAUSA.");
        carregarMesas();
        return;
      }

      const config = typeof _toastTemplates !== 'undefined' ? _toastTemplates.find(x => x.evento === 'rascunho-recebido') : null;
      const ativo = config ? config.ativo : true;
      if (!ativo) {
        console.log("💬 [Toast Alertas] Evento [rascunho-recebido] está desativado pelo administrador.");
        return;
      }
      if (deveTocarSom('rascunho-recebido')) tocarCampainha();
      
      const cardapioAberto = !document.getElementById('pedido').classList.contains('hidden');
      const carrinhoComItens = typeof pedidoAtual !== 'undefined' && pedidoAtual.length > 0;
      const modalOpcoesAberto = document.getElementById('modal-opcoes').style.display === 'block';
      const modalCarrinhoAberto = document.getElementById('modal-carrinho') && document.getElementById('modal-carrinho').style.display === 'flex';

      if (cardapioAberto || carrinhoComItens || modalOpcoesAberto || modalCarrinhoAberto) {
        const mesaNumStr = formatarNomeMesaGarcom(data.mesa_numero ? data : mesaId, false);
        mostrarToast(`📝 Novo rascunho recebido em ${mesaNumStr}. Acesse para ver.`, "info", "Rascunho Recebido", 8000);
        carregarMesas();
      } else {
        mostrarRascunho(data);
      }
    });

    channel.bind('rascunho-cancelado', (data) => {
      console.log('📢 Evento recebido: rascunho-cancelado', data);
      const modal = document.getElementById('modal-sistema');
      if (modal && modal.style.display === 'flex') {
        const titulo = document.getElementById('modal-sistema-titulo').innerText;
        if (titulo === "📝 RASCUNHO RECEBIDO") {
          modal.style.display = 'none';
          atualizarBloqueioScroll();
          mostrarToast("O rascunho desta mesa foi processado/cancelado.", "info");
        }
      }
      carregarMesas();
    });

    channel.bind('solicitacao-fechamento-cliente', (data) => {
      if (isEventoBalcaoGarcom(data)) {
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }
      console.log('📢 Evento recebido: solicitacao-fechamento-cliente', data);

      const mesaId = data.mesa_id || (data.pedido && data.pedido.mesa_id) || data.mesa_numero;
      if (isMesaDeOutroGarcom(mesaId)) {
        console.log("Ignorando fechamento para mesa de outro garçom.");
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      if (garcomPausado) {
        console.log("Ignorando som/toast de fechamento pois o garçom está PAUSADO.");
        clearTimeout(timeoutPusher);
        timeoutPusher = setTimeout(() => carregarMesas(), 50);
        return;
      }

      if (deveTocarSom('solicitacao-fechamento-cliente')) tocarCampainha();
      const mesaVal = data.mesa_numero || data.mesa_id || 'Mesa';
      const fpMsg = data.forma_pagamento ? ` (Forma: ${data.forma_pagamento})` : '';
      dispararToastSistema('solicitacao-fechamento-cliente', { mesa: mesaVal, pedido_id: data.pedido_id || '' }, `💰 A ${mesaVal} solicitou o fechamento da conta.${fpMsg}`, 'info');
      
      clearTimeout(timeoutPusher);
      timeoutPusher = setTimeout(() => carregarMesas(), 50);
    });

    channel.bind('versao-app-atualizada', (data) => {
      console.log('🔄 Versão do código atualizada pelo Admin!', data);
      const vRaw = data && (data.web_version || data.versao) ? String(data.web_version || data.versao).trim() : '';
      if (vRaw && !['1.0.0', '1.3.1', '5.0.5'].includes(vRaw)) {
        try { localStorage.setItem('versao_web_garcom', vRaw); } catch (e) {}
      }
      const isAndroid = (window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android') ||
                        /Android/i.test(navigator.userAgent);
      if (isNativeApp && isAndroid) {
        verificarAtualizacaoApk('garcom', true);
      } else {
        exibirTelaCarregamentoSistema('⚡ Atualizando GarçomExpress', 'O administrador aplicou novas configurações. Atualizando sistema...');
        setTimeout(() => location.reload(true), 1500);
      }
    });

    channel.bind('config-mesas-compartilhadas-atualizada', (data) => {
      console.log('📢 Configuração de mesas compartilhadas atualizada:', data);
      mesasCompartilhadasAtivas = !!data.mesas_compartilhadas;
      window.ultimoEstadoMesasKey = null; // Invalida o cache de render para redesenhar na hora
      exibirMesas();
      carregarMesas();
    });

    // Desbloqueia áudio no primeiro clique do usuário
    document.addEventListener('click', () => {
      if (audioDesbloqueado) return;
      audioDesbloqueado = true;
      for (const som in audiosNotificacao) {
        const aud = audiosNotificacao[som];
        aud.muted = true;
        aud.play().then(() => {
          aud.pause();
          aud.currentTime = 0;
          aud.muted = !somAtivo;
        }).catch(e => console.warn("Erro ao iniciar áudio no clique:", som, e));
      }
    }, { once: true });

  } catch (e) { console.warn('Pusher init error:', e); }
}

async function abrirRascunhoMesaAtual() {
  if (!mesaAtual) return;
  
  // Esconde o modal de opções da mesa
  document.getElementById('modal-opcoes').style.display = 'none';
  atualizarBloqueioScroll();
  
  showLoading(true, 'Buscando rascunho...');
  try {
    const token = localStorage.getItem('token');
    const res = await fetch(`/api/pedidos/rascunho/mesa/${mesaAtual.id}`, {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });
    if (res.ok) {
      const data = await res.json();
      showLoading(false);
      mostrarRascunho(data);
    } else {
      showLoading(false);
      mostrarAlerta("Não foi possível carregar os dados do rascunho.", "Erro", "❌");
    }
  } catch (e) {
    showLoading(false);
    mostrarAlerta("Erro de conexão ao buscar rascunho.", "Erro", "❌");
  }
}

async function mostrarRascunho(data) {
  const nomeRascunho = formatarNomeMesaGarcom(data.mesa_numero ? data : (data.mesa_id || 'Mesa'), false);
  const itensHtml = data.itens.map(i => `<li>${i.quantidade}x ${i.nome}</li>`).join('');
  const msgHtml = `
    <div style="text-align: left; background: #2f3542; padding: 15px; border-radius: 10px; border: 1px solid #34495e; color: #ffffff;">
      <p style="margin-bottom: 10px; font-weight: bold; color: #f1c40f;">${nomeRascunho} enviou um rascunho:</p>
      <ul style="padding-left: 20px; margin-bottom: 15px; color: #ffffff;">${itensHtml}</ul>
      <p style="font-size: 0.85rem; color: #bdc3c7; border-top: 1px dashed #57606f; padding-top: 10px;">Deseja carregar estes itens no carrinho agora?</p>
    </div>
  `;

  // Fallback para o modal do sistema adaptado
  document.getElementById('modal-sistema-titulo').innerText = "📝 RASCUNHO RECEBIDO";
  document.getElementById('modal-sistema-mensagem').innerHTML = msgHtml;
  
  const btnCancelar = document.getElementById('btn-sistema-cancelar');
  const btnConfirmar = document.getElementById('btn-sistema-confirmar');
  
  // Reativa o botão de cancelar como "RECUSAR"
  btnCancelar.classList.remove('hidden');
  btnCancelar.innerText = "RECUSAR";
  btnCancelar.style.background = "#e74c3c"; // Vermelho
  btnCancelar.style.color = "white";
  btnCancelar.style.width = '';
  
  btnConfirmar.innerText = "ACEITAR";
  btnConfirmar.style.background = "#2ecc71"; // Verde
  btnConfirmar.style.color = "white";
  btnConfirmar.style.width = '';

  const modal = document.getElementById('modal-sistema');
  modal.style.display = 'flex';
  atualizarBloqueioScroll();

  btnConfirmar.onclick = () => {
    modal.style.display = 'none';
    atualizarBloqueioScroll();
    aceitarRascunho(data);
  };

  btnCancelar.onclick = async () => {
    modal.style.display = 'none';
    atualizarBloqueioScroll();
    
    const recusar = await mostrarConfirmacao(`Deseja realmente RECUSAR o rascunho de ${nomeRascunho}?`, "Aviso de Recusa", "Sim, Recusar", "Cancelar", "⚠️");
    if (recusar) {
      showLoading(true);
      try {
        const token = localStorage.getItem('token');
        const res = await fetch('/api/pedidos/rejeitar-rascunho', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ mesa_id: data.mesa_id })
        });
        if (res.ok) {
          mostrarToast(`Rascunho de ${nomeRascunho} recusado com sucesso.`, 'success');
          await carregarMesas();
        } else {
          mostrarToast('Erro ao recusar rascunho.', 'error');
        }
      } catch (e) {
        mostrarToast('Erro ao se conectar ao servidor.', 'error');
      } finally {
        showLoading(false);
      }
    }
  };
}

async function aceitarRascunho(data) {
  // 1. Localiza a mesa no grid local
  const mesa = mesas.find(m => m.id === data.mesa_id || m.numero == data.mesa_numero);
  if (!mesa) return;

  mesaAtual = mesa;

  // Notifica o backend que o garçom aceitou o rascunho (para atualizar estado do banco e desativar cancelamento pelo cliente)
  try {
    const token = localStorage.getItem('token');
    await fetch('/api/pedidos/aceitar-rascunho', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ mesa_id: data.mesa_id })
    });
    await carregarMesas();
  } catch (e) { console.warn("Erro ao notificar aceite do rascunho:", e); }
  
  // 2. Verifica se já existe um pedido aberto na mesa (para adicionar a ele)
  pedidoAbertoNaMesa = null;
  try {
    const res = await fetch(`/api/pedidos/mesa/${mesa.id}`);
    if (res.ok) {
      const dados = await res.json();
      if (dados) pedidoAbertoNaMesa = dados;
    }
  } catch (e) { console.error("Erro ao checar pedido existente:", e); }

  // 3. Abre a tela de cardápio (limpa o carrinho atual do garçom)
  abrirCardapio();
  
  // LIMPEZA DE SEGURANÇA: Garante que o carrinho está vazio antes de carregar o rascunho
  pedidoAtual = []; 
  exibirResumoPedido();

  // 4. Popula o carrinho com os itens do rascunho
  for (const itemDraft of data.itens) {
    const menuItem = menu.find(m => m.id === itemDraft.menu_id);
    if (menuItem) {
      // Adiciona a quantidade exata enviada pelo cliente
      for (let i = 0; i < itemDraft.quantidade; i++) {
        adicionarItemPedido(menuItem);
      }
    }
  }

  // 5. Abre o modal do carrinho automaticamente para o garçom revisar e enviar
  toggleCarrinho();
  
  const nomeRascunhoToast = formatarNomeMesaGarcom(data.mesa_numero ? data : 'Mesa', false);
  mostrarToast(`${nomeRascunhoToast}: Itens carregados no carrinho!`);
}

function solicitarPermissaoNotificacao() {
  if ("Notification" in window) {
    Notification.requestPermission().then(permission => {
      if (permission === 'granted' && typeof subscribeToPush === 'function') {
        subscribeToPush();
      }
    });
  }
}

function exibirNotificacaoNativa(tit, msg, tagId = 'geral') {
  if ("Notification" in window && Notification.permission === "granted") {
    const options = {
      body: msg,
      tag: tagId,
      renotify: true,
      vibrate: [200, 100, 200],
      icon: '/garcom/favicon.svg',
      badge: '/garcom/favicon.svg'
    };
    
    const n = new Notification(tit, options);
    
    n.onclick = () => {
      window.focus();
      n.close();
    };

    // Auto-fecha a notificação do sistema após 8 segundos para não travar no topo
    setTimeout(() => n.close(), 8000);
  }
}

/**
 * Exibe uma notificação elegante no canto da tela (Toast)
 * @param {string} msg - Mensagem da notificação
 * @param {string} tipo - 'success', 'error', 'warning', 'info'
 * @param {string} titulo - Título opcional
 * @param {number} duracao - Tempo em ms (padrão 5s)
 */
function normalizarTextoToast(txt) {
  if (!txt) return '';
  return txt
    .toLowerCase()
    .replace(/[\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF]/g, '') // remove emojis
    .replace(/[^a-z0-9]/g, '') // remove non-alphanumeric
    .trim();
}

let _ultimosToastsExibidos = new Map();
function mostrarToast(msg, tipo = 'success', titulo = '', duracao = 5000) {
  const msgNormalizada = normalizarTextoToast(msg);
  const agora = Date.now();
  
  for (const [key, value] of _ultimosToastsExibidos.entries()) {
    // Se o registro é mais antigo que 4 segundos, limpa do Map
    if (agora - value > 4000) {
      _ultimosToastsExibidos.delete(key);
      continue;
    }
    
    // Compara se as mensagens são equivalentes ou se uma contém a outra
    const keyNormalizada = normalizarTextoToast(key);
    if (msgNormalizada === keyNormalizada || 
        (msgNormalizada.length >= 10 && keyNormalizada.includes(msgNormalizada)) ||
        (keyNormalizada.length >= 10 && msgNormalizada.includes(keyNormalizada))) {
      console.log('🚫 Ignorando toast duplicado (comparação inteligente):', msg);
      return;
    }
  }
  _ultimosToastsExibidos.set(msg, agora);

  if (typeof adicionarNotificacaoPainel === 'function') adicionarNotificacaoPainel(msg, titulo, tipo);
  if (!isNativeApp && document.hidden && typeof exibirNotificacaoNativa === 'function') {
      exibirNotificacaoNativa(titulo || (tipo === 'success' ? 'SUCESSO' : tipo.toUpperCase()), msg, 'toast-' + Date.now());
  }
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const t = document.createElement('div');
  // Normalização de tipos
  let classeTipo = tipo;
  if (tipo === 'sucesso') classeTipo = 'success';
  if (tipo === 'erro') classeTipo = 'error';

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

let _menuVersionSeq = 0;
let _lastMenuGridSignature = '';

async function carregarMenu() {
  try {
    const res = await fetch('/api/menu?garcom=true');
    if (!res.ok) return; // Evita crash se não autenticado
    menu = await res.json();
    if (Array.isArray(menu)) {
      _menuVersionSeq++;
      // Verifica se a categoria atual ainda existe
      const categoriasExistentes = ['todas', ...new Set(menu.map(i => i.categoria))];
      if (!categoriasExistentes.includes(categoriaAtual)) {
        categoriaAtual = 'todas';
        sessionStorage.setItem('garcom_categoria_atual', 'todas');
      }
      exibirMenu(categoriaAtual);
      // Se as categorias já foram renderizadas, atualiza o visual
      const container = document.getElementById('categorias');
      if (container && container.innerHTML !== '') {
          configurarEventos(); 
      }
    }
  } catch (err) {
    console.error('❌ Erro ao carregar menu no Garçom:', err);
  }
}

let isFetchingMesas = false;
let _mesasFetchPromise = null;
let carregarMesasTimeout = null;
let _lastMesasLoadedAt = 0;

async function carregarMesas(forcar = false) {
  if (_mesasFetchPromise) return _mesasFetchPromise;
  if (document.hidden && !forcar) return;
  isFetchingMesas = true;
  const container = document.getElementById('mesas-grid');
  const isPrimeiroCarregamento = !!(container && container.children.length === 0);
  const loadingEl = document.getElementById('loading-rapido');
  const gerenciarLoadingProprio = isPrimeiroCarregamento && typeof showLoading === 'function' && (!loadingEl || loadingEl.style.display !== 'flex');
  if (gerenciarLoadingProprio) {
    showLoading(true, 'Conectando ao servidor...');
  }
  _mesasFetchPromise = (async () => {
    try {
      const res = await fetch('/api/mesas', { cache: 'no-cache' });
      if (!res.ok) return; 
      const rawMesas = await res.json();
      if (Array.isArray(rawMesas)) {
        _lastMesasLoadedAt = Date.now();
        balcaoMesaIdsGarcom = new Set(rawMesas.filter(isMesaBalcaoGarcom).map(m => String(m.id)));
        funcionarioMesaIdsGarcom = new Set(rawMesas.filter(m => !!m.is_funcionario || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '')).map(m => String(m.id)));
        mesas = rawMesas.filter(m => !isMesaBalcaoGarcom(m));
        exibirMesas();
        if (mesaAtual) {
          const mesaAtualizada = mesas.find(m => m.id == mesaAtual.id);
          if (mesaAtualizada) {
            mesaAtual = mesaAtualizada;
            if (mesaAtualizada.pedido_id) {
              pedidoAbertoNaMesa = { id: mesaAtualizada.pedido_id, status: mesaAtualizada.pedido_status };
            } else {
              pedidoAbertoNaMesa = null;
            }
            const modalOpcoes = document.getElementById('modal-opcoes');
            if (modalOpcoes && modalOpcoes.style.display !== 'none') {
              atualizarVisibilidadeOpcoesMesa(mesaAtualizada);
            }
          }
        }
      }
    } catch (e) {
      console.warn('⚠️ Falha temporária de conexão ao carregar mesas:', e.message || e);
    } finally {
      isFetchingMesas = false;
      _mesasFetchPromise = null;
      if (gerenciarLoadingProprio) {
        showLoading(false);
      }
    }
  })();
  return _mesasFetchPromise;
}

let serverClockOffset = 0;

async function calcularClockOffset() {
  try {
    const start = Date.now();
    const res = await fetch('/api/time?t=' + start, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const end = Date.now();
      const serverTime = new Date(data.timestamp).getTime();
      const rtt = (end - start) / 2;
      const estimatedServerTime = serverTime + rtt;
      serverClockOffset = estimatedServerTime - end;
      console.log(`⏱️ Sincronização de tempo: Offset calculado em ${serverClockOffset}ms.`);
    }
  } catch (e) {
    console.warn('⚠️ Não foi possível sincronizar o relógio com o servidor:', e);
  }
}

function calcularMinutos(dataIso) {
  if (!dataIso) return 0;
  try {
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
  } catch (e) {
    return 0;
  }
}

function atualizarCronometrosItensModalGarcom() {
  const modalResumo = document.getElementById('modal-resumo-mesa');
  if (!modalResumo || modalResumo.style.display === 'none' || modalResumo.style.display === '') return;
  modalResumo.querySelectorAll('.garcom-item-cronometro').forEach((el) => {
    const createdAt = el.dataset.createdAt;
    if (!createdAt) return;
    const isPronto = el.dataset.pronto === '1';
    const limite = parseInt(el.dataset.limite, 10) || 10;
    const minDec = calcularMinutos(createdAt);
    const atrasado = !isPronto && minDec >= limite;
    el.style.background = isPronto ? '#16a34a' : (atrasado ? '#dc2626' : '#1e293b');
    el.innerHTML = isPronto
      ? `⏱️ ${minDec}m Pronto`
      : `⏱️ ${minDec}m <small style="opacity:0.85; font-size:9px;">/${limite}m</small>`;
  });
}

const CONFIG_SETORES_PRAZOS = {
  cozinha: { icone: '🍳', label: 'Cozinha', limite: 20 },
  churrasco: { icone: '🍢', label: 'Churrasco', limite: 25 },
  bar: { icone: '⚡', label: 'Bar/Bebidas', limite: 10 }
};

function obterCronometrosSetoresMesa(mesa) {
  if (!mesa || mesa.solicitou_fechamento || mesa.status === 'fechando') return [];
  if (mesa.pedido_status === 'servido') return [];

  const resultado = [];
  const setoresObj = (mesa.setores && typeof mesa.setores === 'object') ? mesa.setores : null;
  const ordem = ['cozinha', 'churrasco', 'bar'];

  if (setoresObj) {
    for (const chave of ordem) {
      const cfg = CONFIG_SETORES_PRAZOS[chave];
      const info = setoresObj[chave];
      if (!info) continue;
      const pendentes = Number(info.pendentes) || 0;
      const prontos = Number(info.prontos) || 0;
      if (pendentes > 0) {
        const refTs = info.created_at || mesa.pedido_created_at;
        const minutos = refTs ? calcularMinutos(refTs) : 0;
        resultado.push({
          setor: chave,
          icone: cfg.icone,
          label: cfg.label,
          limite: cfg.limite,
          estado: 'pendente',
          minutos,
          atrasado: minutos >= cfg.limite
        });
      } else if (prontos > 0 && chave !== 'bar') {
        resultado.push({
          setor: chave,
          icone: cfg.icone,
          label: cfg.label,
          limite: cfg.limite,
          estado: 'pronto',
          minutos: 0,
          atrasado: false
        });
      }
    }
  }

  // Fallback retrocompatível caso o payload ainda não traga `setores`
  if (resultado.length === 0) {
    const refTs = mesa.pedido_created_at;
    const temAlgumaFlag = !!(mesa.tem_itens_cozinha || mesa.tem_itens_churrasco || mesa.tem_itens_bar);
    if (!refTs && !temAlgumaFlag) return [];

    const adicionarFallback = (chave, estado) => {
      const cfg = CONFIG_SETORES_PRAZOS[chave];
      const minutos = refTs ? calcularMinutos(refTs) : 0;
      resultado.push({
        setor: chave,
        icone: cfg.icone,
        label: cfg.label,
        limite: cfg.limite,
        estado,
        minutos,
        atrasado: estado === 'pendente' && minutos >= cfg.limite
      });
    };

    if (mesa.tem_itens_cozinha) adicionarFallback('cozinha', 'pendente');
    if (mesa.tem_itens_churrasco) adicionarFallback('churrasco', 'pendente');
    if (mesa.tem_itens_bar) adicionarFallback('bar', 'pendente');

    if (resultado.length === 0 && (mesa.pedido_status === 'pronto' || mesa.tem_itens_prontos)) {
      if (refTs) {
        resultado.push({
          setor: 'pronto',
          icone: '🔥',
          label: 'Pronto',
          limite: 20,
          estado: 'pronto',
          minutos: 0,
          atrasado: false
        });
      }
    } else if (resultado.length === 0 && refTs) {
      adicionarFallback('bar', 'pendente');
    }
  }

  return resultado;
}

function mesaTemAtrasoPreparo(mesa) {
  return obterCronometrosSetoresMesa(mesa).some(s => s.estado === 'pendente' && s.atrasado);
}

function obterInfoAtrasoMesa(mesa) {
  if (!mesa) return { limite: 10, setor: 'balcao', icone: '⚡', label: 'Bar/Bebidas' };
  if (mesa.solicitou_fechamento || mesa.status === 'fechando') {
    return { limite: 5, setor: 'fechamento', icone: '🛎️', label: 'Fechamento' };
  }
  const pendentes = obterCronometrosSetoresMesa(mesa).filter(s => s.estado === 'pendente');
  const atrasado = pendentes.find(s => s.atrasado);
  if (atrasado) {
    return { limite: atrasado.limite, setor: atrasado.setor, icone: atrasado.icone, label: atrasado.label };
  }
  if (mesa.tem_itens_churrasco) {
    return { limite: 25, setor: 'churrasco', icone: '🍢', label: 'Churrasco' };
  }
  if (mesa.tem_itens_cozinha) {
    return { limite: 20, setor: 'cozinha', icone: '🍳', label: 'Cozinha' };
  }
  return { limite: 10, setor: 'balcao', icone: '⚡', label: 'Bar/Bebidas' };
}

let filtroMesaAtual = 'todas';
const ordemFiltrosMesas = ['todas', 'ocupadas', 'fechamentos'];

function isModalAbertoGarcom() {
  const telaPedido = document.getElementById('pedido');
  if (telaPedido && !telaPedido.classList.contains('hidden') && telaPedido.style.display !== 'none') return true;

  const telaMesas = document.getElementById('mesas');
  if (!telaMesas || telaMesas.classList.contains('hidden') || telaMesas.style.display === 'none') return true;

  if (document.querySelector('.swal2-container')) return true;

  const backdrop = document.getElementById('modal-opcoes-backdrop');
  if (backdrop && backdrop.style.display === 'block') return true;

  const modalOpcoes = document.getElementById('modal-opcoes');
  if (modalOpcoes && modalOpcoes.style.display !== 'none' && modalOpcoes.style.display !== '') return true;

  const modalResumo = document.getElementById('modal-resumo-mesa');
  if (modalResumo && modalResumo.style.display !== 'none' && modalResumo.style.display !== '') return true;

  const modalFechamento = document.getElementById('modal-fechamento-garcom');
  if (modalFechamento && modalFechamento.style.display !== 'none' && modalFechamento.style.display !== '') return true;

  const modalSistema = document.getElementById('modal-sistema');
  if (modalSistema && modalSistema.style.display !== 'none' && modalSistema.style.display !== '') return true;

  const painelNotif = document.getElementById('painel-notificacoes');
  if (painelNotif && painelNotif.style.display !== 'none' && painelNotif.style.display !== '') return true;

  const loading = document.getElementById('loading-rapido');
  if (loading && loading.style.display !== 'none' && loading.style.display !== '') return true;

  return false;
}

function alternarFiltroMesaPorGesto(direcao) {
  const indexAtual = ordemFiltrosMesas.indexOf(filtroMesaAtual);
  if (indexAtual === -1) return;
  let novoIndex = indexAtual + direcao;
  if (novoIndex < 0) {
    novoIndex = ordemFiltrosMesas.length - 1; // Permite ciclo contínuo
  } else if (novoIndex >= ordemFiltrosMesas.length) {
    novoIndex = 0; // Permite ciclo contínuo
  }
  const novoFiltro = ordemFiltrosMesas[novoIndex];
  filtrarMesas(novoFiltro);
}

let gestoDeslizarConfigurado = false;
function configurarGestoDeslizarMesas() {
  if (gestoDeslizarConfigurado) return;
  gestoDeslizarConfigurado = true;

  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;

  document.addEventListener('touchstart', (e) => {
    if (isModalAbertoGarcom()) return;
    if (!e.touches || e.touches.length !== 1) return;

    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    touchStartTime = Date.now();
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!touchStartTime) return;
    if (isModalAbertoGarcom()) {
      touchStartTime = 0;
      return;
    }
    if (!e.changedTouches || e.changedTouches.length !== 1) {
      touchStartTime = 0;
      return;
    }

    const t = e.changedTouches[0];
    const diffX = t.clientX - touchStartX;
    const diffY = t.clientY - touchStartY;
    const elapsed = Date.now() - touchStartTime;

    touchStartTime = 0;

    // Distância mínima de 40px, movimento horizontal predominante (diffX > 1.2 * diffY), e tempo até 750ms
    if (Math.abs(diffX) >= 40 && Math.abs(diffX) > Math.abs(diffY) * 1.2 && elapsed <= 750) {
      window.foiGestoSwipeRecente = true;
      setTimeout(() => {
        window.foiGestoSwipeRecente = false;
      }, 350);

      if (diffX < 0) {
        // Deslizar para a esquerda (⬅️) -> Avança coluna (LIVRES -> OCUPADAS -> A LIBERAR)
        alternarFiltroMesaPorGesto(1);
      } else {
        // Deslizar para a direita (➡️) -> Retorna coluna (A LIBERAR -> OCUPADAS -> LIVRES)
        alternarFiltroMesaPorGesto(-1);
      }
    }
  }, { passive: true });

  document.addEventListener('touchcancel', () => {
    touchStartTime = 0;
  }, { passive: true });
}

function filtrarMesas(filtro, element) {
  filtroMesaAtual = filtro;
  
  if (!element) {
    const mapIds = {
      todas: 'btn-filtro-todas',
      ocupadas: 'btn-filtro-ocupadas',
      fechamentos: 'btn-filtro-fechamentos'
    };
    element = document.getElementById(mapIds[filtro]);
  }

  // Atualiza visual dos botões de filtro (define inline cinza para os inativos)
  document.querySelectorAll('.btn-filtro-mesa').forEach(btn => {
    btn.classList.remove('ativa');
    btn.style.background = '#95a5a6';
    btn.style.color = 'white';
  });
  
  if (element) {
    element.classList.add('ativa');
    if (filtro === 'fechamentos') {
      element.style.background = '#f1c40f'; // Amarelo
      element.style.color = '#2c3e50';
    } else if (filtro === 'ocupadas') {
      element.style.background = '#e67e22'; // Laranja
      element.style.color = 'white';
    } else {
      element.style.background = '#27ae60'; // Verde (LIVRES)
      element.style.color = 'white';
    }

    const containerFiltros = document.getElementById('container-filtros-mesas');
    if (containerFiltros) {
      try {
        const scrollAlvo = element.offsetLeft - (containerFiltros.clientWidth / 2) + (element.clientWidth / 2);
        containerFiltros.scrollTo({ left: Math.max(0, scrollAlvo), behavior: 'smooth' });
      } catch (e) {}
    }
  }
  
  exibirMesas();
}

function formatarNomeMesaGarcom(m, incluirIcone = true) {
  if (!m) return 'Mesa';

  // Se for primitivo (string ou número)
  if (typeof m === 'string' || typeof m === 'number') {
    const str = String(m).trim();
    if (/^(func|staff|f-)/i.test(str)) {
      const numTrim = str.replace(/^(func|staff|f-)\s*/i, '').trim();
      const txt = numTrim ? numTrim : 'Colaborador';
      return `FUNC: ${txt}`;
    }
    if (/^balc[aã]o/i.test(str)) {
      const numTrim = str.replace(/^balc[aã]o\s*/i, '').trim();
      const txt = numTrim ? `Balcão ${numTrim}` : 'Balcão';
      return incluirIcone ? `🏪 ${txt}` : txt;
    }
    if (/^comanda\s*balc[aã]o/i.test(str)) {
      const numTrim = str.replace(/^comanda\s*balc[aã]o\s*/i, '').trim();
      const txt = numTrim ? `Balcão ${numTrim}` : 'Balcão';
      return incluirIcone ? `🏪 ${txt}` : txt;
    }
    if (/^comanda/i.test(str)) {
      const numTrim = str.replace(/^comanda\s*/i, '').trim();
      const txt = numTrim ? `Comanda ${numTrim}` : 'Comanda';
      return incluirIcone ? `🧾 ${txt}` : txt;
    }
    if (/^mesa/i.test(str)) {
      const numTrim = str.replace(/^mesa\s*/i, '').trim();
      const txt = numTrim ? `Mesa ${numTrim}` : 'Mesa';
      return incluirIcone ? `🍽️ ${txt}` : txt;
    }
    return incluirIcone ? `🍽️ Mesa ${str}` : `Mesa ${str}`;
  }

  // Se for objeto (mesa ou pedido)
  const numRaw = (m.numero !== undefined && m.numero !== null) 
    ? String(m.numero).trim() 
    : ((m.mesa_numero !== undefined && m.mesa_numero !== null) ? String(m.mesa_numero).trim() : '');
  const tipo = String(m.tipo || m.mesa_tipo || '').toLowerCase();
  const isFuncionario = !!m.is_funcionario || tipo === 'funcionario' || /^(func|staff|f-)/i.test(numRaw);
  const funcionarioNome = m.funcionario_nome || (/^(func|staff|f-)/i.test(numRaw) ? numRaw.replace(/^(func|staff|f-)\s*/i, '').trim() : '');
  const isBalcao = !isFuncionario && (tipo === 'balcao' || /^balc[aã]o/i.test(numRaw) || /^comanda\s*balc[aã]o/i.test(numRaw) || (m.is_balcao == 1 || m.is_balcao === true));
  const isComanda = !isBalcao && !isFuncionario && (tipo === 'comanda' || Number(m.is_comanda) === 1 || /^comanda/i.test(numRaw));

  let limpo = numRaw;
  if (/^comanda\s*balc[aã]o\s*/i.test(limpo)) limpo = limpo.replace(/^comanda\s*balc[aã]o\s*/i, '').trim();
  else if (/^balc[aã]o\s*/i.test(limpo)) limpo = limpo.replace(/^balc[aã]o\s*/i, '').trim();
  else if (/^comanda\s*/i.test(limpo)) limpo = limpo.replace(/^comanda\s*/i, '').trim();
  else if (/^mesa\s*/i.test(limpo)) limpo = limpo.replace(/^mesa\s*/i, '').trim();
  else if (/^(func|staff|f-)\s*/i.test(limpo)) limpo = limpo.replace(/^(func|staff|f-)\s*/i, '').trim();

  if (isFuncionario) {
    const txt = funcionarioNome || limpo || 'Colaborador';
    return `FUNC: ${txt}`;
  }
  if (isBalcao) {
    const txt = limpo ? `Balcão ${limpo}` : 'Balcão';
    return incluirIcone ? `🏪 ${txt}` : txt;
  }
  if (isComanda) {
    const txt = limpo ? `Comanda ${limpo}` : 'Comanda';
    return incluirIcone ? `🧾 ${txt}` : txt;
  }
  const txt = limpo ? `Mesa ${limpo}` : (numRaw ? `Mesa ${numRaw}` : 'Mesa');
  return incluirIcone ? `🍽️ ${txt}` : txt;
}

function exibirMesas() {
  if (document.hidden) return; // Economiza CPU e bateria quando a tela estiver bloqueada ou em background
  const grid = document.getElementById('mesas-grid');
  if (!grid) return;

  // Filtra removendo comandas internas de funcionários e itens de Balcão/Comanda de Balcão (exclusivos do Admin/Caixa)
  const mesasClientes = (mesas || []).filter(m => {
    const isFunc = !!m.is_funcionario || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '');
    return !isFunc && !isMesaBalcaoGarcom(m);
  });

  const fechamentosAtivos = mesasClientes.filter(m => m.solicitou_fechamento || m.status === 'fechando');
  const ocupadasAtivas = mesasClientes.filter(m => m.status === 'ocupada' && !m.solicitou_fechamento && m.status !== 'fechando');
  const livresAtivas = mesasClientes.filter(m => m.status === 'livre' && !m.solicitou_fechamento && m.status !== 'fechando');

  // PRIORIZAÇÃO INTELIGENTE: Mesas ocupadas com entregas pendentes ou prontas sobem para o topo
  ocupadasAtivas.sort((a, b) => {
    const getPesoPrioridade = (m) => {
      // 1. Rascunho enviado pelo cliente (aceitação imediata)
      if (m.tem_rascunho) return 1;
      // 2. Pronto para entrega (comida/bebida pronta na cozinha ou churrasco)
      if (m.pedido_status === 'pronto' || m.tem_itens_prontos) return 2;
      // 3. Aguardando entrega em atraso (conforme limite setorial independente: 20m cozinha, 25m churrasco, 10m bar)
      if ((m.pedido_created_at || m.tem_itens_pendentes) && m.pedido_status !== 'servido') {
        if (mesaTemAtrasoPreparo(m)) return 3;
        // 4. Aguardando entrega normal (< limite)
        return 4;
      }
      // 5. Cliente acessando / mesa aberta aguardando pedido
      if (!m.pedido_created_at && !m.pedido_status) return 5;
      // 6. Já servido / consumo tranquilo na mesa
      return 6;
    };

    const pesoA = getPesoPrioridade(a);
    const pesoB = getPesoPrioridade(b);
    if (pesoA !== pesoB) return pesoA - pesoB;

    // Desempate: ordem numérica normal da mesa
    const numA = parseInt(a.numero, 10);
    const numB = parseInt(b.numero, 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return String(a.numero || '').localeCompare(String(b.numero || ''));
  });

  // Fechamentos: prioriza quem está esperando a conta há mais tempo
  fechamentosAtivos.sort((a, b) => {
    const tempoA = a.fechamento_solicitado_em ? new Date(a.fechamento_solicitado_em).getTime() : 0;
    const tempoB = b.fechamento_solicitado_em ? new Date(b.fechamento_solicitado_em).getTime() : 0;
    if (tempoA !== tempoB) return tempoA - tempoB;
    const numA = parseInt(a.numero, 10);
    const numB = parseInt(b.numero, 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return String(a.numero || '').localeCompare(String(b.numero || ''));
  });

  // --- ATUALIZAÇÃO: BLINK DE CATEGORIAS EM ATRASO ---
  let temAtrasoOcupadas = false;
  for (const m of ocupadasAtivas) {
    if (m.pedido_status !== 'servido' && m.pedido_status !== 'pronto' && mesaTemAtrasoPreparo(m)) {
      temAtrasoOcupadas = true;
      break;
    }
  }

  let temAtrasoFechamentos = false;
  for (const m of fechamentosAtivos) {
    if (m.fechamento_solicitado_em) {
      const minutosEspera = calcularMinutos(m.fechamento_solicitado_em);
      if (minutosEspera >= 5) {
        temAtrasoFechamentos = true;
        break;
      }
    }
  }

  const btnOcupadas = document.getElementById('btn-filtro-ocupadas');
  if (btnOcupadas) {
    if (temAtrasoOcupadas && filtroMesaAtual !== 'ocupadas') {
      btnOcupadas.classList.add('alerta-pisca-ocupadas');
      btnOcupadas.style.background = ''; // Limpa para permitir a animação CSS
      btnOcupadas.style.color = '';
    } else {
      btnOcupadas.classList.remove('alerta-pisca-ocupadas');
      if (filtroMesaAtual !== 'ocupadas') {
        btnOcupadas.style.background = '#95a5a6'; // Restaura cinza inline
        btnOcupadas.style.color = 'white';
      }
    }
  }

  const btnFechamentos = document.getElementById('btn-filtro-fechamentos');
  if (btnFechamentos) {
    if (temAtrasoFechamentos && filtroMesaAtual !== 'fechamentos') {
      btnFechamentos.classList.add('alerta-pisca-fechamentos');
      btnFechamentos.style.background = ''; // Limpa para permitir a animação CSS
      btnFechamentos.style.color = '';
    } else {
      btnFechamentos.classList.remove('alerta-pisca-fechamentos');
      if (filtroMesaAtual !== 'fechamentos') {
        btnFechamentos.style.background = '#95a5a6'; // Restaura cinza inline
        btnFechamentos.style.color = 'white';
      }
    }
  }
  
  const contadorEl = document.getElementById('contador-fechamentos');
  if (contadorEl) {
    if (fechamentosAtivos.length > 0) {
      contadorEl.innerText = fechamentosAtivos.length;
      contadorEl.style.display = 'inline-block';
    } else {
      contadorEl.style.display = 'none';
    }
  }

  const contadorOcupadasEl = document.getElementById('contador-ocupadas');
  if (contadorOcupadasEl) {
    if (ocupadasAtivas.length > 0) {
      contadorOcupadasEl.innerText = ocupadasAtivas.length;
      contadorOcupadasEl.style.display = 'inline-block';
    } else {
      contadorOcupadasEl.style.display = 'none';
    }
  }

  const contadorLivresEl = document.getElementById('contador-livres');
  if (contadorLivresEl) {
    if (livresAtivas.length > 0) {
      contadorLivresEl.innerText = livresAtivas.length;
      contadorLivresEl.style.display = 'inline-block';
    } else {
      contadorLivresEl.style.display = 'none';
    }
  }

  let mesasExibidas = [];
  if (filtroMesaAtual === 'todas') {
    mesasExibidas = livresAtivas;
  } else if (filtroMesaAtual === 'fechamentos') {
    mesasExibidas = fechamentosAtivos;
  } else if (filtroMesaAtual === 'ocupadas') {
    mesasExibidas = ocupadasAtivas;
  }

  // OTIMIZAÇÃO: Evita re-renderizações do DOM (layout thrashing) se nada mudou estruturalmente nem os minutos decorridos
  const estadoAtualKey = JSON.stringify(mesasExibidas.map(m => {
    let minutos = 0;
    let setoresKey = '';
    if (m.solicitou_fechamento || m.status === 'fechando') {
      if (m.fechamento_solicitado_em) minutos = calcularMinutos(m.fechamento_solicitado_em);
    } else if (m.pedido_status !== 'servido') {
      if (m.pedido_created_at) minutos = calcularMinutos(m.pedido_created_at);
      setoresKey = obterCronometrosSetoresMesa(m)
        .map(s => `${s.setor}:${s.estado}:${s.minutos}:${s.atrasado ? 1 : 0}`)
        .join('|');
    }
    return {
      id: m.id,
      numero: m.numero,
      tipo: m.tipo,
      status: m.status,
      garcom_id: m.garcom_id,
      pedido_status: m.pedido_status,
      solicitou_fechamento: m.solicitou_fechamento,
      fechamento_liberado: m.fechamento_liberado,
      forma_pagamento: m.forma_pagamento,
      tem_rascunho: m.tem_rascunho,
      tem_itens_prontos: m.tem_itens_prontos,
      tem_itens_pendentes: m.tem_itens_pendentes,
      tem_itens_churrasco: m.tem_itens_churrasco,
      tem_itens_cozinha: m.tem_itens_cozinha,
      tem_itens_bar: m.tem_itens_bar,
      setores_key: setoresKey,
      is_funcionario: m.is_funcionario,
      funcionario_nome: m.funcionario_nome,
      minutos: minutos
    };
  })) + filtroMesaAtual + String(caixaAberto) + String(mesasCompartilhadasAtivas);

  if (estadoAtualKey === window.ultimoEstadoMesasKey) {
    return;
  }
  window.ultimoEstadoMesasKey = estadoAtualKey;

  if (mesasExibidas.length === 0) {
    let iconeVazio = '🟢';
    let tituloVazio = 'Nenhuma mesa livre';
    let subVazio = 'Todas as comandas estão em atendimento.';
    let btnExtraVazio = '';
    if (filtroMesaAtual === 'todas') {
      btnExtraVazio = `
        <button onclick="abrirModalCriarComandaGarcom()" style="margin-top: 18px; pointer-events: auto; background: #2980b9; color: white; border: none; padding: 10px 18px; border-radius: 20px; font-weight: bold; font-size: 0.88rem; cursor: pointer; display: flex; align-items: center; gap: 8px; box-shadow: 0 4px 10px rgba(41,128,185,0.25);">
          <span>➕</span> Criar Nova Comanda
        </button>
      `;
    } else if (filtroMesaAtual === 'ocupadas') {
      iconeVazio = '🟠';
      tituloVazio = 'Nenhuma mesa ocupada';
      subVazio = 'Todas as mesas estão livres no momento.';
    } else if (filtroMesaAtual === 'fechamentos') {
      iconeVazio = '🟡';
      tituloVazio = 'Nenhuma mesa a liberar';
      subVazio = 'Não há solicitações de fechamento pendentes.';
    }
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 50px 20px; color: #7f8c8d; text-align: center; pointer-events: none; user-select: none;">
        <div style="font-size: 3rem; margin-bottom: 12px;">${iconeVazio}</div>
        <h3 style="margin: 0 0 8px 0; color: #2c3e50; font-size: 1.15rem; font-weight: bold;">${tituloVazio}</h3>
        <p style="margin: 0; font-size: 0.9rem; color: #95a5a6;">${subVazio}</p>
        ${btnExtraVazio}
      </div>
    `;
    return;
  }

  grid.innerHTML = mesasExibidas.map(mesa => {
    let cronometroHtml = '';
    let classeAlerta = '';
    let classeBloqueada = '';
    let statusTexto = mesa.status.toUpperCase();

    // Bloqueia se o caixa estiver fechado
    if (!caixaAberto) {
      classeBloqueada = 'caixa-fechado';
      statusTexto = 'CAIXA FECHADO';
    } else if (mesa.status === 'ocupada' || mesa.status === 'fechando') {
      const eMeuPedido = garcomLogado ? mesa.garcom_id === garcomLogado.usuario : false;
      
      // DESTAQUE PARA RASCUNHO PENDENTE (Alta prioridade)
      if (mesa.tem_rascunho && mesa.status !== 'fechando' && !mesa.solicitou_fechamento) {
        classeAlerta = 'rascunho-pendente-alert';
        statusTexto = '📝 RASCUNHO RECEBIDO';
      }
      // DESTAQUE PARA SOLICITAÇÃO DE FECHAMENTO DO CLIENTE (Prioridade)
      else if (mesa.solicitou_fechamento && mesa.status !== 'fechando') {
        classeAlerta = 'solicitacao-fechamento';
        let icone = '🙋‍♂️';
        if (mesa.forma_pagamento === 'Pix') icone = '💠';
        else if (mesa.forma_pagamento === 'Cartão') icone = '💳';
        else if (mesa.forma_pagamento === 'Dinheiro') icone = '💵';
        else if (mesa.forma_pagamento === 'Múltiplas') icone = '🧾';
        statusTexto = `${icone} SOLICITAÇÃO FECHAMENTO (${mesa.forma_pagamento || '...'})`;
      } else if (!mesa.pedido_created_at && !mesa.pedido_status && mesa.status === 'ocupada') {
        if (!eMeuPedido && mesa.garcom_id && !mesasCompartilhadasAtivas) {
          classeBloqueada = 'bloqueada';
          statusTexto = `🔒 AGUARDANDO CLIENTE (${mesa.garcom_id})`;
        } else {
          statusTexto = '📱 AGUARDANDO CLIENTE' + (mesa.garcom_id && !eMeuPedido ? ` (${mesa.garcom_id})` : '');
          classeAlerta = 'cliente-acessando';
        }
      } else if (!eMeuPedido && mesa.garcom_id && !mesasCompartilhadasAtivas) {
        // SE NÃO É MEU E TEM GARÇOM, BLOQUEIA IMEDIATAMENTE (Independente de pedido_created_at)
        classeBloqueada = 'bloqueada';
        statusTexto = `🔒 OCUPADA (${mesa.garcom_id})`;
      } else if (mesa.status === 'fechando') {
        let icone = '💰';
        if (mesa.forma_pagamento === 'Pix') icone = '💠';
        else if (mesa.forma_pagamento === 'Cartão') icone = '💳';
        else if (mesa.forma_pagamento === 'Dinheiro') icone = '💵';
        else if (mesa.forma_pagamento === 'Múltiplas') icone = '🧾';
        statusTexto = `${icone} AGUARDANDO CAIXA (${mesa.forma_pagamento || '...'})`;
        classeAlerta = 'aguardando-fechamento';
      } else if (mesa.pedido_status === 'servido') {
        statusTexto = 'OCUPADA' + (mesasCompartilhadasAtivas && mesa.garcom_id && !eMeuPedido ? ` (${mesa.garcom_id})` : '');
      }
      
      // DESTAQUE PARA PEDIDO OU ITENS PRONTOS NA COZINHA/CHURRASQUEIRO (Se não estiver solicitando fechamento)
      if ((mesa.pedido_status === 'pronto' || mesa.tem_itens_prontos) && !mesa.solicitou_fechamento) {
        classeAlerta = 'pedido-pronto-alert';
        statusTexto = '🔥 PRONTO PARA ENTREGA';
      }

      if (mesa.solicitou_fechamento || mesa.status === 'fechando') {
        if (mesa.fechamento_solicitado_em) {
          const minutosEspera = calcularMinutos(mesa.fechamento_solicitado_em);
          cronometroHtml = `<div class="cronometro" style="background:#e74c3c; color:white;">⏱️ ${minutosEspera} min <span style="opacity:0.85; font-size:0.75rem; margin-left:3px;" title="Fechamento">🛎️ 5m</span></div>`;
          if (minutosEspera >= 5) classeAlerta = 'alerta-atraso-liberar';
        }
      } else if ((mesa.pedido_created_at || mesa.tem_itens_pendentes || mesa.tem_itens_prontos) && mesa.pedido_status !== 'servido') {
        const isMesaFuncCheck = !!mesa.is_funcionario || (mesa.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesa.numero || '');
        const cronoSetores = obterCronometrosSetoresMesa(mesa);
        const temSetorPendente = cronoSetores.some(s => s.estado === 'pendente');
        const temAtrasoSetorial = !isMesaFuncCheck && cronoSetores.some(s => s.estado === 'pendente' && s.atrasado);

        if (!isMesaFuncCheck && cronoSetores.length > 0) {
          if (cronoSetores.length === 1 && cronoSetores[0].estado === 'pendente') {
            const s0 = cronoSetores[0];
            cronometroHtml = `<div class="cronometro ${s0.atrasado ? 'cronometro-atrasado' : ''}">⏱️ ${s0.minutos} min <span style="opacity:0.85; font-size:0.75rem; margin-left:3px;" title="${s0.label}">${s0.icone} ${s0.limite}m</span></div>`;
          } else {
            const chipsHtml = cronoSetores.map(s => {
              if (s.estado === 'pronto') {
                return `<span class="cronometro-chip pronto" title="${s.label}: Pronto para entrega">${s.icone} Pronto</span>`;
              }
              return `<span class="cronometro-chip ${s.atrasado ? 'atrasado' : ''}" title="${s.label}: ${s.minutos} min (limite ${s.limite}m)">${s.icone} ${s.minutos}/${s.limite}m</span>`;
            }).join('');
            cronometroHtml = `<div class="cronometros-setores">${chipsHtml}</div>`;
          }
        }
        if (mesa.pedido_status !== 'pronto' && !mesa.tem_itens_prontos) {
          statusTexto = '⏳ AGUARDANDO ENTREGA';
          if (temAtrasoSetorial && mesa.status !== 'fechando' && !mesa.solicitou_fechamento) {
            classeAlerta = 'alerta-atraso-ocupada';
          } else if (temSetorPendente) {
            classeAlerta = 'pendente-entrega';
          }
        }
      }
    }

    const isMesaFunc = !!mesa.is_funcionario || (mesa.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesa.numero || '');

    return `
      <div class="mesa ${mesa.status} ${classeAlerta} ${classeBloqueada} ${isMesaFunc ? 'mesa-funcionario' : ''}" data-id="${mesa.id}" style="cursor:pointer">
        <h3>${formatarNomeMesaGarcom(mesa)}</h3>
        <p style="font-weight:bold">${statusTexto}</p>
        ${isMesaFunc ? '' : cronometroHtml}
      </div>
    `;
  }).join('');

  configurarCliqueMesasDelegado(grid);
}

let _gridMesasDelegadoConfigurado = null;
function configurarCliqueMesasDelegado(gridEl) {
  const grid = gridEl || document.getElementById('mesas-grid');
  if (!grid || _gridMesasDelegadoConfigurado === grid) return;
  _gridMesasDelegadoConfigurado = grid;

  grid.addEventListener('click', async (event) => {
    const mesaEl = event.target && event.target.closest ? event.target.closest('.mesa') : null;
    if (!mesaEl) return;
    if (window.foiGestoSwipeRecente) return;
    if (!caixaAberto) {
      mostrarToast("O CAIXA ESTÁ FECHADO!", "error", "🔒 AVISO");
      return;
    }
    const mesaSelecionada = (mesas || []).find(m => m.id == mesaEl.dataset.id);
    if (!mesaSelecionada) return;
    mesaAtual = mesaSelecionada;

    if (mesaSelecionada.status === 'ocupada' || mesaSelecionada.status === 'fechando') {
      const eMeuPedido = garcomLogado ? mesaSelecionada.garcom_id === garcomLogado.usuario : false;
      // BLOQUEIO REFORÇADO: Se a mesa tem um garçom e não é você, bloqueia o clique (a menos que a opção de liberar para todos esteja ativa)
      if (!eMeuPedido && mesaSelecionada.garcom_id && !mesasCompartilhadasAtivas) {
        await mostrarAlerta(`🔒 MESA BLOQUEADA\nO garçom selecionado na fila (${mesaSelecionada.garcom_id}) deve atender esta mesa.`, "Acesso Negado", "🚫");
        return;
      }
    }

    mostrarOpcoesMesa(mesaSelecionada);
  });
}

let opcoesExpandidas = false;

function alternarExpansaoOpcoes() {
  opcoesExpandidas = !opcoesExpandidas;
  if (mesaAtual) {
    atualizarVisibilidadeOpcoesMesa(mesaAtual);
  }
}

function mostrarOpcoesMesa(mesa) {
  mesaAtual = mesa;
  opcoesExpandidas = false;
  pedidoAbertoNaMesa = mesa.pedido_id ? { id: mesa.pedido_id } : null;

  const refs = getGarcomModalRefs();
  atualizarVisibilidadeOpcoesMesa(mesa);

  // Lógica de exibição do código ativo no título
  const nomeFormatado = formatarNomeMesaGarcom(mesa);
  let tituloModal = nomeFormatado;
  const isFuncionarioModal = !!mesa.is_funcionario || (mesa.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesa.numero || '');
  if (isFuncionarioModal) {
    const nomeLimpo = mesa.funcionario_nome || String(mesa.numero || '').replace(/^(func|staff|f-)\s*/i, '').trim();
    tituloModal = `Funcionário: ${nomeLimpo || 'Colaborador'}`;
  } else if (mesa.codigo_acesso && mesa.status !== 'livre') {
    tituloModal = `${nomeFormatado} [Código: ${mesa.codigo_acesso}]`;
  }

  if (refs.tituloOpcoes) refs.tituloOpcoes.textContent = tituloModal;

  // Banner de transferência / unificação de mesa (visível exclusivamente dentro do modal de opções)
  const bannerTransf = refs.bannerTransf;
  if (bannerTransf) {
    const textoTransf = mesa.transferencia_origem || (pedidoAbertoNaMesa && pedidoAbertoNaMesa.transferencia_origem);
    if (textoTransf) {
      const isRecebido = String(textoTransf).toLowerCase().includes('recebeu');
      bannerTransf.innerHTML = `
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 1.2rem;">🔄</span>
          <div>
            <b style="display: block; font-size: 0.72rem; text-transform: uppercase; color: #3b82f6; letter-spacing: 0.5px;">${isRecebido ? 'Unificação de Mesas' : 'Transferência de Mesa'}</b>
            <span style="font-weight: 700;">${textoTransf}</span>
          </div>
        </div>
      `;
      bannerTransf.style.display = 'block';
    } else {
      bannerTransf.style.display = 'none';
      if (bannerTransf.innerHTML) bannerTransf.innerHTML = '';
    }
  }

  if (refs.backdrop) refs.backdrop.style.display = 'block';
  if (refs.modalOpcoes) refs.modalOpcoes.style.display = 'block';
  atualizarBloqueioScroll();
}

function isMesaFuncionario(m) {
  return !!m && (!!m.is_funcionario || m.tipo === 'funcionario' || /^(func|staff|f-)/i.test(m.numero || ''));
}

function atualizarVisibilidadeOpcoesMesa(mesa) {
  const refs = getGarcomModalRefs();
  const btnRascunho = refs.btnRascunho;
  const btnConfirmarEntrega = refs.btnConfirmarEntrega;
  const btnVerItens = refs.btnVerItens;
  const btnFecharConta = refs.btnFecharConta;
  const btnAdd = refs.btnAdd;
  const btnGerarCodigo = refs.btnGerarCodigo;
  const btnCancelarCodigo = refs.btnCancelarCodigo;
  const btnGerarQr = refs.btnGerarQr;
  const btnExpandir = refs.btnExpandir;
  const btnCriarComanda = refs.btnCriarComanda;
  const btnTransferirMesa = refs.btnTransferirMesa;

  const estaFechando = mesa.solicitou_fechamento || mesa.status === 'fechando';
  const isBalcao = (mesa.tipo === 'balcao' || mesa.mesa_tipo === 'balcao' || String(mesa.numero || '').toLowerCase().includes('balc'));
  const isComanda = !isBalcao && (mesa.tipo === 'comanda' || Number(mesa.is_comanda) === 1 || String(mesa.numero || '').toLowerCase().includes('comanda'));
  const labelEntidade = isBalcao ? 'Balcão' : (isComanda ? 'Comanda' : 'Mesa');

  if (btnExpandir) {
    btnExpandir.style.display = 'block';
    btnExpandir.innerText = opcoesExpandidas ? '🔼 Menos Opções' : '🔽 Mais Opções';
  }

  if (estaFechando) {
    if (btnConfirmarEntrega) btnConfirmarEntrega.style.display = 'none';
    // CATEGORIA A LIBERAR: Mostra por padrão apenas "Processar Fechamento"
    if (btnFecharConta) {
      btnFecharConta.style.display = 'block';
      if (mesa.solicitou_fechamento && mesa.status !== 'fechando') {
        btnFecharConta.innerText = '💰 PROCESSAR FECHAMENTO';
        btnFecharConta.style.background = '#e67e22'; // Laranja
        btnFecharConta.style.animation = 'pulsar-amarelo 1.5s infinite';
      } else {
        const isMesaFunc = !!mesa.is_funcionario || (mesa.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesa.numero || '');
        if (isMesaFunc) {
          btnFecharConta.innerText = '💰 Fechar Funcionário (Liberar)';
          btnFecharConta.style.background = '#8e44ad';
        } else {
          btnFecharConta.innerText = isBalcao ? '💰 Fechar Balcão (Liberar)' : (isComanda ? '💰 Fechar Comanda (Liberar)' : '💰 Fechar Conta (Liberar)');
          btnFecharConta.style.background = '#9b59b6'; // Roxo padrão
        }
        btnFecharConta.style.animation = 'none';
      }
    }

    // Se expandido, mostra as outras opções secundárias
    const dispSecundario = opcoesExpandidas ? 'block' : 'none';
    if (btnRascunho) btnRascunho.style.display = (opcoesExpandidas && mesa.tem_rascunho) ? 'block' : 'none';
    if (btnVerItens) btnVerItens.style.display = (opcoesExpandidas && pedidoAbertoNaMesa) ? 'block' : 'none';
    if (btnAdd) {
      btnAdd.style.display = dispSecundario;
      btnAdd.innerText = pedidoAbertoNaMesa ? '➕ Adicionar mais itens' : `📝 Abrir ${labelEntidade} / Pedido`;
    }
    if (btnGerarQr) btnGerarQr.style.display = dispSecundario;
    if (btnGerarCodigo) btnGerarCodigo.style.display = 'none';
    if (btnCancelarCodigo) btnCancelarCodigo.style.display = 'none';
    if (btnCriarComanda) btnCriarComanda.style.display = 'none';
  } else if (mesa.status === 'ocupada') {
    // CATEGORIA OCUPADA:
    const isMesaFunc = isMesaFuncionario(mesa);
    const temPedidoAtivo = Boolean(pedidoAbertoNaMesa || mesa.pedido_id);
    const statusPed = (mesa.pedido_status || (pedidoAbertoNaMesa && pedidoAbertoNaMesa.status) || '').toLowerCase();
    const jaEntregue = statusPed === 'servido' || statusPed === 'fechado' || statusPed === 'pago' || statusPed === 'concluido' || statusPed === 'cancelado';
    const temItensProntos = Boolean(mesa.tem_itens_prontos && Number(mesa.tem_itens_prontos) > 0);
    const temItensPendentes = Boolean(mesa.tem_itens_pendentes && Number(mesa.tem_itens_pendentes) > 0);
    const temPreparoAtivoFunc = Boolean(temItensProntos || statusPed === 'pronto' || mesa.tem_itens_cozinha || mesa.tem_itens_churrasco);

    // Para mesas normais exige entrega quando há pendências; para funcionário só exibe confirmar entrega se houver preparo/pronto na cozinha/churrasqueiro
    const precisaEntregar = isMesaFunc
      ? (temPedidoAtivo && !estaFechando && !jaEntregue && temPreparoAtivoFunc)
      : (temPedidoAtivo && !estaFechando && !jaEntregue && (temItensProntos || temItensPendentes || statusPed === 'recebido' || statusPed === 'em_preparo' || statusPed === 'pronto'));

    if (btnConfirmarEntrega) {
      if (precisaEntregar) {
        btnConfirmarEntrega.style.display = 'block';
        if (statusPed === 'pronto' || temItensProntos) {
          btnConfirmarEntrega.innerHTML = 'CONFIRMAR ENTREGA (COZINHA/CHURRASQUEIRO)';
          btnConfirmarEntrega.style.animation = 'pulsar-verde 1.5s infinite';
          btnConfirmarEntrega.style.border = '2px solid #2ecc71';
        } else {
          btnConfirmarEntrega.innerHTML = 'Confirmar Entrega do Pedido';
          btnConfirmarEntrega.style.animation = 'none';
          btnConfirmarEntrega.style.border = 'none';
        }
      } else {
        btnConfirmarEntrega.style.display = 'none';
      }
    }
    if (btnRascunho) {
      btnRascunho.style.display = (mesa.tem_rascunho || mesa.tem_rascunho === 1) ? 'block' : 'none';
    }
    if (btnVerItens) btnVerItens.style.display = pedidoAbertoNaMesa ? 'block' : 'none';
    if (btnAdd) {
      btnAdd.style.display = 'block';
      btnAdd.innerText = pedidoAbertoNaMesa ? '➕ Adicionar mais itens' : `📝 Abrir ${labelEntidade} / Pedido`;
    }
    if (btnFecharConta) {
      // Bloqueia 'Fechar Conta (Liberar)' enquanto houver entrega pendente em mesas de clientes; para funcionário libera diretamente
      const podeFecharConta = isMesaFunc
        ? Boolean(pedidoAbertoNaMesa && mesa.status !== 'fechando')
        : Boolean(pedidoAbertoNaMesa && mesa.status !== 'fechando' && !precisaEntregar && jaEntregue);
      btnFecharConta.style.display = podeFecharConta ? 'block' : 'none';
      if (isMesaFunc) {
        btnFecharConta.innerText = '💰 Fechar Funcionário (Liberar)';
        btnFecharConta.style.background = '#8e44ad';
      } else {
        btnFecharConta.innerText = isBalcao ? '💰 Fechar Balcão (Liberar)' : (isComanda ? '💰 Fechar Comanda (Liberar)' : '💰 Fechar Conta (Liberar)');
        btnFecharConta.style.background = '#9b59b6';
      }
      btnFecharConta.style.animation = 'none';
    }

    // Opções secundárias (visíveis apenas se expandido)
    const dispSecundario = opcoesExpandidas ? 'block' : 'none';
    if (btnTransferirMesa) {
      btnTransferirMesa.style.display = (pedidoAbertoNaMesa && mesa.status !== 'fechando') ? dispSecundario : 'none';
    }
    if (btnGerarQr) btnGerarQr.style.display = dispSecundario;
    if (btnGerarCodigo) btnGerarCodigo.style.display = 'none';
    if (btnCancelarCodigo) {
      btnCancelarCodigo.style.display = (!pedidoAbertoNaMesa && mesa.codigo_acesso) ? dispSecundario : 'none';
    }
    if (btnCriarComanda) btnCriarComanda.style.display = 'none';
  } else {
    // CATEGORIA LIVRE:
    if (btnConfirmarEntrega) btnConfirmarEntrega.style.display = 'none';
    if (btnExpandir) btnExpandir.style.display = 'none';
    if (btnRascunho) btnRascunho.style.display = 'none';
    if (btnVerItens) btnVerItens.style.display = 'none';
    if (btnTransferirMesa) btnTransferirMesa.style.display = 'none';
    if (btnAdd) {
      btnAdd.style.display = 'block';
      btnAdd.innerText = `📝 Abrir ${labelEntidade} / Pedido`;
    }
    if (btnCriarComanda) btnCriarComanda.style.display = 'block';
    if (btnGerarQr) btnGerarQr.style.display = 'block';
    if (btnGerarCodigo) btnGerarCodigo.style.display = 'block';
    if (btnCancelarCodigo) btnCancelarCodigo.style.display = 'none';
    if (btnFecharConta) btnFecharConta.style.display = 'none';
  }
}

async function abrirModalCriarComandaGarcom() {
  fecharOpcoes();

  const { value: formValues, isConfirmed, isDenied } = await Swal.fire({
    title: '🧾 Nova Comanda',
    html: `
      <div style="text-align: left; margin-top: 5px;">
        <label style="display: block; font-weight: bold; color: #334155; font-size: 0.88rem; margin-bottom: 6px;">
          Número ou Nome da Comanda (máx 11 letras):
        </label>
        <input type="text" id="swal-input-comanda-nome" placeholder="ex: 15, VIP, Lucas, Comanda 02..." maxlength="11"
               oninput="if(this.value.length > 11) this.value = this.value.slice(0, 11);"
               style="width: 100%; padding: 12px 14px; border-radius: 8px; border: 1.5px solid #cbd5e1; font-size: 1rem; font-weight: 600; outline: none; box-sizing: border-box; background: #f8fafc; color: #1e293b; margin-bottom: 14px;">

        <label style="display: block; font-weight: bold; color: #334155; font-size: 0.88rem; margin-bottom: 6px;">
          Direcionar para:
        </label>
        <select id="swal-select-comanda-tipo" style="width: 100%; padding: 12px 14px; border-radius: 8px; border: 1.5px solid #cbd5e1; font-size: 1rem; font-weight: 600; outline: none; box-sizing: border-box; background: #f8fafc; color: #1e293b;">
          <option value="comanda">🍽️ Comanda de Mesa</option>
        </select>
        <p style="font-size: 0.78rem; color: #64748b; margin: 10px 0 0 0;">
          💡 Disponível imediatamente no app do garçom e no painel admin.
        </p>
      </div>
    `,
    showCancelButton: true,
    showDenyButton: true,
    confirmButtonText: '🚀 Criar & Lançar',
    denyButtonText: '💾 Apenas Criar',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#27ae60',
    denyButtonColor: '#2980b9',
    cancelButtonColor: '#95a5a6',
    heightAuto: false,
    didOpen: () => {
      const inp = document.getElementById('swal-input-comanda-nome');
      if (inp) {
        setTimeout(() => inp.focus(), 150);
        ['input', 'paste', 'keyup', 'change'].forEach(evt => {
          inp.addEventListener(evt, function() {
            if (this.value && this.value.length > 11) {
              this.value = this.value.slice(0, 11);
            }
          });
        });
      }
    },
    preConfirm: () => {
      let nome = document.getElementById('swal-input-comanda-nome')?.value.trim();
      const tipo = document.getElementById('swal-select-comanda-tipo')?.value || 'comanda';
      if (!nome) {
        Swal.showValidationMessage('Informe o número ou nome da comanda!');
        return false;
      }
      if (nome.length > 11) {
        Swal.showValidationMessage('O nome da comanda não pode ter mais de 11 caracteres!');
        return false;
      }
      return { nome: nome.slice(0, 11), tipo, abrirDireto: true };
    },
    preDeny: () => {
      let nome = document.getElementById('swal-input-comanda-nome')?.value.trim();
      const tipo = document.getElementById('swal-select-comanda-tipo')?.value || 'comanda';
      if (!nome) {
        Swal.showValidationMessage('Informe o número ou nome da comanda!');
        return false;
      }
      if (nome.length > 11) {
        Swal.showValidationMessage('O nome da comanda não pode ter mais de 11 caracteres!');
        return false;
      }
      return { nome: nome.slice(0, 11), tipo, abrirDireto: false };
    }
  });

  if (!isConfirmed && !isDenied) return;

  const dados = formValues;
  if (!dados || !dados.nome) return;

  const abrirDireto = isConfirmed;

  try {
    showLoading(true, 'Criando comanda...');
    const isFuncionarioCriar = (dados.tipo === 'funcionario');
    const res = await fetch('/api/mesas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        numero: dados.nome,
        tipo: isFuncionarioCriar ? 'funcionario' : dados.tipo,
        is_comanda: 1,
        is_funcionario: isFuncionarioCriar ? 1 : 0,
        funcionario_nome: isFuncionarioCriar ? dados.nome : undefined
      })
    });

    const data = await res.json();
    showLoading(false);

    if (!res.ok) {
      await Swal.fire({
        icon: 'warning',
        title: 'Atenção',
        text: data.error || 'Não foi possível criar a comanda.',
        heightAuto: false
      });
      return;
    }

    // Comanda criada com sucesso! Atualiza lista de mesas
    await carregarMesas();

    const mesaCriada = (mesas || []).find(m => String(m.id) === String(data.id)) || {
      id: data.id,
      numero: data.numero || dados.nome,
      tipo: data.tipo || dados.tipo,
      is_comanda: 1,
      status: 'livre'
    };

    if (abrirDireto) {
      mesaAtual = mesaCriada;
      pedidoAbertoNaMesa = null;
      abrirCardapio();
      mostrarToast(`🧾 Comanda "${dados.nome}" aberta para lançamento!`);
    } else {
      mostrarToast(`✅ Comanda "${dados.nome}" criada com sucesso!`);
      const btnLivres = document.getElementById('btn-filtro-todas');
      if (btnLivres) filtrarMesas('todas', btnLivres);
    }
  } catch (err) {
    showLoading(false);
    console.error('Erro ao criar comanda garçom:', err);
    await Swal.fire({
      icon: 'error',
      title: 'Erro de Conexão',
      text: 'Não foi possível conectar ao servidor.',
      heightAuto: false
    });
  }
}

async function abrirModalTransferirMesaGarcom() {
  if (!mesaAtual) return;
  const mesaOrigemSnapshot = mesaAtual;
  try {
    showLoading(true, 'Carregando mesas...');
    const res = await fetch('/api/mesas', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Falha ao obter mesas');
    const mesas = await res.json();
    showLoading(false);

    const outrasMesas = (mesas || []).filter(m => {
      const isFunc = !!m.is_funcionario || (m.tipo === 'funcionario') || /^(func|staff|f-)/i.test(m.numero || '');
      if (isFunc || isMesaBalcaoGarcom(m)) return false;
      if (String(m.id) === String(mesaOrigemSnapshot.id)) return false;
      if (mesaOrigemSnapshot.numero && String(m.numero).trim().toLowerCase() === String(mesaOrigemSnapshot.numero).trim().toLowerCase()) return false;
      return true;
    });

    // Fecha o modal inferior de opções para que o modal de transferência apareça limpo e na frente
    fecharOpcoes();

    const optionsHtml = outrasMesas.map(m => {
      const isLivre = (m.status || 'livre').toLowerCase() === 'livre';
      const statusTxt = isLivre ? 'LIVRE' : 'OCUPADA (JUNTAR)';
      const icone = isLivre ? '🟢' : '🟡';
      const nomeMesaDest = formatarNomeMesaGarcom(m, false);
      return `<option value="${m.id}" data-status="${isLivre ? 'livre' : 'ocupada'}">${icone} ${nomeMesaDest} (${statusTxt})</option>`;
    }).join('');

    const nomeOrigem = formatarNomeMesaGarcom(mesaOrigemSnapshot, false);
    const { value: mesaDestinoId } = await Swal.fire({
      title: '🔄 Transferir',
      html: `
        <p style="font-size:0.95rem; color:#64748b; margin-bottom:12px;">Selecione o destino para transferir <b>${nomeOrigem}</b>:</p>
        <select id="swal-select-transferir-garcom" style="width:100%; padding:12px; border-radius:8px; border:1px solid #cbd5e1; font-weight:bold; font-size:1rem; background:#f8fafc; color:#334155; box-sizing:border-box;">
          <option value="">Selecione o Destino...</option>
          <option value="__NOVA_COMANDA__" style="font-weight: 800; color: #2563eb;">➕ Criar Nova Comanda de Destino...</option>
          ${optionsHtml}
        </select>
      `,
      showCancelButton: true,
      confirmButtonText: 'Transferir',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#3498db',
      cancelButtonColor: '#95a5a6',
      heightAuto: false,
      preConfirm: () => {
        const sel = document.getElementById('swal-select-transferir-garcom');
        if (!sel || !sel.value) {
          Swal.showValidationMessage('Selecione uma mesa de destino!');
          return false;
        }
        return sel.value;
      }
    });

    if (!mesaDestinoId) {
      // Reabre as opções caso o garçom cancele
      mostrarOpcoesMesa(mesaOrigemSnapshot);
      return;
    }

    if (mesaDestinoId === '__NOVA_COMANDA__') {
      const { value: dadosNovaComanda } = await Swal.fire({
        title: '➕ Nova Comanda de Destino',
        html: `
          <div style="text-align: left;">
            <p style="font-size: 0.88rem; color: #64748b; margin-bottom: 12px;">
              Transferindo itens de <b>${nomeOrigem}</b> para uma nova comanda:
            </p>
            <label style="display: block; font-weight: bold; color: #334155; font-size: 0.85rem; margin-bottom: 5px;">
              Número ou Nome da Nova Comanda (máx 11 letras):
            </label>
            <input type="text" id="swal-input-transf-comanda-nome" placeholder="ex: 15, Lucas, Comanda 08..." maxlength="11"
                   oninput="if(this.value.length > 11) this.value = this.value.slice(0, 11);"
                   style="width: 100%; padding: 12px; border-radius: 8px; border: 1.5px solid #cbd5e1; font-size: 1rem; font-weight: bold; background: #f8fafc; color: #1e293b; box-sizing: border-box; margin-bottom: 14px;">
            <label style="display: block; font-weight: bold; color: #334155; font-size: 0.85rem; margin-bottom: 5px;">
              Tipo:
            </label>
            <select id="swal-select-transf-comanda-tipo" style="width: 100%; padding: 12px; border-radius: 8px; border: 1.5px solid #cbd5e1; font-size: 1rem; font-weight: bold; background: #f8fafc; color: #1e293b; box-sizing: border-box;">
              <option value="comanda">🍽️ Comanda de Mesa</option>
            </select>
          </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Transferir Agora',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#2563eb',
        cancelButtonColor: '#95a5a6',
        heightAuto: false,
        didOpen: () => {
          const inp = document.getElementById('swal-input-transf-comanda-nome');
          if (inp) {
            setTimeout(() => inp.focus(), 150);
            ['input', 'paste', 'keyup', 'change'].forEach(evt => {
              inp.addEventListener(evt, function() {
                if (this.value && this.value.length > 11) {
                  this.value = this.value.slice(0, 11);
                }
              });
            });
          }
        },
        preConfirm: () => {
          let nome = document.getElementById('swal-input-transf-comanda-nome')?.value.trim();
          const tipo = document.getElementById('swal-select-transf-comanda-tipo')?.value || 'comanda';
          if (!nome) {
            Swal.showValidationMessage('Informe o nome ou número da comanda!');
            return false;
          }
          if (nome.length > 11) {
            Swal.showValidationMessage('O nome da comanda não pode ter mais de 11 caracteres!');
            return false;
          }
          return { nome: nome.slice(0, 11), tipo };
        }
      });

      if (!dadosNovaComanda) {
        mostrarOpcoesMesa(mesaOrigemSnapshot);
        return;
      }

      showLoading(true, 'Criando comanda e transferindo...');
      const pedidoId = pedidoAbertoNaMesa ? pedidoAbertoNaMesa.id : null;
      const resTransf = await fetch('/api/pedidos/transferir-mesa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pedido_id: pedidoId,
          mesa_origem_id: mesaOrigemSnapshot.id,
          novo_nome_comanda: dadosNovaComanda.nome,
          tipo: dadosNovaComanda.tipo
        })
      });

      const dataRes = await resTransf.json();
      showLoading(false);

      if (resTransf.ok) {
        await Swal.fire({
          icon: 'success',
          title: 'Transferido!',
          text: dataRes.mensagem || `Itens transferidos para a nova comanda "${dadosNovaComanda.nome}"!`,
          timer: 2000,
          showConfirmButton: false,
          heightAuto: false
        });
        mesaAtual = null;
        await carregarMesas();
      } else {
        await Swal.fire({
          icon: 'error',
          title: 'Erro',
          text: dataRes.error || 'Erro ao transferir para a nova comanda.',
          heightAuto: false
        });
        mostrarOpcoesMesa(mesaOrigemSnapshot);
      }
      return;
    }

    const mesaDestinoObj = outrasMesas.find(m => String(m.id) === String(mesaDestinoId));
    const isOcupada = mesaDestinoObj && (mesaDestinoObj.status || 'livre').toLowerCase() !== 'livre';

    if (isOcupada) {
      const nomeDestino = formatarNomeMesaGarcom(mesaDestinoObj, false);
      const confMerge = await Swal.fire({
        title: 'Juntar Pedidos?',
        html: `<b>${nomeDestino}</b> já está ocupado(a).<br><br>Deseja juntar os pedidos neste local?`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sim, Juntar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#e67e22',
        cancelButtonColor: '#95a5a6',
        heightAuto: false
      });
      if (!confMerge.isConfirmed) {
        mostrarOpcoesMesa(mesaOrigemSnapshot);
        return;
      }
    }

    showLoading(true, 'Transferindo mesa...');
    const pedidoId = pedidoAbertoNaMesa ? pedidoAbertoNaMesa.id : null;
    const resTransf = await fetch('/api/pedidos/transferir-mesa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pedido_id: pedidoId,
        mesa_origem_id: mesaOrigemSnapshot.id,
        mesa_destino_id: mesaDestinoId
      })
    });

    const dataRes = await resTransf.json();
    showLoading(false);

    if (resTransf.ok) {
      await Swal.fire({
        icon: 'success',
        title: dataRes.merged ? 'Mesas Unidas!' : 'Transferido!',
        text: dataRes.mensagem || `Mesa transferida com sucesso!`,
        timer: 2000,
        showConfirmButton: false,
        heightAuto: false
      });
      mesaAtual = null;
      carregarMesas();
    } else {
      await Swal.fire({
        icon: 'error',
        title: 'Erro',
        text: dataRes.error || 'Erro ao transferir mesa.',
        heightAuto: false
      });
      mostrarOpcoesMesa(mesaOrigemSnapshot);
    }
  } catch (err) {
    showLoading(false);
    console.error('Erro ao transferir mesa garçom:', err);
    await Swal.fire({
      icon: 'error',
      title: 'Erro de Conexão',
      text: 'Não foi possível transferir a mesa.',
      heightAuto: false
    });
    if (mesaOrigemSnapshot) mostrarOpcoesMesa(mesaOrigemSnapshot);
  }
}

let itensEmEdicaoGarcom = [];
let itensOriginaisGarcom = [];
let ultimoPedidoEditadoPeloGarcom = null;
let timerIgnoreEditGarcom = null;

async function verItensDaMesa(isSilencioso = false) {
  if (!mesaAtual) return;
  if (!isSilencioso) showLoading(true, 'Carregando itens...');
  try {
    const resPedido = await fetch(`/api/pedidos/mesa/${mesaAtual.id}`, { cache: 'no-cache' });
    if (!resPedido.ok) throw new Error(`HTTP ${resPedido.status}`);
    pedidoAbertoNaMesa = await resPedido.json();
    if (!pedidoAbertoNaMesa || !pedidoAbertoNaMesa.id) {
      if (!isSilencioso) showLoading(false);
      return await mostrarAlerta("Nenhum pedido ativo.", "Aviso", "⚠️");
    }
    // Otimização de performance: Se os itens já vieram anexados no pedido, usa imediatamente
    let itens;
    if (pedidoAbertoNaMesa.itens && Array.isArray(pedidoAbertoNaMesa.itens)) {
      itens = pedidoAbertoNaMesa.itens;
    } else {
      const resItens = await fetch(`/api/pedidos/${pedidoAbertoNaMesa.id}/itens`, { cache: 'no-cache' });
      if (!resItens.ok) throw new Error(`HTTP ${resItens.status}`);
      itens = await resItens.json();
    }
    if (!Array.isArray(itens)) throw new Error('Resposta inválida ao carregar itens.');
    if (!isSilencioso) showLoading(false);
    
    // Inicialização do estado de edição local se não for silêncio
    if (!isSilencioso) {
      itensOriginaisGarcom = JSON.parse(JSON.stringify(itens));
      itensEmEdicaoGarcom = JSON.parse(JSON.stringify(itens));
      const temPendentes = itens.some(i => { const s = (i.status || '').toLowerCase(); return s === 'pendente' || s === 'pronto'; });
      window.secaoEntreguesMinimizada = temPendentes;
    } else {
      // Se for silêncio, só sincroniza os dados se o garçom não tiver alterações locais pendentes
      if (!verificarSeHaAlteracoesGarcom()) {
        itensOriginaisGarcom = JSON.parse(JSON.stringify(itens));
        itensEmEdicaoGarcom = JSON.parse(JSON.stringify(itens));
      } else {
        return; // Preserva a edição em andamento do garçom
      }
    }

    renderizarItensMesaGarcom();
    
    const isFResumo = !!mesaAtual.is_funcionario || (mesaAtual.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesaAtual.numero || '');
    const nomeFResumo = isFResumo ? `Funcionário: ${mesaAtual.funcionario_nome || String(mesaAtual.numero || '').replace(/^(func|staff|f-)\s*/i, '').trim() || 'Colaborador'}` : formatarNomeMesaGarcom(mesaAtual);
    document.getElementById('resumo-mesa-titulo').textContent = `Resumo - ${nomeFResumo}`;
    fecharOpcoes();
    document.getElementById('modal-resumo-mesa').style.display = 'block';
    atualizarBloqueioScroll();
  } catch (error) { showLoading(false); await mostrarAlerta("Erro ao carregar dados.", "Erro", "❌"); }
}

function renderizarItensMesaGarcom() {
  const isFResumo = isMesaFuncionario(mesaAtual);
  const pendentes = itensEmEdicaoGarcom.filter(i => { const s = (i.status || '').toLowerCase(); return s === 'pendente' || s === 'pronto'; });
  const entregues = itensEmEdicaoGarcom.filter(i => (i.status || '').toLowerCase() === 'entregue');
  
  let html = '';
  
  const renderLinhaItem = (item) => {
    const isPronto = item.status === 'pronto';
    const isChurrasco = isItemParaChurrasco(item);
    const isCozinha = isItemParaCozinha(item);
    const emPreparo = item.status === 'pendente' && (isCozinha || isChurrasco);
    
    let bgColor = '#ffffff';
    let statusLabel = '';
    const setorTagHtml = item.status !== 'entregue'
      ? (isChurrasco
          ? '<span style="background:#fff3e0; color:#d35400; border:1px solid #fed7aa; padding:1px 5px; border-radius:4px; font-size:10px; font-weight:700; white-space:nowrap; display:inline-block; vertical-align:middle;">🍢 Churrasco</span>'
          : (isCozinha
              ? '<span style="background:#e0f2fe; color:#0369a1; border:1px solid #bae6fd; padding:1px 5px; border-radius:4px; font-size:10px; font-weight:700; white-space:nowrap; display:inline-block; vertical-align:middle;">🍳 Cozinha</span>'
              : '<span style="background:#f1f5f9; color:#475569; border:1px solid #cbd5e1; padding:1px 5px; border-radius:4px; font-size:10px; font-weight:700; white-space:nowrap; display:inline-block; vertical-align:middle;">⚡ Bar</span>'))
      : '';

    const itemCreatedAt = item.created_at || (pedidoAbertoNaMesa ? pedidoAbertoNaMesa.created_at : null) || (mesaAtual ? mesaAtual.pedido_created_at : null);
    const minDecorridos = itemCreatedAt ? calcularMinutos(itemCreatedAt) : 0;
    const limiteItem = isChurrasco ? 25 : (isCozinha ? 20 : 10);
    const isItemAtrasado = !isPronto && minDecorridos >= limiteItem;
    const tempoTagHtml = (item.status !== 'entregue' && !isFResumo && itemCreatedAt)
      ? `<span class="garcom-item-cronometro" data-created-at="${itemCreatedAt}" data-limite="${limiteItem}" data-pronto="${isPronto ? '1' : '0'}" style="background:${isPronto ? '#16a34a' : (isItemAtrasado ? '#dc2626' : '#1e293b')}; color:white; padding:1px 6px; border-radius:10px; font-size:10px; font-weight:700; white-space:nowrap; display:inline-flex; align-items:center; gap:2px; vertical-align:middle;" title="Tempo decorrido para entrega">${isPronto ? `⏱️ ${minDecorridos}m Pronto` : `⏱️ ${minDecorridos}m <small style="opacity:0.85; font-size:9px;">/${limiteItem}m</small>`}</span>`
      : '';
    
    if (item.status === 'entregue') {
      bgColor = '#f8f9fa';
      statusLabel = `<span style="background:#27ae60; color:white; padding:2px 6px; border-radius:4px; font-size:10px; margin-left:5px; white-space:nowrap; display:inline-block; vertical-align:middle;">${isFResumo ? 'ENTREGUE' : 'JÁ NA MESA'}</span>`;
    } else if (isPronto) {
      bgColor = '#e8f8f5';
      statusLabel = '<span style="background:#2ecc71; color:white; padding:2px 6px; border-radius:4px; font-size:10px; margin-left:5px; white-space:nowrap; display:inline-block; vertical-align:middle;">PRONTO</span>';
    } else if (emPreparo) {
      bgColor = '#fff9f0';
      statusLabel = '<span style="background:#f39c12; color:white; padding:2px 6px; border-radius:4px; font-size:10px; margin-left:5px; white-space:nowrap; display:inline-block; vertical-align:middle;">EM PREPARO</span>';
    } else if (isFResumo) {
      bgColor = '#faf5ff';
      statusLabel = '<span style="background:#8e44ad; color:white; padding:2px 6px; border-radius:4px; font-size:10px; margin-left:5px; white-space:nowrap; display:inline-block; vertical-align:middle;">CONSUMIDO</span>';
    } else {
      statusLabel = '<span style="background:#7f8c8d; color:white; padding:2px 6px; border-radius:4px; font-size:10px; margin-left:5px; white-space:nowrap; display:inline-block; vertical-align:middle;">AGUARDANDO</span>';
    }

    return `
      <div style="border-bottom: 1px solid #e2e8f0; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; background:${bgColor}; border-radius: 10px; margin-bottom: 10px; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
        <!-- Linha 1: Foto, Nome do Prato e Preço -->
        <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 10px;">
          <div style="display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;">
            <div style="width: 42px; height: 42px; flex-shrink: 0; border-radius: 6px; overflow: hidden; background: #eee;">
              <img src="${item.imagem || 'data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'42\' height=\'42\' viewBox=\'0 0 42 42\'><rect fill=\'%23f1f2f6\' width=\'42\' height=\'42\'/><text fill=\'%23a4b0be\' font-size=\'16\' x=\'50%25\' y=\'55%25\' text-anchor=\'middle\' dominant-baseline=\'middle\'>🍽️</text></svg>'}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'42\' height=\'42\' viewBox=\'0 0 42 42\'><rect fill=\'%23f1f2f6\' width=\'42\' height=\'42\'/><text fill=\'%23a4b0be\' font-size=\'16\' x=\'50%25\' y=\'55%25\' text-anchor=\'middle\' dominant-baseline=\'middle\'>🍽️</text></svg>';" style="width: 100%; height: 100%; object-fit: cover;">
            </div>
            <div style="flex: 1; min-width: 0; text-align: left;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                <span style="font-weight: 700; color: #1e293b; font-size: 0.95rem; line-height: 1.2;">${item.nome}</span>
                ${statusLabel}
                ${setorTagHtml}
                ${tempoTagHtml}
              </div>
              ${item.observacao ? `<small style="color:#ea580c; display:block; margin-top:2px; font-weight: 600;">Obs: ${item.observacao}</small>` : ''}
            </div>
          </div>
          <div style="text-align: right; flex-shrink: 0;">
            <span style="white-space: nowrap; font-weight: 800; color: #0f172a; font-size: 1rem;">R$ ${(item.preco * item.quantidade).toFixed(2)}</span>
          </div>
        </div>

        <!-- Linha 2: Ações de Edição (Esquerda) e Atendimento/Entrega (Direita) -->
        <div style="display: flex; align-items: center; justify-content: space-between; border-top: 1px dashed #e2e8f0; padding-top: 8px; margin-top: 2px;">
          <!-- Lado Esquerdo: Quantidade e Trocar -->
          <div style="display: flex; align-items: center; gap: 8px;">
            <div style="display: flex; align-items: center; background: #f1f5f9; border-radius: 20px; padding: 2px 6px; border: 1px solid #cbd5e1;">
              <button onclick="ajustarQtdItemGarcom(${item.id}, -1)" style="width: 24px !important; height: 24px !important; padding: 0 !important; background: #ef4444; color: white; border: none; border-radius: 50%; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 1rem; margin: 0 !important;">-</button>
              <span style="font-weight: 800; font-size: 0.92rem; width: 24px; text-align: center; color: #1e293b;">${item.quantidade}</span>
              <button onclick="ajustarQtdItemGarcom(${item.id}, 1)" style="width: 24px !important; height: 24px !important; padding: 0 !important; background: #22c55e; color: white; border: none; border-radius: 50%; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 1rem; margin: 0 !important;">+</button>
            </div>
            <button onclick="substituirItemGarcom(${item.id})" style="background: #e0f2fe; color: #0284c7; border: 1px solid #bae6fd; border-radius: 6px; padding: 5px 10px; cursor: pointer; font-size: 0.8rem; font-weight: 700; display: flex; align-items: center; gap: 4px; margin: 0 !important;" title="Substituir Item por outro">
              <span>🔄</span> Trocar
            </button>
          </div>

          <!-- Lado Direito: Entregar e Excluir -->
          <div style="display: flex; align-items: center; gap: 6px;">
            ${item.status !== 'entregue' && Number(item.id) > 0 ? `<button onclick="entregarItemIndividualGarcom(${item.id})" style="background: #16a34a; color: white; border: none; border-radius: 6px; padding: 6px 14px; cursor: pointer; font-size: 0.82rem; font-weight: bold; margin: 0 !important;" title="Confirmar Entrega na Mesa">Entregar</button>` : ''}
            <button onclick="removerItemLocalGarcom(${item.id})" style="background: #fee2e2; color: #dc2626; border: 1px solid #fecaca; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 0.85rem; margin: 0 !important;" title="Remover Item">🗑️</button>
          </div>
        </div>
      </div>
    `;
  };

  if (pendentes.length > 0) {
    const temProntos = pendentes.some(i => i.status === 'pronto');
    const temPreparoOuProntoFunc = pendentes.some(i => i.status === 'pronto' || isItemParaCozinha(i) || isItemParaChurrasco(i));
    html += isFResumo
      ? `<h4 style="color:#8e44ad; margin-bottom:10px; border-bottom:2px solid #8e44ad; padding-bottom: 4px; font-weight: 800; font-size: 0.9rem;">💼 CONSUMO NO TURNO</h4>`
      : `<h4 style="color:#e74c3c; margin-bottom:10px; border-bottom:2px solid #e74c3c; padding-bottom: 4px; font-weight: 800; font-size: 0.9rem;">⏳ PARA ENTREGAR AGORA</h4>`;
    if (temProntos) {
      html += `<button class="btn-opcoes" onclick="confirmarEntregaProntaGarcom()" style="background-color: #27ae60; color: white; margin: 0 0 10px 0; width: 100%; font-weight: 800; animation: pulsar-verde 1.5s infinite; border: 2px solid #2ecc71;">CONFIRMAR ENTREGA DOS PRONTOS (COZINHA/CHURRASQUEIRO)</button>`;
    }
    html += pendentes.map(renderLinhaItem).join('');
    if (!isFResumo || temPreparoOuProntoFunc) {
      html += `<button class="btn-opcoes" onclick="marcarComoServido(${pedidoAbertoNaMesa.id})" style="background-color: #27ae60; margin: 1rem 0; width: 100%;">ENTREGUEI ESTES ITENS</button>`;
    }
  }

  if (entregues.length > 0) {
    const isMin = (window.secaoEntreguesMinimizada === undefined) ? true : window.secaoEntreguesMinimizada;
    html += `
      <div style="margin: 20px 0 10px 0; border-bottom: 2px solid #27ae60; padding-bottom: 4px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; user-select: none;" onclick="toggleSecaoEntreguesGarcom()">
        <h4 style="color:#27ae60; margin: 0; font-weight: 800; font-size: 0.9rem;">${isFResumo ? `✅ JÁ ENTREGUE (${entregues.length})` : `✅ JÁ ESTÃO NA MESA (${entregues.length})`}</h4>
        <span style="color:#27ae60; font-size: 0.85rem; font-weight: bold;">${isMin ? 'Mostrar ➕' : 'Recolher ➖'}</span>
      </div>
      <div id="secao-entregues-container" style="display: ${isMin ? 'none' : 'block'};">
        ${entregues.map(renderLinhaItem).join('')}
      </div>
    `;
  }

  const lista = document.getElementById('lista-itens-mesa');
  lista.innerHTML = html || '<p style="text-align: center; color: #7f8c8d; padding: 10px;">Nenhum item ativo no pedido.</p>';
  
  // Atualiza subtotal e total no modal
  const cobrarTaxa = (pedidoAbertoNaMesa.cobrar_taxa === undefined || pedidoAbertoNaMesa.cobrar_taxa === null)
    ? true
    : (pedidoAbertoNaMesa.cobrar_taxa == 1 || pedidoAbertoNaMesa.cobrar_taxa === true);

  const subtotal = itensEmEdicaoGarcom.reduce((sum, item) => sum + (item.preco * item.quantidade), 0);
  const taxaServico = cobrarTaxa ? subtotal * 0.10 : 0;
  const acrescimo = parseFloat(pedidoAbertoNaMesa.acrescimo) || 0;
  const desconto = parseFloat(pedidoAbertoNaMesa.desconto) || 0;
  const totalGeral = Math.max(0, subtotal + taxaServico + acrescimo - desconto);

  let htmlAjustesGarcom = '';
  if (acrescimo > 0) htmlAjustesGarcom += `<p style="color: #27ae60; font-size: 0.9rem; margin: 2px 0;">Acréscimo: <strong>+ R$ ${acrescimo.toFixed(2)}</strong></p>`;
  if (desconto > 0) htmlAjustesGarcom += `<p style="color: #e74c3c; font-size: 0.9rem; margin: 2px 0;">Desconto: <strong>- R$ ${desconto.toFixed(2)}</strong></p>`;

  document.getElementById('total-resumo-mesa').innerHTML = `
    <div style="text-align: right; border-top: 2px solid #eee; padding-top: 10px; margin-top: 10px;">
      <p style="color: #7f8c8d; font-size: 0.9rem; margin: 2px 0;">Subtotal: <strong>R$ ${subtotal.toFixed(2)}</strong></p>
      <p style="color: ${cobrarTaxa ? '#3498db' : '#95a5a6'}; font-size: 0.9rem; margin: 2px 0;">Taxa de Serviço (10%): <strong>${cobrarTaxa ? `R$ ${taxaServico.toFixed(2)}` : 'R$ 0,00 (ISENTO)'}</strong></p>
      ${htmlAjustesGarcom}
      <p style="font-size: 1.15rem; margin-top: 6px; color: #2c3e50; border-top: 1px dashed #ddd; padding-top: 5px; font-weight: bold; margin: 4px 0 0 0;">Total Final: <strong>R$ ${totalGeral.toFixed(2)}</strong></p>
    </div>
  `;

  // Alterna entre botões padrão (Voltar / Adicionar Itens) e botões de edição (Salvar / Descartar)
  const temAlteracoes = verificarSeHaAlteracoesGarcom();
  const containerPadrao = document.getElementById('container-acoes-padrao-resumo');
  const containerSalvar = document.getElementById('container-salvar-alteracoes-garcom');

  if (containerPadrao && containerSalvar) {
    if (temAlteracoes) {
      containerPadrao.style.display = 'none';
      containerSalvar.style.display = 'flex';
    } else {
      containerPadrao.style.display = 'flex';
      containerSalvar.style.display = 'none';
    }
  }
}

function toggleSecaoEntreguesGarcom() {
  window.secaoEntreguesMinimizada = !window.secaoEntreguesMinimizada;
  renderizarItensMesaGarcom();
}

function ajustarQtdItemGarcom(itemId, valor) {
  const item = itensEmEdicaoGarcom.find(i => String(i.id) === String(itemId));
  if (!item) return;
  const novaQtd = item.quantidade + valor;
  if (novaQtd <= 0) {
    removerItemLocalGarcom(itemId);
    return;
  }
  const st = String(item.status || 'pendente').toLowerCase();
  if (valor > 0 && (st === 'entregue' || st === 'pronto')) {
    const agoraIso = new Date().toISOString();
    const existPendente = itensEmEdicaoGarcom.find(i =>
      i.menu_id === item.menu_id &&
      String(i.status || 'pendente').toLowerCase() === 'pendente' &&
      (i.observacao || '') === (item.observacao || '')
    );
    if (existPendente) {
      existPendente.quantidade += valor;
      if (!existPendente.created_at) existPendente.created_at = agoraIso;
    } else {
      itensEmEdicaoGarcom.push({
        ...item,
        id: -Date.now(),
        quantidade: valor,
        status: 'pendente',
        created_at: agoraIso
      });
    }
  } else {
    item.quantidade = novaQtd;
    if (valor > 0 && st === 'pendente' && !item.created_at) {
      item.created_at = new Date().toISOString();
    }
  }
  renderizarItensMesaGarcom();
}

function removerItemLocalGarcom(itemId) {
  const itemIdx = itensEmEdicaoGarcom.findIndex(i => String(i.id) === String(itemId));
  if (itemIdx !== -1) {
    const item = itensEmEdicaoGarcom[itemIdx];
    mostrarConfirmacao(`Deseja remover o item '${item.nome}' localmente? (A exclusão só será salva ao clicar em Salvar Alterações)`, "Remover Item").then(confirmed => {
      if (confirmed) {
        itensEmEdicaoGarcom.splice(itemIdx, 1);
        renderizarItensMesaGarcom();
      }
    });
  }
}

let itemIdSendoSubstituido = null;

function substituirItemGarcom(itemId) {
  const itemAtual = itensEmEdicaoGarcom.find(i => String(i.id) === String(itemId));
  if (!itemAtual) return;

  itemIdSendoSubstituido = itemId;
  
  // Fecha o resumo da mesa
  document.getElementById('modal-resumo-mesa').style.display = 'none';
  atualizarBloqueioScroll();
  
  // Abre o cardápio
  abrirCardapio();
  
  // Dispara toast orientando
  mostrarToast(`🔄 Selecione o novo produto no cardápio para substituir '${itemAtual.nome}'`, 'info');
}

function verificarSeHaAlteracoesGarcom() {
  if (itensEmEdicaoGarcom.length !== itensOriginaisGarcom.length) return true;
  for (const item of itensEmEdicaoGarcom) {
    const orig = itensOriginaisGarcom.find(o => String(o.id) === String(item.id));
    if (!orig || orig.menu_id !== item.menu_id || orig.quantidade !== item.quantidade || (orig.status || 'pendente') !== (item.status || 'pendente')) return true;
  }
  return false;
}

function descartarAlteracoesGarcom() {
  itensEmEdicaoGarcom = JSON.parse(JSON.stringify(itensOriginaisGarcom));
  renderizarItensMesaGarcom();
  mostrarToast("Alterações descartadas.", "info", "", 1500);
}

let isSalvandoAlteracoesGarcom = false;
async function salvarAlteracoesGarcom() {
  if (!pedidoAbertoNaMesa || isSalvandoAlteracoesGarcom) return;
  isSalvandoAlteracoesGarcom = true;
  const btnSalvar = document.querySelector("button[onclick='salvarAlteracoesGarcom()']");
  if (btnSalvar) {
    btnSalvar.disabled = true;
    btnSalvar.innerText = "⏳ Salvando...";
    btnSalvar.style.opacity = "0.6";
  }
  showLoading(true, 'Salvando alterações...');
  try {
    const idPedido = pedidoAbertoNaMesa.id;
    ultimoPedidoEditadoPeloGarcom = idPedido;
    if (timerIgnoreEditGarcom) clearTimeout(timerIgnoreEditGarcom);
    timerIgnoreEditGarcom = setTimeout(() => { ultimoPedidoEditadoPeloGarcom = null; }, 5000);

    const res = await fetch(`/api/pedidos/${idPedido}/atualizar-itens`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        itens: (itensEmEdicaoGarcom || [])
          .filter(i => i && Number(i.quantidade) > 0)
          .map(i => ({
            menu_id: i.menu_id,
            quantidade: parseInt(i.quantidade, 10),
            status: i.status,
            observacao: i.observacao || ''
          }))
      })
    });
    showLoading(false);
    if (res.ok) {
      const data = await res.json();
      const det = data.detalhes_edicao ? `\n(${data.detalhes_edicao})` : '';
      
      const containerPadrao = document.getElementById('container-acoes-padrao-resumo');
      const containerSalvar = document.getElementById('container-salvar-alteracoes-garcom');
      if (containerSalvar) containerSalvar.style.display = 'none';
      if (containerPadrao) containerPadrao.style.display = 'flex';

      mostrarToast(`✅ Pedido atualizado com sucesso!${det}`, "success", "Sucesso", 2500);
      verItensDaMesa(true);
    } else {
      const err = await res.json();
      await mostrarAlerta(err.error || "Erro ao salvar alterações.", "Erro", "❌");
    }
  } catch (error) {
    showLoading(false);
    await mostrarAlerta("Erro de rede ao salvar alterações.", "Erro", "❌");
  } finally {
    isSalvandoAlteracoesGarcom = false;
    if (btnSalvar) {
      btnSalvar.disabled = false;
      btnSalvar.innerText = "💾 Salvar Alterações";
      btnSalvar.style.opacity = "1";
    }
  }
}

function fecharResumoMesa() {
  const fechar = () => {
    itensEmEdicaoGarcom = [];
    itensOriginaisGarcom = [];
    const containerPadrao = document.getElementById('container-acoes-padrao-resumo');
    const containerSalvar = document.getElementById('container-salvar-alteracoes-garcom');
    if (containerSalvar) containerSalvar.style.display = 'none';
    if (containerPadrao) containerPadrao.style.display = 'flex';
    document.getElementById('modal-resumo-mesa').style.display = 'none';
    if (mesaAtual) {
      // Sincroniza com os dados mais recentes recebidos do servidor
      const mesaMaisRecente = (mesas && Array.isArray(mesas)) ? (mesas.find(m => m.id == mesaAtual.id) || mesaAtual) : mesaAtual;
      mesaAtual = mesaMaisRecente;
      if (mesaMaisRecente.status === 'livre') {
        voltarParaMesas();
      } else {
        if (mesaMaisRecente.pedido_id) {
          pedidoAbertoNaMesa = { id: mesaMaisRecente.pedido_id, status: mesaMaisRecente.pedido_status };
        } else {
          pedidoAbertoNaMesa = null;
        }
        atualizarVisibilidadeOpcoesMesa(mesaAtual);
        document.getElementById('modal-opcoes').style.display = 'block';
      }
    }
    atualizarBloqueioScroll();
  };

  if (verificarSeHaAlteracoesGarcom()) {
    mostrarConfirmacao("Você possui alterações não salvas. Deseja descartá-las e fechar?", "Descartar Alterações").then(confirmed => {
      if (confirmed) fechar();
    });
  } else {
    fechar();
  }
}

function adicionarItensDiretoDoResumo() {
  const proceed = () => {
    itensEmEdicaoGarcom = [];
    itensOriginaisGarcom = [];
    const containerPadrao = document.getElementById('container-acoes-padrao-resumo');
    const containerSalvar = document.getElementById('container-salvar-alteracoes-garcom');
    if (containerSalvar) containerSalvar.style.display = 'none';
    if (containerPadrao) containerPadrao.style.display = 'flex';
    document.getElementById('modal-resumo-mesa').style.display = 'none';
    fecharOpcoes();
    abrirCardapio();
  };

  if (verificarSeHaAlteracoesGarcom()) {
    mostrarConfirmacao("Você possui alterações não salvas no resumo. Deseja descartá-las e abrir o cardápio?", "Abrir Cardápio").then(confirmed => {
      if (confirmed) proceed();
    });
  } else {
    proceed();
  }
}

async function marcarComoServido(idPedido) {
  try {
    // 1. Usa itens já em memória para resposta instantânea (ou busca com fallback rápido)
    let itens = (itensEmEdicaoGarcom && itensEmEdicaoGarcom.length > 0) ? itensEmEdicaoGarcom : null;
    if (!itens) {
      showLoading(true, 'Verificando itens...');
      const resItens = await fetch(`/api/pedidos/${idPedido}/itens`);
      itens = await resItens.json();
      showLoading(false);
    }

    const emPreparoCozinha = itens.filter(i => i.status === 'pendente' && (isItemParaCozinha(i) || isItemParaChurrasco(i)));
    const prontosOuForaCozinha = itens.filter(i => i.status === 'pronto' || (i.status === 'pendente' && !isItemParaCozinha(i) && !isItemParaChurrasco(i)));

    let resultadoAcao = 'tudo';

    if (emPreparoCozinha.length > 0) {
      const listaHtml = emPreparoCozinha.map(i => `<div style="font-weight: 600; color: #334155; margin-bottom: 2px;">• ${i.quantidade}x ${i.nome}</div>`).join('');

      if (prontosOuForaCozinha.length > 0) {
        // Existem itens em preparo e também bebidas / prontos
        const resSwal = await Swal.fire({
          title: '🚚 Opções de Entrega',
          html: `
            <div style="text-align: left; font-size: 0.9rem;">
              <p style="margin: 0 0 8px 0; color: #475569;">
                Existem <strong>${emPreparoCozinha.length} item(ns)</strong> ainda em preparo (Cozinha/Churrasco):
              </p>
              <div style="background: #fff5f5; border: 1px solid #fed7d7; border-radius: 8px; padding: 8px 12px; max-height: 110px; overflow-y: auto; margin-bottom: 12px;">
                ${listaHtml}
              </div>
              <p style="margin: 0; color: #64748b; font-size: 0.85rem; text-align: center;">
                Escolha uma das ações abaixo:
              </p>
            </div>
          `,
          icon: 'question',
          showCancelButton: true,
          showDenyButton: true,
          confirmButtonText: '⚡ Confirmar Entrega de Tudo',
          confirmButtonColor: '#e67e22',
          denyButtonText: '🚚 Entregar Só Prontos / Bebidas',
          denyButtonColor: '#27ae60',
          cancelButtonText: 'Voltar',
          cancelButtonColor: '#95a5a6'
        });

        if (resSwal.isConfirmed) {
          resultadoAcao = 'tudo';
        } else if (resSwal.isDenied) {
          resultadoAcao = 'parcial';
        } else {
          return;
        }
      } else {
        // SÓ há itens da cozinha/churrasco em preparo (mesmo sem a cozinha marcar como pronto)
        const resSwal = await Swal.fire({
          title: '🍳 Cozinha / Churrasqueiro',
          html: `
            <div style="text-align: left; font-size: 0.9rem;">
              <p style="margin: 0 0 8px 0; color: #475569;">
                Estes itens ainda constam em preparo na Cozinha / Churrasqueiro:
              </p>
              <div style="background: #fff5f5; border: 1px solid #fed7d7; border-radius: 8px; padding: 8px 12px; max-height: 120px; overflow-y: auto; margin-bottom: 12px;">
                ${listaHtml}
              </div>
              <p style="margin: 0; color: #1e293b; font-weight: bold; text-align: center;">
                Confirmar que já foram entregues ao cliente na mesa?
              </p>
            </div>
          `,
          icon: 'question',
          showCancelButton: true,
          confirmButtonText: '⚡ Sim, Confirmar Entrega de Tudo',
          confirmButtonColor: '#27ae60',
          cancelButtonText: 'Cancelar',
          cancelButtonColor: '#95a5a6'
        });

        if (resSwal.isConfirmed) {
          resultadoAcao = 'tudo';
        } else {
          return;
        }
      }
    } else {
      // Se não há itens em preparo (apenas bebidas ou itens já prontos)
      const resSwal = await Swal.fire({
        title: '🚚 Entregar Pedido',
        text: 'Confirmar a entrega de todos os itens deste pedido na mesa?',
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sim, Confirmar Entrega',
        confirmButtonColor: '#27ae60',
        cancelButtonText: 'Cancelar',
        cancelButtonColor: '#95a5a6'
      });
      if (!resSwal.isConfirmed) return;
      resultadoAcao = 'tudo';
    }

    showLoading(true, 'Registrando entrega...');
    const res = await fetch(`/api/pedidos/${idPedido}/marcar-entregue`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        apenasProntos: resultadoAcao === 'parcial',
        forcarEntrega: resultadoAcao === 'tudo'
      })
    });
    showLoading(false);

    if (res.ok) {
      const modalResumo = document.getElementById('modal-resumo-mesa');
      if (modalResumo) modalResumo.style.display = 'none';
      fecharOpcoes();
      atualizarBloqueioScroll();
      if (resultadoAcao === 'parcial') {
        mostrarToast("🚚 Bebidas e itens prontos entregues! Os demais seguem em preparo.", "success", "Entrega Parcial", 3000);
        verItensDaMesa();
      } else {
        mostrarToast("✅ Todos os itens foram entregues com sucesso!", "success", "Sucesso", 2500);
      }
      await carregarMesas();
    } else {
      const err = await res.json().catch(() => ({}));
      await mostrarAlerta(err.mensagem || err.error || "Erro ao registrar entrega.", "Erro", "❌");
    }
  } catch (error) { 
    showLoading(false); 
    await mostrarAlerta("Erro ao atualizar status de entrega.", "Erro", "❌"); 
  }
}

async function confirmarEntregaProntaGarcom() {
  if (!mesaAtual) return;
  if (!pedidoAbertoNaMesa && mesaAtual.pedido_id) {
    pedidoAbertoNaMesa = { id: mesaAtual.pedido_id };
  }
  if (!pedidoAbertoNaMesa) {
    showLoading(true, 'Buscando pedido...');
    try {
      const res = await fetch(`/api/pedidos/mesa/${mesaAtual.id}`);
      pedidoAbertoNaMesa = await res.json();
    } catch (e) {}
    showLoading(false);
  }

  if (!pedidoAbertoNaMesa || !pedidoAbertoNaMesa.id) {
    mostrarToast("Nenhum pedido ativo encontrado para esta mesa.", "warning", "⚠️ AVISO");
    return;
  }

  // Executa o fluxo unificado de confirmação de entrega do pedido
  await marcarComoServido(pedidoAbertoNaMesa.id);
}

async function entregarItemIndividualGarcom(itemId) {
  if (!pedidoAbertoNaMesa || !pedidoAbertoNaMesa.id) return;
  const item = (itensEmEdicaoGarcom || []).find(i => i.id == itemId);
  const nomeItem = item ? `${item.quantidade}x ${item.nome}` : 'este item';

  const resSwal = await Swal.fire({
    title: '🚚 Entregar Item',
    html: `Confirmar a entrega de <strong>${nomeItem}</strong> na mesa?`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Sim, Entregar',
    confirmButtonColor: '#27ae60',
    cancelButtonText: 'Cancelar',
    cancelButtonColor: '#95a5a6'
  });
  if (!resSwal.isConfirmed) return;

  showLoading(true, 'Entregando item...');
  try {
    const res = await fetch(`/api/pedidos/${pedidoAbertoNaMesa.id}/itens/${itemId}/entregar`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' }
    });
    showLoading(false);

    if (res.ok) {
      mostrarToast("Item entregue com sucesso!", "success", "Item Entregue", 2000);
      await verItensDaMesa(true);
      await carregarMesas();
    } else {
      const err = await res.json().catch(() => ({}));
      await mostrarAlerta(err.mensagem || err.error || "Erro ao entregar item.", "Erro", "❌");
    }
  } catch (err) {
    showLoading(false);
    await mostrarAlerta("Erro ao entregar item individual.", "Erro", "❌");
  }
}

function fecharOpcoes() {
  const refs = getGarcomModalRefs();
  if (refs.modalOpcoes) refs.modalOpcoes.style.display = 'none';
  atualizarBloqueioScroll();
}

function abrirCardapioAdicionar() {
  fecharOpcoes();
  abrirCardapio();
}

function abrirCardapio() {
  const menuJaCarregado = Array.isArray(menu) && menu.length > 0;
  if (!menuJaCarregado) {
    showLoading(true, "Carregando Cardápio Digital...");
  }
  try {
    const mesaTxt = document.getElementById('mesa-atual');
    
    // SEGURANÇA: Se mesaAtual for null, tenta recuperar pelo título do modal antes de crashar
    if (!mesaAtual) {
      const modalTitulo = document.getElementById('modal-mesa-titulo');
      if (modalTitulo && modalTitulo.innerText) {
          const num = modalTitulo.innerText.replace(/^(🍽️|🪑|🏪|🧾)?\s*(mesa|balc[aã]o|comanda|func:?)\s*/i, '').split('[')[0].trim();
          mesaAtual = mesas.find(m => String(m.numero).trim() === num || String(m.id).trim() === num);
      }
    }

    if (mesaTxt && mesaAtual) {
      const nomeExib = formatarNomeMesaGarcom(mesaAtual, false);
      mesaTxt.textContent = pedidoAbertoNaMesa ? `${nomeExib} (+ itens)` : nomeExib;
    } else if (mesaTxt) {
      console.warn("⚠️ abrirCardapio chamado sem mesaAtual definida.");
      mesaTxt.textContent = "---";
    }

    // Resetar visual das categorias para "Todas"
    document.querySelectorAll('.categoria').forEach(c => {
      c.classList.toggle('ativa', c.dataset.categoria === 'todas');
    });

    const secMesas = document.getElementById('mesas');
    const secPedido = document.getElementById('pedido');
    if (secMesas) {
      secMesas.classList.add('hidden');
      secMesas.style.display = 'none';
    }
    if (secPedido) {
      secPedido.classList.remove('hidden');
      secPedido.style.display = 'block';
    }
    document.getElementById('btn-header-mesas').style.display = 'flex';
    window.scrollTo({ top: 0, behavior: 'instant' });
    // Esconde o modal do carrinho caso esteja aberto
    const modalCarrinho = document.getElementById('modal-carrinho');
    if (modalCarrinho) {
      modalCarrinho.style.display = 'none';
      atualizarBloqueioScroll(); // Destrava o scroll
    }

    pedidoAtual = [];
    window.pedidoObservacaoGeral = ''; // Reset observação geral
    const elInput = document.getElementById('pedido-busca-input');
    if (elInput) elInput.value = '';
    exibirResumoPedido();
    exibirMenu('todas');
  } finally {
    if (!menuJaCarregado) {
      setTimeout(() => showLoading(false), 150);
    } else {
      showLoading(false);
    }
  }
}

function toggleCarrinho() {
  const modal = document.getElementById('modal-carrinho');
  if (!modal) return;
  
  if (modal.style.display === 'flex') {
    modal.style.display = 'none';
    atualizarBloqueioScroll(); // Destrava o scroll
  } else {
    if (pedidoAtual.length === 0) {
      mostrarAlerta("O carrinho está vazio!", "Aviso", "⚠️");
      return;
    }
    modal.style.display = 'flex';
    atualizarBloqueioScroll(); // Trava o scroll
    exibirResumoPedido();
  }
}

function voltarParaMesas() {
  itemIdSendoSubstituido = null; // Reseta o estado de substituição se desistirem
  if (pedidoAtual.length > 0) {
    mostrarConfirmacao("Você tem itens no carrinho. Deseja realmente voltar e descartar este pedido?", "Aviso", "Sim, descartar", "Não, manter").then(confirm => {
      if (confirm) {
        const secMesas = document.getElementById('mesas');
        const secPedido = document.getElementById('pedido');
        if (secPedido) {
          secPedido.classList.add('hidden');
          secPedido.style.display = 'none';
        }
        if (secMesas) {
          secMesas.classList.remove('hidden');
          secMesas.style.display = 'flex';
        }
        document.getElementById('btn-header-mesas').style.display = 'none';
        document.getElementById('modal-carrinho').style.display = 'none';
        pedidoAtual = [];
        mesaAtual = null;
        pedidoAbertoNaMesa = null;
        atualizarBloqueioScroll(); // Destrava o scroll
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    });
  } else {
    const secMesas = document.getElementById('mesas');
    const secPedido = document.getElementById('pedido');
    if (secPedido) {
      secPedido.classList.add('hidden');
      secPedido.style.display = 'none';
    }
    if (secMesas) {
      secMesas.classList.remove('hidden');
      secMesas.style.display = 'flex';
    }
    document.getElementById('btn-header-mesas').style.display = 'none';
    pedidoAtual = [];
    mesaAtual = null;
    pedidoAbertoNaMesa = null;
    atualizarBloqueioScroll();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

async function finalizarEDesocupar() {
  if (!mesaAtual || !pedidoAbertoNaMesa) return;
  showLoading(true, 'Verificando pedido...');
  try {
    const resItens = await fetch(`/api/pedidos/${pedidoAbertoNaMesa.id}/itens`);
    if (!resItens.ok) {
      showLoading(false);
      const errorText = await resItens.text();
      console.error("Erro do servidor:", errorText);
      return await mostrarAlerta("O servidor demorou para responder (Timeout). Tente novamente em alguns segundos.", "Erro de Conexão", "❌");
    }
    const itens = await resItens.json();
    showLoading(false);
    
    const isFFechar = isMesaFuncionario(mesaAtual);

    // Separa itens por tipo de pendência (Cozinha e Churrasqueiro)
    const emPreparo = itens.filter(i => i.status === 'pendente' && (isItemParaCozinha(i) || isItemParaChurrasco(i)));
    const prontosParaEntrega = itens.filter(i => (i.status === 'pendente' && !isItemParaCozinha(i) && !isItemParaChurrasco(i)) || i.status === 'pronto');

    if (emPreparo.length > 0) {
      const temCoz = emPreparo.some(i => isItemParaCozinha(i));
      const temChur = emPreparo.some(i => isItemParaChurrasco(i));
      const iconeAlerta = (temCoz && temChur) ? '🍳🍢' : (temChur ? '🍢' : '🍳');
      const localAlerta = (temCoz && temChur) ? 'NA COZINHA / CHURRASQUEIRO' : (temChur ? 'NO CHURRASQUEIRO' : 'NA COZINHA');
      const tituloAlerta = isFFechar
        ? 'Atenção: Colaborador com Preparo Ativo'
        : ((temCoz && temChur) ? 'Atenção: Cozinha / Churrasqueiro Ativo' : (temChur ? 'Atenção: Churrasqueiro Ativo' : 'Atenção: Cozinha Ativa'));
      const listaPreparoHtml = emPreparo.map(i => `• ${isItemParaChurrasco(i) ? '🍢' : '🍳'} ${i.quantidade}x ${i.nome}`).join('<br>');

      if (isFFechar) {
        const msgFuncHtml = `
          <div style="text-align: center;">
            <div style="font-size: 2.5rem; margin-bottom: 0.75rem;">${iconeAlerta}</div>
            <p style="font-weight: bold; color: #e67e22; font-size: 1rem; margin-bottom: 8px;">PREPARO EM ANDAMENTO ${localAlerta}</p>
            <p style="color: #2c3e50; margin-bottom: 12px; font-size: 0.9rem;">Este colaborador ainda possui <strong>${emPreparo.length} item(ns)</strong> em preparo. Deseja encerrar e fechar mesmo assim?</p>
            <div style="background: #fff7ed; padding: 10px; border-radius: 8px; border: 1px solid #fed7aa; text-align: left; font-size: 0.9rem;">
              ${listaPreparoHtml}
            </div>
          </div>
        `;
        const okFunc = await mostrarConfirmacao(msgFuncHtml, tituloAlerta, 'Sim, Fechar Mesmo Assim', 'Voltar', '⚠️');
        if (!okFunc) return;
      } else {
        const msgHtml = `
          <div style="text-align: center;">
            <div style="font-size: 3rem; margin-bottom: 1rem;">${iconeAlerta}</div>
            <p style="font-weight: bold; color: #e74c3c; font-size: 1.1rem; margin-bottom: 10px;">PEDIDO EM PREPARO ${localAlerta}!</p>
            <p style="color: #2c3e50; margin-bottom: 15px;">Existem <strong>${emPreparo.length} itens</strong> sendo preparados agora. Você não pode fechar a conta enquanto o preparo não finalizar!</p>
            <div style="background: #fff5f5; padding: 10px; border-radius: 8px; border: 1px solid #feb2b2; text-align: left; font-size: 0.9rem;">
              ${listaPreparoHtml}
            </div>
          </div>
        `;
        return await mostrarAlerta(msgHtml, tituloAlerta, "⚠️");
      }
    }

    if (!isFFechar && prontosParaEntrega.length > 0) {
      // Outras situações de pendência (bebidas ou prontos)
      return await mostrarAlerta(`Existem <strong>${prontosParaEntrega.length} itens</strong> que já estão prontos mas ainda não foram marcados como entregues. Entregue-os primeiro para poder fechar a conta!`, "Itens não Entregues", "⚠️");
    }

    const subtotal = itens.reduce((sum, i) => sum + (i.preco * i.quantidade), 0);
    const cobrarTaxaPed = isFFechar
      ? false
      : ((pedidoAbertoNaMesa && pedidoAbertoNaMesa.cobrar_taxa !== undefined && pedidoAbertoNaMesa.cobrar_taxa !== null)
          ? (pedidoAbertoNaMesa.cobrar_taxa == 1 || pedidoAbertoNaMesa.cobrar_taxa === true)
          : true);
    const totalComTaxa = cobrarTaxaPed ? Math.round(subtotal * 1.10 * 100) / 100 : subtotal;

    const elTotal = document.getElementById('total-fechamento-garcom');
    if (elTotal) elTotal.textContent = `R$ ${totalComTaxa.toFixed(2)}`;
    
    // Zera divisão de conta
    const elPessoas = document.getElementById('divisao-pessoas-garcom');
    if (elPessoas) elPessoas.value = '1';
    
    calcularTrocoGarcom(); // Isso vai gerar os campos iniciais

    // Fecha o modal de opções antes de abrir o de fechamento
    fecharOpcoes();
    
    const modalFechamento = document.getElementById('modal-fechamento-garcom');
    if (modalFechamento) {
      const tituloFechar = document.getElementById('titulo-fechamento-garcom');
      if (tituloFechar && mesaAtual) {
        const isFFechar = !!mesaAtual.is_funcionario || (mesaAtual.tipo === 'funcionario') || /^(func|staff|f-)/i.test(mesaAtual.numero || '');
        const nomeFFechar = isFFechar ? `Funcionário: ${mesaAtual.funcionario_nome || String(mesaAtual.numero || '').replace(/^(func|staff|f-)\s*/i, '').trim() || 'Colaborador'}` : formatarNomeMesaGarcom(mesaAtual, false);
        tituloFechar.textContent = `Fechar ${nomeFFechar}`;
      }
      modalFechamento.style.display = 'flex';
      atualizarBloqueioScroll();
    }

  } catch (error) {
    showLoading(false);
    console.error("Erro no fechamento:", error);
    await mostrarAlerta("Erro ao carregar dados do pedido.", "Erro", "❌");
  }
}

function calcularTrocoGarcom() {
  const elTotal = document.getElementById('total-fechamento-garcom');
  const elPessoas = document.getElementById('divisao-pessoas-garcom');
  const elValorPessoa = document.getElementById('valor-pessoa-garcom');
  const container = document.getElementById('container-pagamentos-dinamicos');

  if (!elTotal || !elPessoas || !container) return;

  const total = parseFloat(elTotal.textContent.replace('R$ ', '').replace(',','.')) || 0;
  const pessoas = parseInt(elPessoas.value) || 1;
  const valorPessoa = total / pessoas;
  if (elValorPessoa) elValorPessoa.textContent = `R$ ${valorPessoa.toFixed(2).replace('.',',')}`;

  // Se o cliente solicitou uma forma específica via Cardápio Digital (e ainda não digitamos nada)
  let fpRaw = pedidoAbertoNaMesa ? (pedidoAbertoNaMesa.forma_pagamento || '') : '';
  let formaDefault = 'Dinheiro';
  if (fpRaw.toLowerCase() === 'pix' || fpRaw.toLowerCase().includes('pix')) formaDefault = 'Pix';
  else if (fpRaw === 'Cartão de Crédito') formaDefault = 'Cartão de Crédito';
  else if (fpRaw === 'Cartão de Débito') formaDefault = 'Cartão de Débito';
  else if (fpRaw.toLowerCase().includes('cart')) formaDefault = 'Cartão';

  // Salva os valores que já estavam preenchidos para não perder ao digitar
  const valoresAtuais = [];
  const formasAtuais = [];
  let isFirstRun = container.children.length === 0;

  for (let i = 0; i < container.children.length; i++) {
    const v = document.getElementById(`valor-recebido-garcom-${i}`);
    const f = document.getElementById(`forma-pagamento-garcom-${i}`);
    valoresAtuais.push(v ? v.value : '');
    formasAtuais.push(f ? f.value : 'Dinheiro');
  }

  let valorPrevDefault = '';
  if (isFirstRun && formaDefault === 'Dinheiro' && fpRaw.includes('Troco para R$')) {
    const match = fpRaw.match(/Troco para R\$ ([\d.]+)/);
    if (match && match[1]) {
      valorPrevDefault = parseFloat(match[1]).toString();
    }
  }

  // Gera os campos dinamicamente
  let html = '';
  for (let i = 0; i < pessoas; i++) {
    let titulo = pessoas === 1 ? 'FORMA DE PAGAMENTO:' : `PAGAMENTO PESSOA ${i + 1}:`;
    let formaPrev = isFirstRun ? formaDefault : (formasAtuais[i] || 'Dinheiro');
    let valorPrev = isFirstRun && i === 0 ? valorPrevDefault : (valoresAtuais[i] || '');
    let displayRecebido = formaPrev === 'Dinheiro' ? 'block' : 'none';

    html += `
      <div style="background: #f8f9fa; padding: 10px; border-radius: 8px; border: 1px solid #dee2e6; margin-bottom: 10px;">
        <label style="display:block; font-size:0.8rem; font-weight:bold; color:#7f8c8d; margin-bottom:5px;">${titulo}</label>
        <select id="forma-pagamento-garcom-${i}" style="width:100%; padding:10px; border-radius:8px; border:1px solid #ddd; font-size:1rem; background: #fff; margin-bottom: 10px;" onchange="alternarCampoTrocoIndex(${i})">
          <option value="Dinheiro" ${formaPrev === 'Dinheiro' ? 'selected' : ''}>💵 Dinheiro</option>
          <option value="Pix" ${formaPrev === 'Pix' ? 'selected' : ''}>📱 Pix</option>
          <option value="Cartão de Crédito" ${formaPrev === 'Cartão de Crédito' ? 'selected' : ''}>💳 Cartão de Crédito</option>
          <option value="Cartão de Débito" ${formaPrev === 'Cartão de Débito' ? 'selected' : ''}>💳 Cartão de Débito</option>
        </select>
        
        <div id="campo-recebido-garcom-${i}" style="display: ${displayRecebido};">
          <label style="display:block; font-size:0.8rem; font-weight:bold; color:#7f8c8d; margin-bottom:5px;">VALOR RECEBIDO (R$):</label>
          <input type="number" id="valor-recebido-garcom-${i}" value="${valorPrev}" placeholder="${valorPessoa.toFixed(2)}" step="0.50" style="width:100%; padding:10px; border-radius:8px; border:1px solid #ddd; font-size:1rem; font-weight:bold; color:#27ae60;" oninput="atualizarTrocoIndex(${i}, ${valorPessoa})">
          <p style="margin: 5px 0 0 0; color: #e67e22; font-weight:bold; font-size: 0.85rem;">Troco: <span id="troco-garcom-${i}">R$ 0,00</span></p>
        </div>
      </div>
    `;
  }
  container.innerHTML = html;

  // Atualiza os trocos de cada um
  for (let i = 0; i < pessoas; i++) {
    atualizarTrocoIndex(i, valorPessoa);
  }
}

function alternarCampoTrocoIndex(index) {
  const elForma = document.getElementById(`forma-pagamento-garcom-${index}`);
  const elCampoRecebido = document.getElementById(`campo-recebido-garcom-${index}`);
  const elRecebido = document.getElementById(`valor-recebido-garcom-${index}`);
  
  if (elForma && elCampoRecebido) {
    elCampoRecebido.style.display = (elForma.value === 'Dinheiro') ? 'block' : 'none';
    if (elForma.value !== 'Dinheiro' && elRecebido) {
       elRecebido.value = ''; // Limpa valor recebido se mudar para cartão/pix
       const elPessoas = document.getElementById('divisao-pessoas-garcom');
       const elTotal = document.getElementById('total-fechamento-garcom');
       if(elTotal && elPessoas) {
         const total = parseFloat(elTotal.textContent.replace('R$ ', '').replace(',','.')) || 0;
         const pessoas = parseInt(elPessoas.value) || 1;
         atualizarTrocoIndex(index, total/pessoas);
       }
    }
  }
}

function atualizarTrocoIndex(index, valorPessoa) {
  const elRecebido = document.getElementById(`valor-recebido-garcom-${index}`);
  const elTroco = document.getElementById(`troco-garcom-${index}`);
  const elForma = document.getElementById(`forma-pagamento-garcom-${index}`);
  
  if (elRecebido && elTroco && elForma) {
    const recebido = parseFloat(elRecebido.value) || 0;
    // Só calcula troco se for dinheiro
    const troco = (elForma.value === 'Dinheiro' && recebido > valorPessoa) ? recebido - valorPessoa : 0;
    elTroco.textContent = `R$ ${troco.toFixed(2).replace('.',',')}`;
  }
}

function cancelarFechamentoGarcom() {
  const modalFechamento = document.getElementById('modal-fechamento-garcom');
  if (modalFechamento) modalFechamento.style.display = 'none';
  
  const modalOpcoes = document.getElementById('modal-opcoes');
  if (modalOpcoes) {
    modalOpcoes.style.display = 'block';
    atualizarBloqueioScroll();
  }
}

let isSolicitandoFechamentoGarcom = false;
async function confirmarSolicitacaoFechamento() {
  if (isSolicitandoFechamentoGarcom) return;
  
  isSolicitandoFechamentoGarcom = true;
  const elTotal = document.getElementById('total-fechamento-garcom');
  const elPessoas = document.getElementById('divisao-pessoas-garcom');

  if (!elTotal || !elPessoas) return;

  const total = parseFloat(elTotal.textContent.replace('R$ ', '').replace(',','.')) || 0;
  const num_pessoas = parseInt(elPessoas.value) || 1;
  const valor_por_pessoa = total / num_pessoas;

  const pagamentosDetalhados = [];
  let recebidoMenorQueTotal = false;

  for (let i = 0; i < num_pessoas; i++) {
    const elForma = document.getElementById(`forma-pagamento-garcom-${i}`);
    const elRecebido = document.getElementById(`valor-recebido-garcom-${i}`);
    
    if (elForma) {
      const forma = elForma.value;
      const recebido = elRecebido ? (parseFloat(elRecebido.value) || 0) : 0;
      const troco = (forma === 'Dinheiro' && recebido > valor_por_pessoa) ? recebido - valor_por_pessoa : 0;

      pagamentosDetalhados.push({
        forma_pagamento: forma,
        valor: valor_por_pessoa,
        recebido: forma === 'Dinheiro' && recebido > 0 ? recebido : valor_por_pessoa,
        troco: troco
      });

      if (forma === 'Dinheiro' && recebido < valor_por_pessoa && recebido > 0) {
        recebidoMenorQueTotal = true;
      }
    }
  }

  if (recebidoMenorQueTotal) {
    if (!await mostrarConfirmacao("O valor recebido de uma ou mais pessoas em Dinheiro é menor que a sua parte. Deseja continuar mesmo assim?", "Aviso", "Confirmar", "Cancelar", "⚠️")) return;
  }

  try {
    showLoading(true, "Registrando fechamento...");
    const forma_pagamento_principal = pagamentosDetalhados.length > 0 ? pagamentosDetalhados[0].forma_pagamento : 'Dinheiro';

    const res = await fetch(`/api/pedidos/${pedidoAbertoNaMesa.id}/solicitar-fechamento`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        mesa_id: mesaAtual.id,
        forma_pagamento: forma_pagamento_principal,
        valor_recebido: pagamentosDetalhados.reduce((sum, p) => sum + p.recebido, 0),
        troco: pagamentosDetalhados.reduce((sum, p) => sum + p.troco, 0),
        total: total,
        num_pessoas: num_pessoas,
        valor_por_pessoa: valor_por_pessoa,
        pagamentos_detalhados: pagamentosDetalhados
      })
    });

    if (res.ok) {
      const modalFechamento = document.getElementById('modal-fechamento-garcom');
      if (modalFechamento) {
        modalFechamento.style.display = 'none';
        atualizarBloqueioScroll();
      }
      
      showLoading(false);
      mostrarToast("✅ Solicitação de fechamento enviada ao caixa!", "success", "Sucesso", 2500);
      carregarMesas();
    } else {
      throw new Error("Falha na solicitação");
    }
  } catch (error) {
    showLoading(false);
    await mostrarAlerta("Erro ao enviar solicitação.", "Erro", "❌");
  } finally {
    isSolicitandoFechamentoGarcom = false;
  }
}

function obterCategoriaGarcomAtiva() {
  const elAtivo = document.querySelector('.categoria.ativa');
  return elAtivo ? elAtivo.dataset.categoria : 'todas';
}

function filtrarProdutosGarcom() {
  const queryText = (document.getElementById('pedido-busca-input')?.value || '').trim().toLowerCase();
  const categoria = obterCategoriaGarcomAtiva();
  exibirMenu(categoria, queryText);
}

async function exibirMenu(categoria, queryTexto = '') {
  const grid = document.getElementById('menu-grid');
  if (!grid) return;
  
  if (!categoria) {
    const elAtivo = document.querySelector('.categoria.ativa');
    categoria = elAtivo ? elAtivo.dataset.categoria : 'todas';
  }

  const cartSig = (pedidoAtual || []).map(p => `${p.menu_id}:${p.quantidade}`).join(',');
  const renderSig = `${categoria}|${queryTexto}|${_menuVersionSeq}|${cartSig}`;
  if (renderSig === _lastMenuGridSignature && grid.children.length > 0) {
    return;
  }
  _lastMenuGridSignature = renderSig;

  let itens = menu;
  if (queryTexto) {
    itens = menu.filter(item => item.nome.trim().toLowerCase().includes(queryTexto));
  } else if (categoria !== 'todas') {
    itens = menu.filter(item => item.categoria === categoria);
  }
  
  // Agrupa os itens por categoria para exibir os títulos
  const grupos = itens.reduce((acc, i) => {
    const n = (i.categoria || 'Sem Categoria').trim().toUpperCase();
    if(!acc[n]) acc[n]=[];
    acc[n].push(i);
    return acc;
  }, {});

  const catOrder = [...new Set(itens.map(i => (i.categoria || 'Sem Categoria').trim().toUpperCase()))];
  let html = '';
  catOrder.forEach(catName => {
    // Adiciona o título da categoria (ocupa a largura toda do grid)
    html += `<div class="section-title-garcom">${catName}</div>`;

    html += (grupos[catName] || []).map(item => {
      const itemNoPedido = pedidoAtual.find(p => p.menu_id === item.id);
      const qtdNoCarrinho = itemNoPedido ? itemNoPedido.quantidade : 0;

      // Lógica de estoque: subtrai o que já está no carrinho local para mostrar o real disponível
      const estoqueBase = (item.estoque !== null && item.estoque !== undefined) ? parseInt(item.estoque) : -1;
      const temEstoqueDefinido = estoqueBase !== -1;
      const estoqueExibido = temEstoqueDefinido ? (estoqueBase - qtdNoCarrinho) : -1;
      
      const esgotado = temEstoqueDefinido && estoqueExibido <= 0;
      const emPromocao = item.em_promocao === 1 || item.em_promocao === true;

      return `
        <div class="item-menu ${esgotado ? 'esgotado' : ''} ${emPromocao ? 'com-promo' : ''}" data-id="${item.id}" style="position: relative; ${esgotado ? 'opacity: 0.6; filter: grayscale(1);' : ''}">
          <!-- Badge de Quantidade (TOPO ESQUERDO) -->
          ${qtdNoCarrinho > 0 ? `<div class="badge-qtd" style="position: absolute; top: 5px; left: 5px; right: auto;">${qtdNoCarrinho}</div>` : ''}
          
          <!-- Container de Info (TOPO DIREITO) -->
          <div style="position: absolute; top: 6px; right: 6px; z-index: 10; display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
            <!-- Preço -->
            <div style="background: #27ae60; color: white; padding: 4px 8px; border-radius: 6px; font-weight: 900; font-size: 1.0rem; box-shadow: 0 2px 4px rgba(0,0,0,0.2); display: flex; flex-direction: column; align-items: flex-end;">
              ${item.preco_original ? `<span style="text-decoration: line-through; opacity: 0.7; font-size: 0.7rem; line-height: 1;">R$ ${item.preco_original.toFixed(2)}</span>` : ''}
              <span>R$ ${item.preco.toFixed(2)}</span>
            </div>          
            <!-- Info de ESTOQUE (Mostra o que resta tirando o carrinho) -->
            <div style="background: ${esgotado ? '#e74c3c' : '#3498db'}; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 0.8rem; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">
              ${temEstoqueDefinido ? `<span>📦</span> ${estoqueExibido}` : '<span>♾️</span> Ilimitado'}
            </div>

            <!-- PROMOÇÃO -->
            ${emPromocao ? '<div class="promo-badge">PROMOÇÃO</div>' : ''}
            
            <!-- COZINHA / CHURRASCO -->
            ${isItemParaCozinha(item) ? '<div style="background: #3498db; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 0.75rem; box-shadow: 0 2px 4px rgba(0,0,0,0.2); margin-top: 2px;">🍳 COZINHA</div>' : ''}
            ${isItemParaChurrasco(item) ? '<div style="background: #e67e22; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 0.75rem; box-shadow: 0 2px 4px rgba(0,0,0,0.2); margin-top: 2px;">🍢 CHURRASCO</div>' : ''}
          </div>

          <img src="${item.imagem}" alt="${item.nome}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='https://placehold.co/150x120?text=${item.nome[0]}'">
          <h3 style="font-size: 0.95rem !important; padding: 0.6rem 0.6rem 0.9rem 0.6rem; margin: 0; color: #2c3e50; font-weight: bold; white-space: normal; line-height: 1.2;">${item.nome}</h3>
        </div>
      `;
    }).join('');
  });

  grid.innerHTML = html;

  document.querySelectorAll('.item-menu').forEach(itemEl => {
    itemEl.addEventListener('click', async () => {
      const menuItem = menu.find(m => m.id == itemEl.dataset.id);
      
      if (itemIdSendoSubstituido !== null) {
        const itemAtual = itensEmEdicaoGarcom.find(i => String(i.id) === String(itemIdSendoSubstituido));
        if (itemAtual) {
          itemAtual.menu_id = menuItem.id;
          itemAtual.nome = menuItem.nome;
          itemAtual.preco = menuItem.preco;
          itemAtual.imagem = menuItem.imagem || '';
          itemAtual.categoria = menuItem.categoria || '';
          itemAtual.enviar_cozinha = menuItem.enviar_cozinha;
          itemAtual.enviar_churrasco = menuItem.enviar_churrasco;
          itemAtual.status = 'pendente';
          itemAtual.created_at = new Date().toISOString();
        }
        itemIdSendoSubstituido = null;
        
        // Volta para a visualização de mesas (escondendo o cardápio)
        const secMesas = document.getElementById('mesas');
        const secPedido = document.getElementById('pedido');
        if (secPedido) {
          secPedido.classList.add('hidden');
          secPedido.style.display = 'none';
        }
        if (secMesas) {
          secMesas.classList.remove('hidden');
          secMesas.style.display = 'flex';
        }
        document.getElementById('btn-header-mesas').style.display = 'none';
        window.scrollTo({ top: 0, behavior: 'instant' });

        // Abre de novo o modal de resumo da mesa com os dados atualizados!
        renderizarItensMesaGarcom();
        document.getElementById('modal-resumo-mesa').style.display = 'block';
        atualizarBloqueioScroll();
        
        mostrarToast(`🔄 Item substituído por '${menuItem.nome}'! Lembre-se de salvar as alterações.`, 'success');
        return;
      }
      
      const itemNoPedido = pedidoAtual.find(p => p.menu_id === menuItem.id);
      const qtdNoCarrinho = itemNoPedido ? itemNoPedido.quantidade : 0;
      const estoqueDisponivel = (menuItem.estoque !== -1) ? (menuItem.estoque - qtdNoCarrinho) : 999;

      if (menuItem.estoque !== -1 && estoqueDisponivel <= 0) {
        return await mostrarAlerta("Este item está esgotado ou você já pegou todo o estoque disponível!", "Estoque", "📦");
      }
      
      adicionarItemPedido(menuItem);
      exibirMenu(categoria);
    });
  });
}

async function adicionarItemPedido(item) {
  const existing = pedidoAtual.find(p => p.menu_id === item.id);
  const quantidadeNoCarrinho = existing ? existing.quantidade : 0;

  // Verifica se tem estoque para adicionar mais um (se não for ilimitado)
  if (item.estoque !== -1 && (quantidadeNoCarrinho + 1) > item.estoque) {
    return await mostrarAlerta(`Estoque insuficiente! Você já adicionou o limite de ${item.estoque} unidades.`, "Estoque", "📦");
  }

  if (existing) existing.quantidade++;
  else pedidoAtual.push({ menu_id: item.id, nome: item.nome, preco: item.preco, quantidade: 1, observacao: '', imagem: item.imagem });
  exibirResumoPedido();
}

function exibirResumoPedido() {
  const container = document.getElementById('itens-pedido');
  if (!container) return;

  // Atualiza o Badge do Carrinho
  const badge = document.getElementById('carrinho-badge');
  const totalItens = pedidoAtual.reduce((sum, item) => sum + item.quantidade, 0);
  if (badge) {
    badge.textContent = totalItens;
    // Opcional: animação se o carrinho ganhar itens
    badge.style.transform = 'scale(1.2)';
    setTimeout(() => badge.style.transform = 'scale(1)', 200);
  }

  // Verifica se há pelo menos um item que vai para a cozinha ou churrasqueiro
  const temItemCozinha = pedidoAtual.some(itemNoPedido => {
    const itemInfo = menu.find(m => m.id === itemNoPedido.menu_id);
    return itemInfo && (isItemParaCozinha(itemInfo) || isItemParaChurrasco(itemInfo));
  });

  container.innerHTML = pedidoAtual.map((item, index) => `
    <div class="item-pedido">
      <div class="item-pedido-info">
        <div style="width: 50px; height: 50px; flex-shrink: 0; margin-right: 12px; border-radius: 8px; overflow: hidden; background: #eee;">
          <img src="${item.imagem}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='https://placehold.co/100x100?text=🍽️'" style="width: 100%; height: 100%; object-fit: cover;">
        </div>
        <div style="flex-grow: 1; padding-right: 10px;">
          <p><strong>${item.nome}</strong></p>
        </div>
        <div class="controle-qtd-container">
          <div class="seletor-qtd">
            <button class="btn-qtd" onclick="alterarQuantidadeItem(${index}, -1)">-</button>
            <span class="valor-qtd">${item.quantidade}</span>
            <button class="btn-qtd" onclick="alterarQuantidadeItem(${index}, 1)">+</button>
          </div>
          <p class="subtotal-item">R$ ${(item.preco * item.quantidade).toFixed(2)}</p>
        </div>
      </div>
      
      <div class="obs-container">
        <span class="obs-icon">📝</span>
        <input type="text" 
               class="obs-input" 
               placeholder="Alguma observação? (ex: sem cebola)" 
               maxlength="150"
               value="${item.observacao}" 
               oninput="pedidoAtual[${index}].observacao = this.value">
      </div>
      
      <button class="btn-remover-item" style="margin-top:12px; width:100% !important; background:#dfe6e9 !important; color:#636e72 !important;" onclick="removerItemPedido(${index})">Remover este item</button>
    </div>
  `).join('');
  const total = pedidoAtual.reduce((sum, item) => sum + (item.preco * item.quantidade), 0);
  document.getElementById('total-pedido').textContent = `Total: R$ ${total.toFixed(2)}`;

  // Campo de Observação Geral do Pedido (Só aparece se houver item para a cozinha)
  let containerObs = document.getElementById('container-obs-geral');
  if (temItemCozinha) {
    if (!containerObs) {
      const totalEl = document.getElementById('total-pedido');
      const obsHtml = `
        <div id="container-obs-geral" style="margin-top:15px; background:#fdf9f3; padding:12px; border-radius:10px; border:1px solid #f3e5ab;">
          <label style="display:block; font-size:0.9rem; font-weight:bold; color:#d35400; margin-bottom:6px;">📝 Observação p/ Cozinha/Churrasco (Geral):</label>
          <textarea id="obs-geral-pedido" 
                    placeholder="Ex: Capricha no tempero, cliente com pressa..." 
                    style="width:100%; border:1px solid #f3e5ab; border-radius:8px; padding:10px; font-size:0.95rem; font-family:inherit; min-height:60px; resize:none;"
                    oninput="window.pedidoObservacaoGeral = this.value"></textarea>
        </div>
      `;
      totalEl.insertAdjacentHTML('afterend', obsHtml);
      containerObs = document.getElementById('container-obs-geral');
    }
    const textareaObs = document.getElementById('obs-geral-pedido');
    if (textareaObs) {
      textareaObs.value = window.pedidoObservacaoGeral || '';
    }
  } else if (containerObs) {
    containerObs.remove();
  }

  // Se o carrinho ficar vazio, fecha o modal automaticamente
  if (totalItens === 0) {
    const modal = document.getElementById('modal-carrinho');
    if (modal) {
      modal.style.display = 'none';
      atualizarBloqueioScroll(); // Destrava o scroll
    }
  }
}

async function alterarQuantidadeItem(index, delta) {
  const itemNoPedido = pedidoAtual[index];
  const itemNoMenu = menu.find(m => m.id === itemNoPedido.menu_id);

  if (delta > 0 && itemNoMenu && itemNoMenu.estoque !== -1) {
    if (itemNoPedido.quantidade + delta > itemNoMenu.estoque) {
      return await mostrarAlerta(`Estoque insuficiente! Restam apenas ${itemNoMenu.estoque} unidades.`, "Estoque", "📦");
    }
  }

  const novoValor = itemNoPedido.quantidade + delta;
  if (novoValor > 0) {
    itemNoPedido.quantidade = novoValor;
    exibirResumoPedido();
    const catEl = document.querySelector('.categoria.ativa');
    const catAtiva = (catEl && catEl.dataset) ? catEl.dataset.categoria : (categoriaAtual || 'todas');
    exibirMenu(catAtiva);
  } else removerItemPedido(index);
}

function removerItemPedido(index) {
  pedidoAtual.splice(index, 1);
  exibirResumoPedido();
  const catAtivaElement = document.querySelector('.categoria.ativa');
  const catAtiva = catAtivaElement ? catAtivaElement.dataset.categoria : 'todas';
  exibirMenu(catAtiva);
}

async function enviarPedido() {
  if (pedidoAtual.length === 0) return await mostrarAlerta('Adicione pelo menos um item', "Aviso", "⚠️");
  
  const btnEnviar = document.getElementById('enviar-pedido');
  const originalTexto = btnEnviar.innerText;
  
  try {
    showLoading(true, pedidoAbertoNaMesa ? "Adicionando itens..." : "Enviando pedido...");
    // Desabilita o botão para evitar duplicidade
    btnEnviar.disabled = true;
    btnEnviar.innerText = "Enviando...";
    btnEnviar.style.opacity = "0.5";
    btnEnviar.style.cursor = "not-allowed";

    const mesa_id = mesaAtual ? mesaAtual.id : null;
    let url = '/api/pedidos';
    let method = 'POST';

    if (pedidoAbertoNaMesa) {
       url = `/api/pedidos/${pedidoAbertoNaMesa.id}/adicionar`;
       method = 'PUT';
    }
    
    // Identificação do Garçom
    let idGarcom = 'garcom-desconhecido';
    if (garcomLogado) {
      idGarcom = garcomLogado.usuario || garcomLogado.id || garcomLogado.nome || 'garcom-sem-id';
    }
    
    console.log(`🚀 ENVIANDO PEDIDO: Mesa ${mesa_id}, Garçom: ${idGarcom}`, garcomLogado);

    const res = await fetch(url, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        mesa_id: mesa_id, 
        garcom_id: idGarcom, 
        itens: pedidoAtual,
        observacao: window.pedidoObservacaoGeral || ''
      })
    });
    
    if (res.ok) {
      showLoading(false);
      const isAdicao = !!pedidoAbertoNaMesa;
      pedidoAtual = [];
      pedidoAbertoNaMesa = null;
      mesaAtual = null; // Limpa mesa atual
      
      // Fecha o modal do carrinho
      const modalCarrinho = document.getElementById('modal-carrinho');
      if (modalCarrinho) {
        modalCarrinho.style.display = 'none';
        atualizarBloqueioScroll(); // Destrava o scroll
      }

      const secMesas = document.getElementById('mesas');
      const secPedido = document.getElementById('pedido');
      if (secPedido) {
        secPedido.classList.add('hidden');
        secPedido.style.display = 'none';
      }
      if (secMesas) {
        secMesas.classList.remove('hidden');
        secMesas.style.display = 'flex';
      }
      document.getElementById('btn-header-mesas').style.display = 'none';
      window.scrollTo({ top: 0, behavior: 'instant' });
      mostrarToast(isAdicao ? '✅ Itens adicionados com sucesso!' : '✅ Pedido enviado com sucesso!', "success", "Sucesso", 2500);
      carregarMesas();
    } else {
      showLoading(false);
      const errorData = await res.json();
      const msg = errorData.error || 'Erro ao enviar pedido';
      if (msg.includes("⚠️")) {
        await mostrarAlerta(msg, "Aviso", "⚠️");
      } else {
        await mostrarAlerta(msg, "Erro", "❌");
      }
    }
  } catch (error) { 
    showLoading(false);
    console.error("Erro ao enviar pedido:", error);
    await mostrarAlerta('Erro de conexão com o servidor', "Erro", "❌"); 
  } finally {
    // Reabilita o botão em caso de erro ou ao finalizar
    btnEnviar.disabled = false;
    btnEnviar.innerText = originalTexto;
    btnEnviar.style.opacity = "1";
    btnEnviar.style.cursor = "pointer";
  }
}

async function gerarCodigoAcesso() {
  if (!mesaAtual) return;
  try {
    showLoading(true, "Gerando código...");
    const res = await fetch('/api/acesso/gerar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mesa_id: mesaAtual.id })
    });
    const data = await res.json();
    if (data.success) {
      fecharOpcoes();
      showLoading(false);
      await mostrarAlerta(`CÓDIGO DE ACESSO: ${data.codigo}\n\nInforme este código ao cliente para liberar o cardápio digital em ${formatarNomeMesaGarcom(mesaAtual, false)}.`, "Código Gerado", "🔑", data.codigo);
    } else {
      showLoading(false);
      await mostrarAlerta("Erro ao gerar código.", "Erro", "❌");
    }
  } catch (error) {
    showLoading(false);
    await mostrarAlerta("Erro de conexão.", "Erro", "❌");
  }
}

async function cancelarCodigoAcesso() {
  if (!mesaAtual) return;
  
  const confirm = await mostrarConfirmacao(`Deseja realmente CANCELAR o acesso digital de ${formatarNomeMesaGarcom(mesaAtual, false)}? O cliente será deslogado e o local ficará livre.`, "Confirmar Cancelamento", "Confirmar", "Cancelar", "❓");
  if (!confirm) return;

  try {
    showLoading(true, "Cancelando acesso...");
    const res = await fetch('/api/acesso/cancelar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mesa_id: mesaAtual.id })
    });
    const data = await res.json();
    if (data.success) {
      fecharOpcoes();
      showLoading(false);
      await mostrarAlerta("Acesso cancelado e mesa liberada com sucesso.", "Cancelado", "❌");
    } else {
      showLoading(false);
      await mostrarAlerta("Erro ao cancelar acesso.", "Erro", "❌");
    }
  } catch (error) {
    showLoading(false);
    await mostrarAlerta("Erro de conexão.", "Erro", "❌");
  }
}

function configurarEventos() {
  const btnEnviar = document.getElementById('enviar-pedido');
  if (btnEnviar && !btnEnviar._hasListener) {
    btnEnviar._hasListener = true;
    btnEnviar.addEventListener('click', enviarPedido);
  }
  const btnVoltar = document.getElementById('voltar-mesas');
  if (btnVoltar && !btnVoltar._hasListener) {
    btnVoltar._hasListener = true;
    btnVoltar.addEventListener('click', voltarParaMesas);
  }
  configurarGestoDeslizarMesas();
  const categorias = ['todas', ...new Set(menu.map(item => item.categoria))];
  const container = document.getElementById('categorias');
  if (container) {
    container.innerHTML = categorias.map(cat => `<div class="categoria ${cat === categoriaAtual ? 'ativa' : ''}" data-categoria="${cat}">${cat === 'todas' ? 'Todos' : cat}</div>`).join('');
    
    // Habilitar scroll horizontal com a roda do mouse
    container.addEventListener('wheel', (evt) => {
        evt.preventDefault();
        container.scrollLeft += evt.deltaY;
    });

    document.querySelectorAll('.categoria').forEach(cat => {
      cat.addEventListener('click', () => {
        categoriaAtual = cat.dataset.categoria;
        sessionStorage.setItem('garcom_categoria_atual', categoriaAtual);
        document.querySelectorAll('.categoria').forEach(c => c.classList.remove('ativa'));
        cat.classList.add('ativa');
        const queryText = (document.getElementById('pedido-busca-input')?.value || '').trim().toLowerCase();
        exibirMenu(categoriaAtual, queryText);
      });
    });
  }
}

function verQRCodeMesa() {
  if (!mesaAtual) return;
  // URL absoluta para o cardápio da mesa específica
  // Corrigido: Removido /frontend/ pois a pasta frontend já é a raiz do servidor estático
  const urlMesa = window.location.origin + '/cardapio/index.html?mesa=' + mesaAtual.id;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(urlMesa)}`;
  
  const html = `
    <div style="text-align: center; padding: 10px;">
      <p style="margin-bottom: 15px; font-weight: bold; color: #2c3e50; font-size: 1.2rem;">Acesso Digital - ${formatarNomeMesaGarcom(mesaAtual)}</p>
      <div style="background: white; padding: 15px; border-radius: 15px; display: inline-block; box-shadow: 0 4px 15px rgba(0,0,0,0.1); margin-bottom: 15px;">
        <img src="${qrUrl}" style="width: 220px; height: 220px; display: block;">
      </div>
      <p style="font-size: 0.8rem; color: #7f8c8d; margin-bottom: 15px; word-break: break-all; background: #f8f9fa; padding: 8px; border-radius: 5px;">${urlMesa}</p>
      <div style="display: flex; gap: 10px; justify-content: center;">
        <button onclick="window.open('${qrUrl}', '_blank')" style="background: #3498db; color: white; border: none; padding: 12px 20px; border-radius: 8px; font-weight: bold; cursor: pointer; width: 100%;">Baixar QR Code</button>
      </div>
    </div>
  `;
  
  fecharOpcoes();
  mostrarAlerta(html, "QR CODE DA MESA", "📱");
}


// --- SINO DE NOTIFICA��ES ---
let historicoNotificacoes = [];

function adicionarNotificacaoPainel(mensagem, titulo, tipo) {
  historicoNotificacoes.unshift({
    id: Date.now(),
    mensagem: mensagem,
    titulo: titulo || 'Notificação',
    tipo: tipo,
    hora: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  });
  if (historicoNotificacoes.length > 50) historicoNotificacoes.pop(); // Limita a 50 itens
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
    if (notif.tipo === 'error' || notif.tipo === 'erro') corBorda = '#e74c3c';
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



// --- FECHAR PAINEL AO CLICAR FORA ---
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

// ─── CONFIGURAÇÃO DE TOASTS DINÂMICOS ───────────────────────────────────────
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
  if (garcomPausado) return false;
  const c = typeof _toastTemplates !== 'undefined' ? _toastTemplates.find(x => x.evento === evento) : null;
  return c ? c.som !== false : true;
}

function dispararToastSistema(evento, dados = {}, fallbackText = '', fallbackTipo = 'success') {
  if (garcomPausado) {
    console.log(`⏸️ [Toast Alertas Garçom] Evento [${evento}] suprimido: garçom fora da fila (em pausa).`);
    return false;
  }
  const config = _toastTemplates.find(x => x.evento === evento);
  const ativo = config ? config.ativo : true;
  if (!ativo) {
    console.log(`💬 [Toast Alertas] Evento [${evento}] está desativado pelo administrador.`);
    return;
  }
  
  const template = config ? config.texto : fallbackText;
  if (!template) return;
  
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
    .replace(/{mensagem}/g, msgVal);
    
  const tipo = config ? (config.tipo === 'erro' ? 'error' : (config.tipo === 'sucesso' ? 'success' : 'info')) : fallbackTipo;
  mostrarToast(msgFinal, tipo);
}

