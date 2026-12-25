import { expandTemplate, isSafeUrl, toTemplate } from "../src/shared/urls.js";

describe("isSafeUrl", () => {
    test.each(["https://example.com/a", "http://example.com/a", "magnet:?xt=urn:btih:abc"])("accepts %s", (url) => {
        expect(isSafeUrl(url)).toBe(true);
    });

    test.each([
        "javascript:alert(1)",
        "JavaScript:alert(1)",
        "  javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "vbscript:msgbox(1)",
        "",
        null,
        undefined,
        "not a url",
    ])("rejects %s", (url) => {
        expect(isSafeUrl(url)).toBe(false);
    });
});

describe("expandTemplate", () => {
    const vars = { name: "The%20Matrix", year: "1999", imdbID: "tt0133093" };

    test("replaces each placeholder", () => {
        expect(expandTemplate("https://x.to/s?q=${name}+${year}", vars)).toBe("https://x.to/s?q=The%20Matrix+1999");
    });

    test("replaces every occurrence, not just the first", () => {
        expect(expandTemplate("${imdbID}/${imdbID}", vars)).toBe("tt0133093/tt0133093");
    });

    test("leaves unknown placeholders alone", () => {
        expect(expandTemplate("${nope}", vars)).toBe("${nope}");
    });

    test("treats missing vars as empty string", () => {
        expect(expandTemplate("${year}", { name: "a", imdbID: "b" })).toBe("");
    });
});

describe("toTemplate", () => {
    test.each([
        ["https://x.to/search?q=test&sort=seeds", "https://x.to/search?q=${name}&sort=seeds"],
        ["https://test.x.to/search/Test/1/", "https://test.x.to/search/${name}/1/"],
        ["  https://x.to/?q=${name}+${year} ", "https://x.to/?q=${name}+${year}"],
        ["https://x.to/title/${imdbID}", "https://x.to/title/${imdbID}"],
    ])("reads %s", (input, expected) => {
        expect(toTemplate(input)).toBe(expected);
    });

    test.each([
        "https://x.to/search?q=other",
        "https://test.x.to/",
        "https://x.to/latest",
        "magnet:?dn=${name}",
        "javascript:alert('${name}')",
        "x.to/search?q=test",
        "",
        undefined,
    ])("refuses %s", (input) => {
        expect(toTemplate(input)).toBeNull();
    });
});
