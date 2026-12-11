/**
 * Import an existing 3D model as a project underlay. Every format is normalised to one .glb in
 * metres, Y-up (three.js / glTF convention), on the STAGECRAFT origin, and stored in this browser
 * (projectStore). Very large CAD files should be slimmed first (scripts/slim_3dm.py).
 */
import * as THREE from 'three';
import { loadRhino } from '../export/browser';

export type ImportUnits = 'auto' | 'mm' | 'cm' | 'm' | 'in' | 'ft';
export type ImportUp = 'auto' | 'z' | 'y';
export type ImportOrigin = 'centre' | 'keep';
export interface ImportOptions { units: ImportUnits; up: ImportUp; origin: ImportOrigin }
export interface ImportResult { glb: Blob; triangles: number; meshes: number; size: [number, number, number]; units: string; notes: string[] }

export const IMPORT_ACCEPT = '.3dm,.glb,.gltf,.obj,.fbx,.stl';
const TO_M: Record<Exclude<ImportUnits, 'auto'>, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };
/** soft limit for a smooth viewport; beyond it we still import but say so */
const TRI_WARN = 1_500_000;

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? '';

/** what each format usually means when it says nothing about units and up axis */
function defaults(e: string): { units: Exclude<ImportUnits, 'auto'>; up: 'z' | 'y' } {
  switch (e) {
    case 'glb': case 'gltf': return { units: 'm', up: 'y' };
    case 'fbx': return { units: 'cm', up: 'y' };
    case 'obj': return { units: 'm', up: 'y' };
    case 'stl': return { units: 'mm', up: 'z' };
    default: return { units: 'm', up: 'z' };
  }
}

