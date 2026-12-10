"""
Webcam -> MediaPipe Pose (piu' persone) -> UDP verso Blender.

    pip install mediapipe opencv-python
    curl -L -o pose_landmarker_lite.task \
      https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
    python mediapipe_sender.py

Per ogni persona (max NUM_PEOPLE) invia 5 punti: naso, polsi, caviglie
-> NUM_PEOPLE*5 tracker in Blender (T_00..). Il setup di prova ne crea 5: aumenta N_TRACK
in setup_roccia.py a NUM_PEOPLE*5.
Non testato con una webcam reale in questa sessione.
"""
import json, socket, cv2
import mediapipe as mp
from mediapipe.tasks import python as mpp
from mediapipe.tasks.python import vision

NUM_PEOPLE = 3
LANDMARKS = (0, 15, 16, 27, 28)    # naso, polso sx/dx, caviglia sx/dx
ADDR = ("127.0.0.1", 9000)

opts = vision.PoseLandmarkerOptions(
    base_options=mpp.BaseOptions(model_asset_path="pose_landmarker_lite.task"),
    running_mode=vision.RunningMode.VIDEO,
    num_poses=NUM_PEOPLE,
)
det = vision.PoseLandmarker.create_from_options(opts)
sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
cap = cv2.VideoCapture(0)
t = 0
while cap.isOpened():
    ok, frame = cap.read()
    if not ok:
        break
    t += 33
    img = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    res = det.detect_for_video(img, t)
    pts = []
    for person in res.pose_landmarks:
        pts += [[person[i].x, person[i].y] for i in LANDMARKS]
    sock.sendto(json.dumps({"p": pts}).encode(), ADDR)
    cv2.imshow("tracking (q per uscire)", frame)
    if cv2.waitKey(1) & 0xFF == ord("q"):
        break
