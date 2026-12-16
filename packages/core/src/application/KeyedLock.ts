/**
 * Serialises tasks per key, so at most one task runs for a key at a time while different keys never block each other.
 *
 * Built as a promise chain per key.
 */
export class KeyedLock<K> {
  private readonly chains = new Map<K, Promise<unknown>>()

  run<T>(key: K, task: () => Promise<T>): Promise<T> {
    const previousTail = this.chains.get(key) ?? Promise.resolve()
    // `.then(task, task)` runs task whether the predecessor resolved or rejected,
    // so one task's failure can't deadlock the next caller.
    const result = previousTail.then(task, task)
    // Store an error-swallowing tail, so the next caller doesn't see this attempt's rejection.
    // Each call owns its own error.
    const tail = result.then(noop, noop)
    this.chains.set(key, tail)
    void tail.then(() => {
      // Drop the entry when nothing else has queued behind us.
      if (this.chains.get(key) === tail)
        this.chains.delete(key)
    })
    return result
  }
}

function noop(): void {}
