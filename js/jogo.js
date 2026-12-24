// Home View: andar pela casa em primeira pessoa. Liga a casa, a pessoa e os comandos, e desenha só quando algo muda.
import * as THREE from 'three';
import { Casa } from './casa.js';
import { Pessoa } from './pessoa.js';
import { Controles } from './controles.js';

const $ = id => document.getElementById(id);
const rad = THREE.MathUtils.degToRad, grau = THREE.MathUtils.radToDeg;
const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
// as dicas acompanham o que a pessoa está usando: dedo ou mouse
let toque = null;
function usando(dedo) { if (dedo === toque) return; toque = dedo; document.documentElement.classList.toggle('toque', dedo); }
usando(matchMedia('(pointer: coarse)').matches);
addEventListener('pointerdown', e => usando(e.pointerType !== 'mouse'), true);

const tela = $('cena');
let renderer, cena, camera, casa, pessoa, controles, local = null, alvo = null;   // local: cômodo em que a pessoa está; alvo: porta, geladeira, box ou cortina ao alcance da mão

/* ---------- tela ---------- */
const dprCheio = Math.min(devicePixelRatio || 1, 2);
let dpr = dprCheio, largura = 1, altura = 1;
// em tela deitada quem manda é o ângulo horizontal; em pé, o vertical
const angulo = a => Math.min(76, grau(2 * Math.atan(Math.tan(rad(88) / 2) / a)));
function medir() {
  largura = tela.clientWidth || innerWidth; altura = tela.clientHeight || innerHeight;
  renderer.setPixelRatio(dpr); renderer.setSize(largura, altura, false);
  camera.aspect = largura / altura; camera.fov = angulo(camera.aspect); camera.updateProjectionMatrix();
  casa.medirEspelhos(largura, altura, dpr);
}

/* ---------- quadro a quadro ---------- */
let pedido = 0, antes = 0, rodando = false, gv = 0, mv = 0;      // gv e mv: o que a câmera mostra, atrás do giro e da mira de verdade
const tempos = [];
function pedir() { if (!pedido && rodando) pedido = requestAnimationFrame(quadro); }
function quadro(agora) {
  pedido = 0;
  const intervalo = antes ? agora - antes : 0, dt = antes ? Math.min(0.1, intervalo / 1000) : 1 / 60;
  antes = agora;
  const andando = passo(dt);
  desenhar();
  if (intervalo && intervalo < 400) equilibrar(intervalo);
  if (andando) pedir(); else antes = 0;
}
function passo(dt) {
  const [dg, dm] = controles.virou(dt); pessoa.virar(dg, dm);
  const mexeu = casa.mexer(dt, pessoa);                          // o que se mexe vem primeiro: a folha empurra quem está no caminho
  const anda = pessoa.andar(dt, controles.desejo, casa.solidos), desce = casa.chaoEm(pessoa.x, pessoa.y) - pessoa.chao;
  pessoa.chao += Math.abs(desce) < 5e-4 || calmo ? desce : desce * (1 - Math.exp(-dt / 0.07));
  const k = calmo || controles.preso ? 1 : 1 - Math.exp(-dt / 0.045);
  gv += (pessoa.giro - gv) * k; mv += (pessoa.mira - mv) * k;
  const vira = Math.abs(pessoa.giro - gv) + Math.abs(pessoa.mira - mv) > 2e-4;
  if (!vira) { gv = pessoa.giro; mv = pessoa.mira; }
  posicionar(); avisos();
  return anda || mexeu || vira || Math.abs(desce) > 5e-4 || controles.ativo;
}
function posicionar() {
  const f = calmo ? 0 : pessoa.firmeza, t = pessoa.andado / 0.66 * Math.PI;          // um passo a cada 66 cm
  const sobe = Math.abs(Math.sin(t)) * 0.016 * f - 0.008 * f, balanca = Math.sin(t) * 0.006 * f;
  camera.position.set(pessoa.x + Math.cos(gv) * balanca, pessoa.chao + pessoa.olhos + sobe, -(pessoa.y - Math.sin(gv) * balanca));
  camera.rotation.set(mv, -gv, 0, 'YXZ');
}
function desenhar() { renderer.render(cena, camera); }
// aparelho lento: baixa a resolução em vez de engasgar; se sobrar folga, sobe de volta (no máximo duas vezes)
const niveis = [1, 0.75, 0.625, 0.5].map(f => f * dprCheio).filter(v => v >= 0.74);
let nivel = 0, base = 0, teto = false, folga = 0, subidas = 0;
function equilibrar(ms) {
  if (montando) { tempos.length = 0; return; }                   // enquanto um cômodo chega, os quadros não contam
  tempos.push(ms); if (tempos.length < 40) return;
  const m = tempos.sort((a, b) => a - b)[22]; tempos.length = 0;
  if (m > 24 && !teto) {
    folga = 0; if (!nivel) base = m;
    if (nivel >= 2 && m > base * 0.9) { nivel = 0; teto = true; }              // baixar não adiantou: quem limita os quadros é o aparelho, para poupar bateria
    else if (nivel < niveis.length - 1) nivel++;
    else return;
  } else if (m < 17.5 && nivel && subidas < 2) { if (++folga < 6) return; folga = 0; subidas++; nivel--; } else return;
  dpr = niveis[nivel]; medir();
}

