// Iluminação da casa. A lâmpada de cada quarto é calculada ao vivo, com o relevo dos materiais; a sombra dela e a luz
// rebatida nas paredes vêm prontas em duas imagens, lidas no segundo mapa de UV do modelo.
// O que se mexe (portas, a porta da geladeira e cortinas) entra na conta como retângulos: tapam a lâmpada quando estão no caminho, e o vão
// de uma porta aberta deixa a luz do quarto passar para o corredor.
// Tudo é por cômodo, sem luzes globais na cena: a lâmpada de um quarto não atravessa a parede do vizinho.
import * as THREE from 'three';

const C = THREE.ShaderChunk;
function troca(texto, de, para) {
  if (!texto.includes(de)) console.warn('trecho não encontrado no three.js:', de.slice(0, 70));
  return texto.replace(de, para);
}

/* ---------- geometria da luz ----------
   Um retângulo em pé é dado por a = (x, z de um canto; direção no chão) e b = (largura, base, topo, 1 se vale). */
const GEOMETRIA = /* glsl */`
  float faixa( float c, float m, float a, float b ) { return clamp( ( min( c + m, b ) - max( c - m, a ) ) / ( 2.0 * m ), 0.0, 1.0 ); }
  // que parte do painel da lâmpada (centro L, meio lado h), visto de P, está atrás do retângulo
  float cruza( vec3 P, vec3 L, float h, vec4 a, vec4 b ) {
    vec2 n = vec2( - a.w, a.z ), p = P.xz - a.xy, l = L.xz - a.xy;
    float dp = dot( p, n ), dl = dot( l, n );
    if ( dp * dl >= 0.0 ) return 0.0;
    float dd = dp - dl, t = dp / dd, g = t / dd, up = dot( p, a.zw ), ul = dot( l, a.zw );
    vec2 gs = t * a.zw + ( ul - up ) * g * n;
    float ms = h * ( abs( gs.x ) + abs( gs.y ) ) + 5e-4, my = h * abs( ( L.y - P.y ) * g ) * ( abs( n.x ) + abs( n.y ) ) + 5e-4;
    return faixa( mix( up, ul, t ), ms, 0.0, b.x ) * faixa( mix( P.y, L.y, t ), my, b.y, b.z ) * b.w;
  }
  bool ladosOpostos( vec3 P, vec3 L, vec4 a ) { vec2 n = vec2( - a.w, a.z ); return dot( P.xz - a.xy, n ) * dot( L.xz - a.xy, n ) < 0.0; }
  // quanto da lâmpada passa por um vão: tudo, se P e ela estão do mesmo lado da parede
  float passa( vec3 P, vec3 L, float h, vec4 a, vec4 b ) { return ladosOpostos( P, L, a ) ? cruza( P, L, h, a, b ) : 1.0; }`;

/** Soma ao vivo uma lâmpada quadrada no teto. "livre" é a parte dela que chega ao ponto. */
const acende = (pos, cor, tamanho, livre) => /* glsl */`{
    vec3 ate = ( viewMatrix * vec4( ${pos}, 1.0 ) ).xyz - geometryPosition;
    float dist = length( ate );
    IncidentLight lampada;
    lampada.direction = ate / dist;
    lampada.visible = true;
    lampada.color = ${cor} * ( ${livre} ) * max( 0.0, dot( lampada.direction, paraCima ) ) / ( dist * dist );
    float rugoso = material.roughness;                       // o painel tem tamanho: o brilho dele se espalha com a proximidade
    material.roughness = min( 1.0, sqrt( rugoso * rugoso + ${tamanho} * 0.27 / dist ) );
    RE_Direct( lampada, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    material.roughness = rugoso;
    #ifdef CORTINA                                           // tecido fino: parte da luz atravessa
      reflectedLight.directDiffuse += max( 0.0, dot( - geometryNormal, lampada.direction ) ) * lampada.color * 0.34 * BRDF_Lambert( material.diffuseColor );
    #endif
    #ifdef VEU                                               // sabão seco no vidro: a luz passa e clareia os dois lados
      reflectedLight.directDiffuse += max( 0.0, dot( - geometryNormal, lampada.direction ) ) * lampada.color * BRDF_Lambert( material.diffuseColor );
    #endif
  }`;

