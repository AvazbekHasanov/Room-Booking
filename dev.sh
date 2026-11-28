#!/usr/bin/env bash
# One command for a new computer: database, website, API, and camera software.
# From the project folder: ./dev.sh
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
db_name="room_booking_ai"
log_dir="$root/.run"

say() {
  printf '\n%s\n' "$1"
}

die() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || die "$2"
}

port_busy() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else
    return 1
  fi
}

env_value() {
  local key="$1"
  local file="$2"
  local line
  line="$(grep -E "^${key}=" "$file" | tail -n 1 || true)"
  printf '%s' "${line#*=}"
}

ensure_postgres() {
  if pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
    return 0
  fi
  say "PostgreSQL is not running. Trying to start it..."
  if command -v brew >/dev/null 2>&1; then
    brew services start postgresql@16 >/dev/null 2>&1 || true
    brew services start postgresql@14 >/dev/null 2>&1 || true
    brew services start postgresql >/dev/null 2>&1 || true
  elif command -v systemctl >/dev/null 2>&1; then
    systemctl start postgresql >/dev/null 2>&1 || true
  fi
  local attempt
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  die "PostgreSQL is not running. Install it from https://postgresapp.com or with Homebrew (brew install postgresql@16), start it, then run ./dev.sh again."
}

ensure_database() {
  if psql -h 127.0.0.1 -p 5432 -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '${db_name}'" | grep -q 1; then
    say "Database ${db_name} is already there."
    return 0
  fi
  say "Creating database ${db_name}..."
  createdb -h 127.0.0.1 -p 5432 "$db_name"
}

