import cv2


def list_cameras(limit=6):
    found = []
    for index in range(limit):
        capture = cv2.VideoCapture(index)
        if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
            capture.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 3000)
        if not capture.isOpened():
            capture.release()
            continue
        ok, frame = capture.read()
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        capture.release()
        if ok and frame is not None:
            found.append({"index": index, "width": width, "height": height})
    return found


class Camera:
    def __init__(self, index):
        self.index = index
        self.capture = None

    def open(self):
        self.capture = cv2.VideoCapture(self.index)
        if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
            self.capture.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 3000)
        if not self.capture.isOpened():
            self.release()
            raise RuntimeError(
                f"Camera {self.index} did not open. Run `python cameras.py` to list devices. "
                "On macOS, allow Camera access for Terminal or Cursor in "
                "System Settings → Privacy & Security → Camera, then start the agent again."
            )
        ok, frame = self.capture.read()
        if not ok or frame is None:
            self.release()
            raise RuntimeError(f"Camera {self.index} opened but returned no frame.")
        return frame

    def read(self):
        if self.capture is None:
            raise RuntimeError("Camera is not open")
        return self.capture.read()

    def release(self):
        if self.capture is not None:
            self.capture.release()
            self.capture = None
