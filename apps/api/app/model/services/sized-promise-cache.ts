/**
 * Promises of values by key, bounded in keys (`maxEntries`) and in the cumulated size of the
 * values (`maxSize`, as `sizeOf` measures them), least recently used evicted first. A value is
 * counted once loaded; one larger than `maxSize` alone is answered but never kept. A load is
 * shared by concurrent callers of its key; a failed one is forgotten, unless a newer load of the
 * key replaced it meanwhile. For values held in the shared process (a code map's edge slice).
 */
export class SizedPromiseCache<V> {
  readonly #entries = new Map<string, { promise: Promise<V>; size: number }>()
  readonly #maxEntries: number
  readonly #maxSize: number
  readonly #sizeOf: (value: V) => number

  constructor(options: { maxEntries: number; maxSize: number; sizeOf: (value: V) => number }) {
    this.#maxEntries = options.maxEntries
    this.#maxSize = options.maxSize
    this.#sizeOf = options.sizeOf
  }

  /** The value of `key`, loaded by `load` only when no load of it is kept. */
  get(key: string, load: () => Promise<V>): Promise<V> {
    const kept = this.#entries.get(key)
    if (kept) {
      this.#entries.delete(key)
      this.#entries.set(key, kept)
      return kept.promise
    }
    const entry = { promise: load(), size: 0 }
    this.#entries.set(key, entry)
    this.#evict(entry)
    entry.promise.then(
      (value) => {
        if (this.#entries.get(key) !== entry) return
        entry.size = this.#sizeOf(value)
        if (entry.size > this.#maxSize) this.#entries.delete(key)
        else this.#evict(entry)
      },
      () => {
        if (this.#entries.get(key) === entry) this.#entries.delete(key)
      },
    )
    return entry.promise
  }

  /** Forgets `key`; a load under way still answers its callers. */
  delete(key: string): void {
    this.#entries.delete(key)
  }

  /** The keys kept, least recently used first. */
  keys(): string[] {
    return [...this.#entries.keys()]
  }

  /** The cumulated size of the values kept. */
  size(): number {
    let total = 0
    for (const entry of this.#entries.values()) total += entry.size
    return total
  }

  /** Evicts the least recently used entries, never `keep`, until within both bounds. */
  #evict(keep: { promise: Promise<V> }): void {
    let total = this.size()
    for (const [key, entry] of this.#entries) {
      if (this.#entries.size <= this.#maxEntries && total <= this.#maxSize) return
      if (entry === keep) continue
      this.#entries.delete(key)
      total -= entry.size
    }
  }
}
