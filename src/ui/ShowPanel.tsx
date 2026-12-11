import { useEffect, useRef, useState } from 'react';
import { showLength } from '../show/cues';
import { SHOW_PRESETS, SOUNDSCAPES, VIDEO_PRESETS } from '../show/presets';
import { useShow, type LightMode, type ScreenSource } from '../show/store';
import { Segmented } from './controls';
import { Icon } from './icons';
import { useStore } from './store';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Toolbar entry: turns show mode on and opens the show settings. */
export function ShowButton() {
  const active = useShow((s) => s.active);
  const setActive = useShow((s) => s.setActive);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="media-wrap" ref={wrapRef}>
      <button className={`media-btn show-btn ${active ? 'on' : ''}`} title="Show: audio-reactive looks on the screens and the rig"
        onClick={() => { if (!active) setActive(true); setOpen(!open || !active); }}>
        <Icon.wave /><span>Show</span>
      </button>
      {open && <ShowMenu />}
    </div>
  );
}

export function ShowMenu() {
  const s = useShow();
  const hasMedia = useStore((st) => !!st.project.media);
  const fixtures = useStore((st) => st.scene.objects.filter((o) => o.layer === '40_LIGHTING::40_01_FIXTURES').length);
  const walls = useStore((st) => st.scene.report.led.length);
  const audioRef = useRef<HTMLInputElement>(null);
  const preset = SHOW_PRESETS.find((p) => p.id === s.presetId);
  return (
    <div className="menu show-menu glass">
      <div className="menu-title">Show presets</div>
      <div className="show-presets">
        {SHOW_PRESETS.map((p) => (
          <button key={p.id} className={`show-preset ${p.id === s.presetId ? 'on' : ''}`} title={p.description} onClick={() => s.applyPreset(p.id)}>
            <span className="show-swatch" style={{ background: `linear-gradient(135deg, ${p.palette.map((c, i) => `${c} ${(i / Math.max(1, p.palette.length - 1)) * 100}%`).join(', ')})` }} />
            <span className="show-preset-name">{p.label}</span>
            <span className="show-preset-bpm">{p.bpm} BPM</span>
          </button>
        ))}
      </div>
      {preset && <p className="show-desc">{preset.description}</p>}

      <div className="menu-sep" />
      <div className="menu-title">Screens</div>
      <div className="menu-row">
        <Segmented<ScreenSource> size="sm" value={hasMedia ? s.screens : 'look'} onChange={s.setScreens} options={[
          { value: 'look', label: 'Generated look', title: 'A generated look plays across every LED surface as one canvas' },
          { value: 'media', label: hasMedia ? 'Screen media' : 'Screen media (none)', title: hasMedia ? 'Your image or video stays on the screens and pulses with the audio' : 'Add media from the toolbar first' },
        ]} />
      </div>
      {(s.screens === 'look' || !hasMedia) && (
        <label className="show-field"><span>Look</span>
          <select value={s.video} onChange={(e) => s.setVideo(e.target.value)}>
            {VIDEO_PRESETS.filter((v) => !v.legacy).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
      )}

      <div className="menu-sep" />
      <div className="menu-title">Audio</div>
      <label className="show-field"><span>Soundscape</span>
        <select value={s.audio.kind === 'preset' ? s.audio.id : ''} onChange={(e) => s.setSoundscape(e.target.value)}>
          {s.audio.kind === 'file' && <option value="">{s.audio.name}</option>}
          {SOUNDSCAPES.filter((a) => !a.legacy).map((a) => <option key={a.id} value={a.id} title={a.description}>{a.label}</option>)}
        </select>
      </label>
      <input ref={audioRef} type="file" accept="audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void s.loadAudio(f); e.target.value = ''; }} />
      <button className="menu-item" onClick={() => audioRef.current?.click()}>Use your own track… <span>tempo detected</span></button>
      {s.busy && <p className="show-note">{s.busy}</p>}
      {s.error && <p className="show-note err">{s.error}</p>}
      <div className="show-tempo">
        <span>Tempo</span>
        <input type="number" min={40} max={220} step={1} value={s.tempo.bpm} onChange={(e) => s.setBpm(+e.target.value)} aria-label="BPM" />
        <button className="chip" onClick={() => s.setBpm(s.tempo.bpm / 2)}>½</button>
        <button className="chip" onClick={() => s.setBpm(s.tempo.bpm * 2)}>×2</button>
        <button className="chip" onClick={s.tap} title="Tap on the beat">Tap</button>
        <em>{s.tempoSource === 'detected' ? `detected${s.confidence != null ? ` · ${s.confidence > 1.5 ? 'sure' : 'unsure'}` : ''}` : s.tempoSource}</em>
      </div>

      <div className="menu-sep" />
      <div className="menu-title">Lighting · {fixtures} fixture{fixtures === 1 ? '' : 's'}{walls ? '' : ' · no LED'}</div>
      <div className="menu-row">
        <Segmented<LightMode> size="sm" value={s.lights} onChange={(v) => s.set({ lights: v })} options={[
          { value: 'follow', label: 'Follow screens', title: 'Each fixture takes the colour of the screen in front of it' },
          { value: 'palette', label: 'Palette', title: "The preset's palette, stepping on each bar" },
          { value: 'off', label: 'Off' },
        ]} />
      </div>
      <Slider label="Intensity" value={s.intensity} min={0.2} max={1.5} onChange={(v) => s.set({ intensity: v })} />
      <Slider label="Beat pulse" value={s.pulse} min={0} max={1} onChange={(v) => s.set({ pulse: v })} />
      <Slider label="Haze" value={s.haze} min={0} max={1} onChange={(v) => s.set({ haze: v })} />
      <Slider label="Movement" value={s.movement} min={0} max={1} onChange={(v) => s.set({ movement: v })} />
      <Slider label="House light" value={s.house} min={0} max={1} onChange={(v) => s.set({ house: v })} />
      {!fixtures && <p className="show-note">Add a front truss or lighting positions to see beams.</p>}
      <div className="menu-row column show-checks">
        <label className="radio"><input type="checkbox" checked={s.cuesOn} onChange={(e) => s.set({ cuesOn: e.target.checked })} /> Run the cue arc (intro, build, drop, outro)</label>
        <label className="radio"><input type="checkbox" checked={s.reducedMotion} onChange={(e) => s.set({ reducedMotion: e.target.checked })} /> Reduced motion (no beat flashes)</label>
      </div>
      <p className="show-fine">Flashes are capped at 3 a second (WCAG 2.3.1). Preview only: display colour, artistic beams, nothing exported.</p>
    </div>
  );
}

function Slider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="show-slider"><span>{label}</span>
      <input type="range" min={min} max={max} step={0.01} value={value} onChange={(e) => onChange(+e.target.value)} />
      <em>{Math.round(value * 100)}</em>
    </label>
  );
}

