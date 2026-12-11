/**
 * Show rig geometry: where every lighting fixture in the design points its beam during a show, and the
 * one LED canvas the generated looks play across. Pure (no three.js), so the same maths runs in tests.
 * Model space: mm, Z up, origin at the downstage edge on the centreline, +Y upstage, +X house right.
 */
import type { Fixture } from '../core/catalog';
import type { LedLayout } from '../core/engine/led';
import type { MediaRect } from '../core/engine/media';
import type { SceneObject, Vec3 } from '../core/engine/types';

export interface ShowFixture {
  id: string;
  /** lens centre */
  head: Vec3;
  /** unit aim at rest */
  dir: Vec3;
  /** full beam (field) angle, radians */
  angle: number;
  /** a moving head: pans and tilts with the show */
  mover: boolean;
  type: Fixture['fixtureType'];
  /** lens radius, mm (for the glow) */
  lens: number;
}

export interface StageFrame {
  /** deck top, mm */
  deck: number;
  footprint: { minX: number; maxX: number; minY: number; maxY: number };
}

const DEG = Math.PI / 180;
const norm = (v: Vec3): Vec3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** Field angles by fixture type: typical zoom mid-range of the catalogue's heads, not a photometric claim. */
export const BEAM_ANGLE: Record<Fixture['fixtureType'], number> = { beam: 4 * DEG, spot: 16 * DEG, profile: 22 * DEG, wash: 28 * DEG, strobe: 60 * DEG };

/** Rotate a local vector by the object's yaw (Z) then tilt (X), as the viewport places the block. */
export function toWorld(o: Pick<SceneObject, 'rotationZ' | 'tilt'>, v: Vec3): Vec3 {
  const t = o.tilt ?? 0, ct = Math.cos(t), st = Math.sin(t);
  const x = v[0], y = v[1] * ct - v[2] * st, z = v[1] * st + v[2] * ct;
  const c = Math.cos(o.rotationZ), s = Math.sin(o.rotationZ);
  return [x * c - y * s, x * s + y * c, z];
}

/**
 * Every fixture's lens and resting aim. Overhead heads point straight down (booms already lie on their
 * side, so theirs points across the stage); anything in front of the stage, where a straight-down beam
 * would land in the audience, is focused back onto the presenter area instead.
 */
export function showFixtures(objects: SceneObject[], getFixture: (id: string) => Fixture | undefined, stage: StageFrame): ShowFixture[] {
  const out: ShowFixture[] = [];
  const fp = stage.footprint;
  const depth = Math.max(1000, fp.maxY - fp.minY);
  for (const o of objects) {
    if (o.layer !== '40_LIGHTING::40_01_FIXTURES') continue;
    const fx = getFixture(String(o.meta.catalogId ?? ''));
    if (!fx) continue;
    const form = fx.form ?? 'moving-head';
    const local: Vec3 = form === 'ellipsoidal' ? [0, fx.length * 0.55, -fx.height * 0.55] : form === 'batten' ? [0, 0, -fx.height] : [0, 0, -fx.height * 0.72];
    const off = toWorld(o, local);
    const head: Vec3 = [o.position[0] + off[0], o.position[1] + off[1], o.position[2] + off[2]];
    let dir = toWorld(o, [0, 0, -1]);
    if (head[1] < fp.minY + 300 || form === 'ellipsoidal') {
      // front light: focus on the presenter zone, a third of the way upstage, at chest height
      const target: Vec3 = [head[0] * 0.45, fp.minY + depth * 0.3, stage.deck + 1500];
      dir = norm([target[0] - head[0], target[1] - head[1], target[2] - head[2]]);
    }
    out.push({
      id: o.id, head, dir, type: fx.fixtureType,
      angle: form === 'batten' ? 40 * DEG : BEAM_ANGLE[fx.fixtureType],
      mover: form === 'moving-head' && fx.fixtureType !== 'strobe',
      lens: form === 'batten' ? Math.min(fx.width, fx.length) * 0.4 : Math.max(50, fx.width * 0.28),
    });
  }
  return out;
}