apply_database() {
  local url="postgresql://${USER}@127.0.0.1:5432/${db_name}"
  local has_rooms
  has_rooms="$(psql "$url" -tAc "SELECT to_regclass('public.rooms') IS NOT NULL")"
  if [[ "$has_rooms" != "t" ]]; then
    say "Creating all database tables..."
    psql "$url" -v ON_ERROR_STOP=1 -f "$root/backend/db/schema.sql" >/dev/null
  else
    say "Database tables are already created."
  fi
  say "Checking starter data..."
  psql "$url" -v ON_ERROR_STOP=1 -f "$root/backend/db/seed.sql" >/dev/null
  psql "$url" -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL
  local already_current
  already_current="$(psql "$url" -tAc "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'occupancy_settings' AND column_name = 'early_finish_vacancy_minutes')")"
  local file name applied
  for file in "$root"/backend/db/migrations/*.sql; do
    [[ -f "$file" ]] || continue
    name="$(basename "$file")"
    applied="$(psql "$url" -tAc "SELECT 1 FROM schema_migrations WHERE filename = '${name}'")"
    if [[ "$applied" == "1" ]]; then
      continue
    fi
    if [[ "$already_current" == "t" ]]; then
      psql "$url" -v ON_ERROR_STOP=1 -c "INSERT INTO schema_migrations (filename) VALUES ('${name}') ON CONFLICT DO NOTHING" >/dev/null
      continue
    fi
    say "Updating database ($name)..."
    psql "$url" -v ON_ERROR_STOP=1 -f "$file" >/dev/null
    psql "$url" -v ON_ERROR_STOP=1 -c "INSERT INTO schema_migrations (filename) VALUES ('${name}') ON CONFLICT DO NOTHING" >/dev/null
  done
}

ensure_backend_env() {
  local file="$root/backend/.env"
  if [[ -f "$file" ]]; then
    return 0
  fi
  say "Creating backend/.env for this computer..."
  local jwt token
  jwt="$(openssl rand -hex 32)"
  token="$(openssl rand -hex 32)"
  cat >"$file" <<EOF
PORT=7001
DATABASE_URL=postgresql://${USER}@127.0.0.1:5432/${db_name}
JWT_SECRET=${jwt}
ADMIN_EMAIL=admin@room.university
ADMIN_PASSWORD=CampusAdmin2026
APP_TIMEZONE=Europe/Vienna
UPLOAD_ROOT=uploads
NODE_ENV=development
VELXIO_DEVICE_TOKEN=${token}
EOF
  chmod 600 "$file"
}

ensure_ai_env() {
  local file="$root/ai-occupancy/.env"
  if [[ -f "$file" ]]; then
    return 0
  fi
  cp "$root/ai-occupancy/.env.example" "$file"
}

install_node_apps() {
  if [[ ! -d "$root/backend/node_modules" ]]; then
    say "Installing the API (first time only, this can take a few minutes)..."
    (cd "$root/backend" && npm install)
  fi
  if [[ ! -d "$root/frontend/node_modules" ]]; then
    say "Installing the website (first time only)..."
    (cd "$root/frontend" && npm install)
  fi
}

install_ai() {
  local python="$root/ai-occupancy/.venv/bin/python"
  if [[ ! -x "$python" ]]; then
    say "Creating the camera Python environment..."
    python3 -m venv "$root/ai-occupancy/.venv"
  fi
  if ! "$python" -c "import ultralytics, cv2" >/dev/null 2>&1; then
    say "Installing camera detection software (first time only, this is a large download)..."
    "$root/ai-occupancy/.venv/bin/pip" install --upgrade pip
    "$root/ai-occupancy/.venv/bin/pip" install -r "$root/ai-occupancy/requirements.txt"
  fi
  if [[ ! -f "$root/ai-occupancy/yolo26n.pt" ]]; then
    say "Downloading the person-detection model (first time only)..."
    (cd "$root/ai-occupancy" && "$python" -c "from ultralytics import YOLO; YOLO('yolo26n.pt')")
  fi
}

prefix() {
  local name="$1"
  while IFS= read -r line || [[ -n "$line" ]]; do
    printf '%s | %s\n' "$name" "$line"
  done
}

cleanup() {
  trap - INT TERM EXIT
  if [[ -n "${browser_pid:-}" ]]; then
    kill "$browser_pid" >/dev/null 2>&1 || true
  fi
  kill 0 >/dev/null 2>&1 || true
}
trap cleanup INT TERM EXIT

need node "Node.js is missing. Install the LTS version from https://nodejs.org and run ./dev.sh again."
need npm "npm is missing. Reinstall Node.js from https://nodejs.org and run ./dev.sh again."
need python3 "Python 3 is missing. Install it from https://www.python.org and run ./dev.sh again."
need psql "PostgreSQL is missing. Install it from https://postgresapp.com or with: brew install postgresql@16"
need createdb "PostgreSQL command-line tools are missing. Install PostgreSQL, then run ./dev.sh again."
need openssl "openssl is missing, so the first-time passwords cannot be created."

node_major="$(node -p "process.versions.node.split('.')[0]")"
if [[ "$node_major" -lt 20 ]]; then
  die "Node.js 20 or newer is required. You have $(node -v). Install the current LTS from https://nodejs.org"
fi

if port_busy 7001 || port_busy 5173; then
  die "The project already seems to be running (port 7001 or 5173 is in use). Stop that window with Ctrl+C, then run ./dev.sh again."
fi

ensure_postgres
ensure_backend_env
ensure_database
apply_database
ensure_ai_env
install_node_apps
install_ai

admin_email="$(env_value ADMIN_EMAIL "$root/backend/.env")"
admin_password="$(env_value ADMIN_PASSWORD "$root/backend/.env")"

mkdir -p "$log_dir"
say "Starting the API, the website, and the camera agent."
echo "Leave this window open. Press Ctrl+C to stop everything."
echo
echo "Website   http://localhost:5173"
echo "API       http://localhost:7001"
echo "Sign in   ${admin_email}"
echo "Password  ${admin_password}"
echo
echo "The camera window starts after you sign in, open Room occupancy,"
echo "and press Register MacBook camera on a room. Until then the agent waits."
echo "Velxio frames are scored by the API using the model downloaded above."
echo

(
  cd "$root/backend"
  npm run dev
) 2>&1 | prefix "API" &

(
  cd "$root/frontend"
  npm run dev
) 2>&1 | prefix "WEB" &

(
  cd "$root/ai-occupancy"
  # shellcheck disable=SC1091
  source .venv/bin/activate
  announced=0
  while true; do
    if [[ -f .device-token ]]; then
      echo "MacBook camera agent starting."
      python monitor.py || echo "Camera agent stopped. It will try again in 5 seconds."
      sleep 5
    else
      if [[ "$announced" -eq 0 ]]; then
        echo "Camera agent is ready and waiting for a room registration."
        announced=1
      fi
      sleep 3
    fi
  done
) 2>&1 | prefix "CAMERA" &

(
  attempt=0
  while [[ "$attempt" -lt 60 ]]; do
    if curl -fsS "http://127.0.0.1:5173" >/dev/null 2>&1; then
      if command -v open >/dev/null 2>&1; then
        open "http://localhost:5173" >/dev/null 2>&1 || true
      elif command -v xdg-open >/dev/null 2>&1; then
        xdg-open "http://localhost:5173" >/dev/null 2>&1 || true
      fi
      exit 0
    fi
    attempt=$((attempt + 1))
    sleep 1
  done
) &
browser_pid=$!

wait
