# マリン（Tripo で作った色なしの全身モデル）に、色・骨・重みを付けて、オフィスの分身用の GLB にする
#
# 使い方（Blender 5.2）：
#   blender -b --python tools/rig_marin.py -- 元のモデル.glb web/marin.glb
#
# - 元のモデルは高さ 1 にそろえてある（足の裏 z=0、正面は Blender の -Y）。位置の数値は、この大きさで測ったもの
# - 色：水着・髪の範囲を、正面・背面・横から見た輪郭（下の多角形）で決め、目・眉・唇を描く。細かい元の形に色を付けてから、
#   軽くした形のテクスチャ（1024px）に焼き込む
# - 骨：レン（web/ren.glb）と同じ名前・つながりの15本。股関節が床から 0.93m（オフィスの脚の長さ）になるように拡大する
# - 骨の向きはすべて上向き・ひねりなしにして、glTF の関節の回転を無しにする（web/office-ren.js が回転をそのまま付ける）
import bpy, bmesh, sys, math
from collections import deque
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = args[0], args[1]
TMP_IMAGE = OUT[:-4] + '-color.png'
SCALE = 0.93 / 0.525          # 股関節（高さ 0.525）を 0.93m に
TARGET_FACES = 30000          # 軽くした形の三角形の数
TEX = 1024


def srgb(h):
    """'#rrggbb' → Blender の色（リニア）"""
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(int(h[1:3], 16)), ch(int(h[3:5], 16)), ch(int(h[5:7], 16)), 1.0)


SKIN, HAIR, SUIT = srgb('#f2c9a9'), srgb('#5b3a29'), srgb('#2f7fd8')
EYE_WHITE, IRIS, PUPIL, LASH = srgb('#f6f1ec'), srgb('#4b3427'), srgb('#1c1310'), srgb('#2a1c17')
BROW, LIPS, LIP_LINE = srgb('#6b4936'), srgb('#d6837d'), srgb('#a65c57')

# ---- 輪郭（高さ 1 の大きさでの x, z）。正面の図は x が右、背面の図は左右が逆 ----
FACE = [(0.004, 0.9624), (0.018, 0.96), (0.03, 0.95), (0.038, 0.938), (0.041, 0.92), (0.041, 0.892), (0.035, 0.874),
        (0.022, 0.865), (0.0, 0.862), (-0.022, 0.866), (-0.033, 0.876), (-0.0384, 0.892), (-0.039, 0.916),
        (-0.035, 0.93), (-0.026, 0.944), (-0.012, 0.955)]
CUP_L = [(-0.0456, 0.817), (-0.041, 0.816), (-0.0376, 0.785), (-0.03, 0.769), (-0.02, 0.751), (-0.011, 0.731),
         (-0.0056, 0.7174), (-0.01, 0.714), (-0.03, 0.707), (-0.06, 0.7026), (-0.0745, 0.7006), (-0.0815, 0.713),
         (-0.086, 0.735), (-0.082, 0.758), (-0.0695, 0.7814), (-0.053, 0.803)]
CUP_R = [(0.033, 0.821), (0.038, 0.819), (0.05, 0.797), (0.068, 0.775), (0.078, 0.753), (0.0805, 0.731), (0.0765, 0.711),
         (0.0715, 0.7026), (0.04, 0.706), (0.014, 0.712), (-0.002, 0.7154), (0.004, 0.731), (0.016, 0.755), (0.028, 0.777),
         (0.035, 0.801)]
# (z, y) 横から見たカップの後ろの端。体が少しひねっているので左右で違う
CUP_SIDE = {1: [(0.711, -0.004), (0.723, -0.005), (0.735, -0.01), (0.755, -0.02), (0.775, -0.025), (0.795, -0.024)],
            -1: [(0.707, 0.002), (0.719, -0.001), (0.735, -0.004), (0.751, -0.007), (0.769, -0.01), (0.787, -0.008)]}
