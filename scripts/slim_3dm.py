#!/usr/bin/env python3
"""
Slim a heavy Rhino model into something STAGECRAFT (and Rhino) can open quickly.

  pip install rhino3dm numpy pyfqmr trimesh
  python3 scripts/slim_3dm.py big.3dm --out big_slim.3dm --glb underlay.glb --origin -11.075 106.59

What it does (the original file is never touched):
  - keeps only objects that are visible (object and every parent layer on); drops text, dots, points
  - drops tiny fittings (Breps / extrusions under ~10 cm across: clamps, bolts, rail ends)
  - turns repeated meshes (same topology, rigid copies: seats, fixtures, cameras) into one block each
  - decimates dense meshes; keeps Breps and their render meshes; collapses layers to two levels
  - writes a Rhino 8 .3dm in the file's own units and, with --glb, a glTF underlay in metres, Y-up,
    on the STAGECRAFT origin (floor, stage centreline, main-deck downstage edge) given by --origin
    (x of the centreline and y of the downstage edge, in the file's units; +Y must point upstage)

Used for the SAP Sapphire 2026 project: 719 MB → 14 MB .3dm and a 3.7 MB underlay.
"""
import argparse, collections, sys
import numpy as np
import rhino3dm as r

try:
    import pyfqmr
except ImportError:  # decimation is optional
    pyfqmr = None

UNIT_M = {"Millimeters": 0.001, "Centimeters": 0.01, "Meters": 1.0, "Inches": 0.0254, "Feet": 0.3048}

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("src")
ap.add_argument("--out", required=True, help="slim .3dm to write")
ap.add_argument("--glb", help="also write a STAGECRAFT underlay .glb")
ap.add_argument("--origin", nargs=2, type=float, default=[0.0, 0.0], metavar=("X", "Y"), help="stage centreline x and downstage-edge y, file units")
ap.add_argument("--ratio", type=float, default=0.25, help="keep this share of triangles in meshes over 2,000 faces (default 0.25)")
ap.add_argument("--box", action="append", default=[], help="layer (top level) whose repeated parts become plain boxes in the .glb, e.g. --box x_SEATS")
args = ap.parse_args()

f = r.File3dm.Read(args.src)
if f is None: sys.exit(f"Could not read {args.src}")
units = str(f.Settings.ModelUnitSystem).split(".")[-1]
to_m = UNIT_M.get(units, 1.0)
DETAIL = 0.1 / to_m
L = {l.Index: l for l in f.Layers}; byid = {str(l.Id): l for l in f.Layers}

def vis(li):
    l = L.get(li)
    while l is not None:
        if not l.Visible: return False
        l = byid.get(str(l.ParentLayerId))
    return True
def group(path):
    return "::".join(path.split("::")[:2])

def mesh_arrays(m):
    v = np.array([[p.X, p.Y, p.Z] for p in m.Vertices], dtype=np.float64)
    fs = []
    for i in range(len(m.Faces)):
        a = m.Faces[i]; fs.append((a[0], a[1], a[2]))
        if a[2] != a[3]: fs.append((a[0], a[2], a[3]))
    return v, np.array(fs, dtype=np.int64).reshape(-1, 3)
def decimate(v, fc, ratio):
    if pyfqmr is None or ratio >= 1 or len(fc) < 60: return v, fc
    s = pyfqmr.Simplify(); s.setMesh(v, fc)
    s.simplify_mesh(target_count=max(12, int(len(fc) * ratio)), aggressiveness=7, preserve_border=False, verbose=False)
    v2, f2, _ = s.getMesh(); return v2, f2
def to_rmesh(v, fc):
    m = r.Mesh()
    for p in v: m.Vertices.Add(float(p[0]), float(p[1]), float(p[2]))
    for a in fc: m.Faces.AddFace(int(a[0]), int(a[1]), int(a[2]))
    m.Normals.ComputeNormals(); m.Compact(); return m
BOXF = np.array([[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]])
def zbox(v):
    """box turned about Z only, from the principal axis in plan"""
    xy = v[:, :2]; c = xy.mean(0); _, _, vt = np.linalg.svd(xy - c, full_matrices=False)
    ax = vt[0]; ay = np.array([-ax[1], ax[0]]); px = (xy - c) @ ax; py = (xy - c) @ ay
    z0, z1 = v[:, 2].min(), v[:, 2].max()
    q = [c + ax * px.min() + ay * py.min(), c + ax * px.max() + ay * py.min(), c + ax * px.max() + ay * py.max(), c + ax * px.min() + ay * py.max()]
    return np.array([[*p, z0] for p in q] + [[*p, z1] for p in q]), BOXF
def render_meshes(g):
    if isinstance(g, r.Extrusion):
        m = g.GetMesh(r.MeshType.Render)
        if m: return [m]
        g = g.ToBrep(False)
    if isinstance(g, r.Brep):
        return [m for m in (fc.GetMesh(r.MeshType.Render) for fc in g.Faces) if m]
    return []
def kabsch(A, B):
    ca, cb = A.mean(0), B.mean(0); U, S, Vt = np.linalg.svd((A - ca).T @ (B - cb))
    d = np.sign(np.linalg.det(Vt.T @ U.T)); R = Vt.T @ np.diag([1, 1, d]) @ U.T
    return R, cb - ca @ R.T

