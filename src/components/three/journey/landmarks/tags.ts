import {
  CanvasTexture,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Camera,
  type Matrix4,
} from 'three';
import { journey } from '../../../journey/state';
import type { Shared } from '../../signal/materials';
import { late, unlate } from '../late-pass';

/**
 * Scene tags: mono corner brackets around a thing on screen and a short mono label
 * on the brackets' top-left corner, in the HUD's letter-spaced style (the
 * harbour's TRK/MATCH, the port's pipeline steps). Screen space, on the late layer
 * (unfogged), drawn over everything.
 *
 * Every frame a landmark `set()`s each tag (its projected box, its state) and calls
 * `end()`, which applies the shared rules:
 *  - brackets hug the thing: its projected box plus a few pixels (PAD), and the
 *    lock's pop is small (POP), so a bracket is never much bigger than what it holds;
 *  - a tag whose box (brackets and label) would come within EDGE px of the frame's
 *    edge is hidden (never clipped);
 *  - near the teaser's text block (journey.avoid): hidden within TEASER_GAP px,
 *    fading out FADE_ZONE px further out;
 *  - where two tags overlap, the higher priority (else the nearer) keeps its place;
 *  - each tag fades in and out over 0.15 s (at once when frozen).
 */

/** Tags keep this far (CSS px) from the teaser's text block (closer, they are hidden), and start fading out FADE_ZONE further out. */
export const TEASER_GAP = 24;
export const FADE_ZONE = 48;
/** A tag whose box comes within this many CSS px of the frame's edge is hidden. */
export const EDGE = 24;
/** Bracket padding around the thing's projected box, and the lock's pop (fraction, decaying in ~0.2 s). CSS px. */
const PAD = 4;
const POP = 0.18;
const ROW = 32;
/** Atlas width (px): the longest label, "MAY 2025 · BSc COMPLETE", is ~330. */
const ATLAS_W = 400;
/** Label scale: atlas px → CSS px. */
const LABEL_K = 0.55;

export interface TagState {
  /** Projected box (device px, origin bottom left): centre and half size. */
  cx: number;
  cy: number;
  hx: number;
  hy: number;
  /** Seconds since it appeared; < 0 not shown. */
  age: number;
  /** Seconds since it turned accent (and switched to `altRow`); < 0 not. */
  altAge?: number;
  /** Atlas rows. */
  row: number;
  altRow?: number;
  /** A brief brighten (0..1). */
  ping?: number;
  /** Fraction of the label's characters shown (typing on). Default 1. */
  reveal?: number;
  /** Draw brackets (default) or the label alone, centred on the box's top-left. */
  bracket?: boolean;
  /** Overlap: higher keeps its place; ties go to the nearer. */
  priority?: number;
  distance?: number;
  /** Behind the camera, or otherwise out: hidden. */
  hidden?: boolean;
  /** Opacity, 0..1 (default 1): a step done, dimmed. */
  level?: number;
  /** Label size (default 1). */
  scale?: number;
  /** Tags of one group may touch (a station's labels, laid out together); the overlap rule applies between groups. */
  group?: number;
  /** With no room above its brackets (an overlap, the frame's edge), the label may go under them. Default false. */
  canFlip?: boolean;
  /** Try the label under the brackets first (with canFlip). */
  preferBelow?: boolean;
}

export interface TagBox {
  i: number;
  label: string;
  alpha: number;
  /** CSS px from the top left. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const _v = new Vector3();

/** The screen box (device px from the bottom left) of world points; `behind` if any is behind the camera. */
export function projectBox(points: Iterable<Vector3>, camera: Camera, res: { x: number; y: number }, m?: Matrix4) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let behind = false;
  // (Behind: nearer than the camera's near plane, 1 m unless a rig brings it in: Memorial's CAIR desk.)
  const near = -Math.min(1, (camera as Camera & { near?: number }).near ?? 1);
  for (const p of points) {
    _v.copy(p);
    if (m) _v.applyMatrix4(m);
    _v.applyMatrix4(camera.matrixWorldInverse);
    if (_v.z > near) behind = true;
    _v.applyMatrix4(camera.projectionMatrix);
    const x = (_v.x * 0.5 + 0.5) * res.x;
    const y = (_v.y * 0.5 + 0.5) * res.y;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, hx: Math.max(3, (maxX - minX) / 2), hy: Math.max(3, (maxY - minY) / 2), behind };
}