BOTTOM_FRONT = [(-0.106, 0.579), (-0.0889, 0.5755), (-0.045, 0.5665), (0.0, 0.562), (0.045, 0.566), (0.0844, 0.5735),
                (0.106, 0.579), (0.106, 0.5705), (0.0844, 0.5728), (0.0644, 0.5617), (0.0467, 0.5461), (0.0333, 0.5306),
                (0.0244, 0.5106), (0.0111, 0.4872), (0.0, 0.4834), (-0.0111, 0.4861), (-0.02, 0.4972), (-0.0333, 0.5194),
                (-0.0489, 0.5417), (-0.0667, 0.5594), (-0.0889, 0.575), (-0.106, 0.5705)]
BOTTOM_BACK = [(-0.106, 0.5795), (0.106, 0.5795), (0.106, 0.5705), (0.0867, 0.5735), (0.06, 0.5528), (0.0378, 0.5372),
               (0.0244, 0.5194), (0.0156, 0.5017), (0.0089, 0.4861), (0.0, 0.4828), (-0.0089, 0.4861), (-0.0156, 0.5039),
               (-0.0222, 0.5239), (-0.0378, 0.5394), (-0.06, 0.5528), (-0.0867, 0.5728), (-0.106, 0.5705)]
HAIR_BACK = [(0.0639, 0.91), (-0.0639, 0.91), (-0.0611, 0.8267), (-0.0567, 0.7656), (-0.05, 0.7267), (-0.0389, 0.6878),
             (-0.0222, 0.6572), (0.0056, 0.6533), (0.0333, 0.6572), (0.0433, 0.6878), (0.0544, 0.7322), (0.0611, 0.7989)]
EYES = [(-0.024, 0.922), (0.023, 0.922)]
MOUTH = (0.0, 0.8826)

# ---- 骨の位置（高さ 1 の大きさ。x は右が +、y は前が -） ----
JOINTS = {
    'Hips': (0, 0.005, 0.525), 'Spine': (0, 0.01, 0.58), 'Head': (0, 0.03, 0.855),
    'ArmL': (-0.085, 0.035, 0.782), 'ElbowL': (-0.091, 0.062, 0.632), 'HandL': (-0.127, 0.058, 0.495),
    'ThighL': (-0.055, 0.0, 0.525), 'KneeL': (-0.039, -0.015, 0.27), 'FootL': (-0.025, -0.008, 0.045),
}
for name in list(JOINTS):
    if name.endswith('L'):
        x, y, z = JOINTS[name]
        JOINTS[name[:-1] + 'R'] = (-x, y, z)
PARENT = {'Spine': 'Hips', 'Head': 'Spine', 'ArmL': 'Spine', 'ElbowL': 'ArmL', 'HandL': 'ElbowL', 'ThighL': 'Hips',
          'KneeL': 'ThighL', 'FootL': 'KneeL', 'ArmR': 'Spine', 'ElbowR': 'ArmR', 'HandR': 'ElbowR', 'ThighR': 'Hips',
          'KneeR': 'ThighR', 'FootR': 'KneeR'}
# 重みを付ける時だけ使う、骨の先（手足の先・頭のてっぺん）
TIPS = {'Hips': (0, 0.008, 0.575), 'Spine': (0, 0.03, 0.85), 'Head': (0, 0.01, 1.0), 'HandL': (-0.12, 0.048, 0.4),
        'FootL': (-0.03, -0.085, 0.01), 'HandR': (0.12, 0.048, 0.4), 'FootR': (0.03, -0.085, 0.01)}


