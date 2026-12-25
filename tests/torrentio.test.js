import { jest } from "@jest/globals";
import {
    MAX_EPISODES,
    parseStream,
    fetchMovieTorrents,
    fetchEpisodeTorrents,
} from "../src/background/providers/torrentio.js";

const stream = (over = {}) => ({
    name: "Torrentio\n4k DV",
    title: "The.Shawshank.Redemption.1994.UHD.BluRay.2160p.DTS-HD.MA.5.1.DV.HEVC-FraMeSToR\n👤 101 💾 54.33 GB ⚙️ TorrentGalaxy",
    infoHash: "45fa4233ef87c58f5f8b4817e4d50c9f5363caef",
    fileIdx: 0,
    ...over,
});

describe("parseStream", () => {
    test("extracts quality, seeds, size and source", () => {
        expect(parseStream(stream())).toMatchObject({
            quality: "2160p",
            seeds: 101,
            size: "54.33 GB",
            source: "TorrentGalaxy",
        });
    });

    test("builds a magnet from the info hash", () => {
        const parsed = parseStream(stream());
        expect(parsed.magnet).toContain("magnet:?xt=urn:btih:45fa4233ef87c58f5f8b4817e4d50c9f5363caef");
        expect(parsed.magnet).toContain("tr=udp");
    });

    test("reads 1080p and 720p from the filename", () => {
        expect(parseStream(stream({ title: "Movie.2020.1080p.WEB\n👤 5 💾 2 GB ⚙️ YTS" })).quality).toBe("1080p");
        expect(parseStream(stream({ title: "Movie.2020.720p.WEB\n👤 5 💾 1 GB ⚙️ YTS" })).quality).toBe("720p");
    });

    test("falls back to the name line when the filename has no quality", () => {
        expect(parseStream(stream({ name: "Torrentio\n1080p", title: "Movie\n👤 5 💾 1 GB ⚙️ YTS" })).quality).toBe(
            "1080p",
        );
    });

    test("returns unknown quality rather than dropping the stream", () => {
        expect(parseStream(stream({ name: "Torrentio", title: "Movie\n👤 1 💾 1 GB ⚙️ X" })).quality).toBe("unknown");
    });

    test("tolerates a missing seed count", () => {
        expect(parseStream(stream({ title: "Movie.1080p\n💾 2 GB ⚙️ YTS" })).seeds).toBe(0);
    });

    test("converts the size to bytes", () => {
        expect(parseStream(stream({ title: "M.1080p\n👤 1 💾 2 GB ⚙️ X" })).sizeBytes).toBe(2 * 1024 ** 3);
        expect(parseStream(stream({ title: "M.1080p\n👤 1 💾 700 MB ⚙️ X" })).sizeBytes).toBe(700 * 1024 ** 2);
    });

    test("rejects a stream with no usable info hash", () => {
        expect(parseStream(stream({ infoHash: "nope" }))).toBeNull();
        expect(parseStream(stream({ infoHash: undefined }))).toBeNull();
    });
});

describe("fetchMovieTorrents", () => {
    test("requests the movie stream endpoint for the imdb id", async () => {
        const fetchJsonImpl = jest.fn(async () => ({ streams: [] }));
        await fetchMovieTorrents("tt0111161", { fetchJsonImpl });
        expect(fetchJsonImpl.mock.calls[0][0]).toBe("https://torrentio.strem.fun/stream/movie/tt0111161.json");
    });

    test("normalises and sorts by quality descending", async () => {
        const fetchJsonImpl = jest.fn(async () => ({
            streams: [
                stream({ title: "M.720p\n👤 5 💾 1 GB ⚙️ X", infoHash: "a".repeat(40) }),
                stream({ title: "M.2160p\n👤 9 💾 9 GB ⚙️ X", infoHash: "b".repeat(40) }),
                stream({ title: "M.1080p\n👤 7 💾 3 GB ⚙️ X", infoHash: "c".repeat(40) }),
            ],
        }));
        const result = await fetchMovieTorrents("tt1", { fetchJsonImpl });
        expect(result.map((t) => t.quality)).toEqual(["2160p", "1080p", "720p"]);
    });

    test("drops unusable streams instead of failing the lookup", async () => {
        const fetchJsonImpl = jest.fn(async () => ({
            streams: [stream(), stream({ infoHash: "bad" })],
        }));
        await expect(fetchMovieTorrents("tt1", { fetchJsonImpl })).resolves.toHaveLength(1);
    });

    test("returns an empty list when nothing is indexed", async () => {
        const fetchJsonImpl = jest.fn(async () => ({ streams: [] }));
        await expect(fetchMovieTorrents("tt1", { fetchJsonImpl })).resolves.toEqual([]);
    });

    test("tolerates a response with no streams field", async () => {
        const fetchJsonImpl = jest.fn(async () => ({}));
        await expect(fetchMovieTorrents("tt1", { fetchJsonImpl })).resolves.toEqual([]);
    });

    test("propagates a network failure", async () => {
        const fetchJsonImpl = jest.fn(async () => {
            throw new Error("offline");
        });
        await expect(fetchMovieTorrents("tt1", { fetchJsonImpl })).rejects.toThrow("offline");
    });
});

