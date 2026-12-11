/**
 * Projects saved in this browser (IndexedDB, so imported models of tens of MB fit, unlike localStorage).
 * Two stores: `projects` (the STAGECRAFT project JSON + metadata) and `models` (an imported model,
 * normalised to a .glb, referenced from a project's underlay as `model:<id>`).
 * Project files (.stagecraft.json) stay the portable format; a saved file keeps a `model:` underlay
 * reference but the model itself stays in the browser that imported it.
 */
import { parseProject, serializeProject, type Project } from '../core/schema';

const DB = 'stagecraft';
const VERSION = 1;
export interface SavedProject { id: string; name: string; savedAt: string; json: string; modelId?: string; source?: string; thumb?: string }

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('This browser has no IndexedDB')); return; }
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('models')) d.createObjectStore('models');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}
function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage aborted (out of space?)'));
  }));
}

export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function listProjects(): Promise<SavedProject[]> {
  const all = await run<SavedProject[]>('projects', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
export async function saveProject(p: Project, extra: Partial<SavedProject> & { id: string }): Promise<SavedProject> {
  const prev = await run<SavedProject | undefined>('projects', 'readonly', (s) => s.get(extra.id));
  const rec: SavedProject = { ...prev, ...extra, name: p.name, savedAt: new Date().toISOString(), json: serializeProject({ ...p, presetId: `project:${extra.id}` }) };
  await run('projects', 'readwrite', (s) => s.put(rec));
  return rec;
}
export async function deleteProject(id: string): Promise<void> {
  const rec = await run<SavedProject | undefined>('projects', 'readonly', (s) => s.get(id));
  await run('projects', 'readwrite', (s) => s.delete(id));
  if (rec?.modelId) await run('models', 'readwrite', (s) => s.delete(rec.modelId!));
}
export const loadSavedProject = (r: SavedProject): Project => ({ ...parseProject(r.json), presetId: `project:${r.id}` });

export async function saveModel(id: string, blob: Blob): Promise<void> {
  await run('models', 'readwrite', (s) => s.put(blob, id));
}
const urls = new Map<string, string>();
/** a blob: URL for a stored model, or null when this browser doesn't have it */
export async function modelUrl(id: string): Promise<string | null> {
  if (urls.has(id)) return urls.get(id)!;
  const blob = await run<Blob | undefined>('models', 'readonly', (s) => s.get(id));
  if (!blob) return null;
  const u = URL.createObjectURL(blob);
  urls.set(id, u);
  return u;
}
