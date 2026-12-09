#!/usr/bin/env bash
set -euo pipefail

MODE="check"
if [[ "${1:-}" == "--install" ]]; then
  MODE="install"
elif [[ "${1:-}" == "--check" || -z "${1:-}" ]]; then
  MODE="check"
else
  echo "Usage: $0 [--check|--install]" >&2
  exit 2
fi

if [[ ! -f /etc/os-release ]]; then
  echo "Unsupported Linux environment: /etc/os-release is missing." >&2
  exit 1
fi

# shellcheck source=/dev/null
source /etc/os-release
DISTRO_ID="${ID:-unknown}"
DISTRO_LIKE="${ID_LIKE:-}"

PKG_MANAGER=""
PACKAGES=()

case "${DISTRO_ID}" in
  ubuntu|debian|pop|linuxmint)
    PKG_MANAGER="apt"
    PACKAGES=(
      libwebkit2gtk-4.1-0
      libgtk-3-0
      libayatana-appindicator3-1
      libfuse2
      librsvg2-2
      openssh-client
      ca-certificates
      openssl
    )
    ;;
  fedora|rhel|centos|rocky|almalinux)
    PKG_MANAGER="dnf"
    PACKAGES=(
      webkit2gtk4.1
      gtk3
      libappindicator-gtk3
      fuse-libs
      librsvg2
      openssh-clients
      ca-certificates
      openssl
    )
    ;;
  arch|manjaro|endeavouros)
    PKG_MANAGER="pacman"
    PACKAGES=(
      webkit2gtk-4.1
      gtk3
      libappindicator-gtk3
      fuse2
      librsvg
      openssh
      ca-certificates
      openssl
    )
    ;;
  *)
    if [[ "${DISTRO_LIKE}" == *"debian"* || "${DISTRO_LIKE}" == *"ubuntu"* ]]; then
      PKG_MANAGER="apt"
      PACKAGES=(libwebkit2gtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1 libfuse2 librsvg2-2 openssh-client ca-certificates openssl)
    elif [[ "${DISTRO_LIKE}" == *"rhel"* || "${DISTRO_LIKE}" == *"fedora"* ]]; then
      PKG_MANAGER="dnf"
      PACKAGES=(webkit2gtk4.1 gtk3 libappindicator-gtk3 fuse-libs librsvg2 openssh-clients ca-certificates openssl)
    else
      echo "Unsupported Linux distribution '${DISTRO_ID}' (ID_LIKE='${DISTRO_LIKE}')." >&2
      echo "Install WebKitGTK 4.1, GTK 3, libappindicator3, libfuse2, librsvg2, openssh-client, and openssl using your distribution package manager." >&2
      exit 1
    fi
    ;;
esac

missing_bins=()
for cmd in ssh openssl; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    missing_bins+=("${cmd}")
  fi
done

missing_libs=()
if command -v ldconfig >/dev/null 2>&1; then
  LD_CACHE="$(ldconfig -p 2>/dev/null || true)"
  for lib in libwebkit2gtk-4.1 libgtk-3 libayatana-appindicator3 librsvg-2 libfuse; do
    if [[ "${LD_CACHE}" != *"${lib}"* ]]; then
      missing_libs+=("${lib}")
    fi
  done
fi

case "${PKG_MANAGER}" in
  apt)
    INSTALL_CMD="sudo apt-get update && sudo apt-get install -y ${PACKAGES[*]}"
    ;;
  dnf)
    INSTALL_CMD="sudo dnf install -y ${PACKAGES[*]}"
    ;;
  pacman)
    INSTALL_CMD="sudo pacman -Sy --needed ${PACKAGES[*]}"
    ;;
esac

echo "Detected distribution: ${DISTRO_ID} (package manager: ${PKG_MANAGER})"
echo "Recommended install command:"
echo "  ${INSTALL_CMD}"

if [[ ${#missing_bins[@]} -gt 0 || ${#missing_libs[@]} -gt 0 ]]; then
  echo "Missing runtime components detected:"
  [[ ${#missing_bins[@]} -gt 0 ]] && echo "  Binaries: ${missing_bins[*]}"
  [[ ${#missing_libs[@]} -gt 0 ]] && echo "  Shared libraries: ${missing_libs[*]}"
  if [[ "${MODE}" == "install" ]]; then
    if [[ "${PKG_MANAGER}" == "apt" ]]; then
      sudo apt-get update && sudo apt-get install -y "${PACKAGES[@]}"
    elif [[ "${PKG_MANAGER}" == "dnf" ]]; then
      sudo dnf install -y "${PACKAGES[@]}"
    else
      sudo pacman -Sy --needed "${PACKAGES[@]}"
    fi
  else
    exit 1
  fi
else
  echo "All required Linux runtime binaries and desktop shared libraries appear present."
fi
