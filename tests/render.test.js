import { formatBytes } from "../src/shared/format.js";
import { MOVIE_PER_QUALITY, EPISODE_PER_QUALITY, limitPerQuality } from "../src/shared/limits.js";
import {
    describeTorrent,
    formatAge,
    groupEpisodes,
    listSeasons,
    renderLinks,
    renderMessage,
    renderMovie,
    renderSeries,
} from "../src/content/render.js";

const GB = 1024 ** 3;
const magnetOf = (digit) => `magnet:?xt=urn:btih:${String(digit).repeat(40)}`;

const episode = (over = {}) => ({
    season: 1,
    episode: 1,
    title: "Show S01E01 1080p",
    quality: "1080p",
    magnet: "magnet:?xt=urn:btih:a",
    seeds: 5,
    peers: 1,
    sizeBytes: 1024,
    ...over,
});

/** What a renderer returned, as one element to query. */
const page = (nodes) => {
    const node = document.createElement("div");
    node.append(...nodes);
    return node;
};
const texts = (node, selector) => [...node.querySelectorAll(selector)].map((found) => found.textContent);

describe("groupEpisodes", () => {
    test("groups by season then episode", () => {
        const seasons = groupEpisodes([
            episode({ season: 2, episode: 1 }),
            episode({ season: 1, episode: 2 }),
            episode({ season: 1, episode: 1 }),
        ]);
        expect(seasons.map((s) => s.season)).toEqual([1, 2]);
        expect(seasons[0].episodes.map((e) => e.episode)).toEqual([1, 2]);
    });

    test("sorts seasons numerically, not lexicographically", () => {
        const seasons = groupEpisodes([episode({ season: 10 }), episode({ season: 2 }), episode({ season: 1 })]);
        expect(seasons.map((s) => s.season)).toEqual([1, 2, 10]);
    });

    test("collects multiple qualities under one episode", () => {
        const seasons = groupEpisodes([
            episode({ quality: "720p", magnet: "magnet:?xt=urn:btih:a" }),
            episode({ quality: "1080p", magnet: "magnet:?xt=urn:btih:b" }),
        ]);
        expect(seasons[0].episodes).toHaveLength(1);
        expect(seasons[0].episodes[0].torrents).toHaveLength(2);
    });

    test("drops torrents with an unsafe magnet", () => {
        const seasons = groupEpisodes([episode({ magnet: "javascript:alert(1)" })]);
        expect(seasons).toEqual([]);
    });
});

describe("formatAge", () => {
    test.each([
        [0, "just now"],
        [30 * 1000, "just now"],
        [60 * 1000, "1 minute ago"],
        [5 * 60 * 1000, "5 minutes ago"],
        [60 * 60 * 1000, "1 hour ago"],
        [3 * 60 * 60 * 1000, "3 hours ago"],
        [26 * 60 * 60 * 1000, "1 day ago"],
        [72 * 60 * 60 * 1000, "3 days ago"],
    ])("renders %ims as %s", (ms, expected) => {
        expect(formatAge(ms)).toBe(expected);
    });

    test("treats a negative age from a clock change as just now", () => {
        expect(formatAge(-5000)).toBe("just now");
    });
});

describe("torrent descriptions", () => {
    test("formatBytes renders readable sizes", () => {
        expect(formatBytes(1024)).toBe("1 KB");
        expect(formatBytes(1536 * 1024)).toBe("1.5 MB");
        expect(formatBytes(2 * 1024 ** 3)).toBe("2 GB");
        expect(formatBytes(15 * 1024 ** 3)).toBe("15 GB");
        expect(formatBytes(512)).toBe("512 B");
        expect(formatBytes(0)).toBe("");
        expect(formatBytes(undefined)).toBe("");
    });

    test("describeTorrent leads with the release name", () => {
        const text = describeTorrent({
            title: "Show.S01E01.720p.HDTV.x264-GROUP",
            seeds: 12,
            sizeBytes: 1024 ** 3,
            source: "HDTV",
        });
        expect(text).toContain("Show.S01E01.720p.HDTV.x264-GROUP");
        expect(text).toContain("12 seeders");
        expect(text).toContain("1 GB");
    });

    test("describeTorrent copes with a torrent carrying almost nothing", () => {
        expect(describeTorrent({ title: "Just.A.Name" })).toBe("Just.A.Name");
        expect(describeTorrent(null)).toBe("");
    });
});

