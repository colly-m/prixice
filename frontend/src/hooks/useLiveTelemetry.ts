import { useEffect, useRef, useState, RefObject } from "react";
import { WS_BASE_URL } from "../services/api";
import { useStrategyStore } from "../stores/strategyStore";

export interface UseLiveTelemetryResult {
  wsRef: RefObject<WebSocket | null>;
  isConnected: boolean;
  isReceiving: boolean;
  lastFrameTime: number;
}

export function useLiveTelemetry(
  raceId: string | null,
  active: boolean
): UseLiveTelemetryResult {
  const wsRef = useRef<WebSocket | null>(null);
  const addLiveFrame = useStrategyStore((s) => s.addLiveFrame);
  const clearLiveTelemetry = useStrategyStore((s) => s.clearLiveTelemetry);
  const [isConnected, setIsConnected] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [lastFrameTime, setLastFrameTime] = useState(0);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Separate effect: only clear telemetry when transitioning to a NEW raceId.
  // Prevents store reset storms when WebSocket reconnects without a race change
  // (which would empty liveTelemetry/liveEvents and reset streamProgress to 0).
  const prevRaceIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !raceId) {
      prevRaceIdRef.current = null;
      return;
    }
    if (prevRaceIdRef.current !== raceId) {
      prevRaceIdRef.current = raceId;
      clearLiveTelemetry();
    }
  }, [active, raceId, clearLiveTelemetry]);

  // Main effect: WebSocket lifecycle
  useEffect(() => {
    if (!raceId || !active) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setIsConnected(false);
      setIsReceiving(false);
      return;
    }

    const ws = new WebSocket(`${WS_BASE_URL}/ws/telemetry/${raceId}`);
    wsRef.current = ws;

    ws.onopen = () => {
      setIsConnected(true);
      console.log(`[live-telemetry] Connected to ${raceId}`);
    };

    ws.onmessage = (event) => {
      const now = Date.now();
      setLastFrameTime(now);
      setIsReceiving(true);

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }

      let frame: unknown;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      addLiveFrame(frame);
    };

    ws.onerror = (e) => {
      console.debug("[live-telemetry] WebSocket error:", e);
    };

    ws.onclose = () => {
      setIsConnected(false);
      setIsReceiving(false);
      console.debug("[live-telemetry] WebSocket closed");

      reconnectTimeoutRef.current = setTimeout(() => {
        setIsReceiving(false);
      }, 3000);
    };

    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setIsConnected(false);
      setIsReceiving(false);
    };
  }, [raceId, active, addLiveFrame]);

  return {
    wsRef,
    isConnected,
    isReceiving,
    lastFrameTime,
  };
}
