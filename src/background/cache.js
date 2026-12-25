import { CACHE_PREFIX } from "../shared/storage.js";

/**
 * Stale-while-revalidate cache for torrent lookups.
 *
 * The YTS mirror that answers is slow (frequently 15-25s), so a repeat visit
 * should never wait on the network. Entries older than the TTL are still
 * served — the caller shows them immediately and revalidates in the
 * background — rather than being discarded.
 */

export const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/** Cap on cached lookups. A series can hold thousands of torrents, and
 *  chrome.storage.local is only 10MB without the unlimitedStorage permission. */
export const MAX_ENTRIES = 40;

/** Largest entry stored. An oversized one would push out every other lookup and
 *  might still not fit; the biggest real series are well under this. */
export const MAX_ENTRY_BYTES = 2 * 1024 * 1024;

export const cacheKey = (type, imdbID) => `${CACHE_PREFIX}${type}:${imdbID}`;

/** True when an entry is missing or older than the TTL. A timestamp in the
 *  future (system clock moved) counts as fresh rather than permanently stale. */
export function isStale(entry, now = Date.now()) {
    if (!entry || typeof entry.fetchedAt !== "number") return true;
    return now - entry.fetchedAt >= CACHE_TTL_MS;
}

function storageArea(storage) {
    return storage ?? chrome.storage.local;
}

export async function readCache(key, storage) {
    try {
        const stored = await storageArea(storage).get([key]);
        const entry = stored?.[key];
        if (!entry || !Array.isArray(entry.data) || typeof entry.fetchedAt !== "number") return null;
        return entry;
    } catch {
        return null; // a cache read must never break a lookup
    }
}

async function cacheEntries(area) {
    const all = await area.get(null);
    return Object.entries(all ?? {})
        .filter(([key]) => key.startsWith(CACHE_PREFIX))
        .sort((a, b) => (a[1]?.fetchedAt ?? 0) - (b[1]?.fetchedAt ?? 0));
}

/**
 * Store an entry, dropping the oldest half of the cache and retrying while the
 * write is refused. A few huge series fill the 10MB quota long before
 * MAX_ENTRIES is reached, and settings share that quota: without this, one full
 * cache blocks every later write, settings included.
 */
async function setMakingRoom(key, entry, area) {
    for (;;) {
        try {
            await area.set({ [key]: entry });
            return;
        } catch (error) {
            const others = (await cacheEntries(area)).filter(([other]) => other !== key);
            if (others.length === 0) throw error;
            await area.remove(others.slice(0, Math.ceil(others.length / 2)).map(([other]) => other));
        }
    }
}

/** `extra` holds anything stored beside the torrents, such as a season list. */
export async function writeCache(key, data, storage, extra) {
    const entry = { ...extra, data, fetchedAt: Date.now() };
    if (new TextEncoder().encode(JSON.stringify(entry)).length > MAX_ENTRY_BYTES) return entry;
    try {
        await setMakingRoom(key, entry, storageArea(storage));
        await evict(storage);
    } catch {
        // Quota exhaustion and similar are non-fatal: the caller already has
        // its data, and caching is an optimisation.
    }
    return entry;
}

/** Trim the cache to MAX_ENTRIES, dropping the oldest entries. Only keys under
 *  the cache prefix are considered, so settings are never touched. */
export async function evict(storage) {
    const area = storageArea(storage);
    try {
        const entries = await cacheEntries(area);
        if (entries.length <= MAX_ENTRIES) return 0;

        const doomed = entries.slice(0, entries.length - MAX_ENTRIES).map(([key]) => key);
        await area.remove(doomed);
        return doomed.length;
    } catch {
        return 0;
    }
}
