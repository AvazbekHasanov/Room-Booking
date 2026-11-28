import json
import time
from pathlib import Path
from urllib import error, request


ROOT = Path(__file__).resolve().parent
OUTBOX = ROOT / "data" / "outbox.jsonl"


class ApiClient:
    def __init__(self, api_base, token, device_id):
        self.api_base = api_base.rstrip("/")
        self.token = token
        self.device_id = device_id

    def _request(self, method, path, payload=None):
        data = None if payload is None else json.dumps(payload).encode()
        req = request.Request(
            self.api_base + path,
            data=data,
            method=method,
            headers={
                "Content-Type": "application/json",
                "X-Device-Token": self.token,
            },
        )
        with request.urlopen(req, timeout=8) as response:
            body = json.loads(response.read().decode() or "{}")
        return body.get("data", body)

    def config(self):
        return self._request("GET", "/occupancy/v1/agent/config")

    def status(self, camera_ok, fps=None, last_confidence=None):
        payload = {"cameraOk": camera_ok}
        if fps is not None:
            payload["fps"] = round(float(fps), 1)
        if last_confidence is not None:
            payload["lastConfidence"] = round(float(last_confidence), 4)
        self._send("/occupancy/v1/agent/status", payload)

    def event(self, event_type, confidence, detected_at, model_name):
        payload = {
            "eventType": event_type,
            "detectedAt": detected_at,
            "source": "MACBOOK_CAMERA",
            "inferenceMode": "REAL_AI",
            "modelName": model_name,
        }
        if confidence is not None:
            payload["confidence"] = round(float(confidence), 4)
        self._send("/occupancy/v1/devices/events", payload)

    def objects(self, detected_at, model_name, person_present, objects):
        self._send(
            "/occupancy/v1/devices/objects",
            {
                "detectedAt": detected_at,
                "modelName": model_name,
                "personPresent": person_present,
                "objects": objects,
            },
        )

    def heartbeat(self):
        self._send(f"/occupancy/v1/devices/{self.device_id}/heartbeat", {})

    def _send(self, path, payload):
        self.flush()
        try:
            self._request("POST", path, payload)
        except error.HTTPError as exc:
            detail = exc.read().decode(errors="replace")
            print(f"Backend rejected {path}: {exc.code} {detail}")
        except (error.URLError, TimeoutError, OSError) as exc:
            self._enqueue(path, payload)
            print(f"Backend unreachable, queued event ({exc.__class__.__name__})")

    def flush(self):
        if not OUTBOX.exists():
            return
        lines = [line for line in OUTBOX.read_text().splitlines() if line.strip()]
        if not lines:
            return
        remaining = []
        for index, line in enumerate(lines):
            item = json.loads(line)
            try:
                self._request("POST", item["path"], item["payload"])
            except error.HTTPError:
                continue
            except (error.URLError, TimeoutError, OSError):
                remaining.extend(lines[index:])
                break
        OUTBOX.parent.mkdir(exist_ok=True)
        OUTBOX.write_text("\n".join(remaining) + ("\n" if remaining else ""))

    def _enqueue(self, path, payload):
        OUTBOX.parent.mkdir(exist_ok=True)
        with OUTBOX.open("a") as handle:
            handle.write(json.dumps({"path": path, "payload": payload, "queuedAt": time.time()}) + "\n")
