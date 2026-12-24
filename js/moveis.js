// O que se mexe na casa: portas, a porta da geladeira, folhas de correr e cortinas. Cada peça tem um andamento p (0 fechada, 1 aberta) que caminha até o alvo.
import * as THREE from 'three';
import { retangulo } from './luz.js';

const { hypot, sin, cos, abs, min, max, PI } = Math;
const suave = t => 0.5 - 0.5 * cos(PI * t);                    // sai devagar, chega devagar

/** Um passo da animação de uma peça dura. Ela empurra a pessoa; se a pessoa não tem para onde ir, a peça espera e depois desiste. */
function empurrar(peca, dt, tempo, pessoa, solidos) {
  if (!peca.mexendo) return false;
  const antes = peca.p, k = dt / tempo; peca.p = peca.alvo > antes ? min(peca.alvo, antes + k) : max(peca.alvo, antes - k);
  peca.posicionar();
  if (pessoa) {
    if (peca.alvo || peca.recua) peca.darEspaco?.(dt, pessoa, solidos);
    const { x, y } = pessoa; pessoa.desencostar(solidos);
    if (pessoa.aperto(solidos) > 0.004) {
      pessoa.x = x; pessoa.y = y; peca.p = antes; peca.posicionar();
      if ((peca.travada += dt) > 0.7) { peca.alvo = 1 - peca.alvo; peca.travada = 0; }
      return true;
    }
  }
  peca.travada = 0; return true;
}

