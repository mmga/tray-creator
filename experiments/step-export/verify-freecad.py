"""用 FreeCAD 随包 Python 回读 STEP、配对 STL 或阶梯圆槽样本。"""

import argparse
import json
import math
from pathlib import Path

import FreeCAD
import Part


def read_mesh(file):
    import Mesh

    mesh = Mesh.Mesh(str(file.resolve()))
    if not mesh.isSolid() or mesh.hasNonManifolds() or mesh.hasNonUniformOrientedFacets():
        raise ValueError(f"{file.name} 未闭合、非流形或面方向不一致")
    if mesh.hasSelfIntersections():
        raise ValueError(f"{file.name} 存在自交报警，请核对 {mesh.getSelfIntersections()[0][:2]} 号面")
    return mesh


def check_stl(file, shape):
    mesh = read_mesh(file)
    xyz = ("XMin", "XMax", "YMin", "YMax", "ZMin", "ZMax")
    stl_box, step_box = mesh.BoundBox, shape.BoundBox
    delta = max(abs(getattr(stl_box, axis) - getattr(step_box, axis)) for axis in xyz)
    # Mesh.Volume 对大网格的面顺序敏感，按有向四面体稳定求和，保留内腔的负贡献。
    points, faces = mesh.Topology
    volume = math.fsum(points[a].dot(points[b].cross(points[c])) for a, b, c in faces) / 6
    error = abs(volume / shape.Volume - 1)
    report = f"{file.name} 共 {len(faces)} 面，包围盒坐标最大差 {delta:.6f} mm，体积相对差 {error:.5%}"
    if not (delta <= 0.003 and error <= 0.002):
        raise ValueError(f"{report}，超出 0.003 mm 或 0.2% 的对照范围")
    print(report)


def check_stepped_slots(file):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    params = snapshot["params"]
    slots = params["slots"]
    if (snapshot["mode"] != "stepped" or snapshot["version"] != 2 or not slots
            or params["baseHoleStructure"] != "none" or any(s["shape"] != "circle" for s in slots)):
        raise ValueError(f"{file.name} 需要现行无底孔圆槽阶梯样本")
    mesh = read_mesh(file)
    bounds = mesh.BoundBox
    if mesh.countComponents() != 1 or max(bounds.XLength, bounds.YLength) > 260.003:
        raise ValueError(f"{file.name} 网格断连或样本超出 260 mm 平台")
    if params["footprintStyle"] == "rectangular" and params["traySizingMode"] == "fixed":
        cx, cy = params["trayWidth"] / 2, params["trayDepth"] / 2
    else:
        def center(axis):
            left = min(s[axis] - s["slotWidth"] / 2 for s in slots)
            right = max(s[axis] + s["slotWidth"] / 2 for s in slots)
            return (left + right) / 2
        cx, cy = center("x"), center("y")
    heights = {g["id"]: g["bottomHeight"] for g in params["groups"]}
    for slot in slots:
        floor = heights[slot["groupId"]] - params["holeDepth"]
        # 正中常是三角扇共顶点，稍偏离以免射线漏掉槽底。
        x, y = slot["x"] - cx + 0.073, slot["y"] - cy + 0.113
        for start, direction, expected in [(bounds.ZMax + 1, -1, floor), (bounds.ZMin - 1, 1, 0)]:
            hits = mesh.nearestFacetOnRay((x, y, start), (0, 0, direction))
            actual = next(iter(hits.values()))[2] if hits else None
            if actual is None or not math.isclose(actual, expected, abs_tol=0.003):
                raise ValueError(f"{file.name} 槽 {slot['id']} 应命中 Z={expected}，实测 {actual}")
    print(f"{file.name} 共 {len(slots)} 个槽，开口、槽底与底面高度通过")


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("folder", type=Path, help="导出文件所在目录")
options = parser.add_mutually_exclusive_group()
options.add_argument("--paired-stl", action="store_true", help="要求 STEP 和 STL 一一同名，并对照几何")
options.add_argument("--stepped-slots", action="store_true", help="回读无底孔的阶梯圆槽样本及同名现行参数")
args = parser.parse_args()
extension = "stl" if args.stepped_slots else "step"
files = sorted(args.folder.glob(f"*.{extension}"))
if not files:
    parser.error(f"目录中没有 {extension.upper()} 文件")
if args.paired_stl or args.stepped_slots:
    other = "json" if args.stepped_slots else "stl"
    unmatched = {p.stem for p in files} ^ {p.stem for p in args.folder.glob(f"*.{other}")}
    if unmatched:
        parser.error("缺少同名配对文件：" + "、".join(sorted(unmatched)))
print("FreeCAD", ".".join(FreeCAD.Version()[:3]), args.folder.resolve(), flush=True)

for file in files:
    if args.stepped_slots:
        check_stepped_slots(file)
        continue
    shape = Part.read(str(file.resolve()))
    bounds = shape.BoundBox
    size = bounds.XLength, bounds.YLength, bounds.ZLength
    if not (shape.isValid() and shape.Solids and all(math.isfinite(v) and v > 0 for v in (*size, shape.Volume))):
        raise ValueError(f"{file.name} 的实体、尺寸或体积无效")
    # 削去底部薄层，检查读取结果可作为后续 CAD 布尔操作的输入。
    origin = FreeCAD.Vector(bounds.XMin - 1, bounds.YMin - 1, bounds.ZMin - 1)
    trimmed = shape.cut(Part.makeBox(size[0] + 2, size[1] + 2, 1.1, origin))
    if not (trimmed.isValid() and 0 < trimmed.Volume < shape.Volume):
        raise ValueError(f"{file.name} 回读后布尔切削失败")
    print(f"{file.name}: {len(shape.Solids)} 个实体，{size} mm，布尔切削通过")
    if args.paired_stl:
        check_stl(file.with_suffix(".stl"), shape)
