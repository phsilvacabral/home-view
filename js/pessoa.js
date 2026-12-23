// Quem anda pela casa: um cilindro com a altura e a largura da pessoa, resolvido na planta.
// Planta em metros: x para a direita, y para a cabeceira do Quarto do Pedro, z para cima.
// Ângulos em radianos: giro 0 olha para +y e cresce para a direita; mira positiva olha para cima.

const { hypot, sin, cos, exp, ceil, min, max, abs, PI } = Math;

/** Transforma as peças de colisão de um cômodo, já na planta da casa, em sólidos. */
export function solidosDe(pecas, comodo) {
  const lista = [];
  for (const p of pecas) for (const pts of p.contornos) {
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    lista.push({
      comodo, nome: p.nome, aviso: p.aviso, pts, ativo: true,    // "ativo" falso deixa passar
      base: p.base, topo: p.topo, x0: min(...xs), x1: max(...xs), y0: min(...ys), y1: max(...ys),
    });
  }
  return lista;
}

/** Ponto dentro de um contorno fechado? */
export function dentro(pts, x, y) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) d = !d;
  }
  return d;
}

/** Quanto um círculo de raio r invade um sólido, e para que lado ele deve sair. Null se não encosta. */
function invasao(s, x, y, r) {
  const n = s.pts.length;
  let perto = Infinity, qx = 0, qy = 0, ex = 0, ey = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = s.pts[i], [bx, by] = s.pts[(i + 1) % n], dx = bx - ax, dy = by - ay;
    const t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), px = ax + dx * t, py = ay + dy * t, k = hypot(x - px, y - py);
    if (k < perto) { perto = k; qx = px; qy = py; ex = dy; ey = -dx; }
  }
  if (dentro(s.pts, x, y)) { const k = hypot(ex, ey) || 1; return { f: r + perto, nx: ex / k, ny: ey / k }; }
  if (perto >= r) return null;
  if (perto < 1e-6) { const k = hypot(ex, ey) || 1; return { f: r, nx: ex / k, ny: ey / k }; }
  return { f: r - perto, nx: (x - qx) / perto, ny: (y - qy) / perto };
}

export class Pessoa {
  constructor({ altura = 1.8, olhos = 1.69, raio = 0.176, degrau = 0.18, passo = 1.25, pressa = 2.1 } = {}) {
    Object.assign(this, { altura, olhos, raio, degrau, passo, pressa });
    this.x = this.y = this.chao = this.vx = this.vy = 0;
    this.giro = this.mira = 0;
    this.tocou = null;        // aviso do último sólido encostado, para quem quiser ler
    this.andado = 0;          // metros percorridos de verdade: marca o ritmo dos passos
    this.firmeza = 0;         // 0 parado, 1 andando: suaviza o balanço da cabeça
  }

  /** Tira o corpo de dentro dos sólidos, começando sempre pela invasão mais funda. */
  desencostar(solidos) {
    const pes = this.chao + this.degrau, cabeca = this.chao + this.altura, r = this.raio;
    for (let volta = 0; volta < 12; volta++) {
      let pior = null;
      for (const s of solidos) {
        if (!s.ativo || s.topo <= pes || s.base >= cabeca) continue;
        if (this.x < s.x0 - r || this.x > s.x1 + r || this.y < s.y0 - r || this.y > s.y1 + r) continue;
        const i = invasao(s, this.x, this.y, r);
        if (i && s.aviso) this.tocou = s.aviso;                  // encostou onde a casa ainda não continua
        if (i && (!pior || i.f > pior.f)) pior = i;
      }
      if (!pior || pior.f < 1e-5) return volta > 0;
      this.x += pior.nx * (pior.f + 1e-6); this.y += pior.ny * (pior.f + 1e-6);
    }
    return true;
  }

  /** Quanto o corpo ainda está dentro de algum sólido, em metros: acima de zero, não coube. */
  aperto(solidos) {
    const pes = this.chao + this.degrau, cabeca = this.chao + this.altura, r = this.raio; let f = 0;
    for (const s of solidos) if (s.ativo && s.topo > pes && s.base < cabeca && this.x > s.x0 - r && this.x < s.x1 + r && this.y > s.y0 - r && this.y < s.y1 + r) f = max(f, invasao(s, this.x, this.y, r)?.f || 0);
    return f;
  }

  /** Um passo da simulação. frente e lado vão de -1 a 1. Devolve true enquanto houver movimento. */
  andar(dt, { frente = 0, lado = 0, rapido = false }, solidos) {
    const m = hypot(frente, lado), k = m > 1 ? 1 / m : 1, v = (rapido ? this.pressa : this.passo) * k;
    const sg = sin(this.giro), cg = cos(this.giro);
    const ax = (sg * frente + cg * lado) * v, ay = (cg * frente - sg * lado) * v;
    const a = 1 - exp(-dt / (m > 0.01 ? 0.10 : 0.07));
    this.vx += (ax - this.vx) * a; this.vy += (ay - this.vy) * a;
    if (m < 0.01 && hypot(this.vx, this.vy) < 0.012) this.vx = this.vy = 0;
    const x0 = this.x, y0 = this.y, n = max(1, ceil(hypot(this.vx, this.vy) * dt / 0.03));
    let bateu = false;
    for (let i = 0; i < n; i++) {
      this.x += this.vx * dt / n; this.y += this.vy * dt / n;
      bateu = this.desencostar(solidos) || bateu;
    }
    let d = hypot(this.x - x0, this.y - y0);
    if (bateu && dt > 0) {                                       // encostado, guarda só a velocidade que sobrou: desliza em vez de grudar
      this.vx = (this.x - x0) / dt; this.vy = (this.y - y0) / dt;
      if (d < 0.08 * dt) { this.x = x0; this.y = y0; d = 0; }    // atrito: num canto, fica parado em vez de tremer
    }
    this.andado += d;
    const alvo = dt > 0 ? min(1, d / dt / this.passo) : 0;
    this.firmeza += (alvo - this.firmeza) * (1 - exp(-dt / 0.14));
    if (alvo === 0 && this.firmeza < 0.004) this.firmeza = 0;
    return m > 0.01 || this.vx !== 0 || this.vy !== 0 || this.firmeza > 0;
  }

  virar(dg, dm) {
    this.giro += dg;
    if (abs(this.giro) > PI * 8) this.giro %= PI * 2;
    this.mira = max(-1.48, min(1.48, this.mira + dm));
  }
}
