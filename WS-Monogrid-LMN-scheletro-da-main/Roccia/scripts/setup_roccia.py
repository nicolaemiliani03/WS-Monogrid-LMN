"""
Roccia viva - setup in Blender (testato su 5.2).
Esegui dal Text Editor di Blender (Run Script) oppure:
    exec(open("/percorso/setup_roccia.py").read())

Crea:
  - Pietra_Live : duplicato di 'Pietra' con modificatore Geometry Nodes + Simulation Zone
  - Collection 'Trackers' con oggetti T_00..T_04 (1 vertice ciascuno) = le persone/landmark
  - Driver di test che muovono i tracker attorno alla roccia (si possono eliminare
    quando arriva il tracking reale da MediaPipe)

Come funziona:
  tracker -> distanza dai vertici della roccia -> 'growth' (0..1) persistente nel tempo
  (simulation zone: sale veloce vicino al tracker, poi decade lentamente = scia)
  -> spostamento lungo la normale con cristalli a cella Voronoi (picchi) -> la roccia "cresce"
  dove passa la persona. 'growth' e' anche letto dal materiale per schiarire le zone attive.
"""
import bpy, math

SRC = "Pietra"
LIVE = "Pietra_Live"
N_TRACK = 5

# ---------------------------------------------------------------- pulizia (rilancio)
for name in (LIVE,):
    if name in bpy.data.objects:
        bpy.data.objects.remove(bpy.data.objects[name], do_unlink=True)
