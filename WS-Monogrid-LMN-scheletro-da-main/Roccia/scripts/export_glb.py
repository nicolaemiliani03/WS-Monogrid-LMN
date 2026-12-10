import bpy
o=bpy.data.objects["Pietra"]
o.hide_viewport=False; o.hide_render=False
bpy.ops.object.select_all(action='DESELECT')
o.select_set(True); bpy.context.view_layer.objects.active=o
# decima una copia per il web (~25k tri), mantiene le normali
m=o.modifiers.new("dec",'DECIMATE'); m.ratio=0.35
bpy.ops.export_scene.gltf(filepath="web/assets/rock.glb",use_selection=True,export_format='GLB',
    export_materials='NONE',export_apply=True,export_yup=True,export_normals=True,export_texcoords=False)
print("EXPORTED")
