import { describe, expect, it } from 'vitest';
import { getCatalogItem, type Fixture } from '../src/core/catalog';
import { resolveScene } from '../src/core/engine/scene';
import { PRESETS } from '../src/core/presets';
import { presetCues } from '../src/show/cues';
import { matrixFor, MOD_TARGETS } from '../src/show/modulation';
import { SHOW_PRESETS, SOUNDSCAPES, VIDEO_PRESETS } from '../src/show/presets';
import { beamThrow, mediaInCanvas, moverAim, showBounds, showCanvasRect, showFixtures, toWorld, zoneAt, type StageFrame } from '../src/show/rig';

const fixture = (id: string) => { try { return getCatalogItem<Fixture>(id, 'fixture'); } catch { return undefined; } };
const frame = (s: ReturnType<typeof resolveScene>): StageFrame => ({ deck: s.report.stage.height.resolved, footprint: s.report.stage.footprint });
const len = (v: number[]) => Math.hypot(v[0], v[1], v[2]);

describe('show presets on a stage', () => {
  it('every offered show points at real looks and soundscapes, with a cue arc and a matrix', () => {
    const looks = new Set(VIDEO_PRESETS.filter((v) => !v.legacy).map((v) => v.id));
    const sounds = new Set(SOUNDSCAPES.filter((a) => !a.legacy).map((a) => a.id));
    expect(SHOW_PRESETS.length).toBeGreaterThanOrEqual(12);
    for (const p of SHOW_PRESETS) {
      expect(looks.has(p.video), p.id).toBe(true);
      expect(looks.has(p.drop), p.id).toBe(true);
      expect(sounds.has(p.soundscape), p.id).toBe(true);
      expect(presetCues(p).length).toBeGreaterThan(0);
      for (const r of matrixFor(p.id)) expect(MOD_TARGETS.some((t) => t.id === r.target)).toBe(true);
    }
  });
});

describe('show rig', () => {
  it('turns every lighting fixture of every stage preset into a beam with a unit aim', () => {
    for (const preset of PRESETS) {
      const scene = resolveScene(preset.build());
      const placed = scene.objects.filter((o) => o.layer === '40_LIGHTING::40_01_FIXTURES').length;
      const fx = showFixtures(scene.objects, fixture, frame(scene));
      expect(fx.length, preset.id).toBe(placed);
      for (const f of fx) {
        expect(len(f.dir)).toBeCloseTo(1, 6);
        expect(f.angle).toBeGreaterThan(0);
        expect(f.head.every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('points overhead heads down, front-of-house light back at the stage, booms across it', () => {
    const scene = resolveScene(PRESETS.find((p) => p.id === 'minimal-keynote')!.build());
    const fx = showFixtures(scene.objects, fixture, frame(scene));
    const foh = fx.filter((f) => f.id.startsWith('FIX.FOH.'));
    const elx = fx.filter((f) => f.id.startsWith('FIX.ELX'));
    expect(foh.length).toBeGreaterThan(0);
    for (const f of foh) { expect(f.dir[1]).toBeGreaterThan(0.3); expect(f.dir[2]).toBeLessThan(0); }
    for (const f of elx) expect(f.dir[2]).toBeCloseTo(-1, 6);
    const boom = toWorld({ rotationZ: Math.PI / 2, tilt: Math.PI / 2 }, [0, 0, -1]);
    expect(Math.abs(boom[2])).toBeLessThan(1e-9);
    expect(boom[0]).toBeLessThan(-0.99); // house-right boom aims house left
  });

  it('lands a downward beam on the deck inside the footprint, else on the floor, else runs out', () => {
    const st: StageFrame = { deck: 1000, footprint: { minX: -5000, maxX: 5000, minY: 0, maxY: 6000 } };
    const deck = beamThrow([0, 3000, 8000], [0, 0, -1], st);
    expect(deck).toMatchObject({ floor: true });
    expect(deck.length).toBeCloseTo(7000, 6);
    const floor = beamThrow([9000, 3000, 8000], [0, 0, -1], st);
    expect(floor.length).toBeCloseTo(8000, 6);
    expect(beamThrow([0, 0, 2000], [1, 0, 0], st, 15000)).toMatchObject({ floor: false, length: 15000 });
  });

  it('moves only movers, stays a unit vector, and mirrors neighbours', () => {
    const base = { id: 'a', head: [0, 0, 8000] as [number, number, number], dir: [0, 0, -1] as [number, number, number], angle: 0.2, type: 'spot' as const, lens: 80 };
    expect(moverAim({ ...base, mover: false }, 0, 3, 0.5)).toEqual(base.dir);
    const a = moverAim({ ...base, mover: true }, 0, 1.3, 0.5), b = moverAim({ ...base, mover: true }, 1, 1.3, 0.5);
    expect(len(a)).toBeCloseTo(1, 9);
    expect(Math.sign(a[0])).not.toBe(Math.sign(b[0]));
  });
});

describe('show canvas', () => {
  it('spans every upright wall and maps a frontal window of the looks', () => {
    const scene = resolveScene(PRESETS.find((p) => p.id === 'product-launch')!.build());
    const r = showCanvasRect(scene.report.led)!;
    for (const L of scene.report.led.filter((l) => l.surface === 'wall')) {
      expect(L.origin[0]).toBeGreaterThanOrEqual(r.x0 - 1);
      expect(L.origin[0]).toBeLessThanOrEqual(r.x0 + r.width + 1);
      expect(L.top).toBeLessThanOrEqual(r.z0 + r.height + 1);
    }
    const [az0, az1, el0, el1] = showBounds(16 / 9);
    expect(az1).toBeCloseTo(-az0, 9);
    expect(el0).toBeLessThan(0);
    expect(el1).toBeGreaterThan(0);
    expect(showBounds(20)[1] - showBounds(20)[0]).toBeCloseTo(2 * Math.PI, 9);
    expect(mediaInCanvas({ x0: 0, z0: 0, width: 100, height: 50 }, { cx: 50, cz: 25, width: 50, height: 25 })).toEqual([0.25, 0.25, 0.5, 0.5]);
    expect(zoneAt(-1e9, r, 16)).toBe(0);
    expect(zoneAt(1e9, r, 16)).toBe(15);
  });
  it('has no canvas without upright walls', () => {
    expect(showCanvasRect([])).toBeNull();
  });
});
