import { useGLTF } from '@react-three/drei';
import { Component, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { modelUrl } from '../ui/projectStore';
import { useStore } from '../ui/store';

const MM = 0.001;

/**
 * The project's underlay (see UnderlayParams): a reference model drawn as a see-through ghost.
 * The .glb is metres, Y-up, on the project origin, so it sits in three.js world space as is, then
 * takes the project's alignment (offset, turn). It never takes clicks or casts shadows, and a missing
 * file just leaves it out.
 */
export function Underlay() {
  const u = useStore((s) => s.project.underlay);
  const on = useStore((s) => s.showUnderlay);
  const src = useUnderlaySrc(u?.url);
  if (!u || !on || !src) return null;
  const [x, y, z] = u.offset ?? [0, 0, 0];
  return (
    <Quiet key={src}>
      <Suspense fallback={null}>
        <group position={[x * MM, z * MM, -y * MM]} rotation-y={((u.rotationDeg ?? 0) * Math.PI) / 180}>
          <Model src={src} opacity={Math.min(1, Math.max(0.05, u.opacity))} />
        </group>
      </Suspense>
    </Quiet>
  );
}

/** resolve model:<id> (IndexedDB) and app-relative paths to something the loader can fetch */
export function useUnderlaySrc(url: string | undefined): string | null {
  const [resolved, setResolved] = useState<{ url: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!url?.startsWith('model:')) return;
    let live = true;
    modelUrl(url.slice(6)).then((s) => { if (live) setResolved({ url, src: s }); }, () => { if (live) setResolved({ url, src: null }); });
    return () => { live = false; };
  }, [url]);
  if (!url) return null;
  if (url.startsWith('model:')) return resolved?.url === url ? resolved.src : null;
  return /^(https?:|data:|blob:|\/)/.test(url) ? url : `${import.meta.env.BASE_URL}${url}`;
}

function Model({ src, opacity }: { src: string; opacity: number }) {
  const gltf = useGLTF(src);
  const obj = useMemo(() => {
    const root = gltf.scene.clone(true);
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (!o.geometry.attributes.normal) { o.geometry = o.geometry.clone(); o.geometry.computeVertexNormals(); }
      const m = o.material as THREE.MeshStandardMaterial;
      o.material = new THREE.MeshStandardMaterial({
        color: m.color ?? new THREE.Color('#888'), roughness: 0.9, metalness: 0,
        transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide,
      });
      o.castShadow = false; o.receiveShadow = false;
      o.raycast = () => {};
    });
    return root;
  }, [gltf, opacity]);
  useEffect(() => () => obj.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose(); }), [obj]);
  return <primitive object={obj} />;
}

/** a failed load (missing or bad file) drops the underlay rather than the whole viewport */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('Underlay not shown:', e); }
  render() { return this.state.failed ? null : this.props.children; }
}
