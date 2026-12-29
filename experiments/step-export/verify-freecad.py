"""用 FreeCAD 随包 Python 回读 STEP、配对 STL、盒体配合、阶梯圆槽和磁铁桩孔。"""

import argparse
import json
import math
import re
from bisect import bisect_left, bisect_right
from fractions import Fraction
from pathlib import Path

import FreeCAD
import Part


def separated_projection(first, second):
    # 用网格浮点坐标的精确分数复核，不设放行容差。任一投影严格分离即可排除穿插和接触。
    a, b = ([tuple(map(Fraction, p)) for p in face] for face in (first, second))
    for face, other in ((a, b), (b, a)):
        for x, y in ((0, 1), (1, 2), (2, 0)):
            for i, p in enumerate(face):
                q = face[i - 1]
                dx, dy = q[x] - p[x], q[y] - p[y]

                def side(r):
                    return dx * (r[y] - p[y]) - dy * (r[x] - p[x])

                own = side(face[i - 2])
                if all(own * side(r) < 0 for r in other):
                    return True
    return False


def signed_volume(mesh):
    # Mesh.Volume 不保留内腔符号，按有向四面体稳定求和。
    points, faces = mesh.Topology
    return math.fsum(points[a].dot(points[b].cross(points[c])) for a, b, c in faces) / 6


def read_mesh(file, *, paired=False):
    import Mesh

    mesh = Mesh.Mesh(str(file.resolve()))
    if not mesh.isSolid() or mesh.hasNonManifolds() or mesh.hasNonUniformOrientedFacets():
        raise ValueError(f"{file.name} 未闭合、非流形或面方向不一致")
    if mesh.hasSelfIntersections():
        pairs = {tuple(sorted(pair[:2])) for pair in mesh.getSelfIntersections()}
        if not pairs:
            raise ValueError(f"{file.name} 自交报警未提供面号")
        facets = mesh.Facets
        for a, b in sorted(pairs):
            if not separated_projection(facets[a].Points, facets[b].Points):
                raise ValueError(f"{file.name} 存在自交报警，请核对 {(a, b)} 号面")
            print(f"{file.name} 的 {(a, b)} 号面触发自交报警，已用严格分离的投影排除")
    if not paired and not signed_volume(mesh) > 0:
        raise ValueError(f"{file.name} 有向体积非正，请检查整体朝向")
    return mesh


def bounds_delta(a, b):
    xyz = ("XMin", "XMax", "YMin", "YMax", "ZMin", "ZMax")
    return max(abs(getattr(a, axis) - getattr(b, axis)) for axis in xyz)


def check_stl(file, shape):
    mesh = read_mesh(file, paired=True)
    shells = [(shell.BoundBox, shell.Volume) for shell in shape.Shells]
    count = mesh.countComponents()
    if count != len(shells):
        raise ValueError(f"{file.name} 的 STL 有 {count} 个独立壳体，STEP 有 {len(shells)} 个")
    volumes = []
    for part in mesh.getSeparateComponents() if count > 1 else [mesh]:
        # 导出顺序不固定，按六个边界坐标就近配对，每个壳体只能使用一次。
        box = part.BoundBox
        distance, i = min((bounds_delta(box, target), i) for i, (target, _) in enumerate(shells))
        _, expected = shells.pop(i)
        if not distance <= 0.003:
            raise ValueError(f"{file.name} 壳体位置或尺寸不符，偏差 {distance:.6f} mm，STL {box}")
        volume = signed_volume(part)
        if not expected or not abs(volume / expected - 1) <= 0.002:
            raise ValueError(f"{file.name} 壳体朝向或体积不符，STL {volume:.6f}、STEP {expected:.6f} mm³，{box}")
        volumes.append(volume)

    delta = bounds_delta(mesh.BoundBox, shape.BoundBox)
    error = abs(math.fsum(volumes) / shape.Volume - 1)
    report = f"{file.name} 共 {mesh.CountFacets} 面、{count} 个壳体，包围盒坐标最大差 {delta:.6f} mm，体积相对差 {error:.5%}"
    if not (delta <= 0.003 and error <= 0.002):
        raise ValueError(f"{report}，超出 0.003 mm 或 0.2% 的对照范围")
    print(report)


