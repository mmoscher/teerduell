/** Shared shaders: one material for all vertex-coloured solids, car paint, sky and reflections. */
import * as THREE from 'three';
import { noiseTexture } from './textures';
import type { ThemeLook } from './themes';

/** Reads the finish that the builder packed into the alpha of the vertex colour. */
const FINISH = `
  // Values from 0.51 up mean plain surfaces; the gap keeps rounding on phones from turning wet asphalt into black metal.
  float fin = vColor.a;
  roughnessFactor = fin < 0.497 ? fin * 2.0 : max( fin - 0.5, 0.01 ) * 2.0;
  float metalPart = fin < 0.497 ? 1.0 : 0.0;`;
type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
const swap = (s: Shader, list: [string, string][]) => { for (const [a, b] of list) s.fragmentShader = s.fragmentShader.replace(`#include <${a}>`, b); };

export interface SolidOptions extends THREE.MeshStandardMaterialParameters {
  /** Breaks up the tiling of ground textures with slow brightness changes; metres per unit of uv. */
  mottle?: number;
}
/** `rich` = physically based with reflections, otherwise plain diffuse light for slow devices. */
export function solidMaterial(rich: boolean, o: SolidOptions = {}): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  const { mottle, ...p } = o;
  const m = rich ? new THREE.MeshStandardMaterial({ vertexColors: true, ...p }) : new THREE.MeshLambertMaterial({ vertexColors: true, ...pickPlain(p) });
  m.onBeforeCompile = (s) => {
    if (mottle) {
      s.uniforms.uNoise = { value: noiseTexture() };
      s.fragmentShader = `uniform sampler2D uNoise;\n${s.fragmentShader}`;
    }
    swap(s, [['color_fragment', `diffuseColor.rgb *= vColor.rgb;${o.transparent ? ' diffuseColor.a *= vColor.a;' : ''}
      ${mottle ? `vec2 slow = vMapUv * ${mottle.toFixed(3)}; float mot = texture2D( uNoise, slow / 61.0 ).r${rich ? ' * 0.6 + texture2D( uNoise, slow.yx / 23.0 ).g * 0.4' : ''}; diffuseColor.rgb *= 0.72 + 0.56 * mot;` : ''}
      ${rich ? 'diffuseColor.rgb = max( vec3( 0.0 ), mix( vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ), diffuseColor.rgb, 1.22 ) ); // reflections wash colours out' : ''}`]]);
    if (rich && !o.transparent) swap(s, [['roughnessmap_fragment', `float roughnessFactor = roughness;${FINISH}${mottle ? ' roughnessFactor = clamp( roughnessFactor + ( mot - 0.5 ) * 0.5, 0.06, 1.0 );' : ''}`], ['metalnessmap_fragment', 'float metalnessFactor = metalPart;']]);
  };
  m.customProgramCacheKey = () => `solid/${rich}/${mottle ?? 0}/${!!o.transparent}`;
  return m;
}
function pickPlain(p: THREE.MeshStandardMaterialParameters): THREE.MeshLambertMaterialParameters {
  const { roughness: _r, metalness: _m, normalMap: _n, normalScale: _s, envMapIntensity: _e, roughnessMap: _q, ...rest } = p; return rest;
}

export interface PaintUniforms { uPaint: { value: THREE.Color }; uBrake: { value: THREE.Color }; uLamp: { value: number }; uWear: { value: number } }
/** Everything of one car body in a single material: lacquer, trim, glass, chrome, lamps and brake lights. */
export function carMaterial(color: number, rich: boolean, fade: THREE.MeshPhysicalMaterialParameters): { mat: THREE.MeshPhysicalMaterial; u: PaintUniforms } {
  const u: PaintUniforms = { uPaint: { value: new THREE.Color(color) }, uBrake: { value: new THREE.Color(0) }, uLamp: { value: 1 }, uWear: { value: 0 } };
  const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, clearcoat: rich ? 1 : 0, clearcoatRoughness: 0.06, ...fade });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = `uniform vec3 uPaint, uBrake; uniform float uLamp, uWear;\n${s.fragmentShader}`;
    swap(s, [
      ['color_fragment', `diffuseColor.rgb *= vColor.rgb; float coat = 0.0;
        float roughCar = 0.6, metalCar = 0.0; float kind = vColor.a;
        if ( kind > 3.5 ) { diffuseColor.rgb = vec3( 0.22, 0.012, 0.012 ); totalEmissiveRadiance += uBrake; roughCar = 0.25; }
        else if ( kind > 2.5 ) { totalEmissiveRadiance += vColor.rgb * uLamp; roughCar = 0.15; }
        else if ( kind > 1.5 ) { diffuseColor.rgb *= uPaint; coat = 1.0 - uWear; roughCar = mix( 0.42, 0.9, uWear ); metalCar = 0.12; }
        else { roughCar = kind < 0.5 ? kind * 2.0 : ( kind - 0.5 ) * 2.0; metalCar = kind < 0.5 ? 1.0 : 0.0; }`],
      ['roughnessmap_fragment', 'float roughnessFactor = roughCar;'], ['metalnessmap_fragment', 'float metalnessFactor = metalCar;'],
      ['lights_physical_fragment', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= coat;
        #endif`],
      // Reflections on cars are stronger than the lighting of the world around them.
      ['lights_fragment_end', `#include <lights_fragment_end>
        reflectedLight.indirectSpecular *= 1.7;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect *= 2.1;
        #endif`],
    ]);
  };
  mat.customProgramCacheKey = () => 'car';
  return { mat, u };
}

