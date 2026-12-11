import { useEffect, useRef, useState } from 'react';
import { PRESETS } from '../core/presets';
import { PROJECTS } from '../core/projects';
import { Icon } from './icons';
import { IMPORT_ACCEPT, importModel, type ImportOptions, type ImportOrigin, type ImportUnits, type ImportUp } from './importModel';
import { deleteProject, listProjects, loadSavedProject, newId, saveModel, saveProject, type SavedProject } from './projectStore';
import { useStore } from './store';

const thumb = (id: string) => `${import.meta.env.BASE_URL}projects/${id}.png`;
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Projects: real shows (the library in core/projects.ts) and designs saved in this browser, beside the
 * generic presets. "+" imports an existing 3D model as the underlay of a new project to build over.
 */
export function ProjectsPicker({ onToast }: { onToast: (m: string) => void }) {
  const project = useStore((s) => s.project);
  const load = useStore((s) => s.load);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<SavedProject[]>([]);
  const [importing, setImporting] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pid = project.presetId?.startsWith('project:') ? project.presetId.slice(8) : null;
  const lib = PROJECTS.find((p) => p.id === pid);
  const mine = saved.find((s) => s.id === pid);

  const refresh = () => listProjects().then(setSaved, () => setSaved([]));
  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    if (!open) return;
    refresh();
    const close = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', esc); };
  }, [open]);

  const show = (p: Parameters<typeof load>[0]) => { load(p); useStore.setState((s) => ({ viewNonce: s.viewNonce + 1 })); setOpen(false); };
  const saveAs = async () => {
    try {
      const id = mine ? mine.id : newId('p');
      const rec = await saveProject(project, { id, source: lib ? `From ${lib.name}` : mine?.source, modelId: mine?.modelId });
      useStore.getState().edit((p) => { p.presetId = `project:${rec.id}`; });
      await refresh(); onToast(mine ? `Saved changes to “${rec.name}”` : `Saved “${rec.name}” to Projects in this browser`);
    } catch (e) { onToast(`Couldn't save: ${(e as Error).message}`); }
  };

  return (
    <div className="preset-wrap" ref={wrapRef}>
      <button className={`preset-btn projects-btn ${open ? 'on' : ''}`} title="Real shows and your saved projects" onClick={() => setOpen(!open)}>
        <span className="preset-btn-cat">Projects</span>
        <span className="preset-btn-name">{lib?.name ?? mine?.name ?? (pid ? project.name : 'Open…')}</span>
        <span className="chev"><Icon.chevron /></span>
      </button>
      {open && (
        <div className="menu preset-menu glass">
          {importing ? (
            <ImportPanel onCancel={() => setImporting(false)} onToast={onToast}
              onDone={async (p) => { setImporting(false); await refresh(); show(p); }} />
          ) : (<>
            <p className="preset-blurb">Real shows built natively, so seats, screens, rigging, lighting and cameras all stay editable. The source model rides along as a see-through underlay.</p>
            <div className="preset-grid">
              {PROJECTS.map((p) => (
                <button key={p.id} className={`preset-card ${p.id === pid ? 'on' : ''}`} title={p.summary}
                  onClick={() => show(p.build())}>
                  <span className="preset-thumb"><img src={thumb(p.id)} alt="" loading="lazy" onError={(e) => { (e.target as HTMLImageElement).style.visibility = 'hidden'; }} /></span>
                  <span className="preset-name">{p.name}</span>
                  <span className="project-meta">{p.venue} · {p.date}</span>
                  <span className="preset-sum">{p.summary}</span>
                </button>
              ))}
              {saved.map((s) => (
                <div key={s.id} className={`preset-card project-saved ${s.id === pid ? 'on' : ''}`}>
                  <button className="project-open" onClick={() => show(loadSavedProject(s))} title={`Open “${s.name}”`}>
                    <span className="preset-thumb project-thumb">{s.modelId ? <Icon.layers /> : <Icon.grid />}</span>
                    <span className="preset-name">{s.name}</span>
                    <span className="project-meta">{s.source ?? 'Saved project'} · {when(s.savedAt)}</span>
                  </button>
                  <button className="text-btn danger project-del" onClick={async () => { if (!confirm(`Remove “${s.name}” from this browser? This can't be undone.`)) return; await deleteProject(s.id); refresh(); onToast('Project removed'); }}>Remove</button>
                </div>
              ))}
              <button className="preset-card project-add" onClick={() => setImporting(true)} title="Bring in an existing 3D model and build the show over it">
                <span className="preset-thumb project-thumb"><span className="plus">+</span></span>
                <span className="preset-name">Import a 3D model</span>
                <span className="preset-sum">Rhino, glTF, OBJ, FBX or STL. It becomes the underlay of a new project.</span>
              </button>
            </div>
            <div className="menu-sep" />
            <button className="menu-item" onClick={saveAs}>{mine ? `Save changes to “${mine.name}”` : 'Save current design as a project'}<span className="menu-hint">this browser</span></button>
          </>)}
        </div>
      )}
    </div>
  );
}