def vertical_hits(triangles, probes):
    # 按 X 排序让每个三角面只检查覆盖区间内的射线，结果仍按输入顺序返回。
    ordered = sorted((x, y, i) for i, (x, y) in enumerate(probes))
    xs = [x for x, _, _ in ordered]
    hits = [[] for _ in ordered]
    if not ordered:
        return hits
    for a, b, c in triangles:
        left = bisect_left(xs, min(a[0], b[0], c[0]))
        right = bisect_right(xs, max(a[0], b[0], c[0]))
        if left == right:
            continue
        bx, by = b[0] - a[0], b[1] - a[1]
        cx, cy = c[0] - a[0], c[1] - a[1]
        det = bx * cy - cx * by
        if det == 0:
            continue
        # FreeCAD 1.1.4 的射线可能命中远处薄三角的延长面。用重心坐标限定在面内。
        low, high = min(a[1], b[1], c[1]), max(a[1], b[1], c[1])
        for x, y, index in ordered[left:right]:
            if not low <= y <= high:
                continue
            dx, dy = x - a[0], y - a[1]
            u, v = (dx * cy - dy * cx) / det, (bx * dy - by * dx) / det
            if min(u, v, 1 - u - v) >= -1e-10:
                hits[index].append(a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]))
    return hits


def stepped_parts(file, params, files, paired):
    ids = {slot["groupId"] for slot in params["slots"]}
    groups = [g for g in params["groups"] if g["id"] in ids]
    if (not file.stem.endswith("_params") or params.get("enableSplitAssembly") is not True
            or len(groups) != len(ids) or {g["id"] for g in groups} != ids):
        raise ValueError(f"{file.name} 需要分组完整的阶梯分件及原名 _params.json")
    heights = {g["bottomHeight"] for g in groups}
    if not paired and (len(heights) != len(ids) or len(ids) < 2 or any(g.get("splitPartGroupId") for g in groups)):
        raise ValueError("同高或归并分件需要同时提供整件 STL 和同名参数，装配槽深度设为 0")

    # 先归并，再按最低、最高层排序。高度相同时保留参数中的分组顺序。
    keys = {key: key for key in ids}
    for group in groups:
        target = group.get("splitPartGroupId")
        if target in keys:
            source = keys[group["id"]]
            for key in keys:
                if keys[key] == source:
                    keys[key] = keys[target]
    units = {}
    for group in groups:
        units.setdefault(keys[group["id"]], []).append(group)
    base = file.stem.removesuffix("_params")
    parts = {}
    for unit in units.values():
        unit.sort(key=lambda g: g["bottomHeight"])
    for index, unit in enumerate(sorted(units.values(), key=lambda u: (u[0]["bottomHeight"], u[-1]["bottomHeight"])), 1):
        members = [g["id"] for g in unit]
        levels = {g["bottomHeight"] for g in unit}
        if any(min(levels) < h < max(levels) for h in heights - levels):
            raise ValueError(f"{file.name} 归并分件跳过中间高度，请重新分组")
        label = "_".join(re.sub("[^a-zA-Z0-9_-]+", "_", key) for key in members)
        parts[file.with_name(f"{base}_part_{index:02d}_{label}.stl")] = members
    unmatched = set(parts) ^ set(files)
    if unmatched:
        raise ValueError("分件不配套，请检查 " + "、".join(sorted(p.name for p in unmatched)))
    return parts


def check_spans(spans, label):
    if not spans:
        return None, None
    spans.sort()
    for (_, end), (start, _) in zip(spans, spans[1:]):
        gap = start - end
        if abs(gap) > 0.003:
            issue = "重叠" if gap < 0 else "留空"
            raise ValueError(f"{label}分件{issue} {abs(gap):.4f} mm")
    return spans[0][0], spans[-1][1]