for coll_name in ("Trackers",):
    if coll_name in bpy.data.collections:
        c = bpy.data.collections[coll_name]
        for o in list(c.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(c)
for ng in [n for n in bpy.data.node_groups if n.name == "RocciaGrowth"]:
    bpy.data.node_groups.remove(ng)

src = bpy.data.objects[SRC]
scene = bpy.context.scene
parent_coll = src.users_collection[0]

# ---------------------------------------------------------------- tracker
tcoll = bpy.data.collections.new("Trackers")
scene.collection.children.link(tcoll)
trackers = []
for i in range(N_TRACK):
    me = bpy.data.meshes.new(f"T_{i:02d}")
    me.from_pydata([(0, 0, 0)], [], [])
    ob = bpy.data.objects.new(f"T_{i:02d}", me)
    ob.hide_render = True
    ob.display_type = 'WIRE'
    tcoll.objects.link(ob)
    trackers.append(ob)

# driver di test: orbite diverse attorno alla roccia (coordinate mondo)
def add_driver(ob, idx, expr):
    fc = ob.driver_add("location", idx)
    fc.driver.type = 'SCRIPTED'
    fc.driver.expression = expr

for i, ob in enumerate(trackers):
    ph = i * 1.7
    sp = 0.045 + 0.012 * i
    add_driver(ob, 0, f"0.32*sin(frame*{sp}+{ph})")
    add_driver(ob, 1, f"0.32*cos(frame*{sp}+{ph})")
    add_driver(ob, 2, f"0.85+0.7*sin(frame*{sp*0.7}+{ph*1.3})")

# ---------------------------------------------------------------- oggetto live
src.hide_viewport = False; src.hide_render = False   # stato pulito prima di copiare
live = src.copy()
live.data = src.data.copy()
live.name = LIVE
parent_coll.objects.link(live)
live.hide_viewport = False; live.hide_render = False
src.hide_viewport = True
src.hide_render = True

# materiale duplicato con tinta sulle zone cresciute
mat = src.data.materials[0].copy()
mat.name = "PietraMat_Live"
live.data.materials.clear()
live.data.materials.append(mat)
nt = mat.node_tree
bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
attr = nt.nodes.new("ShaderNodeAttribute")
attr.attribute_type = 'GEOMETRY'
attr.attribute_name = "growth"
ramp = nt.nodes.new("ShaderNodeMapRange")
ramp.inputs["From Min"].default_value = 0.05
ramp.inputs["From Max"].default_value = 0.8
mix = nt.nodes.new("ShaderNodeMix")
mix.data_type = 'RGBA'
mix.inputs[7].default_value = (0.95, 0.80, 0.55, 1)   # tinta calda/chiara dei cristalli
nt.links.new(attr.outputs["Fac"], ramp.inputs["Value"])
nt.links.new(ramp.outputs["Result"], mix.inputs[0])
base = bsdf.inputs["Base Color"]
if base.links:
    nt.links.new(base.links[0].from_socket, mix.inputs[6])
else:
    mix.inputs[6].default_value = base.default_value
mix.inputs[0].default_value = 0.0
nt.links.new(mix.outputs[2], base)
mix.inputs[7].default_value = (0.95, 0.80, 0.55, 1)

# ---------------------------------------------------------------- geometry nodes
tree = bpy.data.node_groups.new("RocciaGrowth", "GeometryNodeTree")
I = tree.interface
I.new_socket("Geometry", in_out='INPUT', socket_type='NodeSocketGeometry')
I.new_socket("Geometry", in_out='OUTPUT', socket_type='NodeSocketGeometry')
def param(name, default, lo, hi):
    s = I.new_socket(name, in_out='INPUT', socket_type='NodeSocketFloat')
    s.default_value, s.min_value, s.max_value = default, lo, hi
    return s
param("Raggio", 0.42, 0.01, 5)       # raggio d'azione di ogni persona
param("Altezza", 0.42, 0, 2)         # altezza massima dei cristalli
param("Velocita", 0.35, 0.01, 1)     # quanto in fretta cresce
param("Persistenza", 0.95, 0.8, 1)  # 1 = non decade mai, 0.95 = scia corta
param("Scala cristalli", 7.0, 1, 60)
tree.interface_update(bpy.context) if hasattr(tree, "interface_update") else None

N = tree.nodes
L = tree.links
def node(t, x, y, **kw):
    n = N.new(t); n.location = (x, y)
    for k, v in kw.items(): setattr(n, k, v)
    return n
def link(a, b): L.new(a, b)

gin = node("NodeGroupInput", -1400, 0)
gout = node("NodeGroupOutput", 2200, 0)

# tracker -> punti (spazio relativo all'oggetto, cosi' rotazione/scala della roccia non contano)
coll = node("GeometryNodeCollectionInfo", -1400, -500, transform_space='RELATIVE')
coll.inputs["Collection"].default_value = tcoll
coll.inputs["Separate Children"].default_value = False
coll.inputs["Reset Children"].default_value = False
real = node("GeometryNodeRealizeInstances", -1180, -500)
link(coll.outputs["Instances"], real.inputs["Geometry"])

# --- simulation zone
sim_in = node("GeometryNodeSimulationInput", -1000, 200)
sim_out = node("GeometryNodeSimulationOutput", 700, 200)
sim_in.pair_with_output(sim_out)
link(gin.outputs["Geometry"], sim_in.inputs[0])   # indici: i nomi sono localizzati

pos = node("GeometryNodeInputPosition", -1000, -150)
prox = node("GeometryNodeProximity", -780, -300, target_element='POINTS')
link(real.outputs["Geometry"], prox.inputs["Geometry"])
link(pos.outputs["Position"], prox.inputs["Source Position"])

# influenza = 1 - dist/raggio (clamp), poi smoothstep-like (^2)
mr = node("ShaderNodeMapRange", -560, -300)
mr.inputs["From Min"].default_value = 0.0
mr.inputs["To Min"].default_value = 1.0
mr.inputs["To Max"].default_value = 0.0
mr.clamp = True
link(prox.outputs["Distance"], mr.inputs["Value"])
link(gin.outputs["Raggio"], mr.inputs["From Max"])
infl = node("ShaderNodeMath", -360, -300, operation='POWER')
infl.inputs[1].default_value = 1.6
link(mr.outputs["Result"], infl.inputs[0])

old = node("GeometryNodeInputNamedAttribute", -780, 0, data_type='FLOAT')
old.inputs["Name"].default_value = "growth"
# la lettura deve avvenire sulla geometria dello stato: Named Attribute usa il contesto della zona
diff = node("ShaderNodeMath", -160, -200, operation='SUBTRACT')
link(infl.outputs[0], diff.inputs[0]); link(old.outputs["Attribute"], diff.inputs[1])
pos_only = node("ShaderNodeMath", 20, -200, operation='MAXIMUM')
pos_only.inputs[1].default_value = 0.0
link(diff.outputs[0], pos_only.inputs[0])
rise = node("ShaderNodeMath", 200, -200, operation='MULTIPLY')
link(pos_only.outputs[0], rise.inputs[0]); link(gin.outputs["Velocita"], rise.inputs[1])
up = node("ShaderNodeMath", 380, -200, operation='ADD')
link(old.outputs["Attribute"], up.inputs[0]); link(rise.outputs[0], up.inputs[1])
dec = node("ShaderNodeMath", 380, -400, operation='MULTIPLY')
link(old.outputs["Attribute"], dec.inputs[0]); link(gin.outputs["Persistenza"], dec.inputs[1])
newg = node("ShaderNodeMath", 560, -300, operation='MAXIMUM')
link(up.outputs[0], newg.inputs[0]); link(dec.outputs[0], newg.inputs[1])

store = node("GeometryNodeStoreNamedAttribute", 520, 200, data_type='FLOAT', domain='POINT')
store.inputs["Name"].default_value = "growth"
link(sim_in.outputs[1], store.inputs["Geometry"])
link(newg.outputs[0], store.inputs["Value"])
link(store.outputs["Geometry"], sim_out.inputs[1])

# --- dopo la zona: crescita di cristalli lungo la normale
g = node("GeometryNodeInputNamedAttribute", 900, -500, data_type='FLOAT')
g.inputs["Name"].default_value = "growth"

vor = node("ShaderNodeTexVoronoi", 900, -150, voronoi_dimensions='3D', feature='F1')
link(gin.outputs["Scala cristalli"], vor.inputs["Scale"])
wn = node("ShaderNodeTexWhiteNoise", 1120, -150, noise_dimensions='3D')
link(vor.outputs["Position"], wn.inputs["Vector"])
cellh = node("ShaderNodeMapRange", 1320, -150)
cellh.inputs["To Min"].default_value = 0.35
cellh.inputs["To Max"].default_value = 1.0
link(wn.outputs["Value"], cellh.inputs["Value"])

# forma a cono: 1 al centro della cella, 0 ai bordi
cone = node("ShaderNodeMapRange", 1120, -380, clamp=True)
cone.inputs["From Min"].default_value = 0.0
cone.inputs["From Max"].default_value = 0.22
cone.inputs["To Min"].default_value = 1.0
cone.inputs["To Max"].default_value = 0.15
link(vor.outputs["Distance"], cone.inputs["Value"])

h1 = node("ShaderNodeMath", 1520, -250, operation='MULTIPLY')
link(cellh.outputs["Result"], h1.inputs[0]); link(cone.outputs["Result"], h1.inputs[1])
h2 = node("ShaderNodeMath", 1520, -450, operation='MULTIPLY')
link(h1.outputs[0], h2.inputs[0]); link(g.outputs["Attribute"], h2.inputs[1])
h3 = node("ShaderNodeMath", 1700, -450, operation='MULTIPLY')
link(h2.outputs[0], h3.inputs[0]); link(gin.outputs["Altezza"], h3.inputs[1])

nrm = node("GeometryNodeInputNormal", 1700, -600)
off = node("ShaderNodeVectorMath", 1900, -450, operation='SCALE')
link(nrm.outputs["Normal"], off.inputs[0]); link(h3.outputs[0], off.inputs["Scale"])

setp = node("GeometryNodeSetPosition", 1950, 100)
link(sim_out.outputs[0], setp.inputs["Geometry"])
link(off.outputs["Vector"], setp.inputs["Offset"])
link(setp.outputs["Geometry"], gout.inputs["Geometry"])

# modificatore
mod = live.modifiers.new("RocciaGrowth", 'NODES')
mod.node_group = tree

# vista/camera: niente da cambiare. Parte dal frame 1 per far girare la simulazione.
scene.frame_set(1)
result = {"ok": True, "trackers": [t.name for t in trackers]}
