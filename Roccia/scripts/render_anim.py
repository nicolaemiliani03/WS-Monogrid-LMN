import bpy
sc=bpy.context.scene; r=sc.render
r.resolution_x,r.resolution_y,r.resolution_percentage=1280,720,100
sc.cycles.samples=48; sc.cycles.use_denoising=True
r.image_settings.file_format='PNG'
r.filepath="//render/f_"
sc.frame_start,sc.frame_end=1,120
