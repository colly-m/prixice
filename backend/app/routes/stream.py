import asyncio
import json
import socket
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

logger = logging.getLogger(__name__)
router = APIRouter()

TCP_HOST = "127.0.0.1"
TCP_PORT = 9999
RECONNECT_DELAY = 2.0
READ_TIMEOUT = 0.5


class TelemetryRelay:
    """Relays frames from f1-race-replay's TCP stream (localhost:9999)
    to WebSocket clients connected via our FastAPI backend."""

    def __init__(self):
        self._clients: set[WebSocket] = set()

    def register(self, ws: WebSocket) -> None:
        self._clients.add(ws)
        logger.info("WebSocket client registered (%d total)", len(self._clients))

    def unregister(self, ws: WebSocket) -> None:
        self._clients.discard(ws)
        logger.info("WebSocket client unregistered (%d remaining)", len(self._clients))

    async def broadcast(self, message: str) -> None:
        dead: set[WebSocket] = set()
        for ws in self._clients:
            try:
                await ws.send_text(message)
            except WebSocketDisconnect:
                dead.add(ws)
            except Exception:
                dead.add(ws)
        for ws in dead:
            self._clients.discard(ws)

    async def _tcp_to_ws(self) -> None:
        while True:
            try:
                reader = asyncio.StreamReader()
                protocol = asyncio.StreamReaderProtocol(reader)
                await asyncio.get_event_loop().create_connection(
                    lambda: protocol, TCP_HOST, TCP_PORT
                )

                logger.info("Connected to f1-race-replay TCP stream at %s:%s", TCP_HOST, TCP_PORT)
                buf = ""
                while True:
                    data = await reader.read(4096)
                    if not data:
                        break
                    buf += data.decode("utf-8", errors="replace")
                    while "\n" in buf:
                        line, buf = buf.split("\n", 1)
                        line = line.strip()
                        if line:
                            try:
                                json.loads(line)
                            except json.JSONDecodeError:
                                continue
                            await self.broadcast(line)

            except (ConnectionRefusedError, OSError):
                logger.warning(
                    "f1-race-replay TCP stream not available at %s:%s — "
                    "falling back to batch API mode", TCP_HOST, TCP_PORT
                )
                await asyncio.sleep(RECONNECT_DELAY)
            except Exception as exc:
                logger.error("TCP relay error: %s", exc)
                await asyncio.sleep(RECONNECT_DELAY)

    def start(self) -> None:
        asyncio.create_task(self._tcp_to_ws())


relay = TelemetryRelay()


@router.websocket("/ws/telemetry/{race_id}")
async def telemetry_websocket(websocket: WebSocket, race_id: str):
    """WebSocket endpoint for real-time telemetry.

    If f1-race-replay is running with --telemetry, frames arrive
    via TCP on localhost:9999 and are relayed here.
    If it's not running, clients should fall back to the REST batch API.
    """
    await websocket.accept()
    relay.register(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        relay.unregister(websocket)
