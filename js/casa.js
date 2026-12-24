// A casa: uma lista de cômodos com nome e versões (hoje só "atual"; a reforma entra ao lado), mais as peças que se mexem.
// Cada versão de cada cômodo tem a própria pasta, com modelo, luz e colisão, tudo nas mesmas coordenadas: a planta da casa.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { iluminar, valoresDeLuz, capturarAmbiente, retangulo } from './luz.js';
import { Porta, PortaDeMovel, Cortina, Correr } from './moveis.js';
import { solidosDe, dentro } from './pessoa.js';

/** Da planta (Blender, z para cima) para a cena (three.js, y para cima). */
export const paraCena = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
const COMUM = 'casa/comum/';

/* ---------- arquivos ---------- */
async function baixar(url, previsto, andou) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  if (!r.body) { const b = await r.arrayBuffer(); andou(previsto); return b; }
  const leitor = r.body.getReader(), partes = [];
  let n = 0, contado = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    partes.push(value); n += value.length;
    const c = Math.min(n, previsto); andou(c - contado); contado = c;
  }
  andou(previsto - contado);
  const tudo = new Uint8Array(n); let i = 0;
  for (const p of partes) { tudo.set(p, i); i += p.length; }
  return tudo.buffer;
}
const texto = b => new TextDecoder().decode(b);
// o modelo GLB viaja em base64 dentro de um JSON, formato que a página sempre recebe
function deBase64(t) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(t).buffer;
  const T = new Uint8Array(128), abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < 64; i++) T[abc.charCodeAt(i)] = i;
  const fim = t.endsWith('==') ? 2 : t.endsWith('=') ? 1 : 0, out = new Uint8Array(t.length / 4 * 3 - fim);
  for (let i = 0, j = 0; i < t.length; i += 4) {
    const v = T[t.charCodeAt(i)] << 18 | T[t.charCodeAt(i + 1)] << 12 | T[t.charCodeAt(i + 2)] << 6 | T[t.charCodeAt(i + 3)];
    out[j++] = v >> 16; if (j < out.length) out[j++] = v >> 8; if (j < out.length) out[j++] = v;
  }
  return out.buffer;
}
async function lerFigura(buffer) {
  const u = URL.createObjectURL(new Blob([buffer], { type: 'image/jpeg' }));
  const t = await new THREE.TextureLoader().loadAsync(u);
  await t.image.decode?.().catch(() => {});                    // decodifica já, para não engasgar na hora de desenhar
  URL.revokeObjectURL(u); t.flipY = false;
  return t;
}
async function lerLuz(buffer) {
  const t = await lerFigura(buffer);
  t.channel = 1; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter;
  return t;
}
/** Espera a tela dar um quadro: é onde o trabalho pesado se divide enquanto a pessoa anda. */
const respiro = () => new Promise(ok => { let foi = false; const vai = () => { if (!foi) { foi = true; ok(); } }; requestAnimationFrame(vai); setTimeout(vai, 60); });

