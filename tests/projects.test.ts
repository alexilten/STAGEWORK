import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveScene } from '../src/core/engine/scene';
import { FAN_DEG } from '../src/core/engine/seating';
import { PROJECTS, getProject } from '../src/core/projects';
import { getPreset } from '../src/core/presets';
import { parseProject, serializeProject } from '../src/core/schema';

describe('project library', () => {
  it('ids are unique and every project has a thumbnail and its underlay on disk', () => {
    expect(new Set(PROJECTS.map((p) => p.id)).size).toBe(PROJECTS.length);
    for (const lp of PROJECTS) {
      expect(existsSync(`public/projects/${lp.id}.png`), lp.id).toBe(true);
      const p = lp.build();
      expect(p.presetId).toBe(`project:${lp.id}`);
      if (p.underlay?.url && !/^(https?:|model:)/.test(p.underlay.url)) {
        const glb = readFileSync(`public/${p.underlay.url}`);
        expect(glb.subarray(0, 4).toString('ascii')).toBe('glTF');
        expect(glb.length).toBeLessThan(6 * 1024 * 1024); // underlays stay small enough to ship
      }
    }
  });

  it.each(PROJECTS.map((p) => p.id))('%s resolves with no errors, whole-cabinet screens, and survives a JSON round trip', (id) => {
    const p = getProject(id)!.build();
    const s = resolveScene(p);
    expect(s.warnings.filter((w) => w.level === 'error').map((w) => w.message)).toEqual([]);
    expect(s.warnings.filter((w) => w.code.startsWith('led.')).map((w) => w.message)).toEqual([]);
    for (const o of s.objects) for (const v of o.position) expect(Number.isFinite(v), o.id).toBe(true);
    const again = resolveScene(parseProject(serializeProject(p)));
    expect(again.objects.length).toBe(s.objects.length);
    expect(parseProject(serializeProject(p)).underlay).toEqual(p.underlay);
  });
});

describe('SAP Sapphire 2026', () => {
  const p = getProject('sap-2026')!.build();
  const s = resolveScene(p);

  it('carries the approved design elements', () => {
    const led = Object.fromEntries(s.report.led.map((l) => [l.id, l]));
    // hero 47′6″ × 14′8″ and the Autonomous Wall 47′6″ × 6′6″ in 500 mm cabinets
    expect(led.hero.width.resolved).toBe(14500);
    expect(led.hero.height.resolved).toBe(4500);
    expect(led.autonomous.height.resolved).toBe(2000);
    for (const id of ['imag-l', 'imag-r', 'side-l', 'side-r', 'relay-l', 'relay-r', 'prompter-c', 'overflow-back', 'overflow-l']) expect(led[id], id).toBeTruthy();
    expect(p.stage.shape).toBe('thrust');
    expect(p.structure!.truss.map((t) => t.id)).toEqual(['angled-l', 'angled-r']);
    expect(p.show!.blocks.some((b) => b.id === 'demo-desk')).toBe(true);
  });

  it('seats the house in a wide fan and keeps the camera plan', () => {
    expect(p.seating.layout).toBe('radial');
    expect(s.report.seating!.capacity).toBeGreaterThan(5500);
    expect(s.report.broadcast!.cameras.length).toBe(5);
    expect(p.broadcast!.steadicam).toBe(true);
  });
});

describe('radial fan opening', () => {
  const span = (fanDeg?: number) => {
    const p = getPreset('panoramic-keynote').build();
    p.seating = { ...p.seating, fanDeg };
    const s = resolveScene(p);
    const fy = s.report.stage.depth.resolved / 2; // the fan's focus: middle of the deck
    const seats = s.objects.filter((o) => o.system === 'seating' && o.id.includes('SEAT'));
    expect(seats.length).toBeGreaterThan(100);
    const a = seats.map((o) => (Math.atan2(o.position[0], fy - o.position[1]) * 180) / Math.PI);
    return Math.max(...a) - Math.min(...a); // degrees the house covers
  };
  it('defaults to the 90° fan and opens wider on request, within limits', () => {
    expect(span(undefined)).toBeCloseTo(span(90), 0);
    expect(span(90)).toBeLessThan(92);
    expect(span(150)).toBeGreaterThan(140);
    expect(span(400)).toBeCloseTo(span(FAN_DEG.max), 0);
  });
});
