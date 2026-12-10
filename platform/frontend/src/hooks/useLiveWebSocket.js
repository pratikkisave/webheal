import { useEffect, useRef, useState } from "react";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:8000/ws/live";

export function useLiveWebSocket(enabled, onMessage) {
  const [connected, setConnected] = useState(false);
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let ws;
    let timer;

    function connect() {
      if (!active) return;
      try {
        ws = new WebSocket(WS_URL);
        ws.onopen = () => {
          if (active) setConnected(true);
        };
        ws.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(evt.data);
            handlerRef.current?.(parsed);
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          if (active) {
            setConnected(false);
            timer = setTimeout(connect, 3000);
          }
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        timer = setTimeout(connect, 3000);
      }
    }

    connect();
    return () => {
      active = false;
      clearTimeout(timer);
      ws?.close();
    };
  }, [enabled]);

  return { connected };
}

