#!/bin/bash

# Load environment from .env file
cd "/Volumes/G-DRIVE PRO/Programming/yt-factory"

# Source homebrew environment
eval "$(/opt/homebrew/bin/brew shellenv)"

# Run the scheduler
exec /opt/homebrew/bin/npx tsx src/index.ts schedule start --channel cozy-sleep
