#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include "esp_camera.h"

// ==========================================
// WIFI
// ==========================================

const char* WIFI_SSID = "Velxio-GUEST";
const char* WIFI_PASSWORD = "";

// ==========================================
// BACKEND
// ==========================================

const char* BASE_URL =
  "http://dianne-unadulterated-subbronchially.ngrok-free.dev";

const char* ROOMS_URL =
  "http://dianne-unadulterated-subbronchially.ngrok-free.dev/api/occupancy/v1/velxio/rooms";

const char* CAMERA_URL =
  "http://dianne-unadulterated-subbronchially.ngrok-free.dev/api/occupancy/v1/velxio/camera";

const char* DEVICE_TOKEN = "596b6d41810a0a818714872617088383952aea7ad8e99c2c9c7362866baff337";

// NOTE: Keep your existing #include lines and configuration constants above this code.

// Forward declaration: Arduino may generate function prototypes before the Room definition.
struct Room;

// Required existing constants: WIFI_SSID, WIFI_PASSWORD, ROOMS_URL, CAMERA_URL, DEVICE_TOKEN.


// ==========================================
// ONBOARD LED
// ==========================================

#define LED_PIN 21

void initializeLED() {
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH); // Active-low LED: OFF
}


void setLED(bool on) {
  digitalWrite(LED_PIN, on ? LOW : HIGH);
}

void blinkLED(int times, int duration = 200) {
  for (int i = 0; i < times; i++) {
    setLED(true);
    delay(duration);
    setLED(false);
    delay(duration);
  }
}

// ==========================================
// CAMERA SETTINGS
// ==========================================

camera_config_t cameraConfig = {
  .pin_pwdn = -1,
  .pin_reset = -1,
  .pin_xclk = 10,
  .pin_sccb_sda = 40,
  .pin_sccb_scl = 39,

  .pin_d7 = 48,
  .pin_d6 = 11,
  .pin_d5 = 12,
  .pin_d4 = 14,
  .pin_d3 = 16,
  .pin_d2 = 18,
  .pin_d1 = 17,
  .pin_d0 = 15,

  .pin_vsync = 38,
  .pin_href = 47,
  .pin_pclk = 13,

  .xclk_freq_hz = 20000000,
  .ledc_timer = LEDC_TIMER_0,
  .ledc_channel = LEDC_CHANNEL_0,

  .pixel_format = PIXFORMAT_JPEG,
  .frame_size = FRAMESIZE_VGA,
  .jpeg_quality = 12,
  .fb_count = 1,
  .fb_location = CAMERA_FB_IN_PSRAM,
  .grab_mode = CAMERA_GRAB_WHEN_EMPTY
};

// ==========================================
// ROOM DATA
// ==========================================

struct Room {
  String id;
  String building;
  String roomNumber;
};

const int MAX_ROOMS = 20;

Room rooms[MAX_ROOMS];
int roomCount = 0;

int currentRoomIndex = 0;

// Capture interval
const unsigned long CAPTURE_INTERVAL = 10000;
unsigned long lastCaptureTime = 0;

// ==========================================
// CAMERA INITIALIZATION
// ==========================================

bool initializeCamera() {

  Serial.println("[CAMERA] Initializing...");

  esp_err_t result = esp_camera_init(&cameraConfig);

  if (result != ESP_OK) {
    Serial.printf(
      "[CAMERA] Initialization failed: 0x%x\n",
      result
    );
    return false;
  }

  Serial.println("[CAMERA] Ready.");
  return true;
}

// ==========================================
// WIFI
// ==========================================

bool connectWiFi() {

  if (WiFi.status() == WL_CONNECTED) {
    return true;
  }

  Serial.println("[WIFI] Connecting...");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long started = millis();

  while (
    WiFi.status() != WL_CONNECTED &&
    millis() - started < 20000
  ) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("\n[WIFI] Connection failed.");
    return false;
  }

  Serial.println("\n[WIFI] Connected.");
  Serial.println(WiFi.localIP());

  return true;
}

// ==========================================
// FETCH ROOMS FROM BACKEND
// ==========================================