/* ---------- portas ---------- */
export class Porta {
  /** d: { id, nome, entre: [cômodos], dobradica, fim, largura, altura, espessura, para: 'quarto'|'corredor', graus, vao, recua?: 1 quando quem a fecha parado no caminho dela também dá uns passos para trás }. Se não vai até o chão ou não é uma tábua lisa: { base, y0, contorno } */
  constructor(d) {
    this.id = d.id; this.nome = d.nome; this.entre = d.entre; this.dados = d; this.tipo = 'porta';
    this.p = 0; this.alvo = 0; this.travada = 0; this.recua = !!d.recua;
    const [hx, hy] = d.dobradica, l = hypot(d.fim[0] - hx, d.fim[1] - hy);
    this.d = [(d.fim[0] - hx) / l, (d.fim[1] - hy) / l];        // fechada, da dobradiça para a maçaneta
    this.n = [-this.d[1], this.d[0]];                          // para o corredor
    this.paraFora = d.para === 'corredor'; this.sentido = this.paraFora ? 1 : -1;
    this.y0 = d.y0 ?? (this.paraFora ? -d.espessura : 0);      // a folha ocupa de y0 a y0 + espessura, na direção de n
    this.base = d.base ?? 0;
    this.matriz = new THREE.Matrix4(); this.pecas = [];        // objetos 3D que giram junto
    this.solido = { nome: 'Porta', tipo: 'peca', ativo: true, base: this.base, topo: d.altura, pts: [[0, 0], [0, 0], [0, 0], [0, 0]] };
    this.a = new THREE.Vector4(); this.b = new THREE.Vector4();   // a folha, como anteparo da luz
    this.posicionar();
  }
  get aberta() { return this.p > 0; }
  get mexendo() { return this.p !== this.alvo; }
  get angulo() { return this.dados.graus * PI / 180 * suave(this.p); }
  /** Quanto a folha já saiu do batente, para a luz ambiente dela: 0 fechada, 1 a partir de uns 25 graus. */
  get abertura() { const t = min(1, this.angulo / 0.44); return t * t * (3 - 2 * t); }
  /** Ponto da planta a x da dobradiça e y na espessura, com a folha onde ela está. */
  ponto(x, y) {
    const a = this.angulo * this.sentido, c = cos(a), s = sin(a), [dx, dy] = this.d, [nx, ny] = this.n, [hx, hy] = this.dados.dobradica;
    return [hx + (c * dx + s * nx) * x + (c * nx - s * dx) * y, hy + (c * dy + s * ny) * x + (c * ny - s * dy) * y];
  }
  /** Ponto do vão: s da dobradiça para o fim, n na direção do corredor. Não depende da folha. */
  doVao(s, n) { const [hx, hy] = this.dados.dobradica; return [hx + this.d[0] * s + this.n[0] * n, hy + this.d[1] * s + this.n[1] * n]; }
  posicionar() {
    const { largura: w, espessura: e, altura } = this.dados, a = this.angulo * this.sentido, [hx, hy] = this.dados.dobradica, y0 = this.y0, y1 = y0 + e;
    this.matriz.makeRotationY(a); const m = this.matriz.elements;   // gira em volta da dobradiça
    m[12] = hx - (m[0] * hx + m[8] * -hy); m[14] = -hy - (m[2] * hx + m[10] * -hy);
    for (const o of this.pecas) { o.matrix.copy(this.matriz); o.matrixWorldNeedsUpdate = true; }
    const s = this.solido, q = (this.dados.contorno ?? [[0, y0], [w, y0], [w, y1], [0, y1]]).map(k => this.ponto(...k));
    let area = 0; q.forEach(([x, y], i) => { const [u, v] = q[(i + 1) % q.length]; area += x * v - u * y; });
    s.pts = area > 0 ? q : q.reverse();
    const xs = q.map(k => k[0]), ys = q.map(k => k[1]); s.x0 = min(...xs); s.x1 = max(...xs); s.y0 = min(...ys); s.y1 = max(...ys);
    const f = 0.045 * (1 - this.abertura), ym = (y0 + y1) / 2;  // encostada no batente, não deixa fresta de luz
    retangulo(this.a, this.b, this.ponto(-f, ym), this.ponto(w + f, ym), this.base - 0.02, altura + f);
  }
  acionar() { this.alvo = this.alvo ? 0 : 1; this.travada = 0; }
  get acao() { return this.alvo ? 'Fechar porta' : 'Abrir porta'; }
  mexer(dt, pessoa, solidos) { return empurrar(this, dt, this.alvo ? 1.15 : 1.05, pessoa, solidos); }
  /** Quem mexe na porta parado no caminho dela dá uns passos para trás, para fora do giro da folha. */
  darEspaco(dt, pessoa, solidos) {
    const [hx, hy] = this.dados.dobradica, vx = pessoa.x - hx, vy = pessoa.y - hy, r = hypot(vx, vy), fora = this.dados.largura + pessoa.raio + 0.03; if (r >= fora || r < 0.05) return;
    const lado = this.sentido * (vx * this.n[0] + vy * this.n[1]), frente = vx * this.d[0] + vy * this.d[1], ang = Math.atan2(lado, frente), sobra = Math.asin(min(1, pessoa.raio / r));
    if (this.alvo ? ang < this.angulo - sobra || ang - sobra > this.dados.graus * PI / 180 : ang - sobra > this.angulo) return;      // ela já passou por ele, ou não chega até onde ele está
    const k = min(fora - r, 1.3 * dt) / r; pessoa.x += vx * k; pessoa.y += vy * k; pessoa.desencostar(solidos);
  }
  /** Segmento da planta que a mão alcança. */
  get alcance() { return [this.ponto(0, 0), this.ponto(this.dados.largura, 0)]; }
  /** Distância em que um raio (origem o, direção v, na cena) cruza a folha, ou Infinity. */
  raio(o, v) { return cruzamento(this.ponto(0, 0), this.ponto(this.dados.largura, 0), this.base, this.dados.altura, o, v); }
}

/* ---------- porta de móvel ----------
   A geladeira. A porta gira como as outras, com as prateleiras e as garrafas dela, e fechada faz parte do móvel. O que está
   lá dentro só é desenhado com ela aberta, e a luz de dentro acende logo que ela sai do lugar. */
export class PortaDeMovel extends Porta {
  /** d: o mesmo de Porta, com { comodo, nome, base, y0, contorno: a folha com o que ela carrega, porta: começo do nome das peças que giram, casca: a face de fora, fechada: as peças que se veem com ela fechada } */
  constructor(d) {
    super({ ...d, entre: [d.comodo], para: 'corredor' });
    this.comodo = d.comodo; this.tipo = 'movel'; this.recua = true;            // recua: quem fecha parado na frente também dá uns passos para trás
    this.solido.nome = 'Porta_Movel'; this.solido.comodo = d.comodo;
    this.escondidas = []; this.lampadas = [];                                  // o que some com ela fechada; os materiais das lâmpadas de dentro
    this.luzFolha = { value: 0 }; this.luzDentro = { value: 0 };               // de 0, a luz assada com ela fechada, a 1, com ela aberta: a face de fora muda com o giro, o resto logo no começo
    this.posicionar();
  }
  get acao() { return `${this.alvo ? 'Fechar' : 'Abrir'} ${this.dados.nome}`; }
  posicionar() {
    super.posicionar(); this.solido.ativo = this.aberta; if (!this.luzDentro) return;
    const t = min(1, this.angulo / 0.21); this.luzDentro.value = t * t * (3 - 2 * t); this.luzFolha.value = this.angulo / (this.dados.graus * PI / 180);
    for (const o of this.escondidas) o.visible = this.aberta;
    for (const m of this.lampadas) m.emissiveIntensity = 9 * this.luzDentro.value;
  }
  /** O vão do móvel: onde a porta está quando fechada. */
  get vao() { return [this.doVao(0, 0), this.doVao(this.dados.largura, 0)]; }
  /** Aberta, a mão pega tanto na folha quanto no vão. */
  get alcances() { return this.aberta ? [this.vao, this.alcance] : [this.vao]; }
  raio(o, v) { return min(this.aberta ? super.raio(o, v) : Infinity, cruzamento(...this.vao, this.base, this.dados.altura, o, v)); }
}