describe("per-file sizes", () => {
    test("flags a size that measures one file inside a multi-file torrent", () => {
        const parsed = parseStream(
            stream({ title: "Show S02 [ E01 - 08 ] 2160p\nShow S02 E01.mkv\n👤 22 💾 1.51 GB ⚙️ 1337x" }),
        );
        expect(parsed.file).toBe("Show S02 E01.mkv");
        expect(parsed.sizeIsPerFile).toBe(true);
        expect(parsed.title).toBe("Show S02 [ E01 - 08 ] 2160p");
    });

    test("treats a two-line title as a whole-torrent size", () => {
        const parsed = parseStream(stream({ title: "Movie.2160p\n👤 5 💾 9 GB ⚙️ X" }));
        expect(parsed.sizeIsPerFile).toBe(false);
        expect(parsed.file).toBe("");
    });

    test("ignores trailing language lines after the stats line", () => {
        const parsed = parseStream(stream({ title: "Movie.2160p\n👤 5 💾 9 GB ⚙️ X\n🇬🇧 / 🇮🇹" }));
        expect(parsed.sizeIsPerFile).toBe(false);
    });
});

describe("fetchEpisodeTorrents", () => {
    const episodeStream = (name, hash) => ({
        name: "Torrentio\n1080p",
        title: `${name}\n👤 7 💾 1.5 GB ⚙️ ThePirateBay`,
        infoHash: hash,
    });
    const HASH_A = "a".repeat(40);
    const HASH_B = "b".repeat(40);

    test("requests each listed episode and tags rows with season and episode", async () => {
        const fetchJsonImpl = jest.fn(async (url) =>
            url.endsWith(":1:2.json")
                ? { streams: [episodeStream("Show.S01E02.1080p.WEB-DL", HASH_A)] }
                : { streams: [] },
        );
        const listEpisodes = async () => [
            { season: 1, episode: 1 },
            { season: 1, episode: 2 },
        ];

        const result = await fetchEpisodeTorrents("tt0944947", 1, { fetchJsonImpl, listEpisodes });

        expect(fetchJsonImpl.mock.calls.map(([url]) => url).sort()).toEqual([
            "https://torrentio.strem.fun/stream/series/tt0944947:1:1.json",
            "https://torrentio.strem.fun/stream/series/tt0944947:1:2.json",
        ]);
        expect(result.data).toEqual([
            {
                season: 1,
                episode: 2,
                title: "Show.S01E02.1080p.WEB-DL",
                quality: "1080p",
                source: "WEB-DL",
                magnet: expect.stringContaining(HASH_A),
                seeds: 7,
                peers: 0,
                sizeBytes: Math.round(1.5 * 1024 ** 3),
            },
        ]);
    });

    test("leaves season packs to the season-pack row", async () => {
        const fetchJsonImpl = async () => ({
            streams: [episodeStream("Show.S01.1080p.BluRay", HASH_A), episodeStream("Show.S01E01.720p.HDTV", HASH_B)],
        });
        const listEpisodes = async () => [{ season: 1, episode: 1 }];

        const result = await fetchEpisodeTorrents("tt1", 1, { fetchJsonImpl, listEpisodes });

        expect(result.data.map((row) => row.title)).toEqual(["Show.S01E01.720p.HDTV"]);
    });

    test("skips an episode that fails while others succeed", async () => {
        const fetchJsonImpl = async (url) => {
            if (url.endsWith(":1:1.json")) throw new Error("timeout");
            return { streams: [episodeStream("Show.S01E02.1080p.WEB", HASH_A)] };
        };
        const listEpisodes = async () => [
            { season: 1, episode: 1 },
            { season: 1, episode: 2 },
        ];

        expect((await fetchEpisodeTorrents("tt1", 1, { fetchJsonImpl, listEpisodes })).data).toHaveLength(1);
    });

    test("throws when every episode request fails", async () => {
        const fetchJsonImpl = async () => {
            throw new Error("HTTP 429");
        };
        const listEpisodes = async () => [{ season: 1, episode: 1 }];

        await expect(fetchEpisodeTorrents("tt1", 1, { fetchJsonImpl, listEpisodes })).rejects.toThrow("HTTP 429");
    });

    test("keeps no more requests in flight than the concurrency limit", async () => {
        let active = 0;
        let peak = 0;
        const fetchJsonImpl = async () => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise((resolve) => setTimeout(resolve, 1));
            active -= 1;
            return { streams: [] };
        };
        const listEpisodes = async () => Array.from({ length: 10 }, (_, i) => ({ season: 1, episode: i + 1 }));

        await fetchEpisodeTorrents("tt1", 1, { fetchJsonImpl, listEpisodes, concurrency: 3 });

        expect(peak).toBe(3);
    });
});

