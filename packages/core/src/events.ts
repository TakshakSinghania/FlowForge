import type { Redis } from "ioredis";
import type { RealtimeEvent } from "@flowforge/shared";

/** Publishes realtime events (one pub/sub message per call, holding an array). */
export class EventBus {
  readonly channel: string;
  readonly cancelChannel: string;

  constructor(
    private readonly redis: Redis,
    prefix: string,
  ) {
    this.channel = `${prefix}events`;
    this.cancelChannel = `${prefix}cancel`;
  }

  async publish(events: RealtimeEvent[]): Promise<void> {
    if (!events.length) return;
    // chunk so a 10k-job bulk insert doesn't produce one giant message
    for (let i = 0; i < events.length; i += 500)
      await this.redis.publish(this.channel, JSON.stringify(events.slice(i, i + 500)));
  }

  /** Ask whichever worker owns these jobs to abort them now. Lease renewal is the fallback. */
  async signalCancel(jobIds: string[]): Promise<void> {
    if (jobIds.length) await this.redis.publish(this.cancelChannel, JSON.stringify(jobIds));
  }
}
