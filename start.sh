#!/bin/zsh
cd "$(dirname "$0")"
PYTHON_BIN="${PYTHON_BIN:-python3}"
exec "$PYTHON_BIN" -m uvicorn server:app --host 127.0.0.1 --port 8768
