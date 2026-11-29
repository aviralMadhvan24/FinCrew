import { EventEmitter } from "node:events";
import type { WsEvent } from "@fincrew/schema";

/**
 * In-process event bus. Everything the UI needs to see live (new alerts, new
 * approvals, decisions, queue counts, replay ticks) is published here and
 * fanned out over the WebSocket.
 *
 * This is the seam where Kafka goes in production: publish to a topic instead
 * of an emitter and the consumers stay identical.
 */
const emitter = new EventEmitter();
emitter.setMaxListeners(100);

export function publish(event: WsEvent): void {
  emitter.emit("event", event);
}

export function subscribe(listener: (event: WsEvent) => void): () => void {
  emitter.on("event", listener);
  return () => emitter.off("event", listener);
}