/** Raio contra um retângulo em pé que vai de p a q na planta. */
function cruzamento(p, q, base, topo, o, v) {
  const ux = q[0] - p[0], uy = q[1] - p[1], ox = o.x - p[0], oy = -o.z - p[1], vx = v.x, vy = -v.z, det = vx * uy - vy * ux;
  if (abs(det) < 1e-9) return Infinity;
  const t = (uy * -ox + ux * oy) / det, s = (oy * vx - ox * vy) / det, z = o.y + v.y * t;
  return t > 0.02 && s >= -0.02 && s <= 1.02 && z >= base && z <= topo ? t : Infinity;
}

/* ---------- folhas de correr ----------
   O vidro do box: anda no próprio plano, com o puxador e as beiradas junto. feita: 1 quando o modelo foi feito com ela aberta; comeca: 1 quando o jogo abre com ela aberta. */
export class Correr {
  /** d: { id, comodo, nome, pecas: começo do nome no modelo, de e ate: a folha fechada na planta, da borda que abre à outra, corre: metros, de "de" para "ate", espessura, base, topo } */
  constructor(d) {
    this.id = d.id; this.entre = [d.comodo]; this.comodo = d.comodo; this.dados = d; this.tipo = 'correr';
    this.p = this.alvo = d.comeca ?? 0; this.travada = 0; this.pecas = [];
    this.largura = hypot(d.ate[0] - d.de[0], d.ate[1] - d.de[1]); this.u = [(d.ate[0] - d.de[0]) / this.largura, (d.ate[1] - d.de[1]) / this.largura];
    this.solido = { comodo: d.comodo, nome: 'Folha', ativo: true, base: d.base, topo: d.topo, pts: [[0, 0], [0, 0], [0, 0], [0, 0]] };
    this.posicionar();
  }
  get aberta() { return this.p > 0; }
  get mexendo() { return this.p !== this.alvo; }
  get acao() { return `${this.alvo ? 'Fechar' : 'Abrir'} ${this.dados.nome}`; }
  get andou() { return this.dados.corre * suave(this.p); }
  acionar() { this.alvo = this.alvo ? 0 : 1; this.travada = 0; }
  /** Ponto da planta a s da borda que abre (com a folha fechada) e n para o lado. */
  no(s, n = 0) { const [x, y] = this.dados.de, [ux, uy] = this.u; return [x + ux * s - uy * n, y + uy * s + ux * n]; }
  posicionar() {
    const k = this.andou, g = k - (this.dados.feita ?? 0) * this.dados.corre, e = this.dados.espessura / 2, s = this.solido, q = [this.no(k, -e), this.no(k + this.largura, -e), this.no(k + this.largura, e), this.no(k, e)];
    for (const o of this.pecas) { o.matrix.makeTranslation(this.u[0] * g, 0, -this.u[1] * g); o.matrixWorldNeedsUpdate = true; }
    s.pts = q; const xs = q.map(v => v[0]), ys = q.map(v => v[1]); s.x0 = min(...xs); s.x1 = max(...xs); s.y0 = min(...ys); s.y1 = max(...ys);
  }
  mexer(dt, pessoa, solidos) { return empurrar(this, dt, 1.0, pessoa, solidos); }
  /** Da borda que abre até onde a folha está: o vão aberto também conta como lugar de pegar nela. */
  get alcance() { return [this.no(0), this.no(this.largura + this.andou)]; }
  raio(o, v) { return cruzamento(...this.alcance, this.dados.base, this.dados.topo, o, v); }
}