def check_stepped_reference(file, meshes):
    whole = read_mesh(file)
    b = whole.BoundBox
    if max(b.XLength, b.YLength) > 260.003:
        raise ValueError(f"{file.name} 整件超出 260 mm 基准平台")
    volume = signed_volume(whole)
    delta = math.fsum(signed_volume(part) for part in meshes) - volume
    if abs(delta) > max(0.01, volume * 1e-6):
        raise ValueError(f"{file.name} 分件合计与整件体积差 {delta:.6f} mm³")

    bounds = FreeCAD.BoundBox()
    for part in meshes:
        bounds.add(part.BoundBox)
    if bounds_delta(bounds, b) > 0.003:
        raise ValueError(f"{file.name} 分件外轮廓的包围盒与整件不符")

    # 体积相同也可能局部错位。另扫槽外的底板、圆角和各高度带。
    probes = [(x + 0.137, y + 0.259)
              for x in range(math.floor(b.XMin), math.ceil(b.XMax), 2)
              for y in range(math.floor(b.YMin), math.ceil(b.YMax), 2)]

    def crossings(mesh):
        for xy, hits in zip(probes, vertical_hits((face.Points for face in mesh.Facets), probes)):
            levels = sorted({round(z, 5) for z in hits})
            if len(levels) % 2:
                raise ValueError(f"{file.name} 截面 {xy} 的出入面不成对，请复核边界")
            yield levels

    # 外伸的上层可能跨过下层凹槽，保留整件本身存在的空段。
    sections = [[] for _ in probes]
    for part in meshes:
        for row, levels in zip(sections, crossings(part)):
            row.extend(zip(levels[::2], levels[1::2]))
    for xy, spans, expected in zip(probes, sections, crossings(whole)):
        actual = []
        for low, high in sorted(spans):
            if actual and low < actual[-1] - 0.003:
                raise ValueError(f"{file.name} 截面 {xy} 分件重叠")
            if actual and low <= actual[-1] + 0.003:
                actual[-1] = max(actual[-1], high)
            else:
                actual.extend((low, high))
        if len(expected) != len(actual) or any(abs(a - b) > 0.003 for a, b in zip(expected, actual)):
            raise ValueError(f"{file.name} 截面 {xy} 与整件不符")
    print(f"{file.name} 对照整件，体积差 {delta:.6f} mm³，{len(probes)} 个截面测点通过")


def circle_slot_span(slots, axis):
    left = min(s[axis] - s["slotWidth"] / 2 for s in slots)
    right = max(s[axis] + s["slotWidth"] / 2 for s in slots)
    return (left + right) / 2, right - left


