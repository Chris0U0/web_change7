
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Three.js array/block viewer exporter

Outputs a folder bundle instead of one huge HTML file:
  out_dir/
    index.html
    templates.js
    instances.js
    meta.js
    README.txt

Core idea:
- BLOCK directories are templates
- domain file defines instances, offsets, and optional MATLAB-style rotations
- templates are stored once
- frontend instantiates surfaces and merges line geometry per template

README:
  python view_sld_mesh_array_v5.py {project_name} --out-dir {project_name}_viewer
  python view_sld_mesh_array_v5.py {project_name} --domain {project_name}.domain --out-dir {project_name}_viewer

  cd {project_name}_viewer
  python -m http.server 8000

"""

import argparse
import json
import math
import re
import shutil
from pathlib import Path

import numpy as np


# =========================================================
# Basic parsers
# =========================================================
def read_sld(path):
    txt = Path(path).read_text(errors="ignore")
    lines = [l.strip() for l in txt.splitlines() if l.strip()]
    if not lines:
        raise ValueError(f"Empty SLD: {path}")

    n_pts = int(lines[0].split()[0])
    pts = []
    for i in range(n_pts):
        x, y, z = lines[1 + i].split()[:3]
        pts.append([float(x), float(y), float(z)])
    pts = np.asarray(pts, dtype=float)

    rest = lines[1 + n_pts :]
    if not rest:
        return pts, []

    tokens = []
    for l in rest:
        tokens.extend(l.split())
    if not tokens:
        return pts, []

    it = iter(tokens)
    try:
        n_faces = int(next(it))
    except StopIteration:
        return pts, []

    faces = []
    try:
        for _ in range(n_faces):
            tag = int(next(it))
            nloops = int(next(it))
            loops = []
            for _ in range(nloops):
                m = int(next(it))
                loops.append([int(next(it)) for __ in range(m)])
            faces.append({"tag": tag, "loops": loops})
    except StopIteration:
        pass

    return pts, faces


def read_grp(path):
    p = Path(path)
    lines = [l.strip() for l in p.read_text(errors="ignore").splitlines() if l.strip()]
    if len(lines) < 1:
        raise ValueError(f"Empty GRP: {path}")
    head = lines[0].split()
    if len(head) < 2:
        raise ValueError(f"Bad GRP header: {lines[0]}")
    n = int(head[1])
    names = lines[1 : 1 + n]
    if len(names) < n:
        raise ValueError(f"GRP says {n} SLD files, but only found {len(names)} names")
    return [(p.parent / name).resolve() for name in names]


def read_bc(path):
    lines = [l.strip() for l in Path(path).read_text(errors="ignore").splitlines() if l.strip()]
    if not lines:
        return {}
    try:
        n = int(lines[0].split()[0])
    except Exception:
        n = len(lines) - 1

    tag_labels = {}
    for line in lines[1 : 1 + n]:
        toks = line.split()
        if len(toks) < 2:
            continue
        try:
            tag = int(toks[0])
        except ValueError:
            continue

        kind = toks[1]
        label = kind
        if kind == "port" and len(toks) >= 3:
            label = f"{toks[2]} (port)"
        elif kind == "abc" and len(toks) >= 3:
            label = f"{kind}:{toks[2]}"
        tag_labels[tag] = label
    return tag_labels


def read_node(path):
    lines = [l.rstrip("\n") for l in Path(path).read_text(errors="ignore").splitlines() if l.strip()]
    if len(lines) < 2:
        raise ValueError(f"Bad NODE: {path}")

    _scale = float(lines[0].split()[0])
    n = int(lines[1].split()[0])
    coords = np.zeros((n, 3), dtype=float)

    k = 2
    for i in range(n):
        if k + 1 >= len(lines):
            break
        xyz = lines[k + 1].split()
        if len(xyz) < 3:
            raise ValueError(f"Bad node coord at {i}: {lines[k+1]}")
        coords[i, 0] = float(xyz[0])
        coords[i, 1] = float(xyz[1])
        coords[i, 2] = float(xyz[2])
        k += 2

    return coords


def read_bcmap(path):
    lines = [l.strip() for l in Path(path).read_text(errors="ignore").splitlines() if l.strip()]
    if not lines:
        return {}

    try:
        m = int(lines[0].split()[0])
    except Exception:
        m = len(lines) - 1

    out = {}
    for line in lines[1 : 1 + m]:
        toks = line.split()
        if len(toks) >= 2:
            out[int(toks[0])] = int(toks[1])
    return out


def read_tetra_surface_tris(path, bcmap_to_tag):
    lines = [l.rstrip("\n") for l in Path(path).read_text(errors="ignore").splitlines() if l.strip()]
    if not lines:
        return {}
    nt = int(lines[0].split()[0])

    tag_to_tris = {}
    seen = set()
    i = 1

    for _ in range(nt):
        if i >= len(lines):
            break
        a = lines[i].split()
        if len(a) < 5:
            i += 1
            continue

        n1, n2, n3, n4 = map(int, a[1:5])
        i += 1
        if i >= len(lines):
            break

        b = lines[i].split()
        if len(b) < 4:
            i += 1
            continue
        bc_ids = list(map(int, b[:4]))
        i += 1

        faces = [
            (n2, n3, n4),
            (n1, n3, n4),
            (n1, n2, n4),
            (n1, n2, n3),
        ]

        for tri, bc_id in zip(faces, bc_ids):
            if bc_id == 0:
                continue
            tag = bcmap_to_tag.get(bc_id)
            if tag is None:
                continue
            key = (tag, tuple(sorted(tri)))
            if key in seen:
                continue
            seen.add(key)
            tag_to_tris.setdefault(tag, []).append(tri)

    return tag_to_tris


def read_tetra_count(path):
    for line in Path(path).read_text(errors="ignore").splitlines():
        line = line.strip()
        if line:
            return int(line.split()[0])
    return 0


def tris_to_edges_by_tag(tag_to_tris):
    out = {}
    for tag, tris in tag_to_tris.items():
        e = set()
        for a, b, c in tris:
            e.add((a, b) if a < b else (b, a))
            e.add((b, c) if b < c else (c, b))
            e.add((c, a) if c < a else (a, c))
        out[tag] = list(e)
    return out


# =========================================================
# Array/domain helpers
# =========================================================
def _natural_block_key(name: str):
    m = re.search(r"(\d+)", str(name))
    return int(m.group(1)) if m else 10**9


def _block_name_from_id(block_id: int) -> str:
    return f"BLOCK{int(block_id)}"


def _block_id_from_name(block_name: str):
    m = re.search(r"(\d+)", str(block_name))
    return int(m.group(1)) if m else None


def find_block_dirs(root: Path):
    root = Path(root)
    if not root.is_dir():
        return []
    dirs = [d for d in root.iterdir() if d.is_dir() and d.name.upper().startswith("BLOCK")]
    return sorted(dirs, key=lambda d: _natural_block_key(d.name))


def find_grp_in_block(block_dir: Path):
    grp_files = sorted(Path(block_dir).glob("*.grp"))
    if not grp_files:
        return None
    pat = re.compile(r"block\d+\.grp$", re.IGNORECASE)
    for g in grp_files:
        if pat.search(g.name):
            return g
    return grp_files[0]


def resolve_array_root(root_dir: Path):
    root_dir = Path(root_dir).resolve()
    blocks = []
    for bdir in find_block_dirs(root_dir):
        grp = find_grp_in_block(bdir)
        if grp is None:
            continue
        grp = grp.resolve()
        sld_files = read_grp(grp)
        stem = grp.with_suffix("")
        bc = stem.with_suffix(".bc")
        node = stem.with_suffix(".node")
        tetra = stem.with_suffix(".tetra")
        bcmap = stem.with_suffix(".bcmap")
        block_id = _block_id_from_name(bdir.name)

        canonical_name = _block_name_from_id(block_id) if block_id is not None else bdir.name
        blocks.append({
            "block_dir": bdir.resolve(),
            "block_name": canonical_name,
            "block_id": block_id,
            "source_dir_name": bdir.name,
            "grp": grp,
            "sld_files": sld_files,
            "bc": (bc if bc.exists() else None),
            "node": (node if node.exists() else None),
            "tetra": (tetra if tetra.exists() else None),
            "bcmap": (bcmap if bcmap.exists() else None),
        })
    return blocks


def auto_find_domain_file(array_root: Path):
    array_root = Path(array_root).resolve()
    cands = [
        array_root.with_suffix(".domain"),
        array_root.parent / f"{array_root.name}.domain",
        array_root / f"{array_root.name}.domain",
        array_root / "domain",
    ]
    seen = set()
    for c in cands:
        c = c.resolve()
        if str(c) in seen:
            continue
        seen.add(str(c))
        if c.exists():
            return c
    return None


def read_domain_instances(path):
    p = Path(path)
    lines = [l.strip() for l in p.read_text(errors="ignore").splitlines() if l.strip()]
    if not lines:
        raise ValueError(f"Empty domain file: {path}")

    n = int(lines[0].split()[0])
    if len(lines) < 1 + n:
        raise ValueError(f"Domain file truncated: expected {n} rows, got {max(0, len(lines)-1)}")

    instances = []
    for i in range(1, 1 + n):
        toks = lines[i].split()
        if len(toks) < 7:
            raise ValueError(f"Bad domain line {i}: {lines[i]}")

        # MATLAB-like rotational domain format:
        # domainId blockId Re(V) Im(V) X Y Z 0 0 0 alpha beta gamma
        alpha = 0.0
        beta = 0.0
        gamma = 0.0
        if len(toks) >= 13:
            alpha = float(toks[10])
            beta = float(toks[11])
            gamma = float(toks[12])

        instances.append({
            "domain_id": int(toks[0]),
            "block_id": int(toks[1]),
            "block_name": _block_name_from_id(int(toks[1])),
            "voltage": float(toks[2]),
            "offset": [float(toks[4]), float(toks[5]), float(toks[6])],
            "alpha": alpha,
            "beta": beta,
            "gamma": gamma,
        })

    return {"tot_domains": n, "instances": instances}


# =========================================================
# Geometry helpers
# =========================================================
def signed_area(poly2d):
    x = poly2d[:, 0]
    y = poly2d[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def point_in_tri(pt, a, b, c, eps=1e-12):
    def s(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
    b1 = s(pt, a, b) >= -eps
    b2 = s(pt, b, c) >= -eps
    b3 = s(pt, c, a) >= -eps
    return (b1 and b2 and b3) or ((not b1) and (not b2) and (not b3))


def earclip(poly2d):
    n = len(poly2d)
    if n < 3:
        return []
    if n == 3:
        return [(0, 1, 2)]

    rev = False
    if signed_area(poly2d) < 0:
        poly2d = poly2d[::-1].copy()
        rev = True

    idx = list(range(n))
    tris = []

    def convex(i0, i1, i2):
        a = poly2d[i0]
        b = poly2d[i1]
        c = poly2d[i2]
        return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 1e-12

    guard = 0
    while len(idx) > 3 and guard < 20000:
        guard += 1
        found = False
        m = len(idx)
        for k in range(m):
            i0 = idx[(k - 1) % m]
            i1 = idx[k]
            i2 = idx[(k + 1) % m]
            if not convex(i0, i1, i2):
                continue
            a = poly2d[i0]
            b = poly2d[i1]
            c = poly2d[i2]
            ok = True
            for j in idx:
                if j in (i0, i1, i2):
                    continue
                if point_in_tri(poly2d[j], a, b, c):
                    ok = False
                    break
            if not ok:
                continue
            tris.append((i0, i1, i2))
            del idx[k]
            found = True
            break
        if not found:
            break

    if len(idx) == 3:
        tris.append((idx[0], idx[1], idx[2]))

    if rev:
        def un(i):
            return n - 1 - i
        tris = [(un(a), un(b), un(c)) for a, b, c in tris]

    return tris


def triangulate_loop_3d(points3d, loop_1based):
    loop = [i - 1 for i in loop_1based]
    if len(loop) < 3:
        return []

    P = points3d[loop]
    center = P.mean(axis=0)
    Q = P - center
    _, _, vh = np.linalg.svd(Q, full_matrices=False)
    u = vh[0]
    u = u / (np.linalg.norm(u) + 1e-15)
    n = vh[-1]
    v = np.cross(n, u)
    v = v / (np.linalg.norm(v) + 1e-15)

    poly2d = np.column_stack([Q @ u, Q @ v])
    local = earclip(poly2d)
    return [(loop[a], loop[b], loop[c]) for a, b, c in local]


def add_surface_chunk(store, tag, positions_xyz, indices_0based):
    """Merge one surface chunk into store[tag] = {positions, indices}."""
    if len(indices_0based) == 0 or len(positions_xyz) == 0:
        return
    tag = str(int(tag))
    positions_xyz = np.asarray(positions_xyz, dtype=float)
    indices_0based = np.asarray(indices_0based, dtype=np.int64)

    if tag not in store:
        store[tag] = {
            "positions": positions_xyz.reshape(-1, 3).tolist(),
            "indices": indices_0based.reshape(-1).tolist(),
        }
        return

    base = len(store[tag]["positions"])
    store[tag]["positions"].extend(positions_xyz.reshape(-1, 3).tolist())
    store[tag]["indices"].extend((indices_0based + base).reshape(-1).tolist())


def add_line_segments(store, tag, positions_flat_xyz):
    """Merge line segment positions into store[tag] = {positions}."""
    if len(positions_flat_xyz) == 0:
        return
    tag = str(int(tag))
    if tag not in store:
        store[tag] = {"positions": []}
    store[tag]["positions"].extend(np.asarray(positions_flat_xyz, dtype=float).reshape(-1).tolist())


def template_bbox_from_points(all_points):
    if not all_points:
        return [0, 0, 0, 0, 0, 0]
    P = np.vstack(all_points)
    mn = P.min(axis=0)
    mx = P.max(axis=0)
    return [float(mn[0]), float(mn[1]), float(mn[2]), float(mx[0]), float(mx[1]), float(mx[2])]


# =========================================================
# Serialization helpers
# =========================================================
def js_assign(var_name, obj):
    return f"window.{var_name} = " + json.dumps(obj, separators=(",", ":")) + ";\n"


def write_file(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


# =========================================================
# HTML template
# =========================================================
HTML_TEMPLATE = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Three.js Array Viewer v8.6</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    html, body { margin:0; padding:0; width:100%; height:100%; overflow:hidden; background:#ffffff; font-family:Arial,sans-serif; }
    #app { width:100%; height:100%; }
    #panel {
      position: fixed;
      top: 16px;
      left: 16px;
      width: 330px;
      max-height: calc(100vh - 32px);
      overflow: auto;
      background: rgba(255,255,255,0.94);
      border: 1px solid #ddd;
      border-radius: 10px;
      padding: 12px 14px;
      box-shadow: 0 4px 18px rgba(0,0,0,0.12);
      z-index: 99;
      font-size: 13px;
    }
    #panel .panel-head {
      display:flex;
      align-items:center;
      justify-content:space-between;
      margin: 0 0 8px 0;
    }
    #panel h3 { margin: 0 0 10px 0; font-size: 16px; }
    #panel .panel-head h3 { margin: 0; font-size: 16px; }
    #panel .collapse-btn {
      border: 1px solid #d0d0d0;
      background: #f7f7f7;
      color: #222;
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 12px;
      cursor: pointer;
    }
    #panel .collapse-btn:hover { background:#efefef; }
    #panel.collapsed { width: auto; max-height: none; overflow: visible; }
    #panel.collapsed .panel-body { display: none; }
    #panel.collapsed .panel-head { margin-bottom: 0; }
    #panel .hint { color:#555; font-size:12px; line-height:1.4; margin-bottom:10px; }
    #panel .global-row {
      display:grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 8px;
      align-items:center;
      margin: 6px 0 10px 0;
      font-size: 12px;
    }
    #panel .section-title { font-size:13px; font-weight:700; margin:10px 0 6px 0; color:#222; }
    #panel .block-row { margin: 4px 0; font-size: 13px; }
    #panel .tag-row {
      display:grid;
      grid-template-columns: 1fr auto auto 110px 44px;
      gap: 8px;
      align-items:center;
      margin: 8px 0;
      font-size: 13px;
    }
    #panel .tag-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #panel input[type="range"] { width:110px; }
    #panel input[type="color"] { width:32px; height:24px; padding:0; border:none; background:transparent; }
    #panel .tag-check { font-size:12px; color:#333; }
    #legendNote { margin-top: 8px; color: #666; font-size: 12px; }
  </style>
</head>
<body>
  <div id="app"></div>
  <div id="panel">
    <div class="panel-head">
      <h3>Viewer Controls</h3>
      <button class="collapse-btn" id="toggle_panel" type="button">▼</button>
    </div>
    <div class="panel-body">
    <div class="hint" id="statsHint"></div>

    <div class="global-row">
      <label><input type="checkbox" id="toggle_sld" checked> Show SLD</label>
      <label><input type="checkbox" id="toggle_mesh"> Show Mesh</label>
      <label><input type="checkbox" id="toggle_mesh_edges" checked> Mesh Edges</label>
    </div>
    <div class="global-row">
      <label><input type="checkbox" id="toggle_axes"> XYZ Axes</label>
      <span></span>
      <span></span>
    </div>

    <div class="section-title">Template Blocks</div>
    <div id="templateControls"></div>

    <div class="section-title">Tags</div>
    <div id="tagControls"></div>

    <div id="legendNote">
      Mesh edges stay black. Tag color affects surfaces and SLD outlines. XYZ axes are centered on the fitted scene bounds and labeled X/Y/Z. Rotation pivot uses local origin.
    </div>
    </div>
  </div>

  <script src="./templates.js"></script>
  <script src="./instances.js"></script>
  <script src="./meta.js"></script>

  <script type="module">
    const APP = document.getElementById('app');

    async function loadThreeDeps() {
      const candidates = [
        {
          label: 'jsdelivr',
          three: 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
        },
        {
          label: 'unpkg',
          three: 'https://unpkg.com/three@0.160.0/build/three.module.js',
        },
        {
          label: 'local vendor',
          three: './vendor/three.module.js',
        },
      ];

      const errs = [];
      for (const c of candidates) {
        try {
          const THREE = await import(c.three);
          return { THREE, source: c.label };
        } catch (e) {
          errs.push(`${c.label}: ${e.message || e}`);
        }
      }
      const box = document.createElement('div');
      box.style.position = 'fixed';
      box.style.left = '16px';
      box.style.top = '16px';
      box.style.maxWidth = '700px';
      box.style.zIndex = '999';
      box.style.background = 'rgba(255,245,245,0.96)';
      box.style.border = '1px solid #e88';
      box.style.borderRadius = '10px';
      box.style.padding = '12px 14px';
      box.style.fontFamily = 'Arial,sans-serif';
      box.style.fontSize = '13px';
      box.style.lineHeight = '1.45';
      box.innerHTML = `
        <b>Three.js failed to load.</b><br>
        Fixes:<br>
        1. Open this folder through <code>python -m http.server</code> instead of double-clicking the html.<br>
        2. If your network blocks CDN, put local file here:<br>
           <code>vendor/three.module.js</code><br><br>
        Tried:<br><code>${errs.join('<br>')}</code>
      `;
      document.body.appendChild(box);
      throw new Error('Three.js dependency failed to load');
    }

    const { THREE, source: THREE_SOURCE } = await loadThreeDeps();

    const META = window.VIEWER_META || {};
    const TEMPLATES = window.VIEWER_TEMPLATES || {};
    const INSTANCES = window.VIEWER_INSTANCES || [];

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xffffff);

    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1e-6, 1e6);
    camera.position.set(1, 1, 1);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    APP.appendChild(renderer.domElement);

    class SimpleOrbitControls {
      constructor(camera, domElement) {
        this.camera = camera;
        this.domElement = domElement;
        this.target = new THREE.Vector3(0, 0, 0);

        const offset = camera.position.clone().sub(this.target);
        const sph = new THREE.Spherical().setFromVector3(offset);
        this.radius = Math.max(sph.radius, 1e-6);
        this.theta = sph.theta;
        this.phi = Math.min(Math.max(sph.phi, 1e-3), Math.PI - 1e-3);

        this.rotateSpeed = 0.005;
        this.zoomSpeed = 0.1;
        this.panSpeed = 1.0;

        this.state = null;
        this.lastX = 0;
        this.lastY = 0;

        domElement.addEventListener('contextmenu', (e) => e.preventDefault());
        domElement.addEventListener('mousedown', (e) => this.onMouseDown(e));
        window.addEventListener('mousemove', (e) => this.onMouseMove(e));
        window.addEventListener('mouseup', () => this.onMouseUp());
        domElement.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      }

      onMouseDown(e) {
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        if (e.button === 0) this.state = 'rotate';
        else if (e.button === 2) this.state = 'pan';
      }

      onMouseMove(e) {
        if (!this.state) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;

        if (this.state === 'rotate') {
          this.theta -= dx * this.rotateSpeed;
          this.phi -= dy * this.rotateSpeed;
          const eps = 1e-3;
          this.phi = Math.max(eps, Math.min(Math.PI - eps, this.phi));
        } else if (this.state === 'pan') {
          const offset = this.camera.position.clone().sub(this.target);
          const distance = offset.length();
          const panScale = distance * 0.0015 * this.panSpeed;

          const forward = this.target.clone().sub(this.camera.position).normalize();
          const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
          const up = this.camera.up.clone().normalize();

          const pan = right.multiplyScalar(-dx * panScale).add(up.multiplyScalar(dy * panScale));
          this.camera.position.add(pan);
          this.target.add(pan);
        }
      }

      onMouseUp() {
        this.state = null;
      }

      onWheel(e) {
        e.preventDefault();
        const factor = Math.exp(e.deltaY * this.zoomSpeed * 0.001);
        this.radius = Math.max(1e-6, this.radius * factor);
      }

      update() {
        const sinPhiRadius = Math.sin(this.phi) * this.radius;
        const pos = new THREE.Vector3(
          sinPhiRadius * Math.sin(this.theta),
          this.radius * Math.cos(this.phi),
          sinPhiRadius * Math.cos(this.theta)
        );
        this.camera.position.copy(this.target.clone().add(pos));
        this.camera.lookAt(this.target);
      }
    }

    const controls = new SimpleOrbitControls(camera, renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xbbbbbb, 1.1);
    scene.add(hemi);
    const dir1 = new THREE.DirectionalLight(0xffffff, 0.4);
    dir1.position.set(1, 1, 2);
    scene.add(dir1);

    let axesHelper = null;
    let axesLabels = [];

    const root = new THREE.Group();
    scene.add(root);

    const objects = []; // {obj, template, tag, layer}

    function normalizeBlockName(nameLike) {
      const s = String(nameLike ?? '');
      const m = s.match(/(\d+)/);
      if (m) return 'BLOCK' + Number(m[1]);
      return s.toUpperCase();
    }

    const templateInstances = {};
    INSTANCES.forEach(inst => {
      const name = normalizeBlockName(inst.blockName || inst.block_name || ('BLOCK' + (inst.blockId ?? inst.block_id)));
      if (!templateInstances[name]) templateInstances[name] = [];
      templateInstances[name].push(inst);
    });

    function arrayToFloat32(a) {
      return new Float32Array(a);
    }

    function arrayToUint32(a) {
      return new Uint32Array(a);
    }

    function buildBufferGeometry(surfaceData) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arrayToFloat32(surfaceData.positions.flat()), 3));
      g.setIndex(new THREE.BufferAttribute(arrayToUint32(surfaceData.indices), 1));
      g.computeVertexNormals();
      return g;
    }

    function buildLineGeometry(lineData) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arrayToFloat32(lineData.positions), 3));
      return g;
    }

    function degToRad(d) {
      return Number(d || 0) * Math.PI / 180.0;
    }

    // Reproduce the MATLAB call sequence:
    // rotateEuler(..., alpha, 0, 0) -> Rz(alpha)
    // rotateEuler(..., 0, beta, 0)  -> Rx(beta)
    // rotateEuler(..., 0, 0, gamma) -> Rz(gamma)
    // total: p = Rz(gamma) * Rx(beta) * Rz(alpha) * p_local
    function getTemplatePivot(templateName) {
      // IMPORTANT:
      // For these HDFEM/CEM block templates, the meaningful assembly reference
      // is the local origin (0,0,0), not the bbox center.
      //
      // Evidence from updateSldsInBlocks:
      //   - x/y are centered around 0
      //   - z = 0 is the key interface/reference plane
      //   - domain X,Y,Z place this local reference onto the curved array
      //
      // Therefore rotating around bbox center is wrong for this dataset.
      return new THREE.Vector3(0, 0, 0);
    }

    function makeInstanceMatrix(inst, templateName) {
      const b = degToRad(inst.beta);
      const off = inst.offset || [0, 0, 0];

      // Curved-array domain logic:
      // effective rotation is around global Y by -beta
      const rot = new THREE.Matrix4().makeRotationY(-b);

      const pivot = getTemplatePivot(templateName);
      const Tneg = new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z);
      const Tpos = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z);
      const Toff = new THREE.Matrix4().makeTranslation(off[0], off[1], off[2]);

      const out = new THREE.Matrix4();
      out.multiplyMatrices(Toff, Tpos);
      out.multiply(rot);
      out.multiply(Tneg);
      return out;
    }

    function mergeTransformedLinePositions(basePositionsFlat, instances, templateName) {
      const src = basePositionsFlat;
      const out = new Float32Array(src.length * instances.length);
      let ptr = 0;
      const v = new THREE.Vector3();
      for (const inst of instances) {
        const m = makeInstanceMatrix(inst, templateName);
        for (let i = 0; i < src.length; i += 3) {
          v.set(src[i], src[i + 1], src[i + 2]).applyMatrix4(m);
          out[ptr++] = v.x;
          out[ptr++] = v.y;
          out[ptr++] = v.z;
        }
      }
      return out;
    }

    function transformBboxByMatrix(bbox, m) {
      const pts = [
        new THREE.Vector3(bbox[0], bbox[1], bbox[2]),
        new THREE.Vector3(bbox[3], bbox[1], bbox[2]),
        new THREE.Vector3(bbox[0], bbox[4], bbox[2]),
        new THREE.Vector3(bbox[3], bbox[4], bbox[2]),
        new THREE.Vector3(bbox[0], bbox[1], bbox[5]),
        new THREE.Vector3(bbox[3], bbox[1], bbox[5]),
        new THREE.Vector3(bbox[0], bbox[4], bbox[5]),
        new THREE.Vector3(bbox[3], bbox[4], bbox[5]),
      ];
      const box = new THREE.Box3();
      pts.forEach(p => box.expandByPoint(p.applyMatrix4(m)));
      return box;
    }

    function makeSurfaceMaterial(colorHex, opacity) {
      return new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: opacity,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: true,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1
      });
    }

    function makeLineMaterial(colorHex, opacity) {
      return new THREE.LineBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: opacity < 0.999,
        opacity: opacity,
        depthTest: true,
        depthWrite: false,
      });
    }

    // Create objects
    for (const [templateName, tpl] of Object.entries(TEMPLATES)) {
      const instances = templateInstances[templateName] || [];
      if (!instances.length) continue;

      // SLD surfaces => InstancedMesh per tag
      for (const [tag, surf] of Object.entries(tpl.sldSurfaceByTag || {})) {
        const geom = buildBufferGeometry(surf);
        const mat = makeSurfaceMaterial(META.tagColors[tag] || '#cccccc', META.tagOpacitySld[tag] ?? 0.25);
        const mesh = new THREE.InstancedMesh(geom, mat, instances.length);
        instances.forEach((inst, i) => {
          const m = makeInstanceMatrix(inst, templateName);
          mesh.setMatrixAt(i, m);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.renderOrder = 1;
        root.add(mesh);
        objects.push({ obj: mesh, template: templateName, tag: String(tag), layer: 'sld' });
      }

      // Mesh surfaces => InstancedMesh per tag
      for (const [tag, surf] of Object.entries(tpl.meshSurfaceByTag || {})) {
        const geom = buildBufferGeometry(surf);
        const mat = makeSurfaceMaterial(META.tagColors[tag] || '#cccccc', META.tagOpacityMesh[tag] ?? 0.18);
        const mesh = new THREE.InstancedMesh(geom, mat, instances.length);
        instances.forEach((inst, i) => {
          const m = makeInstanceMatrix(inst, templateName);
          mesh.setMatrixAt(i, m);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.renderOrder = 2;
        root.add(mesh);
        objects.push({ obj: mesh, template: templateName, tag: String(tag), layer: 'mesh' });
      }

      // SLD lines => merged per template/tag
      for (const [tag, lineData] of Object.entries(tpl.sldLineByTag || {})) {
        const mergedPositions = mergeTransformedLinePositions(lineData.positions, instances, templateName);
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(mergedPositions, 3));
        const mat = makeLineMaterial(META.tagColors[tag] || '#cccccc', Math.max(META.tagOpacitySld[tag] ?? 0.25, 0.35));
        const line = new THREE.LineSegments(geom, mat);
        line.renderOrder = 10;
        root.add(line);
        objects.push({ obj: line, template: templateName, tag: String(tag), layer: 'sldLine' });
      }

      // Mesh edges => merged black per template/tag
      for (const [tag, lineData] of Object.entries(tpl.meshEdgeByTag || {})) {
        const mergedPositions = mergeTransformedLinePositions(lineData.positions, instances, templateName);
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(mergedPositions, 3));
        const mat = makeLineMaterial('#000000', 0.85);
        const line = new THREE.LineSegments(geom, mat);
        line.renderOrder = 20;
        root.add(line);
        objects.push({ obj: line, template: templateName, tag: String(tag), layer: 'meshEdge' });
      }
    }

    // Fit camera using bounds from instances
    function fitCamera() {
      const box = new THREE.Box3();
      let any = false;
      for (const inst of INSTANCES) {
        const tpl = TEMPLATES[normalizeBlockName(inst.blockName || inst.block_name || ('BLOCK' + (inst.blockId ?? inst.block_id)))];
        if (!tpl || !tpl.bbox) continue;
        const ibox = transformBboxByMatrix(tpl.bbox, makeInstanceMatrix(inst, normalizeBlockName(inst.blockName || inst.block_name || ('BLOCK' + (inst.blockId ?? inst.block_id)))));
        box.union(ibox);
        any = true;
      }
      if (!any) {
        camera.position.set(1,1,1);
        controls.target.set(0,0,0);
        controls.radius = Math.sqrt(3);
        controls.theta = Math.PI / 4;
        controls.phi = Math.acos(1 / Math.sqrt(3));
        controls.update();
        return;
      }

      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z, 1e-6);

      // Fit distance from camera FOV
      const fov = camera.fov * Math.PI / 180.0;
      const dist = Math.max(maxDim / (2 * Math.tan(fov / 2)) * 1.35, maxDim * 1.2);

      controls.target.copy(center);
      camera.position.set(center.x + dist, center.y + dist, center.z + dist);

      // IMPORTANT: sync control spherical state to the fitted camera,
      // otherwise the next controls.update() will snap the camera back.
      const offset = camera.position.clone().sub(controls.target);
      const sph = new THREE.Spherical().setFromVector3(offset);
      controls.radius = Math.max(sph.radius, 1e-6);
      controls.theta = sph.theta;
      controls.phi = Math.min(Math.max(sph.phi, 1e-3), Math.PI - 1e-3);

      camera.near = Math.max(maxDim / 10000, 1e-6);
      camera.far = Math.max(maxDim * 1000, dist * 10, 1000);
      camera.updateProjectionMatrix();
      controls.update();
    }

    fitCamera();

    function makeAxisLabelSprite(text, colorHex, scale) {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = 'bold 72px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = colorHex;
      ctx.fillText(text, canvas.width / 2, canvas.height / 2);

      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(scale, scale, 1);
      sprite.renderOrder = 1001;
      return sprite;
    }

    function disposeAxisLabels() {
      for (const s of axesLabels) {
        scene.remove(s);
        if (s.material?.map) s.material.map.dispose?.();
        s.material?.dispose?.();
      }
      axesLabels = [];
    }

    function rebuildAxesHelper() {
      if (axesHelper) {
        scene.remove(axesHelper);
        if (axesHelper.geometry) axesHelper.geometry.dispose?.();
        if (axesHelper.material) {
          if (Array.isArray(axesHelper.material)) axesHelper.material.forEach(m => m.dispose?.());
          else axesHelper.material.dispose?.();
        }
      }
      disposeAxisLabels();

      const box = new THREE.Box3();
      let any = false;
      for (const inst of INSTANCES) {
        const tpl = TEMPLATES[normalizeBlockName(inst.blockName || inst.block_name || ('BLOCK' + (inst.blockId ?? inst.block_id)))];
        if (!tpl || !tpl.bbox) continue;
        const ibox = transformBboxByMatrix(
          tpl.bbox,
          makeInstanceMatrix(inst, normalizeBlockName(inst.blockName || inst.block_name || ('BLOCK' + (inst.blockId ?? inst.block_id))))
        );
        box.union(ibox);
        any = true;
      }

      const size = any ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(1, 1, 1);
      const center = any ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0, 0);
      const axisLen = Math.max(size.x, size.y, size.z, 1.0) * 0.35;
      const labelScale = axisLen * 0.08;
      const labelOffset = axisLen * 1.08;

      axesHelper = new THREE.AxesHelper(axisLen);
      axesHelper.position.copy(center);
      axesHelper.visible = false;
      axesHelper.renderOrder = 1000;
      scene.add(axesHelper);

      const sx = makeAxisLabelSprite('X', '#ff0000', labelScale);
      sx.position.set(center.x + labelOffset, center.y, center.z);
      sx.visible = false;
      scene.add(sx);

      const sy = makeAxisLabelSprite('Y', '#00aa00', labelScale);
      sy.position.set(center.x, center.y + labelOffset, center.z);
      sy.visible = false;
      scene.add(sy);

      const sz = makeAxisLabelSprite('Z', '#0000ff', labelScale);
      sz.position.set(center.x, center.y, center.z + labelOffset);
      sz.visible = false;
      scene.add(sz);

      axesLabels = [sx, sy, sz];
    }

    rebuildAxesHelper();

    // UI state
    const tagOn = {};
    const templateOn = {};
    Object.keys(META.tagLabels || {}).forEach(k => tagOn[String(k)] = true);
    Object.keys(templateInstances).forEach(k => templateOn[String(k)] = true);

    let showSld = true;
    let showMesh = false;
    let showMeshEdges = true;
    let showAxes = false;

    function applyVisibility() {
      for (const item of objects) {
        const templateVisible = templateOn[item.template] !== false;
        const tagVisible = tagOn[item.tag] !== false;
        let layerVisible = true;
        if (item.layer === 'sld' || item.layer === 'sldLine') layerVisible = showSld;
        if (item.layer === 'mesh') layerVisible = showMesh;
        if (item.layer === 'meshEdge') layerVisible = showMesh && showMeshEdges;
        item.obj.visible = templateVisible && tagVisible && layerVisible;
      }
      if (axesHelper) axesHelper.visible = showAxes;
      for (const s of axesLabels) s.visible = showAxes;
    }

    function updateTagColor(tag, color) {
      for (const item of objects) {
        if (item.tag !== String(tag)) continue;
        if (item.layer === 'meshEdge') continue; // keep edges black
        if (item.obj.material && item.obj.material.color) {
          item.obj.material.color.set(color);
          item.obj.material.needsUpdate = true;
        }
      }
    }

    function updateTagOpacity(tag, value) {
      for (const item of objects) {
        if (item.tag !== String(tag)) continue;
        if (!item.obj.material) continue;
        if (item.layer === 'meshEdge') {
          item.obj.material.opacity = Math.max(value, 0.35);
          item.obj.material.transparent = item.obj.material.opacity < 0.999;
        } else {
          item.obj.material.opacity = value;
          item.obj.material.transparent = value < 0.999;
          item.obj.material.depthWrite = value >= 0.999;
        }
        item.obj.material.needsUpdate = true;
      }
    }

    // Build panel
    const statsHint = document.getElementById('statsHint');
    statsHint.innerHTML = (META.statsHtml || '') + `<br><b>Three source</b>: ${THREE_SOURCE}`;

    const panel = document.getElementById('panel');
    const panelToggleBtn = document.getElementById('toggle_panel');
    const syncPanelButtonText = () => {
      if (!panel || !panelToggleBtn) return;
      // collapsed=true 时表示当前是“收起”状态，需要给出“展开”提示三角
      panelToggleBtn.textContent = panel.classList.contains('collapsed') ? '▶' : '▼';
    };
    panelToggleBtn.addEventListener('click', () => {
      panel.classList.toggle('collapsed');
      syncPanelButtonText();
    });
    syncPanelButtonText();

    document.getElementById('toggle_sld').addEventListener('change', (e) => { showSld = e.target.checked; applyVisibility(); });
    document.getElementById('toggle_mesh').addEventListener('change', (e) => { showMesh = e.target.checked; applyVisibility(); });
    document.getElementById('toggle_mesh_edges').addEventListener('change', (e) => { showMeshEdges = e.target.checked; applyVisibility(); });
    document.getElementById('toggle_axes').addEventListener('change', (e) => { showAxes = e.target.checked; applyVisibility(); });

    const templateControls = document.getElementById('templateControls');
    (META.templateNames || []).forEach(name => {
      const row = document.createElement('div');
      row.className = 'block-row';
      row.innerHTML = `<label><input type="checkbox" id="block_${name}" checked> ${name}</label>`;
      templateControls.appendChild(row);
      row.querySelector('input').addEventListener('change', (e) => {
        templateOn[name] = e.target.checked;
        applyVisibility();
      });
    });

    const tagControls = document.getElementById('tagControls');
    (META.sortedTags || []).forEach(tag => {
      const label = (META.tagLabels || {})[String(tag)] || `tag ${tag}`;
      const color = (META.tagColors || {})[String(tag)] || '#cccccc';
      const opacity = Math.round(((META.uiOpacity || {})[String(tag)] ?? 0.2) * 100);

      const row = document.createElement('div');
      row.className = 'tag-row';
      row.innerHTML = `
        <div class="tag-label">${label}</div>
        <label class="tag-check"><input type="checkbox" id="vis_${tag}" checked> show</label>
        <input type="color" id="color_${tag}" value="${color}">
        <input type="range" id="opa_${tag}" min="0" max="100" value="${opacity}">
        <span id="opa_val_${tag}">${opacity}%</span>
      `;
      tagControls.appendChild(row);

      row.querySelector(`#vis_${tag}`).addEventListener('change', (e) => {
        tagOn[String(tag)] = e.target.checked;
        applyVisibility();
      });

      row.querySelector(`#color_${tag}`).addEventListener('input', (e) => {
        updateTagColor(String(tag), e.target.value);
      });

      row.querySelector(`#opa_${tag}`).addEventListener('input', (e) => {
        const v = Number(e.target.value) / 100.0;
        row.querySelector(`#opa_val_${tag}`).textContent = e.target.value + '%';
        updateTagOpacity(String(tag), v);
      });
    });

    applyVisibility();

    function onResize() {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    }
    window.addEventListener('resize', onResize);

    function animate() {
      requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    }
    animate();
  </script>
</body>
</html>
"""


