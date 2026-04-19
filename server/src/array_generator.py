import os
import shutil
import glob
import subprocess
import argparse
import sys

def detect_source_project_name(src_dir):
    """优先从 .domain / *_block0.grp 推断源工程名"""
    domain_files = sorted(glob.glob(os.path.join(src_dir, "*.domain")))
    if domain_files:
        return os.path.splitext(os.path.basename(domain_files[0]))[0]

    grp_files = sorted(glob.glob(os.path.join(src_dir, "*_block0.grp")))
    if grp_files:
        base = os.path.splitext(os.path.basename(grp_files[0]))[0]
        if base.endswith("_block0"):
            return base[:-7]

    return os.path.basename(os.path.abspath(src_dir))

def copy_source_to_block0(src_dir, block0_dir, source_name, target_name):
    """复制源目录到 Block0，并将文件名/文本内容中的工程名统一替换为目标名"""
    for item in os.listdir(src_dir):
        src_path = os.path.join(src_dir, item)
        renamed_item = item.replace(source_name, target_name) if source_name else item
        dst_path = os.path.join(block0_dir, renamed_item)

        if os.path.isdir(src_path):
            shutil.copytree(src_path, dst_path)
        else:
            shutil.copy2(src_path, dst_path)

    if not source_name or source_name == target_name:
        return

    for root, _, files in os.walk(block0_dir):
        for file_name in files:
            file_path = os.path.join(root, file_name)
            try:
                with open(file_path, 'r', encoding='utf-8') as f:
                    content = f.read()
            except (UnicodeDecodeError, OSError):
                continue

            updated_content = content.replace(source_name, target_name)
            if updated_content != content:
                with open(file_path, 'w', encoding='utf-8') as f:
                    f.write(updated_content)

def resolve_block0_core_files(block0_dir, target_name, source_name):
    domain_candidates = [
        os.path.join(block0_dir, f"{target_name}.domain"),
        os.path.join(block0_dir, f"{source_name}.domain") if source_name else None,
    ]
    grp_candidates = [
        os.path.join(block0_dir, f"{target_name}_block0.grp"),
        os.path.join(block0_dir, f"{source_name}_block0.grp") if source_name else None,
    ]

    domain_path = next(
        (path for path in domain_candidates if path and os.path.exists(path)),
        None
    )
    grp_path = next(
        (path for path in grp_candidates if path and os.path.exists(path)),
        None
    )

    if domain_path is None:
        domain_files = sorted(glob.glob(os.path.join(block0_dir, "*.domain")))
        if domain_files:
            domain_path = domain_files[0]

    if grp_path is None:
        grp_files = sorted(glob.glob(os.path.join(block0_dir, "*_block0.grp")))
        if grp_files:
            grp_path = grp_files[0]

    if domain_path is None:
        raise FileNotFoundError(f"No domain file found in {block0_dir}")
    if grp_path is None:
        raise FileNotFoundError(f"No block0 grp file found in {block0_dir}")

    return domain_path, grp_path

def read_grp_used_slds(block_dir):
    """只读取 .grp 里真正声明会用到的 sld 文件"""
    grp_files = sorted(glob.glob(os.path.join(block_dir, "*.grp")))
    if not grp_files:
        return []

    grp_path = grp_files[0]
    with open(grp_path, 'r') as f:
        lines = [line.strip() for line in f.readlines() if line.strip()]

    if not lines:
        return []

    try:
        sld_count = int(lines[0].split()[1])
    except (IndexError, ValueError):
        return []

    sld_names = lines[1:1 + sld_count]
    return [os.path.join(block_dir, name) for name in sld_names]

def collect_air_sld_files(block_dir):
    used_slds = read_grp_used_slds(block_dir)
    if used_slds:
        return used_slds

    return glob.glob(os.path.join(block_dir, "*.sld"))

def collect_sld_points(sld_files):
    points = []
    for sld in sld_files:
        with open(sld, 'r') as f:
            lines = f.readlines()
            if not lines:
                continue
            try:
                n_points = int(lines[0].strip())
                for i in range(1, n_points + 1):
                    parts = lines[i].split()
                    if len(parts) >= 3:
                        points.append((
                            float(parts[0]),
                            float(parts[1]),
                            float(parts[2]),
                        ))
            except (ValueError, IndexError):
                continue
    return points


def get_distinct_axis_values(points, axis_idx, precision=6):
    return sorted({round(point[axis_idx], precision) for point in points})