/**
 * Where a beam lands: on the deck when it comes down inside the stage footprint, else on the floor.
 * Beams aimed level or upward run out to `reach`. Returns the throw and whether a pool shows.
 */
export function beamThrow(head: Vec3, dir: Vec3, stage: StageFrame, reach = 18000): { length: number; floor: boolean; hit: Vec3 } {
  const at = (len: number): Vec3 => [head[0] + dir[0] * len, head[1] + dir[1] * len, head[2] + dir[2] * len];
  if (dir[2] < -0.05) {
    const fp = stage.footprint;
    if (head[2] > stage.deck) {
      const d = (head[2] - stage.deck) / -dir[2];
      const h = at(d);
      if (h[0] >= fp.minX && h[0] <= fp.maxX && h[1] >= fp.minY && h[1] <= fp.maxY) return { length: d, floor: true, hit: h };
    }
    const d = head[2] / -dir[2];
    if (d < reach * 2.5) return { length: d, floor: true, hit: at(d) };
  }
  return { length: reach, floor: false, hit: at(reach) };
}

/**
 * Mover choreography: the resting aim swung by up to `amp` radians. Neighbours mirror each other
 * (fans), and the whole rig rides one slow figure-of-eight so it reads as programmed, not random.
 */
export function moverAim(f: ShowFixture, index: number, time: number, amp: number): Vec3 {
  if (!f.mover || amp <= 0) return f.dir;
  const d = f.dir;
  // basis across the beam: u along world X (or Y for beams already running along X), v = d × u
  const ref: Vec3 = Math.abs(d[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const k = ref[0] * d[0] + ref[1] * d[1] + ref[2] * d[2];
  const u = norm([ref[0] - k * d[0], ref[1] - k * d[1], ref[2] - k * d[2]]);
  const v: Vec3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const side = index % 2 ? 1 : -1;
  const a = amp * Math.sin(time * 0.9 + index * 0.35) * side;
  const b = amp * 0.6 * Math.sin(time * 0.45 + index * 0.2);
  return norm([d[0] + u[0] * a + v[0] * b, d[1] + u[1] * a + v[1] * b, d[2] + u[2] * a + v[2] * b]);
}

export interface CanvasRect { x0: number; z0: number; width: number; height: number }

/** The LED canvas: every upright wall's front projection (world X / Z, mm) as one rectangle. */
export function showCanvasRect(led: LedLayout[]): CanvasRect | null {
  const walls = led.filter((L) => L.surface === 'wall');
  if (!walls.length) return null;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const L of walls) {
    const half = (L.chord / 2) * Math.abs(Math.cos(L.yaw)) + L.sagitta * Math.abs(Math.sin(L.yaw));
    x0 = Math.min(x0, L.origin[0] - half); x1 = Math.max(x1, L.origin[0] + half);
    z0 = Math.min(z0, L.origin[2]); z1 = Math.max(z1, L.top);
  }
  return { x0, z0, width: Math.max(1, x1 - x0), height: Math.max(1, z1 - z0) };
}

/**
 * The window of the looks' sphere that the canvas shows (az0, az1, el0, el1 in radians): 70° tall with
 * the horizon a fifth of the way up, as wide as the canvas's aspect asks, never more than all the way round.
 */
export function showBounds(aspect: number): [number, number, number, number] {
  const el0 = -14 * DEG, el1 = 56 * DEG;
  const az = Math.min(2 * Math.PI, (el1 - el0) * Math.max(0.2, aspect));
  return [-az / 2, az / 2, el0, el1];
}

/** The screen media's rect, normalised to the canvas (x, y, w, h in 0–1, y up). */
export function mediaInCanvas(c: CanvasRect, m: MediaRect): [number, number, number, number] {
  return [(m.cx - m.width / 2 - c.x0) / c.width, (m.cz - m.height / 2 - c.z0) / c.height, m.width / c.width, m.height / c.height];
}

/** Canvas column (0 … n−1) a point at world X sits in front of. */
export const zoneAt = (x: number, c: CanvasRect, n: number) => Math.max(0, Math.min(n - 1, Math.floor(((x - c.x0) / c.width) * n)));
