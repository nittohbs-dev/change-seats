# ゾンビ（Tripo で作った色なしの全身モデル）に、色・骨・重みを付けて、ゾンビ襲来の演出用の GLB にする
#
# 使い方（Blender 5.2）：
#   blender -b --python tools/rig_zombie.py -- 元のモデル.glb web/zombie.glb
#
# - 元のモデルは高さ 1 にそろえてある（足の裏 z=0、正面は Blender の -Y）。位置の数値は、この大きさで測ったもの
# - 色：高さと位置で、肌（緑がかった灰色）・上着・ベスト・半ズボン・すその折り返し・目を塗り分ける（頂点の色。画像は使わない）
# - 一度に十数体を出すので、約6000面まで軽くする
# - 骨：レン（web/ren.glb）と同じ名前・つながりの15本。高さは分身と同じくらいの 1.75m（腰は床から 0.735m）
# - 骨の向きはすべて上向き・ひねりなしにして、glTF の関節の回転を無しにする（web/office-ren.js が回転をそのまま付ける）
import bpy, bmesh, sys, math
from collections import deque
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = args[0], args[1]
SCALE = 1.75                  # 高さ 1 → 1.75m
TARGET_FACES = 6000


def srgb(h):
    """'#rrggbb' → Blender の色（リニア）"""
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(int(h[1:3], 16)), ch(int(h[3:5], 16)), ch(int(h[5:7], 16)), 1.0)


SKIN, JACKET, VEST = srgb('#93b07c'), srgb('#5d6b80'), srgb('#b8a37a')
SHORTS, CUFF, EYE, PUPIL = srgb('#5b5040'), srgb('#7d7465'), srgb('#e9e4c2'), srgb('#1d1d1d')
EYES = [(-0.022, 0.92), (0.034, 0.92)]          # 正面から見た両目の中心（x, z）

# ---- 骨の位置（高さ 1 の大きさ。x は右が +、y は前が -） ----
JOINTS = {
    'Hips': (0, 0.025, 0.42), 'Spine': (0, 0.035, 0.50), 'Head': (0, 0.0, 0.84),
    'ArmL': (-0.105, 0.06, 0.745), 'ElbowL': (-0.131, 0.103, 0.625), 'HandL': (-0.172, 0.068, 0.47),
    'ThighL': (-0.058, 0.01, 0.42), 'KneeL': (-0.066, 0.023, 0.27), 'FootL': (-0.06, 0.08, 0.065),
}
for name in list(JOINTS):
    if name.endswith('L'):
        x, y, z = JOINTS[name]
        JOINTS[name[:-1] + 'R'] = (-x, y, z)
PARENT = {'Spine': 'Hips', 'Head': 'Spine', 'ArmL': 'Spine', 'ElbowL': 'ArmL', 'HandL': 'ElbowL', 'ThighL': 'Hips',
          'KneeL': 'ThighL', 'FootL': 'KneeL', 'ArmR': 'Spine', 'ElbowR': 'ArmR', 'HandR': 'ElbowR', 'ThighR': 'Hips',
          'KneeR': 'ThighR', 'FootR': 'KneeR'}
# 重みを付ける時だけ使う、骨の先（手足の先・頭のてっぺん）
TIPS = {'Hips': (0, 0.03, 0.49), 'Spine': (0, 0.0, 0.83), 'Head': (0, 0.02, 1.0), 'HandL': (-0.175, 0.055, 0.34),
        'FootL': (-0.075, -0.12, 0.015), 'HandR': (0.175, 0.055, 0.34), 'FootR': (0.075, -0.12, 0.015)}


def vertex_color(co, arm):
    x, y, z = co
    for ex, ez in EYES:                                   # 出っぱった丸い目（顔の正面だけ）
        d = math.hypot(x - ex, z - ez)
        if y < -0.02 and d < 0.028:
            return PUPIL if d < 0.009 else EYE
    if z >= 0.805:
        return SKIN                                       # 頭と首
    if arm:
        return JACKET if z >= 0.48 else SKIN              # 袖と手
    if z >= 0.49:
        return VEST if abs(x) < 0.055 and y < 0.0 and z < 0.79 else JACKET
    if z >= 0.34:
        return SHORTS
    if 0.075 <= z <= 0.135:
        return CUFF
    return SKIN                                           # すねと素足


