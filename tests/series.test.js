import { jest } from "@jest/globals";
import { MAX_SEASONS, countSeasons, fetchSeriesTorrents } from "../src/background/providers/series.js";

const torrent = (season, episode) => ({ season, episode, quality: "1080p", magnet: "magnet:?xt=urn:btih:a", seeds: 1 });
const fails = (message) => async () => {
    throw new Error(message);
};
const listed = async () => [
    { season: 1, episode: 1 },
    { season: 1, episode: 2 },
    { season: 2, episode: 1 },
];

test("uses EZTV when it returns torrents and never touches the fallback", async () => {
    const listEpisodes = jest.fn(listed);
    const result = await fetchSeriesTorrents("tt1", { eztv: async () => [torrent(1, 1)], listEpisodes });
    expect(result).toEqual({ data: [torrent(1, 1)], partial: false });
    expect(listEpisodes).not.toHaveBeenCalled();
});

test("passes on that EZTV stopped part way", async () => {
    const eztv = async (_id, { onPartial }) => {
        onPartial();
        return [torrent(1, 1)];
    };
    await expect(fetchSeriesTorrents("tt1", { eztv })).resolves.toMatchObject({ partial: true });
});

test.each([
    ["is blocked", fails("HTTP 451"), 1],
    ["has nothing", async () => [], 0],
])("lists the seasons when EZTV %s", async (_name, eztv, failures) => {
    const onFailure = jest.fn();
    await expect(fetchSeriesTorrents("tt1", { eztv, listEpisodes: listed, onFailure })).resolves.toEqual({
        data: [],
        seasons: [
            { season: 1, count: 2 },
            { season: 2, count: 1 },
        ],
    });
    expect(onFailure).toHaveBeenCalledTimes(failures);
});

test("reports every source's failure when all of them fail", async () => {
    await expect(
        fetchSeriesTorrents("tt1", { eztv: fails("HTTP 451"), listEpisodes: fails("timeout") }),
    ).rejects.toThrow(/eztv: HTTP 451; cinemeta: timeout/);
});

test("returns nothing when every source simply has nothing", async () => {
    await expect(fetchSeriesTorrents("tt1", { eztv: async () => [], listEpisodes: async () => [] })).resolves.toEqual({
        data: [],
        seasons: [],
    });
});

test("limits how many seasons a source can add to the page", () => {
    const episodes = Array.from({ length: 5000 }, (_, index) => ({ season: index + 1, episode: 1 }));
    expect(countSeasons(episodes)).toHaveLength(MAX_SEASONS);
});
