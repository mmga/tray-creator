"""用 FreeCAD 随包 Python 回读 STEP、配对 STL、阶梯圆槽或转换底盘样本。"""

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


def check_conversion_posts(file):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    params = snapshot["params"]
    if (snapshot["version"] != 2 or snapshot["mode"] != "base-converter"
            or params["generationKind"] != "conversion"):
        raise ValueError(f"{file.name} 需要现行转换底盘参数")
    target = params["geometrySnapshot"]["target"]
    floor = params["floorThickness"]
    layout = params.get("magnetPostHoles") if params.get("magnetPostHolesEnabled") else None
    pattern = layout["overridesByTargetId"].get("conversion", layout["defaultPattern"]) if layout else None
    holes = [
        (hole["offsetX"], hole["offsetY"], hole.get("diameter", pattern["diameter"]) / 2,
         floor - hole.get("depth", pattern["depth"]))
        for hole in pattern["holes"]
    ] if pattern else []
    mesh = read_mesh(file)
    box = mesh.BoundBox
    tol = 0.003
    actual = (box.XMin, box.XMax, box.YMin, box.YMax, box.ZMin, box.ZMax)
    w, d = target["width"] / 2, target["depth"] / 2
    expected = (-w, w, -d, d, 0, floor + params["recessDepth"])
    if mesh.countComponents() != 1 or not all(abs(a - b) <= tol for a, b in zip(actual, expected)):
        raise ValueError(f"{file.name} 网格断连或轮廓尺寸不符，期望 {expected}，实测 {actual}")

    # 实心转换板在槽底以下只有桩孔底面，面积可发现多切孔和休眠布局误启用。
    floors = [face for face in mesh.Facets if face.Normal.z > 0.99999]
    if not any(abs(face.Points[0][2] - floor) <= tol for face in floors):
        raise ValueError(f"{file.name} 未找到 Z={floor} mm 的槽底")
    area = math.fsum(face.Area for face in floors if tol < face.Points[0][2] < floor - tol)
    expected_area = math.fsum(radius**2 for _, _, radius, _ in holes) * 32 * math.sin(math.tau / 64)
    if not math.isclose(area, expected_area, rel_tol=0.003, abs_tol=0.003):
        raise ValueError(f"{file.name} 孔底总面积应为 {expected_area:.5f} mm²，实测 {area:.5f} mm²")

    points = mesh.Topology[0]
    worst = 0
    for index, (x, y, radius, bottom) in enumerate(holes, 1):
        hits = mesh.nearestFacetOnRay((x + 0.073, y + 0.113, box.ZMax + 1), (0, 0, -1))
        if not hits or not math.isclose(next(iter(hits.values()))[2], bottom, abs_tol=tol):
            raise ValueError(f"{file.name} 孔 {index} 堵塞或孔底高度不符，应为 {bottom} mm")
        for z in (floor, bottom):
            ring = [(p.x, p.y, p.z) for p in points if abs(p.z - z) <= tol
                    and abs(math.hypot(p.x - x, p.y - y) - radius) <= tol]
            # 独立定位圆柱的 64 个采样点，允许三角剖分在弦上增加接缝点。
            for i in range(64):
                angle = i * math.tau / 64
                sample = (x + radius * math.cos(angle), y + radius * math.sin(angle), z)
                delta = min((math.dist(sample, p) for p in ring), default=math.inf)
                if not delta <= tol:
                    raise ValueError(f"{file.name} 孔 {index} 在 Z={z} mm 的圆周不完整或偏移超差")
                worst = max(worst, delta)
    print(f"{file.name} 共 {len(holes)} 孔，孔底总面积 {area:.5f} mm²，圆周采样位置最大偏差 {worst:.6f} mm")


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("folder", type=Path, help="导出文件所在目录")
options = parser.add_mutually_exclusive_group()
options.add_argument("--paired-stl", action="store_true", help="要求 STEP 和 STL 一一同名，并对照几何")
options.add_argument("--stepped-slots", action="store_true", help="回读无底孔的阶梯圆槽样本及同名现行参数")
options.add_argument("--conversion-posts", action="store_true", help="回读转换底盘与同名现行参数，核对磁铁桩孔")
args = parser.parse_args()
with_params = args.stepped_slots or args.conversion_posts
extension = "stl" if with_params else "step"
files = sorted(args.folder.glob(f"*.{extension}"))
if not files:
    parser.error(f"目录中没有 {extension.upper()} 文件")
if args.paired_stl or with_params:
    other = "json" if with_params else "stl"
    unmatched = {p.stem for p in files} ^ {p.stem for p in args.folder.glob(f"*.{other}")}
    if unmatched:
        parser.error("缺少同名配对文件：" + "、".join(sorted(unmatched)))
print("FreeCAD", ".".join(FreeCAD.Version()[:3]), args.folder.resolve(), flush=True)

for file in files:
    if args.conversion_posts:
        check_conversion_posts(file)
        continue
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
