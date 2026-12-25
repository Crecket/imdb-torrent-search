export const DEFAULTS = Object.freeze({
    autoShow: false,
    displayLinks: true,
    customUrls: [],
});

const KEYS = Object.keys(DEFAULTS);

/** Every cached lookup is stored under this prefix, beside the settings. */
export const CACHE_PREFIX = "cache:";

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
