#!/bin/sh
# Firefox on Linux only. Usage: install-wifi-helper-firefox-linux.sh '<firefox-addon-id>'

set -eu

HOST_NAME="com.monica_pass.mdbx2"

[ $# -eq 1 ] || { echo "usage: $0 '<firefox-addon-id>'" >&2; exit 2; }
ID=$1
case $ID in
  *[!A-Za-z0-9@._{}-]*) echo "Invalid add-on ID: $ID" >&2; exit 2 ;;
esac
case $ID in
  '{'*'}'|*@*) ;;
  *) echo "Add-on ID must look like {guid} or name@domain: $ID" >&2; exit 2 ;;
esac

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
HELPER_BIN=${HELPER_BIN:-$HERE/target/release/monica-mdbx2-host}

DATA_HOME=${XDG_DATA_HOME:-$HOME/.local/share}
INSTALL_DIR=$DATA_HOME/monica
APP_DATA_DIR=$DATA_HOME/monica-data
NM_DIR=$HOME/.mozilla/native-messaging-hosts

if [ ! -x "$HELPER_BIN" ]; then
  echo "Building the helper (needs Rust 1.86.0 via rustup)..."
  (cd "$REPO" && npm run build:mdbx2-host)
fi
[ -x "$HELPER_BIN" ] || { echo "Helper binary not found: $HELPER_BIN" >&2; exit 1; }

mkdir -p "$INSTALL_DIR" "$NM_DIR"
mkdir -p "$APP_DATA_DIR" && chmod 700 "$APP_DATA_DIR"
cp -f "$HELPER_BIN" "$INSTALL_DIR/monica-mdbx2-host"
chmod 755 "$INSTALL_DIR/monica-mdbx2-host"

cat > "$INSTALL_DIR/monica-host-wrapper.sh" <<EOF
export LOCALAPPDATA="$APP_DATA_DIR"
exec "$INSTALL_DIR/monica-mdbx2-host" "\$@"
EOF
chmod 755 "$INSTALL_DIR/monica-host-wrapper.sh"

cat > "$NM_DIR/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Monica Wi-Fi communication",
  "path": "$INSTALL_DIR/monica-host-wrapper.sh",
  "type": "stdio",
  "allowed_extensions": ["$ID"]
}
EOF

echo "Installed helper:   $INSTALL_DIR/monica-mdbx2-host"
echo "Data folder:        $APP_DATA_DIR"
echo "Registered for:     $ID"
echo "Registration file:  $NM_DIR/$HOST_NAME.json"

if command -v snap >/dev/null 2>&1 && snap list firefox >/dev/null 2>&1; then
  echo "WARNING: Firefox is a snap and cannot use this registration. Use a native Firefox." >&2
fi
if command -v flatpak >/dev/null 2>&1 && flatpak list 2>/dev/null | grep -qi 'org.mozilla.firefox'; then
  echo "WARNING: Firefox is a Flatpak and cannot run this helper. Use a native Firefox." >&2
fi
echo "Restart Firefox fully, then reload the add-on."