def inside(poly, x, z):
    hit = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, zi = poly[i]; xj, zj = poly[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            hit = not hit
        j = i
    return hit


def cup_side_y(z, x):
    pts = CUP_SIDE[1 if x > 0 else -1]
    if z <= pts[0][0]: return pts[0][1]
    for (z0, y0), (z1, y1) in zip(pts, pts[1:]):
        if z <= z1: return y0 + (y1 - y0) * (z - z0) / (z1 - z0)
    return pts[-1][1]


def face_color(x, z):
    """顔の中（肌）に、目・まつ毛・眉・唇を描く"""
    for ex, ez in EYES:
        sx = 1 if ex > 0 else -1
        dx, dz = x - ex, z - ez
        hw, hh = 0.0096, 0.0035
        if abs(dx) < hw:
            k = 1 - (dx / hw) ** 2
            top, bot = hh * k, -0.8 * hh * k
            if bot <= dz <= top:
                r = math.hypot(dx, dz + 0.0003)
                return PUPIL if r < 0.0018 else IRIS if r < 0.0041 else EYE_WHITE
            if top < dz <= top + 0.0012:
                return LASH
        o = dx * sx - hw * 0.85                     # 目尻のはね
        if 0 < o < 0.0028 and 0 <= dz - 0.0004 - o * 0.45 < 0.001:
            return LASH
        t = dx / 0.0105                             # 眉
        if abs(t) < 1:
            mid = 0.9312 + 0.0012 * (1 - t * t) - 0.0005 * t * sx
            if abs(z - mid) < 0.0011 * (1 - 0.5 * abs(t)):
                return BROW
    t = (x - MOUTH[0]) / 0.0095                     # 唇
    if abs(t) < 1:
        dz = z - MOUTH[1]
        if abs(dz) < 0.00045 * (1 - t * t) + 0.0001:
            return LIP_LINE
        if -0.0034 * (1 - t * t) ** 0.8 <= dz <= 0.0026 * (1 - t * t) ** 0.7:
            return LIPS
    return SKIN


def is_face(x, y, z, ny):
    return y < 0.0 and ny < 0.3 and 0.855 < z < 0.968 and inside(FACE, x, z)


def is_neck(x, y, z):
    # 首は幅 ±0.027。前の面（y<0.015）だけは鎖骨の上まで少し広く取る
    return 0.77 < z < 0.875 and ((abs(x) < 0.027 and y < 0.05) or (abs(x) < 0.04 and y < 0.015))


def is_hair(x, y, z, ny):
    if is_face(x, y, z, ny) or is_neck(x, y, z):
        return False
    if z > 0.86:
        return True
    if z > 0.828 and 0.037 <= abs(x) <= 0.07 and y < 0.06:
        return True                                 # 顔の横から肩の上へ下りる毛束
    if z > 0.835 and abs(x) >= 0.027 and 0.015 < y < 0.09:
        return True                                 # 首の横と後ろの毛束（内側の面も髪の色に。肩の上には掛けない）
    return 0.65 < z <= 0.86 and y > 0.035 and inside(HAIR_BACK, x, z)


def near_upper_arm(x, y, z):
    """二の腕の芯から 0.026 以内（高さ 1 の大きさ）。わきの近くで胴と腕を分ける"""
    p = Vector((x, y, z))
    for s in (-1, 1):
        a, b = Vector((s * 0.085, 0.035, 0.782)), Vector((s * 0.091, 0.062, 0.632))
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
        if (a + ab * t - p).length < 0.026:
            return True
    return False


def is_suit(x, y, z, arm):
    if arm:
        return False
    # 上：三角のカップ、胸の下の帯（前は真ん中が少し上がる）、首へ向かうひも
    # 横から見た端（cup_side_y）は、カップの外側の下半分だけで使う（谷間はへこみ、上の方はわきへ回り込むため）
    if z > 0.698 and (inside(CUP_L, x, z) or inside(CUP_R, x, z)):
        if abs(x) < 0.05 or (y < 0.0 if z > 0.76 else y < cup_side_y(z, x) + 0.004):
            return True
    if y < -0.02:
        c, c2 = max(0.0, 1 - abs(x) / 0.055), max(0.0, 1 - abs(x) / 0.045)
        lo, hi = 0.6945 + 0.0125 * c2, 0.7035 + 0.012 * c
    else:
        lo, hi = 0.6955, 0.7055
    if lo <= z <= hi and abs(x) < 0.084 and not near_upper_arm(x, y, z):
        return True
    if 0.805 < z < 0.85 and 0.038 <= abs(x) <= 0.047 and y < 0.03:
        return True
    # 下：前は浅いV、後ろは三角
    if 0.475 < z < 0.585:
        return inside(BOTTOM_FRONT, x, z) if y < 0.02 else inside(BOTTOM_BACK, x, z)
    return False


def vertex_color(co, no, arm):
    x, y, z = co
    if is_face(x, y, z, no.y):
        return face_color(x, z)
    if is_hair(x, y, z, no.y):
        return HAIR
    if is_suit(x, y, z, arm):
        return SUIT
    return SKIN


def arm_flags(bm):
    """わきより下（z<0.70）でつながった部品のうち、胴から離れた左右の2つを腕とする"""
    keep = [v.co.z < 0.70 for v in bm.verts]
    seen = [False] * len(bm.verts)
    comps = []
    for v in bm.verts:
        if not keep[v.index] or seen[v.index]: continue
        q, ids = deque([v.index]), []
        seen[v.index] = True
        while q:
            i = q.popleft(); ids.append(i)
            for e in bm.verts[i].link_edges:
                o = e.other_vert(bm.verts[i]).index
                if keep[o] and not seen[o]:
                    seen[o] = True; q.append(o)
        comps.append(ids)
    comps.sort(key=len, reverse=True)
    flags = [False] * len(bm.verts)
    for ids in comps[1:]:
        if min(abs(bm.verts[i].co.x) for i in ids) > 0.05:
            for i in ids: flags[i] = True
    print('ARM COMPONENTS', [len(c) for c in comps[:4]], 'arm verts', sum(flags))
    return flags


def select_only(*objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[-1]


# ---- 読み込み ----
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
src = [o for o in bpy.context.scene.objects if o.type == 'MESH'][0]
select_only(src)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
src.name = 'MarinHigh'
low = src.copy(); low.data = src.data.copy(); low.name = 'MarinBody'
bpy.context.scene.collection.objects.link(low)

# ---- 細かい形に色を付ける（顔だけさらに細かくして、目や唇をはっきり描く） ----
bm = bmesh.new(); bm.from_mesh(src.data)
for _ in range(2):
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    faces = [f for f in bm.faces if all(0.85 < v.co.z < 0.97 and v.co.y < 0.0 and abs(v.co.x) < 0.045 for v in f.verts)]
    edges = list({e for f in faces for e in f.edges})
    bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
bm.verts.ensure_lookup_table(); bm.normal_update()
arms = arm_flags(bm)
colors = [vertex_color(v.co, v.normal, arms[v.index]) for v in bm.verts]
bm.to_mesh(src.data); bm.free()
col = src.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
col.data.foreach_set('color', [c for rgba in colors for c in rgba])
print('COLORED', len(colors), 'suit', sum(1 for c in colors if c == SUIT), 'hair', sum(1 for c in colors if c == HAIR))

# ---- 実寸（股関節 0.93m）にする ----
for o in (src, low):
    o.scale = (SCALE, SCALE, SCALE)
    select_only(o)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

# ---- 軽くする ----
select_only(low)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=1e-6)
bpy.ops.object.mode_set(mode='OBJECT')
dec = low.modifiers.new('dec', 'DECIMATE')
dec.ratio = min(1.0, TARGET_FACES / len(low.data.polygons))
bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.dissolve_degenerate(threshold=1e-6)
bpy.ops.mesh.delete_loose()
bpy.ops.object.mode_set(mode='OBJECT')
low.data.validate()
bpy.ops.object.shade_smooth()
print('LOW FACES', len(low.data.polygons), 'VERTS', len(low.data.vertices))

# ---- テクスチャに焼き込む ----
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
bpy.ops.object.mode_set(mode='OBJECT')
img = bpy.data.images.new('marin_color', TEX, TEX)

src_mat = bpy.data.materials.new('bake_src'); src_mat.use_nodes = True
nt = src_mat.node_tree; nt.nodes.clear()
attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'Col'
emit = nt.nodes.new('ShaderNodeEmission'); out = nt.nodes.new('ShaderNodeOutputMaterial')
nt.links.new(attr.outputs['Color'], emit.inputs['Color']); nt.links.new(emit.outputs['Emission'], out.inputs['Surface'])
src.data.materials.clear(); src.data.materials.append(src_mat)

mat = bpy.data.materials.new('marin'); mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes.get('Principled BSDF')
tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = img
nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = 0.62
bsdf.inputs['Metallic'].default_value = 0.0
nt.nodes.active = tex
low.data.materials.clear(); low.data.materials.append(mat)

sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 1
bk = sc.render.bake
bk.use_selected_to_active = True
bk.use_cage = False
bk.cage_extrusion = 0.012
bk.max_ray_distance = 0.04
bk.margin = 6
bk.use_clear = True
select_only(src, low)
bpy.ops.object.bake(type='EMIT')
img.filepath_raw = TMP_IMAGE
img.file_format = 'PNG'
img.save()
print('BAKED', TMP_IMAGE)

# ---- 骨 ----
J = {n: Vector(p) * SCALE for n, p in JOINTS.items()}
T = {n: Vector(p) * SCALE for n, p in TIPS.items()}
arm_data = bpy.data.armatures.new('MarinRig')
rig = bpy.data.objects.new('Marin', arm_data)
sc.collection.objects.link(rig)
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones
children = {}
for n, p in PARENT.items(): children.setdefault(p, []).append(n)
for n in JOINTS:
    b = eb.new(n)
    b.head = J[n]
    kids = [c for c in children.get(n, []) if not c.startswith(('Arm', 'Thigh'))]
    b.tail = T[n] if n in T else J[kids[0]] if kids else J[n] + Vector((0, 0, 0.08))
for n, p in PARENT.items():
    eb[n].parent = eb[p]; eb[n].use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')

select_only(low, rig)
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
groups = {g.index: g.name for g in low.vertex_groups}
vg = {g.name: g for g in low.vertex_groups}
empty = [v.index for v in low.data.vertices if not any(g.weight > 0 for g in v.groups)]
print('NO WEIGHT VERTS', len(empty))


def nearest_bone(p):
    best, bd = None, 1e9
    for n in JOINTS:
        a = J[n]
        kids = [c for c in children.get(n, []) if not c.startswith(('Arm', 'Thigh'))]
        b = T[n] if n in T else J[kids[0]] if kids else a + Vector((0, 0, 0.08))
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
        d = (a + ab * t - p).length
        if d < bd: best, bd = n, d
    return best


for i in empty:
    vg[nearest_bone(low.data.vertices[i].co)].add([i], 1.0, 'REPLACE')

# 髪は頭と背中だけに付ける（腕を振っても髪が引っぱられないように）
hair_n = 0
for v in low.data.vertices:
    x, y, z = (c / SCALE for c in v.co)
    if not is_hair(x, y, z, v.normal.y):
        continue
    hair_n += 1
    for gi in [g.group for g in v.groups]:
        vg[groups[gi]].remove([v.index])
    w = max(0.0, min(1.0, (z - 0.70) / 0.13))
    w = w * w * (3 - 2 * w)
    if w > 0: vg['Head'].add([v.index], w, 'REPLACE')
    if w < 1: vg['Spine'].add([v.index], 1 - w, 'REPLACE')
print('HAIR VERTS', hair_n)

# 骨の向きを上向き・ひねりなしにそろえる（関節の回転を無しにする）
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
for b in arm_data.edit_bones:
    b.tail = b.head + Vector((0, 0, 0.08)); b.roll = 0.0
bpy.ops.object.mode_set(mode='OBJECT')

# ---- 書き出し ----
bpy.data.objects.remove(src, do_unlink=True)
select_only(low, rig)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_skins=True,
                          export_animations=False, export_image_format='JPEG', export_jpeg_quality=88, export_yup=True)
print('EXPORTED', OUT)
