import { readFileSync } from "node:fs";
import { readImdbId, readPageInfo } from "../src/content/imdb-page.js";

const load = (name) => {
    const html = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
    return new DOMParser().parseFromString(html, "text/html");
};

describe("readImdbId", () => {
    test.each([
        ["/title/tt0111161/", "tt0111161"],
        ["/title/tt0944947/episodes?season=1", "tt0944947"],
        ["/title/tt12345678/", "tt12345678"],
    ])("reads %s as %s", (pathname, expected) => {
        expect(readImdbId(pathname)).toBe(expected);
    });

    test.each(["/", "/chart/top/", "/name/nm0000151/", "", "/title/notanid/"])(
        "returns null for %s instead of throwing",
        (pathname) => {
            expect(readImdbId(pathname)).toBeNull();
        },
    );

    test("returns null for a non-string input", () => {
        expect(readImdbId(undefined)).toBeNull();
    });
});

describe("readPageInfo", () => {
    test("reads a movie from JSON-LD", () => {
        expect(readPageInfo(load("movie.html"))).toEqual({
            title: "The Shawshank Redemption",
            year: "1994",
            type: "movie",
        });
    });

    test("reads a series from JSON-LD", () => {
        expect(readPageInfo(load("series.html"))).toEqual({
            title: "Game of Thrones",
            year: "2011",
            type: "series",
        });
    });

    test("falls back to the DOM when there is no JSON-LD", () => {
        expect(readPageInfo(load("no-jsonld.html"))).toEqual({
            title: "Breaking Bad",
            year: "2008",
            type: "series",
        });
    });

    test("falls back rather than throwing on malformed JSON-LD", () => {
        expect(readPageInfo(load("malformed-jsonld.html"))).toEqual({
            title: "Inception",
            year: "2010",
            type: "movie",
        });
    });

    test("still handles the pre-2020 layout", () => {
        const info = readPageInfo(load("legacy.html"));
        expect(info.title).toBe("Old Layout Movie");
        expect(info.year).toBe("1999");
        expect(info.type).toBe("movie");
    });

    test("strips a trailing year from a DOM-derived title", () => {
        const doc = new DOMParser().parseFromString(
            '<h1 data-testid="hero__pageTitle">Some Film (2021)</h1>',
            "text/html",
        );
        expect(readPageInfo(doc).title).toBe("Some Film");
    });

    test("returns empty strings rather than throwing on a bare document", () => {
        const doc = new DOMParser().parseFromString("<p>nothing</p>", "text/html");
        expect(readPageInfo(doc)).toEqual({ title: "", year: "", type: "movie" });
    });
});

describe("JSON-LD details", () => {
    const page = (entry) => {
        const doc = document.implementation.createHTMLDocument("");
        const node = doc.createElement("script");
        node.type = "application/ld+json";
        node.textContent = JSON.stringify(entry);
        doc.body.append(node);
        return doc;
    };

    test("decodes HTML entities in the title", () => {
        expect(readPageInfo(page({ name: "Schindler&apos;s List" })).title).toBe("Schindler's List");
    });

    test("ignores a block describing another title", () => {
        const doc = page({ name: "Old", url: "https://www.imdb.com/title/tt0000001/" });
        expect(readPageInfo(doc, "tt0000001").title).toBe("Old");
        expect(readPageInfo(doc, "tt0000002").title).toBe("");
    });
});
