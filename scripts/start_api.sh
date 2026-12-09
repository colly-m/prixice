#!/bin/bash
# start_api.sh — Start the PRIXICE backend API server with nohup
# Usage:
#   ./scripts/start_api.sh           # Start if not running, wait for readiness
#   ./scripts/start_api.sh --stop    # Stop the server
#   ./scripts/start_api.sh --status  # Check status

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PYTHON="$PROJECT_ROOT/.venv/bin/python"
PID_FILE="/tmp/prixice-api.pid"
LOG_FILE="/tmp/prixice-api.log"
PORT=8000
HEALTH_URL="http://127.0.0.1:${PORT}/health"

start_api() {
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(cat "$PID_FILE")
        if kill -0 "$pid" 2>/dev/null; then
            echo "API already running (PID $pid)"
            return 0
        fi
    fi

    if [ ! -f "$PYTHON" ]; then
        echo "ERROR: Python not found at $PYTHON"
        echo "Install dependencies: $PROJECT_ROOT/py-requirements.txt"
        exit 1
    fi

    echo "Starting PRIXICE API backend..."
    echo "  Python: $PYTHON"
    echo "  Port:   $PORT"
    echo "  Log:    $LOG_FILE"

    cd "$PROJECT_ROOT/ai"
    nohup "$PYTHON" -m uvicorn main:app \
        --host 0.0.0.0 \
        --port "$PORT" \
        > "$LOG_FILE" 2>&1 &
    local pid=$!
    echo "$pid" > "$PID_FILE"
    echo "  PID:    $pid"

    echo -n "Waiting for API to be ready"
    for i in $(seq 1 30); do
        if curl -sf --max-time 2 "$HEALTH_URL" > /dev/null 2>&1; then
            echo ""
            echo "API is ready!"
            return 0
        fi
        echo -n "."
        sleep 2
    done
    echo ""
    echo "ERROR: API did not start within 60 seconds."
    echo "Check logs: tail -f $LOG_FILE"
    exit 1
}

stop_api() {
    if [ -f "$PID_FILE" ]; then
        local pid
        pid=$(cat "$PID_FILE")
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
            sleep 2
            kill -9 "$pid" 2>/dev/null || true
        fi
        rm -f "$PID_FILE"
    fi
    pkill -f "uvicorn main:app" 2>/dev/null || true
    echo "API stopped."
}

status_api() {
    if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
        echo "API running (PID $(cat "$PID_FILE"))"
    else
        echo "API not running."
    fi

    if curl -sf --max-time 2 "$HEALTH_URL" > /dev/null 2>&1; then
        echo "Health check: OK"
    else
        echo "Health check: FAILED"
    fi
}

case "${1:-start}" in
    --stop)   stop_api ;;
    --status) status_api ;;
    start|"") start_api ;;
    *)
        echo "Usage: $0 [--stop|--status|start]"
        exit 1
        ;;
esac
