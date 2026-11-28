"""Read one image path per line, return YOLO labels, and save a marked copy."""

import json
import sys
from pathlib import Path

import cv2

from detector import PersonDetector
from objects import PORTABLE


def emit(payload):
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def save_segmented(frame, detections, source_path):
    """Fill each detection so the scored regions are visible on a copy of the frame."""
    overlay = frame.copy()
    for item in detections:
        x1, y1, x2, y2 = item["box"]
        color = (47, 125, 74) if item["label"] == "person" else (36, 82, 160)
        cv2.rectangle(overlay, (x1, y1), (x2, y2), color, -1)
    marked = cv2.addWeighted(overlay, 0.45, frame, 0.55, 0)
    for item in detections:
        x1, y1, x2, y2 = item["box"]
        color = (47, 125, 74) if item["label"] == "person" else (36, 82, 160)
        cv2.rectangle(marked, (x1, y1), (x2, y2), color, 2)
        caption = f"{item['label']} {item['confidence'] * 100:.0f}%"
        cv2.putText(marked, caption, (x1, max(16, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 2)
        cv2.putText(marked, caption, (x1, max(16, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1)
    if not detections:
        cv2.putText(marked, "nothing detected", (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 2)
    source = Path(source_path)
    destination = source.with_name(f"{source.stem}-segmented.jpg")
    if not cv2.imwrite(str(destination), marked):
        raise RuntimeError("The marked image could not be saved")
    return str(destination)


def main():
    model_name = sys.argv[1] if len(sys.argv) > 1 else "yolo26n.pt"
    detector = PersonDetector(model_name)
    emit({"ready": True, "model": model_name})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            frame = cv2.imread(request["path"])
            if frame is None:
                emit({"error": "The image could not be read"})
                continue
            threshold = float(request.get("threshold", 0.5))
            found = detector.detect(frame, threshold)
            detections = []
            for item in found:
                label = item["label"]
                if label == "person":
                    category = "PERSON"
                elif label in PORTABLE:
                    category = "ITEM"
                else:
                    category = "FIXTURE"
                detections.append(
                    {
                        "label": label,
                        "confidence": round(float(item["confidence"]), 4),
                        "category": category,
                    }
                )
            marked = save_segmented(frame, found, request["path"])
            emit({"detections": detections, "markedPath": marked})
        except Exception as exc:
            emit({"error": str(exc)})


if __name__ == "__main__":
    main()
