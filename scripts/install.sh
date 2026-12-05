#!/bin/sh
set -e
# Install dependencies
if [ -f "package-lock.json" ]; then
  npm ci
elif [ -f "package.json" ]; then
  npm install
fi