/* ---------- cortinas ----------
   Dois panos de ilhós num varão. O pano não estica: cada linha dele é uma curva de comprimento fixo, cujo ângulo vai e
   volta como um cosseno (a forma que um pano dobrado faz sozinho). Quanto mais junto, mais o ângulo passa de 90 graus. */
const ONDAS = 3.804, MARGEM = 0.04, COLUNAS = 96, LADRILHO = 0.31;
const encolhe = f => { let s = 0; for (let i = 0; i < 16; i++) s += cos(f * cos(PI * (i + 0.5) / 32)); return s / 16; };   // largura por metro de pano, com ângulo máximo f

export class Cortina {
  /** d: { id, comodo, de, ate (eixo do varão na planta), para: [x, y] normal para dentro do quarto, z, afasta, fechada: [s0, s1], meio, aberta: [[s0, s1], [s0, s1]], base, barra?: a aberta, medida na barra, liso?: cor do pano sem estampa, ilhos?: cor dos ilhoses, vira?: 1 quando as beiradas ficam para o lado do quarto, comeca?: 1 quando o jogo abre com ela aberta } */
  constructor(d, { tecido, relevo }) {
    this.id = d.id; this.entre = [d.comodo]; this.comodo = d.comodo; this.dados = d; this.tipo = 'cortina';
    this.p = this.alvo = d.comeca ?? 0; this.solto = { value: 0 };                    // solto: 0 com o pano fechado, 1 assim que ele corre (para o clarão da janela)
    this.vai = this.vel = 0; this.antes = suave(this.p);      // vai: balanço do pano, em metros na barra
    const l = hypot(d.ate[0] - d.de[0], d.ate[1] - d.de[1]); this.u = [(d.ate[0] - d.de[0]) / l, (d.ate[1] - d.de[1]) / l];
    this.topo = d.z + 0.046; this.pano = 1.2 * abs(d.meio - d.fechada[0]);   // tecido de sobra: 20% a mais que o vão
    this.a = [new THREE.Vector4(), new THREE.Vector4()]; this.b = [new THREE.Vector4(1, 0, 1, 0), new THREE.Vector4(1, 0, 1, 0)];
    this.montar(tecido, relevo); this.posicionar();
  }
  get aberta() { return this.p > 0; }
  get mexendo() { return this.p !== this.alvo || this.vai !== 0; }
  get acao() { return this.alvo ? 'Fechar cortina' : 'Abrir cortina'; }
  acionar() { this.alvo = this.alvo ? 0 : 1; }