def compute_axis_support_range(points, axis_idx, bin_count=48, support_ratio=0.25):
    values = [p[axis_idx] for p in points]
    axis_min = min(values)
    axis_max = max(values)
    axis_span = axis_max - axis_min
    if axis_span <= 0:
        return axis_min, axis_max

    other_axes = [idx for idx in (0, 1, 2) if idx != axis_idx]
    bins = [{
        'count': 0,
        'min0': None, 'max0': None,
        'min1': None, 'max1': None,
    } for _ in range(bin_count)]

    for point in points:
        value = point[axis_idx]
        pos = (value - axis_min) / axis_span
        idx = min(bin_count - 1, max(0, int(pos * bin_count)))
        bucket = bins[idx]
        bucket['count'] += 1

        v0 = point[other_axes[0]]
        v1 = point[other_axes[1]]
        bucket['min0'] = v0 if bucket['min0'] is None else min(bucket['min0'], v0)
        bucket['max0'] = v0 if bucket['max0'] is None else max(bucket['max0'], v0)
        bucket['min1'] = v1 if bucket['min1'] is None else min(bucket['min1'], v1)
        bucket['max1'] = v1 if bucket['max1'] is None else max(bucket['max1'], v1)

    supports = []
    for bucket in bins:
        if bucket['count'] < 3:
            supports.append(0.0)
            continue
        span0 = max(0.0, bucket['max0'] - bucket['min0'])
        span1 = max(0.0, bucket['max1'] - bucket['min1'])
        supports.append(span0 * span1)

    max_support = max(supports)
    if max_support <= 0:
        return axis_min, axis_max

    peak_idx = supports.index(max_support)
    threshold = max_support * support_ratio

    start_idx = peak_idx
    low_gap_budget = 1
    gap = 0
    i = peak_idx - 1
    while i >= 0:
        if supports[i] >= threshold:
            start_idx = i
            gap = 0
        else:
            gap += 1
            if gap > low_gap_budget:
                break
        i -= 1

    end_idx = peak_idx
    gap = 0
    i = peak_idx + 1
    while i < bin_count:
        if supports[i] >= threshold:
            end_idx = i
            gap = 0
        else:
            gap += 1
            if gap > low_gap_budget:
                break
        i += 1

    trimmed_min = axis_min + (axis_span * start_idx / bin_count)
    trimmed_max = axis_min + (axis_span * (end_idx + 1) / bin_count)

    left_trim = max(0.0, trimmed_min - axis_min)
    right_trim = max(0.0, axis_max - trimmed_max)
    left_ratio = left_trim / axis_span
    right_ratio = right_trim / axis_span

    if max(left_ratio, right_ratio) < 0.08:
        return axis_min, axis_max

    left_support_sum = sum(supports[:start_idx]) if start_idx > 0 else 0.0
    right_support_sum = sum(supports[end_idx + 1:]) if end_idx + 1 < bin_count else 0.0

    def snap_lower_bound(bound):
        candidates = [point[axis_idx] for point in points if point[axis_idx] >= bound]
        return min(candidates) if candidates else bound

    def snap_upper_bound(bound):
        candidates = [point[axis_idx] for point in points if point[axis_idx] <= bound]
        return max(candidates) if candidates else bound

    if left_ratio >= right_ratio:
        if left_support_sum <= right_support_sum * 1.1:
            return snap_lower_bound(trimmed_min), axis_max
        return axis_min, snap_upper_bound(trimmed_max)

    if right_support_sum <= left_support_sum * 1.1:
        return axis_min, snap_upper_bound(trimmed_max)
    return snap_lower_bound(trimmed_min), axis_max

def compute_main_body_dims(points):
    xmin = min(p[0] for p in points)
    xmax = max(p[0] for p in points)
    ymin = min(p[1] for p in points)
    ymax = max(p[1] for p in points)
    zmin, zmax = compute_axis_support_range(points, 2)
    return {
        'xmin': xmin, 'xmax': xmax,
        'ymin': ymin, 'ymax': ymax,
        'zmin': zmin, 'zmax': zmax,
        'dx': xmax - xmin,
        'dy': ymax - ymin,
        'dz': zmax - zmin,
    }


