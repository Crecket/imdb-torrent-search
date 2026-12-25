import { SEARCH_SITES, buildSearchLinks } from "../src/shared/links.js";

const query = "The%20Matrix%201999";
const info = { title: "The Matrix", year: "1999", imdbID: "tt0133093" };

describe("SEARCH_SITES", () => {
    test("contains no site that has shut down", () => {
        const urls = SEARCH_SITES.map((site) =>
            site.build({ encodedTitle: "x", query: "x%201999", imdbID: "tt1" }),
        ).join(" ");
        for (const dead of ["rarbg", "extratorrent", "ibit.to", "aiosearch", "yts.mx"]) {
            expect(urls).not.toContain(dead);
        }
    });

    test("every built url is https", () => {
        for (const site of SEARCH_SITES) {
            expect(site.build({ encodedTitle: "x", query: "x%201999", imdbID: "tt1" })).toMatch(/^https:\/\//);
        }
    });

    test("uses the current piratebay search path", () => {
        const tpb = SEARCH_SITES.find((site) => site.id === "tpb");
        expect(tpb.build({ query })).toBe("https://thepiratebay.org/search.php?q=The%20Matrix%201999");
    });

    test("every site has a unique id and a label", () => {
        const ids = SEARCH_SITES.map((s) => s.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const site of SEARCH_SITES) expect(site.label).toBeTruthy();
    });
});

describe("buildSearchLinks", () => {
    test("returns the built-in sites when there are no custom urls", () => {
        expect(buildSearchLinks(info, [])).toHaveLength(SEARCH_SITES.length);
    });

    test("strips non-alphanumerics from the title before encoding", () => {
        const links = buildSearchLinks({ ...info, title: "Amélie: A Film!" }, []);
        // Only the scheme may contain a colon; the interpolated title must not.
        for (const link of links) {
            const afterScheme = link.url.slice("https://".length).replace("/keywords:", "/");
            expect(afterScheme).not.toContain(":");
            expect(afterScheme).not.toContain("!");
            expect(afterScheme).not.toContain("%C3%A9");
        }
    });

    test("appends an expanded custom template", () => {
        const links = buildSearchLinks(info, [{ urlTemplate: "https://x.to/s?q=${name}+${year}+${imdbID}" }]);
        const custom = links.at(-1);
        expect(custom.url).toBe("https://x.to/s?q=The%20Matrix+1999+tt0133093");
    });

    test("excludes a custom template that expands to a javascript: url", () => {
        const links = buildSearchLinks(info, [{ urlTemplate: "javascript:alert('${name}')" }]);
        expect(links).toHaveLength(SEARCH_SITES.length);
    });

    test("tolerates null and malformed custom entries", () => {
        expect(buildSearchLinks(info, [null, {}, { urlTemplate: 42 }])).toHaveLength(SEARCH_SITES.length);
    });

    test("tolerates a missing customUrls argument", () => {
        expect(buildSearchLinks(info)).toHaveLength(SEARCH_SITES.length);
    });
});

describe("catalogue coverage", () => {
    test("includes a meta-search that spans trackers we do not list individually", () => {
        const knaben = SEARCH_SITES.find((site) => site.id === "knaben");
        expect(knaben).toBeDefined();
        expect(knaben.build({ query })).toBe("https://knaben.org/search/The%20Matrix%201999/0/1/seeders");
    });

    test("every site's built url parses and is safe", () => {
        for (const site of SEARCH_SITES) {
            const url = site.build({ encodedTitle: "x", query: "x%201999", imdbID: "tt1" });
            expect(() => new URL(url)).not.toThrow();
        }
    });
});

test.each([
    ["Léon", "Leon"],
    ["Spider-Man: No Way Home", "Spider Man No Way Home"],
    ["Schindler's List", "Schindlers List"],
    ["Чужой", "Чужой"],
    ["ガメラ", "ガメラ"],
])("searches %s as %s", (title, expected) => {
    const url = buildSearchLinks({ ...info, title }, [{ urlTemplate: "https://x.to/${name}" }]).at(-1).url;
    expect(decodeURIComponent(url)).toBe(`https://x.to/${expected}`);
});

describe("links suit the title", () => {
    const urls = (type, ...rest) => buildSearchLinks({ ...info, type }, ...rest).map((link) => link.url);

    test("a series is searched without the year it began", () => {
        expect(urls("series").join()).not.toContain("1999");
        expect(urls("movie").filter((url) => url.includes("1999"))).toHaveLength(4);
    });

    test("YTS only has films and EZTV only series", () => {
        const labels = (type) => buildSearchLinks({ ...info, type }).map((link) => link.label);
        expect(labels("movie")).toContain("YTS");
        expect(labels("movie")).not.toContain("EZTV");
        expect(labels("series")).toContain("EZTV");
        expect(labels("series")).not.toContain("YTS");
    });

    test("a site that was switched off is left out", () => {
        expect(urls("movie", [], ["tpb"]).join()).not.toContain("thepiratebay");
    });
});
