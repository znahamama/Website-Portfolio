import { BlendFunction, Effect, EffectAttribute, ShaderPass } from 'postprocessing';
import {
  Data3DTexture,
  HalfFloatType,
  LinearFilter,
  NearestFilter,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  Uniform,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Texture,
  type Vector3,
  type WebGLRenderer,
} from 'three';
import type { Shared } from './materials';

// Tileable scalar field. Linear filtering supplies eight interpolated lattice
// samples per lookup, with no image download or per-frame texture uploads.
function noiseVolume() {
  const size = 32;
  const data = new Uint8Array(size ** 3);
  let seed = 719;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const tex = new Data3DTexture(data, size, size, size);
  tex.format = RedFormat;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

const march = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform highp sampler3D field;
  uniform vec3 eye, lamp, outward, uHaze, uFog, uInk, uAccent;
  uniform mat4 inverseProjection, cameraWorld;
  uniform float uTime, uFogDensity, uMouseHole, lampOn;
  uniform vec2 uMouse, uResolution;
  varying vec2 vUv;
  void main() {
    vec4 hit = inverseProjection * vec4(vUv * 2.0 - 1.0, texture2D(sceneDepth, vUv).r * 2.0 - 1.0, 1.0);
    vec3 ray = mat3(cameraWorld) * (hit.xyz / hit.w);
    float end = min(length(ray), 3600.0);
    ray = normalize(ray);
    vec2 cursor = (vUv - uMouse) * vec2(uResolution.x / uResolution.y, 1.0);
    float density = uFogDensity * (1.0 - uMouseHole * exp(-dot(cursor,cursor) / 0.025));
    vec3 drift = uTime * vec3(0.00035,0.00009,-0.00018);
    vec3 sky = mix(uHaze * 0.8, uFog, smoothstep(0.0,0.2,ray.y));
    sky = mix(sky, uInk, smoothstep(0.1,0.7,ray.y));
    float trans = 1.0;
    vec3 light = vec3(0.0);
    float start = 0.0;
    for (int i = 0; i < 8; ++i) {
      float s = float(i + 1) / 8.0;
      float next = end * s * s;
      vec3 p = eye + ray * (0.5 * (start + next));
      float noise = texture(field,p * 0.00032 + drift).r * 0.7
                  + texture(field,p * 0.00095 - drift).r * 0.3;
      float extinction = density * (0.25 + noise * noise * 3.3) * exp(-max(0.0,p.y-40.0) / 270.0);
      float segment = 1.0 - exp(-extinction * (next-start));
      light += trans * segment * sky;
      trans *= 1.0 - segment;
      start = next;
    }
    // Integrate the narrow window lobe at closest approach. A distant depth
    // stop can otherwise put every march sample on either side of the shaft.
    vec3 delta = eye - lamp;
    float facing = dot(ray,outward);
    float across = max(0.001,1.0-facing*facing);
    float along = clamp((dot(delta,outward)-facing*dot(delta,ray))/across, 0.0, 32.0);
    vec3 centre = lamp + outward * along;
    float nearBeam = dot(centre-eye,ray);
    float radius = 0.34 + 0.095 * along;
    vec3 miss = eye + ray * nearBeam - centre;
    float chord = min(12.0, 1.77 * radius * inversesqrt(across));
    float visible = smoothstep(-radius,radius,end-nearBeam) * step(0.0,nearBeam);
    float beam = exp(-dot(miss,miss)/(radius*radius) - along/12.0);
    float beamDensity = max(density, 0.0032 * (1.0 - uMouseHole * exp(-dot(cursor,cursor) / 0.025)));
    light += uAccent * lampOn * beamDensity * chord * visible * beam * 28.0 * exp(-beamDensity * max(0.0,nearBeam));
    gl_FragColor = vec4(light,trans);
  }
`;

const composite = /* glsl */ `
  uniform sampler2D volume;
  uniform vec2 volumeSize;
  uniform float density;
  void mainImage(const in vec4 color, const in vec2 uv, const in float depth, out vec4 result) {
    if (density <= 0.0) { result = color; return; }
    vec2 pixel = uv * volumeSize - 0.5;
    vec2 f = fract(pixel);
    vec4 fog = vec4(0.0);
    float total = 0.0;
    for (int i=0; i<4; ++i) {
      vec2 corner = vec2(float(i % 2),float(i / 2));
      vec2 tap = (floor(pixel) + corner + 0.5) / volumeSize;
      vec2 w = mix(1.0-f,f,corner);
      float error = abs(depth-readDepth(tap)) / max(0.0003,1.0-depth);
      float weight = w.x*w.y / (1.0 + 500.0 * error * error);
      fog += texture2D(volume,tap) * weight;
      total += weight;
    }
    fog /= max(total,0.000001);
    result = vec4(color.rgb * fog.a + fog.rgb,color.a);
  }`;

export class HarbourFog extends Effect {
  private target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  private field = noiseVolume();
  private pass: ShaderPass;
  private depth = new Uniform<Texture | null>(null);
  private size = new Vector2();
  constructor(
    camera: PerspectiveCamera,
    private shared: Shared,
    lamp: Vector3,
    outward: Vector3,
    lampOn: { value: number },
  ) {
    super('HarbourFog', composite, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.SRC,
    });
    this.uniforms.set('volume', new Uniform(this.target.texture));
    this.uniforms.set('volumeSize', new Uniform(this.size));
    this.uniforms.set('density', shared.uFogDensity);
    this.pass = new ShaderPass(
      new ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          ...shared,
          lampOn,
          lamp: new Uniform(lamp),
          outward: new Uniform(outward),
          eye: new Uniform(camera.position),
          inverseProjection: new Uniform(camera.projectionMatrixInverse),
          cameraWorld: new Uniform(camera.matrixWorld),
          sceneDepth: this.depth,
          field: new Uniform(this.field),
        },
        vertexShader:
          'varying vec2 vUv; void main(){vUv=position.xy*0.5+0.5;gl_Position=vec4(position.xy,0.0,1.0);}',
        fragmentShader: march,
      }),
    );
  }
  override setDepthTexture(texture: Texture) {
    this.depth.value = texture;
  }
  override setSize(w: number, h: number) {
    this.size.set(Math.ceil(w / 2), Math.ceil(h / 2));
    this.target.setSize(this.size.x, this.size.y);
  }
  override update(renderer: WebGLRenderer) {
    if (this.shared.uFogDensity.value > 0) this.pass.render(renderer, null, this.target);
  }
  override dispose() {
    this.pass.dispose();
    this.field.dispose();
    this.target.dispose();
  }
}
