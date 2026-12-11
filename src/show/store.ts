/**
 * Live show state (ported from the OM Studio visualizer). UI state lives in a small zustand store; the
 * media objects (AudioContext, decoded buffer) live in this module, and `live` carries per-frame values
 * (beat, bands, screen colours, the cue look, modulation) from the render loop to the screens and rig.
 * Nothing here touches the project: the show is a preview layer and never reaches the CAD exports.
 * An uploaded track stays in the browser; nothing is sent anywhere.
 */
import { create } from 'zustand';
import { ShowAudio, type Bands } from './audio';
import { barTime, presetCues, type Cue, type LightMode, type LiveLook, type ShowLook } from './cues';
import { matrixFor, ZERO_TARGETS, type ModRoute, type TargetValues } from './modulation';
import { getShowPreset, SHOW_PRESETS } from './presets';
import { tapTempo, type Tempo } from './timing';

export type { LightMode };

/** What plays on the LED surfaces: a generated look, or the project's own screen media pulsed by the audio. */
export type ScreenSource = 'look' | 'media';

type LookKey = 'lights' | 'pulse' | 'haze' | 'intensity';

export interface ShowState {
  /** Show mode: the house goes dark, the screens and rig run the show. */
  active: boolean;
  presetId: string | null;
  video: string;
  screens: ScreenSource;
  audio: { kind: 'preset'; id: string } | { kind: 'file'; name: string };
  tempo: Tempo;
  tempoSource: 'preset' | 'detected' | 'tap';
  confidence: number | null;
  palette: string[];
  playing: boolean;
  /** Show time shown in the UI (updated about 10× a second). */
  time: number;
  volume: number;
  intensity: number;
  lights: LightMode;
  /** Beat pulse depth 0–1. */
  pulse: number;
  haze: number;
  /** Extra mover travel on top of the preset's sweep, 0–1. */
  movement: number;
  /** Work light left in the room, 0 (blackout) – 1. */
  house: number;
  reducedMotion: boolean;
  /** Cues drive the look while playing. */
  cuesOn: boolean;
  cues: Cue[];
  /** Cue playing now (updated by the render loop when it changes). */
  cueIndex: number;
  matrix: ModRoute[];
  busy: string | null;
  error: string | null;
  taps: number[];

  setActive: (on: boolean) => void;
  applyPreset: (id: string) => void;
  setVideo: (id: string) => void;
  setScreens: (s: ScreenSource) => void;
  setSoundscape: (id: string) => void;
  loadAudio: (file: File) => Promise<void>;
  setBpm: (bpm: number) => void;
  tap: () => void;
  toggle: () => Promise<void>;
  stop: () => void;
  seek: (t: number) => Promise<void>;
  set: (p: Partial<Pick<ShowState, 'volume' | 'reducedMotion' | 'cuesOn' | 'movement' | 'house' | LookKey>>) => void;
  jumpToCue: (index: number) => Promise<void>;
}

let audio: ShowAudio | null = null;
let buffer: AudioBuffer | null = null;
export const getAudio = () => (audio ??= new ShowAudio());
const NO_BANDS: Bands = { bass: 0, mid: 0, high: 0, rms: 0 };
export const bandsNow = (playing: boolean): Bands => (playing && audio ? audio.bands() : NO_BANDS);

/** Per-frame values written by the show driver and read by the screens, beams and transport. */
export const live = {
  time: 0,
  beat: 0,
  bar: 0,
  /** Fractional bars since the downbeat. */
  barPos: 0,
  /** Beat within the bar, 0–3. */
  inBar: 0,
  /** 0–1 pulse at the safe subdivision, already scaled by the pulse depth. */
  pulse: 0,
  bands: { ...NO_BANDS } as Bands,
  /** Screen colour in 16 columns across the LED canvas, house left to right, linear 0–1 RGB. */
  zones: Array.from({ length: 16 }, () => [0.4, 0.4, 0.5] as [number, number, number]),
  average: [0.4, 0.4, 0.5] as [number, number, number],
  /** The look in force (from the cues or the panel). */
  look: null as LiveLook | null,
  /** Modulation outputs, −1…1. */
  mod: { ...ZERO_TARGETS } as TargetValues,
  /** Strobe level 0–1 (only ever set through the flash guard). */
  strobe: 0,
  /** Screen gain for the media source (1 = as authored). */
  gain: 1,
};

const first = SHOW_PRESETS[0];

/** The panel's look (what the sliders show). */
export const panelLook = (s: ShowState): ShowLook => ({ video: s.video, palette: s.palette, lights: s.lights, pulse: s.pulse, haze: s.haze, intensity: s.intensity });