test("an explicit resolution beats a UHD source tag", () => {
    expect(parseStream({ title: "Film UHD BDRip 1080p", infoHash: "a".repeat(40) }).quality).toBe("1080p");
    expect(parseStream({ title: "Film UHD BDRip", infoHash: "a".repeat(40) }).quality).toBe("2160p");
});

describe("fetchEpisodeTorrents limits", () => {
    const listEpisodes = async () => [
        { season: 1, episode: 1 },
        ...Array.from({ length: 250 }, (_, i) => ({ season: 2, episode: i + 1 })),
    ];

    test("asks only for the wanted season, and its newest episodes", async () => {
        const fetchJsonImpl = jest.fn(async () => ({ streams: [] }));
        const result = await fetchEpisodeTorrents("tt1", 2, { fetchJsonImpl, listEpisodes });
        expect(result.truncated).toBe(true);
        expect(result.episodes).toHaveLength(MAX_EPISODES);
        expect(fetchJsonImpl).toHaveBeenCalledTimes(MAX_EPISODES);
        expect(fetchJsonImpl.mock.calls.at(-1)[0]).toContain(":2:250.json");
    });

    test("stops at the first 429 and reports the result as partial", async () => {
        const onPartial = jest.fn();
        let calls = 0;
        const fetchJsonImpl = async () => {
            calls += 1;
            if (calls > 3) throw Object.assign(new Error("HTTP 429"), { status: 429 });
            return { streams: [] };
        };
        await fetchEpisodeTorrents("tt1", 2, { fetchJsonImpl, listEpisodes, onPartial, concurrency: 1 });
        expect(calls).toBe(4);
        expect(onPartial).toHaveBeenCalledTimes(1);
    });
});

test("one film out of a collection is sized per file", async () => {
    const title = "Eight Film Collection 1080p\nFilm.1.mkv\n👤 5 💾 2 GB ⚙️ X";
    const [film] = await fetchMovieTorrents("tt1", { fetchJsonImpl: async () => ({ streams: [stream({ title })] }) });
    expect(film.size).toBe("2 GB/file");
});

test("one broken release does not hide the others", async () => {
    const streams = [
        null,
        stream({ title: 42 }),
        stream({ title: "Film \ud800 1080p\n👤 5" }),
        stream({ title: "Film 720p\n👤 5" }),
    ];
    const result = await fetchMovieTorrents("tt1", { fetchJsonImpl: async () => ({ streams }) });
    expect(result.map((torrent) => torrent.quality)).toEqual(["2160p", "1080p", "720p"]);
    expect(result[1].magnet).toContain("Film%20%EF%BF%BD%201080p");
});

test("asks only for episodes the page lacks, but names them all", async () => {
    const fetchJsonImpl = jest.fn(async () => ({ streams: [] }));
    const listEpisodes = async () => [
        { season: 1, episode: 1, name: "Pilot" },
        { season: 1, episode: 2 },
        { season: 1, episode: 3, name: "Finale" },
    ];
    const result = await fetchEpisodeTorrents("tt1", 1, { fetchJsonImpl, listEpisodes, have: [1, 3] });
    expect(fetchJsonImpl.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining(":1:2.json")]);
    expect(result).toEqual({
        data: [],
        episodes: [{ episode: 1, name: "Pilot" }, { episode: 2 }, { episode: 3, name: "Finale" }],
        truncated: false,
    });
});

test("marks releases without English audio", () => {
    const read = (title) => parseStream({ title, infoHash: "a".repeat(40) });
    expect(read("Film 1080p\n👤 5\n🇷🇺 / 🇺🇦")).toMatchObject({ foreign: true, languages: ["Russian", "Ukrainian"] });
    expect(read("Film 1080p\n👤 5\n🇬🇧 / 🇫🇷").foreign).toBeUndefined();
    expect(read("Film 1080p\n👤 5").foreign).toBeUndefined();
    expect(read("Film PLDUB 1080p\n👤 5").foreign).toBe(true);
});
