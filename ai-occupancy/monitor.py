import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError

import cv2

from api_client import ApiClient
from camera import Camera
from detector import PersonDetector
from objects import ObjectTracker
from occupancy import OccupancyTracker

ROOT = Path(__file__).resolve().parent
TOKEN_FILE = ROOT / ".device-token"
# Kept in the tree, but not started. The live camera is the XIAO ESP32-S3 Sense.
LOCAL_CAMERA_ENABLED = False


def load_env():
    path = ROOT / ".env"
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


def load_credentials():
    if not TOKEN_FILE.exists():
        raise SystemExit(
            "No camera token yet. In the app, open Room occupancy, choose a room, "
            "and register the MacBook camera. Then start this agent again."
        )
    data = json.loads(TOKEN_FILE.read_text())
    token = data.get("token")
    device_id = data.get("deviceId")
    if not token or not device_id:
        raise SystemExit("The camera token file is incomplete. Register the camera again.")
    return token, device_id


def draw(frame, room_name, detections, occupancy, fps, model_name):
    for item in detections:
        person = item["label"] == "person"
        color = (47, 125, 74) if person else (36, 82, 160)
        x1, y1, x2, y2 = item["box"]
        cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
        cv2.putText(
            frame,
            f"{item['label']} {item['confidence'] * 100:.0f}%",
            (x1, max(24, y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            color,
            2,
        )
    people = [item for item in detections if item["label"] == "person"]
    present = "YES" if people else "NO"
    confidence = f"{people[0]['confidence'] * 100:.0f}%" if people else "—"
    lines = [
        f"{room_name} — LIVE AI MONITORING",
        f"Person detected: {present}",
        f"Confidence: {confidence}",
        f"Occupancy: {occupancy}",
        "Inference: YOLO",
        "Source: MACBOOK_CAMERA",
        f"Model: {model_name}   {fps:.1f} fps",
        "Press q to stop",
    ]
    y = 28
    for line in lines:
        cv2.putText(frame, line, (12, y), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (20, 20, 20), 3)
        cv2.putText(frame, line, (12, y), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1)
        y += 24
    return frame


def iso_now():
    return datetime.now(timezone.utc).isoformat()


def monitor(frames=None):
    if not LOCAL_CAMERA_ENABLED:
        print("MacBook camera agent is deactivated. The live camera is the XIAO ESP32-S3 Sense.")
        return
    load_env()
    token, device_id = load_credentials()
    api_base = os.environ.get("API_BASE", "http://127.0.0.1:7001/api")
    model_name = os.environ.get("MODEL", "yolo26n.pt")
    client = ApiClient(api_base, token, device_id)
    print(f"Loading {model_name}")
    detector = PersonDetector(model_name)
    camera = None
    tracker = None
    objects = None
    active_index = None
    processed = 0
    window = "Room occupancy"
    try:
        while frames is None or processed < frames:
            try:
                config = client.config()
            except URLError as exc:
                print(f"Backend unreachable ({exc}). Occupancy stays unchanged.")
                time.sleep(2)
                continue
            if not config.get("monitoringEnabled"):
                if camera is not None:
                    camera.release()
                    camera = None
                    cv2.destroyAllWindows()
                    print("Monitoring stopped. Camera released.")
                client.status(True)
                time.sleep(1)
                continue
            index = int(config.get("cameraIndex") or 0)
            if camera is None or active_index != index:
                if camera is not None:
                    camera.release()
                camera = Camera(index)
                try:
                    camera.open()
                except RuntimeError as exc:
                    print(exc)
                    client.status(False)
                    camera = None
                    time.sleep(2)
                    continue
                active_index = index
                tracker = OccupancyTracker(
                    float(config["absenceGraceSeconds"]),
                    float(config["observationIntervalSeconds"]),
                    float(config["detectionIntervalSeconds"]),
                )
                objects = ObjectTracker(
                    float(config["absenceGraceSeconds"]),
                    float(config["observationIntervalSeconds"]),
                )
                client.status(True)
                print(f"Camera {index} open for {config.get('roomName')}")
            started = time.time()
            ok, frame = camera.read()
            if not ok or frame is None:
                print("Camera frame failed. Room stays unknown, not vacant.")
                client.status(False)
                camera.release()
                camera = None
                cv2.destroyAllWindows()
                time.sleep(1)
                continue
            threshold = float(config["confidenceThreshold"])
            detections = detector.detect(frame, threshold)
            people = [item for item in detections if item["label"] == "person"]
            now = time.time()
            event, _kind = tracker.update(bool(people), now)
            confidence = people[0]["confidence"] if people else None
            if event:
                client.event(event, confidence, iso_now(), model_name)
                print(f"{event} confidence={confidence}")
            changes = objects.update([item for item in detections if item["label"] != "person"], now)
            if changes:
                client.objects(iso_now(), model_name, bool(people), changes)
                print("objects " + ", ".join(f"{item['label']} {item['sightingType']}" for item in changes))
            elapsed = max(time.time() - started, 0.001)
            fps = 1 / elapsed
            client.status(True, fps, confidence)
            occupancy = "OCCUPIED" if tracker.state == "occupied" else "VACANT" if tracker.state == "vacant" else "CONFIRMING"
            preview = draw(frame, config.get("roomName") or "Room", detections, occupancy, fps, model_name)
            try:
                cv2.imshow(window, preview)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
            except cv2.error:
                pass
            processed += 1
            remaining = float(config["detectionIntervalSeconds"]) - (time.time() - started)
            if remaining > 0 and frames is None:
                time.sleep(remaining)
    finally:
        if camera is not None:
            camera.release()
        cv2.destroyAllWindows()
        try:
            client.status(False)
        except Exception:
            pass
        print("Camera released.")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="MacBook camera occupancy monitor")
    parser.add_argument("--frames", type=int, default=None, help="Process this many frames, then exit")
    args = parser.parse_args()
    monitor(args.frames)