describe("describeTorrent size estimates", () => {
    test("spells out what an estimated pack size was derived from", () => {
        const tooltip = describeTorrent({
            title: "Peacemaker S02 [ E01 - 08 ] 2160p",
            seeds: 22,
            size: "~12 GB",
            sizeBytes: 8 * 1620000000,
            episodeSizeBytes: 1620000000,
            episodes: 8,
            sizeIsEstimate: true,
        });
        expect(tooltip).toContain("~12 GB (8 × 1.5 GB)");
    });

    test("leaves a reported size unannotated", () => {
        expect(describeTorrent({ title: "Show S01 1080p", size: "60 GB" })).toContain("60 GB");
        expect(describeTorrent({ title: "Show S01 1080p", size: "60 GB" })).not.toContain("×");
    });
});

describe("limitPerQuality", () => {
    const t = (quality, seeds) => ({ quality, seeds, magnet: `magnet:?xt=urn:btih:${quality}${seeds}` });

    test("keeps the two best-seeded releases of each quality", () => {
        const kept = limitPerQuality([t("1080p", 5), t("1080p", 90), t("1080p", 40), t("720p", 3)]);
        expect(kept.map((x) => x.seeds).sort((a, b) => b - a)).toEqual([90, 40, 3]);
    });

    test("respects an explicit limit", () => {
        expect(limitPerQuality([t("1080p", 1), t("1080p", 2), t("1080p", 3)], 1)).toHaveLength(1);
        expect(limitPerQuality([t("1080p", 1), t("1080p", 2), t("1080p", 3)], 1)[0].seeds).toBe(3);
    });

    test("preserves the incoming quality order rather than regrouping", () => {
        const kept = limitPerQuality([t("2160p", 1), t("1080p", 9), t("720p", 5)]);
        expect(kept.map((x) => x.quality)).toEqual(["2160p", "1080p", "720p"]);
    });

    test("treats missing quality as its own bucket", () => {
        const kept = limitPerQuality([t(undefined, 1), t(undefined, 2), t(undefined, 3)]);
        expect(kept).toHaveLength(2);
    });

    test("tolerates an empty or missing list", () => {
        expect(limitPerQuality([])).toEqual([]);
        expect(limitPerQuality(undefined)).toEqual([]);
    });

    test("movies keep three per quality, episodes two", () => {
        expect(MOVIE_PER_QUALITY).toBe(3);
        expect(EPISODE_PER_QUALITY).toBe(2);
    });
});

test("a seeded torrent of just this title is kept over a better seeded pack", () => {
    const own = { quality: "720p", seeds: 2 };
    const pack = { quality: "720p", seeds: 300, sizeIsPerFile: true };
    expect(limitPerQuality([pack, own], 1)).toEqual([own]);
    expect(limitPerQuality([pack, { ...own, seeds: 0 }], 1)).toEqual([pack]);
});

test("renderMessage escapes its text and offers a retry only when asked", () => {
    const node = renderMessage("<b>oops</b>");
    expect(node.querySelector("b, button")).toBeNull();
    expect(node.textContent).toBe("<b>oops</b>");
    expect(renderMessage("x", "retry").querySelector("button").dataset.action).toBe("retry");
});

