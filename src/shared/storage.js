import { QUALITIES } from "./releases.js";

export const VIEWS = ["drawer", "inline"];

export const DEFAULTS = Object.freeze({
    autoShow: false,
    displayLinks: true,
    customUrls: [],
    /** Ids of built-in search sites the viewer switched off. */
    hiddenSites: [],
    preferredQuality: "1080p",
    /** Largest film to recommend, in GB; 0 for no limit. */
    maxSizeGB: 15,
    view: "drawer",
});

const KEYS = Object.keys(DEFAULTS);

/** Every cached lookup is stored under this prefix, beside the settings. */
export const CACHE_PREFIX = "cache:";

/** Downloads the viewer opened, so they can be ticked off. */
export const OPENED_KEY = "opened";
export const MAX_OPENED = 500;

/**
 * Read all settings, applying defaults and discarding the null holes that
 * older versions of the popup left behind in customUrls.
 */
export async function getSettings() {
    const stored = (await chrome.storage.local.get(KEYS)) ?? {};
    const customUrls = Array.isArray(stored.customUrls)
        ? stored.customUrls.filter((entry) => entry && typeof entry.urlTemplate === "string")
        : [...DEFAULTS.customUrls];

    return {
        autoShow: stored.autoShow ?? DEFAULTS.autoShow,
        displayLinks: stored.displayLinks ?? DEFAULTS.displayLinks,
        customUrls,
        hiddenSites: Array.isArray(stored.hiddenSites) ? stored.hiddenSites : [...DEFAULTS.hiddenSites],
        preferredQuality: QUALITIES.includes(stored.preferredQuality)
            ? stored.preferredQuality
            : DEFAULTS.preferredQuality,
        maxSizeGB: Number.isFinite(stored.maxSizeGB) && stored.maxSizeGB >= 0 ? stored.maxSizeGB : DEFAULTS.maxSizeGB,
        view: VIEWS.includes(stored.view) ? stored.view : DEFAULTS.view,
    };
}

/** The cache shares the settings' quota and can be fetched again, so it makes
 *  way when a setting does not fit. */
export async function setSetting(key, value) {
    const area = chrome.storage.local;
    try {
        await area.set({ [key]: value });
    } catch (error) {
        const cached = Object.keys(await area.get(null)).filter((name) => name.startsWith(CACHE_PREFIX));
        if (cached.length === 0) throw error;
        await area.remove(cached);
        await area.set({ [key]: value });
    }
}

export async function getOpened() {
    const stored = (await chrome.storage.local.get([OPENED_KEY]))?.[OPENED_KEY];
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
}

/** Remember one opened download, dropping the oldest beyond MAX_OPENED. */
export async function addOpened(id) {
    const others = (await getOpened()).filter((other) => other !== id);
    await setSetting(OPENED_KEY, [...others, id].slice(-MAX_OPENED));
}

const isCached = (key) => key.startsWith(CACHE_PREFIX);

/** How much is kept besides the settings. */
export async function countSaved() {
    const all = (await chrome.storage.local.get(null)) ?? {};
    return { lookups: Object.keys(all).filter(isCached).length, opened: (all[OPENED_KEY] ?? []).length };
}

/** Forget every saved lookup and opened download, leaving settings untouched. */
export async function clearSaved() {
    const all = (await chrome.storage.local.get(null)) ?? {};
    await chrome.storage.local.remove(Object.keys(all).filter((key) => isCached(key) || key === OPENED_KEY));
}
