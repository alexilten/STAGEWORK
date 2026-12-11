import { DEFAULT_AUDIO, type LedWallParams, type Project, type ScenicBlockParams } from './schema';
import { baseProject, ledWall, placedWall } from './presets';
import { ft, type Mm } from './units';

/**
 * Project library: real shows built natively in STAGECRAFT, so every element stays editable
 * (seats, LED, rigging, lighting, cameras and POV shots) while the source model rides along as an
 * underlay. Presets are generic starting points; projects are specific designs.
 */
export interface LibraryProject {
  id: string;
  name: string;
  client: string;
  venue: string;
  date: string;
  summary: string;
  /** where the layout came from */
  sources: string[];
  build: () => Project;
}

/** a block whose front face sits `gap` behind a wall's front face (x, y), turned with it */
const behind = (x: Mm, y: Mm, yawDeg: number, gap: Mm): [Mm, Mm] => {
  const t = (yawDeg * Math.PI) / 180;
  return [Math.round(x - Math.sin(t) * gap), Math.round(y + Math.cos(t) * gap)];
};

/**
 * SAP Sapphire 2026, Orlando keynote theatre.
 *
 * Plan positions are measured from the Rhino model 26-0130_SAP_MY.3dm (feet, mapped to STAGECRAFT mm about
 * the stage centreline x = −11.075′ and the main-deck downstage edge y = 106.59′):
 *  - deck 36″ high, a tapered thrust: 59′ × 9′7″ main deck narrowing to 27′ at the tip
 *  - hero LED 47′6″ × 14′8″ (14.5 × 4.5 m of 500 mm cabinets), 6′6″ above the deck, over the Autonomous Wall:
 *    47′6″ × 6′6″ of 2.6 mm LED behind frosted acrylic layers
 *  - two pairs of 3:4 side screens in matte mid-grey shrouds, toed out 8.8° to the side wedges
 *  - demo desk 6′7″ × 3′4″ high, house right of centre
 *  - V of angled lighting truss over the thrust, upstage truss, front light, side booms
 *  - house: 5,611 seats in a fan round the thrust, cameras 1 and 4 cross-shooting from the sides,
 *    2 and 3 at the centre platform, 5 a Steadicam; 6 × 55″ DSMs, a centre prompter at FOH
 *  - relay screens 6 × 3.5 m (back: delay, front: prompter) and 5 × 9 m overflow screens
 */