bool fetchRooms() {

  if (!connectWiFi()) {
    return false;
  }

  Serial.println("\n[ROOMS] Fetching rooms...");

  WiFiClient client;
  HTTPClient http;

  if (!http.begin(client, ROOMS_URL)) {
    Serial.println("[ROOMS] HTTP initialization failed.");
    return false;
  }

  http.setTimeout(15000);

  http.addHeader("X-Device-Token", DEVICE_TOKEN);
  http.addHeader("ngrok-skip-browser-warning", "1");

  int status = http.GET();

  if (status != 200) {
    Serial.printf("[ROOMS] HTTP error: %d\n", status);

    if (status > 0) {
      Serial.println(http.getString());
    }

    http.end();
    return false;
  }

  String response = http.getString();
  http.end();

  DynamicJsonDocument doc(16384);

  DeserializationError error =
    deserializeJson(doc, response);

  if (error) {
    Serial.print("[ROOMS] JSON parsing failed: ");
    Serial.println(error.c_str());
    return false;
  }

  // Supports:
  // { "data": [ ... ] }
  // { "data": { "rooms": [ ... ] } }
  // { "rooms": [ ... ] }

  JsonArray array;

  if (doc["data"].is<JsonArray>()) {
    array = doc["data"].as<JsonArray>();
  }
  else if (doc["data"]["rooms"].is<JsonArray>()) {
    array = doc["data"]["rooms"].as<JsonArray>();
  }
  else if (doc["rooms"].is<JsonArray>()) {
    array = doc["rooms"].as<JsonArray>();
  }
  else {
    Serial.println("[ROOMS] Could not find room array.");
    Serial.println(response);
    return false;
  }

  roomCount = 0;

  for (JsonObject item : array) {

    if (roomCount >= MAX_ROOMS) {
      break;
    }

    const char* id = item["id"] | "";
    if (strlen(id) == 0) {
      id = item["roomId"] | "";
    }

    if (strlen(id) == 0) {
      continue;
    }

    rooms[roomCount].id = id;

    rooms[roomCount].building =
      item["building"] | "";

    rooms[roomCount].roomNumber =
      item["roomNumber"] | "";

    roomCount++;
  }

  if (roomCount == 0) {
    Serial.println("[ROOMS] No valid rooms found.");
    Serial.println(response);
    return false;
  }

  Serial.printf(
    "\n[ROOMS] Loaded %d rooms:\n",
    roomCount
  );

  for (int i = 0; i < roomCount; i++) {

    Serial.printf(
      "%d. %s - %s (%s)\n",
      i + 1,
      rooms[i].building.c_str(),
      rooms[i].roomNumber.c_str(),
      rooms[i].id.c_str()
    );
  }

  // Start from the first room after refreshing.
  currentRoomIndex = 0;

  return true;
}

// ==========================================
// UPLOAD PHOTO TO SELECTED ROOM
// ==========================================