def check_stepped_slots(file, files=None, reference=None):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    params = snapshot["params"]
    slots = params["slots"]
    if (snapshot["mode"] != "stepped" or snapshot["version"] != 2 or not slots
            or params["baseHoleStructure"] != "none" or any(s["shape"] != "circle" for s in slots)):
        raise ValueError(f"{file.name} 需要现行无底孔圆槽阶梯样本")
    if params["footprintStyle"] == "rectangular" and params["traySizingMode"] == "fixed":
        cx, cy = params["trayWidth"] / 2, params["trayDepth"] / 2
    else:
        cx, _ = circle_slot_span(slots, "x")
        cy, _ = circle_slot_span(slots, "y")
    heights = {g["id"]: g["bottomHeight"] for g in params["groups"]}
    # 正中常是三角扇共顶点，稍偏离以免射线漏掉槽底。
    probes = [(s["x"] - cx + 0.073, s["y"] - cy + 0.113) for s in slots]
    if files is not None:
        # 偏心复测，避免定位柱中心恰好遮住缺失的槽底。
        probes += [(x + s["slotWidth"] / 4, y) for (x, y), s in zip(probes, slots)]
    if reference:
        other = json.loads(reference.with_suffix(".json").read_text(encoding="utf8"))
        if any(snapshot[key] != other[key] for key in ("mode", "version", "params")):
            raise ValueError(f"{file.name} 与整件的参数不一致，请从同一设计重新导出")
        if params["splitGrooveDepth"] != 0:
            raise ValueError("对照整件时请用装配槽深度为 0 的副本，避免将装配间隙误判为缺料")
    parts = stepped_parts(file, params, files, bool(reference)) if files is not None else {file: []}
    intersections = [[] for _ in probes]
    meshes = []
    for part, members in parts.items():
        mesh = read_mesh(part)
        bounds = mesh.BoundBox
        if (not reference and mesh.countComponents() != 1) or max(bounds.XLength, bounds.YLength) > 260.003:
            raise ValueError(f"{part.name} 网格断连或样本超出 260 mm 平台")
        if reference:
            meshes.append(mesh)
        for index, hits in enumerate(vertical_hits((face.Points for face in mesh.Facets), probes)):
            slot = slots[index % len(slots)]
            if reference and slot["groupId"] in members:
                floor = heights[slot["groupId"]] - params["holeDepth"]
                if floor > bounds.ZMin + 0.003 and (not hits or abs(max(hits) - floor) > 0.003):
                    raise ValueError(f"{part.name} 槽 {slot['id']} 的槽底归属不符")
            if hits:
                intersections[index].append((min(hits), max(hits)))
    for index, spans in enumerate(intersections):
        slot = slots[index % len(slots)]
        low, high = check_spans(spans, f"{file.name} 槽 {slot['id']} 下方")
        floor = heights[slot["groupId"]] - params["holeDepth"]
        for actual, expected in [(high, floor), (low, 0)]:
            if actual is None or not math.isclose(actual, expected, abs_tol=0.003):
                raise ValueError(f"{file.name} 槽 {slot['id']} 应命中 Z={expected}，实测 {actual}")
    if reference:
        check_stepped_reference(reference, meshes)
    print(f"{file.name} 共 {len(parts)} 件、{len(slots)} 个托盘槽位、{len(probes)} 个测点，开口、槽底与底面高度通过")


def post_holes(pattern, floor, x=0, y=0, rotation=0):
    angle = math.radians(rotation)
    c, s = math.cos(angle), math.sin(angle)
    for hole in pattern["holes"]:
        dx, dy = hole["offsetX"], hole["offsetY"]
        radius = hole.get("diameter", pattern["diameter"]) / 2
        yield (x + c * dx - s * dy, y + s * dx + c * dy, radius, floor - hole.get("depth", pattern["depth"]))


def check_storage_posts(file):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    params = snapshot["params"]
    match = re.search(r"_tray-step([1-9][0-9]*)_ssi([0-9]+)$", file.stem)
    if (snapshot["version"] != 2 or snapshot["mode"] != "storage-stepped" or not match
            or int(match[2]) != params["interfaceVersion"]):
        raise ValueError(f"{file.name} 需要原单件文件名及同名现行收纳参数")
    index = int(match[1]) - 1
    interface = params["interface"]
    if index >= interface["stepCount"] or params["trays"][index]["stepIndex"] != index:
        raise ValueError(f"{file.name} 与参数中的阶号不符")
    tray = params["trays"][index]
    if tray["baseHoleStructure"] != "magnet-post-hole" or not tray["slots"] or "magnetPostHoles" not in tray:
        raise ValueError(f"{file.name} 需要有槽且包含独立桩孔布局的收纳托盘")
    inset = 2 * (interface["rimThickness"] + interface["assemblyClearance"])
    width = interface["bodyWidth"] - inset
    depth = (interface["stepDepths"][index] if "stepDepths" in interface else interface["moduleDepth"]) - inset
    height = interface["trayThickness"]
    floor = height - tray["holeDepth"]
    layout = tray["magnetPostHoles"]
    holes = []
    for slot in tray["slots"]:
        pattern = layout["overridesByTargetId"].get(slot["id"], layout["defaultPattern"])
        holes.extend(post_holes(pattern, floor, slot["x"] - width / 2, slot["y"] - depth / 2, slot["rotation"]))
    report = check_post_mesh(file, width, depth, height, floor, holes)
    print(f"{file.name} 第 {index + 1} 阶，参数含 {len(tray['slots'])} 个托盘槽位、{report}")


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
    holes = list(post_holes(pattern, floor)) if pattern else []
    report = check_post_mesh(file, target["width"], target["depth"], floor + params["recessDepth"], floor, holes)
    print(f"{file.name} 转换底盘共 {report}")


