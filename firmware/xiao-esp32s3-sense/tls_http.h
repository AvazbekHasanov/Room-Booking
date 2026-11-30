#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <mbedtls/ctr_drbg.h>
#include <mbedtls/entropy.h>
#include <mbedtls/error.h>
#include <mbedtls/net_sockets.h>
#include <mbedtls/ssl.h>
#include <mbedtls/version.h>

// HTTPClient's secure client gets a fatal alert (-30592) from the ngrok edge.
// This client offers TLS 1.2 only and sets SNI after mbedtls_ssl_setup().

struct TlsResponse {
  int status;
  String body;
};

bool tlsRequest(
  const char *host,
  const char *method,
  const char *path,
  const char *contentType,
  const uint8_t *const *parts,
  const size_t *partLengths,
  int partCount,
  const char *extraHeaders,
  TlsResponse &out
);
