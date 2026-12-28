#!/usr/bin/env sh
set -eu

REPO="lestercrafton/aisight"
REF="${AISIGHT_REF:-main}"
INSTALL_DIR="${AISIGHT_DIR:-$HOME/.local/share/aisight}"
BIN_DIR="${AISIGHT_BIN_DIR:-$HOME/.local/bin}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >=20 is required (https://nodejs.org)" >&2
  exit 1
fi

echo "Installing aisight ($REF) from github.com/$REPO..."
mkdir -p "$INSTALL_DIR" "$BIN_DIR"

TMP_TAR="$(mktemp)"
cleanup() { rm -f "$TMP_TAR"; }
trap cleanup EXIT

curl -fsSL "https://github.com/$REPO/archive/refs/heads/$REF.tar.gz" -o "$TMP_TAR" 2>/dev/null \
  || curl -fsSL "https://github.com/$REPO/archive/refs/tags/$REF.tar.gz" -o "$TMP_TAR"

rm -rf "$INSTALL_DIR"/*
tar -xzf "$TMP_TAR" --strip-components=1 -C "$INSTALL_DIR"
chmod +x "$INSTALL_DIR/bin/aisight.mjs"
ln -sf "$INSTALL_DIR/bin/aisight.mjs" "$BIN_DIR/aisight"

echo "Installed aisight v$("$BIN_DIR/aisight" --version) -> $BIN_DIR/aisight"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Add $BIN_DIR to your PATH: export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac
