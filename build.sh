#!/bin/sh
set -e

# Build the Vite frontend
# The install step (bun install) has already populated node_modules
exec node node_modules/vite/bin/vite.js build