export async function importModel(file: File, opts: ImportOptions, onProgress?: (msg: string) => void): Promise<ImportResult> {
  const e = ext(file.name);
  const notes: string[] = [];
  const d = defaults(e);
  let unitScale: number | null = null; // from the file itself (Rhino)
  let unitLabel = '';
  let root: THREE.Object3D;
  onProgress?.('Reading the file…');
  const buf = await file.arrayBuffer();

  if (e === '3dm') {
    const r = await read3dm(buf, notes);
    root = r.root; unitScale = r.toMetres; unitLabel = r.units;
  } else if (e === 'glb' || e === 'gltf') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const g = await new GLTFLoader().parseAsync(e === 'glb' ? buf : new TextDecoder().decode(buf), '');
    root = g.scene;
  } else if (e === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    root = new OBJLoader().parse(new TextDecoder().decode(buf));
  } else if (e === 'fbx') {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    root = new FBXLoader().parse(buf, '');
  } else if (e === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    root = new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: '#9a9aa2' }));
  } else {
    throw new Error(`.${e} files can't be imported. Use ${IMPORT_ACCEPT.replaceAll(',', ', ')}.`);
  }

  onProgress?.('Normalising units and axes…');
  const units = opts.units === 'auto' ? null : opts.units;
  let scale = units ? TO_M[units] : unitScale ?? TO_M[d.units];
  if (!units && unitScale == null) {
    // formats without units: keep the usual one for the format unless that makes it implausible for a show
    root.updateMatrixWorld(true);
    const raw = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    const span = Math.max(raw.x, raw.y, raw.z);
    const fits = (u: keyof typeof TO_M) => span * TO_M[u] >= 1 && span * TO_M[u] <= 600;
    const pick = fits(d.units) ? d.units : (['m', 'mm', 'cm', 'ft', 'in'] as const).find(fits) ?? d.units;
    scale = TO_M[pick];
    unitLabel = pick === d.units ? `${pick} (usual for .${e})` : `${pick} (guessed from its size)`;
    if (pick !== d.units) notes.push(`Read as ${pick}: in ${d.units} it would be ${(span * TO_M[d.units]).toPrecision(3)} m across. Pick the units if that's wrong.`);
  }
  let up: 'y' | 'z' = opts.up === 'auto' ? (e === '3dm' ? 'z' : d.up) : opts.up;
  if (opts.up === 'auto' && (e === 'stl' || e === 'obj')) {
    // these formats don't say: a show is wider and deeper than it is tall, so the shorter of Y and Z is up
    root.updateMatrixWorld(true);
    const raw = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    const guess = raw.z < raw.y ? 'z' : 'y';
    if (guess !== up) notes.push(`Read with ${guess.toUpperCase()} up (it is flatter that way). Pick the up axis if that's wrong.`);
    up = guess;
  }

  // bake everything into world space under one clean root (Y-up metres)
  root.updateMatrixWorld(true);
  const fix = new THREE.Matrix4().makeScale(scale, scale, scale);
  if (up === 'z') fix.premultiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  const out = new THREE.Group();
  out.name = file.name;
  let triangles = 0, meshes = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const geo = m.geometry.clone();
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(fix, m.matrixWorld));
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') geo.deleteAttribute(k);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const src = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial | undefined;
    const mat = new THREE.MeshStandardMaterial({ color: src?.color?.clone() ?? new THREE.Color('#9a9aa2'), roughness: 0.85, metalness: 0, vertexColors: !!geo.attributes.color });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = m.name || m.parent?.name || '';
    out.add(mesh);
    triangles += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    meshes++;
  });
  if (!meshes) throw new Error('No surfaces found in this file (only curves, points or empty layers?).');

  const box = new THREE.Box3().setFromObject(out);
  if (opts.origin === 'centre') {
    // floor at y = 0, centred across (x) and in depth (z)
    const c = box.getCenter(new THREE.Vector3());
    const shift = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
    out.children.forEach((m) => (m as THREE.Mesh).geometry.applyMatrix4(shift));
    box.setFromObject(out);
    notes.push('Centred on the stage origin with its lowest point on the floor. Fine-tune it under Underlay in the right panel.');
  }
  const size = box.getSize(new THREE.Vector3());
  if (Math.max(size.x, size.y, size.z) > 2000) notes.push(`It is ${Math.round(Math.max(size.x, size.y, size.z))} m across: check the units.`);
  if (Math.max(size.x, size.y, size.z) < 1) notes.push(`It is under a metre across: check the units.`);
  if (triangles > TRI_WARN) notes.push(`${Math.round(triangles / 1000).toLocaleString()}k triangles: the viewport may be slow. Slim the model first (scripts/slim_3dm.py) for a lighter underlay.`);

  onProgress?.('Packing the model…');
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const ab = (await new GLTFExporter().parseAsync(out, { binary: true })) as ArrayBuffer;
  out.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  return { glb: new Blob([ab], { type: 'model/gltf-binary' }), triangles: Math.round(triangles), meshes, size: [size.x, size.y, size.z], units: units ?? unitLabel, notes };
}

/* ── Rhino: visible objects only, render meshes for Breps / extrusions, block instances expanded ── */
const RHINO_UNITS: Record<string, [number, string]> = {
  Millimeters: [0.001, 'mm'], Centimeters: [0.01, 'cm'], Meters: [1, 'm'], Inches: [0.0254, 'in'], Feet: [0.3048, 'ft'], None: [1, 'm'],
};

