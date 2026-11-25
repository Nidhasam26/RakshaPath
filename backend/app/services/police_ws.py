import json
import logging
from typing import List, Dict, Any, Set
from fastapi import WebSocket

logger = logging.getLogger(__name__)


class PoliceWebSocketManager:
    """Manages real-time WebSocket connections for police dispatch operators."""

    def __init__(self):
        self.active_connections: Set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.add(websocket)
        logger.info(f"Operator WebSocket connected. Total active: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket) -> None:
        self.active_connections.discard(websocket)
        logger.info(f"Operator WebSocket disconnected. Remaining active: {len(self.active_connections)}")

    async def broadcast(self, message: Dict[str, Any]) -> None:
        """Pushes event payload to all authenticated operator connections."""
        if not self.active_connections:
            return

        payload = json.dumps(message, default=str)
        dead_sockets: List[WebSocket] = []

        for ws in list(self.active_connections):
            try:
                await ws.send_text(payload)
            except Exception as e:
                logger.warning(f"Failed to send to WebSocket, marking for removal: {e}")
                dead_sockets.append(ws)

        for dead_ws in dead_sockets:
            self.disconnect(dead_ws)

    def broadcast_sync(self, message: Dict[str, Any]) -> None:
        """Synchronous wrapper for broadcasting from DB service callbacks if an event loop is running."""
        import asyncio
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():
                asyncio.create_task(self.broadcast(message))
            else:
                loop.run_until_complete(self.broadcast(message))
        except Exception as e:
            logger.debug(f"Could not broadcast sync WebSocket message (no active loop): {e}")


police_ws_manager = PoliceWebSocketManager()
