#!/usr/bin/env bash
set -euo pipefail

# Restore dependencies after a task merge. npm install honors package-lock.json
# while incorporating any dependency changes introduced by the merged task.
npm install --no-audit --no-fund

# Match the deployment build's memory limit and Webpack configuration.
NODE_OPTIONS=--max-old-space-size=3072 npx next build --webpack

# Database migrations are intentionally not automatic. Add an explicit,
# reviewed migration command here only when the project has one.