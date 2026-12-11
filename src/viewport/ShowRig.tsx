/**
 * The live show in the viewport (ported from the OM Studio visualizer): one driver turns the audio clock
 * into beat, bands, cue look and modulation (`live`), renders the look into an offscreen canvas that
 * every LED surface samples, reads that canvas back as 16 colour zones, and drives a beam, lens glow and
 * floor pool for every fixture the design actually contains.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getCatalogItem, type Fixture } from '../core/catalog';
import { resolveMediaCanvas } from '../core/engine/media';
import type { SceneGraph } from '../core/engine/scene';
import { blendLooks, lookAt } from '../show/cues';
import { evaluateMatrix, luminance, warmth } from '../show/modulation';
import { getVideoPreset } from '../show/presets';
import { beamThrow, mediaInCanvas, moverAim, showBounds, showCanvasRect, showFixtures, zoneAt, type StageFrame } from '../show/rig';
import { FlashGuard, guardRed } from '../show/safety';
import { SHOW_FRAGMENT, SHOW_VERTEX, ZONE_FRAGMENT } from '../show/shaders';
import { bandsNow, getAudio, live, panelLook, useShow } from '../show/store';
import { beatPhase, pulse as pulseOf, safeSubdivision } from '../show/timing';
import { useStore } from '../ui/store';
import { useMediaTexture } from './StageModel';

const ZONES = live.zones.length;
const lookId = (id: string) => getVideoPreset(id)?.look ?? 0;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

let target: THREE.WebGLRenderTarget | null = null;
/** The show canvas every LED face samples in show mode (linear light, half float). */
export function getShowTarget() {
  return (target ??= new THREE.WebGLRenderTarget(1024, 512, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
}

export function ShowLayer({ scene }: { scene: SceneGraph }) {
  const active = useShow((s) => s.active);
  if (!active) return null;
  return (
    <>
      <ShowCanvas scene={scene} />
      <ShowBeams scene={scene} />
      <ShowSpill />
    </>
  );
}

/** Clock, beat, cue look and modulation, then the canvas render and the zone readback. */
function ShowCanvas({ scene }: { scene: SceneGraph }) {
  const gl = useThree((s) => s.gl);
  const rect = useMemo(() => showCanvasRect(scene.report.led), [scene]);
  const aspect = rect ? rect.width / rect.height : 16 / 9;
  const screens = useShow((s) => s.screens);
  const { texture: mediaTex, media } = useMediaTexture();
  const useMedia = screens === 'media' && !!mediaTex && !!media;
  const mediaRect = useMemo(() => {
    if (!useMedia || !rect || !media) return [0, 0, 1, 1] as const;
    const m = resolveMediaCanvas(scene.report.led, media.width / media.height, media.fit);
    return m ? mediaInCanvas(rect, m.rect) : ([0, 0, 1, 1] as const);
  }, [useMedia, rect, media, scene]);

  const quad = useMemo(() => {
    const material = new THREE.ShaderMaterial({
      vertexShader: SHOW_VERTEX, fragmentShader: SHOW_FRAGMENT, depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: {
        uTime: { value: 0 }, uBeat: { value: 0 }, uBar: { value: 0 }, uBass: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 },
        uIntensity: { value: 1 }, uLook: { value: 0 }, uLook2: { value: 0 }, uMix: { value: 1 }, uMode: { value: 0 },
        uUseVideo: { value: false }, uVideo: { value: null }, uBounds: { value: new THREE.Vector4() }, uMediaRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uPalette0: { value: new THREE.Color() }, uPalette1: { value: new THREE.Color() }, uPalette2: { value: new THREE.Color() },
      },
    });
    const zoneMat = new THREE.ShaderMaterial({
      vertexShader: SHOW_VERTEX, fragmentShader: ZONE_FRAGMENT, depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { uSrc: { value: null }, uCells: { value: new THREE.Vector2(ZONES, 2) } },
    });
    const geo = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    const sceneQ = new THREE.Scene();
    sceneQ.add(mesh);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const zones = new THREE.WebGLRenderTarget(ZONES, 2, { depthBuffer: false, generateMipmaps: false });
    return { material, zoneMat, mesh, scene: sceneQ, cam, zones, px: new Uint8Array(ZONES * 2 * 4), geo };
  }, []);
  useEffect(() => () => { quad.material.dispose(); quad.zoneMat.dispose(); quad.geo.dispose(); quad.zones.dispose(); }, [quad]);

  useEffect(() => {
    // canvas resolution follows its shape: about 1 px per 8 mm of LED, within GPU-friendly limits
    const w = aspect >= 1 ? Math.min(2048, Math.round(768 * Math.min(aspect, 2.67))) : Math.round(768 * Math.max(aspect, 0.4));
    const h = Math.max(128, Math.min(1024, Math.round(w / aspect)));
    getShowTarget().setSize(w, h);
  }, [aspect]);

  const idle = useRef(0);
  const lookTime = useRef(0);
  const lastBeat = useRef(-1);
  const lastRead = useRef(0);
  const guard = useMemo(() => new FlashGuard(), []);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const s = useShow.getState();
    const u = quad.material.uniforms;
    idle.current += dt;
    const t = s.playing ? getAudio().time() : s.time;
    const barPos = ((t - s.tempo.offset) * s.tempo.bpm) / 240;

    // look: the cue list while it runs, otherwise the panel
    const cue = s.cuesOn ? lookAt(s.cues, Math.max(0, barPos)) : null;
    const look = cue ?? { cueIndex: -1, ...blendLooks(panelLook(s), panelLook(s), 1) };
    live.look = look;
    if (cue && cue.cueIndex !== s.cueIndex) useShow.setState({ cueIndex: cue.cueIndex });

    const sub = s.reducedMotion ? 0 : safeSubdivision(s.tempo.bpm, 1);
    const ph = beatPhase(t, s.tempo);
    const beat = s.playing && sub ? pulseOf(ph.phase) * look.pulse : 0;
    const barPulse = s.playing && sub && ph.inBar === 0 ? pulseOf(ph.phase, 3) : 0;
    const bands = bandsNow(s.playing);

    const mod = evaluateMatrix(s.matrix, { beat, bar: barPulse, bass: bands.bass, mid: bands.mid, high: bands.high, rms: bands.rms, brightness: luminance(live.average), warmth: warmth(live.average) });
    live.mod = mod;
    // strobe: a white hit on a new beat while the strobe route is above half, through the flash guard
    if (s.playing && !s.reducedMotion && ph.beat !== lastBeat.current) {
      lastBeat.current = ph.beat;
      if (mod['lights.strobe'] > 0.5 && guard.allow(t)) live.strobe = 1;
    }
    live.strobe = Math.max(0, live.strobe - dt * 12);

    lookTime.current += dt * (s.reducedMotion ? 0.3 : 1) * Math.max(0.1, 1 + mod['screen.speed']);
    live.time = s.playing ? t : idle.current;
    live.beat = ph.beat;
    live.bar = Math.floor(ph.beat / 4);
    live.barPos = barPos;
    live.inBar = ph.inBar;
    live.pulse = beat;
    live.bands = bands;

    const bounds = showBounds(aspect);
    u.uTime.value = lookTime.current;
    u.uBeat.value = beat;
    u.uBar.value = live.bar;
    u.uBass.value = bands.bass * look.pulse;
    u.uMid.value = bands.mid;
    u.uHigh.value = bands.high;
    u.uBounds.value.set(...bounds);
    const pal = look.palette;
    [u.uPalette0, u.uPalette1, u.uPalette2].forEach((p, i) => (p.value as THREE.Color).setRGB(...pal[i % pal.length]));
    const bright = Math.max(0, 1 + 0.5 * mod['screen.brightness']);
    if (useMedia) {
      // the screen media keeps its picture; the audio pumps its level on the beat and the bass
      u.uUseVideo.value = true;
      u.uVideo.value = mediaTex;
      u.uMediaRect.value.set(...mediaRect);
      live.gain = (0.75 + 0.45 * beat + 0.35 * bands.bass * look.pulse) * bright;
      u.uIntensity.value = live.gain * Math.min(1.2, look.intensity + 0.2);
    } else {
      u.uUseVideo.value = false;
      u.uLook.value = lookId(look.video);
      u.uLook2.value = lookId(look.fromVideo);
      u.uMix.value = look.mix;
      u.uIntensity.value = look.intensity * bright;
    }

    const prev = gl.getRenderTarget();
    const rt = getShowTarget();
    quad.mesh.material = quad.material;
    gl.setRenderTarget(rt);
    gl.render(quad.scene, quad.cam);
    // ~10 Hz: average the canvas into 16 columns for the fixtures to follow
    const now = performance.now();
    if (now - lastRead.current > 100) {
      lastRead.current = now;
      quad.zoneMat.uniforms.uSrc.value = rt.texture;
      quad.mesh.material = quad.zoneMat;
      gl.setRenderTarget(quad.zones);
      gl.render(quad.scene, quad.cam);
      gl.readRenderTargetPixels(quad.zones, 0, 0, ZONES, 2, quad.px);
      const avg: [number, number, number] = [0, 0, 0];
      for (let z = 0; z < ZONES; z++) {
        const c = live.zones[z];
        for (let k = 0; k < 3; k++) {
          const v = (quad.px[z * 4 + k] + quad.px[(ZONES + z) * 4 + k]) / 510;
          c[k] += (v - c[k]) * 0.6;
          avg[k] += c[k] / ZONES;
        }
      }
      live.average = avg;
      quad.mesh.material = quad.material;
    }
    gl.setRenderTarget(prev);
    if (s.playing && Math.abs(t - s.time) > 0.1) useShow.setState({ time: t });
  });
  return null;
}