async function read3dm(buf: ArrayBuffer, notes: string[]) {
  const rh: any = await loadRhino();
  const doc = rh.File3dm.fromByteArray(new Uint8Array(buf));
  if (!doc) throw new Error('This .3dm could not be read (Rhino 4–8 files are supported).');
  const us = doc.settings().modelUnitSystem;
  const key = Object.keys(RHINO_UNITS).find((k) => rh.UnitSystem[k] === us || (rh.UnitSystem[k]?.value != null && rh.UnitSystem[k].value === us?.value)) ?? 'Meters';
  const [toMetres, units] = RHINO_UNITS[key];
  const layers = doc.layers();
  const visible: boolean[] = [];
  for (let i = 0; i < layers.count; i++) {
    const l = layers.get(i);
    let v = l.visible;
    // a layer is shown only if its parents are
    let pid = l.parentLayerId;
    for (let guard = 0; v && pid && guard < 32; guard++) {
      const parent = layers.findId(pid);
      if (!parent) break;
      v = parent.visible; pid = parent.parentLayerId;
    }
    visible[l.index] = v;
  }
  const toGeometry = (m: any): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    if (typeof m.toThreejsBuffers === 'function') {
      const b = m.toThreejsBuffers(false);
      g.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
      if (b.normal?.length) g.setAttribute('normal', new THREE.BufferAttribute(b.normal, 3));
      if (b.index?.length) g.setIndex(new THREE.BufferAttribute(b.index, 1));
      return g;
    }
    return new THREE.BufferGeometryLoader().parse(m.toThreejsJSON());
  };
  const root = new THREE.Group();
  const idefs = doc.instanceDefinitions();
  const objects = doc.objects();
  const byId = new Map<string, any>();
  for (let i = 0; i < objects.count; i++) { const o = objects.get(i); byId.set(o.attributes().id, o); }
  let skipped = 0, noMesh = 0;

  const meshesOf = (g: any): any[] => {
    const t = g.objectType;
    if (t === rh.ObjectType.Mesh) return [g];
    if (t === rh.ObjectType.Extrusion) { const m = g.getMesh(rh.MeshType.Any); return m ? [m] : []; }
    if (t === rh.ObjectType.Brep) {
      const out: any[] = []; const faces = g.faces();
      for (let i = 0; i < faces.count; i++) { const m = faces.get(i).getMesh(rh.MeshType.Any); if (m) out.push(m); }
      return out;
    }
    if (t === rh.ObjectType.SubD) { try { g.subdivide(2); return [rh.Mesh.createFromSubDControlNet(g, true)]; } catch { return []; } }
    return [];
  };
  const addGeometry = (g: any, color: THREE.Color, xf: THREE.Matrix4 | null, depth: number) => {
    if (g.objectType === rh.ObjectType.InstanceReference) {
      if (depth > 8) return;
      const idef = idefs.findId(g.parentIdefId);
      if (!idef) return;
      const m = new THREE.Matrix4().fromArray(g.xform.toFloatArray(false));
      const xf2 = xf ? xf.clone().multiply(m) : m;
      for (const id of idef.getObjectIds()) { const o = byId.get(id); if (o) addGeometry(o.geometry(), color, xf2, depth + 1); }
      return;
    }
    const ms = meshesOf(g);
    if (!ms.length && (g.objectType === rh.ObjectType.Brep || g.objectType === rh.ObjectType.Extrusion)) noMesh++;
    for (const m of ms) {
      const geo = toGeometry(m);
      if (xf) geo.applyMatrix4(xf);
      root.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color })));
    }
  };
  for (let i = 0; i < objects.count; i++) {
    const o = objects.get(i);
    const a = o.attributes();
    if (a.isInstanceDefinitionObject) continue;
    if (!a.visible || visible[a.layerIndex] === false) { skipped++; continue; }
    const lc = layers.get(a.layerIndex)?.color;
    const c = a.colorSource === rh.ObjectColorSource.ColorFromObject ? a.objectColor : lc;
    const color = c ? new THREE.Color(c.r / 255, c.g / 255, c.b / 255) : new THREE.Color('#9a9aa2');
    addGeometry(o.geometry(), color, null, 0);
  }
  if (skipped) notes.push(`${skipped.toLocaleString()} objects on hidden layers were left out.`);
  if (noMesh) notes.push(`${noMesh.toLocaleString()} surfaces had no render mesh saved in the file (saved with "Save small"?). Shade the model in Rhino and save again to include them.`);
  return { root, toMetres, units: `${units} (from the file)` };
}
