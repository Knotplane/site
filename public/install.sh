#!/usr/bin/env bash
# Knotplane bootstrap installer. See README.md before using this script.
set -Eeuo pipefail
IFS=$'\n\t'

readonly INSTALL_ROOT="/opt/knotplane"
readonly CONFIG_ROOT="/etc/knotplane"
readonly HOST_ENV="${CONFIG_ROOT}/host.env"
readonly INSTALL_MARKER="${CONFIG_ROOT}/.installing"
readonly DEFAULT_MANIFEST_URL="https://knotplane.tah5882.dev/releases/stable.env"
readonly MINIMUM_MEMORY_KIB=$((4 * 1024 * 1024))
readonly MINIMUM_DISK_KIB=$((20 * 1024 * 1024))

CORE_REF="${KNOTPLANE_CORE_REF:-}"
SOURCE_URL="${KNOTPLANE_CORE_SOURCE_URL:-}"
SOURCE_SHA256="${KNOTPLANE_CORE_SOURCE_SHA256:-}"
HOST_COMMAND_URL="${KNOTPLANE_HOST_COMMAND_URL:-}"
HOST_COMMAND_SHA256="${KNOTPLANE_HOST_COMMAND_SHA256:-}"
MANIFEST_URL="${KNOTPLANE_RELEASE_MANIFEST_URL:-$DEFAULT_MANIFEST_URL}"
DRY_RUN=0
SKIP_RESOURCE_CHECK=0
RESUME=0
NEW_INSTALL=0
START_ATTEMPTED=0
RELEASE_DIR=""
HOST_ENV_WRITTEN=0
HOST_COMMAND_INSTALLED=0
HOST_COMMAND_PREEXISTED=0
INSTALL_MARKER_WRITTEN=0
WORK_DIR=""

say() { printf '%s\n' "[knotplane] $*"; }
fail() { printf '%s\n' "[knotplane] error: $*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Installs one fixed Knotplane core source release on Ubuntu 24.04.

Options:
  --core-ref SHA              40 to 64 lowercase hexadecimal Git commit ID
  --source-url HTTPS_URL      release source archive URL
  --source-sha256 SHA256      archive SHA-256 checksum
  --host-command-url HTTPS_URL  host command URL (normally read from manifest)
  --host-command-sha256 SHA256  host command SHA-256 (normally read from manifest)
  --manifest-url HTTPS_URL    release manifest URL when source values are omitted
  --dry-run                   validate the requested plan without changing the host
  --skip-resource-check       skip memory and disk capacity checks
  --help                      show this help

The release manifest contains the fixed source URL, commit ID, and SHA-256,
plus the checksum-addressed host command.
EOF
}

require_value() {
  local option="$1" value="${2:-}"
  [[ -n "$value" ]] || fail "$option requires a value"
}

parse_args() {
  while (($#)); do
    case "$1" in
      --core-ref) require_value "$1" "${2:-}"; CORE_REF="$2"; shift 2 ;;
      --source-url) require_value "$1" "${2:-}"; SOURCE_URL="$2"; shift 2 ;;
      --source-sha256) require_value "$1" "${2:-}"; SOURCE_SHA256="$2"; shift 2 ;;
      --host-command-url) require_value "$1" "${2:-}"; HOST_COMMAND_URL="$2"; shift 2 ;;
      --host-command-sha256) require_value "$1" "${2:-}"; HOST_COMMAND_SHA256="$2"; shift 2 ;;
      --manifest-url) require_value "$1" "${2:-}"; MANIFEST_URL="$2"; shift 2 ;;
      --dry-run) DRY_RUN=1; shift ;;
      --skip-resource-check) SKIP_RESOURCE_CHECK=1; shift ;;
      --help) usage; exit 0 ;;
      *) fail "unknown option: $1" ;;
    esac
  done
}