  montar(tecido, relevo) {
    const { base, liso, ilhos = '#1b1a19' } = this.dados, t = this.topo, z = this.dados.z, costura = 0.80;
    // alturas das linhas da malha, com a costura do cós e a da barra
    const L = [[t, 0.97], [t - 0.012, 1], [z, 1], [t - 0.088, 1], [t - 0.0905, costura], [t - 0.093, 1]];
    for (let i = 1; i <= 9; i++) L.push([t - 0.093 - (t - 0.093 - base - 0.064) * i / 10, 1]);
    L.push([base + 0.064, 1], [base + 0.0605, costura], [base + 0.057, 1], [base + 0.004, 1], [base, 0.92]); this.linhas = L;
    const nc = COLUNAS + 1, nl = L.length, n = 2 * nc * nl, g = new THREE.BufferGeometry(), uv = new Float32Array(n * 2), noPano = new Float32Array(n * 2), cor = new Float32Array(n * 3), idx = [];
    for (let k = 0; k < 2; k++) for (let j = 0; j < nl; j++) for (let i = 0; i < nc; i++) {
      const v = (k * nl + j) * nc + i, borda = i === 1 || i === nc - 2 ? 0.9 : 1; uv[v * 2] = (i / COLUNAS * this.pano + k * 0.137) / LADRILHO; uv[v * 2 + 1] = L[j][0] / LADRILHO; noPano[v * 2] = (k + i / COLUNAS) / 2; noPano[v * 2 + 1] = (t - L[j][0]) / (t - base); cor.fill(L[j][1] * borda, v * 3, v * 3 + 3);
      if (i < nc - 1 && j < nl - 1) k ? idx.push(v, v + 1, v + nc, v + 1, v + nc + 1, v + nc) : idx.push(v, v + nc, v + 1, v + 1, v + nc, v + nc + 1);
    }
    for (const [nome, a, m] of [['position', new Float32Array(n * 3), 3], ['normal', new Float32Array(n * 3), 3], ['uv', uv, 2], ['noPano', noPano, 2], ['color', cor, 3], ['abafa', new Float32Array(n), 1]]) g.setAttribute(nome, new THREE.BufferAttribute(a, m));
    g.setIndex(idx); g.boundingSphere = null;
    this.malha = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: 'Cortina', ...(liso ? { color: liso } : { map: tecido, normalMap: relevo }), normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.93, side: THREE.DoubleSide, vertexColors: true }));
    this.malha.name = 'Cortina'; this.malha.frustumCulled = false; this.malha.matrixAutoUpdate = false;
    // ilhós: plaquinhas escuras, uma em cada ponto em que o pano atravessa o varão
    const f = new THREE.Shape(), s = 0.0225, r = 0.006; f.moveTo(-s + r, -s); f.lineTo(s - r, -s); f.quadraticCurveTo(s, -s, s, -s + r); f.lineTo(s, s - r); f.quadraticCurveTo(s, s, s - r, s); f.lineTo(-s + r, s); f.quadraticCurveTo(-s, s, -s, s - r); f.lineTo(-s, -s + r); f.quadraticCurveTo(-s, -s, -s + r, -s);
    const e = new THREE.ExtrudeGeometry(f, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 4 }); e.translate(0, 0, -0.002);
    e.setAttribute('abafa', new THREE.BufferAttribute(new Float32Array(e.attributes.position.count).fill(0.8), 1)); this.porPano = 8;
    this.ilhos = new THREE.InstancedMesh(e, new THREE.MeshStandardMaterial({ name: 'Ilhos', color: ilhos, roughness: 0.42 }), 2 * this.porPano); this.ilhos.name = 'Cortina_Ilhos'; this.ilhos.frustumCulled = false; this.ilhos.matrixAutoUpdate = false;
    this.objetos = [this.malha, this.ilhos];
  }

  /** Ângulo máximo das dobras para o pano caber na largura w. */
  dobra(w) { const r = min(1, w / this.pano); let a = 0, b = 2.35; for (let i = 0; i < 20; i++) { const m = (a + b) / 2; encolhe(m) > r ? a = m : b = m; } return a; }

  posicionar() {
    const d = this.dados, e = suave(this.p), nc = COLUNAS + 1, nl = this.linhas.length, g = this.malha.geometry, P = g.attributes.position.array, N = g.attributes.normal.array, B = g.attributes.abafa.array;
    const [ux, uy] = this.u, [nx, ny] = d.para, lado = d.vira ? -1 : 1, alto = this.topo - d.base, folga = d.afasta - 0.020, M = new THREE.Matrix4(), S = this._s ??= new Float32Array(nc), D = this._d ??= new Float32Array(nc), passo = this.pano / COLUNAS;
    this.panos = []; this.solto.value = min(1, this.p / 0.1);
    for (let k = 0; k < 2; k++) {
      const fora = d.fechada[k] + (d.aberta[k][k] - d.fechada[k]) * e, dentro = d.meio + (d.aberta[k][1 - k] - d.meio) * e, w = abs(dentro - fora), dir = k ? -1 : 1, reta = this.dobra(w), abre = d.barra && e > 0 ? [0, 1].map(q => (d.barra[k][q ? 1 - k : k] - d.aberta[k][q ? 1 - k : k]) * e) : null;   // presa em cima, a cortina aberta se espalha na barra
      this.panos.push([fora, dentro]);
      // uma linha do pano, à altura b (0 em cima, 1 na barra): S no varão, D para dentro do quarto
      let raso = 0, fundo = 0;
      const linha = b => {
        const f0 = fora + (abre ? abre[0] * b : 0), w = abs(dentro + (abre ? abre[1] * b : 0) - f0), f = abre ? this.dobra(w) : reta;
        let s = 0, y = 0, soma = 0; S[0] = D[0] = 0;
        for (let i = 1; i < nc; i++) {
          const a = (i - 0.5) / COLUNAS, th = 2 * PI * ONDAS * (a - MARGEM) + 0.40 * b * sin(2 * PI * (0.83 * a + 0.27 + 0.4 * k)), v = lado * f * (1 + 0.10 * sin(2 * PI * (1.31 * a + 0.13 + 0.37 * k)) + 0.07 * sin(2 * PI * (2.9 * a + 0.41 + 0.21 * k)) + 0.13 * b * sin(2 * PI * (0.6 * a + 0.1 + 0.5 * k))) * cos(th);
          s += cos(v); y += sin(v); S[i] = s; D[i] = y * passo; soma += D[i];
        }
        const m = soma / COLUNAS, z = w / s, bal = this.vai * b ** 1.6; raso = Infinity; fundo = -Infinity;
        for (let i = 0; i < nc; i++) { S[i] = f0 + dir * (S[i] * z + bal); D[i] -= m; raso = min(raso, D[i]); fundo = max(fundo, D[i]); }
        const sobra = max(0, -raso - folga); if (sobra) { for (let i = 0; i < nc; i++) D[i] += sobra; raso += sobra; fundo += sobra; }   // não atravessa a parede
      };
      for (let j = 0; j < nl; j++) {
        const h = this.linhas[j][0]; linha((this.topo - h) / alto);
        for (let i = 0; i < nc; i++) {
          const q = (k * nl + j) * nc + i, v = q * 3, i0 = max(0, i - 1), i1 = min(nc - 1, i + 1);
          P[v] = d.de[0] + ux * S[i] + nx * D[i]; P[v + 1] = h; P[v + 2] = -(d.de[1] + uy * S[i] + ny * D[i]);
          let ts = (S[i1] - S[i0]) * dir, tn = (D[i1] - D[i0]) * dir; const l = hypot(ts, tn) || 1; ts /= l; tn /= l;             // normal: perpendicular ao pano, para o lado do quarto
          N[v] = ux * -tn + nx * ts; N[v + 1] = 0; N[v + 2] = -(uy * -tn + ny * ts);
          B[q] = 0.62 + 0.38 * (D[i] - raso) / max(0.02, fundo - raso);                                                         // o fundo das dobras é mais escuro
        }
      }
      linha((this.topo - d.z) / alto);
      const em = (A, x) => { const i = min(nc - 2, x | 0); return A[i] + (A[i + 1] - A[i]) * (x - i); };
      for (let i = 0; i < this.porPano; i++) {
        const x = (MARGEM + i / (2 * ONDAS)) * COLUNAS, x0 = max(0, x - 0.8), x1 = min(nc - 1, x + 0.8), s0 = em(S, x0), s1 = em(S, x1), d0 = em(D, x0), d1 = em(D, x1), l = hypot(s1 - s0, d1 - d0) || 1, ts = (s1 - s0) / l, tn = (d1 - d0) / l, s = em(S, x), c = em(D, x);
        const X = new THREE.Vector3(ux * ts + nx * tn, 0, -(uy * ts + ny * tn)), Y = new THREE.Vector3(0, 1, 0);
        M.makeBasis(X, Y, new THREE.Vector3().crossVectors(X, Y)).setPosition(d.de[0] + ux * s + nx * c, d.z, -(d.de[1] + uy * s + ny * c)); this.ilhos.setMatrixAt(k * this.porPano + i, M);
      }
      retangulo(this.a[k], this.b[k], this.no(min(fora, dentro)), this.no(max(fora, dentro)), d.base, this.topo, 0.96);
    }
    for (const n of ['position', 'normal', 'abafa']) g.attributes[n].needsUpdate = true;
    this.ilhos.instanceMatrix.needsUpdate = true;
  }

  mexer(dt) {
    if (!this.mexendo) return false;
    const k = dt / 1.7, meio = p => suave(p);
    this.p = this.alvo > this.p ? min(this.alvo, this.p + k) : max(this.alvo, this.p - k);
    // o pano atrasa em relação ao varão e balança até parar
    const v = (meio(this.p) - this.antes) / max(dt, 1e-3) * -0.30; this.antes = meio(this.p);
    for (let i = 0, n = max(1, Math.ceil(dt / 0.012)), h = dt / n; i < n; i++) { this.vel += (-30 * this.vai - 3.1 * this.vel - (v - (this.v0 || 0)) / dt * 0.55) * h; this.vai += this.vel * h; }
    this.v0 = v;
    if (this.p === this.alvo && abs(this.vai) < 6e-4 && abs(this.vel) < 6e-3) this.vai = this.vel = this.v0 = 0;
    this.posicionar(); return true;
  }
  no(s) { const d = this.dados; return [d.de[0] + this.u[0] * s, d.de[1] + this.u[1] * s]; }
  get alcance() { const f = this.dados.fechada; return [this.no(f[0]), this.no(f[1])]; }
  raio(o, v) { const f = this.dados.fechada; return cruzamento(this.no(f[0] - 0.05), this.no(f[1] + 0.05), this.dados.base, this.topo, o, v); }
}
