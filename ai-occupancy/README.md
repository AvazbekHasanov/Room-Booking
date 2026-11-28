# MacBook camera occupancy

This process opens the MacBook camera, runs a pretrained YOLO26n model, and sends occupancy to the room booking API. Frames stay on this computer. People are not identified.

## macOS camera permission

The first time the camera opens, macOS asks for permission. If no prompt appears, or the camera fails:

System Settings → Privacy & Security → Camera

Enable it for Terminal, or for Cursor if you start the agent from Cursor. Then run the agent again.

## Commands

Terminal 1, from the project root, starts the API and the Vue app:

```bash
./dev.sh
```

The API is http://127.0.0.1:7001 and the app is http://localhost:5173.

In the app, open Room occupancy, search for an existing room, and choose Register MacBook camera. That writes `ai-occupancy/.device-token` on this Mac. Find the camera index first if you are not sure it is 0:

```bash
cd ai-occupancy
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python cameras.py
```

Terminal 2, with the virtual environment active:

```bash
cd ai-occupancy
source .venv/bin/activate
python monitor.py
```

The first run downloads `yolo26n.pt`. Back in Room occupancy, press Start monitoring on that room. A preview window opens with boxes and confidence. Press `q` in the preview, or press Stop monitoring, to release the camera.

A person entering sends `PERSON_DETECTED`. A person leaving sends `PERSON_LEFT` only after the absence grace period, so one missed frame does not mark the room vacant. If the camera fails, the room becomes camera offline and the saved history is left as it was.