export class TagLayer {
  readonly meshes: Mesh[];
  private readonly n: number;
  private readonly labels: string[];
  private readonly atlas = document.createElement('canvas');
  private readonly tex: CanvasTexture;
  private readonly labelW: Float32Array;
  private readonly quad = new PlaneGeometry(2, 2);
  private readonly geo = new InstancedBufferGeometry();
  private readonly aRect: InstancedBufferAttribute;
  private readonly aState: InstancedBufferAttribute;
  private readonly aFx: InstancedBufferAttribute;
  private readonly aAlt: InstancedBufferAttribute;
  private readonly mats: ShaderMaterial[];
  private readonly uniforms;
  private readonly states: (TagState | null)[];
  private readonly shown: boolean[];
  private readonly alpha: number[];
  /** Each tag's label is under its brackets (an overlap or the frame's edge left no room above). */
  private readonly flip: boolean[];
  /** Each tag's box as last tested (for ?debug). */
  boxes: TagBox[] = [];
  /** ?debug: the tags last hidden by the frame's edge (EDGE), by index. */
  edgeHidden: number[] = [];
  /** ?debug: the tags last hidden for coming near the teaser's text, by index. */
  teaserHidden: number[] = [];
  /** ?debug: the tags last left out by an overlap, with the boxes they tried (CSS px from the top left). */
  overlapHidden: { label: string; tried: number[][] }[] = [];