is_https_url() {
  [[ "$1" =~ ^https://[^[:space:]]+$ ]]
}

is_core_archive_url() {
  [[ "$1" =~ ^https://codeload\.github\.com/Knotplane/core/tar\.gz/[0-9a-f]{40,64}$ ]] ||
    [[ "$1" =~ ^https://github\.com/Knotplane/core/archive/[0-9a-f]{40,64}\.tar\.gz$ ]]
}

validate_release_values() {
  [[ "$CORE_REF" =~ ^[0-9a-f]{40,64}$ ]] || fail "core ref must be a full lowercase Git commit ID"
  is_https_url "$SOURCE_URL" || fail "source URL must be HTTPS"
  is_core_archive_url "$SOURCE_URL" || fail "source URL must be a fixed HTTPS Knotplane/core archive"
  [[ "$SOURCE_SHA256" =~ ^[0-9a-f]{64}$ ]] || fail "source checksum must be 64 lowercase hexadecimal characters"
}

validate_host_command_values() {
  [[ "$HOST_COMMAND_SHA256" =~ ^[0-9a-f]{64}$ ]] || fail "host command checksum must be 64 lowercase hexadecimal characters"
  [[ "$HOST_COMMAND_URL" == "https://knotplane.tah5882.dev/releases/${HOST_COMMAND_SHA256}/knotplane-host" ]] || fail "host command URL must be the checksum-addressed Knotplane release artifact"
}

manifest_value() {
  local file="$1" key="$2" value
  value="$(awk -F= -v expected="$key" '$1 == expected { if (seen++) exit 2; print substr($0, length(expected) + 2) }' "$file")" || fail "release manifest has duplicate $key"
  [[ -n "$value" ]] || fail "release manifest is missing $key"
  printf '%s' "$value"
}

validate_manifest() {
  local manifest="$1"
  awk -F= '
    BEGIN {
      valid = 1
      expected["KNOTPLANE_CORE_REF"] = 1
      expected["KNOTPLANE_CORE_SOURCE_URL"] = 1
      expected["KNOTPLANE_CORE_SOURCE_SHA256"] = 1
      expected["KNOTPLANE_HOST_COMMAND_URL"] = 1
      expected["KNOTPLANE_HOST_COMMAND_SHA256"] = 1
    }
    $0 !~ /^[A-Z0-9_]+=[^[:space:]]+$/ { valid = 0; next }
    !($1 in expected) { valid = 0; next }
    ++seen[$1] != 1 { valid = 0 }
    END {
      for (key in expected) if (seen[key] != 1) valid = 0
      exit valid ? 0 : 1
    }
  ' "$manifest" || fail "release manifest must contain exactly the supported data-only entries"
}

load_manifest() {
  local manifest
  is_https_url "$MANIFEST_URL" || fail "manifest URL must be HTTPS"
  command -v curl >/dev/null 2>&1 || fail "curl is required to download the release manifest"
  manifest="$(mktemp)"
  trap 'rm -f "$manifest"' RETURN
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$MANIFEST_URL" --output "$manifest"
  [[ "$(wc -c < "$manifest")" -le 4096 ]] || fail "release manifest is too large"
  validate_manifest "$manifest"
  CORE_REF="$(manifest_value "$manifest" KNOTPLANE_CORE_REF)"
  SOURCE_URL="$(manifest_value "$manifest" KNOTPLANE_CORE_SOURCE_URL)"
  SOURCE_SHA256="$(manifest_value "$manifest" KNOTPLANE_CORE_SOURCE_SHA256)"
  HOST_COMMAND_URL="$(manifest_value "$manifest" KNOTPLANE_HOST_COMMAND_URL)"
  HOST_COMMAND_SHA256="$(manifest_value "$manifest" KNOTPLANE_HOST_COMMAND_SHA256)"
  rm -f "$manifest"
  trap - RETURN
}

load_host_command_values_from_manifest() {
  local manifest
  is_https_url "$MANIFEST_URL" || fail "manifest URL must be HTTPS"
  command -v curl >/dev/null 2>&1 || fail "curl is required to download the release manifest"
  manifest="$(mktemp)"
  trap 'rm -f "$manifest"' RETURN
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$MANIFEST_URL" --output "$manifest"
  [[ "$(wc -c < "$manifest")" -le 4096 ]] || fail "release manifest is too large"
  validate_manifest "$manifest"
  HOST_COMMAND_URL="$(manifest_value "$manifest" KNOTPLANE_HOST_COMMAND_URL)"
  HOST_COMMAND_SHA256="$(manifest_value "$manifest" KNOTPLANE_HOST_COMMAND_SHA256)"
  rm -f "$manifest"
  trap - RETURN
}

detect_platform() {
  local os_release="/etc/os-release" distro version
  # A dry-run may point at a fixture so automated checks do not impersonate
  # another operating system during a real installation.
  if ((DRY_RUN)) && [[ -n "${KNOTPLANE_OS_RELEASE_FILE:-}" ]]; then
    os_release="$KNOTPLANE_OS_RELEASE_FILE"
  fi
  [[ -r "$os_release" ]] || fail "only Ubuntu 24.04 is supported"
  distro="$(awk -F= '$1 == "ID" { value = substr($0, 4); gsub(/^"|"$/, "", value); print value; exit }' "$os_release")"
  version="$(awk -F= '$1 == "VERSION_ID" { value = substr($0, 12); gsub(/^"|"$/, "", value); print value; exit }' "$os_release")"
  [[ "$distro" == "ubuntu" && "$version" == "24.04" ]] || fail "only Ubuntu 24.04 is supported"
  case "$(uname -m)" in
    x86_64|aarch64) ;;
    *) fail "only AMD64 and ARM64 are supported" ;;
  esac
}

check_resources() {
  ((SKIP_RESOURCE_CHECK)) && return
  local memory_kib disk_kib
  memory_kib="$(awk '/MemTotal:/ { print $2; exit }' /proc/meminfo)"
  disk_kib="$(df -Pk /opt | awk 'NR == 2 { print $4 }')"
  if [[ "$memory_kib" =~ ^[0-9]+$ ]] && ((memory_kib < MINIMUM_MEMORY_KIB)); then
    say "warning: the host has under 4 GiB RAM. Builds and managed workloads may be unreliable."
  fi
  if [[ "$disk_kib" =~ ^[0-9]+$ ]] && ((disk_kib < MINIMUM_DISK_KIB)); then
    say "warning: /opt has under 20 GiB free. Image builds and backups may fail."
  fi
}

run() {
  if ((DRY_RUN)); then
    printf '[dry-run]'; printf ' %q' "$@"; printf '\n'
  else
    "$@"
  fi
}

install_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    return
  fi
  say "Installing Docker Engine and Docker Compose from Docker's Ubuntu repository"
  run apt-get update
  run apt-get install -y ca-certificates curl gnupg
  run install -m 0755 -d /etc/apt/keyrings
  if ((DRY_RUN)); then
    say "Would install Docker's signed repository key and package source"
  else
    curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
    chmod a+r /etc/apt/keyrings/docker.gpg
    printf '%s\n' "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu noble stable" > /etc/apt/sources.list.d/docker.list
  fi
  run apt-get update
  run apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  ((DRY_RUN)) || systemctl enable --now docker
  ((DRY_RUN)) || docker compose version >/dev/null 2>&1 || fail "Docker Compose did not become available"
}

assert_fresh_host() {
  if [[ -e "$INSTALL_ROOT" || -L "$INSTALL_ROOT" || -e "$CONFIG_ROOT" || -L "$CONFIG_ROOT" ]]; then
    if [[ ! -L "$INSTALL_ROOT" && ! -L "$CONFIG_ROOT" && ! -L "${INSTALL_ROOT}/current" ]] &&
      safe_root_owned_path "$INSTALL_ROOT" && safe_root_owned_path "$CONFIG_ROOT" &&
      safe_root_owned_path "$INSTALL_MARKER" && safe_root_owned_path "$HOST_ENV" &&
      safe_root_owned_path "${INSTALL_ROOT}/releases" && safe_root_owned_path "${INSTALL_ROOT}/releases/$(release_id)" &&
      grep -Fqx "KNOTPLANE_CORE_REF=$CORE_REF" "$INSTALL_MARKER" &&
      grep -Fqx "KNOTPLANE_CORE_REF=$CORE_REF" "$HOST_ENV" &&
      grep -Fqx "KNOTPLANE_CORE_SOURCE_URL=$SOURCE_URL" "$HOST_ENV" &&
      grep -Fqx "KNOTPLANE_CORE_SOURCE_SHA256=$SOURCE_SHA256" "$HOST_ENV"; then
      RESUME=1
      say "Resuming the matching incomplete installation without removing its data"
    else
      fail "Knotplane files already exist. Use knotplane-host update or rollback; the installer will not overwrite them."
    fi
  fi
  if (( ! RESUME )) && command -v docker >/dev/null 2>&1 && docker ps -aq --filter label=com.docker.compose.project=knotplane | grep -q .; then
    fail "an existing knotplane Compose project exists. Refusing to take ownership."
  fi
  if (( ! RESUME )) && command -v docker >/dev/null 2>&1 && docker volume ls -q --filter label=com.docker.compose.project=knotplane | grep -q .; then
    fail "existing Knotplane Docker volumes were found. Refusing to take ownership."
  fi
  if (( ! RESUME )) && command -v ss >/dev/null 2>&1 && ss -ltnH | awk '{ print $4 }' | grep -Eq '(:4310|:4311|:4322|:8080|:8443)$'; then
    fail "a required Knotplane host port is already in use"
  fi
  if (( ! RESUME )) && [[ -e /usr/local/bin/knotplane-host || -L /usr/local/bin/knotplane-host ]]; then
    fail "an existing knotplane-host command exists. Refusing to replace it without its installation state."
  fi
}

safe_root_owned_path() {
  local path="$1" metadata owner mode
  [[ -e "$path" && ! -L "$path" ]] || return 1
  metadata="$(stat -c '%u %a' "$path" 2>/dev/null)" || return 1
  owner="${metadata%% *}"
  mode="${metadata##* }"
  [[ "$owner" == 0 && "$mode" =~ ^[0-7][0-5][0-5]$ ]]
}

release_id() { printf '%s' "${CORE_REF:0:12}"; }

write_host_env() {
  local release_dir="$1" temporary
  temporary="$(mktemp "${WORK_DIR}/host.env.XXXXXX")"
  chmod 0600 "$temporary"
  cat > "$temporary" <<EOF
# Created by Knotplane installer. Keep this file mode 0600.
KNOTPLANE_RELEASE_ID=$(release_id)
KNOTPLANE_RELEASE_DIR=$release_dir
KNOTPLANE_INSTALL_DIR=$INSTALL_ROOT
KNOTPLANE_COMPOSE_PROJECT=knotplane
KNOTPLANE_BACKUP_DIR=$INSTALL_ROOT/backups
KNOTPLANE_HISTORY_FILE=$INSTALL_ROOT/releases/history
KNOTPLANE_ADMIN_BIND=127.0.0.1
KNOTPLANE_ADMIN_PORT=4310
KNOTPLANE_SITES_PORT=4311
KNOTPLANE_HTTP_PORT=8080
KNOTPLANE_HTTPS_PORT=8443
KNOTPLANE_ROUTE_BIND=127.0.0.1
KNOTPLANE_CONTROL_IMAGE=knotplane/control:$(release_id)
KNOTPLANE_AGENT_IMAGE=knotplane/agent:$(release_id)
KNOTPLANE_MEDIA_WORKER_IMAGE=knotplane/media-worker:$(release_id)
EOF
  # This file is parsed as data by knotplane-host. Do not source it.
  printf 'KNOTPLANE_CORE_REF=%s\n' "$CORE_REF" >> "$temporary"
  printf 'KNOTPLANE_CORE_SOURCE_URL=%s\n' "$SOURCE_URL" >> "$temporary"
  printf 'KNOTPLANE_CORE_SOURCE_SHA256=%s\n' "$SOURCE_SHA256" >> "$temporary"
  mv "$temporary" "$HOST_ENV"
  HOST_ENV_WRITTEN=1
}

write_install_marker() {
  local temporary
  temporary="$(mktemp "${WORK_DIR}/.installing.XXXXXX")"
  chmod 0600 "$temporary"
  printf 'KNOTPLANE_CORE_REF=%s\n' "$CORE_REF" > "$temporary"
  mv "$temporary" "$INSTALL_MARKER"
  INSTALL_MARKER_WRITTEN=1
}

download_and_extract() {
  local work_dir="$1" archive listing root release_dir staging_dir
  archive="$work_dir/core.tar.gz"
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$SOURCE_URL" --output "$archive"
  printf '%s  %s\n' "$SOURCE_SHA256" "$archive" | sha256sum --check --status || fail "source archive checksum does not match the release manifest"
  listing="$(tar -tzf "$archive")" || fail "source archive is not a valid gzip tar archive"
  printf '%s\n' "$listing" | awk 'BEGIN { valid = 1 } /^\// || /(^|\/)\.\.($|\/)/ { valid = 0 } END { exit valid ? 0 : 1 }' || fail "source archive has unsafe paths"
  # Core carries one intentional relative starter-template link.  Reject all
  # other links and special archive entries before extracting as root.
  tar -tvzf "$archive" | awk -v expected="core-${CORE_REF}/demo -> src/bundled/templates/starters/demo" '
    $1 !~ /^[-dl]/ { exit 1 }
    $1 ~ /^l/ && $0 !~ (" " expected "$") { exit 1 }
  ' || fail "source archive contains an unsafe link or special file entry"
  root="$(printf '%s\n' "$listing" | awk -F/ 'NF { print $1 }' | sort -u)"
  [[ "$root" == "core-$CORE_REF" ]] || fail "source archive must contain only the requested fixed core commit directory"
  release_dir="${INSTALL_ROOT}/releases/$(release_id)"
  [[ ! -e "$release_dir" ]] || fail "release directory already exists"
  staging_dir="$work_dir/release"
  mkdir "$staging_dir"
  tar -xzf "$archive" --no-same-owner --no-same-permissions --strip-components=1 -C "$staging_dir"
  [[ -f "$staging_dir/compose.yaml" && -f "$staging_dir/Dockerfile" && -f "$staging_dir/package.json" ]] || fail "source archive is not a Knotplane core release"
  mv "$staging_dir" "$release_dir"
  printf '%s' "$release_dir"
}

install_host_command() {
  local temporary calculated
  temporary="$(mktemp "${WORK_DIR}/knotplane-host.XXXXXX")"
  trap 'rm -f "$temporary"' RETURN
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$HOST_COMMAND_URL" --output "$temporary"
  calculated="$(sha256sum "$temporary" | awk '{ print $1 }')"
  [[ "$calculated" == "$HOST_COMMAND_SHA256" ]] || fail "host command checksum does not match the release manifest"
  bash -n "$temporary" || fail "host command is not a valid shell script"
  install -m 0755 "$temporary" /usr/local/bin/knotplane-host
  HOST_COMMAND_INSTALLED=1
  rm -f "$temporary"
  trap - RETURN
}

start_release() {
  local release_dir="$1"
  docker compose --env-file "$HOST_ENV" -p knotplane -f "$release_dir/compose.yaml" build control agent
  docker build --file "$release_dir/Dockerfile.media-worker" --tag "knotplane/media-worker:$(release_id)" "$release_dir"
  START_ATTEMPTED=1
  docker compose --env-file "$HOST_ENV" -p knotplane -f "$release_dir/compose.yaml" up --no-build -d
  docker compose --env-file "$HOST_ENV" -p knotplane -f "$release_dir/compose.yaml" ps --status running --format '{{.Name}}' | grep -qx 'knotplane-control-1' || fail "control did not start"
  wait_for_setup_token "$release_dir"
}

wait_for_setup_token() {
  local release_dir="$1" deadline=$((SECONDS + 90))
  while (( SECONDS < deadline )); do
    if docker compose --env-file "$HOST_ENV" -p knotplane -f "$release_dir/compose.yaml" exec -T control test -s /data/setup-token >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  fail "initial setup token was not created within 90 seconds"
}

cleanup_unactivated_failure() {
  local status="${1:-$?}"
  trap - EXIT
  if (( status != 0 && START_ATTEMPTED )); then
    rm -f -- "${INSTALL_ROOT}/current" "${INSTALL_ROOT}/releases/history"
    say "Compose startup was attempted. Its data were preserved; rerun this exact installer command to resume safely."
  elif (( status != 0 && NEW_INSTALL && ! RESUME )); then
      say "Cleaning this failed pre-start installation; no pre-existing Knotplane files or volumes were touched"
      if (( HOST_COMMAND_INSTALLED && ! HOST_COMMAND_PREEXISTED )); then
        rm -f -- /usr/local/bin/knotplane-host
      fi
      rm -f -- "${INSTALL_ROOT}/current" "${INSTALL_ROOT}/releases/history"
      (( INSTALL_MARKER_WRITTEN )) && rm -f -- "$INSTALL_MARKER"
      (( HOST_ENV_WRITTEN )) && rm -f -- "$HOST_ENV"
      [[ -n "$RELEASE_DIR" ]] && rm -rf -- "$RELEASE_DIR"
      rmdir "$CONFIG_ROOT" "$INSTALL_ROOT/releases" "$INSTALL_ROOT/backups" "$INSTALL_ROOT" 2>/dev/null || true
  fi
  exit "$status"
}

print_next_steps() {
  cat <<EOF

Knotplane is running with its management ports bound only to this server.

From your computer, create a tunnel:
  ssh -L 4310:127.0.0.1:4310 YOUR_USER@YOUR_SERVER

Then open http://localhost:4310 and set the owner password.
Retrieve the one-time setup token directly on the server:
  sudo knotplane-host setup-token

The host management command is: knotplane-host
EOF
}

main() {
  parse_args "$@"
  if [[ -z "$CORE_REF$SOURCE_URL$SOURCE_SHA256" ]]; then
    ((DRY_RUN)) && fail "dry-run needs --core-ref, --source-url, and --source-sha256"
    load_manifest
  fi
  [[ -n "$CORE_REF" && -n "$SOURCE_URL" && -n "$SOURCE_SHA256" ]] || fail "provide all source values or none to use the release manifest"
  validate_release_values
  detect_platform
  check_resources
  if ((DRY_RUN)); then
    say "Validated Ubuntu 24.04, $(uname -m), source $(release_id), and the install plan"
    say "Would install Docker if needed, build ${SOURCE_URL}, and write $HOST_ENV"
    return
  fi
  [[ "$(id -u)" -eq 0 ]] || fail "run this installer with sudo"
  if [[ -z "$HOST_COMMAND_URL$HOST_COMMAND_SHA256" ]]; then
    load_host_command_values_from_manifest
  fi
  [[ -n "$HOST_COMMAND_URL" && -n "$HOST_COMMAND_SHA256" ]] || fail "provide both host command values or use the release manifest"
  validate_host_command_values
  assert_fresh_host
  install_docker
  WORK_DIR="$(mktemp -d)"
  trap 'status=$?; rm -rf -- "$WORK_DIR"; cleanup_unactivated_failure "$status"' EXIT
  if (( RESUME )); then
    RELEASE_DIR="${INSTALL_ROOT}/releases/$(release_id)"
  else
    NEW_INSTALL=1
    [[ -e /usr/local/bin/knotplane-host || -L /usr/local/bin/knotplane-host ]] && HOST_COMMAND_PREEXISTED=1
    mkdir -p "$INSTALL_ROOT/releases" "$INSTALL_ROOT/backups" "$CONFIG_ROOT"
    chmod 0755 "$INSTALL_ROOT" "$INSTALL_ROOT/releases" "$CONFIG_ROOT"
    chmod 0700 "$INSTALL_ROOT/backups"
    write_install_marker
  fi
  if (( ! RESUME )); then
    RELEASE_DIR="$(download_and_extract "$WORK_DIR")"
    write_host_env "$RELEASE_DIR"
  fi
  install_host_command
  start_release "$RELEASE_DIR"
  ln -s "releases/$(release_id)" "${INSTALL_ROOT}/current"
  printf '%s\n' "$(release_id)" > "$INSTALL_ROOT/releases/history"
  chmod 0600 "$INSTALL_ROOT/releases/history"
  knotplane-host doctor
  print_next_steps "$RELEASE_DIR"
  rm -f -- "$INSTALL_MARKER"
  INSTALL_MARKER_WRITTEN=0
  rm -rf -- "$WORK_DIR"
  trap - EXIT
}

main "$@"