bool uploadPhoto(camera_fb_t* fb, Room& room) {

  if (!connectWiFi()) {
    return false;
  }

  WiFiClient client;
  HTTPClient http;

  const String boundary =
    "----XIAOESP32CameraBoundary";

  String note =
    "Velxio camera - " +
    room.building + " - " +
    room.roomNumber;

  String bodyStart =
    "--" + boundary + "\r\n"
    "Content-Disposition: form-data; name=\"roomId\"\r\n\r\n" +
    room.id + "\r\n" +

    "--" + boundary + "\r\n"
    "Content-Disposition: form-data; name=\"note\"\r\n\r\n" +
    note + "\r\n" +

    "--" + boundary + "\r\n"
    "Content-Disposition: form-data; name=\"frame\"; filename=\"frame.jpg\"\r\n"
    "Content-Type: image/jpeg\r\n\r\n";

  String bodyEnd =
    "\r\n--" + boundary + "--\r\n";

  size_t totalLength =
    bodyStart.length() +
    fb->len +
    bodyEnd.length();

  uint8_t* body = (uint8_t*)malloc(totalLength);

  if (!body) {
    Serial.println("[API] Memory allocation failed.");
    return false;
  }

  size_t offset = 0;

  memcpy(
    body + offset,
    bodyStart.c_str(),
    bodyStart.length()
  );

  offset += bodyStart.length();

  memcpy(
    body + offset,
    fb->buf,
    fb->len
  );

  offset += fb->len;

  memcpy(
    body + offset,
    bodyEnd.c_str(),
    bodyEnd.length()
  );

  Serial.println("\n[API] Uploading photo...");
  Serial.printf("[API] Room: %s - %s\n",
    room.building.c_str(),
    room.roomNumber.c_str()
  );

  bool started = http.begin(client, CAMERA_URL);

  if (!started) {
    free(body);
    return false;
  }

  http.setTimeout(20000);

  http.addHeader(
    "Content-Type",
    "multipart/form-data; boundary=" + boundary
  );

  http.addHeader("X-Device-Token", DEVICE_TOKEN);
  http.addHeader("ngrok-skip-browser-warning", "1");

  int status = http.POST(body, totalLength);

  Serial.printf("[API] HTTP status: %d\n", status);

bool success = false;

if (status > 0) {

  String response = http.getString();

  Serial.println("[API] Response:");
  Serial.println(response);

  if (status >= 200 && status < 300) {

    DynamicJsonDocument doc(8192);

    DeserializationError error =
      deserializeJson(doc, response);

    if (!error) {

      if (!doc["success"].as<bool>() || !doc["data"].is<JsonObject>()) {
        Serial.println("[AI] API response is missing success/data fields.");
        blinkLED(3, 100);
        http.end();
        free(body);
        return false;
      }

      JsonObject data = doc["data"].as<JsonObject>();

      bool personDetected =
        data["person"] | false;

      float confidence =
        data["confidence"] | 0.0;

      const char* eventType =
        data["eventType"] | "";

      Serial.println("\n[AI RESULT]");
      Serial.printf(
        "Person detected: %s\n",
        personDetected ? "YES" : "NO"
      );

      Serial.printf(
        "Confidence: %.2f%%\n",
        confidence * 100
      );

      Serial.printf(
        "Event: %s\n",
        eventType
      );

      // LED decisions
      if (personDetected && confidence >= 0.70) {

        Serial.println("[LED] GREEN - PERSON DETECTED");

        setLED(true);
      }
      else if (personDetected) {

        Serial.println("[LED] LOW CONFIDENCE");

        blinkLED(2, 300);
      }
      else {

        Serial.println("[LED] OFF - NO PERSON");

        setLED(false);
      }

      success = true;
    }
    else {
      Serial.println("[AI] Invalid JSON response.");
      blinkLED(3, 100);
    }
  }
}
else {
  Serial.println(http.errorToString(status));

  // API failure indication
  blinkLED(5, 100);
}

  http.end();
  free(body);

  return success;
}

// ==========================================
// CAPTURE AND UPLOAD
// ==========================================

void captureAndUpload() {

  if (roomCount == 0) {
    Serial.println("[ROOMS] No rooms loaded.");
    return;
  }

  Room& room = rooms[currentRoomIndex];

  Serial.println("\n================================");
  Serial.println("CAMERA CAPTURE");
  Serial.println("================================");

  Serial.printf(
    "[ROOM] %d/%d: %s - %s\n",
    currentRoomIndex + 1,
    roomCount,
    room.building.c_str(),
    room.roomNumber.c_str()
  );

  camera_fb_t* fb = esp_camera_fb_get();

  if (!fb) {
    Serial.println("[CAMERA] Capture failed.");
    return;
  }

  Serial.printf(
    "[CAMERA] Captured %u bytes\n",
    (unsigned int)fb->len
  );

  bool uploaded = uploadPhoto(fb, room);

  esp_camera_fb_return(fb);

  if (uploaded) {

    Serial.println("[SUCCESS] Photo uploaded.");

    // Advance only after successful upload.
    currentRoomIndex++;

    if (currentRoomIndex >= roomCount) {
      currentRoomIndex = 0;
      Serial.println("[ROOMS] Completed one full cycle.");
    }

  }
  else {
    Serial.println(
      "[ERROR] Upload failed. Will retry the same room."
    );
  }
}

// ==========================================
// SETUP
// ==========================================

void setup() {

  Serial.begin(115200);
  delay(1000);

  initializeLED();
  setLED(false);

  Serial.println("\nSMART CAMPUS CAMERA");
  Serial.println("XIAO ESP32-S3 / VELXIO");

  if (!connectWiFi()) {
    return;
  }

  if (!initializeCamera()) {
    return;
  }

  if (!fetchRooms()) {
    Serial.println("[ROOMS] Initial fetch failed.");
    Serial.println("Restart or refresh the room list.");
    return;
  }

  Serial.println("\n[SYSTEM] Camera uploader ready.");
  Serial.println("[SYSTEM] One photo every 10 seconds.");
}

// ==========================================
// LOOP
// ==========================================

void loop() {

  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
  }

  if (
    millis() - lastCaptureTime >= CAPTURE_INTERVAL
  ) {

    lastCaptureTime = millis();

    if (roomCount == 0) {
      fetchRooms();
    }
    else {
      captureAndUpload();
    }
  }

  delay(20);
}
