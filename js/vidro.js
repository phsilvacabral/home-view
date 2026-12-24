// O vidro de cor do box e o sabão seco que fica nele.
import * as THREE from 'three';

const { min, max, floor } = Math;

/** Vidro de cor: escurece o que está atrás dele na cor do vidro e soma o próprio reflexo. São dois desenhos do mesmo retângulo, nesta ordem. */
export function fazerVidro(malha, cor) {
  const reflexo = new THREE.Mesh(malha.geometry, new THREE.MeshStandardMaterial({ name: 'Vidro_Reflexo', color: '#000', roughness: 0.05, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  malha.material = new THREE.MeshBasicMaterial({ name: 'Vidro_Cor', transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  malha.material.color.setRGB(...cor, THREE.SRGBColorSpace);
  reflexo.name = malha.name + '_Reflexo'; reflexo.matrixAutoUpdate = false; reflexo.matrix.copy(malha.matrix); malha.parent.add(reflexo); reflexo.updateMatrixWorld(true);
  return reflexo;
}

/** O desenho do sabão: fechado embaixo, ralo perto do trilho, com riscos de água escorrida e marcas de gotas. */
function sabao() {
  const L = 256, A = 512, p = new Uint8Array(L * A * 4); let s = 11;
  const sorte = () => (s = (s * 16807) % 2147483647) / 2147483647, degrau = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const onda = n => { const v = Array.from({ length: n + 2 }, sorte); return x => { const i = floor(x * n), f = x * n - i; return v[i] + (v[i + 1] - v[i]) * f * f * (3 - 2 * f) - 0.5; }; };
  const larga = onda(7), media = onda(26), fina = onda(110), alta = onda(9), gotas = new Float32Array(L * A);
  for (let k = 0; k < 900; k++) {                                // cada gota deixa um pingo claro e um fio curto que desceu
    const x = floor(sorte() * L), y = floor(sorte() * A), desce = sorte() < 0.25 ? 6 + sorte() * 26 : 1 + sorte() * 2, forca = 0.03 + sorte() * 0.06;
    for (let j = 0; j < desce && y - j >= 0; j++) gotas[(y - j) * L + x] += forca * (1 - j / desce);
  }
  for (let j = 0; j < A; j++) for (let i = 0; i < L; i++) {
    const u = i / L, h = j / A, risco = larga(u) * 0.5 + media(u) * 0.3 + fina(u) * 0.2, k = (j * L + i) * 4;
    const tapa = 0.96 - 0.82 * degrau(0.44, 1.02, h + 0.10 * larga(u) + 0.04 * alta(h)) + 0.10 * risco;
    p[k] = p[k + 1] = p[k + 2] = 255 * min(1, 0.90 + 0.09 * risco + gotas[j * L + i]); p[k + 3] = 255 * min(0.97, max(0, tapa + gotas[j * L + i]));
  }
  const t = new THREE.DataTexture(p, L, A); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** O sabão seco no vidro que corre: um véu que a lâmpada clareia dos dois lados. d: { cor, dentro: quanto dessa claridade chega a quem está no box,
    fixo: o nome do vidro parado, que fica na frente dele com o box aberto }. São duas peças, uma para cada lado: de quem olha por fora ele vem antes da cor dos vidros, e de quem está no box, depois. */
export function fazerVeu(malha, d, fixo, cores) {
  const a = new THREE.Box3().setFromObject(malha), b = new THREE.Box3().setFromObject(fixo), meio = a.getCenter(new THREE.Vector3()), t = a.getSize(new THREE.Vector3()), f = b.getCenter(new THREE.Vector3());
  const anda = t.x > t.z ? 'x' : 'z', n = new THREE.Vector3(), alto = new THREE.Vector3(0, 1, 0); if (anda === 'x') n.z = Math.sign(f.z - meio.z); else n.x = Math.sign(f.x - meio.x);
  const larguraFixo = b.max[anda] - b.min[anda], g = new THREE.PlaneGeometry(t[anda], t.y), map = sabao(), cor = new THREE.Color().setRGB(...d.cor), [daFolha, doFixo] = [malha.name, d.fixo].map(k => new THREE.Color().setRGB(...cores[k], THREE.SRGBColorSpace));
  return [[THREE.FrontSide, -1, '_Veu_Fora'], [THREE.BackSide, 1, '_Veu_Dentro']].map(([side, renderOrder, nome]) => {
    const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: 'Vidro_Veu', color: cor, map, side, roughness: 0.6, metalness: 0, transparent: true, depthWrite: false }));
    o.name = malha.name + nome; o.renderOrder = renderOrder; o.matrixAutoUpdate = false; o.matrix.makeBasis(new THREE.Vector3().crossVectors(alto, n), alto, n).setPosition(meio); malha.parent.add(o); o.updateMatrixWorld(true);
    if (side === THREE.BackSide) o.onBeforeRender = () => {       // a luz chega nele através dos vidros: o dele e, onde os dois se cobrem, o parado
      const cobre = min(1, max(0, 1.35 * (1 - Math.abs(o.matrixWorld.elements[anda === 'x' ? 12 : 14] - f[anda]) / larguraFixo)));
      const c = o.material.color; for (const k of ['r', 'g', 'b']) c[k] = cor[k] * d.dentro * daFolha[k] * (1 + (doFixo[k] - 1) * cobre);
    };
    return o;
  });
}