README_TEXT = """Three.js Array Viewer Bundle (v8)

Files
-----
index.html
templates.js
instances.js
meta.js

How to open
-----------
Preferred:
1. Put the whole folder on a simple static file server, then open index.html in browser.

Examples:
- Python:
    python -m http.server 8000
  then open:
    http://127.0.0.1:8000/index.html

- Nginx / any static server is also fine.

Also possible:
- Open index.html directly in browser as a local file.
- If CDN access fails, place local files in the bundle under:
    vendor/three.module.js
    vendor/OrbitControls.js
  This often works, but a local/static server is more reliable.

What this viewer does
---------------------
- BLOCK directories are templates.
- domain file defines instances, offsets, and optional MATLAB-style rotations.
- templates are stored once.
- frontend reuses template geometry for all instances.

Controls
--------
- Global: Show SLD / Show Mesh / Mesh Edges
- Template Blocks: BLOCK0 / BLOCK1 / ...
- Tags: show / color / opacity

Notes
-----
- Mesh edges stay black by design.
- Tag color affects surfaces and SLD outlines.
- This bundle uses Three.js from CDN, so browser network access is needed.
"""


# =========================================================
# Template export builders
# =========================================================
def load_block_template(block_meta, use_mesh=True, mesh_edges=True):
    tag_labels = {}
    if block_meta.get("bc") is not None and Path(block_meta["bc"]).exists():
        tag_labels = read_bc(block_meta["bc"])

    sld_surface_by_tag = {}
    sld_line_by_tag = {}
    all_sld_points = []

    for sld_p in block_meta["sld_files"]:
        pts, faces = read_sld(sld_p)
        all_sld_points.append(pts)

        for f in faces:
            tag = int(f["tag"])
            loops = f["loops"]

            # single-loop fill only (same policy as earlier versions)
            if len(loops) == 1:
                tris = triangulate_loop_3d(pts, loops[0])
                if tris:
                    add_surface_chunk(
                        sld_surface_by_tag,
                        tag,
                        pts,
                        np.asarray(tris, dtype=np.int64).reshape(-1),
                    )

            # always export outline loops as line segments
            seg_positions = []
            for loop in loops:
                vv = [i - 1 for i in loop]
                if not vv:
                    continue
                cyc = vv + [vv[0]]
                for a, b in zip(cyc[:-1], cyc[1:]):
                    seg_positions.extend(pts[a].tolist())
                    seg_positions.extend(pts[b].tolist())
            if seg_positions:
                add_line_segments(sld_line_by_tag, tag, seg_positions)

    mesh_surface_by_tag = {}
    mesh_edge_by_tag = {}
    tetra_count = 0
    mesh_points = []

    if use_mesh and block_meta.get("node") is not None and block_meta.get("tetra") is not None and block_meta.get("bcmap") is not None:
        node_p = block_meta["node"]
        tetra_p = block_meta["tetra"]
        bcmap_p = block_meta["bcmap"]
        if Path(node_p).exists() and Path(tetra_p).exists() and Path(bcmap_p).exists():
            bcmap_to_tag = read_bcmap(bcmap_p)
            tag_to_tris = read_tetra_surface_tris(tetra_p, bcmap_to_tag)
            node_coords = read_node(node_p)
            mesh_points.append(node_coords)
            tetra_count = read_tetra_count(tetra_p)

            for tag, tris in tag_to_tris.items():
                if tris:
                    add_surface_chunk(
                        mesh_surface_by_tag,
                        tag,
                        node_coords,
                        np.asarray(tris, dtype=np.int64).reshape(-1),
                    )

            if mesh_edges:
                tag_to_edges = tris_to_edges_by_tag(tag_to_tris)
                for tag, edges in tag_to_edges.items():
                    seg_positions = []
                    for u, v in edges:
                        seg_positions.extend(node_coords[u].tolist())
                        seg_positions.extend(node_coords[v].tolist())
                    if seg_positions:
                        add_line_segments(mesh_edge_by_tag, tag, seg_positions)

    bbox = template_bbox_from_points(all_sld_points + mesh_points)

    return {
        "blockName": block_meta["block_name"],
        "blockId": block_meta["block_id"],
        "tagLabels": tag_labels,
        "sldSurfaceByTag": sld_surface_by_tag,
        "sldLineByTag": sld_line_by_tag,
        "meshSurfaceByTag": mesh_surface_by_tag,
        "meshEdgeByTag": mesh_edge_by_tag,
        "tetraCount": tetra_count,
        "bbox": bbox,
    }