def infer_layer_z_values(points):
    support_zmin, support_zmax = compute_axis_support_range(points, 2)
    z_values = get_distinct_axis_values(points, 2)
    tolerance = 1e-6

    kept_z_values = [
        z for z in z_values
        if support_zmin - tolerance <= z <= support_zmax + tolerance
    ]
    if len(kept_z_values) < 3:
        raise ValueError(
            f"Expected at least 3 supported z levels after probe exclusion, got {kept_z_values}"
        )

    zmin = min(kept_z_values)
    zmax = max(kept_z_values)
    middle_z_values = [z for z in kept_z_values if zmin + tolerance < z < zmax - tolerance]
    if not middle_z_values:
        raise ValueError(f"Failed to infer substrate/air interface z from {kept_z_values}")

    zsub = middle_z_values[0]
    return zmin, zsub, zmax

def get_block0_dimensions(block0_path):
    sld_files = collect_air_sld_files(block0_path)

    points = collect_sld_points(sld_files)
    if not points:
        return None

    dims = compute_main_body_dims(points)
    zmin, zsub, zmax = infer_layer_z_values(points)
    dims['zmin'] = zmin
    dims['zsub'] = zsub
    dims['zmax'] = zmax
    dims['dz'] = zmax - zmin
    return dims

def process_bc_file(dst_bc):
    """生成固定的 .bc 文件内容"""
    content = """4
0 none
1 pec
2 abc Ephi 0.0 180.0 0.0 0.0 0.0 0.0 376.7778
3 cement Ephi 0.0 180.0 0.0 0.0 0.0 0.0 376.7778
"""
    with open(dst_bc, 'w') as f:
        f.write(content)
    return 2, 3  # abc_id=2, cement_id=3 (整数类型)

def interpolate_edge_points(start, end, count):
    if count <= 0:
        return []

    step = 1.0 / (count + 1)
    sx, sy, sz = start
    ex, ey, ez = end
    points = []
    for i in range(1, count + 1):
        t = step * i
        points.append((
            sx + (ex - sx) * t,
            sy + (ey - sy) * t,
            sz + (ez - sz) * t
        ))
    return points


def normalize_vector(vec):
    x, y, z = vec
    length = (x * x + y * y + z * z) ** 0.5
    if length <= 0:
        return (0.0, 0.0, 1.0)
    return (x / length, y / length, z / length)


