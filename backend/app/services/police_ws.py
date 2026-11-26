import json
import logging
from typing import List, Dict, Any, Set
from fastapi import WebSocket

logger = logging.getLogger(__name__)


import json
import logging
from typing import List, Dict, Any, Set
from fastapi import WebSocket
from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


class PoliceWebSocketManager:
    """Compatibility adapter delegating to the unified WebSocketManager."""

    @property
    def active_connections(self) -> Set[WebSocket]:
        return ws_manager.police_connections

    async def connect(self, websocket: WebSocket) -> None:
        await ws_manager.connect_police(websocket, operator_id=None, role="operator")

    def disconnect(self, websocket: WebSocket) -> None:
        ws_manager.disconnect(websocket)

    async def broadcast(self, message: Dict[str, Any]) -> None:
        event = message.get("event", "police_event")
        data = message.get("data", message)
        await ws_manager.broadcast_to_police(event, data)

    def broadcast_sync(self, message: Dict[str, Any]) -> None:
        event = message.get("event", "police_event")
        data = message.get("data", message)
        ws_manager.broadcast_sync(channel="police", target_id=None, event=event, data=data)


police_ws_manager = PoliceWebSocketManager()
