import { useEffect, useRef, useState } from "react";

function resolveWsUrl() {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.hostname || "localhost";
  return `${proto}//${host}:8000/ws/live`;
}

export function useLiveWebSocket(enabled, onMessage) {
  const [connected, setConnected] = useState(false);
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let ws;
    let timer;
    let pingTimer;

    function connect() {
      if (!active) return;
      try {
        ws = new WebSocket(resolveWsUrl());
        ws.onopen = () => {
          if (!active) {
            ws.close();
            return;
          }
          setConnected(true);
          clearInterval(pingTimer);
          pingTimer = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send("ping");
            }
          }, 20000);
        };
        ws.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(evt.data);
            if (parsed?.type === "pong") return;
            handlerRef.current?.(parsed);
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          clearInterval(pingTimer);
          if (active) {
            setConnected(false);
            timer = setTimeout(connect, 1500);
          }
        };
        ws.onerror = () => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.close();
          }
        };
      } catch {
        timer = setTimeout(connect, 1500);
      }
    }

    connect();
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(pingTimer);
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        } else {
          // Defer close until onopen fires so StrictMode unmount doesn't log aborted handshake warnings
          ws.onclose = null;
          ws.onerror = null;
        }
      }
    };
  }, [enabled]);

  return { connected };
}