function ImportPanel({ onCancel, onDone, onToast }: { onCancel: () => void; onDone: (p: ReturnType<typeof loadSavedProject>) => void; onToast: (m: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [opts, setOpts] = useState<ImportOptions>({ units: 'auto', up: 'auto', origin: 'centre' });
  const [start, setStart] = useState('minimal-keynote');
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const big = file && file.size > 150 * 1024 * 1024;

  const go = async () => {
    if (!file) return;
    try {
      setBusy('Reading the file…');
      const r = await importModel(file, opts, setBusy);
      setBusy('Saving to this browser…');
      const modelId = newId('m');
      await saveModel(modelId, r.glb);
      const base = PRESETS.find((p) => p.id === start);
      const p = base ? base.build() : PRESETS[0].build();
      if (start === 'empty') { p.ledWalls = []; p.seating.enabled = false; p.lighting.enabled = false; p.rigging.front.enabled = false; p.rigging.header.enabled = false; p.broadcast!.enabled = false; }
      p.name = file.name.replace(/\.[^.]+$/, '');
      p.underlay = { name: file.name, url: `model:${modelId}`, opacity: 0.4 };
      const rec = await saveProject(p, { id: newId('p'), modelId, source: `Imported ${file.name.split('.').pop()?.toUpperCase()}` });
      onToast([`Imported ${r.meshes.toLocaleString()} parts, ${r.size.map((v) => v.toFixed(1)).join(' × ')} m, units ${r.units}.`, ...r.notes].join(' '));
      setNotes(r.notes);
      onDone(loadSavedProject(rec));
    } catch (e) {
      setBusy(null);
      setNotes([`Import failed: ${(e as Error).message}`]);
    }
  };

  return (
    <div className="import-panel">
      <div className="import-head">
        <span className="preset-name">Import a 3D model</span>
        <button className="text-btn" onClick={onCancel}>Back</button>
      </div>
      <p className="preset-blurb">The model becomes a see-through underlay you build the show over with STAGECRAFT's own deck, screens, seats, rigging and cameras. It stays in this browser.</p>
      <input ref={fileRef} type="file" accept={IMPORT_ACCEPT} hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setNotes([]); e.target.value = ''; }} />
      <button className="import-drop" onClick={() => fileRef.current?.click()}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) { setFile(f); setNotes([]); } }}>
        {file ? <><strong>{file.name}</strong><span>{(file.size / 1024 / 1024).toFixed(1)} MB · click to choose another</span></> : <><strong>Choose or drop a file</strong><span>{IMPORT_ACCEPT.replaceAll(',', '  ')}</span></>}
      </button>
      {big && <p className="import-note warn">This file is large for a browser. If it fails or the view is slow, slim it first with scripts/slim_3dm.py (keeps visible layers, turns repeated seats and fixtures into blocks, decimates dense meshes).</p>}
      <div className="import-grid">
        <label>Units<select value={opts.units} onChange={(e) => setOpts({ ...opts, units: e.target.value as ImportUnits })}>
          <option value="auto">From the file</option><option value="mm">Millimetres</option><option value="cm">Centimetres</option><option value="m">Metres</option><option value="in">Inches</option><option value="ft">Feet</option>
        </select></label>
        <label>Up axis<select value={opts.up} onChange={(e) => setOpts({ ...opts, up: e.target.value as ImportUp })}>
          <option value="auto">From the format</option><option value="z">Z up (Rhino, CAD)</option><option value="y">Y up (glTF, FBX)</option>
        </select></label>
        <label>Position<select value={opts.origin} onChange={(e) => setOpts({ ...opts, origin: e.target.value as ImportOrigin })}>
          <option value="centre">Centre it on the stage</option><option value="keep">Keep the file's origin</option>
        </select></label>
        <label>Start from<select value={start} onChange={(e) => setStart(e.target.value)}>
          <option value="empty">An empty stage</option>
          {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
      </div>
      {notes.map((n) => <p key={n} className="import-note">{n}</p>)}
      <div className="import-actions">
        <button className="primary" disabled={!file || !!busy} onClick={go}>{busy ?? 'Import'}</button>
      </div>
    </div>
  );
}