def template_bbox_from_points(all_points):
    if not all_points:
        return [0, 0, 0, 0, 0, 0]
    P = np.vstack(all_points)
    mn = P.min(axis=0)
    mx = P.max(axis=0)
    return [float(mn[0]), float(mn[1]), float(mn[2]), float(mx[0]), float(mx[1]), float(mx[2])]


# =========================================================
# Input resolution
# =========================================================
def resolve_inputs(targets):
    if len(targets) == 1:
        t = Path(targets[0])

        if t.exists() and t.is_dir():
            root = t.resolve()
            blocks = resolve_array_root(root)
            if not blocks:
                raise ValueError(f"No BLOCK* directories with .grp found under: {root}")
            return {
                "mode": "array_root",
                "title": root.name,
                "array_root": root,
                "blocks": blocks,
            }

        if t.suffix.lower() == ".grp":
            grp = t.resolve()
            stem = grp.with_suffix("")
            aux = {}
            for ext in [".bc", ".node", ".tetra", ".bcmap"]:
                cand = stem.with_suffix(ext)
                if cand.exists():
                    aux[ext[1:]] = cand
            return {
                "mode": "grp",
                "title": grp.stem,
                "grp": grp,
                "sld_files": read_grp(grp),
                "bc": aux.get("bc"),
                "node": aux.get("node"),
                "tetra": aux.get("tetra"),
                "bcmap": aux.get("bcmap"),
            }

        if t.suffix == "":
            parent = t.parent if str(t.parent) not in ("", ".") else Path.cwd()
            project = t.name
            grp = (parent / f"{project}_block0.grp").resolve()
            if grp.exists():
                aux = {}
                for ext in [".bc", ".node", ".tetra", ".bcmap"]:
                    cand = (parent / f"{project}_block0{ext}").resolve()
                    if cand.exists():
                        aux[ext[1:]] = cand
                return {
                    "mode": "project_name",
                    "title": project,
                    "grp": grp,
                    "sld_files": read_grp(grp),
                    "bc": aux.get("bc"),
                    "node": aux.get("node"),
                    "tetra": aux.get("tetra"),
                    "bcmap": aux.get("bcmap"),
                }

        if t.suffix.lower() == ".sld":
            return {"mode": "sld_list", "title": t.stem, "sld_files": [t.resolve()]}

    sld_files = [Path(x).resolve() for x in targets]
    for p in sld_files:
        if p.suffix.lower() != ".sld":
            raise ValueError("If multiple inputs are passed, they must be .sld files, or pass one project_name / one .grp / one array root directory.")
    title = " + ".join(p.stem for p in sld_files[:3]) + (" ..." if len(sld_files) > 3 else "")
    return {"mode": "sld_list", "title": title, "sld_files": sld_files}


