"""
Da eseguire DENTRO Blender (Text Editor -> Run Script), dopo setup_roccia.py.
Ascolta pacchetti UDP JSON da mediapipe_sender.py e sposta i tracker T_00..T_NN.
Formato pacchetto: {"p": [[x, y], [x, y], ...]}  con x,y normalizzati 0..1 (origine in alto a sinistra)

I punti vengono proiettati su un piano davanti alla camera, alla distanza della roccia,
cosi' la persona "tocca" la roccia cosi' come la vede la camera di Blender.
Per fermare: bpy.app.timers.unregister(poll)  oppure riavvia Blender.
"""
import bpy, socket, json
from mathutils import Vector

PORT = 9000
ROCK = "Pietra_Live"
PARK = Vector((0, 0, -100))   # tracker inutilizzati vengono parcheggiati lontano
MIRROR_X = True               # webcam a specchio: muoversi a destra = roccia a destra

sock = getattr(bpy, "_roccia_sock", None)
if sock:
    sock.close()
sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind(("127.0.0.1", PORT))
sock.setblocking(False)
bpy._roccia_sock = sock

def to_world(x, y):
    sc = bpy.context.scene
    cam = sc.camera
    rock = bpy.data.objects[ROCK]
    # angoli del frustum della camera (spazio camera), z negativo
    tl, bl, br, tr = [Vector(c) for c in cam.data.view_frame(scene=sc)]
    if MIRROR_X:
        x = 1.0 - x
    p = tl.lerp(tr, x)
    p = p.lerp(bl.lerp(br, x), y)
    depth = (rock.matrix_world.translation - cam.matrix_world.translation).length
    p = p * (depth / abs(p.z))
    return cam.matrix_world @ p

def poll():
    latest = None
    try:
        while True:                       # svuota il buffer, tieni solo l'ultimo
            data, _ = sock.recvfrom(65535)
            latest = data
    except BlockingIOError:
        pass
    if latest:
        pts = json.loads(latest)["p"]
        trackers = sorted((o for o in bpy.data.objects if o.name.startswith("T_")), key=lambda o: o.name)
        for o in trackers:
            if o.animation_data:                       # rimuove i driver di test
                for fc in list(o.animation_data.drivers):
                    o.animation_data.drivers.remove(fc)
        for i, o in enumerate(trackers):
            o.location = to_world(*pts[i]) if i < len(pts) else PARK
        bpy.context.view_layer.update()
        # forza il tick della simulazione a tempo reale: avanza di un frame in loop
        sc = bpy.context.scene
        sc.frame_set(sc.frame_start if sc.frame_current >= sc.frame_end else sc.frame_current + 1)
    return 1 / 30                                      # ~30 Hz

bpy.app.timers.register(poll, persistent=True)
print("Roccia receiver in ascolto su UDP", PORT)
