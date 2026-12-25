/** @jest-environment node */
import { jest } from "@jest/globals";

const HASH = "a".repeat(40);
const HOUR = 60 * 60 * 1000;

let store;
let listener;
let respond;

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

beforeAll(async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    global.chrome = {
        runtime: { onMessage: { addListener: (fn) => (listener = fn) } },
        storage: {
            local: {
                get: async (keys) =>
                    keys === null
                        ? { ...store }
                        : Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
                set: async (values) => Object.assign(store, values),
                remove: async (keys) => [].concat(keys).forEach((key) => delete store[key]),
            },
        },
    };
    global.fetch = jest.fn(async (url) => respond(String(url)));
    await import("../src/background/service-worker.js");
});

beforeEach(() => {
    store = {};
    global.fetch.mockClear();
});

const send = (message) => new Promise((resolve) => listener(message, {}, resolve));

const torrentioDown = (url) => (url.includes("torrentio") ? reply({}, 404) : reply({ data: { movie_count: 0 } }));

test("rejects malformed requests instead of hanging", async () => {
    await expect(send({ type: "movie" })).resolves.toMatchObject({ ok: false });
    await expect(send({ type: "nope", imdbID: "tt1" })).resolves.toMatchObject({ ok: false });
    await expect(send({ type: "season", imdbID: "tt1" })).resolves.toMatchObject({ ok: false });
});

test("caches a successful lookup and shares one request between callers", async () => {
    respond = () => reply({ streams: [{ title: "Film 1080p\n👤 5", infoHash: HASH }] });
    const [first, second] = await Promise.all([
        send({ type: "movie", imdbID: "tt1" }),
        send({ type: "movie", imdbID: "tt1" }),
    ]);
    expect(first.data.data).toHaveLength(1);
    expect(second.data.data).toHaveLength(1);
    await send({ type: "movie", imdbID: "tt1" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
});

test("does not cache an empty result while a source is down", async () => {
    respond = torrentioDown;
    await expect(send({ type: "movie", imdbID: "tt1" })).resolves.toMatchObject({ ok: true, data: { data: [] } });
    expect(store).toEqual({});
});

test("caches an empty result when every source answered", async () => {
    respond = () => reply({});
    await send({ type: "movie", imdbID: "tt1" });
    expect(store["cache:movie:tt1"].data).toEqual([]);
});

test("a refresh during an outage keeps the earlier results", async () => {
    const entry = { data: [{ quality: "1080p" }], fetchedAt: Date.now() - 2 * HOUR };
    store["cache:movie:tt1"] = entry;
    respond = torrentioDown;
    await expect(send({ type: "movie", imdbID: "tt1", revalidate: true })).resolves.toMatchObject({ ok: false });
    expect(store["cache:movie:tt1"]).toEqual(entry);
});

test("season packs are cached per episode count, which their size depends on", async () => {
    respond = () => reply({ streams: [{ title: "Show S01 1080p\nShow.S01E01.mkv\n💾 1 GB", infoHash: HASH }] });
    const bare = await send({ type: "season", imdbID: "tt1", season: 1 });
    const counted = await send({ type: "season", imdbID: "tt1", season: 1, episodeCount: 8 });
    expect(bare.data.data[0].size).toBe("1 GB/ep");
    expect(counted.data.data[0].size).toBe("~8 GB");
});

test("a blocked EZTV costs one episode list, then one request per episode of the chosen season", async () => {
    const videos = [1, 2, 3].flatMap((season) => [1, 2].map((episode) => ({ season, episode })));
    respond = (url) => {
        if (url.includes("eztv")) return reply({}, 451);
        if (url.includes("cinemeta")) return reply({ meta: { videos } });
        return reply({ streams: [{ title: "Show 720p", infoHash: HASH }] });
    };
    const series = await send({ type: "series", imdbID: "tt1" });
    expect(series.data.seasons).toHaveLength(3);
    expect(global.fetch).toHaveBeenCalledTimes(2);

    const episodes = await send({ type: "episodes", imdbID: "tt1", season: 2 });
    expect(episodes.data.data.map((row) => row.episode)).toEqual([1, 2]);
    expect(global.fetch).toHaveBeenCalledTimes(5);
    expect((await send({ type: "series", imdbID: "tt1" })).data.seasons).toHaveLength(3);
});

test("stores only what the page can show", async () => {
    respond = () => reply({ streams: Array.from({ length: 50 }, () => ({ title: "Film 1080p", infoHash: HASH })) });
    await send({ type: "movie", imdbID: "tt1" });
    expect(store["cache:movie:tt1"].data).toHaveLength(10);
});

test("a season is cached per set of episodes the page already has", async () => {
    const videos = [1, 2].map((episode) => ({ season: 1, episode, name: `Name ${episode}` }));
    respond = (url) => (url.includes("cinemeta") ? reply({ meta: { videos } }) : reply({ streams: [] }));
    const some = await send({ type: "episodes", imdbID: "tt1", season: 1, have: [1] });
    const none = await send({ type: "episodes", imdbID: "tt1", season: 1 });
    expect(some.data.episodes.map((entry) => entry.name)).toEqual(["Name 1", "Name 2"]);
    expect(none.data.stale).toBe(false);
    expect(Object.keys(store).sort()).toEqual(["cache:episodes:tt1:1:", "cache:episodes:tt1:1:1"]);
});

test("says when some of a season's episodes failed, and does not cache that", async () => {
    const videos = [1, 2].map((episode) => ({ season: 1, episode }));
    respond = (url) => {
        if (url.includes("cinemeta")) return reply({ meta: { videos } });
        return url.includes(":1:1.json")
            ? reply({}, 404)
            : reply({ streams: [{ title: "Show 720p", infoHash: HASH }] });
    };
    const result = await send({ type: "episodes", imdbID: "tt1", season: 1 });
    expect(result.data).toMatchObject({ partial: true, data: [{ episode: 2 }] });
    expect(store).toEqual({});
});

test("opens the settings as a popup, or as a tab where that is not possible", async () => {
    const openOptionsPage = (chrome.runtime.openOptionsPage = jest.fn(async () => {}));
    chrome.action = { openPopup: jest.fn(async () => {}) };
    await expect(send({ type: "settings" })).resolves.toMatchObject({ ok: true });
    expect(openOptionsPage).not.toHaveBeenCalled();
    delete chrome.action;
    await expect(send({ type: "settings" })).resolves.toMatchObject({ ok: true });
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
});
