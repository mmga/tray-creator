"""用 FreeCAD 随包 Python 回读 STEP，可选核对同一批次的 STL。"""

import argparse
import math
from pathlib import Path

import FreeCAD
import Part


def check_stl(file, shape):
    import Mesh

    mesh = Mesh.Mesh(str(file.resolve()))
    if not mesh.isSolid() or mesh.hasNonManifolds() or mesh.hasNonUniformOrientedFacets():
        raise ValueError(f"{file.name} 未闭合、非流形或面方向不一致")
    if mesh.hasSelfIntersections():
        raise ValueError(f"{file.name} 存在自交报警，请核对 {mesh.getSelfIntersections()[0][:2]} 号面")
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


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("folder", type=Path, help="导出文件所在目录")
parser.add_argument("--paired-stl", action="store_true", help="要求 STEP 和 STL 一一同名，并对照几何")
args = parser.parse_args()
files = sorted(args.folder.glob("*.step"))
if not files:
    parser.error("目录中没有 STEP 文件")
if args.paired_stl:
    unmatched = {p.stem for p in files} ^ {p.stem for p in args.folder.glob("*.stl")}
    if unmatched:
        parser.error("缺少同名配对文件：" + "、".join(sorted(unmatched)))
print("FreeCAD", ".".join(FreeCAD.Version()[:3]))

for file in files:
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