describe("renderMovie", () => {
    const film = (digit, over = {}) => ({
        title: `Film 1080p WEB ${digit}`,
        quality: "1080p",
        size: "2 GB",
        sizeBytes: 2 * GB,
        seeds: 50,
        magnet: magnetOf(digit),
        ...over,
    });
    const draw = (torrents, options) => page(renderMovie(torrents, { imdbID: "tt1", quality: "1080p", ...options }));

    test("recommends the best seeded release that fits, and says why", () => {
        const node = draw(
            [
                film(1),
                film(2, { seeds: 90, sizeBytes: 40 * GB }),
                film(3, { seeds: 70 }),
                film(4, { quality: "720p", seeds: 400 }),
            ],
            { maxSizeGB: 15 },
        );
        expect(node.querySelector(".its-best a").href).toContain("3".repeat(40));
        expect(node.querySelector(".its-best-reason").textContent).toBe("Most seeded 1080p under 15 GB70 seeders");
        expect(node.querySelectorAll(".its-version")).toHaveLength(3);
    });

    test("says so when the size limit or the quality could not be kept", () => {
        const reason = (...args) => draw(...args).querySelector(".its-best-reason span").textContent;
        expect(reason([film(1, { sizeBytes: 40 * GB })], { maxSizeGB: 15 })).toBe("No 1080p version under 15 GB");
        expect(reason([film(1, { quality: "720p" })])).toBe("No suitable 1080p version, so the closest");
        expect(reason([film(1, { foreign: true })])).toBe("Only dubbed or foreign versions found");
        expect(reason([film(1, { seeds: 0 })])).toBe("Nobody is sharing this right now");
    });

    test("prefers original audio over a better seeded dub, and labels the dub", () => {
        const node = draw([film(1, { foreign: true, languages: ["Russian"], seeds: 900 }), film(2)]);
        expect(node.querySelector(".its-best a").href).toContain("2".repeat(40));
        expect(node.querySelector(".its-version .its-tags").textContent).toBe("WEB · Russian");
    });

    test("lists five other versions until asked for more", () => {
        const many = ["2160p", "1080p", "720p"].flatMap((quality, q) =>
            [1, 2, 3].map((n) => film(q * 3 + n, { quality })),
        );
        const node = draw(many);
        expect(node.querySelectorAll(".its-version")).toHaveLength(5);
        expect(node.querySelector("[data-action=more]").textContent).toBe("Show 3 more");
        expect(draw(many, { showAll: true }).querySelectorAll(".its-version")).toHaveLength(8);
    });

    test("falls back to the release name when nothing else identifies it", () => {
        const node = draw([film(1), film(2, { quality: "unknown", title: "Mystery" })]);
        expect(node.querySelector(".its-version strong").textContent).toBe("Other");
        expect(node.querySelector(".its-version .its-tags").textContent).toBe("Mystery");
    });

    test("ticks downloads opened before", () => {
        const node = draw([film(1), film(2, { seeds: 1 })], { opened: new Set([`tt1:${"2".repeat(40)}`]) });
        expect(node.querySelectorAll(".its-opened")).toHaveLength(1);
        expect(node.querySelector(".its-version a").getAttribute("aria-label")).toContain("opened before");
    });

    test("offers nothing for unsafe magnets", () => {
        const node = draw([film(1, { magnet: "javascript:alert(1)" })]);
        expect(node.querySelector("a")).toBeNull();
        expect(node.textContent).toContain("No torrents were found");
    });

    test("markup in a release name is inert", () => {
        const title = "<img src=x onerror=alert(1)>";
        const node = draw([film(1, { title }), film(2, { title, quality: "unknown" })]);
        expect(node.querySelector("img")).toBeNull();
        expect(node.querySelector(".its-release").textContent).toBe(title);
    });
});

describe("listSeasons", () => {
    const grouped = (...seasons) => seasons.map((season) => ({ season }));

    test("fills gaps, and adds the seasons Cinemeta knows and the one asked for", () => {
        expect(listSeasons(grouped(1, 4))).toEqual([1, 2, 3, 4]);
        expect(listSeasons(grouped(1), [{ season: 3, count: 1 }])).toEqual([1, 2, 3]);
        expect(listSeasons(grouped(1), [], 3)).toEqual([1, 2, 3]);
        expect(listSeasons([], undefined, NaN)).toEqual([]);
    });

    test("keeps specials first and does not fill up to a year", () => {
        expect(listSeasons(grouped(2, 0, 2024))).toEqual([0, 1, 2, 2024]);
    });
});

