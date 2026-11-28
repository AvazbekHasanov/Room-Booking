from ultralytics import YOLO


class PersonDetector:
    """Runs a pretrained COCO detector. People and other objects stay separate."""

    def __init__(self, model_name):
        self.model_name = model_name
        self.model = YOLO(model_name)

    def detect(self, frame, confidence_threshold):
        result = self.model.predict(frame, verbose=False, imgsz=640)[0]
        detections = []
        names = result.names
        boxes = result.boxes
        if boxes is None:
            return detections
        for box in boxes:
            class_id = int(box.cls[0])
            label = names.get(class_id, names[class_id] if isinstance(names, list) else "")
            label = str(label).strip().lower()
            confidence = float(box.conf[0])
            if confidence < confidence_threshold or not label.replace(" ", "").isalpha():
                continue
            x1, y1, x2, y2 = [int(value) for value in box.xyxy[0].tolist()]
            detections.append(
                {
                    "label": label,
                    "confidence": confidence,
                    "box": (x1, y1, x2, y2),
                }
            )
        detections.sort(key=lambda item: item["confidence"], reverse=True)
        return detections