def arm_flags(bm):
    """肩より下（z<0.64）でつながった部品のうち、胴から離れた左右の2つを腕とする"""
    keep = [v.co.z < 0.64 for v in bm.verts]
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
        if min(abs(bm.verts[i].co.x) for i in ids) > 0.09:
            for i in ids: flags[i] = True
    print('ARM COMPONENTS', [len(c) for c in comps[:4]], 'arm verts', sum(flags))
    return flags


def select_only(*objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[-1]


# ---- 読み込み・色 ----
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
body = [o for o in bpy.context.scene.objects if o.type == 'MESH'][0]
select_only(body)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
body.name = 'ZombieBody'
bm = bmesh.new(); bm.from_mesh(body.data); bm.verts.ensure_lookup_table()
arms = arm_flags(bm)
colors = [vertex_color(v.co, arms[v.index]) for v in bm.verts]
bm.free()
col = body.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
col.data.foreach_set('color', [c for rgba in colors for c in rgba])
body.data.color_attributes.active_color = col

# ---- 実寸にして、軽くする（色は間引きの時に混ぜて引き継ぐ） ----
body.scale = (SCALE, SCALE, SCALE)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=1e-6)
bpy.ops.object.mode_set(mode='OBJECT')
dec = body.modifiers.new('dec', 'DECIMATE')
dec.ratio = min(1.0, TARGET_FACES / len(body.data.polygons))
bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.dissolve_degenerate(threshold=1e-6)
bpy.ops.mesh.delete_loose()
bpy.ops.object.mode_set(mode='OBJECT')
body.data.validate()
bpy.ops.object.shade_smooth()
print('LOW FACES', len(body.data.polygons), 'VERTS', len(body.data.vertices), 'COLORS', [a.name for a in body.data.color_attributes])

# 頂点の色をそのまま基本色にする材質（glTF には COLOR_0 として書き出される）
mat = bpy.data.materials.new('zombie')
nt = mat.node_tree
bsdf = nt.nodes.get('Principled BSDF')
attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'Col'
nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = 0.8
bsdf.inputs['Metallic'].default_value = 0.0
body.data.materials.clear(); body.data.materials.append(mat)

# ---- 骨 ----
J = {n: Vector(p) * SCALE for n, p in JOINTS.items()}
T = {n: Vector(p) * SCALE for n, p in TIPS.items()}
sc = bpy.context.scene
arm_data = bpy.data.armatures.new('ZombieRig')
rig = bpy.data.objects.new('Zombie', arm_data)
sc.collection.objects.link(rig)
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones
children = {}
for n, p in PARENT.items(): children.setdefault(p, []).append(n)


def tail_of(n):
    kids = [c for c in children.get(n, []) if not c.startswith(('Arm', 'Thigh'))]
    return T[n] if n in T else J[kids[0]] if kids else J[n] + Vector((0, 0, 0.08))


for n in JOINTS:
    b = eb.new(n)
    b.head = J[n]
    b.tail = tail_of(n)
for n, p in PARENT.items():
    eb[n].parent = eb[p]; eb[n].use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')

select_only(body, rig)
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
vg = {g.name: g for g in body.vertex_groups}
empty = [v.index for v in body.data.vertices if not any(g.weight > 0 for g in v.groups)]
print('NO WEIGHT VERTS', len(empty))


def nearest_bone(p):
    best, bd = None, 1e9
    for n in JOINTS:
        a, b = J[n], tail_of(n)
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
        d = (a + ab * t - p).length
        if d < bd: best, bd = n, d
    return best


for i in empty:
    vg[nearest_bone(body.data.vertices[i].co)].add([i], 1.0, 'REPLACE')

# 骨の向きを上向き・ひねりなしにそろえる（関節の回転を無しにする）
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
for b in arm_data.edit_bones:
    b.tail = b.head + Vector((0, 0, 0.08)); b.roll = 0.0
bpy.ops.object.mode_set(mode='OBJECT')

# ---- 書き出し ----
select_only(body, rig)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_skins=True,
                          export_animations=False, export_yup=True)
print('EXPORTED', OUT)
