/* Probe de protocolo PokeIdle — roda no console, na aba do jogo.
   Requer o userscript instalado (usa o socket real, não abre segundo socket). */
(() => {
  const D = window.__POKEIDLE_CHEAT_DEBUG__;
  if (!D?.S?.socket) return console.warn('userscript não está ativo nesta aba');
  const send = (o) => D.S.socket.send(JSON.stringify(o));
  const log = [];
  const orig = D.S.socket.onmessage;
  D.S.socket.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'erro') log.push({ erro: m.chave, params: m.params });
    if (['campo.init', 'estado', 'welcome'].includes(m.t)) log.push({ t: m.t, slug: m.slug });
    orig?.(ev);
  };
  const antes = { hunt: D.S.eu?.huntSlug, vip: !!D.S.eu?.loja?.vip, auto: D.S.eu?.automation };
  send({ t: 'auto.set', autoBallSemParar: true, autoBallAteCapturar: false, ballIds: [1] });
  setTimeout(() => { console.log('antes', antes); console.log('auto depois', D.S.eu?.automation); console.log('frames', log); }, 2000);
})();