describe("renderSeries", () => {
    const draw = (over = {}) =>
        page(
            renderSeries({
                imdbID: "tt1",
                seasons: [1, 2],
                season: 1,
                episodes: groupEpisodes([episode({ sizeBytes: 2 * GB })])[0].episodes,
                quality: "1080p",
                ...over,
            }),
        );

    test("names episodes and shows which ones have nothing", () => {
        const fill = {
            status: "ready",
            episodes: [
                { episode: 1, name: "Pilot" },
                { episode: 2, name: "<b>Two</b>" },
            ],
        };
        const node = draw({ fill });
        expect(texts(node, ".its-details strong")).toEqual(["Pilot", "<b>Two</b>"]);
        expect(node.querySelector(".its-missing").textContent).toContain("No torrents found");
        expect(texts(node, ".its-heading span")).toEqual(["Episodes", "1 of 2"]);
    });

    test("does not call an episode missing while it is still being searched", () => {
        const node = draw({ fill: { status: "loading", episodes: [{ episode: 2 }] } });
        expect(node.querySelector(".its-missing").textContent).toContain("Searching");
        expect(node.textContent).toContain("Looking for more episodes");
    });

    test.each([
        ["an incomplete lookup", { status: "ready", partial: true }],
        ["a failed lookup", { status: "error" }],
    ])("offers a retry after %s, keeping the episodes there are", (_name, fill) => {
        const node = draw({ fill });
        expect(node.querySelector("[data-action=retry]")).not.toBeNull();
        expect(node.querySelectorAll(".its-episode")).toHaveLength(1);
    });

    test("says when older episodes were left out", () => {
        expect(draw({ fill: { status: "ready", truncated: true } }).textContent).toContain("Older episodes");
    });

    test("an episode opens in the wanted quality, with the rest a click away", () => {
        const episodes = groupEpisodes([
            episode({ quality: "2160p", magnet: magnetOf(1), seeds: 99 }),
            episode({ quality: "1080p", magnet: magnetOf(2) }),
            episode({ quality: "720p", magnet: magnetOf(3) }),
        ])[0].episodes;
        const node = draw({ episodes });
        expect(texts(node, ".its-episode a")).toHaveLength(1);
        expect(node.querySelector(".its-episode a").href).toContain("2".repeat(40));
        expect(draw({ episodes, expanded: new Set([1]) }).querySelectorAll(".its-others a")).toHaveLength(2);
    });

    test("daily episodes are listed by date", () => {
        const rows = [episode({ season: 2026, episode: 1210, airDate: "2026-12-10" })];
        const node = draw({ season: 2026, seasons: [2026], episodes: groupEpisodes(rows)[0].episodes });
        expect(texts(node, ".its-details strong")).toEqual(["2026-12-10"]);
    });

    test("many seasons become a menu", () => {
        expect(draw().querySelectorAll(".its-season button")).toHaveLength(2);
        const select = draw({ seasons: [0, 1, 2, 3, 4, 5], season: 3 }).querySelector("select");
        expect(select.value).toBe("3");
        expect(select.options[0].textContent).toBe("Specials");
    });

    describe("whole seasons", () => {
        const pack = (over) => ({
            title: "Show S01",
            quality: "1080p",
            size: "~10 GB",
            seeds: 9,
            magnet: magnetOf(1),
            ...over,
        });
        const packs = (...data) => draw({ packs: { status: "ready", data } });

        test("offers the season alone before a larger pack of several", () => {
            const several = pack({ multiSeason: true, seeds: 900, magnet: magnetOf(2) });
            expect(packs(several, pack()).querySelector(".its-best a").href).toContain("1".repeat(40));
            expect(packs(several).querySelector(".its-best strong").textContent).toBe("Several seasons");
        });

        test("tells none found from could not be loaded", () => {
            expect(packs().textContent).toContain("No whole-season download was found");
            expect(draw({ packs: { status: "error" } }).textContent).toContain("could not be loaded");
            expect(packs(pack({ magnet: "javascript:alert(1)" })).querySelector(".its-best")).toBeNull();
        });
    });
});

describe("renderLinks", () => {
    test("renders one inert link per safe site", () => {
        const node = page(
            renderLinks([
                { label: "<b>A</b>", url: "https://a.to/" },
                { label: "Bad", url: "javascript:alert(1)" },
                null,
            ]),
        );
        expect(texts(node, "a")).toEqual(["<b>A</b>"]);
        expect(node.querySelector("a").rel).toBe("noopener noreferrer");
    });

    test("leaves nothing behind without sites", () => {
        expect(renderLinks([])).toEqual([]);
    });
});