const LAMPADAS = /* glsl */`
  vec3 paraCima = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  #ifdef LUSTRE                                              // o three.js só faz esta conta quando a cena tem luzes dele: sem ela, a lâmpada não brilha nas superfícies lisas
    material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / ( material.dfg.x + material.dfg.y ) - 1.0 );
  #endif
  #if N_LAMPADAS > 0
    #ifdef COM_SOMBRA
      vec3 sombras = texture2D( sombra, vLightMapUv ).rgb;   // um canal por lâmpada: até três por cômodo
      #ifdef MOVEL                                            // no móvel que abre, um canal com ele aberto e outro fechado
        sombras = vec3( mix( sombras.g * aparece, sombras.r, abertura ) );
      #endif
    #else
      vec3 sombras = vec3( 1.0 );
    #endif
    for ( int i = 0; i < N_LAMPADAS; i ++ ) {
      float livre = i == 0 ? sombras.r : i == 1 ? sombras.g : sombras.b;
      #if N_ANTEPAROS > 0
        for ( int j = 0; j < N_ANTEPAROS; j ++ ) livre *= 1.0 - cruza( vMundo, lampadaPos[ i ], lampadaTam[ i ] * 0.5, anteparoA[ j ], anteparoB[ j ] );
      #endif
      ${acende('lampadaPos[ i ]', 'lampadaCor[ i ]', 'lampadaTam[ i ]', 'livre')}
    }
  #endif
  #if N_VIZINHAS > 0                                          // lâmpadas dos quartos ao lado, pela porta aberta
    for ( int i = 0; i < N_VIZINHAS; i ++ ) {
      float h = vizinhaTam[ i ] * 0.5, livre = vizinhaPeso[ i ];
      if ( livre > 0.0 ) {
        livre *= passa( vMundo, vizinhaPos[ i ], h, vaoA[ 2 * i ], vaoB[ 2 * i ] ) * passa( vMundo, vizinhaPos[ i ], h, vaoA[ 2 * i + 1 ], vaoB[ 2 * i + 1 ] )
          * ( 1.0 - cruza( vMundo, vizinhaPos[ i ], h, folhaA[ i ], folhaB[ i ] ) );
        ${acende('vizinhaPos[ i ]', 'vizinhaCor[ i ]', 'vizinhaTam[ i ]', 'livre')}
      }
    }
  #endif`;

