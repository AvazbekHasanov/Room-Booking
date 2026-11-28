PORTABLE = {
    "backpack", "handbag", "suitcase", "umbrella", "tie", "bottle", "wine glass",
    "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich",
    "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake",
    "laptop", "mouse", "remote", "keyboard", "cell phone", "book", "scissors",
    "teddy bear", "hair drier", "toothbrush", "sports ball", "skateboard",
    "surfboard", "tennis racket", "baseball bat", "baseball glove", "frisbee",
    "skis", "snowboard", "kite",
}


class ObjectTracker:
    """Records objects without saving a new row for every frame."""

    def __init__(self, absence_grace_seconds, observation_interval_seconds):
        self.absence_grace_seconds = absence_grace_seconds
        self.observation_interval_seconds = observation_interval_seconds
        self.visible = {}
        self.absent_since = {}

    def update(self, detections, now):
        current = {}
        for detection in detections:
            label = detection["label"]
            if label == "person":
                continue
            previous = current.get(label)
            if previous is None or detection["confidence"] > previous["confidence"]:
                current[label] = detection
        changes = []
        for label, detection in current.items():
            self.absent_since.pop(label, None)
            known = self.visible.get(label)
            category = "ITEM" if label in PORTABLE else "FIXTURE"
            if known is None:
                self.visible[label] = {"last_sent": now, "confidence": detection["confidence"]}
                changes.append(self._change(label, detection["confidence"], "SEEN", category))
                continue
            known["confidence"] = max(known["confidence"], detection["confidence"])
            if category == "ITEM" and now - known["last_sent"] >= self.observation_interval_seconds:
                known["last_sent"] = now
                changes.append(self._change(label, detection["confidence"], "STILL_PRESENT", category))
        for label in list(self.visible):
            if label in current:
                continue
            if label not in self.absent_since:
                self.absent_since[label] = now
                continue
            if now - self.absent_since[label] < self.absence_grace_seconds:
                continue
            category = "ITEM" if label in PORTABLE else "FIXTURE"
            changes.append(self._change(label, self.visible[label]["confidence"], "GONE", category))
            del self.visible[label]
            del self.absent_since[label]
        return changes

    def _change(self, label, confidence, sighting_type, category):
        return {
            "label": label,
            "confidence": round(float(confidence), 4),
            "sightingType": sighting_type,
            "category": category,
        }
