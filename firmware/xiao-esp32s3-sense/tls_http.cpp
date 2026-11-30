#include "tls_http.h"

static const char *ALPN_PROTOS[] = {"http/1.1", nullptr};

struct TlsCtx {
  WiFiClient client;
  mbedtls_ssl_context ssl;
  mbedtls_ssl_config conf;
  mbedtls_entropy_context entropy;
  mbedtls_ctr_drbg_context drbg;
};

static int bioSend(void *ctx, const unsigned char *buf, size_t len) {
  WiFiClient *client = static_cast<WiFiClient *>(ctx);
  size_t written = client->write(buf, len);
  if (written == 0) {
    return MBEDTLS_ERR_SSL_WANT_WRITE;
  }
  return static_cast<int>(written);
}

static int bioRecv(void *ctx, unsigned char *buf, size_t len) {
  WiFiClient *client = static_cast<WiFiClient *>(ctx);
  if (client->available() <= 0) {
    if (!client->connected()) {
      return MBEDTLS_ERR_NET_CONN_RESET;
    }
    return MBEDTLS_ERR_SSL_WANT_READ;
  }

  int read = client->read(buf, len);
  if (read > 0) {
    return read;
  }
  if (!client->connected()) {
    return MBEDTLS_ERR_NET_CONN_RESET;
  }
  return MBEDTLS_ERR_SSL_WANT_READ;
}

static void logMbedtls(const char *what, int code) {
  char text[96];
  mbedtls_strerror(code, text, sizeof(text));
  Serial.printf("[TLS] %s: %d (%s)\n", what, code, text);
}

static void closeTls(TlsCtx *ctx) {
  if (ctx == nullptr) {
    return;
  }
  ctx->client.stop();
  mbedtls_ssl_free(&ctx->ssl);
  mbedtls_ssl_config_free(&ctx->conf);
  mbedtls_ctr_drbg_free(&ctx->drbg);
  mbedtls_entropy_free(&ctx->entropy);
  delete ctx;
}

static bool writeAll(mbedtls_ssl_context *ssl, const uint8_t *data, size_t len) {
  size_t offset = 0;
  unsigned long started = millis();

  while (offset < len) {
    if (millis() - started > 20000) {
      Serial.println("[TLS] Send timed out.");
      return false;
    }

    int written = mbedtls_ssl_write(ssl, data + offset, len - offset);
    if (written > 0) {
      offset += static_cast<size_t>(written);
      continue;
    }
    if (written == MBEDTLS_ERR_SSL_WANT_READ || written == MBEDTLS_ERR_SSL_WANT_WRITE) {
      delay(10);
      continue;
    }
    logMbedtls("send failed", written);
    return false;
  }

  return true;
}

static bool handshake(TlsCtx *ctx) {
  unsigned long started = millis();

  while (true) {
    int result = mbedtls_ssl_handshake(&ctx->ssl);
    if (result == 0) {
      Serial.printf(
        "[TLS] Connected with %s / %s\n",
        mbedtls_ssl_get_version(&ctx->ssl),
        mbedtls_ssl_get_ciphersuite(&ctx->ssl)
      );
      return true;
    }
    if (result != MBEDTLS_ERR_SSL_WANT_READ && result != MBEDTLS_ERR_SSL_WANT_WRITE) {
      logMbedtls("handshake failed", result);
      return false;
    }
    if (millis() - started > 20000) {
      Serial.println("[TLS] Handshake timed out.");
      return false;
    }
    delay(10);
  }
}

static int headerValue(const String &headers, const char *name, String &value) {
  String lower = headers;
  lower.toLowerCase();
  String needle = String("\r\n") + name + ":";
  needle.toLowerCase();
  int at = lower.indexOf(needle);
  if (at < 0) {
    needle = String(name) + ":";
    needle.toLowerCase();
    if (!lower.startsWith(needle)) {
      return -1;
    }
    at = 0;
  } else {
    at += 2;
  }

  int lineEnd = headers.indexOf("\r\n", at);
  if (lineEnd < 0) {
    lineEnd = headers.length();
  }
  int colon = headers.indexOf(':', at);
  value = headers.substring(colon + 1, lineEnd);
  value.trim();
  return colon;
}

static bool decodeChunked(const String &encoded, String &out) {
  size_t index = 0;
  out = "";

  while (index < encoded.length()) {
    int lineEnd = encoded.indexOf("\r\n", index);
    if (lineEnd < 0) {
      return false;
    }

    int size = strtol(encoded.c_str() + index, nullptr, 16);
    index = static_cast<size_t>(lineEnd) + 2;
    if (size == 0) {
      return true;
    }
    if (index + static_cast<size_t>(size) + 2 > encoded.length()) {
      return false;
    }
    out += encoded.substring(index, index + size);
    index += static_cast<size_t>(size) + 2;
  }

  return false;
}

