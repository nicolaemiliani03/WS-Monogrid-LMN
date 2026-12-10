import bpy
sc=bpy.context.scene
sc.sequence_editor_create()
for s in list(sc.sequence_editor.strips_all): sc.sequence_editor.strips.remove(s)
import os
d=os.path.abspath("render")
st=sc.sequence_editor.strips.new_image("seq",os.path.join(d,"f_0001.png"),1,1)
for i in range(2,121): st.elements.append(f"f_{i:04d}.png")
sc.frame_start,sc.frame_end=1,120
sc.render.fps=24
sc.render.resolution_x,sc.render.resolution_y,sc.render.resolution_percentage=1280,720,100
sc.render.image_settings.media_type='VIDEO'
sc.render.image_settings.file_format='FFMPEG'
sc.render.ffmpeg.format='MPEG4'; sc.render.ffmpeg.codec='H264'
sc.render.filepath=os.path.join(d,"roccia_live.mp4")
sc.render.use_sequencer=True
bpy.ops.render.render(animation=True)