function sap2026(): Project {
  const p = baseProject('SAP Sapphire 2026 — Orlando', 'project:sap-2026');
  // tapered thrust: hire decking can't taper, so a 40′ × 16′ thrust stands in for it (the underlay shows the cut)
  p.stage = { ...p.stage, width: ft(60), depth: ft(12), height: ft(3), finish: 'graphite', shape: 'thrust', thrust: { width: ft(40), depth: ft(16) } };
  const LED = 'generic.led-500-2.6';
  const HOUSE = 'absen.pl3.9-v10';
  const side = (id: string, name: string, x: Mm, y: Mm, yawDeg: number, width: Mm, height: Mm): LedWallParams =>
    placedWall(p, { id, name, cabinetId: LED, width, height, elevation: ft(3), base: 'floor', yawDeg, header: false, x, y });
  p.ledWalls = [
    ledWall({ id: 'hero', name: 'Hero LED', cabinetId: LED, width: 14500, height: 4500, elevation: ft(6, 6), upstageGap: -1820 }),
    ledWall({ id: 'autonomous', name: 'Autonomous Wall (LED behind frosted acrylic)', cabinetId: LED, width: 14500, height: 2000, elevation: 0, upstageGap: -2170, header: false }),
    side('imag-l', 'Side screen left (IMAG)', -10780, 1010, -8.8, 3500, 4500),
    side('imag-r', 'Side screen right (IMAG)', 10780, 1010, 8.8, 3500, 4500),
    side('side-l', 'Outer screen left', -15040, 1670, -8.8, 2500, 3500),
    side('side-r', 'Outer screen right', 15040, 1670, 8.8, 2500, 3500),
    // in the house: relay screens face the back rows (their fronts carry the presenters' prompters), overflow on the back walls
    placedWall(p, { id: 'relay-l', name: 'Relay screen left (delay)', cabinetId: HOUSE, width: 6000, height: 3500, elevation: 6100, base: 'floor', yawDeg: -36.6, header: false, x: -24030, y: -27780 }),
    placedWall(p, { id: 'relay-r', name: 'Relay screen right (delay)', cabinetId: HOUSE, width: 6000, height: 3500, elevation: 6100, base: 'floor', yawDeg: 36.6, header: false, x: 24030, y: -27780 }),
    // centre prompter on the FOH platform, 3 × 5 m of cabinets, facing the stage
    placedWall(p, { id: 'prompter-c', name: 'Centre prompter (FOH)', cabinetId: HOUSE, width: 3000, height: 5000, elevation: 1500, base: 'floor', yawDeg: 180, header: false, x: 0, y: -40100 }),
    placedWall(p, { id: 'overflow-back', name: 'Overflow screen (back wall)', cabinetId: HOUSE, width: 9000, height: 5000, elevation: 3780, base: 'floor', yawDeg: 180, header: false, x: 0, y: -62300 }),
    placedWall(p, { id: 'overflow-l', name: 'Overflow screen (house left)', cabinetId: HOUSE, width: 9000, height: 5000, elevation: 3780, base: 'floor', yawDeg: 135, header: false, x: -40780, y: -47070 }),
  ];
  const shroud = (id: string, name: string, x: Mm, y: Mm, yawDeg: number, width: Mm, depth: Mm, height: Mm): ScenicBlockParams => {
    const [bx, by] = behind(x, y, yawDeg, 120 + depth / 2);
    return { id, name, x: bx, y: by, z: 0, width, depth, height, yawDeg };
  };
  p.show!.blocks = [
    shroud('shroud-imag-l', 'Screen shroud left (matte mid-grey)', -10780, 1010, -8.8, ft(12, 3), 1100, 5600),
    shroud('shroud-imag-r', 'Screen shroud right (matte mid-grey)', 10780, 1010, 8.8, ft(12, 3), 1100, 5600),
    shroud('shroud-side-l', 'Outer screen shroud left', -15040, 1670, -8.8, 2790, 1000, 4500),
    shroud('shroud-side-r', 'Outer screen shroud right', 15040, 1670, 8.8, 2790, 1000, 4500),
    { id: 'demo-desk', name: 'Demo desk (soft matte aluminium)', x: 4750, y: 300, z: ft(3), width: ft(6, 7), depth: 760, height: ft(3, 4), yawDeg: -40 },
  ];
  // lighting: the V of angled truss over the thrust (30 movers in the model at ~32′), front light, upstage beams, side booms
  p.structure!.truss = [
    { id: 'angled-l', from: [-11410, 1340, 10400], to: [-600, -9420, 10400] },
    { id: 'angled-r', from: [11410, 1340, 10400], to: [600, -9420, 10400] },
  ];
  p.rigging.front = { enabled: true, distance: 6000, trim: 9500, width: 20000 };
  p.lighting = {
    ...p.lighting, enabled: true, fixtureId: 'martin.mac-aura-xb', count: 14,
    electrics: { count: 2, perBatten: 10, firstAt: 1000, spacing: 1800, trim: 9500, fixtureId: 'robe.megapointe' },
    booms: { enabled: true, perBoom: 6, height: 4500, fixtureId: 'chauvet.maverick-storm-1-wash' },
  };
  p.audio = { ...DEFAULT_AUDIO, enabled: false };
  // house: a 150° fan of 5,611 seats round the thrust (front row 35′6″ from the main deck on the centreline)
  p.seating = { ...p.seating, enabled: true, layout: 'radial', count: 5611, fanDeg: 150, frontDistance: 10820, seatsPerBlock: 14, accessible: true };
  p.broadcast = {
    ...p.broadcast!, enabled: true,
    foh: { cameras: 2, placement: 'custom', distance: 38000, standing: false },
    sideCams: true, steadicam: true, handheld: false,
    rail: { enabled: false, length: 9000, prompter: false },
    jib: { enabled: false, side: 'left', reachFt: 24 },
    ptz: { count: 0, mount: 'truss' },
    prompters: { presidential: false, dsm: 'stand', dsmCount: 6, foh: 'off' },
  };
  // a column-free hall, wider than a typical ballroom (383′ × 229′, 40′ clear): ballroom shell with the size confirmed
  p.venue = { ...p.venue!, enabled: true, archetype: 'ballroom', width: 116900, depth: 69900, upstage: 2900, clearHeight: 12280, override: true };
  p.underlay = { name: 'SAP Rhino model (slim)', url: 'references/sap-2026.glb', opacity: 0.3 };
  return p;
}

export const PROJECTS: LibraryProject[] = [
  {
    id: 'sap-2026', name: 'SAP Sapphire 2026', client: 'SAP', venue: 'Orlando keynote theatre', date: 'May 2026',
    summary: 'Tapered thrust into a 5,611-seat fan, 47′6″ hero LED over the Autonomous Wall, two pairs of shrouded 3:4 side screens, a V of angled truss, five cameras and the full prompter plan.',
    sources: ['Rhino model 26-0130_SAP_MY.3dm (slimmed to the underlay)'],
    build: sap2026,
  },
];

export const getProject = (id: string) => PROJECTS.find((p) => p.id === id);