/* A luz ambiente: rebatida (assada), do cômodo fotografado ou, nas portas, uma mistura das duas conforme a folha abre. */
const AMBIENTE = /* glsl */`
  vec3 normalMundo = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix );
  #if defined( PORTA )
    vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
    vec3 deDentro = PI * textureLod( envMap, normalMundo, ENVMAP_MAX_LOD ).rgb * forcaDentro, deFora = PI * textureLod( envFora, normalMundo, ENVMAP_MAX_LOD ).rgb * forcaFora;
    float noQuarto = mix( ladoQuarto, abreParaDentro, abertura * ( 1.0 - eBatente ) );
    vec3 aberta = mix( deFora, deDentro, noQuarto ) * 0.78;
    irradiance += mix( lightMapTexel.rgb * lightMapIntensity, aberta, abertura * ( 1.0 - eBatente ) ) + eBatente * abertura * ladoQuarto * deDentro * 0.55;
  #elif defined( CORTINA )
    irradiance += PI * textureLod( envMap, normalMundo, ENVMAP_MAX_LOD ).rgb * envMapIntensity * 0.80 * vAbafa;
    #ifdef CLARAO                                             // o dia lá fora, que passa pelos vidros e clareia o pano por trás
      vec2 noPlano = vMundo.xz - claraoOnde.xy, naParede = clamp( vec2( ( dot( noPlano, claraoOnde.zw ) - claraoArea.x ) * claraoArea.z, ( claraoArea.y - vMundo.y ) * claraoArea.w ), 0.004, 0.996 );
      float afastado = clamp( ( dot( noPlano, claraoPara.xy ) - claraoPara.z ) * claraoPara.w, 0.0, 1.0 );
      vec3 solto = mix( texture2D( clarao, vec2( naParede.x * 0.5, 0.6 + naParede.y * 0.4 ) ).rgb, texture2D( clarao, vec2( 0.5 + naParede.x * 0.5, 0.6 + naParede.y * 0.4 ) ).rgb, afastado );
      irradiance += PI * claraoForca * mix( texture2D( clarao, vec2( vNoPano.x, vNoPano.y * 0.6 ) ).rgb, solto, claraoSolto );
    #endif
  #elif defined( VEU )
    irradiance += PI * textureLod( envMap, normalMundo, ENVMAP_MAX_LOD ).rgb * envMapIntensity * 0.35;
  #elif defined( VIDRO )                                      // o vidro só reflete
  #else
    vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
    #ifdef MOVEL
      lightMapTexel.rgb = mix( texture2D( luzFechada, vLightMapUv ).rgb * aparece, lightMapTexel.rgb, abertura );
    #endif
    float abafa = 1.0;
    #if N_ANTEPAROS > N_PORTAS                                // atrás da cortina fechada a parede escurece (os primeiros anteparos são portas)
      for ( int j = N_PORTAS; j < N_ANTEPAROS; j ++ ) {
        vec2 n = vec2( - anteparoA[ j ].w, anteparoA[ j ].z ), p = vMundo.xz - anteparoA[ j ].xy;
        float d = dot( p, n ), m = 0.02 + 0.6 * abs( d );
        if ( d < 0.0 && d > - 0.4 ) abafa -= 0.62 * anteparoB[ j ].w * faixa( dot( p, anteparoA[ j ].zw ), m, 0.0, anteparoB[ j ].x ) * faixa( vMundo.y, m, anteparoB[ j ].y, anteparoB[ j ].z );
      }
      abafa = max( abafa, 0.38 );
    #endif
    irradiance += lightMapTexel.rgb * lightMapIntensity * abafa;
  #endif
  #if N_CLAROS > 0                                            // claridade do quarto aceso, que sai pelo vão da porta
    for ( int i = 0; i < N_CLAROS; i ++ ) if ( claroCor[ i ].r > 0.0 ) for ( int k = 0; k < 3; k ++ ) {
      vec3 ate = vec3( claroPos[ i ].x, claroPos[ i ].y * ( float( k ) + 0.5 ) / 3.0, claroPos[ i ].z ) - vMundo;
      float d2 = dot( ate, ate ); vec3 w = ate / sqrt( d2 + 1e-5 );
      float area = claroDir[ i ].z * claroPos[ i ].y / 3.0;
      irradiance += claroCor[ i ] * claroPeso * area * max( 0.0, dot( normalMundo, w ) ) * max( 0.0, - dot( w.xz, claroDir[ i ].xy ) ) / ( d2 + area / PI );
    }
  #endif
  #if defined( PORTA )
    vec3 refletido = transformDirectionByInverseViewMatrix( normalize( mix( reflect( - geometryViewDir, geometryNormal ), geometryNormal, pow4( material.roughness ) ) ), viewMatrix );
    float mip = roughnessToMip( material.roughness );
    radiance += mix( textureLod( envFora, noComodo( refletido, foraMin, foraMax, foraCentro ), mip ).rgb * forcaFora, textureLod( envMap, noComodo( refletido, caixaMin, caixaMax, centro ), mip ).rgb * forcaDentro, noQuarto );
    // a fresta em volta da folha fechada é escura: a beirada da folha e o degrau do batente só pegam luz quando a porta abre
    float dentroDela = abreParaDentro > 0.5 ? fundura : - fundura, fresta = eBatente > 0.5
      ? smoothstep( 0.0025, 0.010, dentroDela ) * step( dentroDela, espessura + 0.0025 )
      : smoothstep( 0.0095, 0.013, dentroDela ) * smoothstep( 0.0095, 0.013, espessura - dentroDela );
    float naFresta = 1.0 - 0.94 * fresta * ( 1.0 - abertura );
    irradiance *= naFresta; radiance *= naFresta; reflectedLight.directDiffuse *= naFresta; reflectedLight.directSpecular *= naFresta;
  #else
    vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
    #if defined( CORTINA )
      radiance += iblRadiance * vAbafa;
    #elif defined( VIDRO ) || defined( VEU )
      radiance += iblRadiance;
    #else
      radiance += iblRadiance * clamp( dot( lightMapTexel.rgb, vec3( 0.333 ) ) * lightMapIntensity * 1.91, 0.0, 1.0 ) * abafa;   // 1.91: 6 / PI
    #endif
  #endif`;

const REFLEXO = troca(C.envmap_physical_pars_fragment,
  'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );',
  'reflectVec = noComodo( transformDirectionByInverseViewMatrix( reflectVec, viewMatrix ), caixaMin, caixaMax, centro );');

