import { jest } from "@jest/globals";
import { toMagnet } from "../src/background/magnet.js";
import { MAX_PAGES, parseQuality, parseSource, fetchSeriesTorrents } from "../src/background/providers/eztv.js";

const HASH = "a".repeat(40);

const row = (over = {}) => ({
    hash: HASH,
    title: "Game of Thrones S01E10 1080p BluRay",
    magnet_url: `magnet:?xt=urn:btih:${HASH}&tr=http://192.168.0.1/`,
    season: "1",
    episode: "10",
    seeds: 12,
    peers: 0,
    size_bytes: "1048576",
    ...over,
});

const page = (rows) => ({ torrents_count: rows.length, torrents: rows });

describe("parseQuality", () => {
    test.each([
        ["Show S01E01 1080p WEB", "1080p"],
        ["Show S01E01 720p HDTV", "720p"],
        ["Show S01E01 2160p UHD BluRay x265", "2160p"],
        ["Show S01E01 4K remux", "4K"],
        ["Show S01E01 480p", "480p"],
    ])("reads %s as %s", (title, expected) => {
        expect(parseQuality(title)).toBe(expected);
    });

    test("returns null when no quality is present", () => {
        expect(parseQuality("Show S01E01 HDTV x264")).toBeNull();
    });

    test("tolerates a non-string title", () => {
        expect(parseQuality(undefined)).toBeNull();
    });
});

describe("fetchSeriesTorrents", () => {
    test("strips the leading letters from the imdb id", async () => {
        const fetchJsonImpl = jest.fn(async () => page([]));
        await fetchSeriesTorrents("tt0944947", { fetchJsonImpl });
        expect(fetchJsonImpl.mock.calls[0][0]).toContain("imdb_id=0944947");
        expect(fetchJsonImpl.mock.calls[0][0]).toContain("eztvx.to");
    });

    test("normalises a row and coerces season/episode to numbers", async () => {
        const fetchJsonImpl = jest.fn(async () => page([row()]));
        const [torrent] = await fetchSeriesTorrents("tt0944947", { fetchJsonImpl });

        expect(torrent).toEqual({
            season: 1,
            episode: 10,
            title: "Game of Thrones S01E10 1080p BluRay",
            quality: "1080p",
            source: "BluRay",
            magnet: toMagnet(HASH, "Game of Thrones S01E10 1080p BluRay"),
            seeds: 12,
            peers: 0,
            sizeBytes: 1048576,
        });
        expect(typeof torrent.season).toBe("number");
        expect(typeof torrent.episode).toBe("number");
    });

    test("pages until a short page is returned", async () => {
        const full = page(Array.from({ length: 100 }, () => row()));
        const fetchJsonImpl = jest
            .fn()
            .mockResolvedValueOnce(full)
            .mockResolvedValueOnce(full)
            .mockResolvedValueOnce(page([row()]));

        const result = await fetchSeriesTorrents("tt0944947", { fetchJsonImpl });

        expect(fetchJsonImpl).toHaveBeenCalledTimes(3);
        expect(result).toHaveLength(201);
    });

    test("stops at MAX_PAGES when every page comes back full", async () => {
        const full = page(Array.from({ length: 100 }, () => row()));
        const fetchJsonImpl = jest.fn(async () => full);

        const result = await fetchSeriesTorrents("tt0944947", { fetchJsonImpl });

        expect(fetchJsonImpl).toHaveBeenCalledTimes(MAX_PAGES);
        expect(result).toHaveLength(MAX_PAGES * 100);
    });

    test("honours an explicit maxPages override", async () => {
        const full = page(Array.from({ length: 100 }, () => row()));
        const fetchJsonImpl = jest.fn(async () => full);
        await fetchSeriesTorrents("tt0944947", { fetchJsonImpl, maxPages: 2 });
        expect(fetchJsonImpl).toHaveBeenCalledTimes(2);
    });

    test("returns an empty list when the series is not indexed", async () => {
        const fetchJsonImpl = jest.fn(async () => page([]));
        await expect(fetchSeriesTorrents("tt0000000", { fetchJsonImpl })).resolves.toEqual([]);
    });

    test("tolerates a response with no torrents field", async () => {
        const fetchJsonImpl = jest.fn(async () => ({ torrents_count: 0 }));
        await expect(fetchSeriesTorrents("tt1", { fetchJsonImpl })).resolves.toEqual([]);
    });

    test("skips rows without a usable hash", async () => {
        const fetchJsonImpl = jest.fn(async () => page([row(), row({ hash: "abc" }), row({ hash: undefined }), null]));
        await expect(fetchSeriesTorrents("tt1", { fetchJsonImpl })).resolves.toHaveLength(1);
    });

    test("propagates a fetch failure instead of hanging", async () => {
        const fetchJsonImpl = jest.fn(async () => {
            throw new Error("eztv unreachable");
        });
        await expect(fetchSeriesTorrents("tt1", { fetchJsonImpl })).rejects.toThrow("eztv unreachable");
    });
});