def cross_product(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def choose_face_basis(desired_normal):
    normal = normalize_vector(desired_normal)
    if abs(normal[2]) < 0.9:
        ref = (0.0, 0.0, 1.0)
    else:
        ref = (0.0, 1.0, 0.0)

    u = normalize_vector(cross_product(ref, normal))
    v = cross_product(normal, u)
    return u, v


def projected_signed_area(loop_point_ids, points, desired_normal):
    u, v = choose_face_basis(desired_normal)
    coords_2d = []
    for point_id in loop_point_ids:
        point = points[point_id - 1]
        coords_2d.append((
            point[0] * u[0] + point[1] * u[1] + point[2] * u[2],
            point[0] * v[0] + point[1] * v[1] + point[2] * v[2],
        ))

    area2 = 0.0
    count = len(coords_2d)
    for i in range(count):
        x1, y1 = coords_2d[i]
        x2, y2 = coords_2d[(i + 1) % count]
        area2 += x1 * y2 - x2 * y1
    return area2


def orient_loop(loop_point_ids, points, desired_normal, clockwise=False):
    loop = list(loop_point_ids)
    signed_area = projected_signed_area(loop, points, desired_normal)

    if clockwise:
        if signed_area > 0:
            loop.reverse()
    else:
        if signed_area < 0:
            loop.reverse()
    return loop


def write_sld_face(file_obj, boundary_id, loops, points, desired_normal):
    file_obj.write(f"{boundary_id} {len(loops)}\n")
    for index, loop in enumerate(loops):
        oriented_loop = orient_loop(
            loop,
            points,
            desired_normal,
            clockwise=(index > 0),
        )
        file_obj.write(f"    {len(oriented_loop)} {' '.join(map(str, oriented_loop))}\n")


def generate_box_sld(path, file_name, dims, face_boundaries):
    """生成 8 点 sld 文件。"""
    xmin, xmax = dims['xmin'], dims['xmax']
    ymin, ymax = dims['ymin'], dims['ymax']
    zmin, zmax = dims['zmin'], dims['zmax']

    points = [
        (xmin, ymin, zmin), (xmax, ymin, zmin), (xmax, ymax, zmin), (xmin, ymax, zmin),
        (xmin, ymin, zmax), (xmax, ymin, zmax), (xmax, ymax, zmax), (xmin, ymax, zmax)
    ]

    faces = [
        ('bottom', [[1, 4, 3, 2]], (0.0, 0.0, -1.0)),
        ('top',    [[5, 6, 7, 8]], (0.0, 0.0, 1.0)),
        ('left',   [[1, 5, 8, 4]], (-1.0, 0.0, 0.0)),
        ('right',  [[2, 3, 7, 6]], (1.0, 0.0, 0.0)),
        ('front',  [[1, 2, 6, 5]], (0.0, -1.0, 0.0)),
        ('back',   [[4, 8, 7, 3]], (0.0, 1.0, 0.0)),
    ]

    with open(os.path.join(path, file_name), 'w') as f:
        f.write(f"{len(points)}\n")
        for p in points:
            f.write(f"{p[0]:.6f} {p[1]:.6f} {p[2]:.6f}\n")
        f.write("6\n")
        for name, loops, desired_normal in faces:
            b_id = face_boundaries[name]
            if b_id is None:
                b_id = 2
            write_sld_face(f, b_id, loops, points, desired_normal)


def get_face_boundaries(block_id, ix, iy, total_nx, total_ny, abc_id, cement_id):
    if block_id == 9:
        return {
            'top': abc_id,
            'bottom': abc_id,
            'left': cement_id,
            'right': cement_id,
            'front': cement_id,
            'back': cement_id,
        }

    return {
        'top': abc_id,
        'bottom': abc_id,
        'left': abc_id if ix == 0 else cement_id,
        'right': abc_id if ix == total_nx - 1 else cement_id,
        'front': abc_id if iy == 0 else cement_id,
        'back': abc_id if iy == total_ny - 1 else cement_id,
    }


def make_top_air_dims(dims):
    return {
        'xmin': dims['xmin'],
        'xmax': dims['xmax'],
        'ymin': dims['ymin'],
        'ymax': dims['ymax'],
        'zmin': dims['zsub'],
        'zmax': dims['zmax'],
    }


def make_substrate_dims(dims):
    return {
        'xmin': dims['xmin'],
        'xmax': dims['xmax'],
        'ymin': dims['ymin'],
        'ymax': dims['ymax'],
        'zmin': dims['zmin'],
        'zmax': dims['zsub'],
    }


def make_top_air_face_boundaries(side_boundaries):
    return {
        'top': side_boundaries['top'],
        'bottom': 0,
        'left': side_boundaries['left'],
        'right': side_boundaries['right'],
        'front': side_boundaries['front'],
        'back': side_boundaries['back'],
    }


def make_substrate_face_boundaries(side_boundaries):
    return {
        'top': 0,
        'bottom': 1,
        'left': side_boundaries['left'],
        'right': side_boundaries['right'],
        'front': side_boundaries['front'],
        'back': side_boundaries['back'],
    }

def run_commands(path, full_name, precision):
    bc_file = os.path.join(path, f"{full_name}.bc")
    if not os.path.exists(bc_file):
        print(f"Error: .bc file not found: {bc_file}")
        sys.stdout.flush()
        return

    with open(bc_file, 'r') as file:
        content = file.read()

    modified_content = content.replace("cement", "abc")

    try:
        # 在 AKIRA / CROM 前将 cement 临时替换为 abc
        with open(bc_file, 'w') as file:
            file.write(modified_content)

        # AKIRA_v1
        print(f"Running AKIRA_v1 for {full_name} in {path}")
        sys.stdout.flush()
        res_akira = subprocess.run(["AKIRA_v1", full_name, "0"], cwd=path, capture_output=True, text=True)
        if res_akira.stdout: print(res_akira.stdout); sys.stdout.flush()
        if res_akira.stderr: print(res_akira.stderr); sys.stdout.flush()

        # CROM
        print(f"Running CROM for {full_name} in {path}")
        sys.stdout.flush()
        res_crom = subprocess.run(
            ["CROM", full_name, str(precision), "1e10"],
            cwd=path,
            capture_output=True,
            text=True,
        )
        if res_crom.stdout: print(res_crom.stdout); sys.stdout.flush()
        if res_crom.stderr: print(res_crom.stderr); sys.stdout.flush()
    finally:
        # 恢复原始 bc
        with open(bc_file, 'w') as file:
            file.write(content)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", required=True)
    parser.add_argument("--nx", type=int, required=True)
    parser.add_argument("--ny", type=int, required=True)
    parser.add_argument("--nair", type=int, required=True)
    parser.add_argument("--precision", type=float, required=True)
    parser.add_argument("--src", required=True)
    parser.add_argument("--dst_root", required=True)
    args = parser.parse_args()

    if args.nair not in (1, 2):
        raise ValueError("nair must be 1 or 2")

    block_file_base_name = os.path.basename(os.path.abspath(args.src))
    array_project_name = block_file_base_name

    # 1. 创建目录并复制 Block0
    new_prj_dir = os.path.join(args.dst_root, f"{array_project_name}_{args.nx}x{args.ny}")
    
    if os.path.exists(new_prj_dir):
        print(f"Removing existing directory: {new_prj_dir}")
        shutil.rmtree(new_prj_dir)
    
    block0_dir = os.path.join(new_prj_dir, "Block0")
    os.makedirs(block0_dir, exist_ok=True)
    source_project_name = detect_source_project_name(args.src)
    print(f"Source project name: {source_project_name}")
    print(f"Requested target project name: {args.name}")
    print(f"Actual array project name: {array_project_name}")
    print(f"Block file base name: {block_file_base_name}")
    sys.stdout.flush()
    copy_source_to_block0(args.src, block0_dir, source_project_name, block_file_base_name)
    block0_domain_path, block0_grp_path = resolve_block0_core_files(
        block0_dir,
        block_file_base_name,
        source_project_name,
    )
    
    # 2. 获取尺寸
    dims = get_block0_dimensions(block0_dir)
    
    # 3. 生成 .domain
    make_domain_script = "/home/panyx/code/web_change6/server/src/make_domain.py"
    subprocess.run([
        "python3", make_domain_script, 
        "-p", array_project_name, "-x", str(args.nx), "-y", str(args.ny), 
        "--delta-x", str(dims['dx']), "--delta-y", str(dims['dy']),
        "-k", str(args.nair)
    ], cwd=new_prj_dir)

    # 3.5 生成总的 parameters 文件
    total_parameters_content = """matrix                 = ddgrp [ femgrp / ddgrp ]                  
GlobalDDPrec           = MG-FETI [ none / FETI-DP / FETI-DOP / MG-FETI / SVDPrecond-1 ] 
GlobalPrecondSVD       = rsvd [ gsvd / gsdd / rsvd ]
ExplicitQR             = YES [ YES / NO ]
SvdPreconditionerTol   = 0.1
PostProcessing         = YES [ YES / NO ]
solver                 = FETI [ straighforward / FETI / FETI-2 ]   
formulation            = LambdaNonSymmetric			 
seperateLMs            = YES 					 
dualBasis              = Nedelec 				         
order                  = 2nd  [ 1st / 2nd ] 			 
TE-Edge-DoFs           =  3  [ 1 / 2 / 3 / ... ] 		         
TE-Face-DoFs           =  6  [ 1 / 2 / 3 / ... ]   		 
TM-Edge-DoFs           =  0  [ 1 / 2 / 3 / ... ] 		         
TM-Face-DoFs           =  0  [ 1 / 2 / 3 / ... ] 	         	 
preconditioner         = ADS 					 
LocalPrecond-1         = YES   [ YES / NO ] 			 
LocalPrecond-2         = YES   [ YES / NO ] 			 
LocalPrecond-3         = NO   [ YES / NO ] 			 
reductionMethod        = zmatrix [ none/schur/zmatrix ] 		 
inverseA11             = mumps [ none/mumps/pardiso/cholesky ] 	 
inverseT11             = mumps [ none/mumps/pardiso/cholesky ] 	 
inverseA22             = none  [ none/mumps/pardiso/cholesky ] 	 
inverseT22             = none  [ none/mumps/pardiso/cholesky ] 	 
predroptol1st          = 1.e-8 					 
postdroptol1st         = 5.e-5 					 
predroptol2nd          = 1.e-8 					 
postdroptol2nd         = 1.e-2 					 
iterativeSolver        = idrs                                      
bicjstabL              = 1 					 
maxiterations          = 500 					 
diagonalscaling        = NO					 
treecotree             = YES 					 
splitcrossedges        = YES 					 
excludecorner          = YES					 
orthogonalize          = YES 					 
primalDelta            = 1.e-10 					 
LEAP-1-saveMemory-AB   = NO       [Make this NO if you need to export matrix]
LEAP-1-saveMemory-W    = NO                                       
LEAP-2-delta-edge-1    = 4.e-3                                      
LEAP-2-delta-edge-2    = 4.e-3                                      
LEAP-2-delta-tri       = 4.e-3                                      
LEAP-2-delta           = 0.1                                 	 
LEAP-3-delta           = 0.1					 
domainEdges            = abc&cement  [ abc&cement / cement ] 	 
domainEdgeType         = straight                                  
obtainSolution         = solve [ solve / read  ] 		         
exportxvtr             = NO    [    E-Field   ] 			 
exportfield            = NO 					 
exportPlanes           = NO					 
globalHead             = 0					 
realalpha              =  0. 					 
imagalpha              = -1. 					 
realbeta               =  0. 					 
imagbeta               =  0. 					 
realgamma              =  0. 					 
imaggamma              =  0. 					 
scattering             = NO [ NO / planewave / fileName ]   
shift_Tri_onX          =  0.  [ in meters ]			 
shift_Tri_onY          =  0.  [ in meters ]			 
shift_Tri_onZ          =  0.  [ in meters ]			 
reuseFactors           = YES [ YES / NO ]                          
exportMortarInterfaces = NO [ YES / NO ]                           
ExportBufferOnly       = NO [ YES / NO ]
exportDomainWires      = NO [ YES / NO ]
exportDomainEdges      = NO [ YES / NO ]                           
exportDomainVertices   = NO [ YES / NO ]                           
exportReordering       = NO [ YES / NO ]                           
exportMatrices         = NO [ YES / NO / 1 ]                                       
femSurface_materials   = NO                                        
collectResults         = YES  [ YES / NO ] 		         
sol_directory          = ./Results              
path                   = /usr/local/bin
computezmatrix	       = direct [ direct / hybrid ]
groupperinterface      = 1 [ 1 / 2 / ... ]
modesize	           = 0.15
exportzmatrix          = NO [ YES / NO ]
ComputeFarField        = NO
FarFieldSecondOrder    = YES
LEAP1xU                = 2
n-if-all-sv-below-tol  = 10
"""
    with open(os.path.join(new_prj_dir, "parameters"), 'w') as f:
        f.write(total_parameters_content)
    
    # 4. 解析 .domain 确定 Block 数量
    domain_file = os.path.join(new_prj_dir, f"{array_project_name}.domain")
    with open(domain_file, 'r') as f:
        first_line = f.readline().strip()
        num_domains = int(first_line)
    
    # 5. 循环处理 Blocki
    total_nx, total_ny = args.nx + 2 * args.nair, args.ny + 2 * args.nair
    
    domain_blocks = {}
    with open(domain_file, 'r') as f:
        lines = f.readlines()
        for i in range(1, num_domains + 1):
            parts = lines[i].split()
            d_id = int(parts[0])
            b_id = int(parts[1])
            domain_blocks[d_id] = b_id

    for i in range(num_domains):
        ix = i % total_nx
        iy = i // total_nx
        
        block_id = domain_blocks[i]
        
        if block_id == 0:
            continue
        
        block_i_dir = os.path.join(new_prj_dir, f"Block{block_id}")
        if os.path.exists(block_i_dir):
            continue
            
        os.makedirs(block_i_dir, exist_ok=True)
        
        shutil.copy(block0_domain_path, block_i_dir)
        shutil.copy(os.path.join(block0_dir, "parameters"), block_i_dir)
        
        # 处理 .bc
        abc_id, cement_id = process_bc_file(
            os.path.join(block_i_dir, f"{block_file_base_name}_block{block_id}.bc")
        )
        
        side_boundaries = get_face_boundaries(block_id, ix, iy, total_nx, total_ny, abc_id, cement_id)
        generate_box_sld(
            block_i_dir,
            "topAir.sld",
            make_top_air_dims(dims),
            make_top_air_face_boundaries(side_boundaries),
        )
        generate_box_sld(
            block_i_dir,
            "substrate.sld",
            make_substrate_dims(dims),
            make_substrate_face_boundaries(side_boundaries),
        )
        
        # 生成 .grp
        with open(os.path.join(block_i_dir, f"{block_file_base_name}_block{block_id}.grp"), 'w') as f:
            with open(block0_grp_path, 'r') as f0:
                first_val = f0.readline().split()[0]
            f.write(f"{first_val} 2\nsubstrate.sld\ntopAir.sld\n")
            
        # 生成 .prop
        with open(os.path.join(block_i_dir, f"{block_file_base_name}_block{block_id}.prop"), 'w') as f:
            f.write("/usr/local/share/em_materials/\neps2.2\nfree_space\n")
            
        # 运行指令
        run_commands(block_i_dir, f"{block_file_base_name}_block{block_id}", args.precision)
