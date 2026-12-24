// Os espelhos da casa, que refletem ao vivo. Cada um é desenhado logo antes de aparecer na tela, então todos dividem a mesma
// imagem: uma do tamanho da tela e outra, com metade do lado, para o espelho que se vê dentro de outro espelho.
import * as THREE from 'three';

const { min, max, floor, ceil, round } = Math;
const VOLTAS = 2;              // um espelho dentro do outro: até onde vai
const LADO = 1800;             // o maior lado da imagem, em pixels

const VIDRO = {
  name: 'Espelho',
  vertexShader: `uniform mat4 lugar; varying vec4 vLugar;
    void main(){ vLugar = lugar * vec4( position, 1.0 ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: `uniform sampler2D imagem; uniform bool vale; varying vec4 vLugar;
    void main(){ if ( ! vale ) discard;
      gl_FragColor = vec4( texture2DProj( imagem, vLugar ).rgb * vec3( 0.93, 0.95, 0.94 ), 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

const _olho = new THREE.Vector3(), _tela = new THREE.Matrix4(), _plano = new THREE.Plane(), _corte = new THREE.Vector4(), _q = new THREE.Vector4();
const NA_IMAGEM = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** A parte da tela que um polígono da cena ocupa: [x0, y0, x1, y1], de -1 a 1. Null se ele está fora dela. */
function naTela(pontos, tela) {
  const p = pontos.map(v => new THREE.Vector4(v.x, v.y, v.z, 1).applyMatrix4(tela)), r = [1, 1, -1, -1], perto = 0.02;
  const conta = ({ x, y, w }) => { x /= w; y /= w; r[0] = min(r[0], x); r[1] = min(r[1], y); r[2] = max(r[2], x); r[3] = max(r[3], y); };
  p.forEach((a, i) => {                                         // o que passa para trás do olho é cortado
    const b = p[(i + 1) % p.length]; if (a.w >= perto) conta(a);
    if ((a.w >= perto) !== (b.w >= perto)) conta(a.clone().lerp(b, (perto - a.w) / (b.w - a.w)));
  });
  return cruzar(r, [-1, -1, 1, 1]);
}
const cruzar = (a, b) => { const r = [max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])]; return r[0] < r[2] && r[1] < r[3] ? r : null; };
const juntar = l => l.reduce((a, b) => a && b ? [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])] : a || b, null);

export class Espelhos {
  /** vaos(cômodo do espelho, cômodo de quem olha, olho): os vãos (quatro cantos cada) por onde se vê de um para o outro; null se nada atrapalha. */
  constructor(vaos) {
    this.vaos = vaos; this.volta = 0; this.de = null;            // de: o cômodo do espelho que está sendo desenhado
    this.imagens = Array.from({ length: VOLTAS }, () => new THREE.WebGLRenderTarget(512, 512, { samples: 4, type: THREE.HalfFloatType }));
    this.imagens.forEach(t => { t.scissorTest = true; });
  }
  medir(w, h) { const k = min(1, LADO / max(w, h)); this.imagens.forEach((t, i) => t.setSize(round(w * k / (i + 1)), round(h * k / (i + 1)))); }
  /** Esvazia a memória das imagens. Elas voltam sozinhas quando um espelho aparece. */
  soltar() { this.imagens.forEach(t => t.dispose()); }