describe("parseSource", () => {
    test.each([
        ["Show S01E01 720p HDTV x264-GROUP", "HDTV"],
        ["Show S01E01 1080p WEB-DL DD5.1", "WEB-DL"],
        ["Show S01E01 1080p WEBRip x265", "WEBRip"],
        ["Show S01E01 2160p UHD BluRay x265", "BluRay"],
        ["Show S01E01 1080p WEB h264", "WEB"],
        ["Show S01E01 2160p REMUX", "REMUX"],
    ])("reads the source from %s", (title, expected) => {
        expect(parseSource(title)).toBe(expected);
    });

    test("returns null when no source is present", () => {
        expect(parseSource("Show S01E01 720p x264")).toBeNull();
        expect(parseSource(undefined)).toBeNull();
    });

    test("is exposed on normalised torrents so repeated qualities differ", async () => {
        const fetchJsonImpl = jest.fn(async () =>
            page([
                row({ title: "Show S01E01 720p HDTV x264" }),
                row({ title: "Show S01E01 720p WEB-DL x264", hash: "b".repeat(40) }),
            ]),
        );
        const result = await fetchSeriesTorrents("tt1", { fetchJsonImpl });
        expect(result.map((t) => t.source)).toEqual(["HDTV", "WEB-DL"]);
    });
});

test("never passes on the addresses in the site's own magnet link", async () => {
    const [found] = await fetchSeriesTorrents("tt1", { fetchJsonImpl: async () => page([row()]) });
    expect(found.magnet).toContain(HASH);
    expect(found.magnet).not.toContain("192.168.0.1");
});

test("reads no more rows from a page than it asked for", async () => {
    const oversized = page(Array.from({ length: 5000 }, () => row()));
    await expect(
        fetchSeriesTorrents("tt1", { fetchJsonImpl: async () => oversized, maxPages: 1 }),
    ).resolves.toHaveLength(100);
});

test("files daily episodes by air date", async () => {
    const torrents = [{ title: "The Daily Show 2026 12 10 Guest 720p", season: "0", episode: "0", hash: HASH }];
    const [found] = await fetchSeriesTorrents("tt1", { fetchJsonImpl: async () => ({ torrents }) });
    expect(found).toMatchObject({ season: 2026, episode: 1210, airDate: "2026-12-10" });
});

test("a later page failing keeps the pages already fetched", async () => {
    const full = Array.from({ length: 100 }, () => row());
    const onPartial = jest.fn();
    const fetchJsonImpl = async (url) => {
        if (url.endsWith("page=2")) throw new Error("HTTP 502");
        return { torrents: full };
    };
    await expect(fetchSeriesTorrents("tt1", { fetchJsonImpl, onPartial })).resolves.toHaveLength(100);
    expect(onPartial).toHaveBeenCalledTimes(1);
});

test("asks for the remaining pages together once the first says how many there are", async () => {
    let active = 0;
    let peak = 0;
    const fetchJsonImpl = jest.fn(async (url) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 1));
        active -= 1;
        const rows = url.endsWith("page=6") ? 1 : 100;
        return { torrents_count: 501, torrents: Array.from({ length: rows }, () => row()) };
    });
    await expect(fetchSeriesTorrents("tt1", { fetchJsonImpl })).resolves.toHaveLength(501);
    expect(fetchJsonImpl).toHaveBeenCalledTimes(6);
    expect(peak).toBe(4);
});
