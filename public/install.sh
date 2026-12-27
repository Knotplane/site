#!/usr/bin/env bash
# Knotplane bootstrap installer. See README.md before using this script.
set -Eeuo pipefail
IFS=$'\n\t'

readonly INSTALL_ROOT="/opt/knotplane"
readonly CONFIG_ROOT="/etc/knotplane"
readonly HOST_ENV="${CONFIG_ROOT}/host.env"
readonly INSTALL_MARKER="${CONFIG_ROOT}/.installing"
readonly RELEASE_ORIGIN="https://knotplane.tah5882.dev/releases"
readonly DEFAULT_MANIFEST_URL="${RELEASE_ORIGIN}/images.env"
readonly MINIMUM_MEMORY_KIB=$((4 * 1024 * 1024))
readonly MINIMUM_DISK_KIB=$((20 * 1024 * 1024))

MANIFEST_URL="${KNOTPLANE_IMAGE_MANIFEST_URL:-$DEFAULT_MANIFEST_URL}"
REQUESTED_VERSION=""
MANIFEST_OVERRIDE=0
KNOTPLANE_VERSION=""
KNOTPLANE_COMPOSE_SHA256=""
KNOTPLANE_CONTROL_IMAGE=""
KNOTPLANE_AGENT_IMAGE=""
KNOTPLANE_MEDIA_WORKER_IMAGE=""
KNOTPLANE_HOST_COMMAND_URL=""
KNOTPLANE_HOST_COMMAND_SHA256=""
MANIFEST_FILE=""
DRY_RUN=0
UPGRADE_EXISTING=0
SKIP_DOCKER_INSTALL=0
HOST_PLATFORM=""
DOCKER_APT_DISTRO=""
DOCKER_APT_SUITE=""
DOCKER_RPM_DISTRO=""
DOCKER_RPM_RELEASE=""
HOST_ARCH=""
SKIP_RESOURCE_CHECK=0
NETWORK_MODE="auto"
PUBLIC_IP=""
PUBLIC_IP_SPECIFIED=0
LOCAL_ONLY_SPECIFIED=0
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
is_https_url() { [[ "$1" =~ ^https://[^[:space:]]+$ ]]; }
is_sha256() { [[ "$1" =~ ^[a-f0-9]{64}$ ]]; }
is_version() { [[ "$1" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; }
is_image_digest() { [[ "$1" =~ ^ghcr\.io/knotplane/(control|agent|media-worker)@sha256:[a-f0-9]{64}$ ]]; }

is_ipv4() {
  local value=$1 octet IFS=.
  [[ $value =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  read -r -a octet <<<"$value"
  ((${#octet[@]} == 4)) || return 1
  for value in "${octet[@]}"; do
    [[ $value =~ ^(0|[1-9][0-9]{0,2})$ ]] && ((10#$value <= 255)) || return 1
  done
}

# Automatically selecting an address is allowed only for a public address on
# this host. Private, carrier-NAT, loopback, link-local, documentation,
# multicast, and reserved ranges are deliberately excluded.
is_public_ipv4() {
  local address=$1 octet IFS=.
  is_ipv4 "$address" || return 1
  read -r -a octet <<<"$address"
  case ${octet[0]}.${octet[1]}.${octet[2]} in
    0.*|10.*|127.*|169.254.*|192.0.0|192.0.2|192.88.99|192.168.*|198.18.*|198.19.*|198.51.100|203.0.113) return 1 ;;
  esac
  ((10#${octet[0]} < 224)) || return 1
  ((10#${octet[0]} == 172 && 10#${octet[1]} >= 16 && 10#${octet[1]} <= 31)) && return 1
  ((10#${octet[0]} == 100 && 10#${octet[1]} >= 64 && 10#${octet[1]} <= 127)) && return 1
  return 0
}

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Installs a fixed Knotplane image release on AMD64/ARM64 Linux.
Automatic Docker setup: Ubuntu 22.04/24.04/26.04, Debian 12/13,
Rocky Linux/AlmaLinux/RHEL/Oracle Linux 8/9/10, CentOS Stream 9/10,
and Fedora 43/44/45.
Other Linux hosts can opt in with an existing local Docker Engine and Compose.
On macOS or Windows Server, use a Linux guest: https://github.com/Knotplane/installer/tree/main/vm

Options:
  --version vX.Y.Z             install the selected published stable version
  --manifest-url HTTPS_URL    image-release manifest URL
  --public-ip IPV4            publish the initial setup URL through this public IPv4 address
  --local-only                keep HTTP and HTTPS ingress bound to this server only
  --dry-run, --check          validate the release plan without changing the host
  --upgrade                   Bootstrap an existing Linux installation to the current verified release
  --skip-docker-install       use existing local Docker; never install or start it
  --skip-resource-check       skip memory and disk capacity checks
  --help                      show this help

On a fresh host, the installer uses a directly attached public IPv4 address
when it can identify one. Use --public-ip when a cloud NAT maps a public IPv4
to this host, or --local-only to keep the initial console local.

The image manifest selects immutable GHCR image digests and checksum-addressed
Compose and host-management files. This installer never builds Knotplane source
code on the target host.
EOF
}

parse_args() {
  while (($#)); do
    case "$1" in
      --version)
        [[ -z "$REQUESTED_VERSION" ]] || fail "specify --version only once"
        [[ "${2:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "--version requires vMAJOR.MINOR.PATCH"
        REQUESTED_VERSION="$2"; shift 2 ;;
      --manifest-url) [[ -n "${2:-}" ]] || fail "$1 requires a value"; MANIFEST_URL="$2"; MANIFEST_OVERRIDE=1; shift 2 ;;
      --public-ip)
        [[ -n "${2:-}" ]] || fail "$1 requires a value"
        is_public_ipv4 "$2" || fail "--public-ip must be a globally routable IPv4 address"
        (( LOCAL_ONLY_SPECIFIED == 0 )) || fail "--public-ip cannot be used with --local-only"
        NETWORK_MODE="public"; PUBLIC_IP="$2"; PUBLIC_IP_SPECIFIED=1; shift 2 ;;
      --local-only)
        (( PUBLIC_IP_SPECIFIED == 0 )) || fail "--local-only cannot be used with --public-ip"
        NETWORK_MODE="local"; LOCAL_ONLY_SPECIFIED=1; shift ;;
      --dry-run|--check) DRY_RUN=1; shift ;;
      --upgrade) UPGRADE_EXISTING=1; shift ;;
      --skip-docker-install) SKIP_DOCKER_INSTALL=1; shift ;;
      --skip-resource-check) SKIP_RESOURCE_CHECK=1; shift ;;
      --help) usage; exit 0 ;;
      *) fail "unknown option: $1" ;;
    esac
  done
  if [[ -n "$REQUESTED_VERSION" ]]; then
    if ((MANIFEST_OVERRIDE)) || [[ -n "${KNOTPLANE_IMAGE_MANIFEST_URL:-}" ]]; then
      fail "--version cannot be combined with a custom manifest URL"
    fi
    MANIFEST_URL="${RELEASE_ORIGIN}/${REQUESTED_VERSION}/images.env"
  fi
  (( UPGRADE_EXISTING == 0 || (PUBLIC_IP_SPECIFIED == 0 && LOCAL_ONLY_SPECIFIED == 0 && SKIP_DOCKER_INSTALL == 0) )) ||
    fail "--upgrade cannot be combined with network or Docker install options"
}

detect_direct_public_ipv4() {
  local candidate
  command -v ip >/dev/null 2>&1 || return 1
  while IFS= read -r candidate; do
    candidate=${candidate%%/*}
    if is_public_ipv4 "$candidate"; then
      printf '%s' "$candidate"
      return 0
    fi
  done < <(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}')
  return 1
}

choose_network_mode() {
  if [[ $NETWORK_MODE == auto ]]; then
    if PUBLIC_IP=$(detect_direct_public_ipv4); then NETWORK_MODE="public"; else NETWORK_MODE="local"; fi
  fi
  return 0
}

adopt_resume_network_mode() {
  local configured_ip
  (( RESUME )) || return 0
  configured_ip=$(awk -F= '$1 == "KNOTPLANE_ADMIN_IP" { if (++seen > 1) exit 2; print $2 } END { exit seen > 1 ? 2 : 0 }' "$HOST_ENV") \
    || fail "incomplete installation has an invalid public admin setting"
  if [[ -n $configured_ip ]]; then
    is_public_ipv4 "$configured_ip" || fail "incomplete installation has an invalid public admin address"
    (( LOCAL_ONLY_SPECIFIED == 0 )) || fail "cannot resume a public installation with --local-only"
    if (( PUBLIC_IP_SPECIFIED )) && [[ $PUBLIC_IP != "$configured_ip" ]]; then
      fail "cannot resume this installation with a different --public-ip"
    fi
    NETWORK_MODE="public"; PUBLIC_IP="$configured_ip"
  else
    (( PUBLIC_IP_SPECIFIED == 0 )) || fail "cannot resume a local-only installation with --public-ip"
    NETWORK_MODE="local"; PUBLIC_IP=""
  fi
  return 0
}

manifest_value() {
  local manifest="$1" key="$2" value
  value="$(awk -F= -v expected="$key" '$1 == expected { if (seen++) exit 2; print substr($0, length(expected) + 2) }' "$manifest")" || fail "image manifest has duplicate $key"
  [[ -n "$value" ]] || fail "image manifest is missing $key"
  printf '%s' "$value"
}

validate_manifest_shape() {
  local manifest="$1"
  awk -F= '
    BEGIN { valid=1; expected["KNOTPLANE_VERSION"]=1; expected["KNOTPLANE_COMPOSE_SHA256"]=1; expected["KNOTPLANE_CONTROL_IMAGE"]=1; expected["KNOTPLANE_AGENT_IMAGE"]=1; expected["KNOTPLANE_MEDIA_WORKER_IMAGE"]=1; expected["KNOTPLANE_HOST_COMMAND_URL"]=1; expected["KNOTPLANE_HOST_COMMAND_SHA256"]=1 }
    $0 !~ /^[A-Z0-9_]+=[^[:space:]]+$/ { valid=0; next }
    !($1 in expected) { valid=0; next }
    ++seen[$1] != 1 { valid=0 }
    END { for (key in expected) if (seen[key] != 1) valid=0; exit valid ? 0 : 1 }
  ' "$manifest" || fail "image manifest must contain exactly seven data-only entries"
}

load_manifest() {
  is_https_url "$MANIFEST_URL" || fail "manifest URL must be HTTPS"
  MANIFEST_FILE="$(mktemp)"
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$MANIFEST_URL" --output "$MANIFEST_FILE" || {
    [[ -z "$REQUESTED_VERSION" ]] || fail "could not fetch official manifest for $REQUESTED_VERSION"
    fail "could not fetch image manifest"
  }
  [[ "$(wc -c < "$MANIFEST_FILE")" -le 4096 ]] || fail "image manifest is too large"
  validate_manifest_shape "$MANIFEST_FILE"
  KNOTPLANE_VERSION="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_VERSION)"
  [[ -z "$REQUESTED_VERSION" || "$KNOTPLANE_VERSION" == "$REQUESTED_VERSION" ]] || fail "manifest version does not match $REQUESTED_VERSION"
  KNOTPLANE_COMPOSE_SHA256="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_COMPOSE_SHA256)"
  KNOTPLANE_CONTROL_IMAGE="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_CONTROL_IMAGE)"
  KNOTPLANE_AGENT_IMAGE="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_AGENT_IMAGE)"
  KNOTPLANE_MEDIA_WORKER_IMAGE="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_MEDIA_WORKER_IMAGE)"
  KNOTPLANE_HOST_COMMAND_URL="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_HOST_COMMAND_URL)"
  KNOTPLANE_HOST_COMMAND_SHA256="$(manifest_value "$MANIFEST_FILE" KNOTPLANE_HOST_COMMAND_SHA256)"
}

validate_release_values() {
  is_version "$KNOTPLANE_VERSION" || fail "release version must be semantic version text"
  is_sha256 "$KNOTPLANE_COMPOSE_SHA256" || fail "Compose checksum must be 64 lowercase hexadecimal characters"
  is_image_digest "$KNOTPLANE_CONTROL_IMAGE" && [[ "$KNOTPLANE_CONTROL_IMAGE" == ghcr.io/knotplane/control@* ]] || fail "control image must be a pinned Knotplane GHCR digest"
  is_image_digest "$KNOTPLANE_AGENT_IMAGE" && [[ "$KNOTPLANE_AGENT_IMAGE" == ghcr.io/knotplane/agent@* ]] || fail "agent image must be a pinned Knotplane GHCR digest"
  is_image_digest "$KNOTPLANE_MEDIA_WORKER_IMAGE" && [[ "$KNOTPLANE_MEDIA_WORKER_IMAGE" == ghcr.io/knotplane/media-worker@* ]] || fail "media-worker image must be a pinned Knotplane GHCR digest"
  is_sha256 "$KNOTPLANE_HOST_COMMAND_SHA256" || fail "host command checksum must be 64 lowercase hexadecimal characters"
  [[ "$KNOTPLANE_HOST_COMMAND_URL" == "${RELEASE_ORIGIN}/${KNOTPLANE_HOST_COMMAND_SHA256}/knotplane-host" ]] || fail "host command URL must be the checksum-addressed Knotplane release artifact"
}

release_id() { printf '%s' "$KNOTPLANE_VERSION"; }
compose_url() { printf '%s/%s/compose.release.yaml' "$RELEASE_ORIGIN" "$KNOTPLANE_COMPOSE_SHA256"; }

detect_platform() {
  local os_release="/etc/os-release" distro version
  [[ "$(uname -s)" == Linux ]] || fail "Knotplane requires a Linux host or guest. On macOS or Windows Server, see https://github.com/Knotplane/installer/tree/main/vm"
  HOST_ARCH="$(uname -m)"
  case "$HOST_ARCH" in x86_64|aarch64) ;; *) fail "only AMD64 and ARM64 are supported" ;; esac
  if ((DRY_RUN)) && [[ -n "${KNOTPLANE_OS_RELEASE_FILE:-}" ]]; then os_release="$KNOTPLANE_OS_RELEASE_FILE"; fi
  distro=""; version=""
  if [[ -r "$os_release" ]]; then
    distro="$(awk -F= '$1 == "ID" { value=substr($0,4); gsub(/^"|"$/, "", value); print value; exit }' "$os_release")"
    version="$(awk -F= '$1 == "VERSION_ID" { value=substr($0,12); gsub(/^"|"$/, "", value); print value; exit }' "$os_release")"
  fi

  # Only fixed distribution/suite pairs reach a package repository. Treat
  # os-release as data; never source it or interpolate unvalidated values.
  DOCKER_APT_DISTRO=""; DOCKER_APT_SUITE=""
  DOCKER_RPM_DISTRO=""; DOCKER_RPM_RELEASE=""
  case "$distro:$version" in
    ubuntu:22.04) DOCKER_APT_DISTRO=ubuntu; DOCKER_APT_SUITE=jammy ;;
    ubuntu:24.04) DOCKER_APT_DISTRO=ubuntu; DOCKER_APT_SUITE=noble ;;
    ubuntu:26.04) DOCKER_APT_DISTRO=ubuntu; DOCKER_APT_SUITE=resolute ;;
    debian:12) DOCKER_APT_DISTRO=debian; DOCKER_APT_SUITE=bookworm ;;
    debian:13) DOCKER_APT_DISTRO=debian; DOCKER_APT_SUITE=trixie ;;
    centos:9|centos:10) DOCKER_RPM_DISTRO=centos; DOCKER_RPM_RELEASE="$version" ;;
    fedora:43|fedora:44|fedora:45) DOCKER_RPM_DISTRO=fedora; DOCKER_RPM_RELEASE="$version" ;;
  esac
  if [[ "$version" =~ ^(8|9|10)(\.[0-9]+)*$ ]]; then
    case "$distro" in
      almalinux) DOCKER_RPM_DISTRO=alma ;;
      rocky) DOCKER_RPM_DISTRO=rocky ;;
      rhel) DOCKER_RPM_DISTRO=rhel ;;
      ol) DOCKER_RPM_DISTRO=oracle ;;
    esac
    if [[ -n "$DOCKER_RPM_DISTRO" && -z "$DOCKER_RPM_RELEASE" ]]; then
      DOCKER_RPM_RELEASE="${version%%.*}"
    fi
  fi
  if ((SKIP_DOCKER_INSTALL)); then
    HOST_PLATFORM="Linux (existing Docker)"
  elif [[ -n "$DOCKER_APT_SUITE" || -n "$DOCKER_RPM_RELEASE" ]]; then
    HOST_PLATFORM="$distro $version"
  else
    fail "automatic Docker installation is not available on this distribution/version; install local Docker Engine and Compose first and pass --skip-docker-install"
  fi
}

verify_docker_target() {
  local endpoint
  case "${DOCKER_HOST:-}" in
    ''|unix:///var/run/docker.sock|unix:///run/docker.sock) ;;
    *) fail "Knotplane requires the local Docker socket, not a remote or rootless DOCKER_HOST" ;;
  esac
  # Docker context settings may override DOCKER_HOST. The release bind-mounts
  # the host socket and assumes its containers run on this same machine.
  if command -v docker >/dev/null 2>&1; then
    endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')" \
      || fail "could not inspect the active Docker context"
    case "$endpoint" in
      unix:///var/run/docker.sock|unix:///run/docker.sock) ;;
      *) fail "select a Docker context using the local rootful Docker socket" ;;
    esac
  fi
}

verify_existing_docker() {
  command -v docker >/dev/null 2>&1 || fail "Docker Engine is missing; install and start it before using --skip-docker-install"
  docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is missing; install it before using --skip-docker-install"
  [[ "$(docker info --format '{{.OSType}}' 2>/dev/null)" == linux ]] \
    || fail "the local Linux Docker daemon is unavailable; start it and check access to /var/run/docker.sock"
}

check_resources() {
  ((SKIP_RESOURCE_CHECK)) && return
  local memory_kib disk_kib
  memory_kib="$(awk '/MemTotal:/ { print $2; exit }' /proc/meminfo)"; disk_kib="$(df -Pk /opt | awk 'NR == 2 { print $4 }')"
  if [[ "$memory_kib" =~ ^[0-9]+$ ]] && ((memory_kib < MINIMUM_MEMORY_KIB)); then
    say "warning: the host has under 4 GiB RAM. Managed workloads may be unreliable."
  fi
  if [[ "$disk_kib" =~ ^[0-9]+$ ]] && ((disk_kib < MINIMUM_DISK_KIB)); then
    say "warning: /opt has under 20 GiB free. Image pulls and backups may fail."
  fi
}

run() { if ((DRY_RUN)); then printf '[dry-run]'; printf ' %q' "$@"; printf '\n'; else "$@"; fi; }

install_docker_apt() {
  local docker_repo
  docker_repo="https://download.docker.com/linux/${DOCKER_APT_DISTRO}"
  say "Installing Docker Engine and Compose from $docker_repo ($DOCKER_APT_SUITE)"
  run apt-get update; run apt-get install -y ca-certificates curl gnupg; run install -m 0755 -d /etc/apt/keyrings
  if ((DRY_RUN)); then say "Would install Docker's signed repository key and package source"; else
    curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$docker_repo/gpg" | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
    chmod a+r /etc/apt/keyrings/docker.gpg
    printf '%s\n' "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] $docker_repo $DOCKER_APT_SUITE stable" > /etc/apt/sources.list.d/docker.list
  fi
  run apt-get update; run apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  if ((!DRY_RUN)); then systemctl enable --now docker; fi
}

docker_rpm_baseurl() {
  printf 'https://download.docker.com/linux/%s/%s/%s/stable' \
    "$DOCKER_RPM_DISTRO" "$DOCKER_RPM_RELEASE" "$HOST_ARCH"
}

render_docker_rpm_repo() {
  local key_path="$1"
  cat <<EOF
[knotplane-docker-ce-stable]
name=Docker CE Stable (Knotplane)
baseurl=$(docker_rpm_baseurl)
enabled=1
gpgcheck=1
gpgkey=file://$key_path
sslverify=1
EOF
}

verify_docker_rpm_key() {
  # Accept exactly one primary key, pinned to Docker's published fingerprint.
  local key_file="$1" gpg_home="$2"
  gpg --homedir "$gpg_home" --batch --with-colons --show-keys "$key_file" \
    | awk -F: '
      /^pub:/ { keys++; primary=1 }
      /^sub:/ { primary=0 }
      /^fpr:/ && primary { if ($10 == "060A61C51B558A7F742B77AAC52FEB6B621E9F35") matches++; primary=0 }
      END { exit !(keys == 1 && matches == 1) }
    '
}

install_docker_rpm() (
  local docker_repo stage key_path repo_path
  key_path=/etc/pki/rpm-gpg/RPM-GPG-KEY-knotplane-docker
  repo_path=/etc/yum.repos.d/knotplane-docker-ce.repo
  docker_repo="https://download.docker.com/linux/$DOCKER_RPM_DISTRO"
  say "Installing Docker Engine and Compose from $(docker_rpm_baseurl)"
  command -v dnf >/dev/null 2>&1 || fail "dnf is required for Docker setup on this Linux distribution"
  if [[ -L "$key_path" || -L "$repo_path" ]]; then
    fail "the Knotplane Docker RPM setup paths must not be symbolic links"
  fi
  stage="$(mktemp -d)"
  trap 'rm -rf -- "$stage"' EXIT
  render_docker_rpm_repo "$key_path" > "$stage/docker.repo"
  if [[ -e "$repo_path" ]] && ! cmp -s "$repo_path" "$stage/docker.repo"; then
    fail "existing Knotplane Docker RPM repository differs; review it or use --skip-docker-install"
  fi

  # Fetch the key over HTTPS and pin it before allowing DNF to trust packages.
  # Do not remove conflicting packages or disable SELinux/firewalld.
  dnf -y install ca-certificates gnupg2
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$docker_repo/gpg" --output "$stage/docker.asc"
  install -m 0700 -d "$stage/gnupg"
  verify_docker_rpm_key "$stage/docker.asc" "$stage/gnupg" || fail "Docker RPM signing-key fingerprint did not match"
  if [[ -e "$key_path" ]] && ! cmp -s "$key_path" "$stage/docker.asc"; then
    fail "existing Knotplane Docker RPM signing key differs; review it or use --skip-docker-install"
  fi
  install -m 0755 -d /etc/pki/rpm-gpg /etc/yum.repos.d
  if [[ ! -e "$key_path" ]]; then install -m 0644 "$stage/docker.asc" "$key_path"; fi
  if [[ ! -e "$repo_path" ]]; then install -m 0644 "$stage/docker.repo" "$repo_path"; fi
  dnf -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
)

install_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then return 0; fi
  if [[ -n "$DOCKER_RPM_RELEASE" ]]; then
    install_docker_rpm
  else
    install_docker_apt
  fi
}

safe_root_owned_path() {
  local path="$1" metadata owner mode
  [[ -e "$path" && ! -L "$path" ]] || return 1
  metadata="$(stat -c '%u %a' "$path" 2>/dev/null)" || return 1; owner="${metadata%% *}"; mode="${metadata##* }"
  [[ "$owner" == 0 && "$mode" =~ ^[0-7]{3,4}$ ]] || return 1
  # Group- or world-writable release metadata could be changed after its
  # checksum is verified. `%a` has no leading zero, so parse explicitly as
  # base eight instead of trying to encode permissions in a regex.
  (( (8#$mode & 8#22) == 0 ))
}

assert_fresh_host() {
  if [[ -e "$INSTALL_ROOT" || -L "$INSTALL_ROOT" || -e "$CONFIG_ROOT" || -L "$CONFIG_ROOT" ]]; then
    if [[ ! -L "$INSTALL_ROOT" && ! -L "$CONFIG_ROOT" && ! -L "${INSTALL_ROOT}/current" ]] && safe_root_owned_path "$INSTALL_ROOT" && safe_root_owned_path "$CONFIG_ROOT" && safe_root_owned_path "$INSTALL_MARKER" && safe_root_owned_path "$HOST_ENV" && safe_root_owned_path "${INSTALL_ROOT}/releases" && grep -Fqx "KNOTPLANE_RELEASE_ID=$(release_id)" "$INSTALL_MARKER" && grep -Fqx "KNOTPLANE_RELEASE_ID=$(release_id)" "$HOST_ENV" && release_files_valid "${INSTALL_ROOT}/releases/$(release_id)"; then
      RESUME=1; say "Resuming the matching incomplete installation without removing its data"
    else fail "Knotplane files already exist. Use knotplane-host update or rollback; the installer will not overwrite them."; fi
  fi
  if (( ! RESUME )) && command -v docker >/dev/null 2>&1 && docker ps -aq --filter label=com.docker.compose.project=knotplane | grep -q .; then fail "an existing knotplane Compose project exists. Refusing to take ownership."; fi
  if (( ! RESUME )) && command -v docker >/dev/null 2>&1 && docker volume ls -q --filter label=com.docker.compose.project=knotplane | grep -q .; then fail "existing Knotplane Docker volumes were found. Refusing to take ownership."; fi
  if (( ! RESUME )) && command -v ss >/dev/null 2>&1; then
    local ports='(:4310|:4311|:4322|:8080|:8443)$'
    [[ $NETWORK_MODE == public ]] && ports='(:80|:443|:4310|:4311|:4322)$'
    ss -ltnH | awk '{ print $4 }' | grep -Eq "$ports" && fail "a required Knotplane host port is already in use"
  fi
  if (( ! RESUME )) && [[ -e /usr/local/bin/knotplane-host || -L /usr/local/bin/knotplane-host ]]; then fail "an existing knotplane-host command exists. Refusing to replace it without its installation state."; fi
}

release_files_valid() {
  local release_dir="$1" compose_file="$1/compose.yaml" image_file="$1/images.env" actual
  [[ -d "$release_dir" && ! -L "$release_dir" && -f "$compose_file" && ! -L "$compose_file" && -f "$image_file" && ! -L "$image_file" ]] || return 1
  if [[ ${KNOTPLANE_INSTALLER_TEST_MODE:-} != 1 ]]; then
    safe_root_owned_path "$release_dir" && safe_root_owned_path "$compose_file" && safe_root_owned_path "$image_file" || return 1
  fi
  actual="$(sha256sum "$compose_file" | awk '{print $1}')" || return 1
  [[ "$actual" == "$KNOTPLANE_COMPOSE_SHA256" ]] || return 1
  cmp -s "$MANIFEST_FILE" "$image_file"
}

write_host_env() {
  local temporary network_lines
  if [[ $NETWORK_MODE == public ]]; then
    network_lines=$(cat <<EOF
KNOTPLANE_ADMIN_IP=$PUBLIC_IP
KNOTPLANE_HTTP_PORT=80
KNOTPLANE_HTTPS_PORT=443
KNOTPLANE_ROUTE_BIND=0.0.0.0
KNOTPLANE_ACME_RESOLVER=letsencrypt
EOF
)
  else
    network_lines=$(cat <<'EOF'
KNOTPLANE_HTTP_PORT=8080
KNOTPLANE_HTTPS_PORT=8443
KNOTPLANE_ROUTE_BIND=127.0.0.1
EOF
)
  fi
  temporary="$(mktemp "${WORK_DIR}/host.env.XXXXXX")"; chmod 0600 "$temporary"
  cat > "$temporary" <<EOF
# Created by Knotplane installer. Keep this file mode 0600.
KNOTPLANE_RELEASE_ID=$(release_id)
KNOTPLANE_RELEASE_DIR=$INSTALL_ROOT/releases/$(release_id)
KNOTPLANE_INSTALL_DIR=$INSTALL_ROOT
KNOTPLANE_COMPOSE_PROJECT=knotplane
KNOTPLANE_BACKUP_DIR=$INSTALL_ROOT/backups
KNOTPLANE_HISTORY_FILE=$INSTALL_ROOT/releases/history
KNOTPLANE_UPDATE_DIRECTORY=$INSTALL_ROOT/update-control
KNOTPLANE_ADMIN_BIND=127.0.0.1
KNOTPLANE_ADMIN_PORT=4310
KNOTPLANE_SITES_PORT=4311
$network_lines
EOF
  mv "$temporary" "$HOST_ENV"; HOST_ENV_WRITTEN=1
}

write_install_marker() {
  local temporary
  temporary="$(mktemp "${WORK_DIR}/.installing.XXXXXX")"; chmod 0600 "$temporary"
  printf 'KNOTPLANE_RELEASE_ID=%s\n' "$(release_id)" > "$temporary"
  mv "$temporary" "$INSTALL_MARKER"; INSTALL_MARKER_WRITTEN=1
}

download_release_files() {
  local compose="$WORK_DIR/compose.release.yaml" calculated
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$(compose_url)" --output "$compose"
  calculated="$(sha256sum "$compose" | awk '{print $1}')"
  [[ "$calculated" == "$KNOTPLANE_COMPOSE_SHA256" ]] || fail "Compose release checksum does not match the image manifest"
  grep -Fq 'image:' "$compose" || fail "Compose release does not define container images"
  mkdir -p "$RELEASE_DIR"
  chmod 0755 "$RELEASE_DIR"
  install -m 0644 "$compose" "$RELEASE_DIR/compose.yaml"
  install -m 0600 "$MANIFEST_FILE" "$RELEASE_DIR/images.env"
}

install_host_command() {
  local temporary calculated
  temporary="$(mktemp "${WORK_DIR}/knotplane-host.XXXXXX")"; trap 'rm -f "$temporary"' RETURN
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$KNOTPLANE_HOST_COMMAND_URL" --output "$temporary"
  calculated="$(sha256sum "$temporary" | awk '{print $1}')"
  [[ "$calculated" == "$KNOTPLANE_HOST_COMMAND_SHA256" ]] || fail "host command checksum does not match the image manifest"
  bash -n "$temporary" || fail "host command is not a valid shell script"
  install -m 0755 "$temporary" /usr/local/bin/knotplane-host; HOST_COMMAND_INSTALLED=1; rm -f "$temporary"; trap - RETURN
}

host_command_path() {
  if [[ ${KNOTPLANE_INSTALLER_TEST_MODE:-} == 1 && -n ${KNOTPLANE_TEST_HOST_COMMAND:-} ]]; then
    printf '%s' "$KNOTPLANE_TEST_HOST_COMMAND"
  else
    printf '%s' /usr/local/bin/knotplane-host
  fi
}

bootstrap_existing_host_update() {
  local host_command
  host_command=$(host_command_path)
  [[ -d "$INSTALL_ROOT" && ! -L "$INSTALL_ROOT" && -d "$CONFIG_ROOT" && ! -L "$CONFIG_ROOT" ]] ||
    fail "no supported Knotplane installation was found"
  safe_root_owned_path "$INSTALL_ROOT" && safe_root_owned_path "$CONFIG_ROOT" && safe_root_owned_path "$HOST_ENV" ||
    fail "existing Knotplane host state is not root-owned and safe"
  [[ -f $host_command && ! -L $host_command ]] ||
    fail "existing Knotplane host command is missing or unsafe"
  install_host_command
  "$host_command" update
}

compose_release() {
  env -u KNOTPLANE_VERSION -u KNOTPLANE_CONTROL_IMAGE -u KNOTPLANE_AGENT_IMAGE -u KNOTPLANE_MEDIA_WORKER_IMAGE \
    docker compose --env-file "$HOST_ENV" --env-file "$RELEASE_DIR/images.env" -p knotplane -f "$RELEASE_DIR/compose.yaml" "$@"
}

start_release() {
  release_files_valid "$RELEASE_DIR" || fail "stored release files are missing, writable, changed, or do not match the image manifest"
  say "Pulling immutable Knotplane images from GHCR"
  docker pull "$KNOTPLANE_MEDIA_WORKER_IMAGE"
  compose_release pull control agent ingress
  START_ATTEMPTED=1; compose_release up --no-build -d
  wait_for_required_services
  wait_for_setup_token
}

required_services_running() {
  local running service
  running="$(compose_release ps --services --status running)" || return 1
  for service in control agent ingress; do
    grep -Fxq "$service" <<<"$running" || return 1
  done
}

wait_for_required_services() {
  local deadline=$((SECONDS + 90))
  while (( SECONDS < deadline )); do
    if required_services_running; then return; fi
    sleep 2
  done
  fail "control, agent, and ingress did not all start within 90 seconds"
}

wait_for_setup_token() {
  local deadline=$((SECONDS + 90))
  while (( SECONDS < deadline )); do if compose_release exec -T control test -s /data/setup-token >/dev/null 2>&1; then return; fi; sleep 2; done
  fail "initial setup token was not created within 90 seconds"
}

read_setup_token() {
  compose_release exec -T control sh -c 'test -s /data/setup-token && cat /data/setup-token'
}

verify_public_admin_tls() {
  local deadline=$((SECONDS + 180)) response attempts=0
  while (( SECONDS < deadline )); do
    response=$(curl --noproxy '*' --fail --silent --show-error --max-time 5 --connect-timeout 3 \
      --connect-to "${PUBLIC_IP}:443:127.0.0.1:443" \
      "https://${PUBLIC_IP}/api/v1/session" 2>/dev/null) || response=''
    if [[ $response == *'"initialized"'* ]]; then
      return 0
    fi
    ((attempts += 1))
    if (( attempts % 10 == 0 )); then say "Waiting for the public TLS certificate to become trusted"; fi
    sleep 3
  done
  return 1
}

cleanup_unactivated_failure() {
  local status="${1:-$?}"; trap - EXIT
  rm -f -- "$MANIFEST_FILE"
  if (( status != 0 && START_ATTEMPTED )); then
    compose_release down >/dev/null 2>&1 || true
    rm -f -- "${INSTALL_ROOT}/current" "${INSTALL_ROOT}/releases/history"
    say "Image startup was attempted. Its data were preserved; rerun this exact installer command to resume safely."
  elif (( status != 0 && NEW_INSTALL && ! RESUME )); then
    say "Cleaning this failed pre-start installation; no pre-existing Knotplane files or volumes were touched"
    if (( HOST_COMMAND_INSTALLED && ! HOST_COMMAND_PREEXISTED )); then rm -f -- /usr/local/bin/knotplane-host; fi
    rm -f -- "${INSTALL_ROOT}/current" "${INSTALL_ROOT}/releases/history"
    (( INSTALL_MARKER_WRITTEN )) && rm -f -- "$INSTALL_MARKER"; (( HOST_ENV_WRITTEN )) && rm -f -- "$HOST_ENV"
    [[ -n "$RELEASE_DIR" ]] && rm -rf -- "$RELEASE_DIR"; rmdir "$CONFIG_ROOT" "$INSTALL_ROOT/releases" "$INSTALL_ROOT/backups" "$INSTALL_ROOT" 2>/dev/null || true
  fi
  exit "$status"
}

print_next_steps() {
  local token local_url public_url
  cat <<EOF

Knotplane ${KNOTPLANE_VERSION} is running.

EOF
  if [[ ! -t 1 ]]; then
    cat <<'EOF'
Setup links are shown only in an interactive terminal because they contain a one-time secret.
Run sudo knotplane-host setup-url on the server to display them.
EOF
    return
  fi

  token=$(read_setup_token) || fail "the setup token is unavailable"
  [[ $token =~ ^[A-Za-z0-9_-]{32}$ ]] || fail "the setup token has an invalid format"
  local_url="http://localhost:4310/setup#token=${token}"
  if [[ $NETWORK_MODE == public ]]; then
    if verify_public_admin_tls; then
      public_url="https://${PUBLIC_IP}/setup#token=${token}"
      cat <<EOF
Open this one-time registration link from your computer:
  $public_url

Or, from the server itself:
  $local_url
EOF
    else
      cat <<EOF
The public setup address is https://${PUBLIC_IP}/setup, but its TLS certificate is still pending.
It has no token in this message. Do not bypass a browser certificate warning.
Use this local address from the server itself:
  $local_url

When the certificate is ready, run sudo knotplane-host setup-url on the server.
EOF
    fi
  else
    cat <<EOF
This installation is local-only. From the server itself, open:
  $local_url

To open it from another computer, create a tunnel first:
  ssh -L 4310:127.0.0.1:4310 YOUR_USER@YOUR_SERVER
EOF
  fi
  cat <<'EOF'

The token is one-time and is removed after the owner is registered. Do not share or save this URL.

The host management command is: knotplane-host
EOF
}

main() {
  parse_args "$@"; detect_platform
  if ((!DRY_RUN)); then [[ "$(id -u)" -eq 0 ]] || fail "run this installer with sudo"; fi
  verify_docker_target
  if ((SKIP_DOCKER_INSTALL)); then verify_existing_docker; fi
  trap 'rm -f -- "$MANIFEST_FILE"' EXIT
  load_manifest; validate_release_values; choose_network_mode; check_resources
  if ((DRY_RUN)); then
    say "Validated $HOST_PLATFORM, $(uname -m), and immutable GHCR release $(release_id)"
    if ((SKIP_DOCKER_INSTALL)); then
      say "Would reuse Docker without installing packages or changing the daemon"
    elif [[ -n "$DOCKER_RPM_RELEASE" ]]; then
      say "Would install Docker from $(docker_rpm_baseurl) if needed"
    else
      say "Would install Docker from https://download.docker.com/linux/$DOCKER_APT_DISTRO ($DOCKER_APT_SUITE) if needed"
    fi
    say "Install plan: pull GHCR images and write $HOST_ENV with ${NETWORK_MODE} ingress"
    rm -f -- "$MANIFEST_FILE"; trap - EXIT
    return
  fi
  if ((UPGRADE_EXISTING)); then
    [[ "$(id -u)" -eq 0 ]] || fail "run this installer with sudo"
    WORK_DIR="$(mktemp -d)"; trap 'rm -rf -- "$WORK_DIR" "$MANIFEST_FILE"' EXIT
    bootstrap_existing_host_update
    rm -rf -- "$WORK_DIR" "$MANIFEST_FILE"; trap - EXIT
    say "Updated the existing Knotplane installation to the verified release $(release_id)"
    return
  fi
  assert_fresh_host; adopt_resume_network_mode
  if ((!SKIP_DOCKER_INSTALL)); then install_docker; verify_existing_docker; fi
  WORK_DIR="$(mktemp -d)"; trap 'status=$?; rm -rf -- "$WORK_DIR"; cleanup_unactivated_failure "$status"' EXIT
  if (( RESUME )); then RELEASE_DIR="${INSTALL_ROOT}/releases/$(release_id)"; else
    NEW_INSTALL=1; [[ -e /usr/local/bin/knotplane-host || -L /usr/local/bin/knotplane-host ]] && HOST_COMMAND_PREEXISTED=1
    mkdir -p "$INSTALL_ROOT/releases" "$INSTALL_ROOT/backups" "$INSTALL_ROOT/update-control" "$CONFIG_ROOT"; chmod 0755 "$INSTALL_ROOT" "$INSTALL_ROOT/releases" "$CONFIG_ROOT"; chmod 0700 "$INSTALL_ROOT/backups" "$INSTALL_ROOT/update-control"
    RELEASE_DIR="${INSTALL_ROOT}/releases/$(release_id)"; write_install_marker; write_host_env; download_release_files
  fi
  install_host_command; start_release
  ln -s "releases/$(release_id)" "${INSTALL_ROOT}/current"; printf '%s\n' "$(release_id)" > "$INSTALL_ROOT/releases/history"; chmod 0600 "$INSTALL_ROOT/releases/history"
  knotplane-host enable-ui-updates
  knotplane-host doctor; print_next_steps
  rm -f -- "$INSTALL_MARKER" "$MANIFEST_FILE"; INSTALL_MARKER_WRITTEN=0; rm -rf -- "$WORK_DIR"; trap - EXIT
}

# Use a fixed local Docker Desktop socket. Do not inherit a selected context,
# runtime defaults or Compose interpolation inputs from the calling shell.
macos_desktop_docker() {
  env -i PATH="$PATH" HOME="$HOME" docker --host "$desktop_endpoint" "$@"
}

macos_desktop_compose() {
  macos_desktop_docker compose --project-name knotplane --project-directory "$desktop_state" \
    --env-file "$desktop_state/desktop.env" --env-file "$desktop_state/images.env" \
    --file "$desktop_state/compose.yaml" "$@"
}

macos_desktop_probe() {
  command -v docker >/dev/null 2>&1 || fail 'install and start Docker Desktop or use --vm'
  [[ -S "$HOME/.docker/run/docker.sock" && ! -L "$HOME/.docker/run/docker.sock" && -O "$HOME/.docker/run/docker.sock" ]] ||
    fail 'Docker Desktop user socket is not available; start Docker Desktop first or use --vm'
  context_endpoint=$(env -i PATH="$PATH" HOME="$HOME" docker context inspect desktop-linux \
    --format '{{.Endpoints.docker.Host}}') || fail 'Docker Desktop desktop-linux context was not found; use --vm for a separate VM'
  [[ $context_endpoint == "$desktop_endpoint" ]] || fail 'desktop-linux context does not point to the local Docker Desktop user socket; use --vm for a separate VM'
  engine=$(macos_desktop_docker info --format '{{.OSType}}|{{.OperatingSystem}}|{{.ID}}|{{.ServerVersion}}|{{.MemTotal}}') ||
    fail 'Docker Desktop Linux engine is not running; start it first or use --vm'
  IFS='|' read -r engine_os engine_name engine_id engine_version engine_memory <<<"$engine"
  [[ $engine_os == linux && $engine_name == 'Docker Desktop' ]] ||
    fail 'expected the local Docker Desktop Linux engine (not Colima, Windows containers, or a remote context)'
  [[ ${engine_version%%.*} =~ ^[1-9][0-9]{0,2}$ ]] && (( ${engine_version%%.*} >= 28 )) ||
    fail 'Docker Engine 28 or higher is required for safe localhost port publishing'
  [[ $engine_memory =~ ^[0-9]{1,15}$ ]] && (( engine_memory >= MINIMUM_MEMORY_KIB * 1024 )) ||
    fail 'assign at least 4 GiB of memory to Docker Desktop'
  [[ $engine_id =~ ^[a-zA-Z0-9:_-]{8,128}$ ]] || fail 'Docker Desktop did not report a valid engine ID'
  macos_desktop_docker compose version >/dev/null || fail 'Docker Compose plugin is unavailable'
}

macos_desktop_assert_fresh() {
  # Never adopt or overwrite an existing project, even an inactive one.
  [[ ! -e $desktop_state && ! -L $desktop_state ]] || fail 'Docker Desktop state already exists; run --existing-docker --console or see the VM guide for recovery'
  existing=$(macos_desktop_docker ps -aq --filter 'label=com.docker.compose.project=knotplane') || fail 'cannot enumerate containers'
  [[ -z $existing ]] || fail 'an existing Knotplane Compose project was found'
  existing=$(macos_desktop_docker volume ls -q) || fail 'cannot enumerate volumes'
  if grep -Eq '^knotplane_' <<<"$existing"; then fail 'existing Knotplane Docker volumes were found'; fi
  existing=$(macos_desktop_docker network ls --format '{{.Name}}') || fail 'cannot enumerate networks'
  if grep -Eq '^knotplane_' <<<"$existing"; then fail 'an existing Knotplane Docker network was found'; fi
}

macos_desktop_confirm() {
  local confirmation
  [[ -t 1 ]] || fail 'interactive confirmation unavailable; use --existing-docker to opt in or --vm for a separate VM'
  if ! {
    printf '%s\n' 'Knotplane will use your local Docker Desktop engine. Its Agent will have full access to this engine, including other containers, images, volumes and shared files accessible to the engine.' >&3
    printf '%s\n' 'If the engine is shared or has sensitive workloads, choose --vm instead.' >&3
    printf 'Type yes to use Docker Desktop, or press Enter to cancel: ' >&3
    IFS= read -r confirmation <&3
  } 3<>/dev/tty; then
    fail 'could not confirm on a terminal; use --existing-docker to opt in or --vm for a separate VM'
  fi
  [[ $confirmation == yes ]] || fail 'Docker Desktop was not selected; no changes made. Use --vm for a separate VM'
}

macos_desktop_existing_state() {
  local object
  [[ -d $desktop_state && ! -L $desktop_state && -O $desktop_state ]] ||
    fail 'no installer-managed Docker Desktop deployment found'
  for object in engine-id images.env compose.yaml desktop.env; do
    [[ -O "$desktop_state/$object" && -f "$desktop_state/$object" && ! -L "$desktop_state/$object" ]] ||
      fail 'Docker Desktop deployment state is missing or invalid'
  done
  [[ $engine_id == "$(cat "$desktop_state/engine-id")" ]] ||
    fail 'the Docker Desktop engine has changed; refusing to use this project'
}

macos_desktop_install_host_command() {
  local temporary calculated
  temporary=$(mktemp "$desktop_state/.host-command.XXXXXX")
  trap 'rm -f -- "$temporary"' RETURN
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$KNOTPLANE_HOST_COMMAND_URL" --output "$temporary"
  calculated=$(shasum -a 256 "$temporary" | awk '{print $1}')
  [[ $calculated == "$KNOTPLANE_HOST_COMMAND_SHA256" ]] || fail 'host command checksum does not match the image manifest'
  bash -n "$temporary" || fail 'host command is not a valid shell script'
  install -m 0700 "$temporary" "$desktop_state/knotplane-desktop-host"
  rm -f -- "$temporary"
  trap - RETURN
}

macos_desktop_main() (
  local desktop_state="$HOME/.knotplane-docker-desktop"
  local desktop_endpoint="unix://$HOME/.docker/run/docker.sock"
  local context_endpoint engine engine_os engine_name engine_id existing object engine_version engine_memory download='' digest token response flag
  local expected_engine_id action=install
  while (($#)); do
    flag=$1; shift
    case "$flag" in
      --existing-docker|--local-only) ;;
      --version)
        (($#)) || fail '--version needs a value'
        [[ $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'use --version vX.Y.Z'
        REQUESTED_VERSION=$1; shift ;;
      --check|--dry-run)
        [[ $action != console ]] || fail '--check and --console cannot be combined'
        action=check ;;
      --console)
        [[ $action != check ]] || fail '--check and --console cannot be combined'
        action=console ;;
      --upgrade)
        [[ $action == install ]] || fail '--upgrade cannot be combined with --console or --check'
        action=upgrade ;;
      --help|-h)
        printf '%s\n' 'Usage: install.sh --existing-docker [--version vX.Y.Z | --console | --check | --upgrade]' \
          'Use the verified local Docker Desktop engine, always with private loopback ingress.'
        return ;;
      *) fail "unsupported Docker Desktop option: $flag (this path is local-only)" ;;
    esac
  done

  [[ $(id -u) != 0 ]] || fail 'run the macOS installer without sudo'
  [[ $HOME == /* && $HOME != *$'\n'* && $HOME != *$'\r'* ]] || fail 'invalid home directory'
  macos_desktop_probe
  REQUESTED_VERSION=${REQUESTED_VERSION:-}
  MANIFEST_URL="$DEFAULT_MANIFEST_URL"
  if [[ -n $REQUESTED_VERSION ]]; then MANIFEST_URL="$RELEASE_ORIGIN/$REQUESTED_VERSION/images.env"; fi
  umask 077
  trap 'rm -f -- "$MANIFEST_FILE" "$download"' EXIT
  if [[ $action == console ]]; then
    [[ -z $REQUESTED_VERSION ]] || fail '--version cannot be combined with --console'
    macos_desktop_existing_state
    if [[ -t 1 ]]; then
      token=$(macos_desktop_compose exec -T control sh -c 'test -s /data/setup-token && cat /data/setup-token') || token=''
      if [[ $token =~ ^[A-Za-z0-9_-]{32}$ ]]; then
        printf 'Open this one-time owner setup URL; do not share it:\n  http://localhost:4310/setup#token=%s\n' "$token"
        return
      fi
    fi
    say 'Private console: http://localhost:4310 (use --console in a terminal if you still need the one-time setup URL)'
    return
  fi

  if [[ $action == upgrade ]]; then
    [[ -z $REQUESTED_VERSION ]] || fail '--version cannot be combined with --upgrade'
    macos_desktop_existing_state
    load_manifest; validate_release_values
    macos_desktop_install_host_command
    "$desktop_state/knotplane-desktop-host" desktop-update --state "$desktop_state"
    say 'Docker Desktop Knotplane release update completed.'
    return
  fi

  macos_desktop_assert_fresh
  load_manifest; validate_release_values
  download=$(mktemp)
  curl --fail --show-error --silent --location --proto '=https' --tlsv1.2 "$(compose_url)" --output "$download"
  digest=$(shasum -a 256 "$download" | awk '{print $1}')
  [[ $digest == "$KNOTPLANE_COMPOSE_SHA256" ]] || fail 'Compose release checksum does not match the image manifest'
  if [[ $action == check ]]; then
    say "Validated local Docker Desktop and immutable release $(release_id); no changes made"
    return
  fi
  expected_engine_id=$engine_id
  if [[ ${macos_selected_desktop:-explicit} == auto ]]; then macos_desktop_confirm; fi
  # Recheck the target after downloads/confirmation, before persisting state or changing the daemon.
  macos_desktop_probe
  [[ $engine_id == "$expected_engine_id" ]] || fail 'the Docker Desktop engine changed during preflight; no changes made'
  macos_desktop_assert_fresh
  say 'Using your local Docker Desktop engine. Knotplane Agent has full access to that engine; use a separate VM if it is shared or contains sensitive workloads.'
  mkdir -m 700 -- "$desktop_state" || fail 'cannot create fresh Docker Desktop install state'
  install -m 0600 "$MANIFEST_FILE" "$desktop_state/images.env"
  install -m 0600 "$download" "$desktop_state/compose.yaml"
  printf '%s\n' "$engine_id" > "$desktop_state/engine-id"
  cat > "$desktop_state/desktop.env" <<EOF
KNOTPLANE_ADMIN_BIND=127.0.0.1
KNOTPLANE_ADMIN_PORT=4310
KNOTPLANE_SITES_PORT=4311
KNOTPLANE_CONSOLE_TUNNEL_PORT=4322
KNOTPLANE_ROUTE_BIND=127.0.0.1
KNOTPLANE_HTTP_PORT=8080
KNOTPLANE_HTTPS_PORT=8443
KNOTPLANE_UPDATE_DIRECTORY=$desktop_state/update-control
EOF
  mkdir -m 700 -- "$desktop_state/update-control"
  macos_desktop_install_host_command
  "$desktop_state/knotplane-desktop-host" desktop-enable-ui-updates --state "$desktop_state"
  macos_desktop_docker pull "$KNOTPLANE_MEDIA_WORKER_IMAGE"
  macos_desktop_compose pull control agent ingress
  macos_desktop_compose up --no-build -d || fail 'Docker Desktop activation failed; state was kept. See the VM guide'
  local deadline=$((SECONDS + 90))
  while (( SECONDS < deadline )); do
    response=$(macos_desktop_compose ps --services --status running) || response=''
    if grep -Fxq control <<<"$response" && grep -Fxq agent <<<"$response" && grep -Fxq ingress <<<"$response" &&
      macos_desktop_compose exec -T control node -e 'const r=require("node:http").get({socketPath:"/run/knotplane/agent.sock",path:"/health"}, x=>{ x.resume(); process.exitCode=x.statusCode===200?0:1 }); r.on("error",()=>{process.exitCode=1}); r.setTimeout(2000,()=>r.destroy());' >/dev/null 2>&1; then
      response=$(curl --noproxy '*' --fail --silent --max-time 2 http://127.0.0.1:4310/api/v1/session) || response=''
      if [[ $response == *'"initialized":false'* ]]; then
        if [[ -t 1 ]]; then
          token=$(macos_desktop_compose exec -T control sh -c 'test -s /data/setup-token && cat /data/setup-token') || token=''
          if [[ $token =~ ^[A-Za-z0-9_-]{32}$ ]]; then
            printf 'Open this one-time owner setup URL; do not share it:\n  http://localhost:4310/setup#token=%s\n' "$token"
            return
          fi
        fi
        say 'Private console: http://localhost:4310. Use --console or --existing-docker --console in a terminal to display the setup URL.'
        return
      fi
    fi
    sleep 2
  done
  fail 'Docker Desktop services or local setup did not become ready; state was kept. See the VM guide'
)

# Pin the exact signed and notarized Canonical macOS package. Update the URL
# and digest together after reviewing the upstream release.
macos_install_multipass() (
  local dir version
  local url='https://github.com/canonical/multipass/releases/download/v1.17.2/multipass-1.17.2%2Bmac-Darwin.pkg'
  local digest='87bea28b67857eda23d61a5c5133dfd08da6bd082002d44585aa02bbb46dff0a'
  (: </dev/tty) 2>/dev/null || fail 'installing Multipass requires a terminal for administrator approval'
  version=$(/usr/bin/sw_vers -productVersion)
  [[ ${version%%.*} =~ ^[0-9]+$ ]] && (( ${version%%.*} >= 14 )) ||
    fail 'automatic Multipass installation requires macOS 14 or newer'
  dir=$(mktemp -d)
  trap 'rm -rf -- "$dir"' EXIT
  say 'Downloading Canonical Multipass v1.17.2; macOS will ask for administrator approval before installing.'
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 --retry 2 "$url" --output "$dir/multipass.pkg"
  printf '%s  %s\n' "$digest" "$dir/multipass.pkg" | /usr/bin/shasum -a 256 --check --status ||
    fail 'Multipass package checksum did not match; nothing was installed'
  LC_ALL=C /usr/sbin/spctl --assess --type install --verbose=4 "$dir/multipass.pkg" >"$dir/assessment" 2>&1 ||
    fail 'macOS did not accept the Multipass package signature'
  grep -Fxq 'source=Notarized Developer ID' "$dir/assessment" &&
    grep -Fxq 'origin=Developer ID Installer: Canonical Group Limited (X4QN7LTP59)' "$dir/assessment" ||
    fail 'Multipass package did not match the notarized Canonical developer identity'
  /usr/bin/sudo /usr/sbin/installer -pkg "$dir/multipass.pkg" -target / </dev/tty
)

# The production script is standalone (including when read from stdin).
# Keep macOS-only setup in a subshell so its state/traps don't alter Linux.
macos_main() (
  local vm=knotplane-vm state="$HOME/.knotplane-vm" action=install version='' ip key_type key_data
  local config guest_url='https://knotplane.tah5882.dev/install.sh'
  local -a ssh_opts guest_args
  while (($#)); do
    case "$1" in
      --version)
        (($# >= 2)) || fail '--version needs a value'
        [[ $2 =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'use --version vX.Y.Z'
        version=$2; shift 2 ;;
      --local-only) shift ;;
      --console)
        [[ $action != check ]] || fail '--console cannot be combined with --check'
        action=console; shift ;;
      --check|--dry-run)
        [[ $action != console ]] || fail '--console cannot be combined with --check'
        action=check; shift ;;
      --public-ip) fail 'macOS host installers are local-only. For explicit public-IP deployments, prepare the VM first and install inside it: https://github.com/Knotplane/installer/tree/main/vm' ;;
      *) fail "unsupported macOS option: $1" ;;
    esac
  done
  if [[ $action == check ]]; then
    [[ $(id -u) != 0 ]] || fail 'check as your normal macOS user, without sudo'
    if command -v multipass >/dev/null 2>&1; then
      say 'Would use existing Multipass to create a private Ubuntu 24.04 VM (4 CPUs, 8 GiB RAM, 40 GiB disk).'
    else
      say 'Would install the notarized Canonical Multipass package; requires macOS 14+ and administrator approval.'
    fi
    say 'Nothing was installed; guest image and release were not checked.'
    return 0
  fi
  [[ $(id -u) != 0 ]] || fail 'run the macOS installer without sudo: curl -fsSL https://knotplane.tah5882.dev/install.sh | bash'
  [[ $(uname -m) == arm64 || $(uname -m) == x86_64 ]] || fail 'macOS requires Apple Silicon or Intel x86-64'

  if [[ $action == install && ( -e $state || -L $state ) ]]; then
    fail 'macOS installer state already exists; use --console if installation succeeded or see the VM guide'
  fi
  if ! command -v multipass >/dev/null 2>&1; then
    [[ $action == install ]] || fail 'Multipass is not available'
    macos_install_multipass
    export PATH="/usr/local/bin:$PATH"
    command -v multipass >/dev/null 2>&1 || fail 'Multipass installed but is not on PATH'
  fi

  if [[ $action == install ]]; then
    umask 077
    mkdir -m 700 -- "$state" || fail 'macOS installer state already exists; use --console if installation succeeded or see the VM guide'
    ssh-keygen -q -t ed25519 -N '' -C knotplane-multipass -f "$state/console-key"
    config="$state/cloud-init.yaml"
    trap 'rm -f -- "$config"' EXIT
    {
      printf '#cloud-config\nssh_pwauth: false\nssh_authorized_keys:\n'
      awk 'NR==1 { printf "  - %s %s\n", $1, $2 }' "$state/console-key.pub"
    } > "$config"
    if ! multipass launch 24.04 --name "$vm" --cpus 4 --memory 8G --disk 40G --cloud-init "$config"; then
      fail 'the fresh VM could not be launched; no existing VM was used. See the VM guide before trying again'
    fi
    if ! IFS=' ' read -r key_type key_data _ < <(multipass exec -n "$vm" -- cat /etc/ssh/ssh_host_ed25519_key.pub); then
      fail 'could not read the SSH host key from the new guest'
    fi
    [[ $key_type == ssh-ed25519 && $key_data =~ ^[A-Za-z0-9+/]+=*$ ]] || fail 'invalid guest SSH host key'
    printf 'knotplane-multipass %s %s\n' "$key_type" "$key_data" > "$state/known_hosts"
    guest_args=(--local-only)
    [[ -z $version ]] || guest_args+=(--version "$version")
    if ! multipass exec -n "$vm" -- bash -c '
      set -euo pipefail
      installer=$(mktemp)
      trap '\''rm -f -- "$installer"'\'' EXIT
      curl --fail --silent --show-error --location --proto "=https" --tlsv1.2 "$1" --output "$installer"
      shift
      sudo bash "$installer" "$@" | cat
    ' bash "$guest_url" "${guest_args[@]}"; then
      fail 'guest installation failed; the VM and its data were preserved. See the VM guide'
    fi
    touch "$state/installed"
  else
    [[ -z $version ]] || fail '--version only selects the first install'
    [[ -d $state && ! -L $state && -O $state && -f "$state/installed" && ! -L "$state/installed" ]] ||
      fail 'no managed Knotplane installation found; see the VM guide'
    multipass start "$vm" || fail 'cannot start the managed VM'
  fi

  cd -- "$state"
  [[ -f console-key && ! -L console-key && -f known_hosts && ! -L known_hosts ]] || fail 'missing or invalid console key files'
  ip=$(multipass exec -n "$vm" -- ip -4 route get 1.1.1.1 | awk '{ for (i=1;i<NF;i++) if ($i=="src") {print $(i+1); exit} }')
  [[ $ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || fail 'cannot determine guest IPv4 address'
  ssh_opts=(-F /dev/null -i ./console-key -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes
    -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null
    -o 'UserKnownHostsFile=./known_hosts' -o HostKeyAlias=knotplane-multipass -S ./console.sock)
  if ! ssh "${ssh_opts[@]}" -O check "ubuntu@$ip" >/dev/null 2>&1; then
    ssh "${ssh_opts[@]}" -fMN -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
      -L 127.0.0.1:4310:127.0.0.1:4310 "ubuntu@$ip" ||
      fail 'could not open the private console tunnel; check port 4310 and re-run with --console'
  fi
  say 'Private console: http://localhost:4310'
  # No secret on redirected stdout. Use the guest management tool on a TTY.
  if [[ -t 1 ]] && (: </dev/tty) 2>/dev/null; then
    ssh "${ssh_opts[@]}" -tt "ubuntu@$ip" sudo knotplane-host setup-url </dev/tty ||
      say 'If the owner is already registered, sign in at http://localhost:4310'
  else
    say 'For first-time setup, run install.sh --console interactively to display the one-time setup URL.'
  fi
)

macos_dispatch() (
  local backend=auto action=install help=0 version_seen=0 public=0
  local option desktop_context='' desktop_socket="$HOME/.docker/run/docker.sock"
  local desktop_state="$HOME/.knotplane-docker-desktop" vm_state="$HOME/.knotplane-vm"
  local macos_selected_desktop=explicit
  local -a forwarded
  forwarded=()
  while (($#)); do
    option=$1; shift
    case "$option" in
      --existing-docker|--vm)
        [[ $backend == auto || $backend == "$option" ]] || fail '--existing-docker and --vm cannot be combined'
        backend=$option ;;
      --check|--dry-run)
        [[ $action != console ]] || fail '--check and --console cannot be combined'
        action=check; forwarded+=("$option") ;;
      --console)
        [[ $action != check ]] || fail '--check and --console cannot be combined'
        action=console; forwarded+=("$option") ;;
      --upgrade)
        [[ $action == install ]] || fail '--upgrade cannot be combined with --console or --check'
        action=upgrade; forwarded+=("$option") ;;
      --version)
        (($#)) || fail '--version needs a value'
        [[ $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'use --version vX.Y.Z'
        version_seen=1; forwarded+=("$option" "$1"); shift ;;
      --local-only) forwarded+=("$option") ;;
      --public-ip) public=1; if (($#)); then shift; fi ;;
      --help|-h) help=1 ;;
      *) fail "unsupported macOS option: $option" ;;
    esac
  done
  if ((help)); then
    if [[ $backend == --existing-docker ]]; then macos_desktop_main --help; return; fi
    printf '%s\n' 'Usage (macOS): install.sh [--existing-docker | --vm] [--version vX.Y.Z] [--check | --upgrade]' \
      '       install.sh [--existing-docker | --vm] --console' \
      'Interactive installs prefer verified local Docker Desktop and ask before enabling Agent access.' \
      'Use --vm for a private Multipass VM, or choose --existing-docker explicitly in automation.' \
      'For public deployments, see https://github.com/Knotplane/installer/tree/main/vm'
    return 0
  fi
  if ((public)); then
    fail 'macOS host installers are local-only. For explicit public-IP deployments, prepare the VM first and install inside it: https://github.com/Knotplane/installer/tree/main/vm'
  fi
  [[ $(id -u) != 0 ]] || fail 'run the macOS installer without sudo'
  [[ $HOME == /* && $HOME != *$'\n'* && $HOME != *$'\r'* ]] || fail 'invalid home directory'
  [[ $action != console || $version_seen == 0 ]] || fail '--version cannot be combined with --console'
  # Bash 3.2 treats an empty array as unset under nounset.
  set -- ${forwarded[@]+"${forwarded[@]}"}
  if [[ $backend == --vm ]]; then macos_main "$@"; return; fi
  if [[ $backend == --existing-docker ]]; then macos_desktop_main "$@"; return; fi

  if [[ $action == console ]]; then
    if [[ -e $desktop_state || -L $desktop_state ]]; then
      [[ ! -e $vm_state && ! -L $vm_state ]] || fail 'multiple macOS installations found; use --existing-docker --console or --vm --console'
      macos_desktop_main "$@"
    else
      macos_main "$@"
    fi
    return
  fi

  if [[ $action == install ]]; then
    [[ ! -e $vm_state && ! -L $vm_state && ! -e $desktop_state && ! -L $desktop_state ]] ||
      fail 'macOS installer state already exists; use --console if installation succeeded or see the VM guide'
    [[ -t 1 ]] || fail 'non-interactive macOS install: choose --existing-docker for local Docker Desktop or --vm for a separate VM'
  fi

  if [[ $action == upgrade ]]; then
    [[ $backend != --vm ]] || fail 'run Knotplane updates inside the managed VM with sudo knotplane-host update'
    [[ -e $desktop_state && ! -L $desktop_state ]] || fail 'no Docker Desktop Knotplane deployment found'
    macos_desktop_main "$@"
    return
  fi

  # A present IPC path or Desktop context is a candidate, not trusted evidence.
  # Reject unsupported/stale/mismatched candidates in the full probe rather than
  # silently switching to a different backend. Do not query the active context.
  if command -v docker >/dev/null 2>&1; then
    desktop_context=$(env -i PATH="$PATH" HOME="$HOME" docker context inspect desktop-linux \
      --format '{{.Endpoints.docker.Host}}' 2>/dev/null) || desktop_context=''
  fi
  if [[ -e $desktop_socket || -L $desktop_socket || -n $desktop_context ]]; then
    macos_selected_desktop=auto
    macos_desktop_main "$@"
  else
    say 'No local Docker Desktop endpoint found; using the separate Multipass VM path.'
    macos_main "$@"
  fi
)

if [[ ${KNOTPLANE_INSTALLER_LIBRARY:-} != 1 ]]; then
  case "$(uname -s)" in
    Darwin) macos_dispatch "$@" ;;
    *) main "$@" ;;
  esac
fi
