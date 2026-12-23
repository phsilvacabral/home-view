// Comandos de quem anda: polegares no celular, teclado e mouse no computador.
// O resto do jogo só enxerga "para onde quer ir", "quanto virou" e "onde tocou".

const TECLAS = {
  KeyW: 'frente', ArrowUp: 'frente', KeyS: 'tras', ArrowDown: 'tras', KeyA: 'esquerda', KeyD: 'direita',
  ArrowLeft: 'viraE', ArrowRight: 'viraD', ShiftLeft: 'rapido', ShiftRight: 'rapido',
};
const VIRADA = 1.7;            // rad/s pelas setas
const RAIO = 54;               // px do centro do direcional até a borda
const TOQUE = { ms: 320, px: 11 };   // mais curto e mais parado que isso não é arrastar: é tocar em alguma coisa

export class Controles {
  /** tela: canvas; direcional: { anel, pino }; aoMudar: chamado quando há algo novo para processar.
   *  aoTocar(x, y): toque ou clique num ponto da tela (sem ponto: no meio, onde a pessoa olha). aoAgir(): tecla de abrir e fechar. */
  constructor(tela, direcional, aoMudar) {
    this.tela = tela; this.dir = direcional; this.avisa = aoMudar;
    this.ligado = false; this.teclas = new Set(); this.dg = this.dm = 0;
    this.polegar = null; this.olhar = null; this.preso = false; this.semTrava = false;
    this.usou = { andar: false, olhar: false };
    tela.addEventListener('pointerdown', e => this.desce(e));
    tela.addEventListener('pointermove', e => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) tela.addEventListener(t, e => this.sobe(e));
    tela.addEventListener('contextmenu', e => e.preventDefault());
    for (const t of ['touchstart', 'touchmove', 'gesturestart']) tela.addEventListener(t, e => { if (this.ligado) e.preventDefault(); }, { passive: false });
    addEventListener('keydown', e => this.tecla(e, true));
    addEventListener('keyup', e => this.tecla(e, false));
    addEventListener('blur', () => this.solta());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.solta(); });
    document.addEventListener('pointerlockchange', () => {
      this.preso = document.pointerLockElement === tela; if (this.preso) { this.jaPrendeu = true; this.olhar = null; }
      this.aoPrender?.(this.preso);
    });
    document.addEventListener('pointerlockerror', () => this.negado());
    document.addEventListener('mousemove', e => {
      if (!this.preso || !this.ligado) return;
      // alguns navegadores soltam um salto enorme logo depois de prender o mouse
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.vira(e.movementX * 0.0023, -e.movementY * 0.0023);
    });
  }

  /** Prende o mouse para olhar em volta. Onde o navegador não deixa, vale clicar e arrastar. */
  prende() {
    if (!this.tela.requestPointerLock) this.negado();
    if (this.semTrava || this.preso) return;
    try { this.tela.requestPointerLock()?.catch?.(() => this.negado()); } catch { this.negado(); }
  }
  negado() { if (this.jaPrendeu || this.semTrava) return; this.semTrava = true; this.aoPrender?.(false); }   // depois do Esc o navegador recusa por um instante: aí não conta
  liga(v) { this.ligado = v; if (!v) { this.solta(); if (this.preso) document.exitPointerLock?.(); } }
  solta() { this.teclas.clear(); this.polegar = this.olhar = null; this.desenha(); this.avisa(); }
  vira(g, m) { if (!g && !m) return; this.dg += g; this.dm += m; this.usou.olhar = true; this.avisa(); }

  /* toque e mouse */
  desce(e) {
    if (!this.ligado) return;
    this.tela.focus({ preventScroll: true });
    const agora = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    if (e.pointerType === 'mouse') {
      if (e.button) return;
      if (this.preso) { this.aoTocar?.(); return; }
      this.prende();
      this.olhar = { id: e.pointerId, x: e.clientX, y: e.clientY, k: 0.0042, desde: this.semTrava ? agora : null };
    } else {
      const w = this.tela.clientWidth, h = this.tela.clientHeight;
      if (!this.polegar && e.clientX < w * 0.46 && e.clientY > h * 0.34) {
        this.polegar = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0, desde: agora }; this.desenha();
      } else if (!this.olhar) this.olhar = { id: e.pointerId, x: e.clientX, y: e.clientY, k: 0.0062, desde: agora };
      else return;
    }
    try { this.tela.setPointerCapture(e.pointerId); } catch { /* o ponteiro já saiu */ }
  }
  move(e) {
    if (this.polegar?.id === e.pointerId) {
      const p = this.polegar; let dx = e.clientX - p.x0, dy = e.clientY - p.y0; const d = Math.hypot(dx, dy);
      if (d > RAIO * 1.35) { const s = (d - RAIO * 1.35) / d; p.x0 += dx * s; p.y0 += dy * s; dx = e.clientX - p.x0; dy = e.clientY - p.y0; }   // o direcional acompanha o polegar
      const f = Math.min(1, Math.max(0, (Math.hypot(dx, dy) / RAIO - 0.12) / 0.88)), a = Math.atan2(dy, dx);
      p.x = Math.cos(a) * f; p.y = Math.sin(a) * f; if (f) this.usou.andar = true;
      this.desenha(); this.avisa();
    } else if (this.olhar?.id === e.pointerId) {
      const o = this.olhar, dx = e.clientX - o.x, dy = e.clientY - o.y; o.x = e.clientX; o.y = e.clientY;
      this.vira(dx * o.k, -dy * o.k);                            // como em jogo de primeira pessoa: dedo para a direita, olha para a direita
    }
  }
  sobe(e) {
    const d = (this.polegar?.id === e.pointerId ? this.polegar : this.olhar?.id === e.pointerId ? this.olhar : null)?.desde;
    if (this.polegar?.id === e.pointerId) { this.polegar = null; this.desenha(); this.avisa(); }
    if (this.olhar?.id === e.pointerId) this.olhar = null;
    if (d && e.type === 'pointerup' && e.timeStamp - d.t < TOQUE.ms && Math.hypot(e.clientX - d.x, e.clientY - d.y) < TOQUE.px) this.aoTocar?.(e.clientX, e.clientY);
  }
  desenha() {
    const { anel, pino } = this.dir, p = this.polegar;
    anel.classList.toggle('usando', !!p);
    anel.style.transform = p ? `translate(${p.x0 - anel.offsetLeft - anel.offsetWidth / 2}px,${p.y0 - anel.offsetTop - anel.offsetHeight / 2}px)` : '';
    pino.style.transform = p ? `translate(${p.x * RAIO}px,${p.y * RAIO}px)` : '';
  }

  /* teclado */
  tecla(e, baixa) {
    if (e.code === 'KeyE' && baixa && !e.repeat && this.ligado && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); this.aoAgir?.(); return; }
    const t = TECLAS[e.code]; if (!t || !this.ligado || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest?.('button,dialog') && e.code.startsWith('Arrow')) return;
    e.preventDefault();
    if (baixa === this.teclas.has(t)) return;
    baixa ? this.teclas.add(t) : this.teclas.delete(t);
    if (baixa && t !== 'rapido') this.usou[t.startsWith('vira') ? 'olhar' : 'andar'] = true;
    this.avisa();
  }

  /** Para onde quer ir agora. */
  get desejo() {
    const T = k => this.teclas.has(k) ? 1 : 0, p = this.polegar;
    return { frente: T('frente') - T('tras') - (p ? p.y : 0), lado: T('direita') - T('esquerda') + (p ? p.x : 0), rapido: this.teclas.has('rapido') };
  }
  /** Quanto virou desde a última leitura. */
  virou(dt) {
    const v = (this.teclas.has('viraD') ? 1 : 0) - (this.teclas.has('viraE') ? 1 : 0);
    const r = [this.dg + v * VIRADA * dt, this.dm]; this.dg = this.dm = 0; return r;
  }
  get ativo() { return this.teclas.size > 0 || !!this.polegar; }
}