export const useShow = create<ShowState>((set, get) => {
  const restart = async (from?: number) => {
    const s = get();
    if (!s.playing) return;
    const a = getAudio();
    if (s.audio.kind === 'file' && buffer) await a.play({ buffer }, from);
    else await a.play({ soundscape: s.audio.kind === 'preset' ? s.audio.id : first.soundscape, tempo: s.tempo }, from);
  };
  const updateCueLook = (look: Partial<ShowLook>) => {
    const s = get();
    if (!s.cuesOn || !s.cues[s.cueIndex]) return;
    set({ cues: s.cues.map((c, i) => (i === s.cueIndex ? { ...c, look: { ...c.look, ...look } } : c)) });
  };
  return {
    active: false,
    presetId: first.id,
    video: first.video,
    screens: 'look',
    audio: { kind: 'preset', id: first.soundscape },
    tempo: { bpm: first.bpm, offset: 0 },
    tempoSource: 'preset',
    confidence: null,
    palette: first.palette,
    playing: false,
    time: 0,
    volume: 0.7,
    intensity: 1,
    lights: 'follow',
    pulse: 0.6,
    haze: 0.4,
    movement: 0.3,
    house: 0.06,
    reducedMotion: typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    cuesOn: true,
    cues: presetCues(first),
    cueIndex: 0,
    matrix: matrixFor(first.id),
    busy: null,
    error: null,
    taps: [],

    setActive: (active) => {
      if (!active) get().stop();
      set({ active });
    },
    applyPreset: (id) => {
      const p = getShowPreset(id);
      if (!p) return;
      set({
        presetId: id, video: p.video, audio: { kind: 'preset', id: p.soundscape }, tempo: { bpm: p.bpm, offset: 0 }, tempoSource: 'preset',
        confidence: null, palette: p.palette, cues: presetCues(p), cueIndex: 0, matrix: matrixFor(id), error: null,
      });
      void restart();
    },
    setVideo: (id) => {
      set({ video: id, presetId: null });
      updateCueLook({ video: id });
    },
    setScreens: (screens) => set({ screens }),
    setSoundscape: (id) => {
      set({ audio: { kind: 'preset', id }, presetId: null });
      void restart();
    },
    loadAudio: async (file) => {
      set({ busy: `Decoding ${file.name} and finding its tempo…`, error: null });
      try {
        const { buffer: b, tempo } = await getAudio().decode(file);
        buffer = b;
        getAudio().seekTo(0);
        set({ audio: { kind: 'file', name: file.name }, tempo: { bpm: tempo.bpm, offset: tempo.offset }, tempoSource: 'detected', confidence: tempo.confidence, presetId: null, busy: null });
        await restart(0);
      } catch {
        set({ busy: null, error: `Could not decode ${file.name}. Try MP3, WAV, AAC or OGG.` });
      }
    },
    setBpm: (bpm) => {
      set({ tempo: { ...get().tempo, bpm: Math.max(40, Math.min(220, Math.round(bpm * 10) / 10)) }, tempoSource: 'tap' });
      if (get().audio.kind === 'preset') void restart();
    },
    tap: () => {
      const now = getAudio().time();
      const taps = [...get().taps.filter((t) => now - t < 4), now];
      const tempo = tapTempo(taps);
      set({ taps, ...(tempo ? { tempo, tempoSource: 'tap' as const } : {}) });
    },
    toggle: async () => {
      const a = getAudio();
      if (get().playing) {
        a.stop();
        set({ playing: false });
        return;
      }
      set({ playing: true, active: true });
      a.setVolume(get().volume);
      await restart();
    },
    stop: () => {
      audio?.stop();
      audio?.seekTo(0);
      set({ playing: false, time: 0, cueIndex: 0 });
    },
    seek: async (t) => {
      const to = Math.max(0, t);
      if (get().playing) await restart(to);
      else getAudio().seekTo(to);
      set({ time: to });
    },
    set: (p) => {
      set(p);
      if (p.volume !== undefined) audio?.setVolume(p.volume);
      const look: Partial<ShowLook> = {};
      for (const k of ['lights', 'pulse', 'haze', 'intensity'] as const) if (p[k] !== undefined) (look as Record<string, unknown>)[k] = p[k];
      if (Object.keys(look).length) updateCueLook(look);
    },
    jumpToCue: async (index) => {
      const c = get().cues[index];
      if (!c) return;
      await get().seek(barTime(c.bar, get().tempo));
      set({ cueIndex: index });
    },
  };
});
