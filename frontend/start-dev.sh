#!/bin/bash
# Startup script for F1 dApp frontend dev server
# Uses Node.js v20 (via nvm) and runs from /tmp/f1-install for fast filesystem access.
# The /mnt/c/ Windows mount is too slow for Node.js module loading, so we sync
# source files to a fast ext4 filesystem location and run from there.

PROJECT_DIR="/mnt/c/Users/collins/Dapps/fomu1-ex/frontend"
DEV_DIR="/tmp/f1-install"

# Source nvm and use Node v20 (system Node v26 is incompatible with react-scripts)
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
nvm use 20 > /dev/null 2>&1 || true
export PATH="$HOME/.nvm/versions/node/v20.18.3/bin:$PATH"

# Initialize dev directory if missing (fresh WSL session clears /tmp)
if [ ! -d "$DEV_DIR/node_modules" ]; then
  echo "Setting up dev environment in $DEV_DIR..."
  mkdir -p "$DEV_DIR"
  cp "$PROJECT_DIR/package.json" "$DEV_DIR/"
  cp "$PROJECT_DIR/package-lock.json" "$DEV_DIR/"
  cd "$DEV_DIR"
  npm install --no-audit --no-fund --legacy-peer-deps
fi

# Sync source files from project to dev dir (fast ext4 filesystem)
rsync -a --delete \
  --exclude=node_modules \
  --exclude=package-lock.json \
  "$PROJECT_DIR/" "$DEV_DIR/"

# Start dev server
cd "$DEV_DIR"
BROWSER=none npm start
