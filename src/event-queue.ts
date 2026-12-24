import { randomUUID } from 'node:crypto'
import type { ChatEvent } from '../vendor/chat-core/chat-protocol.ts'
import type { PollEventsResult } from './types.ts'

interface QueuedEvent {
  seq: number
  event: ChatEvent
}

export interface EventQueueOptions {
  maxSize?: number
  coalesceMs?: number
  epoch?: string
  onNotify?: () => void
}

export class ChatEventQueue {
  private readonly maxSize: number
  private readonly coalesceMs: number
  private readonly onNotify?: () => void
  private readonly buffer: QueuedEvent[] = []
  private readonly subscribers = new Set<string>()
  readonly epoch: string
  private seq = 0
  private notifyTimer?: ReturnType<typeof setTimeout>

  constructor(options: EventQueueOptions = {}) {
    this.maxSize = options.maxSize ?? 500
    this.coalesceMs = options.coalesceMs ?? 16
    this.epoch = options.epoch ?? randomUUID()
    this.onNotify = options.onNotify
  }

  get cursor(): number {
    return this.seq
  }

  get subscribedCount(): number {
    return this.subscribers.size
  }

  subscribe(uri: string): void {
    this.subscribers.add(uri)
  }

  unsubscribe(uri: string): void {
    this.subscribers.delete(uri)
  }

  isSubscribed(uri: string): boolean {
    return this.subscribers.has(uri)
  }

  push(event: ChatEvent): number {
    const seq = ++this.seq
    this.buffer.push({ seq, event })
    if (this.buffer.length > this.maxSize) {
      this.buffer.splice(0, this.buffer.length - this.maxSize)
    }
    this.scheduleNotify()
    return seq
  }

  poll(afterSeq = 0, expectedEpoch?: string): PollEventsResult {
    const oldest = this.buffer[0]?.seq
    const epochMismatch = expectedEpoch !== undefined && expectedEpoch !== '' && expectedEpoch !== this.epoch
    const cursorAhead = afterSeq > 0 && afterSeq > this.seq
    const overflow = afterSeq > 0 && oldest !== undefined && afterSeq < oldest - 1
    const reset = epochMismatch || cursorAhead || overflow
    if (reset) {
      return { cursor: this.seq, epoch: this.epoch, events: [], reset: true }
    }
    const events = this.buffer
      .filter(entry => entry.seq > afterSeq)
      .map(entry => entry.event)
    return { cursor: this.seq, epoch: this.epoch, events, reset: false }
  }

  dispose(): void {
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer)
      this.notifyTimer = undefined
    }
    this.subscribers.clear()
  }

  private scheduleNotify(): void {
    if (!this.subscribers.size || !this.onNotify || this.notifyTimer) return
    if (this.coalesceMs <= 0) {
      this.onNotify()
      return
    }
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = undefined
      if (this.subscribers.size) this.onNotify?.()
    }, this.coalesceMs)
    this.notifyTimer.unref?.()
  }
}