const BEAM_VERT = /* glsl */ `
varying float vAlong; varying vec3 vN; varying vec3 vV; varying vec3 vColor;
void main() {
  vAlong = position.y;
  vColor = instanceColor;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const BEAM_FRAG = /* glsl */ `
varying float vAlong; varying vec3 vN; varying vec3 vV; varying vec3 vColor;
void main() {
  // bright at the lens, falling off down the throw; soft at the silhouette edges
  float fall = pow(1.0 - clamp(vAlong, 0.0, 1.0), 1.4) * 0.85 + 0.15 * (1.0 - vAlong);
  float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
  gl_FragColor = vec4(vColor * fall * edge, 1.0);
}`;
const POOL_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vColor;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.55, r) * (0.55 + 0.45 * (1.0 - r));
  gl_FragColor = vec4(vColor * a, 1.0);
}`;
const POOL_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vColor;
void main() { vUv = uv; vColor = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`;

const additive = (vertexShader: string, fragmentShader: string) => new THREE.ShaderMaterial({
  vertexShader, fragmentShader, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
});

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** A beam, a lens glow and a floor pool for every fixture, coloured by the screen zone in front of it. */
function ShowBeams({ scene }: { scene: SceneGraph }) {
  const lightingOn = useStore((s) => s.layers.lighting);
  const stage: StageFrame = useMemo(() => ({ deck: scene.report.stage.height.resolved, footprint: scene.report.stage.footprint }), [scene]);
  const fixtures = useMemo(() => showFixtures(scene.objects, (id) => { try { return getCatalogItem<Fixture>(id, 'fixture'); } catch { return undefined; } }, stage), [scene, stage]);
  const rect = useMemo(() => showCanvasRect(scene.report.led), [scene]);
  const n = fixtures.length;
  const beamRef = useRef<THREE.InstancedMesh>(null);
  const lensRef = useRef<THREE.InstancedMesh>(null);
  const poolRef = useRef<THREE.InstancedMesh>(null);
  const res = useMemo(() => {
    // unit cone: apex at the origin, opening along +Y to length 1, radius 1
    const cone = new THREE.ConeGeometry(1, 1, 24, 1, true);
    cone.rotateX(Math.PI);
    cone.translate(0, 0.5, 0);
    const disc = new THREE.CircleGeometry(1, 20);
    const plane = new THREE.PlaneGeometry(2, 2);
    const lensMat = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    return { cone, disc, plane, beamMat: additive(BEAM_VERT, BEAM_FRAG), poolMat: additive(POOL_VERT, POOL_FRAG), lensMat };
  }, []);
  useEffect(() => () => { res.cone.dispose(); res.disc.dispose(); res.plane.dispose(); res.beamMat.dispose(); res.poolMat.dispose(); res.lensMat.dispose(); }, [res]);

  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), d: new THREE.Vector3(), c: new THREE.Color() }), []);

  useFrame(() => {
    const beam = beamRef.current, lens = lensRef.current, pool = poolRef.current;
    const look = live.look;
    if (!beam || !lens || !pool || !look) return;
    const s = useShow.getState();
    const on = look.lights !== 'off';
    const haze = clamp01(look.haze + 0.5 * live.mod.haze);
    const amp = (0.12 + 0.45 * s.movement + 0.6 * Math.max(0, live.mod['lights.sweep'])) * (s.reducedMotion ? 0.2 : 1) * (s.playing ? 1 : 0.35);
    const level = on ? look.intensity * Math.max(0, 1 + live.mod['lights.intensity']) * (0.4 + 0.9 * live.pulse + 0.35 * live.bands.bass) : 0;
    const white = on ? live.strobe * 0.8 : 0;
    // a big rig overlaps far more: keep the total light about the same as a dozen heads would give
    const density = Math.min(1, Math.sqrt(12 / Math.max(1, fixtures.length)));
    const { m, q, p, s: sc, d, c } = tmp;
    fixtures.forEach((f, i) => {
      const dir = moverAim(f, i, live.time, amp);
      const thr = beamThrow(f.head, dir, stage);
      const zone = rect ? zoneAt(f.head[0], rect, ZONES) : (i + live.bar) % ZONES;
      const raw = look.lights === 'palette' ? look.palette[(i + live.bar) % look.palette.length] : live.zones[zone];
      // keep the hue, lift the level: zone colours average dark content and would read as dim beams
      const peak = Math.max(raw[0], raw[1], raw[2], 0.05);
      const col: [number, number, number] = [raw[0] / peak, raw[1] / peak, raw[2] / peak];
      const fc = live.pulse > 0.05 ? guardRed(col) : col;
      d.set(dir[0], dir[1], dir[2]);
      q.setFromUnitVectors(Y, d);
      // beam: wider types read fainter per unit area
      const r = Math.tan(f.angle / 2) * thr.length;
      m.compose(p.set(...f.head), q, sc.set(r, thr.length, r));
      beam.setMatrixAt(i, m);
      const kb = level * density * (0.05 + 0.3 * haze) * (f.angle < 0.15 ? 2.2 : f.angle > 0.6 ? 0.4 : 1);
      beam.setColorAt(i, c.setRGB(fc[0] * kb + white * 0.3, fc[1] * kb + white * 0.3, fc[2] * kb + white * 0.3));
      // lens: a disc facing down the beam
      m.compose(p.set(f.head[0] + dir[0] * 8, f.head[1] + dir[1] * 8, f.head[2] + dir[2] * 8), tmp.q.clone().setFromUnitVectors(Z, d), sc.set(f.lens, f.lens, f.lens));
      lens.setMatrixAt(i, m);
      const kl = on ? 0.25 + 2.5 * level : 0.05;
      lens.setColorAt(i, c.setRGB(fc[0] * kl + white * 2, fc[1] * kl + white * 2, fc[2] * kl + white * 2));
      // pool where it lands, stretched along the throw for raked beams
      if (thr.floor) {
        const stretch = 1 / Math.max(0.35, -dir[2]);
        const yaw = Math.atan2(dir[1], dir[0]);
        m.makeRotationZ(yaw).scale(sc.set(r * stretch, r, 1)).setPosition(thr.hit[0], thr.hit[1], thr.hit[2] + 6);
        const kp = level * density * 0.3 * Math.min(1, 1500 / Math.max(300, r));
        pool.setColorAt(i, c.setRGB(fc[0] * kp + white * 0.4, fc[1] * kp + white * 0.4, fc[2] * kp + white * 0.4));
      } else {
        m.makeScale(0, 0, 0);
        pool.setColorAt(i, c.setRGB(0, 0, 0));
      }
      pool.setMatrixAt(i, m);
    });
    for (const x of [beam, lens, pool]) {
      x.instanceMatrix.needsUpdate = true;
      if (x.instanceColor) x.instanceColor.needsUpdate = true;
    }
  });

  if (!n || !lightingOn) return null;
  return (
    <group>
      <instancedMesh key={`b${n}`} ref={beamRef} args={[res.cone, res.beamMat, n]} frustumCulled={false} raycast={() => null} renderOrder={3} />
      <instancedMesh key={`l${n}`} ref={lensRef} args={[res.disc, res.lensMat, n]} frustumCulled={false} raycast={() => null} renderOrder={4} />
      <instancedMesh key={`p${n}`} ref={poolRef} args={[res.plane, res.poolMat, n]} frustumCulled={false} raycast={() => null} renderOrder={2} />
    </group>
  );
}

/** Light the screens throw into the room, and the audience blinders' warm hits. */
function ShowSpill() {
  const ref = useRef<THREE.HemisphereLight>(null);
  const warm = useMemo(() => new THREE.Color(1, 0.72, 0.42), []);
  useFrame(() => {
    const l = ref.current;
    const look = live.look;
    if (!l || !look) return;
    const b = Math.max(0, live.mod.blinders);
    const a = live.average, k = 1 / Math.max(0.05, Math.max(...a));
    l.color.setRGB(a[0] * k, a[1] * k, a[2] * k).lerp(warm, Math.min(1, b));
    l.intensity = 0.06 * look.intensity * luminance(a) * k * (1 + 0.4 * live.pulse) + 0.9 * b;
  });
  return <hemisphereLight ref={ref} args={['#ffffff', '#000000', 0]} position={[0, 0, 1]} />;
}