/** Posição de um ponto da planta (x, y) como (x, z) da cena. */
const chao = ([x, y]) => [x, -y];
/** Escreve num par de vec4 o retângulo em pé que vai de p a q na planta, da altura "base" à altura "topo". */
export function retangulo(a, b, p, q, base, topo, vale = 1) {
  const [x0, z0] = chao(p), [x1, z1] = chao(q), l = Math.hypot(x1 - x0, z1 - z0) || 1;
  a.set(x0, z0, (x1 - x0) / l, (z1 - z0) / l); b.set(l, base, topo, vale);
}
export const pares = n => Array.from({ length: n }, () => new THREE.Vector4(0, 0, 1, 0));

/** Valores de luz de um cômodo, compartilhados por todos os materiais dele. lustre: 1 quando a lâmpada brilha nas superfícies lisas. anteparos: portas primeiro (as dos móveis também contam), depois os panos das cortinas. */
export function valoresDeLuz({ lampadas = [], anteparos = 0, portas = 0, vizinhas = 0, claros = 0, caixa, centro, sombra = null, claroPeso = 1, lustre = 0 }) {
  return {
    defs: { N_LAMPADAS: lampadas.length, N_ANTEPAROS: anteparos, N_PORTAS: portas, N_VIZINHAS: vizinhas, N_CLAROS: claros, ...(sombra && { COM_SOMBRA: 1 }), ...(lustre && { LUSTRE: 1 }) },
    u: {
      sombra: { value: sombra },
      lampadaPos: { value: lampadas.map(l => l.pos) }, lampadaCor: { value: lampadas.map(l => l.cor) }, lampadaTam: { value: lampadas.map(l => l.tamanho) },
      anteparoA: { value: pares(anteparos) }, anteparoB: { value: pares(anteparos).map(v => v.set(1, 0, 1, 0)) },
      vizinhaPos: { value: Array.from({ length: vizinhas }, () => new THREE.Vector3(0, 3, 0)) }, vizinhaCor: { value: Array.from({ length: vizinhas }, () => new THREE.Color(0)) },
      vizinhaTam: { value: Array(vizinhas).fill(0.28) }, vizinhaPeso: { value: Array(vizinhas).fill(0) },
      vaoA: { value: pares(vizinhas * 2) }, vaoB: { value: pares(vizinhas * 2) }, folhaA: { value: pares(vizinhas) }, folhaB: { value: pares(vizinhas).map(v => v.set(1, 0, 1, 0)) },
      claroPos: { value: Array.from({ length: claros }, () => new THREE.Vector3()) }, claroDir: { value: Array.from({ length: claros }, () => new THREE.Vector3(1, 0, 1)) },
      claroCor: { value: Array.from({ length: claros }, () => new THREE.Color(0)) }, claroPeso: { value: claroPeso },
      caixaMin: { value: caixa.min }, caixaMax: { value: caixa.max }, centro: { value: centro },
    },
  };
}

