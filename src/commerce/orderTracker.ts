import { EventEmitter } from "node:events";
import type { DbSql } from "../db/client.js";
import { getOrderByIdForUser, updateOrderStatusForUser } from "../db/queries/orders.js";
import type { Order, OrderStatus, OrderTrackingSseEvent } from "../shared/index.js";

const LIFECYCLE_STEPS: readonly OrderStatus[] = [
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

function getStepDelayMs(): number {
  const raw = process.env.ORDER_SIMULATION_MS;
  if (raw === undefined) return 4000;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 4000;
}

class OrderTracker {
  private readonly emitter = new EventEmitter();
  private readonly activeTimers = new Map<string, NodeJS.Timeout[]>();

  private channel(userId: string, orderId: string): string {
    return `${userId}:${orderId}`;
  }

  subscribe(
    userId: string,
    orderId: string,
    listener: (event: OrderTrackingSseEvent) => void,
  ): () => void {
    const ch = this.channel(userId, orderId);
    this.emitter.on(ch, listener);
    return () => {
      this.emitter.off(ch, listener);
    };
  }

  emitStatus(order: Order): void {
    const remainingEta =
      order.status === "DELIVERED" || order.status === "CANCELLED"
        ? 0
        : order.estimated_eta_minutes;

    const event: OrderTrackingSseEvent = {
      type: "order_status",
      order_id: order.id,
      status: order.status,
      estimated_eta_minutes: remainingEta,
      updated_at: order.updated_at,
    };
    this.emitter.emit(this.channel(order.user_id, order.id), event);
  }

  scheduleProgression(sql: DbSql, order: Order, overrideDelayMs?: number): void {
    const delayMs = overrideDelayMs ?? getStepDelayMs();
    if (delayMs <= 0) return;

    this.stopProgression(order.id);
    const timers: NodeJS.Timeout[] = [];

    LIFECYCLE_STEPS.forEach((nextStatus, index) => {
      const timer = setTimeout(async () => {
        try {
          const current = await getOrderByIdForUser(sql, order.id, order.user_id);
          if (!current || current.status === "CANCELLED" || current.status === "DELIVERED") {
            this.stopProgression(order.id);
            return;
          }
          const updated = await updateOrderStatusForUser(sql, order.id, order.user_id, nextStatus);
          if (updated) this.emitStatus(updated);
          if (nextStatus === "DELIVERED") this.stopProgression(order.id);
        } catch {
          this.stopProgression(order.id);
        }
      }, delayMs * (index + 1));

      timer.unref();
      timers.push(timer);
    });

    this.activeTimers.set(order.id, timers);
  }

  stopProgression(orderId: string): void {
    const timers = this.activeTimers.get(orderId);
    if (!timers) return;
    for (const t of timers) clearTimeout(t);
    this.activeTimers.delete(orderId);
  }
}

export const orderTracker = new OrderTracker();
