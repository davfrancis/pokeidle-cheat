// ==UserScript==
// @name         Pokéidle.io — AutoCatch / Idle Cheat
// @namespace    https://pokeidle.io/
// @version      1.0.0
// @description  Auto-catch grátis (recurso VIP), auto-retorno pra hunt, auto-revive/poção, auto-venda e estatísticas. Tudo no cliente, sem enviar dados pra fora.
// @author       você
// @match        https://pokeidle.io/app*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
  ─────────────────────────────────────────────────────────────────────────────
  Como funciona
  ─────────────────────────────────────────────────────────────────────────────
  O jogo é autoritativo no servidor: XP, ouro, drop e chance de captura são
  decididos lá. O que dá pra automatizar no cliente é a MIRA e o CLIQUE.

  Este script lê o WebSocket do próprio jogo (só leitura) e, quando um selvagem
  cai no chão, manda o mesmo pacote que o botão de arremessar mandaria
  (`ball.throw`). É exatamente o auto-catch que o jogo vende pra VIP, só que
  rodando de graça aqui.

  Nada é enviado pra servidor de terceiros. Configuração fica no localStorage.
  ─────────────────────────────────────────────────────────────────────────────
*/

(function () {
  'use strict';

  // Instância dona do HUD: a nova assume o token e a antiga se desliga no próximo
  // tick. Sem isso, reinjetar deixava dois laços arremessando e queimando bola dobrado.
  const MEU_TOKEN = Math.random().toString(36).slice(2);
  window.__POKEIDLE_TOKEN__ = MEU_TOKEN;
  window.__POKEIDLE_CHEAT__ = true;
  const INTERVALOS = [];
  const vivoAinda = () => window.__POKEIDLE_TOKEN__ === MEU_TOKEN;
  function pararTudo() {
    for (const i of INTERVALOS) clearInterval(i);
    INTERVALOS.length = 0;
  }
  const aCada = (fn, ms) => INTERVALOS.push(setInterval(fn, ms));

  // ───────────────────────────────────────────────────────────────────────────
  // Configuração persistida
  // ───────────────────────────────────────────────────────────────────────────
  const CFG_KEY = 'pokeidle-cheat:cfg:v1';
  const POS_KEY = 'pokeidle-cheat:pos:v1';
  const CORPO_VALIDADE_MS = 30_000;

  const PADRAO = {
    ligado: true,
    intervalo: 450,
    retry: 1_100,
    reserva: 5,
    melhorBola: true,
    bolaId: 1,
    modoBola: 'economica',   // economica | maxima | manual
    autoComprar: true,
    comprarAte: 40,
    ouroMinimo: 50,
    shinyPrimeiro: true,
    soShiny: false,
    respeitarTeto: true,
    capturaAgressiva: true,
    nivelMin: 0,
    huntPorOuro: false,
    autoSucata: false,
    autoRetorno: true,
    retornoApos: 7_000,
    autoBike: true,
    // Gems são a única moeda que compra bike. Só entra bicho Nv50+ nota ≥ 3,5
    // (o piso que o servidor aceita), pelo menor preço em gemas.
    autoGemas: false,
    notaVenda: 3.6,
    precoGema: 5,
    bikeMaxGema: 1200,
    autoHunt: false,
    huntAlvo: '',
    autoCentro: true,
    autoPasse: true,
    autoPrey: true,
    autoBoss: false,
    bossDireto: true,
    bossKey: '',
    autoRevenda: false,
    // Vende sobra de pedra no piso real da vitrine (não na média histórica da mochila).
    autoPedras: true,
    // auto = ouro quando o piso paga ≥3.000, senão gemas. orb = tudo em gemas (meta RMT).
    pedrasMoeda: 'auto',
    // Valor esperado de cada pedra dropada, em ouro. Entra na conta da hunt:
    // estágio 3 dropa 50%, estágio 1 só 20% (CHANCE_PEDRA_POR_ESTAGIO).
    pedraValor: 10000,
    // Fila de PvP Ranqueado: PR mensal paga gemas (metade da comissão do mercado).
    autoPvp: true,
    // Leaf Stone: piso de venda 80.000, média 102.832. O lucro só existe comprando
    // abaixo do piso (oferta recém-liberada), então o teto de compra é 60.000.
    revendaItem: 76,
    revendaMax: 60000,
    revendaVenda: 79000,
    hpMinimo: 0.35,
    autoPocao: true,
    autoRevive: true,
    autoVenda: false,
    farmAgressivo: false,
    trajetoria: false,
    prefereTipo: true,
    capturaPrimeiro: true,
    autoOferenda: true,
    protegerNota: 6,
    manterReserva: 3,
    autoSuprimentos: false,
    som: true,
    minimizado: false,
  };

  const cfg = Object.assign({}, PADRAO, carregar(CFG_KEY));
  if (!cfg.modoBola) cfg.modoBola = cfg.melhorBola === false ? 'manual' : 'economica';
  // "minimizado" não sobrevive à recarga: um painel recolhido vira uma tira fina e o
  // pessoal acha que o cheat sumiu. Sempre abre cheio; minimizar vale só na sessão.
  cfg.minimizado = false;
  let salvarTimer = null;
  function salvarCfg() {
    clearTimeout(salvarTimer);
    salvarTimer = setTimeout(() => {
      try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { }
    }, 250);
  }
  function carregar(k) {
    try { return JSON.parse(localStorage.getItem(k) || 'null') || {}; } catch { return {}; }
  }
  function salvarPos(x, y) {
    try { localStorage.setItem(POS_KEY, JSON.stringify({ x, y })); } catch { }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Estado espelhado (só o necessário)
  // ───────────────────────────────────────────────────────────────────────────
  const S = {
    socket: null,
    pronto: false,
    modo: 'ws',            // ws | dom
    cena: null,
    catalogo: [],          // [{id, nome, catchRate}]
    hunts: [],
    eu: {},
    // Parâmetros de captura do servidor (vêm no welcome). Servem só pra estimar chance local.
    captura: { base: 0.0075, piso: 0.003, teto: 0.1 },
    bicicletas: [],
    // Observações reais de chance: "Espécie|catchRate" -> chance vista em batalha
    chances: new Map(),
    pendenteFuga: null,
    avisouPiso: null,
    ultimaCompra: 0,
    heroi: { hp: 1, max: 1 },
    corpos: new Map(),     // slot -> {slot, nome, level, shiny, vistoEm, tentativas, liberaEm}
    vivos: new Set(),      // slots com mob vivo agora (pra saber a janela de troca de hunt)
    ultimaTentativaHunt: 0,
    esperaTroca: 0,
    trocaPedidaEm: 0,
    trocaAceitaEm: 0,
    ultimoCentro: 0,
    ultimoCentroIr: 0,
    ultimoDesistir: 0,
    desistiuEm: 0,
    esperandoCentro: false,
    centroIndo: false,
    centroChegou: 0,
    ultimaCura: 0,
    ultimaVolta: 0,
    voltandoCentro: false,
    passeTentado: '',
    bossTentado: 0,
    farmMortes: [],
    farmClimbAte: 0,
    farmAutomacoesEm: 0,
    timeEm: 0,
    ativoEm: 0,
    politicaTraj: false,
    suprimentosEm: 0,
    evoEm: 0,
    desmaioEm: 0,
    desmaios: 0,
    maiorDano: 0,
    maiorDanoEm: 0,
    pedraEm: 0,
    pedraCompraEm: 0,
    pedraPedidoEm: 0,
    pedraListas: null,
    bossEntrada: null,
    bossEntradaEm: 0,
    revendaEm: 0,
    revendaListas: null,
    evoEnviado: new Map(),
    ofertaEm: 0,
    ofertaEnviada: new Map(),
    ofertaBase: null,
    timeEnviado: new Map(),
    especies: null,
    pedras: null,
    itensPorNome: null,
    shinyStone: null,
    marcos: {},
    preyDia: '',
    preyRoletou: '',
    preyEscolheu: '',
    ultimoArremesso: 0,
    ultimoRetorno: 0,
    ultimoMobVivo: Date.now(),
    mortoDesde: 0,
    vivosHP: null,
    stats: {
      inicio: Date.now(),      abates: 0,
      capturas: 0,
      falhas: 0,
      shinies: 0,
      bolas: 0,
      ouro: 0,
    },
    log: [],
    somCtx: null,
    painel: null,
    host: null,
  };

  // ───────────────────────────────────────────────────────────────────────────
  // Utilidades
  // ───────────────────────────────────────────────────────────────────────────
  const agora = () => Date.now();

  // O servidor numera as cenas; delta de cena velha é descartado (igual ao jogo).
  const cena = { tag: null, min: 0 };
  function cenaValida(m) {
    if (m.sl == null) {
      if (cena.tag != null) cena.min = cena.tag + 1;
      cena.tag = null;
      return true;
    }
    if (m.sl < cena.min) return false;
    cena.tag = m.sl;
    cena.min = m.sl;
    return true;
  }
  // O delta de campo normal não carrega `sl` (só o campo.init carrega): trate
  // frame sem cena como sendo da cena atual, senão TODO delta é descartado.
  const mesmaCena = (m) => m.sl == null || m.sl === cena.tag;

  const num = (v) => Number(v) || 0;
  const bolaPorId = (id) => S.catalogo.find((b) => Number(b.id) === Number(id)) || null;
  const qtdBola = (id) => num(S.eu.balls?.[id]);

  function bolasPossuidas() {
    return S.catalogo
      .map((b) => ({ ...b, qtd: qtdBola(b.id) }))
      .filter((b) => b.qtd > 0);
  }

  function melhorBolaPossuida() {
    return bolasPossuidas().sort((a, b) => num(b.catchRate) - num(a.catchRate))[0] || null;
  }

  // Chance real por arremesso. O servidor manda `chance` em cada evento `bola`;
  // como a fórmula é linear no catchRate (fora do piso/teto), dá pra calibrar por
  // espécie e prever as outras bolas sem baixar tabela nenhuma.
  function chanceObservada(nome) {
    let melhor = null;
    for (const [chave, obs] of S.chances) {
      if (!chave.startsWith(`${nome}|`)) continue;
      if (!melhor || obs.cr > melhor.cr) melhor = obs;
    }
    return melhor;
  }

  function chanceEstimada(corpo, bola) {
    const c = S.captura;
    if (!corpo || !bola) return null;
    const cr = num(bola.catchRate) || 1;
    const obs = chanceObservada(corpo.nome);
    if (!obs) return null;
    const porPonto = obs.chance / Math.max(1, obs.cr);
    return Math.max(c.piso, Math.min(c.teto, porPonto * cr));
  }

  // Economia: gold gasto por captura esperada (menor é melhor).
  const custoPorCaptura = (b) => {
    const cr = num(b.catchRate);
    const preco = num(b.priceGold);
    if (!cr || !preco) return null;
    return preco / cr;
  };

  function bolaEscolhida(corpo) {
    // Bola que a loja não vende (Beast Ball) não tem recompra: reservar não faz
    // sentido. Sem isso, 10 Beast de catchRate 8 ficam presas atrás da reserva de
    // 20 e o shiny é arremessado com Ultra.
    const reservaDe = (b) => (b.compravel === false ? 0 : num(cfg.reserva));
    const acimaDaReserva = bolasPossuidas().filter((b) => b.qtd > reservaDe(b));
    if (!acimaDaReserva.length) return null;

    // Shiny sempre merece a bola mais forte que couber.
    if (corpo?.shiny) return acimaDaReserva.sort((a, b) => num(b.catchRate) - num(a.catchRate))[0];

    // Bola é conta de lucro, não de força: valor esperado da jogada
    // (chance × preço de venda da espécie) menos o preço da bola. Ultra de 130
    // num Abra de 800 devolve 14 e afunda; num Kabuto de 20.000 devolve 280 e paga.
    if (cfg.capturaAgressiva) {
      const ordem = [...acimaDaReserva].sort((a, b) => num(b.catchRate) - num(a.catchRate));
      const forte = ordem[0];
      const venda = num(S.especies?.get?.(Number(corpo?.speciesId))?.sellValue)
        || num(S.especiesPorNome?.get?.(String(corpo?.nome || '').toLowerCase())?.sellValue)
        || valorDaHunt();
      const comValor = ordem
        .map((b) => {
          const ch = chanceEstimada(corpo, b);
          return { b, lucro: ch && venda ? ch * venda - num(b.priceGold) : null };
        })
        .filter((x) => x.lucro != null)
        .sort((a, b) => b.lucro - a.lucro);
      if (comValor.length && comValor[0].lucro > 0) return comValor[0].b;
      // Nenhuma bola se paga (bicho de 80–300 de ouro): fica a mais fraca com estoque.
      const barata = [...ordem].reverse().find((b) => qtdBola(b.id) > num(cfg.reserva));
      if (barata && comValor.length) return barata;
      // Ainda sem chance observada desta espécie: não dá para calcular. Gasta a mais
      // forte enquanto houver vaga no time (é o arremesso que descobre a chance),
      // senão a mais barata por captura.
      const vagaNoTime = (S.eu.pokemons || []).filter((p) => p.slot != null).length < 5;
      if (vagaNoTime) return forte;
      const comCusto = acimaDaReserva
        .map((b) => ({ b, custo: custoPorCaptura(b) }))
        .filter((x) => x.custo != null);
      if (comCusto.length) return comCusto.sort((a, b) => a.custo - b.custo)[0].b;
      return barata || forte;
    }

    if (cfg.modoBola === 'manual') {
      const fixa = acimaDaReserva.find((b) => b.id === cfg.bolaId);
      return fixa || acimaDaReserva.sort((a, b) => num(b.catchRate) - num(a.catchRate))[0];
    }
    if (cfg.modoBola === 'maxima') {
      return acimaDaReserva.sort((a, b) => num(b.catchRate) - num(a.catchRate))[0];
    }
    // econômica: menor custo por captura; sem dados ainda, usa a mais barata.
    const comCusto = acimaDaReserva
      .map((b) => ({ b, custo: custoPorCaptura(b) }))
      .filter((x) => x.custo != null);
    if (comCusto.length) return comCusto.sort((a, b) => a.custo - b.custo)[0].b;
    return acimaDaReserva.sort((a, b) => num(a.priceGold) - num(b.priceGold))[0];
  }

  function naHunt() {
    const e = S.eu;
    if (!e) return false;
    if (e.noCentro || e.casa?.dentro || e.boss?.arena || e.torre) return false;
    if (e.mistico) return !!(e.mistico.caido && !e.mistico.arremessou);
    return !!e.huntSlug;
  }

  const areaDeArremesso = () => naHunt() || !!S.eu.torre;

  function podeArremessar() {
    return S.pronto && S.modo === 'ws' && S.socket?.readyState === 1 && areaDeArremesso();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Som
  // ───────────────────────────────────────────────────────────────────────────
  function bipe(freq = 880, dur = 0.12, tipo = 'sine', volume = 0.05) {
    if (!cfg.som) return;
    try {
      S.somCtx ??= new (window.AudioContext || window.webkitAudioContext)();
      const ctx = S.somCtx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => { });
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tipo;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch { }
  }

  function alarmeRaro() {
    bipe(1320, 0.1, 'square', 0.06);
    setTimeout(() => bipe(1760, 0.16, 'square', 0.06), 110);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Log do painel
  // ───────────────────────────────────────────────────────────────────────────
  const RAROS = /shiny|token|pedra|stone|disco|tm|fragment|fragmento|casa|ticket|osso/i;

  function log(msg, tom = '') {
    const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    S.log.unshift({ hora, msg, tom });
    if (S.log.length > 40) S.log.length = 40;
    pintarLog();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // WebSocket: captura do jogo (document-start)
  // ───────────────────────────────────────────────────────────────────────────
  const WS_NATIVO = window.WebSocket;

  // Liga o cheat a um socket já aberto. Vale tanto para o socket que a gente
  // intercepta no document-start quanto para um que já estava vivo antes do
  // eval (painel colado no console, re-injeção com a aba logada).
  function vincularSocket(ws) {
    if (!ws || ws === S.socket) return ws;
    S.socket = ws;
    S.modo = 'ws';
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data === 'string') lerPacote(ev.data);
    });
    ws.addEventListener('close', () => {
      if (S.socket === ws) {
        S.socket = null;
        S.pronto = false;
        setStatus('Reconectando…', 'warn');
      }
    });
    if (ws.readyState === 1) {
      // sem welcome: pede o estado de novo para espelhar a conta
      setStatus('Conectado', 'ok');
      try { ws.send(JSON.stringify({ t: 'ping' })); } catch { }
    }
    return ws;
  }

  function WSespiao(url, protocolos) {
    const ws = protocolos === undefined ? new WS_NATIVO(url) : new WS_NATIVO(url, protocolos);
    try {
      const alvo = String(url);
      if (alvo.startsWith('wss://') && alvo.includes(location.host)) {
        ws.addEventListener('open', () => { S.pronto = false; setStatus('Conectado', 'ok'); });
        vincularSocket(ws);
      }
    } catch { }
    return ws;
  }
  WSespiao.prototype = WS_NATIVO.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) WSespiao[k] = WS_NATIVO[k];
  window.WebSocket = WSespiao;
  // Socket que já estava aberto quando o cheat entrou (o app não recria o dele).
  for (const cand of [window.__WS__, window.__POKEIDLE_WS__]) {
    try { if (cand && cand.readyState === 1) { vincularSocket(cand); break; } } catch { }
  }

  // Painel injetado com a aba já logada: o app não guarda o socket em global e
  // não recria o dele. Pega o socket vivo por um getter em MessageEvent.data e
  // fecha — o app reconecta por `new WebSocket`, que passa pelo WSespiao e traz
  // o welcome. É o que faz o cheat voltar sozinho depois de F5/atualização.
  function reloginParaSocket() {
    if (S.socket || (S.reloginEm && agora() - S.reloginEm < 90_000)) return;
    S.reloginEm = agora();
    try {
      const d = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data');
      if (!d?.get) return;
      if (!S.espiado) {
        S.espiado = true;
        Object.defineProperty(MessageEvent.prototype, 'data', {
          configurable: true,
          get() {
            let v;
            try { v = d.get.call(this); } catch { return undefined; }
            try { if (!S.socket && this.target instanceof WebSocket) S.socketVivo = this.target; } catch { }
            return v;
          },
        });
      }
    } catch { return; }
    const t0 = agora();
    const olho = setInterval(() => {
      if (S.socket) { clearInterval(olho); return; }
      const ws = S.socketVivo;
      if (ws && ws.readyState === 1) {
        clearInterval(olho);
        S.socketVivo = null;
        log('🔌 Relogando pra pegar o socket do jogo…', 'warn');
        try { ws.close(); } catch { }
        return;
      }
      if (agora() - t0 > 10_000) { clearInterval(olho); S.socketVivo = null; }
    }, 250);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Leitura dos pacotes
  // ───────────────────────────────────────────────────────────────────────────
  function lerPacote(bruto) {
    let m;
    try { m = JSON.parse(bruto); } catch { return; }
    switch (m.t) {
      case 'welcome':
        S.catalogo = Array.isArray(m.catalogoBolas) ? m.catalogoBolas : S.catalogo;
        S.hunts = Array.isArray(m.hunts) ? m.hunts : S.hunts;
        if (m.captura && typeof m.captura === 'object') {
          S.captura = {
            base: num(m.captura.base) || S.captura.base,
            piso: num(m.captura.piso) || S.captura.piso,
            teto: num(m.captura.teto) || S.captura.teto,
          };
        }
        if (Array.isArray(m.bicicletas?.raridades)) S.bicicletas = m.bicicletas.raridades;
        if (m.shinyStone && typeof m.shinyStone === 'object') S.shinyStone = m.shinyStone;
        S.lojaProdutos = Array.isArray(m.lojaProdutos) ? m.lojaProdutos : (S.lojaProdutos || []);
        S.tiposBoost = Array.isArray(m.tiposBoost) ? m.tiposBoost : (S.tiposBoost || []);
        S.chanceShiny = num(m.chanceShiny) || num(S.chanceShiny);
        S.ovoShiny = m.ovoShiny ?? S.ovoShiny ?? null;
        carregarLootDePedras();
        S.eu = {};
        S.corpos.clear();
        S.vivos.clear();
        cena.tag = null;
        cena.min = 0;
        mesclarEu(m.estado);
        S.pronto = true;
        S.ultimoMobVivo = agora();
        setStatus('No jogo', 'ok');
        configurarAutomacoes();
        pintarTudo();
        break;
      case 'estado':
        mesclarEu(m.estado);
        break;
      case 'campo.init':
        if (!cenaValida(m)) break;
        S.corpos.clear();
        S.vivos.clear();
        S.cena = m.sl ?? null;
        lerCampo(m);
        pintarCena();
        break;
      case 'campo':
        // injeção tardia nunca recebe campo.init: sem cena definida, o primeiro
        // frame de campo é que define a cena (antes tudo era descartado e o bot
        // ficava sem corpos para arremessar).
        if (cena.tag == null) { cena.tag = m.sl ?? null; cena.min = cena.tag ?? 0; }
        if (S.cena == null) S.cena = m.sl ?? null;
        if (!mesmaCena(m)) break;
        lerCampo(m);
        pintarCena();
        break;
      case 'batalha':
        for (const e of m.ev || []) lerEvento(e);
        break;
      case 'pvp':
        S.pvp = { ...(S.pvp || {}), ...m };
        break;
      case 'sessao.renovada':
        break;
      case 'market':
        if (m.aba === 'criado' && num(m.anuncio?.pokemonId) === num(S.anuncioEspera?.id)) S.anuncioEspera = null;
        if (m.aba === 'item' && m.itemId) S.bikeListas = { itemId: Number(m.itemId), em: agora(), linhas: Array.isArray(m.linhas) ? m.linhas : [] };
        if (m.aba === 'item' && m.itemId) S.pedraListas = { itemId: Number(m.itemId), em: agora(), linhas: Array.isArray(m.linhas) ? m.linhas : [] };
        if (m.aba === 'itens' && m.resumo) S.pedraResumo = m.resumo;
        if (m.aba === 'item' && m.itemId) S.revendaListas = { itemId: Number(m.itemId), em: agora(), linhas: Array.isArray(m.linhas) ? m.linhas : [] };
        if (m.aba === 'meus') S.meusAnuncios = { em: agora(), linhas: Array.isArray(m.linhas) ? m.linhas : [] };
        break;
      case 'erro':
        if (/ball|bola/i.test(String(m.chave || ''))) log(`Servidor: ${m.chave || m.msg || 'erro na bola'}`, 'err');
        break;
    }
  }

  // Tabela oficial de drop de pedra (20% / 35% / 50% por estágio evolutivo,
  // CHANCE_PEDRA_POR_ESTAGIO em /shared/loot-pedras.mjs). O import do módulo é
  // barrado pela CSP dentro do script injetado, então a cadeia é montada aqui
  // com evolvesToId — e espécie sem elo cai no estágio 3 (50%), como no jogo.
  function carregarLootDePedras() {
    if (typeof S.chancePedra === 'function' || !S.especies?.size) return;
    S.lootPronto = true;
    const CHANCE = [0.2, 0.35, 0.5];
    const anterior = new Map();
    for (const [pid, esp] of S.especies) if (num(esp.evolvesToId)) anterior.set(Number(esp.evolvesToId), Number(pid));
    const cache = new Map();
    const infoDe = (id) => {
      if (cache.has(id)) return cache.get(id);
      let raiz = id;
      let guard = 0;
      while (anterior.has(raiz) && guard++ < 6) raiz = anterior.get(raiz);
      const ordem = [raiz];
      let cur = raiz;
      guard = 0;
      while (guard++ < 6) {
        const prox = num(S.especies.get(cur)?.evolvesToId);
        if (!prox) break;
        ordem.push(prox);
        cur = prox;
      }
      const info = { elos: ordem.length, estagio: Math.max(0, ordem.indexOf(id)) };
      cache.set(id, info);
      return info;
    };
    S.chancePedra = (id) => {
      const info = infoDe(Number(id));
      if (!info || info.elos <= 1) return 0.5;
      return CHANCE[Math.min(2, Math.max(0, info.estagio))];
    };
  }

  function mesclarEu(e) {
    if (!e || typeof e !== 'object') return;
    if (Array.isArray(e.pokemons)) S.eu.pokemons = e.pokemons;
    else if (Array.isArray(e.pkMud) || Array.isArray(e.pkFora)) {
      const mapa = new Map((S.eu.pokemons || []).map((p) => [p.id, p]));
      for (const p of e.pkMud || []) mapa.set(p.id, p);
      for (const id of e.pkFora || []) mapa.delete(id);
      S.eu.pokemons = [...mapa.values()];
    }
    const huntAntiga = S.eu.huntSlug;
    for (const k of ['nick', 'huntSlug', 'level', 'passe', 'items', 'caixas', 'bossesJogaveis', 'noCentro', 'torre', 'safari', 'casa', 'boss', 'mistico', 'loja', 'automation', 'balls', 'gold', 'diamonds', 'orbs', 'bicicleta', 'activeId']) {
      if (e[k] === undefined) continue;
      if (k === 'automation' && e[k] && typeof e[k] === 'object') {
        S.eu.automation = { ...(S.eu.automation || {}), ...e[k] };
      } else if (k === 'balls' && e[k] && typeof e[k] === 'object') {
        S.eu.balls = { ...(S.eu.balls || {}), ...e[k] };
      } else {
        S.eu[k] = e[k];
      }
    }
    if (e.balls) pintarBolas();
    if (e.bicicleta) equiparBike();
    sincronizarVida();
    if (huntAntiga && e.huntSlug && e.huntSlug !== huntAntiga) {
      S.trocaAceitaEm = agora();
      S.ultimaTentativaHunt = agora();
      S.vivos.clear();
      S.corpos.clear();
      log(`🗺 Hunt trocada: ${huntAntiga} → ${e.huntSlug}`, 'ok');
    }
  }

  // HP real vem do pokémon ativo (o `heroi` do pacote `campo` chega 1/1, então não serve).
  // Só conta como morto quando o time inteiro caiu; cada desmaio isolado vira 1 morte do farm.
  function sincronizarVida() {
    const elenco = S.eu.pokemons || [];
    const equipe = elenco.filter((p) => p.slot != null);
    const ativo = elenco.find((p) => p.id === num(S.eu.activeId)) || equipe.find((p) => num(p.hp) > 0);
    if (ativo) {
      S.heroi.hp = num(ativo.hp);
      S.heroi.max = Math.max(1, num(ativo.maxHp) || num(S.heroi.max));
    }
    S.vivosHP ??= new Set();
    // morte de lixo nível 10 não é sinal de hunt difícil: só conta quem tem poder de verdade
    const melhorPoder = Math.max(1, ...equipe.map((p) => num(p.poder)));
    for (const p of equipe) {
      if (num(p.hp) > 0) S.vivosHP.add(p.id);
      else if (S.vivosHP.delete(p.id) && num(p.poder) >= melhorPoder * 0.5) farmMorreu();
    }
    S.mortoDesde = equipe.length && equipe.every((p) => num(p.hp) <= 0) ? (S.mortoDesde || agora()) : 0;
  }

  function lerCampo(m) {
    if (m.heroi && num(m.heroi.mhp) > 1) {
      S.heroi.hp = num(m.heroi.hp);
      S.heroi.max = Math.max(1, num(m.heroi.mhp));
    }
    sincronizarVida();
    for (const mob of m.mobs || []) {
      const slot = Number(mob.s);
      if (!(slot > 0)) continue;
      if (mob.ch) { S.corpos.delete(slot); S.vivos.delete(slot); continue; }
      if (mob.x !== undefined) {
        if (mob.x) {
          S.vivos.delete(slot);
          S.ultimoMobVivo = agora();
          const expiraEm = agora() + num(mob.xr ?? CORPO_VALIDADE_MS);
          const atual = S.corpos.get(slot);
          if (atual) {
            atual.expiraEm = expiraEm;
            if (mob.n) atual.nome = String(mob.n);
            if (mob.nv !== undefined) atual.level = num(mob.nv);
            if (mob.sh !== undefined) atual.shiny = !!mob.sh;
          } else {
            S.corpos.set(slot, {
              slot,
              nome: String(mob.n || '???'),
              level: num(mob.nv),
              shiny: !!mob.sh,
              vistoEm: agora(),
              expiraEm,
              tentativas: 0,
              liberaEm: 0,
            });
            if (mob.sh) {
              log(`✨ ${mob.n} Nv${mob.nv} apareceu morto`, 'shiny');
              bipe(1046, 0.09, 'triangle', 0.05);
            }
          }
        } else {
          S.corpos.delete(slot);
          S.vivos.add(slot);
          S.ultimoMobVivo = agora();
        }
      } else if (mob.hp !== undefined && num(mob.hp) > 0) {
        S.vivos.add(slot);
        S.ultimoMobVivo = agora();
      }
    }
    for (const slot of m.fora || []) { S.corpos.delete(Number(slot)); S.vivos.delete(Number(slot)); }
  }

  function lerEvento(e) {
    if (!e || typeof e !== 'object') return;
    // avisos do servidor com contagem ("espere 2.7s sem tomar nem dar dano")
    if (e.k === 'aviso' && e.msg) {
      const mm = /espere ([\d.,]+)s/.exec(String(e.msg));
      if (mm) S.esperaTroca = agora() + Math.round(parseFloat(mm[1].replace(',', '.')) * 1000) + 300;
    }
    switch (e.k) {
      case 'bola': {
        const slot = Number(e.slot);
        const chance = num(e.chance);
        const corpo = S.corpos.get(slot);
        if (chance > 0) {
          const nome = corpo?.nome || '???';
          S.chances.set(`${nome}|${num(e.ballId)}`, { cr: num(bolaPorId(e.ballId)?.catchRate) || 1, chance });
          if (S.chances.size > 400) S.chances.delete(S.chances.keys().next().value);
        }
        if (e.sucesso) {
          S.corpos.delete(slot);
          S.vivos.delete(slot);
        } else {
          S.stats.falhas++;
          const b = S.corpos.get(slot);
          if (b) b.liberaEm = agora() + cfg.retry;
          // `fugiu` vem sem slot; guardamos o último alvo pra não deixar corpo fantasma.
          S.pendenteFuga = { slot, em: agora() };
          if (chance > 0 && chance <= S.captura.piso * 1.15) {
            S.avisouPiso ??= new Set();
            const nome = corpo?.nome || '?';
            if (!S.avisouPiso.has(nome)) {
              S.avisouPiso.add(nome);
              log(`Chance de ${nome} no piso (${(chance * 100).toFixed(2)}%) — ~${Math.ceil(1 / chance)} arremessos por captura`, 'warn');
            }
          }
        }
        pintarStats();
        break;
      }
      case 'capturado': {
        S.stats.capturas++;
        const pk = e.pokemon || {};
        if (pk.shiny) {
          S.stats.shinies++;
          log(`✨ CAPTUROU SHINY: ${pk.nome} Nv${pk.level}`, 'shiny');
          alarmeRaro();
        } else {
          log(`Capturou ${pk.nome} Nv${pk.level}`, 'ok');
        }
        if (e.vendidoAuto) S.stats.ouro += num(e.vendidoAuto);
        pintarStats();
        break;
      }
      case 'marketCriado': {
        S.ultimoMarketCriado = { em: agora(), descricao: e.descricao || '' };
        break;
      }
      case 'aviso': {
        if (e.msg === 'market.itemPreso') S.ultimoItemPreso = { em: agora(), nome: e.params?.nome || '' };
        break;
      }
      case 'joy': {
        // A enfermeira responde "jaCurado" quando o time já está de pé. O hp
        // local pode ter ficado velho (o servidor não remanda o elenco), e sem
        // isso o tickCentro pede cura pra sempre e nunca sai do Centro.
        if (/curad/i.test(String(e.fala || ''))) {
          for (const p of (S.eu.pokemons || [])) if (num(p.maxHp)) p.hp = num(p.maxHp);
          S.ultimaCura = 0;
          sincronizarVida();
        }
        break;
      }
      case 'ataque': {
        if (e.por !== 'jogador' && num(e.dano ?? e.d) > 0) {
          const dano = num(e.dano ?? e.d);
          if (dano > num(S.maiorDano) || agora() - num(S.maiorDanoEm) > 60_000) {
            S.maiorDano = dano;
            S.maiorDanoEm = agora();
          }
        }
        break;
      }
      case 'morte': {
        if (e.quem === 'selvagem') {
          S.stats.abates++;
          if (num(e.ouro)) S.stats.ouro += num(e.ouro);
          const drops = Array.isArray(e.drops) ? e.drops : [];
          for (const d of drops) {
            const nome = String(d?.nome || 'item');
            const raro = RAROS.test(nome) || num(d?.itemId) >= 70000;
            log(`Drop: ${nome}${num(d?.qtd) > 1 ? ` x${d.qtd}` : ''}`, raro ? 'shiny' : '');
            if (raro) alarmeRaro();
          }
          pintarStats();
        } else if (e.quem === 'treinador' || e.quem === 'jogador') {
          S.desmaioEm = agora();
          // Se fomos nós que desistimos (ir ao Centro), o jogo manda o mesmo evento
          // de equipe derrotada. Não é morte de verdade: não pode derrubar a hunt.
          const desistimos = S.desistiuEm && agora() - S.desistiuEm < 12_000;
          log(desistimos ? 'Saiu do combate pro Centro' : 'Equipe toda desmaiou', 'err');
          if (!desistimos) {
            S.desmaios = (S.desmaios || 0) + 1;
            farmMorreu(2);   // time inteiro no chão: pesa mais que uma morte solta
          }
        }
        break;
      }
      case 'fugiu': {
        const alvo = S.pendenteFuga;
        if (alvo && agora() - alvo.em < 2_000) {
          S.corpos.delete(alvo.slot);
          S.vivos.delete(alvo.slot);
          S.pendenteFuga = null;
        } else if (e.slot !== undefined) {
          S.corpos.delete(Number(e.slot));
          S.vivos.delete(Number(e.slot));
        }
        break;
      }
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Automações nativas do servidor (poção, revive, volta pra hunt, venda)
  // ───────────────────────────────────────────────────────────────────────────
  const CAMPOS_AUTO = [
    'autoBallAteCapturar', 'autoBallSemParar', 'autoBall', 'ballIds',
    'autoRevive', 'reviveIds', 'autoPotion', 'potionIds', 'hpLimiar',
    'autoVoltarHunt', 'pvpAutoFila',
  ];

  function autoSet(patch) {
    if (!S.socket || S.socket.readyState !== 1) return;
    const a = S.eu.automation || {};
    const msg = { t: 'auto.set' };
    for (const c of CAMPOS_AUTO) if (Object.hasOwn(a, c)) msg[c] = a[c];
    Object.assign(msg, patch);
    enviar(msg);
  }

  function equiparBike() {
    if (!cfg.autoBike || !cfg.ligado) return;
    const info = S.eu.bicicleta || {};
    if (info.equipada) return;
    if (num(info.trocaLiberaEm) > agora()) return;
    const minhas = (info.lista || []).filter((b) => b && !b.anunciada);
    if (!minhas.length) return;
    const vel = (rar) => num(S.bicicletas.find((r) => r.id === rar)?.velocidade);
    const melhor = minhas.sort((a, b) => vel(b.rar) - vel(a.rar))[0];
    if (!melhor) return;
    if (enviar({ t: 'bicicleta.equipar', bicicletaId: melhor.id })) {
      log(`🚲 Equipou a bike mais rápida (${vel(melhor.rar).toFixed(2)}x de velocidade)`, 'ok');
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Bicicleta: só existe no mercado, e em gemas (a de ouro sai por bilhões).
  // ───────────────────────────────────────────────────────────────────────────
  const BIKE_ITEM = { comum: 70080, incomum: 70081, rara: 70082, mitica: 70083, lendaria: 70084 };

  function comprarBikeAuto() {
    if (!cfg.autoBike || !cfg.ligado || !S.pronto) return;
    if (agora() - num(S.bikeEm) < 3_000) return;
    const gemas = num(S.eu.orbs);
    if (gemas < 5) return;
    const raridades = (S.bicicletas || []).map((b) => b.id).filter((r) => BIKE_ITEM[r]);
    if (!raridades.length) return;
    const max = Math.min(num(cfg.bikeMaxGema) || gemas, gemas);
    S.bikeEm = agora();
    // O canal 'market' é o mesmo de pedra e revenda: só vale a lista que eu pedi.
    const esp = S.bikeEspera;
    const lista = esp && agora() - esp.em < 6_000 && num(S.bikeListas?.itemId) === esp.itemId ? S.bikeListas : null;
    if (!lista) {
      S.bikeListas = null;
      const i = esp && agora() - esp.em < 6_000 ? S.bikeRar + 1 : 0;
      if (i >= raridades.length) { S.bikeRar = 0; S.bikeEspera = null; return; }
      S.bikeRar = i;
      S.bikeEspera = { itemId: BIKE_ITEM[raridades[i]], em: agora() };
      enviar({ t: 'market.item', itemId: BIKE_ITEM[raridades[i]], moeda: 'orb' });
      return;
    }
    S.bikeListas = null;
    const oferta = (lista.linhas || [])
      .filter((a) => num(a.compravelEm) <= agora() && num(a.preco) <= max)
      .sort((a, b) => num(a.preco) - num(b.preco))[0];
    if (!oferta) return;
    const rar = raridades.find((r) => BIKE_ITEM[r] === num(lista.itemId)) || '?';
    S.bikeEspera = null;
    S.bikeRar = 0;
    enviar({ t: 'market.comprar', id: oferta.id, qtd: 1, preco: num(oferta.preco), moeda: 'orb', sorteioUi: 1 });
    log(`🚲 Comprei bike ${rar} por ${num(oferta.preco)} gemas`, 'ok');
    S.bikeEm = agora() + 5_000;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Venda em gemas: Nv50+ e nota ≥ 3,5, só fora da luta. É o caminho da bike
  // sem dinheiro real — tira do time, anuncia no piso e volta pra hunt.
  // ───────────────────────────────────────────────────────────────────────────
  // "Travado" é como o servidor marca quem saiu do time (automation.pokemonTravado);
  // o slot continua numerado, então slot não distingue equipe de box.
  const travadoNaCaixa = (p) => (S.eu.automation?.pokemonTravado || []).some((x) => Number(x) === num(p.id));

  // Tirar do time de verdade. O servidor recusa o anúncio e a Oferenda de quem
  // tem slot, e o slot só cai com DOIS pacotes no Depot do Centro: primeiro
  // mandar para o Depot, depois sair do time. Fazer só um deles deixa o bicho
  // travado com slot numerado ("não dá para anunciar quem está lutando").
  function tirarDoTime(p) {
    if (!p) return false;
    if (p.slot == null && !travadoNaCaixa(p)) return true;
    if (!S.eu.noCentro) return false;
    if (p.slot != null && (S.eu.pokemons || []).filter((x) => x.slot != null).length <= 2) return false;
    if (S.saida?.id !== p.id) S.saida = { id: p.id, etapa: 1, em: 0 };
    if (agora() - num(S.saida.em) < 2_200) return false;
    S.saida.em = agora();
    if (S.saida.etapa === 1) {
      S.saida.etapa = 2;
      enviar({ t: 'colecao.mover', pokemonId: p.id, para: 'depot' });
      return false;
    }
    if (S.saida.etapa === 2) {
      S.saida.etapa = 3;
      if (p.slot != null) enviar({ t: 'team.move', pokemonId: p.id, slot: null });
      return false;
    }
    // etapa 3: já pedi a saída, espera o slot chegar nulo antes de reenviar
    if (agora() - num(S.saida.em) > 6_000) S.saida = { id: p.id, etapa: 1, em: 0 };
    return false;
  }

  // O bicho de venda não pode ser o único que segura a hunt: só sai se sobrar
  // alguém de força parecida (80%) ou se ele nem é o melhor do time.
  function seguroVender(alvo) {
    const time = (S.eu.pokemons || []).filter((p) => p.slot != null && p.id !== alvo.id);
    if (!time.length) return false;
    const minha = forcaDe(alvo);
    const melhor = Math.max(1, ...time.map(forcaDe));
    if (time.some((p) => forcaDe(p) >= minha * 0.8)) return true;
    return minha < melhor;
  }

  function elegivelVenda(p) {
    if (!p || p.starter || p.shiny || p.anunciado) return false;
    if (num(p.level) < 50) return false;
    if (num(p.nota) < num(cfg.notaVenda)) return false;
    return seguroVender(p);
  }

  function tickAnuncio() {
    if (!cfg.autoGemas || !cfg.ligado || !S.pronto) return;
    S.anunciados ??= new Set();
    for (const id of S.anunciados) if (!(S.eu.pokemons || []).some((p) => p.id === id)) S.anunciados.delete(id);
    // Caixa primeiro e mais fraco primeiro: o time só é mexido se não houver opção.
    const fila = (S.eu.pokemons || []).filter(elegivelVenda)
      .sort((a, b) => (travadoNaCaixa(b) ? 1 : 0) - (travadoNaCaixa(a) ? 1 : 0) || forcaDe(a) - forcaDe(b));
    S.anuncioPendente = fila[0]?.id || 0;
    if (!fila.length) return;
    // Anúncio enviado e não confirmado: espera 1 min antes de tentar de novo,
    // senão um bicho recusado pelo servidor vira metralhadora de pacotes.
    if (S.anuncioEspera) {
      if (agora() - num(S.anuncioEspera.em) < 60_000) return;
      S.anunciados.delete(S.anuncioEspera.id);
      S.anuncioEspera = null;
    }
    if (agora() - num(S.anuncioEm) < 4_000) return;
    // 20 anúncios é o teto do servidor; 100 mil por dia é a pensão de cada um.
    if (S.anunciados.size >= 18) return;
    if (num(S.eu.gold) < 150_000) {
      if (!S.anuncioAvisoEm || agora() - S.anuncioAvisoEm > 120_000) {
        S.anuncioAvisoEm = agora();
        log('🏷 Anúncio em gemas esperando ouro: a pensão da feira é 100 mil/dia', 'warn');
      }
      return;
    }
    S.anuncioEm = agora();
    if (!S.eu.noCentro) { enviar({ t: 'centro.desistir' }); return; }
    const alvo = fila[0];
    // Anúncio só aceita bicho fora da luta e fora do time. São DOIS passos: a
    // caixa (colecao.mover) e a saída do time (team.move slot null) — só a caixa
    // deixa o bicho marcado e ele continua "lutando".
    if (alvo.slot != null || travadoNaCaixa(alvo)) {
      if (!tirarDoTime(alvo)) {
        if (alvo.slot != null && (!S.anuncioSaiu || S.anuncioSaiu !== alvo.id)) {
          S.anuncioSaiu = alvo.id;
          log(`📦 ${alvo.nome} Nv${alvo.level} vai sair do time para o anúncio`, 'warn');
        }
        return;
      }
    }
    S.anunciados.add(alvo.id);
    S.anuncioPendente = 0;
    S.anuncioEspera = { id: alvo.id, em: agora() };
    enviar({
      t: 'market.criar', tipo: 'pokemon', itemId: null, pokemonId: alvo.id,
      casaId: null, bicicletaId: null, qtd: 1, preco: num(cfg.precoGema) || 5,
      moeda: 'orb', dias: 1, dm: false,
    });
    log(`🏷 Anunciando ${alvo.nome} Nv${alvo.level} (nota ${num(alvo.nota).toFixed(2)}) por ${num(cfg.precoGema) || 5} gemas`, 'ok');
  }

  function configurarAutomacoes() {
    const a = S.eu.automation || {};
    if (cfg.autoPocao && a.autoPotion !== true) autoSet({ autoPotion: true });
    if (cfg.autoRevive && a.autoRevive !== true) autoSet({ autoRevive: true });
    if (cfg.autoRetorno && a.autoVoltarHunt !== true) autoSet({ autoVoltarHunt: true });
    // Regra de proteção automática: nunca vender lendário, shiny, potência ≥4 ou nota ≥3,5.
    if (cfg.trajetoria) {
      const regra = {
        lendario: { on: true }, shiny: { on: true }, pot: { on: true, min: 4 },
        qual: { on: false, min: 1.5 }, iv: { on: false },
        nota: { on: true, min: 3.5 }, potencial: { on: false },
      };
      if (JSON.stringify(a.autoColecao || null) !== JSON.stringify(regra)) enviar({ t: 'shop.autoColecao', regra });
    }
    // Com Oferenda ligada, a venda automática do servidor atropela a sobra que
    // vira pedra — então quem vende é o script, com guarda de lote.
    const querVenda = cfg.autoVenda && !(cfg.trajetoria && cfg.autoOferenda);
    if (querVenda && a.autoVendaDepot !== true) enviar({ t: 'shop.autoVendaDepot', ativo: true });
    if (!querVenda && a.autoVendaDepot === true) enviar({ t: 'shop.autoVendaDepot', ativo: false });
    if (cfg.autoPocao) {
      // usa a poção mais forte primeiro e cura cedo, antes de desmaiar
      const ids = idsDePocao();
      if (JSON.stringify(a.potionIds || []) !== JSON.stringify(ids)) autoSet({ potionIds: ids });
      // porrada grande em vida pequena: cura quase cheio, senão dois golpes passam do limiar
      const maxPk = Math.max(1, num(ativoAtual().maxHp));
      const alvoLimiar = num(S.maiorDano) / maxPk > 0.04 ? 0.9 : 0.82;
      if (Math.abs(num(a.hpLimiar) - alvoLimiar) > 0.03) autoSet({ hpLimiar: alvoLimiar });
      const revives = num(S.eu.items?.[206]) > 0 ? [206, 205] : [205];
      if (JSON.stringify(a.reviveIds || []) !== JSON.stringify(revives)) autoSet({ reviveIds: revives });
    }
    equiparBike();
    if (cfg.ligado && S.eu.loja?.vip && (a.autoBall || a.autoBallAteCapturar || a.autoBallSemParar)) {
      autoSet({ autoBall: false, autoBallAteCapturar: false, autoBallSemParar: false });
      log('VIP detectado: auto-bola nativo desligado pra não gastar em dobro.', 'warn');
    }
  }

  function enviar(obj) {
    if (!S.socket || S.socket.readyState !== 1) return false;
    try { S.socket.send(JSON.stringify(obj)); return true; } catch { return false; }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Loop principal
  // ───────────────────────────────────────────────────────────────────────────
  function limparCorpos() {
    const limite = agora();
    for (const [slot, b] of S.corpos) if (b.expiraEm <= limite) S.corpos.delete(slot);
  }

  function foraDoTeto(slot) {
    if (cfg.capturaAgressiva || !cfg.respeitarTeto) return false;
    const linha = document.querySelector(`#caidos-lista .caido[data-slot="${slot}"]`);
    return !!linha?.querySelector('.caido-teto');
  }

  function candidatos() {
    const agoraMs = agora();
    let lista = [...S.corpos.values()].filter((b) => b.expiraEm > agoraMs && b.liberaEm <= agoraMs && !b.usado);
    lista = lista.filter((b) => !foraDoTeto(b.slot));
    if (cfg.soShiny) {
      lista = lista.filter((b) => b.shiny);
    } else {
      lista = lista.filter((b) => b.shiny || b.level >= num(cfg.nivelMin));
    }
    lista.sort((a, b) => {
      if (cfg.shinyPrimeiro && a.shiny !== b.shiny) return a.shiny ? -1 : 1;
      return a.expiraEm - b.expiraEm;
    });
    return lista;
  }

  function comprarBolas() {
    if (!cfg.autoComprar || !cfg.ligado) return;
    if (agora() - S.ultimaCompra < 3_000) return;
    const compraveis = S.catalogo.filter((b) => b.compravel && num(b.priceGold) > 0);
    if (!compraveis.length) return;

    const ouro = num(S.eu.gold);
    let escolhida = null;
    if (cfg.modoBola === 'maxima') {
      // Compra o que a hunt paga, não a bola mais forte: com a escolha por valor
      // esperado, encher a mochila de Ultra só deixa bola de 130 parada enquanto a
      // Poke de 5 faz o serviço. Ultra só acima de 5.000 de venda por bicho.
      const caro = valorDaHunt() >= 5_000;
      escolhida = caro
        ? compraveis.sort((a, b) => num(b.catchRate) - num(a.catchRate))[0]
        : compraveis.sort((a, b) => num(a.priceGold) - num(b.priceGold))[0];
    } else {
      escolhida = bolaPorId(cfg.bolaId) || null;
    }
    if (!escolhida) escolhida = compraveis.sort((a, b) => num(a.priceGold) - num(b.priceGold))[0];
    if (!escolhida) return;

    const atual = qtdBola(escolhida.id);
    if (atual > num(cfg.reserva) + 5) return;   // ainda tem estoque, não fica comprando 1 a 1
    const preco = num(escolhida.priceGold);
    const falta = Math.max(1, num(cfg.comprarAte) - atual);
    let qtd = falta;
    if (ouro - preco * falta < num(cfg.ouroMinimo)) {
      qtd = Math.floor((ouro - num(cfg.ouroMinimo)) / preco);
      if (qtd < 1) return;
    }
    if (!enviar({ t: 'shop.buy', kind: 'ball', id: Number(escolhida.id), qty: qtd })) return;
    S.ultimaCompra = agora();
    S.eu.gold = Math.max(0, ouro - preco * qtd);
    S.eu.balls = { ...(S.eu.balls || {}), [escolhida.id]: atual + qtd };
    log(`🛒 Comprou ${qtd}x ${escolhida.nome} por ${preco * qtd} ouro`, 'warn');
    pintarBolas();
  }

  function arremessar(bola, corpo) {
    if (!enviar({ t: 'ball.throw', ballId: Number(bola.id), slot: corpo.slot })) return;
    S.ultimoArremesso = agora();
    S.pendenteFuga = null;
    S.stats.bolas++;
    corpo.tentativas++;
    corpo.usado = true;          // cada corpo só aceita um arremesso
    corpo.liberaEm = agora() + cfg.retry;
    if (S.eu.balls && S.eu.balls[bola.id] !== undefined) {
      S.eu.balls[bola.id] = Math.max(0, num(S.eu.balls[bola.id]) - 1);
    }
    const ch = chanceEstimada(corpo, bola);
    const pct = ch == null ? '' : ` (${(ch * 100).toFixed(2)}%)`;
    log(`▶ ${bola.nome} → ${corpo.nome} Nv${corpo.level}${corpo.shiny ? ' ✨' : ''}${pct}`, corpo.shiny ? 'shiny' : '');
    pintarBolas();
    pintarStats();
  }

  // Um erro numa automação não pode derrubar o arremesso.
  function seguro(fn) {
    try { fn(); } catch (e) { console.error('[cheat]', e); }
  }

  function tick() {
    if (!vivoAinda()) { pararTudo(); return; }
    limparCorpos();
    seguro(tickCentro);
    seguro(tickOferenda);
    seguro(tickSucata);
    seguro(timeAuto);
    seguro(tickAtivo);
    seguro(comprarPedraAuto);
    seguro(evoluirAuto);
    seguro(suprimentosAuto);
    seguro(marcosDeProgressao);
    seguro(farmAuto);
    seguro(huntAuto);
    seguro(passeDiario);
    seguro(preyDiario);
    seguro(bossAuto);
    seguro(tickBossEntrada);
    seguro(revendaAuto);
    seguro(venderPedrasAuto);
    seguro(pvpAuto);
    seguro(tickAnuncio);
    seguro(comprarBikeAuto);

    if (!cfg.ligado || !podeArremessar()) {
      tickRetorno();
      return;
    }

    const alvo = candidatos()[0];
    if (!alvo) {
      comprarBolas();
      tickRetorno();
      return;
    }
    const bola = bolaEscolhida(alvo);
    if (!bola) {
      comprarBolas();
      tickRetorno();
      return;
    }
    if (agora() - S.ultimoArremesso < num(cfg.intervalo)) return;

    arremessar(bola, alvo);

    tickRetorno();
  }

  function tickRetorno() {
    if (!cfg.autoRetorno || !S.pronto) return;
    if (!naHunt() && !S.eu.torre) return;
    const slug = S.eu.huntSlug;
    if (!slug) return;
    if (agora() - S.ultimoRetorno < 9_000) return;

    const morto = S.mortoDesde && agora() - S.mortoDesde > 4_000;
    const vazio = agora() - S.ultimoMobVivo > num(cfg.retornoApos);
    if (!morto && !vazio) return;
    // time caído não volta pra hunt: o servidor reentra com o time morto, a onda nasce
    // vazia e o retorno dispara de novo em loop. Espera a cura no Centro.
    const ativoPk = (S.eu.pokemons || []).find((p) => p.id === num(S.eu.activeId));
    if (ativoPk && num(ativoPk.hp) <= 0 && S.eu.noCentro) return;

    // Tem bicho para anunciar em gemas: fica no Centro até o anúncio sair.
    if (S.anuncioPendente && num(S.eu.gold) >= 150_000
      && (S.eu.pokemons || []).some((p) => p.id === S.anuncioPendente)) return;
    const extra = S.eu.torre ? { sairDaTorre: true } : {};
    if (enviar({ t: 'hunt.select', slug, ...extra })) {
      S.ultimoRetorno = agora();
      if (morto) {
        S.mortoDesde = 0;
        S.heroi.hp = Math.max(1, S.heroi.hp);
      }
      log(S.eu.torre ? '↩ Saindo da torre, voltando pra hunt' : '↩ Voltando pra hunt', 'warn');
    }
  }

  // Troca de hunt automática: só quando não há mob vivo nem corpo pendente,
  // porque o servidor exige a janela sem combate (mesma regra do mapa do jogo).
  function huntAuto() {
    if (!cfg.autoHunt || !cfg.ligado || !S.pronto) return;
    const alvo = String(cfg.huntAlvo || '').trim();
    if (!alvo || alvo === S.eu.huntSlug) { S.trocaPedidaEm = 0; return; }
    if (S.eu.noCentro) {
      // no Centro quem devolve pra hunt é o tickCentro (com cura antes);
      // se ele está desligado, troca daqui mesmo.
      if (cfg.autoCentro) return;
      if (agora() - S.ultimaTentativaHunt < 1_500) return;
      S.ultimaTentativaHunt = agora();
      enviar({ t: 'hunt.select', slug: alvo });
      return;
    }
    if (!naHunt()) return;
    if (!S.trocaPedidaEm) S.trocaPedidaEm = agora();
    // o servidor só troca com 2,8s sem dar nem tomar dano: usa a contagem que ele mesmo manda
    if (agora() < num(S.esperaTroca)) return;
    if (agora() - S.ultimaTentativaHunt < 800) return;
    if (agora() - S.trocaAceitaEm < 15_000) return;
    S.ultimaTentativaHunt = agora();
    S.esperaTroca = agora() + 1_400;
    // onda cheia nunca abre a janela: desiste da onda (vai ao Centro) e volta no alvo
    if (S.vivos.size > 0) {
      if (agora() - num(S.trocaPedidaEm) > 6_000) enviar({ t: 'centro.desistir' });
      return;
    }
    enviar({ t: 'hunt.select', slug: alvo });
  }

  function huntsLiberadas() {
    const nivel = num(S.eu.level);
    if (!nivel) return [];
    return S.hunts.filter((h) => h.slug && num(h.nivel) <= nivel);
  }

  // Química de tipo: quem bate 2x e quem apanha 2x de quem.
  const FORTE_CONTRA = {
    FIRE: ['GRASS', 'ICE', 'BUG', 'STEEL'],
    WATER: ['FIRE', 'GROUND', 'ROCK'],
    ELECTRIC: ['WATER', 'FLYING'],
    GRASS: ['WATER', 'GROUND', 'ROCK'],
    ICE: ['GRASS', 'GROUND', 'FLYING', 'DRAGON'],
    FIGHTING: ['NORMAL', 'ICE', 'ROCK', 'DARK', 'STEEL'],
    POISON: ['GRASS', 'FAIRY'],
    GROUND: ['FIRE', 'ELECTRIC', 'POISON', 'ROCK', 'STEEL'],
    FLYING: ['GRASS', 'FIGHTING', 'BUG'],
    PSYCHIC: ['FIGHTING', 'POISON'],
    BUG: ['GRASS', 'PSYCHIC', 'DARK'],
    ROCK: ['FIRE', 'ICE', 'FLYING', 'BUG'],
    GHOST: ['PSYCHIC', 'GHOST'],
    DRAGON: ['DRAGON'],
    DARK: ['PSYCHIC', 'GHOST'],
    STEEL: ['ICE', 'ROCK', 'FAIRY'],
    FAIRY: ['FIGHTING', 'DRAGON', 'DARK'],
  };
  const FRACO_CONTRA = {
    NORMAL: ['ROCK', 'STEEL'],
    FIRE: ['FIRE', 'WATER', 'ROCK', 'DRAGON'],
    WATER: ['WATER', 'GRASS', 'DRAGON'],
    ELECTRIC: ['ELECTRIC', 'GRASS', 'DRAGON'],
    GRASS: ['FIRE', 'GRASS', 'POISON', 'FLYING', 'BUG', 'DRAGON', 'STEEL'],
    ICE: ['FIRE', 'WATER', 'ICE', 'STEEL'],
    FIGHTING: ['POISON', 'FLYING', 'PSYCHIC', 'BUG', 'FAIRY'],
    POISON: ['POISON', 'GROUND', 'ROCK', 'GHOST'],
    GROUND: ['GRASS', 'BUG'],
    FLYING: ['ELECTRIC', 'ROCK', 'STEEL'],
    PSYCHIC: ['PSYCHIC', 'STEEL'],
    BUG: ['FIRE', 'FIGHTING', 'POISON', 'FLYING', 'GHOST', 'STEEL', 'FAIRY'],
    ROCK: ['FIGHTING', 'GROUND', 'STEEL'],
    GHOST: ['DARK'],
    DRAGON: ['STEEL', 'FAIRY'],
    DARK: ['FIGHTING', 'DARK', 'FAIRY'],
    STEEL: ['FIRE', 'WATER', 'ELECTRIC', 'STEEL'],
    FAIRY: ['FIRE', 'POISON', 'STEEL'],
  };

  function efetividade(atacante, alvo) {
    if ((FORTE_CONTRA[atacante] || []).includes(alvo)) return 2;
    if ((FRACO_CONTRA[atacante] || []).includes(alvo)) return 0.5;
    return 1;
  }

  // Nota de uma hunt pro time atual: atacar o tipo deles vale, apanhar deles dói.
  // Tipo repetido é ruim (fogo em fogo bate 1/3).
  function notaDaHunt(h) {
    const tiposTime = [...new Set((S.eu.pokemons || [])
      .filter((p) => p.slot != null)
      .flatMap((p) => (p.tipos || []).map((x) => String(x).toUpperCase())))];
    if (!tiposTime.length) return 0;
    let soma = 0;
    for (const e of (h.especies || [])) {
      const alvo = String(S.especies?.get(Number(e.pokeId))?.type1 || '').toUpperCase();
      if (!alvo) continue;
      for (const t of tiposTime) soma += efetividade(t, alvo) === 2 ? 1.6 : efetividade(t, alvo) === 0.5 ? -0.4 : 0;
      for (const a of [alvo]) soma += efetividade(a, tiposTime[0]) === 2 ? -1.2 : efetividade(a, tiposTime[0]) === 0.5 ? 0.5 : 0;
      if (tiposTime.includes(alvo)) soma -= 0.6;
    }
    return soma / Math.max(1, (h.especies || []).length) + num(h.nivel) * 0.12;
  }

  // Tipo cuja pedra falta e cujo bicho do time está mais perto de evoluir (≤8 níveis).
  function tipoDePedraUrgente() {
    let melhor = null;
    let menorFalta = Infinity;
    for (const tipo of pedrasNecessarias().keys()) {
      if (fodderPara(tipo).length >= 5) continue;
      for (const p of (S.eu.pokemons || [])) {
        if (p.slot == null) continue;
        const esp = S.especies?.get(Number(p.speciesId));
        if (!esp?.evolvesToId) continue;
        if (String(esp.type1 || '').toUpperCase() !== tipo) continue;
        const falta = num(esp.evolveLevel) - num(p.level);
        if (falta > 8 || falta >= menorFalta) continue;
        menorFalta = falta;
        melhor = tipo;
      }
    }
    return melhor;
  }

  function huntVantajosa() {
    const nv = num(S.eu.level);
    if (!nv || !S.especies?.get) return null;
    // pedra atrasada manda mais que química: caça o tipo que falta
    const urgente = tipoDePedraUrgente();
    if (urgente) {
      const daPedra = huntsLiberadas()
        .filter((h) => num(h.nivel) >= nv - 12)
        .filter((h) => (h.especies || []).some((e) => String(S.especies?.get(Number(e.pokeId))?.type1 || '').toUpperCase() === urgente))
        .sort((a, b) => num(b.nivel) - num(a.nivel))[0];
      if (daPedra) return daPedra;
    }
    const opcoes = huntsLiberadas().filter((h) => num(h.nivel) >= nv - 12 && num(h.nivel) <= nv);
    if (!opcoes.length) return null;
    const atual = opcoes.find((h) => h.slug === S.eu.huntSlug);
    const notaAtual = atual ? notaDaHunt(atual) : -Infinity;
    const melhor = opcoes
      .map((h) => ({ h, nota: notaDaHunt(h) }))
      .sort((a, b) => b.nota - a.nota)[0];
    if (!melhor || melhor.nota < 1.2) return null;
    // já está na melhor hunt: mantém (e o alvo não fica voltando pra "mais forte")
    if (atual) {
      if (melhor.h.slug === atual.slug) return atual;
      // hunt atual sem vantagem de tipo nenhuma: pode trocar na hora (sem histerese)
      if (notaAtual < 0.6) return melhor.h;
      if (melhor.nota - notaAtual < 1) return atual; // histerese: só troca se ganhar de verdade
    }
    return melhor.h;
  }

  function huntMaisForte() {
    return huntsLiberadas().sort((a, b) => num(b.nivel) - num(a.nivel))[0] || null;
  }

  function equipeCheia() {
    return (S.eu.pokemons || []).filter((p) => p.slot != null).length >= 5;
  }

  // Time ainda tem gente muito abaixo do resto: mesmo cheio, vale capturar pra trocar.
  // (time cheio de lixo morre em cascata e não ganha XP.)
  // Referência é o 2º melhor, não o melhor: o inicial é 3x o resto e, comparando com
  // ele, o time inteiro ficaria "ruim" pra sempre (caça fácil eterna e troca sem fim).
  function timeRuim() {
    const equipe = (S.eu.pokemons || []).filter((p) => p.slot != null);
    if (!equipe.length) return true;
    if (equipe.length < 5) return true;
    const forcas = equipe.map(forcaDe).sort((a, b) => b - a);
    const ref = Math.max(1, forcas[1] ?? forcas[0]);
    return forcas.some((f) => f < ref * 0.5);
  }

  // Preço do NPC é o que define o "fator de captura": espécie barata enche o
  // time muito mais rápido. Usado só enquanto o time está incompleto.
  function precoDaHunt(h) {
    if (!S.especies?.get) return Infinity;
    let menor = Infinity;
    for (const e of (h.especies || [])) {
      const esp = S.especies.get(Number(e.pokeId));
      const p = num(esp?.priceNpc ?? esp?.sellValue);
      if (p > 0 && p < menor) menor = p;
    }
    return menor;
  }

  // Hunt por dinheiro: dentro da faixa que o nível aguenta, a que paga mais
  // por captura (sellValue da espécie). Sem isso o farm escolhe por XP e
  // acaba catando bicho de 250 de ouro com bola de 130.
  function huntOuro(maxNivel = Infinity) {
    if (!S.especies?.get) return null;
    carregarLootDePedras();
    const nv = num(S.eu.level);
    if (!nv) return null;
    // Time furado não segura hunt do nível: com 1 vivo o alvo cai ~12 níveis.
    // Sem isso a melhor nota (Eevee) wipeia o time e o farm vira ping-pong no Centro.
    const vivos = (S.eu.pokemons || []).filter((p) => p.slot != null && num(p.hp) > 0).length;
    const folga = Math.max(0, 5 - vivos) * 8;
    const teto = Math.min(nv, maxNivel, Math.max(5, nv - folga));
    const piso = Math.max(1, Math.min(teto - 30, teto));
    // Paga por segundo, não por bicho: divide o preço pelo HP da espécie.
    // Bicho de 30.000 com 840 de vida rende menos/hora que um de 20.000 com 400.
    const valor = (h) => {
      let maior = 0;
      for (const e of (h.especies || [])) {
        const esp = S.especies.get(Number(e.pokeId));
        const p = num(esp?.sellValue);
        if (!p) continue;
        const hp = Math.max(20, num(esp?.baseHp) || 60);
        // Drop de pedra entra como receita esperada por abate: um estágio 3
        // (50%) rende bem mais que um estágio 1 (20%) com o mesmo sellValue.
        const esperada = S.chancePedra ? num(S.chancePedra(e.pokeId)) * num(cfg.pedraValor) : 0;
        const nota = (p + esperada) / hp;
        if (nota > maior) maior = nota;
      }
      return maior;
    };
    return huntsLiberadas()
      .filter((h) => num(h.nivel) >= piso && num(h.nivel) <= teto)
      .map((h) => ({ h, nota: valor(h) }))
      .filter((x) => x.nota > 0)
      .sort((a, b) => b.nota - a.nota)[0]?.h || null;
  }

  // Menor sellValue da hunt atual: o piso do que um arremesso pode render.
  function valorDaHunt(slug = S.eu?.huntSlug) {
    const h = S.hunts?.find((x) => x.slug === slug);
    if (!h || !S.especies?.get) return 0;
    let menor = Infinity;
    for (const e of (h.especies || [])) {
      const v = num(S.especies.get(Number(e.pokeId))?.sellValue);
      if (v > 0 && v < menor) menor = v;
    }
    return menor === Infinity ? 0 : menor;
  }

  function huntFacil() {
    if (!S.especies?.get) return null;
    const nv = num(S.eu.level);
    const piso = Math.max(1, nv - 5);
    // vantagem de tipo vence preço: bater 2x mata rápido e rende mais arremesso/minuto.
    return huntsLiberadas()
      .filter((h) => num(h.nivel) >= piso && num(h.nivel) <= nv)
      .map((h) => ({ h, nota: notaDaHunt(h) }))
      .sort((a, b) => b.nota - a.nota || precoDaHunt(a.h) - precoDaHunt(b.h))[0]?.h || null;
  }

  function huntMaisFracaQue(slug) {
    const ref = num(S.hunts.find((h) => h.slug === slug)?.nivel) || Infinity;
    return huntsLiberadas()
      .filter((h) => h.slug !== slug && num(h.nivel) < ref)
      .sort((a, b) => num(b.nivel) - num(a.nivel))[0] || null;
  }

  function melhorHunt() {
    const forte = huntMaisForte();
    if (!forte || forte.slug === S.eu.huntSlug) return null;
    return forte;
  }

  // Farm agressivo: mantém no alvo mais forte que o nível libera. Se o time
  // começar a cair demais (3 mortes em 90s), desce um degrau e segura 3 min
  // antes de tentar subir de novo. Também garante as automações do servidor
  // (poção, revive, retorno) e a venda automática do depot ligadas.
  function farmMorreu(peso = 1) {
    if (!cfg.farmAgressivo) return;
    const agoraMs = agora();
    S.farmMortes = S.farmMortes.filter((t) => agoraMs - t < 90_000);
    for (let i = 0; i < peso; i++) S.farmMortes.push(agoraMs);
    if (S.farmMortes.length < 3) return;
    S.farmMortes = [];
    // Com a hunt por ouro ligada, "mais fraca" é a próxima que ainda paga —
    // cair pro Caterpie de 80 de ouro joga fora o motivo de estar farmando.
    const refNv = num(S.hunts.find((h) => h.slug === S.eu.huntSlug)?.nivel) || Infinity;
    const pagaMenos = cfg.huntPorOuro ? huntOuro(refNv - 1) : null;
    const fraca = pagaMenos || huntMaisFracaQue(S.eu.huntSlug);
    if (!fraca) return;
    cfg.huntAlvo = fraca.slug;
    S.farmClimbAte = agoraMs + 180_000;
    S.ultimaTentativaHunt = 0;
    S.trocaAceitaEm = 0;
    salvarCfg();
    log(`⬇ Difícil demais (mortes seguidas): caindo pra ${fraca.nome} Nv${fraca.nivel}`, 'warn');
  }

  function farmAuto() {
    if (!cfg.farmAgressivo || !cfg.ligado || !S.pronto) return;
    if (agora() - S.farmAutomacoesEm > 10_000) {
      S.farmAutomacoesEm = agora();
      configurarAutomacoes();
    }
    if (!naHunt() || !S.eu.huntSlug) return;
    if (agora() < S.farmClimbAte) return;
    let forte = huntMaisForte();
    let porTipoEscolhida = false;
    let porOuro = false;
    if (cfg.prefereTipo) {
      const vantajosa = huntVantajosa();
      if (vantajosa) { forte = vantajosa; porTipoEscolhida = true; }
    }
    if (cfg.huntPorOuro) {
      const pagaMais = huntOuro();
      if (pagaMais) { forte = pagaMais; porTipoEscolhida = false; porOuro = true; }
    }
    const capturando = cfg.capturaPrimeiro && timeRuim();
    if (capturando && !porTipoEscolhida && !porOuro) {
      // sem hunt com vantagem de tipo: fica na hunt de espécie mais barata.
      // se a atual já é a mais barata, não troca (sem ping-pong entre hunts).
      const atualH = S.hunts.find((h) => h.slug === S.eu.huntSlug);
      const facil = huntFacil();
      forte = (facil && precoDaHunt(atualH) > precoDaHunt(facil)) ? facil : (atualH || forte);
    }
    if (!forte) return;
    const atual = S.hunts.find((h) => h.slug === S.eu.huntSlug);
    if (!capturando && !porTipoEscolhida && !porOuro && atual && num(forte.nivel) < num(atual.nivel)) return;
    // já está na hunt certa: limpa o alvo (e volta a avaliar no próximo tick)
    const alvoFinal = forte.slug === S.eu.huntSlug ? '' : forte.slug;
    if (cfg.huntAlvo === alvoFinal) return;
    cfg.huntAlvo = alvoFinal;
    salvarCfg();
    if (!alvoFinal) return;
    const trocandoPraFacil = capturando && forte !== huntMaisForte();
    const porTipo = !trocandoPraFacil && forte !== huntMaisForte();
    log(`${porOuro ? '💰 Hunt que paga mais' : trocandoPraFacil ? '🥎 Hunt fácil pra capturar' : porTipo ? '🧪 Hunt com vantagem de tipo' : '⬆ Hunt mais forte liberada'}: ${forte.nome} Nv${forte.nivel}`, 'ok');
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Trajetória automática: time, evolução, sucata e suprimentos
  // ───────────────────────────────────────────────────────────────────────────
  const forcaDe = (p) => num(p?.poder) || num(p?.level) * 10 * Math.max(1, num(p?.nota));

  // O que nunca vai pra venda: inicial, shiny, potencia 4/5 e nota alta.
  function podeDescartar(p) {
    if (!p || p.starter || p.shiny) return false;
    if (num(p.potencia) >= 4) return false;
    if (p.heldItemId != null) return false;
    if (num(p.nota) >= num(cfg.protegerNota)) return false;
    return true;
  }

  // Sair da EQUIPE (não da conta) é mais barato: vai pro Depot, não vira ouro.
  // Então potência 4 também sai quando o bicho é peso morto perto do melhor do time —
  // senão um Metapod potência 4 de poder 6 fica na frente morrendo pra sempre.
  function podeSairDoTime(p, melhorDoTime) {
    if (!p || p.starter || p.shiny) return false;
    if (num(p.potencia) >= 5) return false;
    if (p.heldItemId != null) return false;
    return forcaDe(p) < melhorDoTime * 0.5;
  }

  // Tem alguma coisa pra resolver no Depot? (vaga livre com reserva, sobra pra vender ou lote pra Oferenda)
  function timePendente() {
    if (!cfg.trajetoria || !S.pronto) return false;
    const elenco = S.eu.pokemons || [];
    const equipe = elenco.filter((p) => p.slot != null);
    const fora = elenco.filter((p) => p.slot == null);
    // Vaga livre não vale qualquer bicho: Nv1 de poder 3 morre em todo golpe, come
    // revive e ocupa slot. Só compensa a viagem se alguém de fora chega a 30% do melhor.
    const melhorDaEquipe = Math.max(1, ...equipe.map(forcaDe));
    if (equipe.length < 5 && fora.some((p) => forcaDe(p) >= melhorDaEquipe * 0.3)) return true;
    // Vender sozinho não paga a viagem (cada ida pode custar 10% do XP do nível).
    // Acumula sucata no Depot — que não tem limite — e vende tudo de uma vez quando
    // passar da reserva com folga.
    if (fora.filter(podeDescartar).length > num(cfg.manterReserva) + 3) return true;
    // Alguém do Depot realmente passa o mais fraco do time: vale a viagem.
    // A regra precisa ser a MESMA do timeAuto, senão a viagem acontece e nada troca.
    if (fora.length) {
      const falta = pedrasNecessarias();
      const guardarPraPedra = (p) => (p.tipos || []).some((tp) => falta.has(tp) && fodderPara(tp).length < 5);
      const ativoId = num(S.eu.activeId);
      const melhorDoTime = Math.max(1, ...equipe.map((p) => forcaDe(p)));
      const fraco = equipe.filter((p) => podeSairDoTime(p, melhorDoTime) && p.id !== ativoId).sort((a, b) => forcaDe(a) - forcaDe(b))[0];
      const melhorFora = fora
        .filter((p) => !marcarRecente(p) && !guardarPraPedra(p))
        .sort((a, b) => forcaDe(b) - forcaDe(a))[0];
      const vale = fraco && melhorFora && (forcaDe(fraco) < melhorDoTime * 0.5
        ? forcaDe(melhorFora) > forcaDe(fraco)
        : forcaDe(melhorFora) > forcaDe(fraco) * 1.3);
      if (vale) return true;
    }
    return temLoteDeOferenda();
  }

  // Pedras de evolução que o time ainda precisa, por tipo (no máximo 2 de cada).
  function pedrasNecessarias() {
    const falta = new Map();
    if (!S.pedras || !S.itensPorNome || !(S.especies instanceof Map)) return falta;
    for (const p of (S.eu.pokemons || [])) {
      if (p.slot == null) continue;               // só quem está no time
      let esp = S.especies.get(Number(p.speciesId));
      // longe da evolução não conta: senão todo tipo do time vira "necessário" e trava a venda
      if (num(esp?.evolveLevel) - num(p.level) > 12) continue;
      for (let passo = 0; passo < 3 && esp?.evolvesToId; passo++) {
        const tipo = String(esp.type1 || '').toUpperCase();
        const nomePedra = S.pedras[tipo];
        const alvo = S.especies.get(Number(esp.evolvesToId));
        const itemId = nomePedra ? S.itensPorNome.get(nomePedra) : null;
        if (!alvo || !itemId) break;
        const jaContado = num(falta.get(tipo));
        if (num(S.eu.items?.[itemId]) <= jaContado && jaContado < 2) falta.set(tipo, jaContado + 1);
        esp = alvo;
      }
    }
    return falta;
  }

  // Candidatos a virar oferenda: sobra do Depot, do tipo que falta e descartável.
  function fodderPara(tipo, liberar = false) {
    const lista = (S.eu.pokemons || [])
      .filter((p) => podeDescartar(p) && (p.tipos || []).includes(tipo) && !S.ofertaEnviada.has(p.id))
      .sort((a, b) => forcaDe(a) - forcaDe(b));
    return liberar ? dividirPorLocal(lista) : lista;
  }

  function temLoteDeOferenda() {
    if (!cfg.autoOferenda) return false;
    for (const tipo of pedrasNecessarias().keys()) if (fodderPara(tipo).length >= 5) return true;
    return false;
  }

  // Oferenda: 5 bichos do mesmo tipo = pedra daquele tipo (100%). Só roda no Centro.
  function tickOferenda() {
    if (!cfg.trajetoria || !cfg.autoOferenda || !cfg.ligado || !S.pronto) return;
    if (!(S.especies instanceof Map)) { carregarDadosEvolucao(); return; }
    if (S.ofertaEnviada.size) {
      for (const [id, em] of S.ofertaEnviada) {
        if (agora() - em > 300_000 || !(S.eu.pokemons || []).some((p) => p.id === id)) S.ofertaEnviada.delete(id);
      }
    }
    if (S.ofertaBase && agora() - S.ofertaBase.em > 1_500) {
      const id = S.itensPorNome?.get(S.pedras?.[S.ofertaBase.tipo]);
      if (id && num(S.eu.items?.[id]) > S.ofertaBase.antes) log(`💎 Pedra ${S.pedras[S.ofertaBase.tipo]} obtida na Oferenda`, 'ok');
      S.ofertaBase = null;
    }
    if (!S.eu.noCentro) return;
    if (agora() - S.ofertaEm < 8_000) return;
    for (const tipo of pedrasNecessarias().keys()) {
      const lote = fodderPara(tipo, true).slice(0, 5);
      if (lote.length < 5) continue;
      S.ofertaEm = agora();
      S.ofertaBase = { tipo, antes: num(S.eu.items?.[S.itensPorNome.get(S.pedras[tipo])]), em: agora() };
      for (const p of lote) S.ofertaEnviada.set(p.id, agora());
      enviar({ t: 'oferenda.girar', pokemonIds: lote.map((p) => p.id) });
      log(`🎰 Oferenda: 5 de ${tipo} tentando a pedra`, 'warn');
      return;
    }
  }

  // Sucata: captura descartável vira giro de Oferenda (20% de pedra por bicho)
  // em vez de ir pro NPC por 80–350 de ouro. Só no Centro, que é onde o
  // servidor aceita a oferenda, e em lote de até 10 de uma vez.
  function sucataDescartavel() {
    return (S.eu.pokemons || [])
      .filter((p) => !p.shiny && !S.ofertaEnviada.has(p.id)
        && podeDescartar(p) && num(S.especies.get(Number(p.speciesId))?.sellValue) < 800)
      .sort((a, b) => forcaDe(a) - forcaDe(b));
  }

  // Separa o que já está fora do time do que ainda precisa sair; quem está
  // preso vai sendo tirado um por vez (o servidor quer dois pacotes por bicho).
  function dividirPorLocal(lista) {
    const prontos = lista.filter((p) => p.slot == null && !travadoNaCaixa(p));
    const preso = lista.find((p) => p.slot != null || travadoNaCaixa(p));
    if (preso) tirarDoTime(preso);
    return prontos;
  }

  function tickSucata() {
    if (!cfg.autoSucata || !cfg.ligado || !S.pronto) return;
    if (!S.eu.noCentro) return;
    if (S.ofertaEnviada.size) {
      for (const [id, em] of S.ofertaEnviada) {
        if (agora() - em > 120_000 || !(S.eu.pokemons || []).some((p) => p.id === id)) S.ofertaEnviada.delete(id);
      }
    }
    if (agora() - S.sucataEm >= 8_000) {
      const lote = dividirPorLocal(sucataDescartavel()).slice(0, 10);
      if (lote.length) {
        S.sucataEm = agora();
        for (const p of lote) S.ofertaEnviada.set(p.id, agora());
        enviar({ t: 'oferenda.girar', pokemonIds: lote.map((p) => p.id) });
        log(`🎰 Oferenda: ${lote.length} sucata(s) na roleta (20% de pedra cada)`, 'warn');
      }
    }
    // O que ainda sobra e tem valor vai pro NPC: com a sucata ligada o autoVenda
    // do servidor fica desligado, senão ele vende o lixo antes da roleta.
    if (agora() - num(S.sucataVendaEm) < 4_000) return;
    const sobra = dividirPorLocal((S.eu.pokemons || [])
      .filter((p) => podeDescartar(p) && !S.ofertaEnviada.has(p.id)
        && num(S.especies.get(Number(p.speciesId))?.sellValue) >= 800))
      .slice(0, 2);
    if (!sobra.length) return;
    S.sucataVendaEm = agora();
    for (const p of sobra) enviar({ t: 'shop.sellPokemon', pokemonId: p.id });
  }

  function marcarTime(p) {
    S.timeEnviado.set(p.id, agora());
  }
  function marcarRecente(p) {
    return agora() - num(S.timeEnviado.get(p.id)) < 25_000;
  }

  function carregarDadosEvolucao() {
    if (S.especies?.size) return;
    if (S.especies === 'carregando') return;
    S.especies = 'carregando';
    fetch('/assets/creatures.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((criaturas) => {
        const lista = Array.isArray(criaturas) ? criaturas : (criaturas?.creatures || []);
        const mapa = new Map();
        const porNome = new Map();
        for (const e of lista) {
          const id = Number(e?.pokeId ?? e?.id);
          if (id) mapa.set(id, e);
          // O corpo na hunt só traz o nome; sem este índice não dá para saber
          // quanto a espécie paga e a conta da bola fica cega.
          if (e?.name) porNome.set(String(e.name).toLowerCase(), e);
        }
        S.especies = mapa.size ? mapa : null;
        S.especiesPorNome = porNome.size ? porNome : null;
      })
      .catch(() => { S.especies = null; });

    fetch('/assets/items.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((itens) => {
        const nomes = new Map();
        for (const it of (itens?.items || [])) if (it?.name) nomes.set(it.name, Number(it.id));
        S.itensPorNome = nomes;
      })
      .catch(() => {});

    fetch('/shared/pedras-evolucao.mjs').then((r) => (r.ok ? r.text() : '')).catch(() => '')
      .then((mod) => {
        const pedras = {};
        const bloco = String(mod).match(/PEDRA_POR_TIPO\s*=\s*\{([\s\S]*?)\}/);
        if (bloco) {
          for (const linha of bloco[1].split('\n')) {
            const kv = linha.match(/([A-Z]+)\s*:\s*'([^']+)'/);
            if (kv) pedras[kv[1]] = kv[2];
          }
        }
        S.pedras = pedras;
      })
      .catch(() => {});
  }

  // Mantém sempre os 5 melhores em campo, manda o resto pra venda.
  // O ativo é quem leva porrada e quem mata. Se o jogo deixou um fraco na frente
  // (slot 0 vago recebe quem chega), troca pelo mais forte antes de sair do Centro.
  function tickAtivo() {
    if (!cfg.trajetoria || !cfg.ligado || !S.pronto) return;
    if (!S.eu.noCentro) return;
    if (agora() - num(S.ativoEm) < 4_000) return;
    const equipe = (S.eu.pokemons || []).filter((p) => p.slot != null && num(p.hp) > 0);
    if (equipe.length < 2) return;
    const melhor = equipe.sort((a, b) => forcaDe(b) - forcaDe(a))[0];
    const ativo = equipe.find((p) => p.id === num(S.eu.activeId));
    if (!melhor || melhor.id === num(S.eu.activeId)) return;
    if (ativo && forcaDe(ativo) >= forcaDe(melhor) * 0.85) return;
    S.ativoEm = agora();
    enviar({ t: 'team.active', pokemonId: melhor.id });
    log(`⚔ ${melhor.nome} (poder ${forcaDe(melhor)}) assume a frente`, 'warn');
  }

  function timeAuto() {
    if (!cfg.trajetoria || !cfg.ligado || !S.pronto) return;
    if (!S.politicaTraj) {
      S.politicaTraj = true;
      cfg.comprarAte = Math.max(num(cfg.comprarAte), 150);
      cfg.ouroMinimo = Math.max(num(cfg.ouroMinimo), 20_000);
      cfg.reserva = Math.max(num(cfg.reserva), 20);
      cfg.modoBola = 'maxima';
      cfg.capturaAgressiva = true;
      cfg.respeitarTeto = false;
      cfg.soShiny = false;
      salvarCfg();
      pintarTudo();
    }
    if (!S.eu.noCentro) return;   // troca de time só vale no Depot (Centro Pokémon)
    if (agora() - S.timeEm < 2_500) return;
    const elenco = S.eu.pokemons || [];
    const equipe = elenco.filter((p) => p.slot != null);
    const fora = elenco.filter((p) => p.slot == null);
    const descartaveis = fora.filter(podeDescartar);
    const falta = pedrasNecessarias();
    const guardarPraPedra = (p) => (p.tipos || []).some((tp) => falta.has(tp) && fodderPara(tp).length < 5);

    // 1) completa vaga livre com o mais forte disponível (qualquer um, inclusive os "protegidos")
    if (equipe.length < 5) {
      const livres = [0, 1, 2, 3, 4].filter((s) => !equipe.some((p) => Number(p.slot) === s));
      // Bicho anunciado em gemas não volta pro time: se voltar, o anúncio quebra.
      const entra = fora.filter((p) => !marcarRecente(p) && !S.anunciados?.has(p.id))
        .sort((a, b) => forcaDe(b) - forcaDe(a))[0];
      // A mesma regra do timePendente: vaga vazia com peso morto (Nv1) só atrapalha.
      const melhorDaEquipe = Math.max(1, ...equipe.map(forcaDe));
      const serve = entra && (!equipe.length || forcaDe(entra) >= melhorDaEquipe * 0.3);
      if (livres.length && serve) {
        // slot 0 é a frente: o mais forte do Depot toma a vaga da frente, não a última
        const maisForteDoTime = equipe.sort((a, b) => forcaDe(b) - forcaDe(a))[0];
        const slot = livres.includes(0) && (!maisForteDoTime || forcaDe(entra) >= forcaDe(maisForteDoTime))
          ? 0 : livres[livres.length - 1];
        S.timeEm = agora();
        marcarTime(entra);
        enviar({ t: 'team.move', pokemonId: entra.id, slot });
        log(`🧩 ${entra.nome} Nv${entra.level} entrou no time (poder ${forcaDe(entra)})`, 'ok');
        return;
      }
    }

    // 2) troca o mais fraco (que NÃO seja o ativo — o ativo não sai durante o combate)
    const ativoId = num(S.eu.activeId) || equipe.find((p) => Number(p.slot) === 0)?.id;
    const melhorDoTime = Math.max(1, ...equipe.map((p) => forcaDe(p)));
    const fraco = equipe.filter((p) => podeSairDoTime(p, melhorDoTime) && p.id !== ativoId).sort((a, b) => forcaDe(a) - forcaDe(b))[0];
    const melhor = fora.filter((p) => !marcarRecente(p) && !guardarPraPedra(p) && !S.anunciados?.has(p.id))
      .sort((a, b) => forcaDe(b) - forcaDe(a))[0];
    // peso morto (< metade do melhor) sai por qualquer coisa melhor; time saudável só
    // troca quando o ganho é real (1,3x), pra não ficar chacoalhando a equipe.
    const valeTrocar = fraco && melhor && (forcaDe(fraco) < melhorDoTime * 0.5
      ? forcaDe(melhor) > forcaDe(fraco)
      : forcaDe(melhor) > forcaDe(fraco) * 1.3);
    if (valeTrocar) {
      S.timeEm = agora();
      marcarTime(fraco);
      enviar({ t: 'team.move', pokemonId: fraco.id, slot: null });
      log(`🔁 ${melhor.nome} (poder ${forcaDe(melhor)}) passa o ${fraco.nome} (poder ${forcaDe(fraco)})`, 'warn');
      return;
    }

    // 3) vende a sobra do depot, mantendo uma reserva e guardando o lote da Oferenda
    const sobra = descartaveis
      .filter((p) => !marcarRecente(p) && !S.ofertaEnviada.has(p.id) && !guardarPraPedra(p))
      .sort((a, b) => forcaDe(a) - forcaDe(b));
    if (sobra.length > num(cfg.manterReserva)) {
      const p = sobra[0];
      S.timeEm = agora();
      marcarTime(p);
      enviar({ t: 'team.move', pokemonId: p.id, slot: null });
      setTimeout(() => {
        enviar({ t: 'shop.sellPokemon', pokemonId: p.id });
        log(`💱 Vendeu ${p.nome} Nv${p.level} (poder ${forcaDe(p)})`, 'warn');
      }, 700);
    }
  }

  // Pedra de evolução: compra no mercado de itens quando alguém do time está perto
  // de evoluir e a pedra do tipo falta. Oferenda é o plano B; o mercado é garantido.
  function pedraProxima() {
    if (!S.pedras || !S.itensPorNome || !(S.especies instanceof Map)) return null;
    for (const p of (S.eu.pokemons || [])) {
      if (p.slot == null || p.shiny) continue;
      const esp = S.especies.get(Number(p.speciesId));
      if (!esp?.evolvesToId) continue;
      const falta = num(esp.evolveLevel) - num(p.level);
      if (falta > 6 || falta < 0) continue;
      const itemId = S.itensPorNome.get(S.pedras[String(esp.type1 || '').toUpperCase()] || '');
      if (!itemId || num(S.eu.items?.[itemId]) > 0) continue;
      return { itemId, nome: p.nome };
    }
    return null;
  }

  function comprarPedraAuto() {
    if (!cfg.trajetoria || !cfg.ligado || !S.pronto) return;
    if (agora() - num(S.pedraCompraEm) < 20_000) return;
    const alvo = pedraProxima();
    if (!alvo) return;
    const guarda = Math.max(num(cfg.ouroMinimo), 25_000);
    const lista = S.pedraListas;
    if (!lista || lista.itemId !== alvo.itemId || agora() - lista.em > 20_000) {
      if (agora() - num(S.pedraPedidoEm) < 6_000) return;
      S.pedraPedidoEm = agora();
      enviar({ t: 'market.item', itemId: alvo.itemId, moeda: 'gold' });
      return;
    }
    const oferta = (lista.linhas || [])
      .filter((l) => num(l.qtd) > 0 && num(l.preco) > 0 && num(l.preco) + guarda <= num(S.eu.gold))
      .sort((a, b) => num(a.preco) - num(b.preco))[0];
    S.pedraCompraEm = agora();
    if (!oferta) return;
    S.pedraListas = null;
    enviar({ t: 'market.comprar', id: oferta.id, qtd: 1, preco: num(oferta.preco), moeda: 'gold' });
    log(`💎 Comprando pedra de ${alvo.nome} por ${num(oferta.preco)} ouro`, 'ok');
  }

  function evoluirAuto() {    if (!cfg.trajetoria || !cfg.ligado || !S.pronto) return;
    if (agora() - S.evoEm < 10_000) return;
    S.evoEm = agora();
    if (!(S.especies instanceof Map)) { carregarDadosEvolucao(); return; }
    if (!S.pedras || !S.itensPorNome) return;

    for (const p of S.eu.pokemons || []) {
      const esp = S.especies.get(Number(p.speciesId));
      const alvo = S.especies.get(Number(esp?.evolvesToId));
      if (!esp || !alvo) continue;
      if (num(p.level) < num(esp.evolveLevel)) continue;
      const tipo = String(esp.type1 || '').toUpperCase();
      let pedraId = null;
      let fragId = null;
      let fragCusto = 0;
      if (p.shiny) {
        pedraId = S.shinyStone?.pedras?.find((x) => x.tipo === tipo)?.itemId ?? null;
        fragId = S.shinyStone?.fragmentoId ?? null;
        fragCusto = num(S.shinyStone?.custo);
      } else {
        const pedra = S.pedras[tipo];
        pedraId = pedra ? S.itensPorNome.get(pedra) : null;
      }
      if (!pedraId || num(S.eu.items?.[pedraId]) < 1) continue;
      if (fragId && num(S.eu.items?.[fragId]) < fragCusto) continue;
      if (agora() - num(S.evoEnviado.get(p.id)) < 30_000) continue;
      S.evoEnviado.set(p.id, agora());
      enviar({ t: 'pokemon.evoluir', pokemonId: p.id, alvoId: Number(esp.evolvesToId) });
      log(`🧬 Evoluindo ${p.nome} Nv${p.level}${p.shiny ? ' ✨' : ''}`, 'ok');
      return;
    }
  }

  // Poções do jogo: [id, preço NPC, cura]. Preço é o npcPrice, não o priceGold.
  const POCAO = [[204, 1500, 3000], [203, 800, 1000], [202, 400, 400], [201, 150, 150], [200, 50, 60]];

  function ativoAtual() {
    return (S.eu.pokemons || []).find((p) => p.id === num(S.eu.activeId)) || {};
  }

  // Poção: a mais barata que cobre o buraco do limiar (ou 1,6x a maior porrada vista).
  // Encher a barra inteira desperdiça frasco; frasco menor que o buraco faz curar de novo
  // no golpe seguinte e vira esteira de poção.
  function pocaoEscolhida() {
    const max = Math.max(num(ativoAtual().maxHp), num(S.heroi.max), 1);
    const limiar = Math.min(0.92, Math.max(0.5, num(S.eu.automation?.hpLimiar) || 0.85));
    const buraco = max * (1 - limiar);
    const golpe = Math.min(num(S.maiorDano) || 0, max * 0.25) || max * 0.08;
    const alvo = Math.min(max * 0.35, Math.max(buraco, golpe * 1.2, 20));
    const cabe = POCAO.filter(([, , cura]) => cura >= alvo).sort((a, b) => a[1] - b[1])[0];
    return cabe || POCAO[0];
  }

  // Ordem de uso: a escolhida primeiro, depois as mais fortes que ainda têm estoque.
  function idsDePocao() {
    const max = Math.max(num(ativoAtual().maxHp), num(S.heroi.max), 1);
    const [escolhida] = pocaoEscolhida();
    const uteis = POCAO
      .filter(([id, , cura]) => id !== escolhida && num(S.eu.items?.[id]) > 0 && cura >= max * 0.12)
      .map(([id]) => id);
    return [escolhida, ...uteis];
  }

  // Repõe poção e revive sem torrar o ouro. Bola já é tratada por comprarBolas.
  function suprimentosAuto() {
    if (!cfg.autoSuprimentos || !cfg.ligado || !S.pronto) return;
    if (agora() - S.suprimentosEm < 15_000) return;
    S.suprimentosEm = agora();
    const ouro = num(S.eu.gold);
    const guarda = Math.max(num(cfg.ouroMinimo), 8_000);
    const comprar = (id, preco, alvo, nome, conta = null) => {
      // Poção conta o estoque de TODOS os tamanhos: senão as 49 Poke Potion velhas
      // não entram na conta e ele compra 16 Ultra Potion por cima delas.
      const tem = conta ? conta.reduce((s, i) => s + num(S.eu.items?.[i]), 0) : num(S.eu.items?.[id]);
      if (tem >= alvo * 0.75) return false;
      const qtd = Math.min(alvo - tem, Math.max(1, Math.floor((ouro - guarda) / preco)));
      if (qtd < 1) return false;
      enviar({ t: 'shop.buy', kind: 'item', id, qty: qtd });
      S.eu.items = { ...(S.eu.items || {}), [id]: tem + qtd };
      S.eu.gold = Math.max(0, ouro - preco * qtd);
      if (qtd >= 5) log(`🧪 Comprou ${qtd}x ${nome} (${preco * qtd} ouro)`, 'warn');
      return true;
    };
    // Estoque proporcional ao time: 40 poções com 1 bicho é 15 mil parados no chão
    // e refil de 6.800 a cada 30 s. Com 1 membro, 8 poções bastam.
    const alvoPocao = 6 * Math.max(1, (S.eu.pokemons || []).filter((p) => p.slot != null).length);
    const [idPocao, precoPocao] = pocaoEscolhida();
    if (comprar(idPocao, precoPocao, alvoPocao, `Poção ${idPocao}`, POCAO.map(([i]) => i))) return;
    // Revive comum levanta com 10% do HP — em bicho de vida alta ele cai no golpe
    // seguinte e a automação de revive queima o estoque inteiro. Max Revive vem cheio.
    const maxTime = Math.max(1, ...(S.eu.pokemons || []).filter((p) => p.slot != null).map((p) => num(p.maxHp)));
    if (maxTime >= 250) {
      if (comprar(206, 2500, 2, 'Max Revive')) return;
      if (comprar(205, 600, 4, 'Revive')) return;
      return;
    }
    if (comprar(205, 600, 8, 'Revive')) return;
  }

  // Marcos de progressão: só registra no log quando o jogador chega neles.
  function marcosDeProgressao() {
    if (!S.pronto) return;
    const nv = num(S.eu.level);
    const marcos = [
      [50, 'Lv50: market liberado — dá pra comprar e vender Pokémon'],
      [100, 'Lv100: hunts de Vileplume/Ninetales liberadas'],
      [150, 'Lv150: Ginásio e PvP liberados — começa o endgame'],
    ];
    for (const [n, texto] of marcos) {
      if (nv >= n && !S.marcos[n]) {
        S.marcos[n] = true;
        log(`🏁 ${texto}`, 'ok');
      }
    }
  }

  // Centro: se morrer e o revive nativo não levantar, vai curar e volta.
  function tickCentro() {
    if (!cfg.autoCentro || !cfg.ligado || !S.pronto) return;
    const ativo = ativoAtual();
    const hp = num(ativo.hp ?? S.heroi.hp);
    const max = Math.max(1, num(ativo.maxHp ?? S.heroi.max));
    if (S.eu.noCentro) {
      S.centroIndo = false;
      S.centroChegou ||= agora();
      if (hp < max && agora() - S.ultimaCura > 3_000) {
        S.ultimaCura = agora();
        enviar({ t: 'centro.curar' });
      } else if (hp >= max && agora() - S.ultimaVolta > 6_000) {
        // Só sai do Centro se não tem nada pra organizar (ou se já organizou e o
        // tempo passou sem nada mudar — evita ficar preso quando o Depot não ajuda).
        if (timePendente() && agora() - S.centroChegou < 25_000) return;
        // volta já na hunt escolhida
        const slug = cfg.huntAlvo || S.eu.huntSlug;
        if (!slug) return;
        S.ultimaVolta = agora();
        S.ultimaTentativaHunt = agora();
        S.centroChegou = 0;
        S.desistiuEm = 0;
        enviar({ t: 'hunt.select', slug });
        if (!S.voltandoCentro) {
          S.voltandoCentro = true;
          log(`↩ Voltando pra hunt${cfg.huntAlvo ? ` (${cfg.huntAlvo})` : ''} depois da cura`, 'warn');
        }
      }
      return;
    }
    S.voltandoCentro = false;

    // Ida ao Centro. O botão do jogo "ir ao centro" é grátis mas só abre ~3s depois
    // do último dano; "desistir" abre na hora e cobra 10% do XP do nível. Então:
    // tenta o caminho grátis primeiro e só desiste se ficar 9s sem conseguir sair.
    if (S.centroIndo && agora() - num(S.ultimoCentro) > 30_000) S.centroIndo = false;
    const querCentro = timePendente() && naHunt() && (S.centroIndo || agora() - S.ultimoCentro > 45_000);
    if (querCentro) {
      if (!S.centroIndo) {
        S.centroIndo = true;
        S.ultimoCentro = agora();
        S.ultimoCentroIr = 0;
        S.desistiuEm = 0;
        S.esperandoCentro = false;
        log('🧰 Indo ao Centro organizar o time', 'warn');
      }
      if (!S.desistiuEm && !S.esperandoCentro && agora() - num(S.ultimoCentro) > 9_000) {
        S.desistiuEm = agora();
        enviar({ t: 'centro.desistir' });
        log('🧰 Centro demorou a abrir: desistindo do combate (10% do XP do nível)', 'warn');
        return;
      }
      if (agora() - num(S.ultimoCentroIr) > (S.desistiuEm ? 3_500 : 2_200)) {
        S.ultimoCentroIr = agora();
        enviar({ t: 'centro.ir' });
      }
      return;
    }

    if (!naHunt() || !S.mortoDesde) return;
    if (agora() - S.mortoDesde < 6_000) return;
    if (agora() - S.ultimoCentro < 30_000) return;
    S.ultimoCentro = agora();
    enviar({ t: 'centro.ir' });
    log('💤 Sem revive: indo ao Centro curar', 'warn');
  }

  // Recompensa diária do passe (grátis), uma tentativa por dia.
  function passeDiario() {
    if (!cfg.autoPasse || !cfg.ligado || !S.pronto) return;
    if (!S.eu.passe) return;
    if (num(S.eu.level) < 10) return;
    const dia = new Date().toISOString().slice(0, 10);
    if (S.passeTentado === dia) return;
    S.passeTentado = dia;
    enviar({ t: 'passe.resgatar' });
    log('🎁 Resgatando recompensa diária do passe', 'ok');
  }

  // Prey do dia: usa a roletada grátis e escolhe a espécie da hunt atual.
  // O bônus é decidido na roletada; o cliente só escolhe a espécie.
  function preyDiario() {
    if (!cfg.autoPrey || !cfg.ligado || !S.pronto) return;
    if (num(S.eu.level) < 5) return;
    const dia = new Date(agora() + 3 * 3_600_000).toISOString().slice(0, 10);
    if (S.preyDia === dia) return;

    const p = S.eu.automation?.prey;
    if (!p || p.dia !== dia) {
      if (S.preyRoletou !== dia) {
        S.preyRoletou = dia;
        enviar({ t: 'prey.roletar', cartela: 0, categoria: 'tudo', dia, n: 1 });
        log('🎯 Roletando prey grátis do dia', 'ok');
      }
      return;
    }
    const c = p.cartelas?.[0];
    if (!c || !Array.isArray(c.lista) || c.pk != null || !c.bonus) return;
    if (S.preyEscolheu === dia) return;

    const hunt = S.hunts.find((h) => h.slug === S.eu.huntSlug);
    if (!hunt) return; // espera a hunt atual carregar
    const meus = new Set((hunt?.especies || []).map((e) => Number(e.pokeId)));
    const alvo = c.lista.find((id) => meus.has(Number(id))) ?? c.lista[0];
    if (!alvo) return;

    S.preyEscolheu = dia;
    S.preyDia = dia;
    enviar({ t: 'prey.escolher', cartela: 0, dia, pk: Number(alvo) });
    log(`🎯 Prey travada: espécie ${alvo} (+${c.bonus} ${c.est}★)`, 'ok');
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Boss: entrada ignorando nível
  // ───────────────────────────────────────────────────────────────────────────
  // O pacote `boss.entrar` não confere o nível de treinador (só o token), enquanto
  // `boss.auto` confere. Medido em 06/12/2026: Articuno 300, Rayquaza 3.100,
  // Kyurem 22.700, Eternatus 120.350 e Okidogi 179.500 responderam todos
  // "precisa de 1× Boss Token" na conta nível 43, sem citar nível.
  const BOSS_TOKEN_ID = 70000;

  function tokensBoss() { return num(S.eu.items?.[BOSS_TOKEN_ID]); }

  function tickBossEntrada() {
    const p = S.bossEntrada;
    if (!p) return;
    if (agora() < p.em) return;
    if (!S.eu.noCentro) { S.bossEntrada = { ...p, em: agora() + 4_000 }; return; }
    S.bossEntrada = null;
    enviar({ t: 'boss.entrar', key: p.key });
    S.bossEntradaEm = agora();
    log(`👹 Entrando em ${p.key} (nível ignorado) — tokens: ${tokensBoss()}`, 'ok');
  }

  function entrarBossDireto(key) {
    const k = String(key || '').trim();
    if (!k) { log('Informe a key do boss.', 'warn'); return false; }
    if (tokensBoss() < 1) { log(`Sem Boss Token (${tokensBoss()}): não dá para entrar.`, 'err'); return false; }
    if (agora() - num(S.bossEntradaEm) < 4_000) return false;
    if (!S.eu.noCentro) {
      enviar({ t: 'centro.ir' });
      S.bossEntrada = { key: k, em: agora() + 1_500 };
      log(`Indo ao Centro para desafiar ${k}...`, 'warn');
      return true;
    }
    enviar({ t: 'boss.entrar', key: k });
    S.bossEntradaEm = agora();
    log(`👹 Entrando em ${k} (nível ignorado) — tokens: ${tokensBoss()}`, 'ok');
    return true;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Revenda: compra no piso do mercado e anuncia com margem
  // ───────────────────────────────────────────────────────────────────────────
  // A taxa do ouro é 15% (/shared/taxa-mercado.mjs, TAXA_GOLD). A Water Stone
  // tem média de 7 dias em 116.174 e piso em 50.000: comprar a 52.000 e anunciar
  // a 95.000 deixa ~28.700 líquidos por unidade. Anúncio em retenção (2 min) não
  // serve para comprar, por isso a compra só olha oferta já liberada.
  const TAXA_MERCADO = 0.15;

  function revendaLiquido(preco) { return Math.floor(num(preco) * (1 - TAXA_MERCADO)); }

  function revendaAuto() {
    if (!cfg.autoRevenda || !cfg.ligado || !S.pronto) return;
    // As ofertas baratas nascem com 2 min de retenção e são snipadas no segundo em
    // que liberam, então o laço é curto: 1,5 s.
    if (agora() - num(S.revendaEm) < 1_500) return;
    const item = num(cfg.revendaItem);
    const max = num(cfg.revendaMax);
    const venda = num(cfg.revendaVenda);
    if (!item || !max || !venda) return;
    if (revendaLiquido(venda) <= max) {
      if (!S.revendaAvisoEm || agora() - S.revendaAvisoEm > 60_000) {
        S.revendaAvisoEm = agora();
        log(`Revenda: venda a ${venda} não cobre a compra a ${max} com a taxa de 15%.`, 'warn');
      }
      return;
    }

    // fase 2 — a lista de ofertas chegou: ou compra o piso, ou anuncia o estoque
    const listas = S.revendaListas;
    if (listas && listas.itemId === item) {
      S.revendaListas = null;
      const oferta = listas.linhas
        .filter((a) => a.moeda === 'gold' && num(a.compravelEm) <= agora() && num(a.preco) <= max)
        .sort((a, b) => num(a.preco) - num(b.preco))[0];
      if (oferta && num(S.eu.gold) >= num(oferta.preco)) {
        S.revendaEm = agora();
        enviar({ t: 'market.comprar', id: oferta.id, qtd: 1, preco: num(oferta.preco), moeda: 'gold', sorteioUi: 1 });
        log(`🛒 Revenda: comprei 1× por ${num(oferta.preco)} (anuncio a ${venda})`, 'ok');
        return;
      }
      const estoque = num(S.eu.items?.[item]);
      if (estoque > 0) {
        S.revendaEm = agora();
        enviar({
          t: 'market.criar', tipo: 'item', itemId: item, pokemonId: null,
          casaId: null, bicicletaId: null, qtd: estoque, preco: venda,
          moeda: 'gold', dias: 3, dm: false,
        });
        log(`🏷 Revenda: anunciei ${estoque}× por ${venda} (líquido ${revendaLiquido(venda)})`, 'ok');
        if (S.eu.items) S.eu.items[item] = 0; // o estado volta com o estoque já abatido
      }
      return;
    }

    S.revendaEm = agora();
    enviar({ t: 'market.item', itemId: item, moeda: 'gold' });
  }

  // PvP Ranqueado: o jogo só oferece fila automática para VIP, mas o botão de
  // entrar na fila é livre. Mantém a fila armada — o PR do mês é o que paga
  // gemas (metade da comissão do mercado vai para os 2.000 primeiros).
  function pvpAuto() {
    if (!cfg.autoPvp || !cfg.ligado || !S.pronto || !S.socket) return;
    if (agora() - num(S.pvpEm) < 20_000) return;
    S.pvpEm = agora();
    enviar({ t: 'pvp.info' });
    if (S.pvp?.fila?.na) return;
    const ids = (S.eu.pokemons || []).filter((p) => p.slot != null).map((p) => p.id);
    if (!ids.length) return;
    const chave = ids.join(',');
    if (S.pvpTimeSalvo !== chave) {
      enviar({ t: 'pvp.time.salvar', pokemonIds: ids, casas: {} });
      S.pvpTimeSalvo = chave;
    }
    enviar({ t: 'pvp.fila.entrar' });
  }

  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  async function pisoDePedra(itemId, moeda) {
    S.pedraListas = null;
    enviar({ t: 'market.item', itemId, moeda });
    await dormir(1_200);
    const l = S.pedraListas;
    if (!l || l.itemId !== itemId || agora() - l.em > 6_000) return null;
    const precos = l.linhas
      .filter((a) => a.moeda === moeda && a.vendedor !== S.eu.nick)
      .map((a) => num(a.preco)).filter((p) => p > 0);
    return precos.length ? Math.min(...precos) : null;
  }

  // Sobra de pedra vira caixa. O preço sai da vitrine ao vivo, não da média da
  // mochila (que é histórica e deixou tudo encalhado por 13 h). Ouro quando o
  // piso paga pelo menos 3.000; senão gemas, que é o que compra bicho P5.
  async function venderPedrasAuto() {
    if (!cfg.autoPedras || !cfg.ligado || !S.pronto || !S.socket) return;
    if (S.pedraVendaOcupado) return;
    if (agora() - num(S.pedraVendaEm) < 120_000) return;
    S.pedraVendaOcupado = true;
    try {
      const guardar = new Map();
      for (const [tipo, qtd] of pedrasNecessarias()) {
        const id = Number(S.itensPorNome.get(S.pedras[tipo]));
        if (id) guardar.set(id, qtd);
      }
      const pedraIds = new Set(Object.values(S.pedras || {})
        .map((n) => Number(S.itensPorNome.get(n))).filter(Boolean));
      enviar({ t: 'market.meus' });
      await dormir(1_200);
      const abertos = new Set((S.meusAnuncios?.linhas || [])
        .filter((l) => l.estado === 'aberto').map((l) => Number(l.itemId)));
      S.pedraPresa ??= {};
      const lista = [];
      for (const [k, v] of Object.entries(S.eu.items || {})) {
        const id = Number(k);
        if (!pedraIds.has(id) || abertos.has(id)) continue;
        if (num(S.pedraPresa[id]) > agora()) continue;
        const qtd = num(v) - num(guardar.get(id));
        if (qtd > 0) lista.push({ id, qtd });
      }
      for (const c of lista.slice(0, 2)) {
        const pref = cfg.pedrasMoeda || 'auto';
        let moeda = 'gold';
        let preco = null;
        if (pref !== 'orb') {
          const minGold = await pisoDePedra(c.id, 'gold');
          if (minGold != null && (pref === 'gold' || minGold >= 3_000)) preco = Math.max(1, minGold - 1);
        }
        if (preco == null) {
          const minOrb = await pisoDePedra(c.id, 'orb');
          if (minOrb == null) continue;
          moeda = 'orb';
          preco = Math.max(2, minOrb - 1);
        }
        const antes = num(S.ultimoMarketCriado?.em);
        enviar({
          t: 'market.criar', tipo: 'item', itemId: c.id, pokemonId: null,
          casaId: null, bicicletaId: null, qtd: c.qtd, preco, moeda, dias: null, dm: false,
        });
        await dormir(1_500);
        if (num(S.ultimoMarketCriado?.em) > antes) {
          log(`🏷 Pedra ${c.id}: ${c.qtd}× por ${preco} ${moeda === 'gold' ? 'ouro' : 'gemas'}`, 'ok');
          if (S.eu.items) S.eu.items[c.id] = Math.max(0, num(S.eu.items[c.id]) - c.qtd);
        } else {
          S.pedraPresa[c.id] = agora() + 30 * 60_000;
          log(`Pedra ${c.id} travada no servidor; nova tentativa em 30 min.`, 'warn');
        }
      }
      S.pedraVendaEm = agora();
    } finally {
      S.pedraVendaOcupado = false;
    }
  }

  // Boss auto: liga a repetição do servidor no boss mais acessível que couber.
  function bossAuto() {
    if (!cfg.autoBoss || !cfg.ligado || !S.pronto) return;
    if (S.eu.boss?.auto) return;
    if (!S.eu.noCentro) return;
    if (tokensBoss() < 1) return;
    const espera = cfg.bossDireto ? 60_000 : 20_000;
    if (agora() - num(S.bossTentado) < espera) return;
    const nivel = num(S.eu.level);
    const lista = (S.eu.bossesJogaveis || []).filter((b) => b?.key);
    const pagaveis = lista.filter((b) => tokensBoss() >= num(b.entrada?.qtd || 1) && (cfg.bossDireto || num(b.minNivelTreinador ?? b.level) <= nivel));
    if (!pagaveis.length) return;
    const escolhido = cfg.bossDireto
      ? pagaveis.slice().sort((a, b) => num(b.minNivelTreinador ?? b.level) - num(a.minNivelTreinador ?? a.level))[0]
      : pagaveis.slice().sort((a, b) => num(a.minNivelTreinador ?? a.level) - num(b.minNivelTreinador ?? b.level))[0];
    S.bossTentado = agora();
    enviar({ t: 'boss.entrar', key: escolhido.key });
    log(`👹 Boss auto ${cfg.bossDireto ? '(nível ignorado) ' : ''}: ${escolhido.nome || escolhido.name || escolhido.key}`, 'ok');
  }

  aCada(tick, 200);

  // ───────────────────────────────────────────────────────────────────────────
  // Fallback por DOM (sem acesso ao WebSocket — ex.: colado no console)
  // ───────────────────────────────────────────────────────────────────────────
  function tickDom() {
    if (!vivoAinda()) return;
    if (S.modo !== 'dom' || !cfg.ligado) return;
    const painelCaidos = document.querySelector('#caidos');
    if (!painelCaidos || painelCaidos.classList.contains('hidden')) return;
    const linhas = [...document.querySelectorAll('#caidos-lista .caido')]
      .filter((l) => !cfg.respeitarTeto || !l.querySelector('.caido-teto'));
    if (!linhas.length) return;
    const limite = agora() - num(cfg.intervalo);
    if (S.ultimoArremesso > limite) return;

    if (cfg.modoBola === 'manual') {
      const nome = bolaPorId(cfg.bolaId)?.nome;
      const escolher = [...document.querySelectorAll('#caidos-bolas .caido-bola')]
        .find((b) => nome && b.title.startsWith(nome));
      if (escolher && !escolher.classList.contains('on')) escolher.click();
    }

    const alvo = cfg.shinyPrimeiro
      ? (linhas.find((l) => l.querySelector('.shiny, .caido-nome.shiny')) || linhas[0])
      : linhas[0];
    alvo?.click();
    S.ultimoArremesso = agora();
    S.stats.bolas++;
    pintarStats();
  }

  aCada(tickDom, 260);

  // ───────────────────────────────────────────────────────────────────────────
  // Interface
  // ───────────────────────────────────────────────────────────────────────────
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
    .painel {
      position: fixed; right: 14px; bottom: 14px; width: 326px;
      background: linear-gradient(180deg, #0d1413 0%, #0a0f0e 100%);
      color: #d8e6df; border: 1px solid #23352f; border-radius: 12px;
      box-shadow: 0 18px 48px -12px #000, inset 0 1px 0 #ffffff0d;
      font-size: 12px; z-index: 2147483646; overflow: hidden;
      user-select: none; pointer-events: auto;
    }
    .painel.min { width: 190px; }
    .painel.min .corpo { display: none; }
    .topo {
      display: flex; align-items: center; gap: 8px; padding: 9px 10px;
      background: #101a18; border-bottom: 1px solid #1c2b27; cursor: grab;
    }
    .topo:active { cursor: grabbing; }
    .marca { font-weight: 700; letter-spacing: .08em; font-size: 10.5px; color: #b6f24a; }
    .marca small { color: #5d7a70; letter-spacing: 0; font-weight: 400; }
    .status { margin-left: auto; display: flex; align-items: center; gap: 5px; font-size: 10px; color: #7f9a90; }
    .ponto { width: 7px; height: 7px; border-radius: 50%; background: #3f5a51; }
    .ponto.ok { background: #7fe06a; box-shadow: 0 0 8px #7fe06a99; }
    .ponto.warn { background: #e0c05a; }
    .ponto.err { background: #e06a6a; }
    .icone-bt {
      all: unset; cursor: pointer; color: #7f9a90; padding: 2px 4px; border-radius: 5px;
      line-height: 1; font-size: 13px;
    }
    .icone-bt:hover { background: #1c2b27; color: #cfe4da; }
    .corpo { padding: 10px; display: flex; flex-direction: column; gap: 7px; max-height: 64vh; overflow-y: auto; }
    .corpo::-webkit-scrollbar { width: 6px; }
    .corpo::-webkit-scrollbar-thumb { background: #23352f; border-radius: 3px; }

    .master {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border-radius: 8px; background: #0f1a17; border: 1px solid #1d2e29;
    }
    .master b { font-size: 12px; color: #e6f3ec; }
    .master span { display: block; color: #6d8a7f; font-size: 10px; margin-top: 2px; }
    .switch {
      position: relative; width: 42px; height: 22px; border-radius: 999px; border: 1px solid #2a423a;
      background: #1a2622; cursor: pointer; flex: none; transition: background .15s;
    }
    .switch::after {
      content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
      border-radius: 50%; background: #7f9a90; transition: transform .15s, background .15s;
    }
    .switch.on { background: #27451f; border-color: #4d7a35; }
    .switch.on::after { transform: translateX(20px); background: #b6f24a; }

    .sec { display: flex; flex-direction: column; gap: 6px; }
    .rot { font-size: 9.5px; letter-spacing: .12em; color: #5f7b71; text-transform: uppercase; }
    .linha { display: flex; align-items: center; gap: 6px; }

    .bolas { display: flex; gap: 5px; flex-wrap: wrap; }
    .bola {
      all: unset; cursor: pointer; display: flex; align-items: center; gap: 4px;
      padding: 4px 6px; border-radius: 7px; background: #101a18; border: 1px solid #1d2e29;
      font-size: 10px; color: #a9c0b6;
    }
    .bola img { width: 16px; height: 16px; image-rendering: pixelated; }
    .bola .q { color: #769084; }
    .bola.on { border-color: #6d9c3c; background: #1b2a1c; color: #d7f0b8; }
    .bola.off { opacity: .38; }

    input[type=range] { width: 100%; accent-color: #b6f24a; height: 16px; cursor: pointer; }
    input[type=number] {
      width: 64px; background: #101a18; color: #d8e6df; border: 1px solid #1d2e29;
      border-radius: 6px; padding: 3px 6px; font-size: 11px;
    }
    input[type=text] {
      flex: 1; min-width: 0; background: #101a18; color: #d8e6df; border: 1px solid #1d2e29;
      border-radius: 6px; padding: 4px 6px; font-size: 11px;
    }
    .chip {
      all: unset; cursor: pointer; padding: 4px 7px; border-radius: 6px; font-size: 10px;
      border: 1px solid #1d2e29; background: #101a18; color: #8aa79b;
    }
    .chip.on { border-color: #6d9c3c; background: #1b2a1c; color: #d7f0b8; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; }

    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; }
    .stat { background: #0e1715; border: 1px solid #1a2824; border-radius: 7px; padding: 5px 6px; }
    .stat b { display: block; font-size: 13px; color: #e6f3ec; }
    .stat span { font-size: 9px; color: #5f7b71; }
    .stat.sh b { color: #ffd45e; }

    .log {
      background: #070c0b; border: 1px solid #16211e; border-radius: 7px; padding: 6px;
      height: 72px; overflow-y: auto; font-size: 9.5px; line-height: 1.4; color: #8aa79b;
      user-select: text;
    }
    .log .l { display: flex; gap: 5px; }
    .log .h { color: #41564e; flex: none; }
    .log .m.ok { color: #a7d78f; }
    .log .m.err { color: #e08585; }
    .log .m.warn { color: #e0c05a; }
    .log .m.shiny { color: #ffd45e; }
    .vazio { color: #41564e; }

    .rodape { display: flex; gap: 5px; }
    .bt {
      all: unset; cursor: pointer; flex: 1; text-align: center; padding: 6px; border-radius: 6px;
      font-size: 10px; border: 1px solid #1d2e29; background: #101a18; color: #9ab5aa;
    }
    .bt:hover { border-color: #2f4a41; color: #d8ebe2; }
    .aviso { font-size: 9px; color: #4d6a60; line-height: 1.4; }
  `;

  const ICONE = {
    1: 'https://pokeidle.io/site/assets/ui/ball-poke.png',
    2: 'https://pokeidle.io/site/assets/ui/ball-great.png',
    3: 'https://pokeidle.io/img/ball-super.png',
    4: 'https://pokeidle.io/site/assets/ui/ball-ultra.png',
    5: 'https://pokeidle.io/img/ball-beast.png',
  };

  function manterVisivel() {
    if (!S.painel) return;
    const larg = S.painel.offsetWidth || 326;
    const alt = Math.min(S.painel.offsetHeight || 60, innerHeight);
    let x = parseFloat(S.painel.style.left);
    let y = parseFloat(S.painel.style.top);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x = Math.max(0, Math.min(x, innerWidth - larg));
    y = Math.max(0, Math.min(y, innerHeight - alt));
    S.painel.style.left = `${x}px`;
    S.painel.style.top = `${y}px`;
  }

  function montarPainel() {
    if (S.painel) {
      // a página pode trocar o <html>/<body> ou limpar a árvore: reata o HUD
      if (S.host && !S.host.isConnected) {
        document.documentElement.appendChild(S.host);
        manterVisivel();
      }
      return;
    }
    const host = document.createElement('div');
    host.id = 'pokeidle-cheat';
    const raiz = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;

    const painel = document.createElement('div');
    painel.className = 'painel' + (cfg.minimizado ? ' min' : '');
    painel.innerHTML = `
      <div class="topo">
        <span class="marca">POKÉIDLE <small>/ cheat</small></span>
        <span class="status"><span class="ponto" data-ponto></span><span data-status>aguardando</span></span>
        <button class="icone-bt" data-min title="Minimizar">—</button>
      </div>
      <div class="corpo">
        <div class="master">
          <div><b>Auto-catch</b><span>arremessa sozinho nos caídos</span></div>
          <div class="switch" data-master role="switch" aria-checked="true"></div>
        </div>

        <div class="sec">
          <span class="rot">bola</span>
          <div class="bolas" data-bolas></div>
          <div class="chips">
            <button class="chip" data-modo-eco>Bola econômica</button>
            <button class="chip" data-modo-max>Bola máxima</button>
            <button class="chip" data-comprar>Comprar bolas</button>
            <button class="chip" data-shiny>Shiny primeiro</button>
            <button class="chip" data-soshiny>Só shiny</button>
            <button class="chip" data-agress title="Arremessa em todo corpo caído, sem respeitar o teto, sempre com a bola mais forte">Captura agressiva</button>
            <button class="chip" data-teto>Respeitar teto</button>
          </div>
          <div class="rot" data-dica-bola></div>
          <div class="linha">
            <span class="rot">nível mín.</span>
            <input type="number" min="0" max="100000" step="1" data-nivel>
          </div>
        </div>

        <div class="sec">
          <span class="rot">ritmo — <span data-intervalo-txt></span>ms entre arremessos</span>
          <input type="range" min="120" max="1200" step="10" data-intervalo>
          <span class="rot">reserva (não usa abaixo de) — <span data-reserva-txt></span></span>
          <input type="range" min="0" max="200" step="1" data-reserva>
        </div>

        <div class="sec">
          <span class="rot">automações</span>
          <div class="chips">
            <button class="chip" data-farm title="Liga tudo: hunt mais forte, revive, poção, centro, venda e retorno">Farm agressivo</button>
            <button class="chip" data-traj title="Time dos 5 mais fortes, evolução com pedra, venda da sucata e reposição de poção/revive">Trajetória auto</button>
            <button class="chip" data-tipo title="Escolhe a hunt onde o time bate 2x e apanha menos (troca por tipo)">Hunt por tipo</button>
            <button class="chip" data-ouro title="Escolhe a hunt que paga mais por captura (sellValue/HP), na faixa que o nível aguenta">Hunt por ouro</button>
            <button class="chip" data-sucata title="No Centro, gira capturas descartáveis na Oferenda (20% de pedra cada) em vez de vender por 80–350">Oferenda sucata</button>
            <button class="chip" data-retorno>Voltar à hunt</button>
            <button class="chip" data-pocao>Poção auto</button>
            <button class="chip" data-revive>Revive auto</button>
            <button class="chip" data-venda>Vender capturas</button>
            <button class="chip" data-bike title="Equipa e compra a bike mais barata em gemas quando o saldo cobre">Bike auto</button>
            <button class="chip" data-gemas title="Anuncia no mercado, em gemas, pokemon Nv50+ com nota 3,5+ (é o caminho da bike)">Vender em gemas</button>
            <button class="chip" data-hunt>Hunt auto</button>
            <button class="chip" data-centro>Centro auto</button>
            <button class="chip" data-passe>Passe diário</button>
            <button class="chip" data-prey>Prey diário</button>
            <button class="chip" data-boss>Boss auto</button>
            <button class="chip" data-som>Som</button>
          </div>
          <div class="linha">
            <input type="text" data-hunt-alvo placeholder="slug da hunt (ex.: weedle)" spellcheck="false">
            <button class="chip" data-hunt-melhor title="Escolhe a hunt mais forte que seu nível libera">Melhor</button>
          </div>
          <div class="rot" data-dica-hunt></div>
        </div>

        <div class="sec">
          <span class="rot">quebras — <span data-boss-token>0</span> Boss Token</span>
          <div class="chips">
            <button class="chip" data-bossdireto title="boss.entrar não confere nível; boss.auto confere. Com o modo ligado o auto-boss escolhe o boss mais forte que o token paga">Boss sem nível</button>
            <button class="chip" data-boss-entrar title="Entra no boss do campo ao lado (exige 1 Boss Token e estar no Centro)">Entrar boss</button>
            <button class="chip" data-votar title="Abre o voto do IdleHub: 2 votos = 1 diamante, 1 voto por dia">Votar (diamante)</button>
            <button class="chip" data-revenda title="Compra no piso do mercado e anuncia com margem (a taxa do ouro é 15%)">Revenda auto</button>
          </div>
          <div class="linha">
            <input type="text" data-revenda-item placeholder="itemId (142 = Water Stone)" spellcheck="false">
            <input type="text" data-revenda-max placeholder="compra máx." spellcheck="false">
            <input type="text" data-revenda-venda placeholder="anuncia por" spellcheck="false">
          </div>
          <div class="rot" data-dica-revenda></div>
          <div class="linha">
            <input type="text" data-boss-key placeholder="key do boss (ex.: rayquaza)" spellcheck="false">
          </div>
          <div class="rot" data-dica-boss></div>
        </div>

        <div class="stats">
          <div class="stat"><b data-s-abates>0</b><span>abates</span></div>
          <div class="stat"><b data-s-capturas>0</b><span>capturas</span></div>
          <div class="stat sh"><b data-s-shinies>0</b><span>shinies</span></div>
          <div class="stat"><b data-s-falhas>0</b><span>falhas</span></div>
          <div class="stat"><b data-s-bolas>0</b><span>bolas</span></div>
          <div class="stat"><b data-s-time>0/5</b><span>time</span></div>
          <div class="stat"><b data-s-tempo>0:00</b><span>tempo</span></div>
          <div class="stat"><b data-s-ouro-min>0</b><span>ouro/min</span></div>
          <div class="stat"><b data-s-capt-h>0</b><span>capt./h</span></div>
        </div>

        <div class="log" data-log></div>
        <div class="rodape">
          <button class="bt" data-limpar>Limpar log</button>
          <button class="bt" data-reset>Zerar stats</button>
        </div>
        <div class="aviso">O cliente só manda o arremesso; queda, captura e drop são decididos pelo servidor.</div>
      </div>
    `;

    raiz.append(style, painel);
    document.documentElement.appendChild(host);
    S.painel = painel;
    S.host = host;

    // posição
    const pos = carregar(POS_KEY);
    if (Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      painel.style.left = `${pos.x}px`;
      painel.style.top = `${pos.y}px`;
      painel.style.right = 'auto';
      painel.style.bottom = 'auto';
      manterVisivel();
    }

    // arrastar
    const topo = painel.querySelector('.topo');
    let arrasto = null;
    topo.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button')) return;
      const r = painel.getBoundingClientRect();
      arrasto = { dx: ev.clientX - r.left, dy: ev.clientY - r.top };
      topo.setPointerCapture(ev.pointerId);
    });
    topo.addEventListener('pointermove', (ev) => {
      if (!arrasto) return;
      const x = Math.max(0, Math.min(innerWidth - painel.offsetWidth, ev.clientX - arrasto.dx));
      const y = Math.max(0, Math.min(innerHeight - 40, ev.clientY - arrasto.dy));
      painel.style.left = `${x}px`;
      painel.style.top = `${y}px`;
      painel.style.right = 'auto';
      painel.style.bottom = 'auto';
    });
    topo.addEventListener('pointerup', () => {
      if (!arrasto) return;
      arrasto = null;
      const r = painel.getBoundingClientRect();
      salvarPos(r.left, r.top);
    });

    // ações
    painel.querySelector('[data-min]').onclick = () => {
      cfg.minimizado = !cfg.minimizado;
      painel.classList.toggle('min', cfg.minimizado);
      salvarCfg();
    };
    painel.querySelector('[data-master]').onclick = () => {
      cfg.ligado = !cfg.ligado;
      salvarCfg();
      pintarTudo();
    };
    for (const [sel, campo] of [
      ['[data-shiny]', 'shinyPrimeiro'],
      ['[data-soshiny]', 'soShiny'],
      ['[data-agress]', 'capturaAgressiva'],
      ['[data-teto]', 'respeitarTeto'],
      ['[data-retorno]', 'autoRetorno'],
      ['[data-pocao]', 'autoPocao'],
      ['[data-revive]', 'autoRevive'],
      ['[data-venda]', 'autoVenda'],
      ['[data-bike]', 'autoBike'],
      ['[data-gemas]', 'autoGemas'],
      ['[data-hunt]', 'autoHunt'],
      ['[data-centro]', 'autoCentro'],
      ['[data-passe]', 'autoPasse'],
      ['[data-prey]', 'autoPrey'],
      ['[data-boss]', 'autoBoss'],
      ['[data-farm]', 'farmAgressivo'],
      ['[data-traj]', 'trajetoria'],
      ['[data-tipo]', 'prefereTipo'],
      ['[data-ouro]', 'huntPorOuro'],
      ['[data-sucata]', 'autoSucata'],
      ['[data-som]', 'som'],
    ]) {
      painel.querySelector(sel).onclick = () => {
        cfg[campo] = !cfg[campo];
        if ((campo === 'autoPocao' || campo === 'autoRevive' || campo === 'autoRetorno') && cfg[campo]) {
          autoSet({
            ...(campo === 'autoPocao' ? { autoPotion: true } : {}),
            ...(campo === 'autoRevive' ? { autoRevive: true } : {}),
            ...(campo === 'autoRetorno' ? { autoVoltarHunt: true } : {}),
          });
        }
        if (campo === 'autoVenda') enviar({ t: 'shop.autoVendaDepot', ativo: cfg.autoVenda });
        if (campo === 'capturaAgressiva' && cfg.capturaAgressiva) {
          cfg.ligado = true;
          cfg.autoComprar = true;
          cfg.modoBola = 'maxima';
          cfg.soShiny = false;
          cfg.respeitarTeto = false;
          cfg.reserva = Math.max(cfg.reserva, 20);
          cfg.comprarAte = Math.max(cfg.comprarAte, 400);
          cfg.ouroMinimo = Math.max(cfg.ouroMinimo, 20_000);
          log('🥎 Captura agressiva: todo corpo levado, sem teto, bola mais forte', 'ok');
        }
        if (campo === 'autoBike' && cfg.autoBike) { equiparBike(); S.bikeEm = 0; }
        if (campo === 'autoGemas' && cfg.autoGemas) {
          cfg.ligado = true;
          S.anuncioEm = 0;
          log('🏷 Venda em gemas ligada: Nv50+ nota 3,5+ vai pro mercado (bike a vista)', 'ok');
        }
        if (campo === 'autoHunt') {
          if (cfg.autoHunt && !cfg.huntAlvo) {
            const m = melhorHunt();
            if (m) cfg.huntAlvo = m.slug;
          }
          S.ultimaTentativaHunt = 0;
          S.trocaAceitaEm = 0;
          log(cfg.autoHunt ? `Troca de hunt ligada${cfg.huntAlvo ? ` (${cfg.huntAlvo})` : ' — escolha um alvo'}` : 'Troca de hunt desligada', 'warn');
        }
        if (campo === 'huntPorOuro' && cfg.huntPorOuro) {
          cfg.farmAgressivo = true;
          cfg.autoHunt = true;
          S.farmClimbAte = 0;
          S.trocaAceitaEm = 0;
          S.ultimaTentativaHunt = 0;
          const paga = huntOuro();
          if (paga) cfg.huntAlvo = paga.slug === S.eu.huntSlug ? '' : paga.slug;
          log(paga ? `💰 Hunt por ouro: ${paga.nome} Nv${paga.nivel}` : '💰 Hunt por ouro: nenhuma hunt liberada paga', paga ? 'ok' : 'warn');
        }
        if (campo === 'autoSucata') {
          // sucata precisa ver o bicho antes de virar ouro: desliga o autoVenda do servidor
          enviar({ t: 'shop.autoVendaDepot', ativo: cfg.autoSucata ? false : cfg.autoVenda });
          if (cfg.autoSucata) {
            cfg.ligado = true;
            cfg.autoCentro = true;
            S.sucataEm = 0;
            log('🎰 Oferenda sucata ligada: lixo vira giro no Centro, o resto vende no NPC', 'ok');
          }
        }
        if (campo === 'autoPasse' && cfg.autoPasse) S.passeTentado = '';
        if (campo === 'autoPrey' && cfg.autoPrey) { S.preyDia = ''; S.preyRoletou = ''; S.preyEscolheu = ''; }
        if (campo === 'autoBoss') {
          S.bossTentado = 0;
          if (cfg.autoBoss) bossAuto();
          else enviar({ t: 'boss.auto', ativo: false, key: S.eu.boss?.autoKey ?? null });
        }
        if (campo === 'trajetoria') {
          if (cfg.trajetoria) {
            cfg.ligado = true;
            cfg.farmAgressivo = true;
            cfg.autoHunt = true;
            cfg.autoRetorno = true;
            cfg.autoVenda = true;
            cfg.autoSuprimentos = true;
            cfg.capturaPrimeiro = true;
            cfg.capturaAgressiva = true;
            cfg.respeitarTeto = false;
            cfg.soShiny = false;
            cfg.autoPocao = true;
            cfg.autoRevive = true;
            cfg.autoCentro = true;
            cfg.intervalo = Math.min(cfg.intervalo, 220);
            cfg.comprarAte = Math.max(cfg.comprarAte, 400);
            cfg.ouroMinimo = Math.max(cfg.ouroMinimo, 20_000);
            cfg.reserva = Math.max(cfg.reserva, 20);
            cfg.modoBola = 'maxima';
            S.timeEm = 0;
            S.evoEm = 0;
            S.suprimentosEm = 0;
            const forte = huntMaisForte();
            if (forte) cfg.huntAlvo = forte.slug;
            autoSet({ autoPotion: true, autoRevive: true, autoVoltarHunt: true });
            enviar({ t: 'shop.autoVendaDepot', ativo: true });
            log('🧭 Trajetória auto ligada: 5 melhores no time, evolução, sucata vendida e suprimentos repostos', 'ok');
          } else {
            log('Trajetória auto desligada', 'warn');
          }
        }
        if (campo === 'farmAgressivo') {
          if (cfg.farmAgressivo) {
            cfg.ligado = true;
            cfg.autoHunt = true;
            cfg.autoRetorno = true;
            cfg.autoCentro = true;
            cfg.autoPocao = true;
            cfg.autoRevive = true;
            cfg.autoVenda = true;
            cfg.intervalo = Math.min(cfg.intervalo, 220);
            cfg.comprarAte = Math.max(cfg.comprarAte, 120);
            S.farmMortes = [];
            S.farmClimbAte = 0;
            S.ultimaTentativaHunt = 0;
            S.trocaAceitaEm = 0;
            const forte = huntMaisForte();
            if (forte) cfg.huntAlvo = forte.slug;
            autoSet({ autoPotion: true, autoRevive: true, autoVoltarHunt: true });
            enviar({ t: 'shop.autoVendaDepot', ativo: true });
            log(`🔥 Farm agressivo ligado${forte ? ` — alvo ${forte.nome} Nv${forte.nivel}` : ''}`, 'ok');
          } else {
            log('Farm agressivo desligado', 'warn');
          }
        }
        if (campo === 'som' && cfg.som) bipe(880, 0.08);
        salvarCfg();
        pintarTudo();
      };
    }
    painel.querySelector('[data-modo-eco]').onclick = () => {
      cfg.modoBola = 'economica';
      salvarCfg();
      pintarTudo();
    };
    painel.querySelector('[data-modo-max]').onclick = () => {
      cfg.modoBola = 'maxima';
      salvarCfg();
      pintarTudo();
    };
    painel.querySelector('[data-comprar]').onclick = () => {
      cfg.autoComprar = !cfg.autoComprar;
      if (cfg.autoComprar) { S.ultimaCompra = 0; comprarBolas(); }
      salvarCfg();
      pintarTudo();
    };
    const intervalo = painel.querySelector('[data-intervalo]');
    intervalo.value = cfg.intervalo;
    intervalo.oninput = () => {
      cfg.intervalo = num(intervalo.value);
      painel.querySelector('[data-intervalo-txt]').textContent = cfg.intervalo;
      salvarCfg();
    };
    const reserva = painel.querySelector('[data-reserva]');
    reserva.value = cfg.reserva;
    reserva.oninput = () => {
      cfg.reserva = num(reserva.value);
      painel.querySelector('[data-reserva-txt]').textContent = cfg.reserva;
      salvarCfg();
    };
    const nivel = painel.querySelector('[data-nivel]');
    nivel.value = cfg.nivelMin;
    nivel.oninput = () => { cfg.nivelMin = num(nivel.value); salvarCfg(); };
    const alvoHunt = painel.querySelector('[data-hunt-alvo]');
    alvoHunt.value = cfg.huntAlvo;
    alvoHunt.oninput = () => { cfg.huntAlvo = alvoHunt.value.trim(); S.ultimaTentativaHunt = 0; S.trocaAceitaEm = 0; salvarCfg(); pintarHunt(); };
    painel.querySelector('[data-hunt-melhor]').onclick = () => {
      const m = melhorHunt();
      if (!m) return log('Nenhuma hunt liberada acima da atual', 'warn');
      cfg.huntAlvo = m.slug;
      alvoHunt.value = m.slug;
      S.ultimaTentativaHunt = 0;
      S.trocaAceitaEm = 0;
      salvarCfg();
      pintarTudo();
      log(`Alvo definido: ${m.nome} Nv${m.nivel}`, 'ok');
    };
    const bossKey = painel.querySelector('[data-boss-key]');
    bossKey.value = cfg.bossKey;
    bossKey.oninput = () => { cfg.bossKey = bossKey.value.trim(); salvarCfg(); pintarBoss(); };
    painel.querySelector('[data-bossdireto]').onclick = () => {
      cfg.bossDireto = !cfg.bossDireto;
      salvarCfg();
      pintarTudo();
      log(cfg.bossDireto ? 'Boss sem nível: o auto-boss vai pegar o mais forte que o token paga' : 'Boss sem nível desligado: volta a respeitar o nível', cfg.bossDireto ? 'ok' : 'warn');
    };
    painel.querySelector('[data-boss-entrar]').onclick = () => {
      if (!cfg.bossKey) return log('Digite a key do boss antes.', 'warn');
      entrarBossDireto(cfg.bossKey);
    };
    painel.querySelector('[data-votar]').onclick = () => {
      const nick = S.eu.nick || '';
      const url = `https://idlehub.io/votar/pokeidle-io${nick ? `?jogador=${encodeURIComponent(nick)}` : ''}`;
      window.open(url, '_blank', 'noopener');
      log('Voto aberto: 2 votos = 1 diamante, 1 por dia.', 'ok');
    };
    painel.querySelector('[data-limpar]').onclick = () => { S.log = []; pintarLog(); };
    painel.querySelector('[data-reset]').onclick = () => {
      S.stats = { inicio: agora(), abates: 0, capturas: 0, falhas: 0, shinies: 0, bolas: 0, ouro: 0 };
      pintarStats();
    };

    document.addEventListener('keydown', (ev) => {
      if (ev.altKey && ev.key.toLowerCase() === 'k') {
        painel.style.display = painel.style.display === 'none' ? '' : 'none';
      }
    });

    pintarTudo();
    log('Cheat carregado. Faça login para começar.', 'warn');
  }

  function setStatus(txt, tom = '') {
    if (!S.painel) return;
    const el = S.painel.querySelector('[data-status]');
    const ponto = S.painel.querySelector('[data-ponto]');
    if (el) el.textContent = txt;
    if (ponto) ponto.className = `ponto ${tom}`;
  }

  function pintarTudo() {
    if (!S.painel) return;
    S.painel.querySelector('[data-master]').classList.toggle('on', cfg.ligado);
    S.painel.querySelector('[data-master]').setAttribute('aria-checked', String(cfg.ligado));
    S.painel.querySelector('[data-shiny]').classList.toggle('on', cfg.shinyPrimeiro);
    S.painel.querySelector('[data-soshiny]').classList.toggle('on', cfg.soShiny);
    S.painel.querySelector('[data-agress]').classList.toggle('on', cfg.capturaAgressiva);
    S.painel.querySelector('[data-teto]').classList.toggle('on', cfg.respeitarTeto);
    S.painel.querySelector('[data-retorno]').classList.toggle('on', cfg.autoRetorno);
    S.painel.querySelector('[data-pocao]').classList.toggle('on', cfg.autoPocao);
    S.painel.querySelector('[data-revive]').classList.toggle('on', cfg.autoRevive);
    S.painel.querySelector('[data-venda]').classList.toggle('on', cfg.autoVenda);
    S.painel.querySelector('[data-bike]').classList.toggle('on', cfg.autoBike);
    S.painel.querySelector('[data-gemas]').classList.toggle('on', cfg.autoGemas);
    S.painel.querySelector('[data-hunt]').classList.toggle('on', cfg.autoHunt);
    S.painel.querySelector('[data-centro]').classList.toggle('on', cfg.autoCentro);
    S.painel.querySelector('[data-passe]').classList.toggle('on', cfg.autoPasse);
    S.painel.querySelector('[data-prey]').classList.toggle('on', cfg.autoPrey);
    S.painel.querySelector('[data-boss]').classList.toggle('on', cfg.autoBoss);
    S.painel.querySelector('[data-farm]').classList.toggle('on', cfg.farmAgressivo);
    S.painel.querySelector('[data-traj]').classList.toggle('on', cfg.trajetoria);
    S.painel.querySelector('[data-tipo]').classList.toggle('on', cfg.prefereTipo);
    S.painel.querySelector('[data-ouro]').classList.toggle('on', cfg.huntPorOuro);
    S.painel.querySelector('[data-sucata]').classList.toggle('on', cfg.autoSucata);
    S.painel.querySelector('[data-modo-eco]').classList.toggle('on', cfg.modoBola === 'economica');
    S.painel.querySelector('[data-modo-max]').classList.toggle('on', cfg.modoBola === 'maxima');
    S.painel.querySelector('[data-comprar]').classList.toggle('on', cfg.autoComprar);
    S.painel.querySelector('[data-som]').classList.toggle('on', cfg.som);
    S.painel.querySelector('[data-bossdireto]').classList.toggle('on', cfg.bossDireto);
    pintarBoss();
    S.painel.querySelector('[data-intervalo-txt]').textContent = cfg.intervalo;
    S.painel.querySelector('[data-reserva-txt]').textContent = cfg.reserva;
    pintarHunt();
    pintarBolas();
    pintarStats();
    pintarCena();
  }

  function pintarBoss() {
    if (!S.painel) return;
    const tok = S.painel.querySelector('[data-boss-token]');
    if (tok) tok.textContent = tokensBoss();
    const dica = S.painel.querySelector('[data-dica-boss]');
    if (!dica) return;
    if (!tokensBoss()) dica.textContent = 'sem Boss Token: compre no mercado ou derrube um boss';
    else dica.textContent = `${tokensBoss()} token(s) — entrada liberada em qualquer nível`;
  }

  function pintarHunt() {
    const dica = S.painel?.querySelector('[data-dica-hunt]');
    if (!dica) return;
    const nome = (slug) => S.hunts.find((h) => h.slug === slug)?.nome || slug;
    const atual = S.eu.huntSlug ? nome(S.eu.huntSlug) : '—';
    dica.textContent = cfg.huntAlvo
      ? `agora: ${atual} → alvo: ${nome(cfg.huntAlvo)}`
      : `agora: ${atual} · sem alvo`;
  }

  function pintarBolas() {
    const host = S.painel?.querySelector('[data-bolas]');
    if (!host) return;
    const dica = S.painel.querySelector('[data-dica-bola]');
    const alvo = candidatos()[0] || null;
    if (!S.catalogo.length) {
      host.textContent = 'login necessário';
      if (dica) dica.textContent = '';
      return;
    }
    host.textContent = '';
    const disponiveis = S.catalogo.filter((b) => qtdBola(b.id) > 0);
    if (!disponiveis.length) {
      const vazio = document.createElement('span');
      vazio.className = 'vazio';
      vazio.textContent = cfg.autoComprar ? 'sem bolas — comprando…' : 'sem bolas';
      host.appendChild(vazio);
    }
    for (const b of disponiveis) {
      const q = qtdBola(b.id);
      const bt = document.createElement('button');
      bt.className = 'bola' + (cfg.modoBola === 'manual' && b.id === cfg.bolaId ? ' on' : '');
      const ch = alvo ? chanceEstimada(alvo, b) : null;
      bt.title = `${b.nome} — ${b.catchRate}% de eficiência${ch ? ` · ${(ch * 100).toFixed(2)}% de captura` : ''}`;
      const img = document.createElement('img');
      img.src = ICONE[b.id] || ICONE[1];
      img.alt = '';
      const nome = document.createElement('span');
      nome.textContent = b.nome.replace(/ ?ball$/i, '').trim() || b.nome;
      const qtd = document.createElement('span');
      qtd.className = 'q';
      qtd.textContent = q;
      bt.append(img, nome, qtd);
      bt.onclick = () => {
        cfg.bolaId = b.id;
        cfg.modoBola = 'manual';
        salvarCfg();
        pintarTudo();
      };
      host.appendChild(bt);
    }
    if (!dica) return;
    const escolhida = alvo ? bolaEscolhida(alvo) : null;
    const ch = escolhida ? chanceEstimada(alvo, escolhida) : null;
    const ouro = num(S.eu.gold);
    if (!ch) {
      dica.textContent = alvo ? `alvo: ${alvo.nome} Nv${alvo.level} · chance ainda desconhecida` : 'sem alvo no chão';
    } else {
      const media = Math.ceil(1 / ch);
      dica.textContent = `${escolhida.nome}: ${(ch * 100).toFixed(2)}% · ~${media} arremessos por captura · ouro: ${ouro}`;
    }
  }

  function pintarStats() {
    if (!S.painel) return;
    const s = S.stats;
    S.painel.querySelector('[data-s-abates]').textContent = s.abates;
    S.painel.querySelector('[data-s-capturas]').textContent = s.capturas;
    S.painel.querySelector('[data-s-shinies]').textContent = s.shinies;
    S.painel.querySelector('[data-s-falhas]').textContent = s.falhas;
    S.painel.querySelector('[data-s-bolas]').textContent = s.bolas;
    const equipe = (S.eu.pokemons || []).filter((p) => p.slot != null).length;
    S.painel.querySelector('[data-s-time]').textContent = `${equipe}/5`;
    const seg = Math.floor((agora() - s.inicio) / 1000);
    S.painel.querySelector('[data-s-tempo]').textContent =
      `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`;
    // Caixa real (compra de bola entra como negativo), janela de 10 min.
    const g = num(S.eu.gold);
    S.amostrasOuro ??= [];
    const ult = S.amostrasOuro[S.amostrasOuro.length - 1];
    if (!ult || ult.g !== g) S.amostrasOuro.push({ t: agora(), g });
    S.amostrasOuro = S.amostrasOuro.filter((a) => agora() - a.t < 600_000);
    const pri = S.amostrasOuro[0];
    const min = pri ? Math.max(1 / 60, (agora() - pri.t) / 60_000) : 0;
    const taxa = pri && S.amostrasOuro.length > 1 ? (g - pri.g) / min : 0;
    const fmt = (v) => Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v));
    S.painel.querySelector('[data-s-ouro-min]').textContent = `${taxa >= 0 ? '+' : ''}${fmt(taxa)}`;
    S.painel.querySelector('[data-s-capt-h]').textContent = seg > 30 ? (s.capturas / (seg / 3600)).toFixed(1) : '0';
  }
  aCada(() => { if (!vivoAinda()) return; pintarStats(); pintarCena(); pintarBolas(); pintarHunt(); }, 1000);

  function pintarCena() {
    if (!S.painel) return;
    if (!S.pronto) {
      setStatus(S.socket ? 'conectado' : 'aguardando login', S.socket ? 'warn' : '');
      return;
    }
    const hunt = S.hunts.find((h) => h.slug === S.eu.huntSlug);
    const nome = hunt?.nome || (S.eu.noCentro ? 'Centro' : S.eu.torre ? 'Torre' : S.cena || '—');
    const hp = Math.round((S.heroi.hp / Math.max(1, S.heroi.max)) * 100);
    setStatus(`${nome} · HP ${hp}%`, hp < 30 ? 'warn' : 'ok');
  }

  function pintarLog() {
    const host = S.painel?.querySelector('[data-log]');
    if (!host) return;
    if (!S.log.length) {
      host.innerHTML = '<span class="vazio">sem eventos ainda</span>';
      return;
    }
    host.textContent = '';
    for (const l of S.log) {
      const linha = document.createElement('div');
      linha.className = 'l';
      const h = document.createElement('span');
      h.className = 'h';
      h.textContent = l.hora;
      const m = document.createElement('span');
      m.className = `m ${l.tom}`;
      m.textContent = l.msg;
      linha.append(h, m);
      host.appendChild(linha);
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Boot
  // ───────────────────────────────────────────────────────────────────────────
  window.__POKEIDLE_CHEAT_DEBUG__ = { S, cfg, lerPacote, tick, bolasPossuidas, notaDaHunt, huntVantajosa, salvarCfg, comprarPedraAuto, pedraProxima, pocaoEscolhida, timeAuto, tickAtivo, farmMorreu, montarPainel, entrarBossDireto, tokensBoss, enviar, bolaEscolhida, valorDaHunt, huntOuro, huntFacil, tickAnuncio, comprarBikeAuto, elegivelVenda, venderPedrasAuto };
  function boot() {
    if (!/\/app/.test(location.pathname)) return;
    document.querySelector('#pokeidle-cheat')?.remove();
    montarPainel();
    // vigia: se o jogo remover o nó do HUD, ele volta sozinho
    aCada(() => {
      if (!vivoAinda()) return;
      if (!S.painel || !S.host?.isConnected) montarPainel();
    }, 1_500);
    addEventListener('resize', manterVisivel);
    setTimeout(() => {
      if (!S.socket) reloginParaSocket();
    }, 4_000);
    aCada(() => {
      if (!vivoAinda()) return;
      if (S.socket) return;
      if (!S.modo || S.modo === 'dom') { S.modo = 'dom'; setStatus('modo DOM', 'warn'); }
      reloginParaSocket();
    }, 30_000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