/** Transport while show mode is on: play, the cue in force, the beat and an exit. */
export function ShowBar() {
  const s = useShow();
  if (!s.active) return null;
  const preset = SHOW_PRESETS.find((p) => p.id === s.presetId);
  const cue = s.cuesOn ? s.cues[s.cueIndex] : null;
  const bars = s.cuesOn ? showLength(s.cues) : 0;
  const beat = Math.floor(((s.time - s.tempo.offset) * s.tempo.bpm) / 60);
  return (
    <div className="showbar glass">
      <button className="icon-btn" title={s.playing ? 'Pause (space)' : 'Play (space)'} onClick={() => void s.toggle()}>{s.playing ? <Icon.pause /> : <Icon.play />}</button>
      <button className="icon-btn" title="Back to the top" onClick={s.stop}><Icon.stop /></button>
      <div className="showbar-title">
        <b>{preset?.label ?? 'Custom show'}</b>
        <span>{cue ? cue.name : s.audio.kind === 'file' ? s.audio.name : 'Free run'} · {clock(s.time)}</span>
      </div>
      <div className="showbar-beats" aria-hidden>{[0, 1, 2, 3].map((k) => <i key={k} className={s.playing && ((beat % 4) + 4) % 4 === k ? 'on' : ''} />)}</div>
      {s.cuesOn && (
        <div className="showbar-cues">
          {s.cues.map((c, i) => (
            <button key={c.id} className={i === s.cueIndex ? 'on' : ''} style={{ flexGrow: Math.max(1, (s.cues[i + 1]?.bar ?? bars) - c.bar) }} title={`${c.name} · bar ${c.bar + 1}`} onClick={() => void s.jumpToCue(i)}>{c.name}</button>
          ))}
        </div>
      )}
      <span className="showbar-bpm">{Math.round(s.tempo.bpm)} BPM</span>
      <input className="showbar-vol" type="range" min={0} max={1} step={0.01} value={s.volume} onChange={(e) => s.set({ volume: +e.target.value })} title="Volume" aria-label="Volume" />
      <button className="chip" onClick={() => s.setActive(false)} title="Back to the design view">Exit show</button>
    </div>
  );
}

/** Phone ··· menu: pick a show and run it; the full settings live on desktop. */
export function PhoneShowRow() {
  const s = useShow();
  return (
    <div className="phone-menu-row"><span>Show</span>
      <div className="phone-show">
        <select value={s.presetId ?? ''} onChange={(e) => { s.applyPreset(e.target.value); s.setActive(true); }} aria-label="Show preset">
          {!s.presetId && <option value="">Custom</option>}
          {SHOW_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <button className="icon-btn" aria-label={s.playing ? 'Pause show' : 'Play show'} onClick={() => void s.toggle()}>{s.playing ? <Icon.pause /> : <Icon.play />}</button>
        {s.active && <button className="chip" onClick={() => s.setActive(false)}>Off</button>}
      </div>
    </div>
  );
}
