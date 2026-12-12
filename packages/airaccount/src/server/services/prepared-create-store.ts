import type { PreparedCreateEntry } from './account-manager';

export interface PreparedCreateStore {
  get(createId: string): Promise<string | undefined>;
  put(createId: string, value: string, ttlSeconds: number): Promise<void>;
  delete(createId: string): Promise<void>;
}

export function createInMemoryPreparedCreateStore(): PreparedCreateStore {
  const entries = new Map<string, string>();
  return {
    async get(createId) {
      return entries.get(createId);
    },
    async put(createId, value, ttlSeconds) {
      entries.set(createId, value);
      const timer = setTimeout(() => entries.delete(createId), ttlSeconds * 1000);
      (timer as { unref?: () => void }).unref?.();
    },
    async delete(createId) {
      entries.delete(createId);
    },
  };
}

export function encodePreparedCreate(entry: PreparedCreateEntry): string {
  // Read the raw value from the holder: JSON.stringify applies a host's BigInt.prototype.toJSON before the replacer,
  // so `value` may already be a string for a bigint field.
  return JSON.stringify({ v: 1, entry }, function (this: Record<string, unknown>, key, value) {
    const raw = this[key];
    return typeof raw === 'bigint' ? { $bigint: raw.toString() } : value;
  });
}

export function decodePreparedCreate(raw: string): PreparedCreateEntry {
  const parsed = JSON.parse(raw, (_, value) => {
    if (value?.$bigint === undefined) return value;
    const decimal = value.$bigint;
    if (typeof decimal !== 'string' || !/^-?\d+$/.test(decimal)) {
      throw new Error('Malformed $bigint in prepared create');
    }
    return BigInt(decimal);
  });
  if (parsed?.v !== 1) throw new Error('Unknown prepared create version');
  return parsed.entry;
}
