/** Each key runs in order. Finishing an earlier call must not drop a newer tail. */
export class KeyedQueue {
  private readonly pending = new Map<string, Promise<unknown>>();

  readonly run = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const previous = this.pending.get(key) ?? Promise.resolve();
    const next = previous.then(() => work(), () => work());
    this.pending.set(key, next);
    const release = () => { if (this.pending.get(key) === next) this.pending.delete(key); };
    void next.then(release, release);
    return next;
  };

  async idle() { await Promise.allSettled(this.pending.values()); }
}