  /**
   * @param count the number of tags
   * @param labels the atlas rows (each tag picks a row, and an alternate)
   */
  constructor(
    private readonly shared: Shared,
    count: number,
    labels: string[],
  ) {
    this.n = count;
    this.labels = labels;
    this.states = new Array(count).fill(null);
    this.shown = new Array(count).fill(false);
    this.alpha = new Array(count).fill(0);
    this.flip = new Array(count).fill(false);
    this.atlas.width = ATLAS_W;
    this.atlas.height = ROW * labels.length;
    this.tex = new CanvasTexture(this.atlas);
    this.tex.minFilter = this.tex.magFilter = LinearFilter;
    this.tex.generateMipmaps = false;
    this.labelW = new Float32Array(labels.length);

    this.geo.index = this.quad.index;
    this.geo.setAttribute('position', this.quad.getAttribute('position'));
    this.geo.instanceCount = count;
    this.aRect = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.aState = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.aFx = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.aAlt = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.geo.setAttribute('aRect', this.aRect);
    this.geo.setAttribute('aState', this.aState);
    this.geo.setAttribute('aFx', this.aFx);
    this.geo.setAttribute('aAlt', this.aAlt);
    this.uniforms = {
      uRes: shared.uResolution,
      uAccent: shared.uAccent,
      uWire: shared.uWire,
      uDpr: { value: 1 },
      uAtlas: { value: this.tex },
    };
    this.draw();
    document.fonts?.ready.then(() => this.draw()).catch(() => {});

    const R = labels.length;
    const vert = (label: boolean) => /* glsl */ `
      attribute vec4 aRect;   // centre (device px), half size (device px)
      attribute vec4 aState;  // age (s, <0 hidden), age since the accent flip (s, <0 not), label width (atlas px), row
      attribute vec4 aFx;     // opacity, ping (0..1), reveal (0..1 of the label), brackets with the label above (1) or below (2), or label only (0)
      attribute vec3 aAlt;    // alternate row, its width (atlas px), label scale
      uniform vec2 uRes;
      uniform float uDpr;
      varying vec2 vP;
      varying vec2 vHalf;
      varying vec4 vState;
      varying vec4 vFx;
      varying vec2 vUv;
      varying float vU;
      void main() {
        vState = aState;
        vFx = aFx;
        vU = 0.0;
        if (aState.x < 0.0 || aFx.x < 0.003${label ? '' : ' || aFx.w < 0.5'}) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        // The lock: brackets close in from a little out; a ping pops them a touch.
        float k = 1.0 + ${POP.toFixed(2)} * exp(-aState.x * 14.0) + 0.06 * aFx.y;
        vec2 hs = aRect.zw * k + ${PAD.toFixed(1)} * uDpr;
        vHalf = hs;
        vec2 px;
        ${
          label
            ? `
        bool alt = aState.y >= 0.0;
        float lw = alt ? aAlt.y : aState.z;
        float row = alt ? aAlt.x : aState.w;
        vec2 size = vec2(lw, 32.0) * 0.5 * uDpr * ${LABEL_K} * aAlt.z;
        // On the brackets' top-left corner, above them (label-only tags: at the box's top left).
        vec2 c = aRect.xy + (aFx.w > 1.5 ? vec2(-hs.x + size.x, -hs.y - size.y - 3.0 * uDpr) : aFx.w > 0.5 ? vec2(-hs.x + size.x, hs.y + size.y + 3.0 * uDpr) : vec2(-aRect.z + size.x, aRect.w - size.y));
        px = c + position.xy * size;
        float u = position.x * 0.5 + 0.5;
        vU = u;
        vUv = vec2(u * lw / ${ATLAS_W}.0, 1.0 - (row + 0.5 - position.y * 0.5) / ${R}.0);`
            : `
        px = aRect.xy + position.xy * hs;
        vP = position.xy * hs;
        vUv = vec2(0.0);`
        }
        gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
      }`;
    const colour = /* glsl */ `
      float matched = vState.y >= 0.0 ? smoothstep(0.0, 0.08, vState.y) : 0.0;
      vec3 tint = mix(uWire * 0.62, uAccent * 1.15, matched) * (1.0 + 0.9 * vFx.y);
      float on = smoothstep(0.0, 0.06, vState.x) * vFx.x;
      float blink = matched > 0.0 ? 0.82 + 0.18 * step(0.5, fract(vState.y * 1.6)) * (1.0 - step(2.0, vState.y)) : 1.0;
    `;
    const bracketMat = new ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert(false),
      fragmentShader: /* glsl */ `
        uniform vec3 uWire, uAccent;
        uniform float uDpr;
        varying vec2 vP;
        varying vec2 vHalf;
        varying vec4 vState;
        varying vec4 vFx;
        void main() {
          ${colour}
          vec2 q = vHalf - abs(vP);      // distance in from each edge (px)
          float len = min(12.0 * uDpr, min(vHalf.x, vHalf.y) * 0.45);
          float w = 1.3 * uDpr;
          float h = step(q.y, w) * step(q.x, len);
          float v = step(q.x, w) * step(q.y, len);
          float a = max(h, v);
          if (a <= 0.0) discard;
          gl_FragColor = vec4(tint * blink, on);
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: NormalBlending,
      toneMapped: false,
    });
    const labelMat = new ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert(true),
      fragmentShader: /* glsl */ `
        uniform vec3 uWire, uAccent;
        uniform sampler2D uAtlas;
        varying vec4 vState;
        varying vec4 vFx;
        varying vec2 vUv;
        varying float vU;
        void main() {
          ${colour}
          // Typing on: only the first part of the label (aFx.z).
          float vReveal = step(vU, vFx.z + 0.001);
          // Types on after the brackets lock, and again as it flips.
          float shown = smoothstep(0.12, 0.3, vState.x) * (vState.y >= 0.0 ? smoothstep(0.0, 0.12, vState.y) : 1.0) * vFx.x * vReveal;
          float a = texture2D(uAtlas, vUv).a * shown;
          if (a < 0.02) discard;
          gl_FragColor = vec4(tint * blink, a);
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: NormalBlending,
      toneMapped: false,
    });
    this.mats = [bracketMat, labelMat];
    this.meshes = this.mats.map((m) => {
      const mesh = late(new Mesh(this.geo, m));
      mesh.frustumCulled = false;
      mesh.renderOrder = 20;
      return mesh;
    });
  }

  private draw() {
    const c = this.atlas.getContext('2d')!;
    const family = getComputedStyle(document.documentElement).getPropertyValue('--signal-mono').trim() || 'monospace';
    c.clearRect(0, 0, this.atlas.width, this.atlas.height);
    c.font = `500 20px ${family}`;
    c.textBaseline = 'middle';
    c.fillStyle = '#fff';
    this.labels.forEach((t, i) => {
      // Letter-spaced like the HUD's mono labels.
      let x = 2;
      for (const ch of t) {
        c.fillText(ch, x, i * ROW + ROW / 2);
        x += c.measureText(ch).width + 2.6;
      }
      this.labelW[i] = Math.min(ATLAS_W, x);
    });
    this.tex.needsUpdate = true;
  }

  /**
   * A label-only tag's place just under tag `s`'s brackets, left-aligned with them (device px, as TagState):
   * a station's second label. Give both the same `group`.
   */
  below(s: { cx: number; cy: number; hx: number; hy: number }, dpr: number) {
    return { cx: s.cx - s.hx - PAD * dpr, cy: s.cy - s.hy - PAD * dpr - 5 * dpr, hx: 0, hy: 0 };
  }

  /** A label's width on screen (CSS px). */
  labelPx(row: number) {
    return this.labelW[row]! * LABEL_K;
  }

  /** Sets tag i for this frame (null: not shown). */
  set(i: number, s: TagState | null) {
    this.states[i] = s;
  }

  /**
   * Applies the layout rules and writes the instance data. `frozen` (reduced
   * motion, review freezes): tags appear and go at once.
   */
  end(dt: number, dpr: number, frozen: boolean) {
    const res = this.shared.uResolution.value;
    this.uniforms.uDpr.value = dpr;
    const avoid = journey.avoid;
    type Box = { i: number; d: number; p: number; g: number; x0: number; x1: number; y0: number; y1: number; below?: boolean; alt?: Box };
    /** Whether a box (device px from the bottom) comes within `gap` CSS px of the teaser block. */
    const within = (t: Box, gap: number) => {
      if (!avoid) return false;
      const g = gap * dpr;
      return t.x0 < avoid.x1 * dpr + g && avoid.x0 * dpr - g < t.x1 && t.y0 < res.y - avoid.y0 * dpr + g && res.y - avoid.y1 * dpr - g < t.y1;
    };
    const cands: Box[] = [];
    const edge: number[] = [];
    const near: boolean[] = new Array(this.n).fill(false);
    const touching: boolean[] = new Array(this.n).fill(false);
    for (let i = 0; i < this.n; i++) {
      const s = this.states[i];
      const alt = s?.altAge !== undefined && s.altAge >= 0;
      const row = s?.row ?? 0;
      const altRow = s?.altRow ?? row;
      this.aRect.setXYZW(i, s?.cx ?? 0, s?.cy ?? 0, s?.hx ?? 0, s?.hy ?? 0);
      this.aState.setXYZW(i, -1, alt ? s!.altAge! : -1, this.labelW[row]!, row);
      this.aAlt.setXYZ(i, altRow, this.labelW[altRow]!, s?.scale ?? 1);
      this.aFx.setXYZW(i, this.aFx.getX(i), s?.ping ?? 0, s?.reveal ?? 1, s?.bracket === false ? 0 : 1);
      if (!s) this.flip[i] = false;
      if (!s || s.hidden || s.age < 0) continue;
      // The whole tag's box (device px), at the lock's full pop and the wider of its two labels,
      // so nothing grows into the teaser or past the edge.
      const bracket = s.bracket !== false;
      const sc = s.scale ?? 1;
      const lw = Math.max(this.labelW[row]!, this.labelW[altRow]!) * LABEL_K * dpr * sc;
      const lh = ROW * LABEL_K * dpr * sc;
      const g = s.group ?? -1 - i;
      let box: Box;
      if (bracket) {
        const bx = s.hx * (1 + POP) + PAD * dpr;
        const by = s.hy * (1 + POP) + PAD * dpr;
        const x0 = s.cx - bx;
        const x1 = Math.max(s.cx + bx, s.cx - bx + lw);
        const above: Box = { i, d: s.distance ?? 0, p: s.priority ?? 0, g, x0, x1, y0: s.cy - by, y1: s.cy + by + lh + 3 * dpr };
        // The fallback: the label under the brackets.
        const under: Box = { ...above, y0: s.cy - by - lh - 3 * dpr, y1: s.cy + by, below: true };
        // Last frame's choice first, so a tag doesn't flip back and forth.
        box = !s.canFlip ? above : this.flip[i] || s.preferBelow ? { ...under, alt: above } : { ...above, alt: under };
      } else {
        const x0 = s.cx - s.hx;
        const y1 = s.cy + s.hy;
        box = { i, d: s.distance ?? 0, p: s.priority ?? 0, g, x0, x1: x0 + lw, y0: y1 - lh, y1 };
      }
      // Never clipped by the frame: within EDGE of it, hidden.
      const e = EDGE * dpr;
      const out = (b: Box) => b.x0 < e || b.y0 < e || b.x1 > res.x - e || b.y1 > res.y - e;
      if (out(box) && box.alt && !out(box.alt)) box = box.alt;
      else if (box.alt && out(box.alt)) delete box.alt;
      if (out(box)) {
        edge.push(i);
        continue;
      }
      this.aState.setX(i, s.age);
      near[i] = within(box, TEASER_GAP + FADE_ZONE);
      touching[i] = within(box, TEASER_GAP);
      cands.push(box);
    }
    // Priority first, then nearer; a tag that would overlap one already placed is left out. A tag
    // shown last frame gets a few pixels of grace, so one at the edge of an overlap doesn't flicker.
    cands.sort((a, b) => b.p - a.p || a.d - b.d);
    const placed: Box[] = [];
    const lost: Box[] = [];
    for (const c of cands) {
      if (near[c.i]) {
        this.shown[c.i] = false;
        continue;
      }
      const m = (this.shown[c.i] ? -3 : 3) * dpr;
      const hits = (b: Box, sameGroup: boolean) =>
        placed.some((p) => (sameGroup || p.g !== b.g) && b.x0 - m < p.x1 && p.x0 < b.x1 + m && b.y0 - m < p.y1 && p.y0 < b.y1 + m);
      let pick: Box | null = hits(c, false) ? null : c;
      // No room: the label on its other side of the brackets (clear of every placed tag, its own group's too).
      if (!pick && c.alt && !within(c.alt, TEASER_GAP + FADE_ZONE) && !hits(c.alt, true)) pick = c.alt;
      this.shown[c.i] = !!pick;
      if (!pick && journey.traceShot) lost.push(c);
      if (pick) {
        this.flip[c.i] = !!pick.below;
        placed.push(pick);
        Object.assign(c, pick);
      }
    }
    // Fades: in and out over 0.15 s; nearing the teaser, out; within TEASER_GAP of it or overlapping, at once.
    const fade = frozen ? 1 : 1 - Math.exp(-dt / 0.15);
    const isCand = new Array(this.n).fill(false);
    for (const c of cands) isCand[c.i] = true;
    for (let i = 0; i < this.n; i++) {
      if (!isCand[i]) this.shown[i] = false;
      const goal = this.shown[i] ? 1 : 0;
      if (!isCand[i] || touching[i] || (!this.shown[i] && !near[i])) this.alpha[i] = goal;
      else this.alpha[i] = this.alpha[i]! + (goal - this.alpha[i]!) * fade;
      this.aFx.setX(i, this.alpha[i]! * (this.states[i]?.level ?? 1));
      if (this.states[i] && this.states[i]!.bracket !== false) this.aFx.setW(i, this.flip[i] ? 2 : 1);
    }
    this.aRect.needsUpdate = this.aState.needsUpdate = this.aFx.needsUpdate = this.aAlt.needsUpdate = true;
    if (journey.traceShot) {
      this.edgeHidden = edge;
      this.teaserHidden = cands.filter((c) => near[c.i]).map((c) => c.i);
      const css = (b: Box) => [b.x0 / dpr, (res.y - b.y1) / dpr, b.x1 / dpr, (res.y - b.y0) / dpr].map(Math.round);
      this.overlapHidden = lost.map((c) => ({ label: this.labels[this.states[c.i]!.row]!, tried: [css(c), ...(c.alt ? [css(c.alt)] : [])] }));
      this.boxes = cands
        .filter((c) => this.alpha[c.i]! > 0.005)
        .map((c) => {
          const s = this.states[c.i]!;
          const alt = s.altAge !== undefined && s.altAge >= 0;
          return { i: c.i, label: this.labels[alt ? (s.altRow ?? s.row) : s.row]!, alpha: this.alpha[c.i]!, x0: c.x0 / dpr, x1: c.x1 / dpr, y0: (res.y - c.y1) / dpr, y1: (res.y - c.y0) / dpr };
        });
    }
  }

  /** Whether tag i is placed (shown and not faded out). */
  visible(i: number) {
    return this.shown[i]! && this.alpha[i]! > 0.05;
  }

  /** A label's drawn size (device px) at a scale: for a landmark that lays bare labels out beside what they name. */
  labelSize(row: number, dpr: number, scale = 1) {
    return { w: this.labelW[row]! * LABEL_K * dpr * scale, h: ROW * LABEL_K * dpr * scale };
  }

  dispose() {
    for (const m of this.meshes) unlate(m);
    this.quad.dispose();
    this.geo.dispose();
    for (const m of this.mats) m.dispose();
    this.tex.dispose();
  }
}