  /** Troca um retângulo do modelo (material "Espelho_Reflexo") por um espelho. meio: o meio do cômodo dele, para saber de que lado é o vidro. */
  fazer(malha, meio, comodo) {
    const p = malha.geometry.attributes.position, v = [], c = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) v.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(malha.matrixWorld));
    v.forEach(q => c.add(q)); c.divideScalar(v.length);
    const i = malha.geometry.index.array, n = new THREE.Vector3().subVectors(v[i[1]], v[i[0]]).cross(new THREE.Vector3().subVectors(v[i[2]], v[i[0]])).normalize();
    if (n.dot(new THREE.Vector3().subVectors(meio, c)) < 0) n.negate();
    const lado = new THREE.Vector3(0, 1, 0).cross(n).normalize(), alto = new THREE.Vector3().crossVectors(n, lado);
    let w = 0, h = 0;
    for (const q of v) { q.sub(c); w = max(w, Math.abs(q.dot(lado))); h = max(h, Math.abs(q.dot(alto))); }
    const e = new THREE.Mesh(new THREE.PlaneGeometry(2 * w, 2 * h), new THREE.ShaderMaterial({ ...VIDRO, uniforms: { imagem: { value: null }, lugar: { value: new THREE.Matrix4() }, vale: { value: false } } }));
    e.name = malha.name; e.matrixAutoUpdate = false; e.matrix.makeBasis(lado, alto, n).setPosition(c);
    const espelho = { malha: e, comodo, c, n, u: e.material.uniforms, olhos: new WeakMap(), cantos: [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => c.clone().addScaledVector(lado, x).addScaledVector(alto, y)) };
    const { x, y, z } = n, d = -n.dot(c);                        // a planta do outro lado: cada ponto vai para o lado oposto do vidro
    espelho.vira = new THREE.Matrix4().set(1 - 2 * x * x, -2 * x * y, -2 * x * z, -2 * x * d, -2 * x * y, 1 - 2 * y * y, -2 * y * z, -2 * y * d, -2 * x * z, -2 * y * z, 1 - 2 * z * z, -2 * z * d, 0, 0, 0, 1);
    e.onBeforeRender = (renderer, cena, camera) => { espelho.u.vale.value = this.refletir(espelho, renderer, cena, camera); };
    return e;
  }

  /** Desenha o que o espelho mostra para esta câmera. Devolve false se não há o que mostrar. */
  refletir(e, renderer, cena, camera) {
    if (this.volta >= VOLTAS) return false;
    _olho.setFromMatrixPosition(camera.matrixWorld); if (_plano.setFromNormalAndCoplanarPoint(e.n, e.c).distanceToPoint(_olho) <= 0) return false;
    // que parte da tela ele ocupa: só ela é desenhada. De outro cômodo, só o que cabe no vão da porta
    const lente = camera.userData.lente ?? camera.projectionMatrix; _tela.multiplyMatrices(lente, camera.matrixWorldInverse);
    const vaos = this.vaos(e.comodo, this.de, _olho); let r = naTela(e.cantos, _tela); if (r && vaos) { const q = juntar(vaos.map(v => naTela(v, _tela))); r = q && cruzar(r, q); } if (!r) return false;
    // a câmera do outro lado do vidro, com a imagem virada na horizontal para continuar sendo uma câmera comum
    let k = e.olhos.get(camera); if (!k) { k = camera.clone(false); k.matrixAutoUpdate = k.matrixWorldAutoUpdate = false; k.userData = { lente: new THREE.Matrix4() }; e.olhos.set(camera, k); }
    k.matrixWorld.multiplyMatrices(e.vira, camera.matrixWorld).multiply(_tela.makeScale(-1, 1, 1)); k.matrixWorldInverse.copy(k.matrixWorld).invert(); k.far = camera.far;
    const P = k.projectionMatrix.copy(lente).elements; P[8] *= -1; P[12] *= -1; k.userData.lente.copy(k.projectionMatrix);
    e.u.lugar.value.copy(NA_IMAGEM).multiply(k.projectionMatrix).multiply(k.matrixWorldInverse).multiply(e.malha.matrixWorld);
    // o corte da frente passa rente ao vidro, para o que está atrás dele não tapar a vista (Lengyel, "Oblique View Frustum")
    _plano.applyMatrix4(k.matrixWorldInverse); _corte.set(_plano.normal.x, _plano.normal.y, _plano.normal.z, _plano.constant);
    _q.set((Math.sign(_corte.x) + P[8]) / P[0], (Math.sign(_corte.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]); _corte.multiplyScalar(2 / _corte.dot(_q));
    P[2] = _corte.x; P[6] = _corte.y; P[10] = _corte.z + 1 - 0.0005; P[14] = _corte.w; k.projectionMatrixInverse.copy(k.projectionMatrix).invert();

    const imagem = this.imagens[this.volta], { width: w, height: h } = imagem, x0 = max(0, floor((0.5 - r[2] / 2) * w) - 2), y0 = max(0, floor((0.5 + r[1] / 2) * h) - 2);
    imagem.scissor.set(x0, y0, min(w, ceil((0.5 - r[0] / 2) * w) + 2) - x0, min(h, ceil((0.5 + r[3] / 2) * h) + 2) - y0); e.u.imagem.value = imagem.texture;
    const antes = renderer.getRenderTarget(), de = this.de; e.malha.visible = false; this.volta++; this.de = e.comodo;
    renderer.setRenderTarget(imagem); renderer.state.buffers.depth.setMask(true); renderer.render(cena, k); renderer.setRenderTarget(antes);
    e.malha.visible = true; this.volta--; this.de = de; return true;
  }
}
