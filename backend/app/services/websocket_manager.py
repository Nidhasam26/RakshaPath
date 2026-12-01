import json
import uuid
import logging
import asyncio
from datetime import datetime, timezone
from typing import Dict, Set, Optional, Any, List
from fastapi import WebSocket, status
from pydantic import BaseModel

logger = logging.getLogger(__name__)


class ConnectionMetadata:
    def __init__(
        self,
        websocket: WebSocket,
        channel_type: str,
        channel_id: str,
        user_id: Optional[uuid.UUID] = None,
        role: Optional[str] = None,
        token_exp: Optional[datetime] = None,
    ):
        self.websocket = websocket
        self.channel_type = channel_type
        self.channel_id = channel_id
        self.user_id = user_id
        self.role = role
        self.token_exp = token_exp
        now = datetime.now(timezone.utc)
        self.connected_at = now
        self.last_heartbeat = now


class WebSocketManager:
    """
    Centralized Real-Time Communication Manager for RakshaPath.
    Supports authenticated channels:
      1. User/Traveller: updates scoped to user (trip deviations, hazard alerts, SOS status)
      2. Family Shared Trip: real-time breadcrumbs & alerts scoped to shared trip (token authenticated)
      3. Police Dispatch: real-time incident broadcasts & status changes (operator/admin/police authenticated)
    """

    def __init__(self):
        # Mappings of channels to active WebSockets
        self.user_connections: Dict[uuid.UUID, Set[WebSocket]] = {}
        self.trip_connections: Dict[uuid.UUID, Set[WebSocket]] = {}
        self.live_share_connections: Dict[uuid.UUID, Set[WebSocket]] = {}
        self.police_connections: Set[WebSocket] = set()
        self.metadata: Dict[WebSocket, ConnectionMetadata] = {}
        self._main_loop: Optional[asyncio.AbstractEventLoop] = None

    def _capture_running_loop(self) -> None:
        try:
            self._main_loop = asyncio.get_running_loop()
        except RuntimeError:
            pass

    async def connect_user(
        self,
        websocket: WebSocket,
        user_id: uuid.UUID,
        role: str,
        token_exp: Optional[datetime] = None,
    ) -> None:
        """Accepts and subscribes a WebSocket to a user's private channel."""
        self._capture_running_loop()
        await websocket.accept()
        if user_id not in self.user_connections:
            self.user_connections[user_id] = set()
        self.user_connections[user_id].add(websocket)
        self.metadata[websocket] = ConnectionMetadata(
            websocket=websocket,
            channel_type="user",
            channel_id=str(user_id),
            user_id=user_id,
            role=role,
            token_exp=token_exp,
        )
        logger.info(f"User {user_id} connected to WebSocket channel. Total user sessions: {len(self.user_connections[user_id])}")

    async def connect_trip_share(
        self,
        websocket: WebSocket,
        trip_id: uuid.UUID,
    ) -> None:
        """Accepts and subscribes a Family guest WebSocket to a specific trip share channel."""
        self._capture_running_loop()
        await websocket.accept()
        if trip_id not in self.trip_connections:
            self.trip_connections[trip_id] = set()
        self.trip_connections[trip_id].add(websocket)
        self.metadata[websocket] = ConnectionMetadata(
            websocket=websocket,
            channel_type="trip_share",
            channel_id=str(trip_id),
        )
        logger.info(f"Family subscriber connected to trip {trip_id}. Active family sockets: {len(self.trip_connections[trip_id])}")

    async def connect_live_share(
        self,
        websocket: WebSocket,
        session_id: uuid.UUID,
    ) -> None:
        """Accepts and subscribes a recipient WebSocket to an independent live location share channel."""
        self._capture_running_loop()
        await websocket.accept()
        if session_id not in self.live_share_connections:
            self.live_share_connections[session_id] = set()
        self.live_share_connections[session_id].add(websocket)
        self.metadata[websocket] = ConnectionMetadata(
            websocket=websocket,
            channel_type="live_share",
            channel_id=str(session_id),
        )
        logger.info(f"Recipient subscriber connected to live share {session_id}. Active sockets: {len(self.live_share_connections[session_id])}")

    async def connect_police(
        self,
        websocket: WebSocket,
        operator_id: uuid.UUID,
        role: str,
        token_exp: Optional[datetime] = None,
    ) -> None:
        """Accepts and subscribes a police/operator WebSocket to the police incidents channel."""
        self._capture_running_loop()
        await websocket.accept()
        self.police_connections.add(websocket)
        self.metadata[websocket] = ConnectionMetadata(
            websocket=websocket,
            channel_type="police",
            channel_id="police",
            user_id=operator_id,
            role=role,
            token_exp=token_exp,
        )
        logger.info(f"Police operator {operator_id} connected. Total active police sockets: {len(self.police_connections)}")

    def disconnect(self, websocket: WebSocket) -> None:
        """Removes a WebSocket from all channel registrations and metadata."""
        meta = self.metadata.pop(websocket, None)
        if not meta:
            # Fallback removal
            self.police_connections.discard(websocket)
            for sockets in self.user_connections.values():
                sockets.discard(websocket)
            for sockets in self.trip_connections.values():
                sockets.discard(websocket)
            return

        if meta.channel_type == "user" and meta.user_id:
            if meta.user_id in self.user_connections:
                self.user_connections[meta.user_id].discard(websocket)
                if not self.user_connections[meta.user_id]:
                    del self.user_connections[meta.user_id]
        elif meta.channel_type == "trip_share":
            try:
                trip_uuid = uuid.UUID(meta.channel_id)
                if trip_uuid in self.trip_connections:
                    self.trip_connections[trip_uuid].discard(websocket)
                    if not self.trip_connections[trip_uuid]:
                        del self.trip_connections[trip_uuid]
            except Exception:
                pass
        elif meta.channel_type == "live_share":
            try:
                share_uuid = uuid.UUID(meta.channel_id)
                if share_uuid in self.live_share_connections:
                    self.live_share_connections[share_uuid].discard(websocket)
                    if not self.live_share_connections[share_uuid]:
                        del self.live_share_connections[share_uuid]
            except Exception:
                pass
        elif meta.channel_type == "police":
            self.police_connections.discard(websocket)

        logger.debug(f"Disconnected socket for channel {meta.channel_type}:{meta.channel_id}")

    def record_heartbeat(self, websocket: WebSocket) -> None:
        """Records client heartbeat to prevent connection timeout."""
        if websocket in self.metadata:
            self.metadata[websocket].last_heartbeat = datetime.now(timezone.utc)

    async def check_and_cleanup_stale(self, max_idle_seconds: int = 90) -> None:
        """Closes and removes connections that have timed out or whose auth token expired."""
        now = datetime.now(timezone.utc)
        to_remove: List[WebSocket] = []

        for ws, meta in list(self.metadata.items()):
            # 1. Check token expiration
            if meta.token_exp and now > meta.token_exp:
                logger.info(f"Terminating WebSocket: token expired for user {meta.user_id}")
                to_remove.append(ws)
                continue

            # 2. Check idle heartbeat
            idle_seconds = (now - meta.last_heartbeat).total_seconds()
            if idle_seconds > max_idle_seconds:
                logger.info(f"Terminating idle WebSocket on channel {meta.channel_type}:{meta.channel_id} (idle {idle_seconds:.1f}s)")
                to_remove.append(ws)

        for ws in to_remove:
            try:
                await ws.close(code=status.WS_1008_POLICY_VIOLATION)
            except Exception:
                pass
            self.disconnect(ws)

    async def _send_payload(self, sockets: Set[WebSocket], event: str, data: Any) -> None:
        """Sends serialized JSON payload to a set of sockets, purging any dead connections."""
        if not sockets:
            return

        payload = json.dumps({
            "event": event,
            "data": data,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }, default=str)

        dead_sockets: List[WebSocket] = []
        for ws in list(sockets):
            try:
                await ws.send_text(payload)
            except Exception as e:
                logger.warning(f"Error sending WebSocket payload: {e}. Marking for cleanup.")
                dead_sockets.append(ws)

        for ws in dead_sockets:
            self.disconnect(ws)

    async def broadcast_to_user(self, user_id: uuid.UUID, event: str, data: Any) -> None:
        """Broadcasts event payload to all open sessions for a specific user."""
        sockets = self.user_connections.get(user_id, set())
        await self._send_payload(sockets, event, data)

    async def broadcast_to_trip(self, trip_id: uuid.UUID, event: str, data: Any) -> None:
        """Broadcasts event payload to all open family share sessions for a specific trip."""
        sockets = self.trip_connections.get(trip_id, set())
        await self._send_payload(sockets, event, data)

    async def broadcast_to_live_share(self, session_id: uuid.UUID, event: str, data: Any) -> None:
        """Broadcasts event payload to all open recipient sessions for an independent live share."""
        sockets = self.live_share_connections.get(session_id, set())
        await self._send_payload(sockets, event, data)

    async def broadcast_to_police(self, event: str, data: Any) -> None:
        """Broadcasts event payload to all open police dashboard sessions."""
        await self._send_payload(self.police_connections, event, data)

    def broadcast_sync(self, channel: str, target_id: Optional[uuid.UUID], event: str, data: Any) -> None:
        """Thread-safe wrapper for firing WebSocket events from AnyIO worker threads or async services."""
        def _make_coro():
            if channel == "user" and target_id:
                return self.broadcast_to_user(target_id, event, data)
            if channel == "trip" and target_id:
                return self.broadcast_to_trip(target_id, event, data)
            if channel == "live_share" and target_id:
                return self.broadcast_to_live_share(target_id, event, data)
            if channel == "police":
                return self.broadcast_to_police(event, data)
            return None

        coro = _make_coro()
        if coro is None:
            return

        try:
            running_loop = asyncio.get_running_loop()
            running_loop.create_task(coro)
            return
        except RuntimeError:
            pass

        try:
            if self._main_loop and self._main_loop.is_running():
                asyncio.run_coroutine_threadsafe(coro, self._main_loop)
            else:
                coro.close()
        except Exception as e:
            try:
                coro.close()
            except Exception:
                pass
            logger.debug(f"Could not dispatch sync WebSocket event ({channel}): {e}")


ws_manager = WebSocketManager()