/** Prepara um material para a luz de um cômodo. extra: { defs, u, faixa } próprios da peça; faixa é o quanto o branco da imagem de luz vale. */
export function iluminar(m, luz, texturaRebatida, ambiente, extra = {}) {
  if (texturaRebatida) { m.lightMap = texturaRebatida; m.lightMapIntensity = Math.PI * (extra.faixa ?? 1); }
  m.envMap = ambiente; m.envMapIntensity = 1;
  const defs = { ...luz.defs, ...extra.defs }, texto = Object.entries(defs).map(([k, v]) => `#define ${k} ${v}`).join('\n');
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, luz.u, extra.u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${texto}\nvarying vec3 vMundo;
        #ifdef PORTA
          uniform mat4 fechada; varying vec3 vFechada;
        #endif
        #ifdef CORTINA
          attribute float abafa; varying float vAbafa;
        #endif
        #ifdef CLARAO
          attribute vec2 noPano; varying vec2 vNoPano;
        #endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vMundo = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
        #else
          vMundo = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        #endif
        #ifdef PORTA
          vFechada = ( fechada * vec4( transformed, 1.0 ) ).xyz;
        #endif
        #ifdef CORTINA
          vAbafa = abafa;
        #endif
        #ifdef CLARAO
          vNoPano = noPano;
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        ${texto}
        varying vec3 vMundo;
        uniform vec3 caixaMin, caixaMax, centro;
        #if N_LAMPADAS > 0
          uniform vec3 lampadaPos[ N_LAMPADAS ], lampadaCor[ N_LAMPADAS ]; uniform float lampadaTam[ N_LAMPADAS ];
        #endif
        #ifdef COM_SOMBRA
          uniform sampler2D sombra;
        #endif
        #if N_ANTEPAROS > 0
          uniform vec4 anteparoA[ N_ANTEPAROS ], anteparoB[ N_ANTEPAROS ];
        #endif
        #if N_VIZINHAS > 0
          uniform vec3 vizinhaPos[ N_VIZINHAS ], vizinhaCor[ N_VIZINHAS ]; uniform float vizinhaTam[ N_VIZINHAS ], vizinhaPeso[ N_VIZINHAS ];
          uniform vec4 vaoA[ 2 * N_VIZINHAS ], vaoB[ 2 * N_VIZINHAS ], folhaA[ N_VIZINHAS ], folhaB[ N_VIZINHAS ];
        #endif
        #if N_CLAROS > 0
          uniform vec3 claroPos[ N_CLAROS ], claroDir[ N_CLAROS ], claroCor[ N_CLAROS ]; uniform float claroPeso;
        #endif
        #ifdef PORTA
          varying vec3 vFechada; uniform samplerCube envFora; uniform vec3 foraMin, foraMax, foraCentro; uniform vec4 dobradica;
          uniform float abertura, abreParaDentro, eBatente, fundo, forcaDentro, forcaFora, espessura;
        #endif
        #ifdef MOVEL
          uniform sampler2D luzFechada; uniform float abertura, aparece;   // aparece: 0 no que está lá dentro, que fechado fica no escuro
        #endif
        #ifdef CORTINA
          varying float vAbafa;
        #endif
        #ifdef CLARAO
          varying vec2 vNoPano; uniform sampler2D clarao; uniform vec4 claraoOnde, claraoArea, claraoPara; uniform float claraoForca, claraoSolto;
        #endif
        ${GEOMETRIA}
        // corrige o reflexo do ambiente para as paredes do cômodo, e não para um infinito
        vec3 noComodo( vec3 d, vec3 mn, vec3 mx, vec3 c ) {
          vec3 e = d + vec3( equal( d, vec3( 0.0 ) ) ) * 1e-5;
          vec3 k = max( ( mx - vMundo ) / e, ( mn - vMundo ) / e );
          return vMundo + d * max( 0.0, min( min( k.x, k.y ), k.z ) ) - c;
        }`)
      .replace('#include <envmap_physical_pars_fragment>', REFLEXO)
      .replace('#include <lights_fragment_begin>', `${C.lights_fragment_begin}
        #ifdef PORTA                                          // de que lado da folha (ou a que profundidade do batente) está este ponto, com a porta fechada
          float fundura = dot( vFechada.xz - dobradica.xy, dobradica.zw );
          float ladoQuarto = eBatente > 0.5 ? 1.0 - clamp( fundura / fundo, 0.0, 1.0 ) : step( fundura, fundo );
        #endif
        ${LAMPADAS}`)
      .replace('#include <lights_fragment_maps>', AMBIENTE)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        #ifdef SOBRE_A_TELA                                   // reflexo somado ao que já está na tela, em cor de tela: conta só o quanto ele clareia um fundo de meia-luz
          #ifdef TONE_MAPPING
            #define NA_TELA( c ) linearToOutputTexel( vec4( toneMapping( c ), 1.0 ) ).rgb
          #else
            #define NA_TELA( c ) ( c )
          #endif
          gl_FragColor.rgb = NA_TELA( gl_FragColor.rgb + 0.22 ) - NA_TELA( vec3( 0.22 ) );
        #endif`)
      .replace('#include <tonemapping_fragment>', '#ifndef SOBRE_A_TELA\n#include <tonemapping_fragment>\n#endif')
      .replace('#include <colorspace_fragment>', '#ifndef SOBRE_A_TELA\n#include <colorspace_fragment>\n#endif');
  };
  const chave = JSON.stringify(defs);
  m.customProgramCacheKey = () => chave;
}

/** Fotografa a cena em volta de um ponto, para o brilho dos materiais. */
export function capturarAmbiente(renderer, cena, ponto) {
  const alvo = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubo = new THREE.CubeCamera(0.05, 30, alvo);
  cubo.position.copy(ponto);
  cubo.update(renderer, cena);
  const pm = new THREE.PMREMGenerator(renderer), pronto = pm.fromCubemap(alvo.texture);
  pm.dispose(); alvo.dispose();
  return pronto;
}