/* ---------- espelho ---------- */
const VIDRO = {
  name: 'Espelho',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
  vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv4;
    void main(){ vUv4 = textureMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec4 vUv4;
    void main(){ gl_FragColor = vec4( texture2DProj( tDiffuse, vUv4 ).rgb * vec3( 0.93, 0.95, 0.94 ), 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
/** Troca um retângulo do modelo (material "Espelho_Reflexo") por um espelho que reflete ao vivo. */
function fazerEspelho(malha, meio) {
  const p = malha.geometry.attributes.position, v = [], c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) v.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(malha.matrixWorld));
  v.forEach(q => c.add(q)); c.divideScalar(v.length);
  const i = malha.geometry.index.array, n = new THREE.Vector3().subVectors(v[i[1]], v[i[0]]).cross(new THREE.Vector3().subVectors(v[i[2]], v[i[0]])).normalize();
  if (n.dot(new THREE.Vector3().subVectors(meio, c)) < 0) n.negate();          // o lado do vidro é o que olha para o cômodo
  const lado = new THREE.Vector3(0, 1, 0).cross(n).normalize(), alto = new THREE.Vector3().crossVectors(n, lado);
  let w = 0, h = 0;
  for (const q of v) { q.sub(c); w = Math.max(w, Math.abs(q.dot(lado))); h = Math.max(h, Math.abs(q.dot(alto))); }
  const e = new Reflector(new THREE.PlaneGeometry(2 * w, 2 * h), { textureWidth: 512, textureHeight: 512, clipBias: 0.0005, multisample: 4, shader: VIDRO });
  e.name = malha.name; e.matrixAutoUpdate = false; e.matrix.makeBasis(lado, alto, n).setPosition(c);
  return e;
}

/* ---------- vidro de cor ----------
   Escurece o que está atrás dele na cor do vidro e soma o próprio reflexo: dois desenhos do mesmo retângulo, nesta ordem. */
function fazerVidro(malha, cor) {
  const reflexo = new THREE.Mesh(malha.geometry, new THREE.MeshStandardMaterial({ name: 'Vidro_Reflexo', color: '#000', roughness: 0.05, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  malha.material = new THREE.MeshBasicMaterial({ name: 'Vidro_Cor', transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  malha.material.color.setRGB(...cor, THREE.SRGBColorSpace);
  reflexo.name = malha.name + '_Reflexo'; reflexo.matrixAutoUpdate = false; reflexo.matrix.copy(malha.matrix); malha.parent.add(reflexo); reflexo.updateMatrixWorld(true);
  return reflexo;
}

/* ---------- vista de fora ----------
   Dois quartos dão para o mesmo quintal, e cada um tem a sua vista, feita de uma foto. O que está lá fora só aparece através
   da própria abertura: dois planos em pé, do olho às beiradas dela, cortam o resto. */
const _olho = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m = new THREE.Vector3(), CIMA = new THREE.Vector3(0, 1, 0);
function recortar(malha, de, ate) {
  const a = paraCena(...de), b = paraCena(...ate), planos = [new THREE.Plane(), new THREE.Plane()];
  malha.material = malha.material.clone(); malha.material.clippingPlanes = planos;
  malha.onBeforeRender = (_, __, camera) => {
    _olho.setFromMatrixPosition(camera.matrixWorld); _m.addVectors(a, b).multiplyScalar(0.5).sub(_olho);
    [_a.subVectors(a, _olho), _b.subVectors(b, _olho)].forEach((v, i) => { const n = planos[i].normal.crossVectors(CIMA, v).normalize(); if (n.dot(_m) < 0) n.negate(); planos[i].constant = -n.dot(_olho); });
  };
}

/* ---------- a casa ---------- */
const CASCA = /^(Parede|Piso|Forro|Rodape|Rodaforro|Janela|Soleira|Azulejo|Luminaria)/;   // o que entra na fotografia do ambiente
const CLARO_DO_QUARTO = [0.40, 0.37, 0.345];                                             // brilho médio de um quarto aceso, visto do corredor

export class Casa {
  constructor(renderer, cena, dados) {
    this.renderer = renderer; this.cena = cena; this.dados = dados;
    this.montados = new Map();       // "cômodo/versão" -> cômodo pronto
    this.versao = 'atual'; this.figuras = {};
    this.portas = dados.portas.map(d => new Porta(d)); this.cortinas = []; this.corredicas = [];   // corrediças: o vidro do box
    const pm = new THREE.PMREMGenerator(renderer); this.escuro = pm.fromScene(new THREE.Scene()).texture; pm.dispose();   // enquanto não há fotografia do ambiente
    this.passagens = dados.passagens || [];         // vãos sem porta: { entre: [cômodo, cômodo], de?: só conta para quem está num destes }
    this.caixas = {};
  }
  dadosDe(id) { return this.dados.comodos.find(c => c.id === id); }
  porta(id) { return this.portas.find(p => p.id === id); }
  portasDe(comodo) { return this.portas.filter(p => p.entre.includes(comodo)); }
  /** Cômodos ligados a este por um vão sem porta. */
  ligados(id) { return this.passagens.filter(p => p.entre.includes(id)).map(p => p.entre.find(k => k !== id)); }
  /** Este cômodo e tudo o que dele se alcança sem abrir porta nenhuma. */
  juntos(id) { const s = new Set([id]); for (const k of s) this.ligados(k).forEach(q => s.add(q)); return [...s]; }
  bytesDe(id) {
    const v = this.dadosDe(id)?.versoes[this.versao], listas = id === 'pecas' ? [this.dados.pecas.arquivos] : id === 'comum' ? [this.dados.comum] : [v.arquivos, ...(v.moveis || []).map(m => m.arquivos)];
    return listas.flatMap(l => Object.values(l)).reduce((s, a) => s + (a.bytes ?? a), 0);
  }
  pronto(id) { return this.montados.has(id + '/' + this.versao); }
  comodo(id) { return this.montados.get(id + '/' + this.versao); }

  /** Imagens que mais de um cômodo usa: piso, tinta, janela, cortina. */
  async baixarComum(andou) {
    await Promise.all(Object.entries(this.dados.comum).map(async ([n, bytes]) => {
      const t = await lerFigura(await baixar(COMUM + n, bytes, andou));
      t.name = n; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = this.nitidez; t.needsUpdate = true;
      this.figuras[n] = t;
    }));
    this.figuras['cortina.jpg'].colorSpace = THREE.SRGBColorSpace;
  }
  get nitidez() { return Math.min(8, this.renderer.capabilities.getMaxAnisotropy()); }
  async lerModelo(buffer) {
    const l = new GLTFLoader();
    l.register(p => {
      p.textureLoader = new THREE.TextureLoader(p.options.manager);      // imagens por <img>, que funciona em qualquer navegador
      return { name: 'imagens_da_casa', loadTexture: i => { const u = p.json.images[p.json.textures[i].source].uri; return u ? Promise.resolve(this.figuras[u.slice(6)]) : null; } };
    });
    const g = (await l.parseAsync(deBase64(JSON.parse(texto(buffer)).dados), '')).scene, vistas = new Set();
    g.traverse(o => { if (o.isMesh) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) { const t = o.material[k]; if (t && !vistas.has(t)) { vistas.add(t); t.anisotropy = this.nitidez; } } });
    await Promise.all([...vistas].map(t => t.image.decode?.().catch(() => {})));
    g.updateMatrixWorld(true); g.traverse(o => { o.matrixAutoUpdate = false; });
    return { raiz: g, texturas: [...vistas] };
  }

  /** Baixa e monta um cômodo. Chama andou(bytes) conforme os arquivos chegam. aosPoucos: divide o trabalho entre os quadros. */
  montar(id, andou = () => {}, aosPoucos = false) {
    const chave = id + '/' + this.versao;
    this._pedidos ??= new Map();
    if (!this._pedidos.has(chave)) this._pedidos.set(chave, this._montar(id, this.versao, chave, andou, aosPoucos).catch(e => { this._pedidos.delete(chave); throw e; }));
    return this._pedidos.get(chave);
  }
  async _montar(id, versao, chave, andou, aosPoucos) {
    const d = this.dadosDe(id), v = d.versoes[versao], A = v.arquivos, pega = k => A[k] ? baixar(v.pasta + A[k].nome, A[k].bytes, andou) : null;
    const [[bModelo, bSombra, bLuz, bColisao, bClarao], trazidos] = await Promise.all([Promise.all(['modelo', 'sombra', 'luz', 'colisao', 'clarao'].map(pega)), Promise.all((v.moveis || []).map(m => this.lerMovel(m, andou)))]);
    const [{ raiz, texturas }, sombra, rebatida, clarao] = await Promise.all([this.lerModelo(bModelo), bSombra && lerLuz(bSombra), lerLuz(bLuz), bClarao && lerLuz(bClarao)]);
    if (sombra && v.lampadas.length === 1) sombra.format = THREE.RedFormat;                // uma lâmpada por canal de cor
    rebatida.colorSpace = THREE.SRGBColorSpace; if (clarao) clarao.colorSpace = THREE.SRGBColorSpace;

    const grupo = new THREE.Group(); grupo.name = chave; grupo.visible = false; grupo.add(raiz); this.cena.add(grupo);
    const xs = d.contorno.map(p => p[0]), ys = d.contorno.map(p => p[1]);
    const caixa = new THREE.Box3(new THREE.Vector3(Math.min(...xs), 0, -Math.max(...ys)), new THREE.Vector3(Math.max(...xs), d.altura, -Math.min(...ys))), centro = paraCena(...v.centroReflexo);
    const lampadas = v.lampadas.map(q => ({ pos: paraCena(q.x, q.y, q.z), cor: new THREE.Color().setRGB(...q.cor).multiplyScalar(q.forca), tamanho: q.tamanho }));
    const corredor = id === this.dados.corredor, aberto = !corredor && this.ligados(id).includes(this.dados.corredor), cortinas = (this.dados.cortinas || []).filter(c => c.comodo === id).map(c => new Cortina(c, { tecido: this.figuras['cortina.jpg'], relevo: this.figuras['cortina_n.jpg'] }));
    const portas = this.portasDe(id), solares = portas.filter(p => p.dados.dia);           // solares: as que dão para a rua
    const folhas = portas.length + trazidos.length, luz = corredor ? this.luzCorredor(caixa, centro) : valoresDeLuz({ lampadas, anteparos: folhas + 2 * cortinas.length, portas: folhas, claros: solares.length, caixa, centro, sombra });
    this.caixas[id] = { caixa, centro };
    const luzCasca = aberto ? this.comVizinhas(luz) : luz;                                // o piso e as paredes de quem é aberto para o corredor continuam a luz dele

    const espelhos = [], materiais = new Set(), casca = new Set(), vidracas = [], vistas = [], tintos = [];
    raiz.traverse(o => {
      if (!o.isMesh) return;
      if (o.material.name === 'Espelho_Reflexo') espelhos.push(o);
      else if (o.material.name.startsWith('Fora_')) { o.material.toneMapped = false; vistas.push(o); }   // a vista da janela já vem com a luz do dia pintada
      else if (o.material.name === 'Vidro_Janela') vidracas.push(o);
      else if (v.vidros?.[o.name]) tintos.push(o);
      else if (o.material.name === 'Vazio') o.material = new THREE.MeshBasicMaterial({ name: 'Vazio', color: '#030407' });
      else { materiais.add(o.material); if (/^(Piso|Parede|Rodape)/.test(o.name)) casca.add(o.material); }
    });
    for (const m of materiais) { if (m.name === 'Luz_LED') m.emissiveIntensity = 9; else iluminar(m, casca.has(m) ? luzCasca : luz, rebatida, this.escuro, { faixa: v.faixa }); }
    for (const o of vistas) { const a = v.aberturas?.find(k => o.name.startsWith(k.vista)); if (a) recortar(o, a.de, a.ate); }
    const vidros = espelhos.map(o => { const e = fazerEspelho(o, caixa.getCenter(new THREE.Vector3())); o.removeFromParent(); grupo.add(e); return e; });
    const luzPano = (cortinas.length || vidracas.length || tintos.length) && valoresDeLuz({ lampadas, anteparos: portas.length, portas: portas.length, caixa, centro });      // a cortina não tem sombra assada: ela muda de forma
    const atras = clarao && this.clarao(v.clarao, clarao);
    for (const c of cortinas) for (const o of c.objetos) { const passa = atras && o === c.malha; iluminar(o.material, luzPano, null, this.escuro, { defs: { CORTINA: 1, ...(passa && { CLARAO: 1 }) }, u: passa ? { ...atras, claraoSolto: c.solto } : {} }); materiais.add(o.material); grupo.add(o); }
    for (const o of vidracas) {                                  // vidro: deixa ver o que está atrás e soma o próprio reflexo
      o.material = new THREE.MeshStandardMaterial({ name: 'Vidro_Janela', color: '#000', roughness: 0.05, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      iluminar(o.material, luzPano, null, this.escuro, { defs: { VIDRO: 1 } }); materiais.add(o.material);
    }
    for (const o of tintos) { const e = fazerVidro(o, v.vidros[o.name]); iluminar(e.material, luzPano, null, this.escuro, { defs: { VIDRO: 1, SOBRE_A_TELA: 1 } }); materiais.add(e.material); }
    const corredicas = (this.dados.corredicas || []).filter(c => c.comodo === id).map(c => {
      const f = new Correr(c), g = new THREE.Group(); g.name = 'Folha_' + c.id; g.matrixAutoUpdate = false; grupo.add(g); g.add(...raiz.children.filter(o => o.name.startsWith(c.pecas))); f.pecas.push(g); f.posicionar(); g.updateMatrixWorld(true); return f;
    });
    const moveis = trazidos.map(m => this.montarMovel(m, grupo, luz, portas.length, materiais));
    const q = {
      id, versao, dados: d, grupo, raiz, vidros, vistas, luz, luzPano, lampadas, cortinas, corredicas, moveis, caixa, materiais: [...materiais].filter(m => m.name !== 'Luz_LED'),
      solidos: solidosDe(JSON.parse(texto(bColisao)).pecas, id), contorno: d.contorno, pontoReflexo: centro, texturas: [...texturas, rebatida, ...[sombra, clarao].filter(Boolean), ...trazidos.flatMap(m => m.texturas)],
    };
    if (aosPoucos) for (const t of q.texturas) { await respiro(); this.renderer.initTexture(t); }
    this.montados.set(chave, q); this.cortinas.push(...cortinas); this.corredicas.push(...corredicas); this._s = null;
    if (this.medida) this.medirEspelhos(...this.medida);
    if (aosPoucos) await respiro();
    this.atualizar(); this.fotografar(q);
    for (const k of this.ligados(id)) { const m = this.comodo(k); if (m) { if (aosPoucos) await respiro(); this.fotografar(m); } }      // quem é aberto para este passa a refletir ele
    if (aosPoucos) { await respiro(); await this.compilar(q); }
    this.aquecer(q); q.acesa = true; this.atualizar();
    return q;
  }

  /** Os arquivos de um móvel que abre: o modelo, a luz com ele aberto e fechado e a sombra da lâmpada nas duas posições. */
  async lerMovel(d, andou) {
    const [bModelo, ...imagens] = await Promise.all(['modelo', 'luz', 'luzFechada', 'sombra'].map(k => baixar(d.pasta + d.arquivos[k].nome, d.arquivos[k].bytes, andou)));
    const [{ raiz, texturas }, aberta, fechada, sombra] = await Promise.all([this.lerModelo(bModelo), ...imagens.map(lerLuz)]);
    aberta.colorSpace = fechada.colorSpace = THREE.SRGBColorSpace; sombra.format = THREE.RGFormat;      // um canal por posição
    return { d, raiz, aberta, fechada, sombra, texturas: [...texturas, aberta, fechada, sombra] };
  }
  /** Põe no cômodo um móvel que abre. A luz é a do cômodo, com a sombra do próprio móvel; a porta não faz sombra ao vivo nela mesma, que já vem assada. */
  montarMovel({ d, raiz, aberta, fechada, sombra }, grupo, luz, portas, materiais) {
    const f = new PortaDeMovel(d), parado = { defs: { ...luz.defs, COM_SOMBRA: 1 }, u: { ...luz.u, sombra: { value: sombra } } }, prontos = new Map();
    const solto = { defs: { ...parado.defs, N_ANTEPAROS: portas, N_PORTAS: portas }, u: { ...parado.u, anteparoA: { value: luz.u.anteparoA.value.slice(0, portas) }, anteparoB: { value: luz.u.anteparoB.value.slice(0, portas) } } };
    f.raiz = new THREE.Group(); f.raiz.name = 'Movel_' + d.id; const folha = new THREE.Group(); folha.name = 'Porta_' + d.id; folha.matrixAutoUpdate = false; f.raiz.add(folha); grupo.add(f.raiz);
    for (const peca of [...raiz.children]) {
      const gira = peca.name.startsWith(d.porta), casca = peca.name === d.casca, aparece = d.fechada.includes(peca.name); (gira ? folha : f.raiz).add(peca); if (!aparece) f.escondidas.push(peca);
      peca.traverse(o => {
        if (!o.isMesh) return; const chave = [o.material.uuid, gira, casca, aparece].join(); let m = prontos.get(chave);
        if (!m) {
          prontos.set(chave, m = o.material.clone());
          if (m.name.startsWith('Luz_')) f.lampadas.push(m);
          else { iluminar(m, gira ? solto : parado, aberta, this.escuro, { defs: { MOVEL: 1 }, u: { luzFechada: { value: fechada }, abertura: casca ? f.luzFolha : f.luzDentro, aparece: { value: +aparece } }, faixa: d.faixa }); materiais.add(m); }
        }
        o.material = m;
      });
    }
    f.pecas.push(folha); f.posicionar(); f.raiz.updateMatrixWorld(true); return f;
  }

  /** O clarão de uma janela de vidro na cortina. c: { parede: [p, q] na planta, para, u0, u1, base, topo, perto, longe, forca } */
  clarao(c, imagem) {
    const [[x0, y0], [x1, y1]] = c.parede, l = Math.hypot(x1 - x0, y1 - y0);
    return {
      clarao: { value: imagem }, claraoForca: { value: c.forca }, claraoOnde: { value: new THREE.Vector4(x0, -y0, (x1 - x0) / l, -(y1 - y0) / l) },
      claraoArea: { value: new THREE.Vector4(c.u0, c.topo, 1 / (c.u1 - c.u0), 1 / (c.topo - c.base)) }, claraoPara: { value: new THREE.Vector4(c.para[0], -c.para[1], c.perto, 1 / (c.longe - c.perto)) },
    };
  }

  /** O corredor não tem lâmpada: recebe a dos quartos, pelas portas, e a da Copa, que já vem assada porque nada fecha o caminho dela. */
  luzCorredor(caixa, centro) {
    const n = this.dados.vizinhas.length;
    this._corredor ??= valoresDeLuz({ vizinhas: n, claros: n, caixa, centro });
    this._corredor.u.caixaMin.value = caixa.min; this._corredor.u.caixaMax.value = caixa.max; this._corredor.u.centro.value = centro;
    return this._corredor;
  }
  /** Os mesmos valores de luz, mais as lâmpadas dos quartos que chegam pelo corredor. */
  comVizinhas(luz) {
    const c = this._corredor.u, n = this.dados.vizinhas.length, u = { ...luz.u };
    for (const k of ['vizinhaPos', 'vizinhaCor', 'vizinhaTam', 'vizinhaPeso', 'vaoA', 'vaoB', 'folhaA', 'folhaB', 'claroPos', 'claroDir', 'claroCor', 'claroPeso']) u[k] = c[k];
    return { defs: { ...luz.defs, N_VIZINHAS: n, N_CLAROS: n }, u };
  }

  /** As portas com os batentes: ficam entre dois cômodos, então têm luz própria, que mistura a dos dois. */
  async montarPecas(andou = () => {}) {
    const p = this.dados.pecas, [bm, bl] = await Promise.all(['modelo', 'luz'].map(k => baixar(p.pasta + p.arquivos[k].nome, p.arquivos[k].bytes, andou)));
    const [{ raiz, texturas }, rebatida] = await Promise.all([this.lerModelo(bm), lerLuz(bl)]); rebatida.colorSpace = THREE.SRGBColorSpace;
    const c = this.dadosDe(this.dados.corredor), xs = c.contorno.map(q => q[0]), ys = c.contorno.map(q => q[1]), caixa = new THREE.Box3(new THREE.Vector3(Math.min(...xs), 0, -Math.max(...ys)), new THREE.Vector3(Math.max(...xs), c.altura, -Math.min(...ys))), centro = paraCena(...c.versoes[this.versao].centroReflexo);
    const luz = this.luzCorredor(caixa, centro), vizinhas = this.dados.vizinhas; this.grupoPecas = new THREE.Group(); this.cena.add(this.grupoPecas); this.pecas = []; this.texturasPecas = [...texturas, rebatida];
    for (const porta of this.portas) for (const [prefixo, batente] of [['Folha_', 0], ['Batente_', 1]]) {
      const o = raiz.children.find(n => n.name === prefixo + porta.id); if (!o) continue;
      const g = new THREE.Group(); g.name = o.name; g.matrixAutoUpdate = false; g.add(o); this.grupoPecas.add(g); g.updateMatrixWorld(true);
      const dn = porta.n, [frente, quarto] = porta.dados.lados, u = {                     // frente: o cômodo para onde n aponta; quarto: o do outro lado. Um dos dois pode não existir ainda
        fechada: { value: null }, dobradica: { value: new THREE.Vector4(porta.dados.dobradica[0], -porta.dados.dobradica[1], dn[0], -dn[1]) }, abertura: { value: 0 }, abreParaDentro: { value: porta.paraFora ? 0 : 1 },
        eBatente: { value: batente }, fundo: { value: batente ? porta.dados.vao.ate : porta.y0 + porta.dados.espessura / 2 }, envFora: { value: this.escuro }, forcaDentro: { value: quarto || porta.dados.dia ? 1 : 0.22 }, forcaFora: { value: frente || porta.dados.dia ? 1 : 0.22 }, espessura: { value: porta.dados.espessura },
        foraMin: { value: caixa.min }, foraMax: { value: caixa.max }, foraCentro: { value: centro }, caixaMin: { value: caixa.min.clone() }, caixaMax: { value: caixa.max.clone() }, centro: { value: centro.clone() },
        vizinhaPeso: { value: vizinhas.map(() => 0) }, claroPeso: { value: 0 },
      }, troca = new Map(), mats = [];
      o.traverse(m => { if (!m.isMesh) return; u.fechada.value ??= m.matrixWorld.clone(); if (!troca.has(m.material)) { const n = m.material.clone(); troca.set(m.material, n); iluminar(n, luz, rebatida, this.escuro, { defs: { PORTA: 1 }, u, faixa: p.faixa }); mats.push(n); } m.material = troca.get(m.material); });
      this.pecas.push({ porta, batente, grupo: g, u, mats, frente, quarto, minhas: vizinhas.map(v => !!quarto && this.porta(v).entre.includes(quarto)) });       // minhas: a lâmpada do próprio quarto
      if (!batente) { porta.pecas.push(g); porta.posicionar(); }
    }
    for (const t of this.texturasPecas) this.renderer.initTexture(t);
  }

  /** Passa para os materiais o estado das portas, dos móveis e das cortinas, e escolhe o que vale a pena desenhar de onde a pessoa está. */
  atualizar(aqui = this.aqui) {
    this.aqui = aqui;
    const corr = this.dados.corredor, V = this._corredor?.u;
    this.dados.vizinhas.forEach((id, i) => {
      const p = this.porta(id), quarto = p.entre.find(k => k !== corr), q = this.comodo(quarto), a = p.abertura; if (!V) return;
      const { vao } = p.dados, w = p.dados.largura / 2, m = vao.largura / 2;
      if (q?.lampadas[0]) { V.vizinhaPos.value[i].copy(q.lampadas[0].pos); V.vizinhaCor.value[i].copy(q.lampadas[0].cor); V.vizinhaTam.value[i] = q.lampadas[0].tamanho; }
      V.vizinhaPeso.value[i] = q && p.aberta ? 1 : 0; V.folhaA.value[i].copy(p.a); V.folhaB.value[i].copy(p.b);
      for (const [k, n] of [[0, vao.de], [1, vao.ate]]) retangulo(V.vaoA.value[2 * i + k], V.vaoB.value[2 * i + k], p.doVao(w - m, n), p.doVao(w + m, n), -0.02, vao.altura);
      const [cx, cy] = p.doVao(w, vao.ate); V.claroPos.value[i].set(cx, vao.altura, -cy); V.claroDir.value[i].set(p.n[0], -p.n[1], vao.largura); V.claroCor.value[i].setRGB(...CLARO_DO_QUARTO).multiplyScalar(q ? a : 0);
    });
    for (const q of this.montados.values()) {
      if (q.luz === this._corredor) continue;
      const P = this.portasDe(q.id), n = P.length + q.moveis.length, U = q.luz.u, A = U.anteparoA.value, B = U.anteparoB.value;
      P.forEach((p, i) => { A[i].copy(p.a); B[i].copy(p.b); B[i].w = p.aberta ? 1 : 0; if (q.luzPano) { q.luzPano.u.anteparoA.value[i].copy(A[i]); q.luzPano.u.anteparoB.value[i].copy(B[i]); } });
      q.moveis.forEach((m, i) => { A[P.length + i].copy(m.a); B[P.length + i].copy(m.b); B[P.length + i].w = m.aberta ? 1 : 0; });
      q.cortinas.forEach((c, i) => { for (const k of [0, 1]) { A[n + 2 * i + k].copy(c.a[k]); B[n + 2 * i + k].copy(c.b[k]); } });
      P.filter(p => p.dados.dia).forEach((p, i) => {             // porta para a rua: aberta, o dia entra por ela
        const { vao, largura, dia, lados } = p.dados, [cx, cy] = p.doVao(largura / 2, 0), k = lados[0] ? 1 : -1; U.claroPos.value[i].set(cx, vao.altura, -cy); U.claroDir.value[i].set(k * p.n[0], -k * p.n[1], vao.largura); U.claroCor.value[i].setRGB(...dia).multiplyScalar(p.abertura);
      });
    }
    for (const { porta, batente, u, quarto, minhas } of this.pecas || []) {
      const a = porta.abertura; u.abertura.value = a;
      const longe = !porta.entre.includes(corr);                 // a porta que dá para a rua só vê a lâmpada do próprio quarto
      u.vizinhaPeso.value = minhas.map((minha, i) => !V.vizinhaPeso.value[i] && !(minha && this.comodo(quarto)) || longe && !minha ? 0 : minha || batente || porta.paraFora || !quarto ? 1 : 1 - a);
      u.claroPeso.value = batente || longe ? 0 : porta.paraFora ? 1 : 1 - a;
    }
    // só o cômodo em que a pessoa está e os que se veem por vãos sem porta e portas abertas
    const ve = new Set([aqui]);
    for (let n = 0; n < 3; n++) for (const p of [...this.passagens, ...this.portas]) if ((p.dados ? p.aberta : !p.de || p.de.includes(aqui)) && p.entre.some(k => ve.has(k))) p.entre.forEach(k => ve.add(k));
    this.vistos = ve;
    for (const q of this.montados.values()) {
      const v = q.versao === this.versao && ve.has(q.id) && !!q.acesa; if (q.grupo.visible && !v) q.vidros.forEach(e => e.getRenderTarget().dispose());      // espelho que ninguém vê não ocupa memória
      q.grupo.visible = v;
    }
    for (const { porta, grupo } of this.pecas || []) grupo.visible = porta.entre.some(k => ve.has(k));
  }

  /** Um passo das animações. Devolve true enquanto houver algo se mexendo. */
  mexer(dt, pessoa) {
    let mexeu = false;
    for (const p of this.portas) mexeu = p.mexer(dt, pessoa, this.solidos) || mexeu;
    for (const c of [...this.corredicas, ...this.moveis]) mexeu = c.mexer(dt, pessoa, this.solidos) || mexeu;
    for (const c of this.cortinas) mexeu = c.mexer(dt) || mexeu;
    if (mexeu) this.atualizar();
    return mexeu;
  }

  /** Atualiza o brilho dos materiais de um cômodo a partir dele mesmo, vazio e de portas fechadas (senão o azul da cama aparece onde não deve). O que é aberto para ele entra na fotografia. */
  fotografar(q) {
    const volta = [], mostra = (o, v) => { volta.push([o, o.visible]); o.visible = v; }, giram = [...this.portas, ...this.moveis], abertas = giram.map(p => p.p);
    giram.forEach(p => { p.p = 0; p.posicionar(); }); const cores = this._corredor?.u.claroCor.value.map(c => c.clone()), pesos = this._corredor?.u.vizinhaPeso.value.slice();
    if (this._corredor) { this._corredor.u.claroCor.value.forEach(c => c.setRGB(0, 0, 0)); this._corredor.u.vizinhaPeso.value.fill(0); }
    const perto = [q.id, ...this.ligados(q.id)], claras = [];
    for (const m of this.montados.values()) {
      const sim = m === q || m.versao === q.versao && perto.includes(m.id); mostra(m.grupo, sim); if (!sim) continue;
      const { noReflexo: junto = [], brilhoFora = 1 } = m.dados.versoes[m.versao];
      for (const o of m.raiz.children) mostra(o, CASCA.test(o.name) || junto.some(k => o.name.startsWith(k)));
      if (brilhoFora !== 1) for (const o of m.vistas) { claras.push([o.material, o.material.color.clone()]); o.material.color.multiplyScalar(brilhoFora); }      // na foto, a janela é bem mais clara do que o branco da tela
    }
    q.vidros.forEach(o => mostra(o, false)); q.cortinas.forEach(c => c.objetos.forEach(o => mostra(o, false))); q.corredicas.forEach(c => c.pecas.forEach(o => mostra(o, false)));
    for (const k of this.pecas || []) mostra(k.grupo, k.porta.entre.some(e => perto.includes(e)));
    const antes = q.ambiente; q.materiais.forEach(m => { m.envMap = this.escuro; });
    q.ambiente = capturarAmbiente(this.renderer, this.cena, q.pontoReflexo);
    q.materiais.forEach(m => { m.envMap = q.ambiente.texture; });
    volta.reverse().forEach(([o, v]) => { o.visible = v; }); claras.forEach(([m, c]) => m.color.copy(c)); antes?.dispose();
    giram.forEach((p, i) => { p.p = abertas[i]; p.posicionar(); }); cores?.forEach((c, i) => this._corredor.u.claroCor.value[i].copy(c)); pesos?.forEach((v, i) => { this._corredor.u.vizinhaPeso.value[i] = v; });
    // cada porta reflete o cômodo de cada lado
    const c = this.comodo(this.dados.corredor);
    for (const k of this.pecas || []) {
      const a = this.comodo(k.frente), b = this.comodo(k.quarto), s = b || a || c, f = a || b || c; if (!s?.ambiente || !f?.ambiente) continue;      // do lado que ainda não existe, o reflexo é o deste, mais escuro
      k.mats.forEach(m => { m.envMap = s.ambiente.texture; }); k.u.envFora.value = f.ambiente.texture;
      for (const [n, v] of [['caixaMin', s.caixa.min], ['caixaMax', s.caixa.max], ['centro', s.pontoReflexo], ['foraMin', f.caixa.min], ['foraMax', f.caixa.max], ['foraCentro', f.pontoReflexo]]) k.u[n].value = v;
    }
  }
  fotografarTudo() { for (const q of this.montados.values()) this.fotografar(q); this.atualizar(); }

  /** Prepara os programas de desenho sem travar a tela. */
  async compilar(q) {
    const v = q.grupo.visible, olho = new THREE.PerspectiveCamera(60, 1, 0.05, 30); q.grupo.visible = true;
    try { await this.renderer.compileAsync(q.grupo, olho, this.cena); } catch { /* sem isso só demora um pouco mais no primeiro quadro */ }
    q.grupo.visible = v;
  }
  /** Desenha tudo uma vez, escondido, para as texturas já estarem na placa de vídeo quando a pessoa se virar. */
  aquecer(q) {
    const alvo = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType }), olho = new THREE.PerspectiveCamera(60, 1, 0.05, 30), antes = this.renderer.getRenderTarget(), outros = [...this.montados.values()].filter(m => m !== q).map(m => [m.grupo, m.grupo.visible]);
    olho.position.copy(q.pontoReflexo); olho.updateMatrixWorld(); outros.forEach(([g]) => { g.visible = false; });
    const v = q.grupo.visible, raizes = [q.raiz, ...q.moveis.map(m => m.raiz)], dentro = q.moveis.flatMap(m => m.escondidas); q.grupo.visible = true; q.vidros.forEach(o => { o.visible = false; }); dentro.forEach(o => { o.visible = true; });
    raizes.forEach(r => r.traverse(o => { o.frustumCulled = false; }));
    this.renderer.setRenderTarget(alvo); this.renderer.render(this.cena, olho); this.renderer.setRenderTarget(antes);
    this.renderer.compile(this.cena, olho);                                     // e os programas de desenho direto na tela também
    raizes.forEach(r => r.traverse(o => { o.frustumCulled = true; })); q.moveis.forEach(m => m.posicionar());
    q.vidros.forEach(o => { o.visible = true; }); q.grupo.visible = v; outros.forEach(([g, k]) => { g.visible = k; }); alvo.dispose();
  }

  /** Troca a versão da casa inteira (antes e depois da reforma) sem tirar a pessoa do lugar. */
  usar(versao) { this.versao = versao; this._s = null; this.atualizar(); }
  /** Cômodos montados na versão em uso. */
  get abertos() { return [...this.montados.values()].filter(q => q.versao === this.versao); }
  get solidos() { return this._s ??= [...this.abertos.flatMap(q => [...q.solidos, ...[...q.corredicas, ...q.moveis].map(c => c.solido)]), ...this.portas.map(p => p.solido)]; }
  /** Os móveis que abrem, nos cômodos montados. */
  get moveis() { return this.abertos.flatMap(q => q.moveis); }
  /** Altura do chão neste ponto: o piso do box, por exemplo, é um pouco mais baixo. */
  chaoEm(x, y) { return this.dados.degraus?.find(d => dentro(d.contorno, x, y))?.z ?? 0; }
  /** Em que cômodo está este ponto da planta. */
  comodoEm(x, y) { return this.dados.comodos.find(d => dentro(d.contorno, x, y)) || null; }
  medirEspelhos(w, h, dpr) {
    this.medida = [w, h, dpr];
    const k = Math.min(1, 1800 / (Math.max(w, h) * dpr));
    for (const q of this.montados.values()) for (const e of q.vidros) e.getRenderTarget().setSize(Math.round(w * dpr * k), Math.round(h * dpr * k));
  }
}
