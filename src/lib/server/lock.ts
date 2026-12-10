import "server-only";

const g = globalThis as typeof globalThis & { __iaLocks?: Map<string, Promise<unknown>> };
const locks = (g.__iaLocks ??= new Map());

/**
 * Serialise imports and recomputes per dataset inside this process so derived
 * segments are never computed from a half-written import. (Run a single app
 * instance, or move imports to a queue worker, when scaling horizontally.)
 */
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => (release = r));
  const chained = prev.then(() => next);
  locks.set(key, chained);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === chained) locks.delete(key);
  }
}