# =========================================================
# Styling defaults for meta
# =========================================================
def guess_kind(label: str) -> str:
    s = (label or "").lower()
    if "none" in s or "air" in s:
        return "air"
    if "pec" in s or "metal" in s:
        return "pec"
    if "port" in s:
        return "port"
    if "abc" in s:
        return "abc"
    return "other"


def pastel_color(tag: int, kind: str) -> str:
    import colorsys
    if kind == "air":
        h = 0.53
    elif kind == "pec":
        h = 0.12
    elif kind == "port":
        h = 0.78
    elif kind == "abc":
        h = 0.60
    else:
        h = ((int(tag) * 47) % 360) / 360.0
    r, g, b = colorsys.hls_to_rgb(h, 0.78, 0.30)
    return "#{:02x}{:02x}{:02x}".format(int(r * 255), int(g * 255), int(b * 255))


def default_opacity_sld(kind: str) -> float:
    return {"air": 0.10, "abc": 0.14, "port": 0.22, "pec": 0.55}.get(kind, 0.28)


def default_opacity_mesh(kind: str) -> float:
    return {"air": 0.08, "abc": 0.10, "port": 0.16, "pec": 0.30}.get(kind, 0.18)


# =========================================================
# Export main
# =========================================================
def export_bundle(info, args):
    out_dir = Path(args.out_dir).resolve()
    if out_dir.exists():
        if not args.force:
            raise FileExistsError(f"Output directory already exists: {out_dir} (use --force to overwrite)")
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    mode = info["mode"]
    title = info["title"]

    templates = {}
    instances = []
    tag_labels = {}
    tags = set()
    template_names = []
    total_tetra = 0
    total_surface_tris = 0
    total_edges = 0
    total_domains = 0
    stats_html = ""

    if mode == "array_root":
        array_root = info["array_root"]
        blocks = info["blocks"]

        domain_path = Path(args.domain).resolve() if args.domain else auto_find_domain_file(array_root)
        if domain_path is None or not domain_path.exists():
            raise FileNotFoundError(
                f"No domain file found for array root {array_root}. Use --domain /path/to/{array_root.name}.domain"
            )

        domain_data = read_domain_instances(domain_path)
        total_domains = domain_data["tot_domains"]

        block_meta_by_id = {blk["block_id"]: blk for blk in blocks if blk["block_id"] is not None}
        block_use_count = {}

        for inst in domain_data["instances"]:
            block_use_count[inst["block_id"]] = block_use_count.get(inst["block_id"], 0) + 1

        for block_id, blk in sorted(block_meta_by_id.items(), key=lambda kv: kv[0]):
            tpl = load_block_template(blk, use_mesh=(not args.no_mesh), mesh_edges=(not args.no_mesh_edges))
            templates[tpl["blockName"]] = tpl
            template_names.append(tpl["blockName"])

            for k, v in tpl["tagLabels"].items():
                tag_labels.setdefault(str(k), v)

            for tag in tpl["sldSurfaceByTag"].keys():
                tags.add(int(tag))
            for tag in tpl["sldLineByTag"].keys():
                tags.add(int(tag))
            for tag in tpl["meshSurfaceByTag"].keys():
                tags.add(int(tag))
            for tag in tpl["meshEdgeByTag"].keys():
                tags.add(int(tag))

            cnt = block_use_count.get(block_id, 0)
            total_tetra += tpl["tetraCount"] * cnt
            total_surface_tris += sum(len(v["indices"]) // 3 for v in tpl["meshSurfaceByTag"].values()) * cnt
            total_edges += sum(len(v["positions"]) // 6 for v in tpl["meshEdgeByTag"].values()) * cnt

        instances = [{
            "domainId": inst["domain_id"],
            "blockId": inst["block_id"],
            "blockName": inst["block_name"],
            "voltage": inst["voltage"],
            "offset": [float(inst["offset"][0]), float(inst["offset"][1]), float(inst["offset"][2])],
            "alpha": float(inst.get("alpha", 0.0)),
            "beta": float(inst.get("beta", 0.0)),
            "gamma": float(inst.get("gamma", 0.0)),
        } for inst in domain_data["instances"]]

        stats_html = (
            f"<b>Array</b>: templates={len(templates)} &nbsp; domains={total_domains:,}<br>"
            f"<b>Mesh</b>: tetra={total_tetra:,} &nbsp; surface_tris={total_surface_tris:,} &nbsp; edges={total_edges:,}<br>"
            f"<b>Domain file</b>: {domain_path.name}"
        )

    else:
        # legacy mode => one ROOT template, one instance at origin
        if mode in ("grp", "project_name"):
            sld_files = info["sld_files"]
            bc_path = Path(args.bc).resolve() if args.bc else info.get("bc")
            node_path = Path(args.node).resolve() if args.node else info.get("node")
            tetra_path = Path(args.tetra).resolve() if args.tetra else info.get("tetra")
            bcmap_path = Path(args.bcmap).resolve() if args.bcmap else info.get("bcmap")
        else:
            sld_files = info["sld_files"]
            bc_path = Path(args.bc).resolve() if args.bc else None
            node_path = Path(args.node).resolve() if args.node else None
            tetra_path = Path(args.tetra).resolve() if args.tetra else None
            bcmap_path = Path(args.bcmap).resolve() if args.bcmap else None

        root_meta = {
            "block_dir": Path.cwd(),
            "block_name": "ROOT",
            "block_id": 0,
            "grp": None,
            "sld_files": sld_files,
            "bc": bc_path if (bc_path and bc_path.exists()) else None,
            "node": node_path if (node_path and node_path.exists()) else None,
            "tetra": tetra_path if (tetra_path and tetra_path.exists()) else None,
            "bcmap": bcmap_path if (bcmap_path and bcmap_path.exists()) else None,
        }

        tpl = load_block_template(root_meta, use_mesh=(not args.no_mesh), mesh_edges=(not args.no_mesh_edges))
        templates["ROOT"] = tpl
        template_names.append("ROOT")

        for k, v in tpl["tagLabels"].items():
            tag_labels.setdefault(str(k), v)
        for tag in tpl["sldSurfaceByTag"].keys():
            tags.add(int(tag))
        for tag in tpl["sldLineByTag"].keys():
            tags.add(int(tag))
        for tag in tpl["meshSurfaceByTag"].keys():
            tags.add(int(tag))
        for tag in tpl["meshEdgeByTag"].keys():
            tags.add(int(tag))

        instances = [{
            "domainId": 0,
            "blockId": 0,
            "blockName": "ROOT",
            "voltage": 0.0,
            "offset": [0.0, 0.0, 0.0],
            "alpha": 0.0,
            "beta": 0.0,
            "gamma": 0.0,
        }]

        total_tetra = tpl["tetraCount"]
        total_surface_tris = sum(len(v["indices"]) // 3 for v in tpl["meshSurfaceByTag"].values())
        total_edges = sum(len(v["positions"]) // 6 for v in tpl["meshEdgeByTag"].values())
        stats_html = (
            f"<b>Mesh</b>: tetra={total_tetra:,} &nbsp; surface_tris={total_surface_tris:,} &nbsp; edges={total_edges:,}"
            if total_tetra > 0 else
            "Mesh: (not loaded)"
        )

    sorted_tags = sorted(tags)
    tag_labels_final = {}
    for t in sorted_tags:
        tag_labels_final[str(t)] = tag_labels.get(str(t), f"tag {t}")

    tag_kind = {str(t): guess_kind(tag_labels_final[str(t)]) for t in sorted_tags}
    tag_colors = {str(t): pastel_color(t, tag_kind[str(t)]) for t in sorted_tags}
    tag_opacity_sld = {str(t): default_opacity_sld(tag_kind[str(t)]) for t in sorted_tags}
    tag_opacity_mesh = {str(t): default_opacity_mesh(tag_kind[str(t)]) for t in sorted_tags}
    ui_opacity = {str(t): (tag_opacity_mesh[str(t)] if not args.no_mesh else tag_opacity_sld[str(t)]) for t in sorted_tags}

    meta = {
        "title": title,
        "templateNames": template_names,
        "sortedTags": [int(t) for t in sorted_tags],
        "tagLabels": tag_labels_final,
        "tagColors": tag_colors,
        "tagOpacitySld": tag_opacity_sld,
        "tagOpacityMesh": tag_opacity_mesh,
        "uiOpacity": ui_opacity,
        "statsHtml": stats_html,
    }

    # write bundle files
    write_file(out_dir / "index.html", HTML_TEMPLATE)
    write_file(out_dir / "templates.js", js_assign("VIEWER_TEMPLATES", templates))
    write_file(out_dir / "instances.js", js_assign("VIEWER_INSTANCES", instances))
    write_file(out_dir / "meta.js", js_assign("VIEWER_META", meta))
    write_file(out_dir / "README.txt", README_TEXT)

    return out_dir


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("targets", nargs="+", help="project_name OR one .grp OR array root directory OR explicit .sld files")
    ap.add_argument("--domain", default=None, help="explicit domain file for array-root mode")
    ap.add_argument("--out-dir", default="viewer_bundle", help="output bundle directory")
    ap.add_argument("--bc", default=None)
    ap.add_argument("--node", default=None)
    ap.add_argument("--tetra", default=None)
    ap.add_argument("--bcmap", default=None)
    ap.add_argument("--no-mesh", action="store_true")
    ap.add_argument("--mesh-only", action="store_true")  # accepted for compatibility; surfaces still grouped logically
    ap.add_argument("--no-mesh-edges", action="store_true")
    ap.add_argument("--force", action="store_true", help="overwrite existing output directory")
    args = ap.parse_args()

    info = resolve_inputs(args.targets)
    out_dir = export_bundle(info, args)
    print("Bundle written to:", out_dir)


if __name__ == "__main__":
    main()
