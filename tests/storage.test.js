import { jest } from "@jest/globals";
import {
    DEFAULTS,
    MAX_OPENED,
    addOpened,
    clearSaved,
    countSaved,
    getOpened,
    getSettings,
    setSetting,
} from "../src/shared/storage.js";

function mockStorage(initial = {}) {
    let store = { ...initial };
    global.chrome = {
        storage: {
            local: {
                get: jest.fn(async (keys) =>
                    keys === null
                        ? { ...store }
                        : Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
                ),
                remove: jest.fn(async (keys) => keys.forEach((k) => delete store[k])),
                set: jest.fn(async (obj) => {
                    store = { ...store, ...obj };
                }),
            },
        },
    };
    return () => store;
}

afterEach(() => {
    delete global.chrome;
});

test("returns defaults for a first-run user", async () => {
    mockStorage({});
    await expect(getSettings()).resolves.toEqual(DEFAULTS);
});

test("displayLinks defaults to true, autoShow to false", () => {
    expect(DEFAULTS.displayLinks).toBe(true);
    expect(DEFAULTS.autoShow).toBe(false);
});

test("stored values override defaults", async () => {
    mockStorage({ autoShow: true, customUrls: [{ urlTemplate: "https://x.to/${name}" }] });
    const settings = await getSettings();
    expect(settings.autoShow).toBe(true);
    expect(settings.displayLinks).toBe(true);
    expect(settings.customUrls).toHaveLength(1);
});

test("drops null entries left by the old splice-based removal", async () => {
    mockStorage({ customUrls: [null, { urlTemplate: "https://x.to/${name}" }, null] });
    await expect(getSettings()).resolves.toMatchObject({
        customUrls: [{ urlTemplate: "https://x.to/${name}" }],
    });
});

test("coerces a non-array customUrls to the default", async () => {
    mockStorage({ customUrls: "corrupt" });
    await expect(getSettings()).resolves.toMatchObject({ customUrls: [] });
});

test("setSetting writes a single key", async () => {
    const read = mockStorage({});
    await setSetting("autoShow", true);
    expect(read().autoShow).toBe(true);
});

test("a setting that does not fit clears cached lookups and is saved", async () => {
    const read = mockStorage({ displayLinks: false, "cache:movie:tt1": { data: [] } });
    const { set } = chrome.storage.local;
    chrome.storage.local.set = jest.fn(async (values) => {
        if ("cache:movie:tt1" in read()) throw new Error("QUOTA_BYTES quota exceeded");
        return set(values);
    });
    await setSetting("autoShow", true);
    expect(read()).toEqual({ displayLinks: false, autoShow: true });
});

test("a setting that fails with nothing cached reports the error", async () => {
    mockStorage({});
    chrome.storage.local.set = async () => {
        throw new Error("QUOTA_BYTES quota exceeded");
    };
    await expect(setSetting("autoShow", true)).rejects.toThrow("QUOTA_BYTES");
});

test("values no control could have set fall back to the defaults", async () => {
    mockStorage({ preferredQuality: "9000p", maxSizeGB: -1, view: "sideways", hiddenSites: "tpb" });
    await expect(getSettings()).resolves.toEqual(DEFAULTS);
});

test("remembers opened downloads once each, dropping the oldest", async () => {
    mockStorage({ opened: Array.from({ length: MAX_OPENED }, (_, i) => `old${i}`) });
    await addOpened("new");
    await addOpened("new");
    const opened = await getOpened();
    expect(opened).toHaveLength(MAX_OPENED);
    expect(opened.at(-1)).toBe("new");
    expect(opened).not.toContain("old0");
});

test("clearing what was saved keeps the settings", async () => {
    const read = mockStorage({ view: "inline", opened: ["a"], "cache:movie:tt1": {}, "cache:series:tt2": {} });
    await expect(countSaved()).resolves.toEqual({ lookups: 2, opened: 1 });
    await clearSaved();
    expect(read()).toEqual({ view: "inline" });
});
