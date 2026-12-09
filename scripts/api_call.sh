#!/bin/bash
# api_call.sh — Make API calls with automatic server startup and retry
# Usage:
#   ./scripts/api_call.sh "/api/data/schedule/2024"
#   ./scripts/api_call.sh "/api/data/races/monaco-2024/telemetry" -o /tmp/telemetry.json
#   ./scripts/api_call.sh "/api/data/races/monaco-2024/telemetry" --raw

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
API_URL="http://127.0.0.1:8000"
MAX_RETRIES=3
RETRY_DELAY=5

OUTPUT_FILE=""
RAW_OUTPUT=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        -o|--output)
            OUTPUT_FILE="$2"
            shift 2
            ;;
        -r|--raw)
            RAW_OUTPUT=true
            shift
            ;;
        *)
            ENDPOINT="$1"
            shift
            ;;
    esac
done

if [ -z "${ENDPOINT:-}" ]; then
    echo "Usage: $0 <endpoint> [-o output_file] [--raw]"
    echo "Examples:"
    echo "  $0 \"/api/data/schedule/2024\""
    echo "  $0 \"/api/data/races/monaco-2024/telemetry\" -o /tmp/telemetry.json"
    exit 1
fi

# Ensure API is running
if ! curl -sf --max-time 3 "${API_URL}/health" > /dev/null 2>&1; then
    echo "API not running. Starting with nohup..." >&2
    "$SCRIPT_DIR/start_api.sh" >&2
fi

# Make the API call with retries
for attempt in $(seq 1 $MAX_RETRIES); do
    echo "Attempt $attempt/$MAX_RETRIES..." >&2

    HTTP_CODE=$(curl -s -w "%{http_code}" --max-time 180 \
        "${API_URL}${ENDPOINT}" \
        -o /tmp/api_response.json 2>/dev/null || echo "000")

    if [ "$HTTP_CODE" = "200" ]; then
        if [ "$RAW_OUTPUT" = "true" ]; then
            cat /tmp/api_response.json
        elif [ -n "$OUTPUT_FILE" ]; then
            cp /tmp/api_response.json "$OUTPUT_FILE"
            echo "Response saved to $OUTPUT_FILE" >&2
        else
            cat /tmp/api_response.json
        fi

        rm -f /tmp/api_response.json
        exit 0
    fi

    echo "HTTP $HTTP_CODE — retrying in ${RETRY_DELAY}s..." >&2
    sleep "$RETRY_DELAY"
done

echo "ERROR: Failed after $MAX_RETRIES attempts (HTTP $HTTP_CODE)" >&2
cat /tmp/api_response.json 2>/dev/null || true
rm -f /tmp/api_response.json
exit 1