const SKY_VERT = 'varying vec3 vDir; void main(){ vDir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }';
const SKY_FRAG = `varying vec3 vDir; uniform vec3 top, low, ground, sunColor, sunDir; uniform float clouds, stars; uniform sampler2D uNoise;
void main(){
  vec3 d=normalize(vDir); float h=d.y;
  vec3 c=mix(low,top,pow(clamp(h*1.7,0.,1.),.62));
  float s=max(dot(d,sunDir),0.); c+=sunColor*(pow(s,900.)*6.+pow(s,24.)*.22+pow(s,4.)*.08);
  if(h>.015){ vec2 p=d.xz/(h+.22); float n=texture2D(uNoise,p*.09).r*.6+texture2D(uNoise,p*.27+.3).g*.4; float k=smoothstep(.5,.74,n)*clouds*smoothstep(.015,.2,h);
    c=mix(c,low*.35+vec3(.72)+sunColor*.06,k*.8); if(stars>0.) c+=vec3(smoothstep(.985,1.,texture2D(uNoise,p*1.9).b))*stars; }
  else c=mix(low,ground,smoothstep(0.,-.12,h));
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export function skyDome(look: ThemeLook, radius = 1000): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const m = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    uniforms: { top: { value: new THREE.Color(look.sky[0]) }, low: { value: new THREE.Color(look.sky[1]) }, ground: { value: new THREE.Color(look.ground[0]).multiplyScalar(0.55) }, sunColor: { value: new THREE.Color(look.sun) }, sunDir: { value: new THREE.Vector3(...look.sunDir).normalize() }, clouds: { value: look.night ? 0.12 : 1 }, stars: { value: look.night ? 0.7 : 0 }, uNoise: { value: noiseTexture() } },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), m); mesh.renderOrder = -10; mesh.frustumCulled = false;
  return mesh;
}

/** Small scene whose picture becomes the reflections: sky, sun and a few soft boxes that draw highlights along the car bodies. */
export function reflectionScene(look: ThemeLook): { scene: THREE.Scene; dispose(): void } {
  const scene = new THREE.Scene(), sky = skyDome(look, 50), used: (THREE.BufferGeometry | THREE.Material)[] = [sky.geometry, sky.material];
  scene.add(sky);
  const panel = (azimuth: number, elevation: number, w: number, h: number, color: number, power: number) => {
    const g = new THREE.PlaneGeometry(w, h), m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide, toneMapped: false }), k = new THREE.Mesh(g, m);
    k.position.set(Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.sin(azimuth)).multiplyScalar(20); k.lookAt(0, 0, 0); scene.add(k); used.push(g, m);
  };
  if (look.night) {
    panel(-2.4, 0.95, 16, 3, 0xff4fb0, 5); panel(-1.2, 0.8, 14, 3, 0x37e0ff, 5); panel(0.6, 0.7, 16, 3, 0xffd9a0, 5); panel(2.6, 0.6, 18, 2.5, 0x9a7bff, 5); panel(-2.0, 1.35, 6, 6, 0xcfe0ff, 2);
  } else {
    const [x, y, z] = look.sunDir; panel(Math.atan2(z, x), Math.atan2(y, Math.hypot(x, z)), 7, 7, look.sun, 9);
    panel(-2.36, 0.98, 22, 4.5, 0xffffff, 2.6); panel(-0.7, 0.75, 14, 3, 0xffffff, 1.9); panel(2.3, 0.7, 14, 3, 0xffffff, 1.7);
  }
  return { scene, dispose: () => { for (const k of used) k.dispose(); } };
}
/** Energy shield: clear in the middle, bright towards the rim. */
export function bubbleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float vRim; varying vec3 vP; void main(){ mat4 m=modelViewMatrix*instanceMatrix; vec4 p=m*vec4(position,1.); vec3 n=normalize(mat3(m)*normal); vRim=1.-abs(dot(n,normalize(-p.xyz))); vP=position; gl_Position=projectionMatrix*p; }',
    fragmentShader: 'varying float vRim; varying vec3 vP; void main(){ float r=pow(vRim,2.2), band=.5+.5*sin(vP.y*16.); gl_FragColor=vec4(vec3(.25,1.,.55)*(r*1.1+.1+band*.07),1.);\n#include <colorspace_fragment>\n}',
  });
}