KEEP = tuple(t for t in (r.Mesh, r.Brep, r.Extrusion, r.Curve, r.Surface, getattr(r, "SubD", None)) if t)
n = r.File3dm(); n.Settings.ModelUnitSystem = f.Settings.ModelUnitSystem
lay, colors = {}, {}
def layer(name, color):
    parts = name.split("::"); parent = None
    for i in range(len(parts)):
        full = "::".join(parts[:i + 1])
        if full not in lay:
            l = r.Layer(); l.Name = parts[i]; l.Color = color
            if parent: l.ParentLayerId = n.Layers[lay[parent]].Id
            lay[full] = n.Layers.Add(l)
        parent = full
    colors[name] = color
    return lay[name]

glb = collections.defaultdict(list)
pending = collections.defaultdict(list)
stats = collections.Counter(); dropped = vin = vout = 0
for o in f.Objects:
    li = o.Attributes.LayerIndex
    if not vis(li) or not o.Attributes.Visible: continue
    g = o.Geometry
    if not isinstance(g, KEEP): continue   # text, dims, dots, points; blocks are left out (explode them first)
    grp = group(L[li].FullPath)
    a = r.ObjectAttributes(); a.LayerIndex = layer(grp, L[li].Color); a.Name = o.Attributes.Name or ""
    if not isinstance(g, (r.Mesh, r.Curve)) and g.GetBoundingBox().Diagonal.Length() < DETAIL:
        dropped += 1; continue
    stats[grp] += 1
    if isinstance(g, r.Mesh):
        v, fc = mesh_arrays(g); vin += len(v)
        pending[(grp, len(v), len(fc))].append((a, v, fc)); continue
    n.Objects.Add(g, a)
    for m in render_meshes(g):
        glb[grp].append(mesh_arrays(m))

nblocks = ninst = 0
for (grp, nv, nf), items in pending.items():
    box = grp.split("::")[0] in args.box
    a0, v0, f0 = items[0]
    fits = []
    if len(items) >= 3:
        base = v0 - np.array([v0[:, 0].mean(), v0[:, 1].mean(), v0[:, 2].min()])
        for a, v, fc in items:
            R, t = kabsch(base, v)
            fits.append((R, t) if np.abs(base @ R.T + t - v).max() < 0.003 / to_m else None)
    if fits and sum(x is not None for x in fits) >= 3:
        bv, bf = decimate(base, f0, 0.5 if nf > 500 else 1)
        gv, gf = decimate(base, f0, args.ratio if nf > 500 else 1)
        ida = r.ObjectAttributes(); ida.LayerIndex = a0.LayerIndex
        idx = n.InstanceDefinitions.Add(f"{grp.split('::')[-1]} {nblocks + 1:02d}", f"{grp}: {nv}-vertex part", "", "", r.Point3d(0, 0, 0), (to_rmesh(bv, bf),), (ida,))
        idef = n.InstanceDefinitions[idx]; nblocks += 1; vout += len(bv)
        for (a, v, fc), fit in zip(items, fits):
            if fit is None:
                v2, f2 = decimate(v, fc, args.ratio if len(fc) > 2000 else 1)
                n.Objects.AddMesh(to_rmesh(v2, f2), a); glb[grp].append(zbox(v) if box else (v2, f2)); vout += len(v2); continue
            R, t = fit; x = r.Transform(1.0)
            for i in range(3):
                for j in range(3): setattr(x, f"M{i}{j}", float(R[i, j]))
                setattr(x, f"M{i}3", float(t[i]))
            n.Objects.AddInstanceObject(r.InstanceReference(idef.Id, x), a); ninst += 1
            glb[grp].append(zbox(v) if box else (gv @ R.T + t, gf))
    else:
        for a, v, fc in items:
            v2, f2 = decimate(v, fc, args.ratio if len(fc) > 2000 else 1)
            n.Objects.AddMesh(to_rmesh(v2, f2), a); glb[grp].append(zbox(v) if box else (v2, f2)); vout += len(v2)

for k, c in sorted(stats.items()): print(f"{c:7,d}  {k}")
print(f"units {units}; {nblocks} blocks, {ninst:,} instances; {dropped:,} small fittings dropped; mesh vertices {vin:,} -> {vout:,}")
n.Write(args.out, 8)
print("wrote", args.out)

if args.glb:
    import trimesh
    cx, y0 = args.origin
    sc = trimesh.Scene()
    for grp, parts in glb.items():
        V, F, off = [], [], 0
        for v, fc in parts:
            V.append(v); F.append(fc + off); off += len(v)
        if not V: continue
        v = np.vstack(V); fc = np.vstack(F)
        x = (v[:, 0] - cx) * to_m; y = (v[:, 1] - y0) * to_m; z = v[:, 2] * to_m
        tm = trimesh.Trimesh(np.column_stack([x, z, -y]), fc, process=True)
        c = colors.get(grp, (150, 150, 150, 255))
        tm.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
            name=grp, baseColorFactor=[c[0], c[1], c[2], 255], roughnessFactor=0.8, metallicFactor=0))
        sc.add_geometry(tm, node_name=grp.replace("::", " / "), geom_name=grp)
    sc.export(args.glb)
    print("wrote", args.glb)