/* ---------- portas, geladeira, box e cortinas ---------- */
const ALCANCE = { porta: 1.45, movel: 1.35, correr: 1.3, cortina: 2.3 };      // metros, do corpo até a peça
const noPlano = v => Math.atan2(Math.sin(v), Math.cos(v));
function distancia([p, q]) {                                     // do corpo ao segmento, na planta
  const dx = q[0] - p[0], dy = q[1] - p[1], t = Math.max(0, Math.min(1, ((pessoa.x - p[0]) * dx + (pessoa.y - p[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] + dx * t - pessoa.x, p[1] + dy * t - pessoa.y);
}
const trechos = m => m.alcances ?? [m.alcance], longe = m => Math.min(...trechos(m).map(distancia));      // a geladeira aberta tem dois lugares de pegar: a porta e o vão
const vizinhas = () => [...casa.portas, ...casa.moveis, ...casa.corredicas, ...casa.cortinas].filter(m => m.entre.includes(local));
const olho = new THREE.Raycaster(), ponto = new THREE.Vector2();
/** Peça na direção de um ponto da tela. */
function apontada(x = 0, y = 0) {
  camera.updateMatrixWorld(); olho.setFromCamera(ponto.set(x, y), camera);
  let m = null, d = Infinity; for (const k of vizinhas()) { const t = k.raio(olho.ray.origin, olho.ray.direction); if (t < d) { d = t; m = k; } }
  return m;
}
/** O que a mão alcança agora: o que está na mira ou, na falta, o mais perto de onde a pessoa olha. */
function procurar() {
  const perto = m => longe(m) <= ALCANCE[m.tipo], a = apontada();
  if (a && perto(a)) return a;
  let melhor = null, nota = 1.15;
  for (const m of vizinhas()) {
    if (!perto(m)) continue;
    const d = longe(m), pts = trechos(m).flatMap(([p, q]) => [p, q, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]]); if (m.tipo === 'porta' && m.aberta) pts.push(m.doVao(m.dados.largura / 2, 0));
    const ang = Math.min(...pts.map(([x, y]) => Math.abs(noPlano(Math.atan2(x - pessoa.x, y - pessoa.y) - pessoa.giro)))), k = ang + d * 0.3;
    if (ang < 0.8 && k < nota) { nota = k; melhor = m; }
  }
  return melhor;
}
const lista = n => n.length > 1 ? `${n.slice(0, -1).join(', ')} e ${n.at(-1)}` : n.join('');
async function agir(m) {
  if (!m) return;
  if (m.tipo === 'porta' && !m.alvo) {
    const falta = [...new Set(m.entre.flatMap(k => casa.juntos(k)))].filter(k => !casa.pronto(k));
    if (falta.length) {                                          // o outro lado, e o que se vê dele, ainda está chegando: a porta espera
      if (m.esperando) return;
      m.esperando = true; recado(`Carregando: ${lista(falta.map(k => casa.dadosDe(k).nome))}`, 60);
      try { await Promise.all(falta.map(k => casa.montar(k))); } catch { recado('Não consegui carregar o outro lado. Tente de novo.'); return; } finally { m.esperando = false; }
      recado('');
    }
  }
  m.acionar(); if (m.tipo === 'porta' && m.alvo && m.dados.aviso) recado(casa.dados.avisos[m.dados.aviso]);
  controles.usou.abrir = true; casa.atualizar(local); avisos(); pedir();
}

/* ---------- avisos na tela ---------- */
function avisos() {
  const c = casa.comodoEm(pessoa.x, pessoa.y);
  if (c && c.id !== local) { local = c.id; casa.atualizar(local); anunciar(c.nome); }
  if (pessoa.tocou) { if (pessoa.tocou !== tocado) recado(casa.dados.avisos[pessoa.tocou]); tocado = pessoa.tocou; pessoa.tocou = null; clearTimeout(solta); solta = setTimeout(() => { tocado = null; }, 5000); }
  const a = controles.ligado ? procurar() : null;
  if (a !== alvo || a && $('agir-texto').textContent !== a.acao) { alvo = a; $('agir').hidden = !a; if (a) $('agir-texto').textContent = a.acao; }
  $('dica-andar').classList.toggle('sai', controles.usou.andar);
  $('dica-olhar').classList.toggle('sai', controles.usou.olhar || !!alvo);
  if (controles.usou.andar && controles.usou.olhar) $('dica-teclas').classList.add('sai');
  mouseSolto();
}
let tocado = null, solta = 0, some = 0;
function recado(texto, segundos = 3.2) {
  const r = $('recado'); clearTimeout(some); if (texto) r.textContent = texto; r.classList.toggle('mostra', !!texto);
  if (texto) some = setTimeout(() => r.classList.remove('mostra'), segundos * 1000);
}
function mouseSolto() {
  const c = controles, some = c.preso || toque || !c.ligado || (c.semTrava && c.usou.olhar);
  document.documentElement.classList.toggle('sem-trava', c.semTrava); $('mira').hidden = !c.preso;
  $('solto').textContent = c.semTrava ? 'Arraste com o mouse para olhar' : 'Clique na cena para olhar com o mouse'; $('solto').hidden = some;
}
function anunciar(nome) {
  $('lugar').textContent = nome;
  const g = $('chegou'); g.textContent = nome; g.classList.remove('passa'); void g.offsetWidth; g.classList.add('passa');
}

/* ---------- entrada ---------- */
function porNaEntrada() {
  const i = casa.dados.inicio; pessoa.x = i.x; pessoa.y = i.y; pessoa.vx = pessoa.vy = 0; pessoa.giro = gv = rad(i.giro); pessoa.mira = mv = rad(i.mira);
  pessoa.desencostar(casa.solidos); posicionar();
}
function entrar(e) {
  $('entrada').classList.add('sai'); $('painel').hidden = false; controles.liga(true); tela.focus({ preventScroll: true });
  if (e && !toque) controles.prende();
  local = null; avisos(); pedir();
}
const guarda = () => controles ? { x: pessoa.x, y: pessoa.y, giro: pessoa.giro, mira: pessoa.mira, dentro: !$('painel').hidden } : {};

/** O resto da casa chega enquanto a pessoa já anda pelo primeiro cômodo. */
let montando = false;
async function trazerOResto(primeiro) {
  montando = true;
  const ordem = [casa.dados.corredor, ...casa.dados.comodos.map(c => c.id)].filter((k, i, l) => k !== primeiro && l.indexOf(k) === i);
  for (const id of ordem) try { await casa.montar(id, () => {}, true); casa.atualizar(local ?? primeiro); pedir(); } catch (e) { console.error(e); }
  montando = false;
}

async function comecar(antesDisso) {
  try {
    const dados = await (await fetch('casa/casa.json')).json();
    renderer = new THREE.WebGLRenderer({ canvas: tela, antialias: true, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.NeutralToneMapping; renderer.localClippingEnabled = true;       // os cortes da vista de fora (casa.js)
    cena = new THREE.Scene(); cena.background = new THREE.Color('#171d38');
    camera = new THREE.PerspectiveCamera(60, 1, 0.03, 60);
    casa = new Casa(renderer, cena, dados);
    pessoa = new Pessoa(dados.pessoa);
    const id = casa.dadosDe(antesDisso?.dentro && casa.comodoEm(antesDisso.x, antesDisso.y)?.id)?.id ?? dados.inicio.comodo; $('onde').textContent = casa.dadosDe(id).nome;
    const primeiros = casa.juntos(id), total = [...primeiros, 'comum', 'pecas'].reduce((s, k) => s + casa.bytesDe(k), 0); let ja = 0;      // com o que é aberto para ele
    const mb = n => (n / 1e6).toFixed(1).replace('.', ',');
    const andou = n => { ja += n; $('nivel').style.transform = `scaleX(${ja / total})`; $('situacao').textContent = `Carregando ${mb(ja)} de ${mb(total)} MB`; };
    andou(0);
    await casa.baixarComum(andou); await casa.montarPecas(andou);
    for (const k of primeiros) await casa.montar(k, andou);
    $('situacao').textContent = 'Acendendo a luz'; casa.atualizar(id);
    controles = new Controles(tela, { anel: $('anel'), pino: $('pino') }, pedir);
    controles.aoPrender = mouseSolto; controles.aoAgir = () => agir(alvo);
    controles.aoTocar = (x, y) => {
      const m = x === undefined ? apontada() || alvo : apontada(x / largura * 2 - 1, 1 - y / altura * 2); if (!m) return;
      if (longe(m) <= ALCANCE[m.tipo] + 0.6) agir(m); else recado('Chegue mais perto');
    };
    medir(); porNaEntrada();
    new ResizeObserver(() => { medir(); desenhar(); }).observe(tela);
    tela.addEventListener('webglcontextrestored', () => { casa.fotografarTudo(); desenhar(); });
    rodando = true; desenhar();
    document.documentElement.classList.add('pronto');
    $('situacao').textContent = 'Entrar'; $('entrar').disabled = false; $('entrar').addEventListener('click', entrar);
    if (antesDisso?.dentro) { Object.assign(pessoa, { x: antesDisso.x, y: antesDisso.y, giro: antesDisso.giro, mira: antesDisso.mira }); gv = pessoa.giro; mv = pessoa.mira; pessoa.desencostar(casa.solidos); posicionar(); entrar(); }
    window.jogo = { casa, pessoa, controles, camera, cena, renderer, passo, desenhar, posicionar, porNaEntrada, medir, agir, procurar, apontada, resto: trazerOResto(id), vista: (g, m) => { gv = pessoa.giro = g; mv = pessoa.mira = m; } };
  } catch (e) {
    console.error(e);
    document.documentElement.classList.add('falhou');
    $('falha').textContent = 'Não consegui abrir o 3D neste navegador. Recarregue a página ou tente em outro aparelho.';
  }
}

$('agir').addEventListener('click', () => { agir(alvo); tela.focus({ preventScroll: true }); });
$('ajuda-abre').addEventListener('click', () => { controles?.liga(false); $('ajuda').showModal(); });
$('ajuda').addEventListener('close', () => { controles?.liga(true); tela.focus({ preventScroll: true }); pedir(); });
$('ajuda').addEventListener('click', e => { if (e.target === $('ajuda')) $('ajuda').close(); });
$('ajuda-fecha').addEventListener('click', () => $('ajuda').close());
$('voltar').addEventListener('click', () => { porNaEntrada(); $('ajuda').close(); });

const quente = self.claude?.hot;
quente?.snapshot?.(guarda);
quente?.ready ? quente.ready(comecar) : comecar(quente?.data);
