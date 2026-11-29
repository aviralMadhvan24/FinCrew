"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { WsEvent } from "@fincrew/schema";
import { useMap } from "./store";

const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL ||
  (process.env.NEXT_PUBLIC_GATEWAY_URL ?? "http://localhost:4000")
    .replace(/^http/, "ws")
    .replace(/\/$/, "") + "/ws";

/**
 * Live link to the gateway. Alerts, new approvals and queue counts arrive here
 * and invalidate exactly the queries they affect, so a payment approved in one
 * tab recolours the building in another without a refresh.
 */
export function useLiveEvents(): void {
  const pushEvent = useMap((s) => s.pushEvent);
  const setConnected = useMap((s) => s.setConnected);
  const queryClient = useQueryClient();
  const retry = useRef(0);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      socket = new WebSocket(WS_URL);

      socket.onopen = () => {
        retry.current = 0;
        setConnected(true);
      };

      socket.onmessage = (message) => {
        let event: WsEvent;
        try {
          event = JSON.parse(String(message.data)) as WsEvent;
        } catch {
          return;
        }
        pushEvent(event);
        switch (event.type) {
          case "alert":
            void queryClient.invalidateQueries({ queryKey: ["alerts"] });
            void queryClient.invalidateQueries({ queryKey: ["groupMap"] });
            void queryClient.invalidateQueries({ queryKey: ["overlay"] });
            break;
          case "task":
          case "task_decided":
            void queryClient.invalidateQueries({ queryKey: ["tasks"] });
            void queryClient.invalidateQueries({ queryKey: ["groupMap"] });
            void queryClient.invalidateQueries({ queryKey: ["entityMap"] });
            void queryClient.invalidateQueries({ queryKey: ["agentRoom"] });
            void queryClient.invalidateQueries({ queryKey: ["consolidation"] });
            break;
          case "queue":
            void queryClient.invalidateQueries({ queryKey: ["agentRoom"] });
            break;
          default:
            break;
        }
      };

      const reconnect = () => {
        setConnected(false);
        if (closed) return;
        retry.current = Math.min(retry.current + 1, 6);
        timer = setTimeout(connect, 500 * 2 ** (retry.current - 1));
      };

      socket.onclose = reconnect;
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      socket?.close();
    };
  }, [pushEvent, queryClient, setConnected]);
}
