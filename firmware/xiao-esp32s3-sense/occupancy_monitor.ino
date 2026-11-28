// XIAO ESP32-S3 Sense occupancy monitor.
//
// Layers:
//   captureFrame()   camera (esp_camera). On Velxio this returns a real frame
//                    from the webcam or a synthetic scene.
//   detectPerson()   presence decision. This sketch does NOT run a neural model.
//                    Velxio does not include a person-detection model, and its
//                    Wi-Fi (Velxio-GUEST) stays inside the browser, so a sketch
//                    cannot reach the room-booking API. Presence here is a
//                    synthetic signal (serial command or PRESENCE_PIN).
//                    On a physical board, replace detectPerson() with the
//                    SenseCraft person model and set SOURCE to REAL_DEVICE and
//                    INFERENCE_MODE to REAL_INFERENCE.
//   publishEvent()   HTTPS/HTTP POST of occupancy metadata. No image is uploaded.
//
// Serial commands: PRESENT, ABSENT, HEARTBEAT

#include <WiFi.h>
#include <HTTPClient.h>

static const char *WIFI_SSID = "Velxio-GUEST";
static const char *WIFI_PASSWORD = "";
static const char *API_BASE = "http://127.0.0.1:7001/api/occupancy/v1";
static const char *DEVICE_TOKEN = "replace-with-device-token";
static const char *DEVICE_ID = "replace-with-device-id";
static const char *SOURCE = "SIMULATOR";
static const char *INFERENCE_MODE = "SYNTHETIC_SIGNAL";
static const int PRESENCE_PIN = D0;
static const unsigned long PERIODIC_MS = 300000;

bool personPresent = false;
bool announced = false;
unsigned long lastSent = 0;

bool captureFrame() {
  // Velxio: esp_camera_fb_get() returns the current camera frame.
  // This reference sketch does not keep the JPEG. A physical model would
  // read that buffer inside detectPerson() and then return the buffer.
  return true;
}

bool detectPerson() {
  // Synthetic signal. Not a camera inference result.
  return digitalRead(PRESENCE_PIN) == HIGH || personPresent;
}

void publishEvent(bool present) {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  http.begin(String(API_BASE) + "/devices/events");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", DEVICE_TOKEN);
  String body = String("{\"eventType\":\"") +
                (present ? "PERSON_DETECTED" : "NO_PERSON_DETECTED") +
                "\",\"detectedAt\":\"" + isoNow() +
                "\",\"source\":\"" + SOURCE +
                "\",\"inferenceMode\":\"" + INFERENCE_MODE + "\"}";
  http.POST(body);
  http.end();
  lastSent = millis();
  announced = true;
}

void publishHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  http.begin(String(API_BASE) + "/devices/" + DEVICE_ID + "/heartbeat");
  http.addHeader("X-Device-Token", DEVICE_TOKEN);
  http.POST("{}");
  http.end();
}

String isoNow() {
  // The emulator clock is good enough for a prototype. A physical device
  // should format an NTP timestamp instead.
  return String("2026-01-01T00:00:00Z");
}

void setup() {
  Serial.begin(115200);
  pinMode(PRESENCE_PIN, INPUT_PULLDOWN);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void loop() {
  captureFrame();
  if (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    if (line == "PRESENT") personPresent = true;
    if (line == "ABSENT") personPresent = false;
    if (line == "HEARTBEAT") publishHeartbeat();
  }
  bool present = detectPerson();
  bool changed = !announced || present != personPresent;
  if (changed || millis() - lastSent > PERIODIC_MS) {
    personPresent = present;
    publishEvent(present);
    publishHeartbeat();
  }
  delay(1000);
}