def circle_area(radius):
    return radius ** 2 * 32 * math.sin(math.tau / 64)


def circle_samples(x, y, radius, rotation=0):
    start = math.radians(rotation)
    for i in range(64):
        angle = start + i * math.tau / 64
        yield x + radius * math.cos(angle), y + radius * math.sin(angle)


def box_lid(body):
    return body.with_name(body.stem.removesuffix("_body") + "_lid.stl")


def check_box_fit(file):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    box = snapshot["params"]["stackableBox"]
    if snapshot["version"] != 2 or snapshot["mode"] not in ("grid", "custom") or box["enabled"] is not True:
        raise ValueError(f"{file.name} 需要启用堆叠盒体的现行参数")
    width, depth, height = box["outerWidth"], box["outerDepth"], box["outerHeight"]
    gap, plate = box["xyFitClearance"], box["lidThickness"]
    if not (0.25 <= gap <= 0.6 and 2 <= plate <= 4):
        raise ValueError(f"{file.name} 配合间隙或盖板厚度超出设计范围")
    guide, tol = 4, 0.003
    seat = height - guide
    closed = height + gap + plate

    # 在四条直边的同一组 XY 点测上下表面。两道 45° 斜面间的竖向差等于单侧水平间隙。
    insets = (1, 2, 3, 5)
    probes = []
    for inset in insets:
        for sign in (-1, 1):
            probes.extend([(sign * (width / 2 - inset), 0.073), (0.113, sign * (depth / 2 - inset))])

    def profile(path, top):
        mesh = read_mesh(path)
        b = mesh.BoundBox
        actual = (b.XMin, b.XMax, b.YMin, b.YMax, b.ZMin, b.ZMax)
        expected = (-width / 2, width / 2, -depth / 2, depth / 2, 0, top)
        if not all(abs(a - e) <= tol for a, e in zip(actual, expected)):
            raise ValueError(f"{path.name} 盒体或盖子尺寸不符，期望 {expected}，实测 {actual}")
        hits = vertical_hits((face.Points for face in mesh.Facets), probes)
        if any(not ray for ray in hits):
            raise ValueError(f"{path.name} 导向斜面或承重座缺失")
        return [(min(ray), max(ray)) for ray in hits]

    body = profile(file, height)
    lid = profile(box_lid(file), guide + gap + plate)
    gaps = []
    for i, ((bottom, rim), (base, cap)) in enumerate(zip(body, lid)):
        # 打印时盖板朝下，装配时翻转。最后四点位于水平承重面，盖子和上层盒底均应落座。
        inset = insets[i // 4]
        actual = closed - cap - rim
        stacked = seat + bottom - rim
        target = gap if inset < guide else 0
        if (abs(base) > tol or abs(rim - max(seat, height - inset)) > tol
                or abs(actual - target) > tol or abs(stacked - target) > tol):
            raise ValueError(f"{file.name} 在 {probes[i]} 处配合不符，目标 {target} mm，合盖 {actual}，堆叠 {stacked}")
        if target:
            gaps.extend((actual, stacked))
    print(f"{file.name} 承重座 {seat:.3f} mm，闭合外高 {closed:.3f} mm，合盖及堆叠间隙 {min(gaps):.5f}–{max(gaps):.5f} mm")


def check_custom_posts(file):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    p = snapshot["params"]
    if (snapshot["version"] != 2 or snapshot["mode"] != "custom" or p["footprintStyle"] != "rectangular"
            or p["traySizingMode"] not in ("fixed", "auto") or p["stackableBox"]["enabled"]
            or p.get("bottomHollowing", {}).get("enabled") or p["baseHoleStructure"] != "magnet-post-hole"
            or not p.get("magnetPostHoles") or p["magnetPostHoles"]["schemaVersion"] != 1
            or not p["slots"] or any(s["shape"] != "circle" or not s.get("slotWidth") for s in p["slots"])):
        raise ValueError(f"{file.name} 需要自定义矩形底板圆槽整件及同名现行桩孔参数，不含堆叠盒和镂空。旧文件请重建")

    def axis_size(axis, field):
        if p["traySizingMode"] == "fixed":
            return p[field] / 2, p[field]
        center, span = circle_slot_span(p["slots"], axis)
        margin = p["boundarySpacing"] if p["boundarySpacingIndependent"] else p["spacing"]
        # 自动外形先按 0.1 mm 取整再加斜角，槽位原点仍取未舍入的外接框中心。
        return center, math.floor((span + 2 * margin) * 10 + 0.5) / 10 + 2 * p["sideBevelWidth"]

    cx, width = axis_size("x", "trayWidth")
    cy, depth = axis_size("y", "trayDepth")
    floor, layout = p["baseThickness"], p["magnetPostHoles"]
    slots, holes = [], []
    for slot in p["slots"]:
        x, y, rotation = slot["x"] - cx, slot["y"] - cy, slot["rotation"]
        radius = slot["slotWidth"] / 2
        slots.append((slot["id"], circle_samples(x, y, radius, rotation), circle_area(radius)))
        pattern = layout["overridesByTargetId"].get(slot["id"], layout["defaultPattern"])
        holes.extend(post_holes(pattern, floor, x, y, rotation))
    report = check_post_mesh(file, width, depth, floor + p["holeDepth"], floor, holes, slots)
    print(f"{file.name} 共 {len(slots)} 个托盘槽位、{report}")


def check_grid_posts(file):
    snapshot = json.loads(file.with_suffix(".json").read_text(encoding="utf8"))
    p = snapshot["params"]
    if (snapshot["version"] != 2 or snapshot["mode"] != "grid" or p["basePlateOnly"] or p["halfCircleSlots"]
            or p["stackableBox"]["enabled"] or p["baseHoleStructure"] not in ("none", "magnet-post-hole")):
        raise ValueError(f"{file.name} 需要完整网格托盘与同名现行参数，仅支持无孔或磁铁桩孔")
    sx, sy = (p["spacingX"], p["spacingY"]) if p["spacingIndependent"] else (p["spacing"], p["spacing"])
    mx, my = (p["boundarySpacing"],) * 2 if p["boundarySpacingIndependent"] else (sx, sy)
    if p["slotShape"] == "circle":
        w = d = p["slotDiameter"]
        pitch_x, pitch_y = w + sx, d + sy
    elif p["slotShape"] == "rectangle":
        w, d = p["slotWidth"], p["slotHeight"]
        pitch_x, pitch_y = p["slotBaseWidth"] + sx, p["slotBaseHeight"] + sy
    else:
        raise ValueError(f"{file.name} 不支持该网格槽形")
    if pitch_x <= w or pitch_y <= d:
        raise ValueError(f"{file.name} 仅支持横纵方向均有隔墙的独立槽")
    columns, rows = p["columns"], p["rows"]
    if not all(type(n) is int and 1 <= n <= 30 for n in (columns, rows)):
        raise ValueError(f"{file.name} 网格行列数无效")
    width = w + (columns - 1) * pitch_x + 2 * (mx + p["sideBevelWidth"])
    depth = d + (rows - 1) * pitch_y + 2 * (my + p["sideBevelWidth"])
    floor = p["baseThickness"]
    has_posts = p["baseHoleStructure"] == "magnet-post-hole"
    if has_posts and not p.get("magnetPostHoles"):
        raise ValueError(f"{file.name} 需要已记录的磁铁桩孔布局")
    slots, holes = [], []
    for row in range(rows):
        y = (row - (rows - 1) / 2) * pitch_y
        for col in range(columns):
            x = (col - (columns - 1) / 2) * pitch_x
            key = f"grid-{row}-{col}"
            samples = (circle_samples(x, y, w / 2) if p["slotShape"] == "circle" else
                       [(x + i * w / 2, y + j * d / 2) for i in (-1, 1) for j in (-1, 1)])
            slots.append((key, samples, circle_area(w / 2) if p["slotShape"] == "circle" else w * d))
            if has_posts:
                layout = p["magnetPostHoles"]
                pattern = layout["overridesByTargetId"].get(key, layout["defaultPattern"])
                holes.extend(post_holes(pattern, floor, x, y))
    report = check_post_mesh(file, width, depth, floor + p["holeDepth"], floor, holes, slots)
    print(f"{file.name} {rows} 行 × {columns} 列，共 {len(slots)} 个托盘槽位、{report}")


def check_post_mesh(file, width, depth, height, floor, holes, slots=()):
    mesh = read_mesh(file)
    box = mesh.BoundBox
    tol = 0.003
    actual = (box.XMin, box.XMax, box.YMin, box.YMax, box.ZMin, box.ZMax)
    expected = (-width / 2, width / 2, -depth / 2, depth / 2, 0, height)
    if mesh.countComponents() != 1 or not all(abs(a - b) <= tol for a, b in zip(actual, expected)):
        raise ValueError(f"{file.name} 网格断连或轮廓尺寸不符，期望 {expected}，实测 {actual}")

    # 这些样件在槽底以下只有桩孔底面，面积可发现多切孔和休眠布局误启用。
    floors = [face for face in mesh.Facets if face.Normal.z > 0.99999]
    if not any(abs(face.Points[0][2] - floor) <= tol for face in floors):
        raise ValueError(f"{file.name} 未找到 Z={floor} mm 的槽底")
    area = math.fsum(face.Area for face in floors if tol < face.Points[0][2] < floor - tol)
    expected_area = math.fsum(circle_area(radius) for _, _, radius, _ in holes)
    if not math.isclose(area, expected_area, rel_tol=0.003, abs_tol=0.003):
        raise ValueError(f"{file.name} 孔底总面积应为 {expected_area:.5f} mm²，实测 {area:.5f} mm²")

    points = sorted((p.x, p.y, p.z) for p in mesh.Topology[0])
    xs = [p[0] for p in points]

    def check_outline(label, samples, top, bottom):
        worst = 0
        for x, y in samples:
            nearby = points[bisect_left(xs, x - tol):bisect_right(xs, x + tol)]
            for z in (top, bottom):
                delta = min((math.dist((x, y, z), p) for p in nearby), default=math.inf)
                if not delta <= tol:
                    raise ValueError(f"{file.name} {label} 在 Z={z} mm 的轮廓不完整或偏移超差")
                worst = max(worst, delta)
        return worst

    worst = 0
    for key, samples, _ in slots:
        worst = max(worst, check_outline(key, samples, height, floor))
    if slots:
        # 逐槽核对不会发现旧网格里多出的无孔槽。补回孔口后应与所有槽的截面积一致。
        expected_floor = math.fsum(size for _, _, size in slots)
        actual_floor = area + math.fsum(face.Area for face in floors if abs(face.Points[0][2] - floor) <= tol)
        if not math.isclose(actual_floor, expected_floor, rel_tol=0.003, abs_tol=0.003):
            raise ValueError(f"{file.name} 含孔口的槽底总面积应为 {expected_floor:.5f} mm²，实测 {actual_floor:.5f} mm²")
    probes = [(x + 0.073, y + 0.113) for x, y, _, _ in holes]
    intersections = vertical_hits((face.Points for face in mesh.Facets), probes)
    for index, (x, y, radius, bottom) in enumerate(holes, 1):
        actual = max(intersections[index - 1], default=None)
        if actual is None or not math.isclose(actual, bottom, abs_tol=tol):
            raise ValueError(f"{file.name} 磁铁桩孔 {index} 堵塞或孔底高度不符，应为 {bottom} mm，实测 {actual}")
        worst = max(worst, check_outline(f"磁铁桩孔 {index} 圆周", circle_samples(x, y, radius), floor, bottom))
    return f"{len(holes)} 个磁铁桩孔，孔底总面积 {area:.5f} mm²，采样位置最大偏差 {worst:.6f} mm"


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("folder", type=Path, help="导出文件所在目录")
options = parser.add_mutually_exclusive_group()
options.add_argument("--paired-stl", action="store_true", help="要求 STEP 和 STL 一一同名，并对照几何")
options.add_argument("--box-fit", action="store_true", help="回读盒体、盖子与现行参数，核对承重座和配合间隙")
options.add_argument("--stepped-slots", action="store_true", help="回读无底孔的阶梯圆槽样本及同名现行参数")
options.add_argument("--stepped-split", action="store_true", help="按原坐标回读一套阶梯圆槽分件，核对槽底和接缝")
options.add_argument("--conversion-posts", action="store_true", help="回读转换底盘与同名现行参数，核对磁铁桩孔")
options.add_argument("--storage-posts", action="store_true", help="回读收纳单件托盘与同名现行参数，核对磁铁桩孔")
options.add_argument("--grid-posts", action="store_true", help="回读独立网格槽与同名现行参数，核对槽口和磁铁桩孔")
options.add_argument("--custom-posts", action="store_true", help="回读自定义矩形底板圆槽与同名现行参数，核对槽口和磁铁桩孔")
args = parser.parse_args()
with_params = args.stepped_slots or args.conversion_posts or args.storage_posts or args.grid_posts or args.custom_posts or args.box_fit
extension = "stl" if with_params or args.stepped_split else "step"
files = sorted(args.folder.glob(f"*.{extension}"))
if not files:
    parser.error(f"目录中没有 {extension.upper()} 文件")
if args.box_fit:
    bodies = [file for file in files if file.stem.endswith("_body")]
    unmatched = set(files) ^ (set(bodies) | {box_lid(file) for file in bodies})
    if unmatched:
        parser.error("请按 _body.stl 和 _lid.stl 成套提供文件，检查 " + "、".join(sorted(p.name for p in unmatched)))
    files = bodies
if args.paired_stl or with_params:
    other = "json" if with_params else "stl"
    unmatched = {p.stem for p in files} ^ {p.stem for p in args.folder.glob(f"*.{other}")}
    if unmatched:
        parser.error("缺少同名配对文件：" + "、".join(sorted(unmatched)))
print("FreeCAD", ".".join(FreeCAD.Version()[:3]), args.folder.resolve(), flush=True)
if args.stepped_split:
    snapshots = list(args.folder.glob("*.json"))
    split = [f for f in snapshots if f.stem.endswith("_params")]
    if len(split) != 1 or len(snapshots) > 2:
        parser.error("请提供一套阶梯分件及原名 _params.json，可另放同参数整件和同名 JSON")
    reference = None
    if len(snapshots) == 2:
        snapshots.remove(split[0])
        reference = snapshots[0].with_suffix(".stl")
        if reference not in files:
            parser.error(f"缺少配对整件 {reference.name}")
        files.remove(reference)
    check_stepped_slots(split[0], files, reference)
    raise SystemExit(0)

for file in files:
    if args.box_fit:
        check_box_fit(file)
        continue
    if args.custom_posts:
        check_custom_posts(file)
        continue
    if args.grid_posts:
        check_grid_posts(file)
        continue
    if args.storage_posts:
        check_storage_posts(file)
        continue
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