static bool readResponse(mbedtls_ssl_context *ssl, TlsResponse &out) {
  String raw;
  raw.reserve(1024);
  uint8_t buf[512];
  unsigned long started = millis();
  int headerEnd = -1;
  int contentLength = -1;
  bool chunked = false;

  while (millis() - started < 20000 && raw.length() < 20000) {
    int read = mbedtls_ssl_read(ssl, buf, sizeof(buf));
    if (read == MBEDTLS_ERR_SSL_WANT_READ || read == MBEDTLS_ERR_SSL_WANT_WRITE) {
      delay(10);
      continue;
    }

    bool closed = read == 0 ||
      read == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY ||
      read == MBEDTLS_ERR_NET_CONN_RESET ||
      read == MBEDTLS_ERR_SSL_CONN_EOF;

    if (read > 0) {
      for (int i = 0; i < read; i++) {
        raw += static_cast<char>(buf[i]);
      }
    } else if (!closed) {
      logMbedtls("read failed", read);
      return false;
    }

    if (headerEnd < 0) {
      headerEnd = raw.indexOf("\r\n\r\n");
      if (headerEnd >= 0) {
        String headers = raw.substring(0, headerEnd);
        int space = headers.indexOf(' ');
        out.status = space >= 0 ? headers.substring(space + 1).toInt() : 0;

        String value;
        if (headerValue(headers, "Content-Length", value) >= 0) {
          contentLength = value.toInt();
        }
        if (headerValue(headers, "Transfer-Encoding", value) >= 0) {
          value.toLowerCase();
          chunked = value.indexOf("chunked") >= 0;
        }
      }
    }

    if (headerEnd >= 0) {
      String encoded = raw.substring(headerEnd + 4);
      if (chunked) {
        if (decodeChunked(encoded, out.body)) {
          return true;
        }
      } else if (contentLength >= 0 && encoded.length() >= contentLength) {
        out.body = encoded.substring(0, contentLength);
        return true;
      } else if (closed) {
        out.body = encoded;
        return out.status > 0;
      }
    }

    if (closed) {
      return false;
    }
  }

  Serial.println("[TLS] Response timed out.");
  return false;
}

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
) {
  out.status = 0;
  out.body = "";

  Serial.printf("[TLS] Free heap %u\n", ESP.getFreeHeap());

  TlsCtx *ctx = new TlsCtx();
  if (ctx == nullptr) {
    Serial.println("[TLS] Not enough memory.");
    return false;
  }

  mbedtls_ssl_init(&ctx->ssl);
  mbedtls_ssl_config_init(&ctx->conf);
  mbedtls_entropy_init(&ctx->entropy);
  mbedtls_ctr_drbg_init(&ctx->drbg);

  bool ok = false;
  const char *seed = "xiao-cam";
  int result = mbedtls_ctr_drbg_seed(
    &ctx->drbg,
    mbedtls_entropy_func,
    &ctx->entropy,
    reinterpret_cast<const unsigned char *>(seed),
    strlen(seed)
  );
  if (result != 0) {
    logMbedtls("rng seed failed", result);
    closeTls(ctx);
    return false;
  }

  result = mbedtls_ssl_config_defaults(
    &ctx->conf,
    MBEDTLS_SSL_IS_CLIENT,
    MBEDTLS_SSL_TRANSPORT_STREAM,
    MBEDTLS_SSL_PRESET_DEFAULT
  );
  if (result != 0) {
    logMbedtls("ssl config failed", result);
    closeTls(ctx);
    return false;
  }

  mbedtls_ssl_conf_authmode(&ctx->conf, MBEDTLS_SSL_VERIFY_NONE);
  mbedtls_ssl_conf_rng(&ctx->conf, mbedtls_ctr_drbg_random, &ctx->drbg);
#if MBEDTLS_VERSION_NUMBER >= 0x03020000
  mbedtls_ssl_conf_min_tls_version(&ctx->conf, MBEDTLS_SSL_VERSION_TLS1_2);
  mbedtls_ssl_conf_max_tls_version(&ctx->conf, MBEDTLS_SSL_VERSION_TLS1_2);
#endif
  mbedtls_ssl_conf_alpn_protocols(&ctx->conf, ALPN_PROTOS);

  result = mbedtls_ssl_setup(&ctx->ssl, &ctx->conf);
  if (result != 0) {
    logMbedtls("ssl setup failed", result);
    closeTls(ctx);
    return false;
  }

  result = mbedtls_ssl_set_hostname(&ctx->ssl, host);
  if (result != 0) {
    logMbedtls("sni failed", result);
    closeTls(ctx);
    return false;
  }

  ctx->client.setTimeout(20000);
  if (!ctx->client.connect(host, 443)) {
    Serial.println("[TLS] TCP connection failed.");
    closeTls(ctx);
    return false;
  }

  mbedtls_ssl_set_bio(&ctx->ssl, &ctx->client, bioSend, bioRecv, nullptr);

  if (!handshake(ctx)) {
    closeTls(ctx);
    return false;
  }

  size_t contentLength = 0;
  for (int i = 0; i < partCount; i++) {
    contentLength += partLengths[i];
  }

  String request;
  request.reserve(384);
  request += method;
  request += " ";
  request += path;
  request += " HTTP/1.1\r\nHost: ";
  request += host;
  request += "\r\nUser-Agent: xiao-esp32s3\r\nAccept: application/json\r\nConnection: close\r\n";
  if (extraHeaders != nullptr) {
    request += extraHeaders;
  }
  if (contentType != nullptr) {
    request += "Content-Type: ";
    request += contentType;
    request += "\r\nContent-Length: ";
    request += String(contentLength);
    request += "\r\n";
  }
  request += "\r\n";

  ok = writeAll(
    &ctx->ssl,
    reinterpret_cast<const uint8_t *>(request.c_str()),
    request.length()
  );

  for (int i = 0; ok && i < partCount; i++) {
    if (partLengths[i] == 0) {
      continue;
    }
    ok = writeAll(&ctx->ssl, parts[i], partLengths[i]);
  }

  if (ok) {
    ok = readResponse(&ctx->ssl, out);
  }

  closeTls(ctx);
  return ok;
}
