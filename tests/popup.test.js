import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../extension/popup.html", import.meta.url), "utf8");
const $ = (selector) => document.querySelector(selector);
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

let store = {};
let full = false;

beforeAll(async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    global.chrome = {
        storage: {
            local: {
                get: async () => structuredClone(store),
                set: async (values) => {
                    if (full) throw new Error("QUOTA_BYTES quota exceeded");
                    Object.assign(store, structuredClone(values));
                },
            },
        },
    };
    global.structuredClone ??= (value) => JSON.parse(JSON.stringify(value));
    document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)[1];
    await import("../src/popup/index.js");
    await settle();
});

beforeEach(() => {
    store = {};
    full = false;
});

function add(urlTemplate, iconUrl = "") {
    $("#url_template_custom").value = urlTemplate;
    $("#icon_url_custom").value = iconUrl;
    $("#custom_torrent_form").dispatchEvent(new Event("submit", { cancelable: true }));
}

test("two quick additions are both kept", async () => {
    add("https://a.to/${name}");
    add("https://b.to/${name}");
    await settle();
    expect(store.customUrls.map((entry) => entry.urlTemplate)).toEqual([
        "https://a.to/${name}",
        "https://b.to/${name}",
    ]);
});

test("a failed save is reported and the checkbox reverts", async () => {
    full = true;
    const box = $(".autoshow-torrents-checkbox");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await settle();
    expect(box.checked).toBe(false);
    expect($(".toast-host").dataset.tone).toBe("error");

    add("https://a.to/${name}");
    await settle();
    expect($(".toast-host").textContent).toBe("Could not save that change.");
});

test("only http and https are accepted", async () => {
    add("magnet:?dn=${name}");
    add("https://a.to/${name}", "magnet:?x");
    await settle();
    expect(store.customUrls).toBeUndefined();
});

test("a double click removes one site, and undo puts it back in place", async () => {
    const templates = () => store.customUrls.map((entry) => entry.urlTemplate);
    for (const host of ["a", "b", "c"]) add(`https://${host}.to/\${name}`);
    await settle();
    document.querySelectorAll("button.remove")[1].click();
    await settle();
    document.querySelectorAll("button.remove")[1].click();
    await settle();
    expect(templates()).toEqual(["https://a.to/${name}", "https://c.to/${name}"]);
    $(".undo").click();
    await settle();
    expect(templates()).toEqual(["https://a.to/${name}", "https://b.to/${name}", "https://c.to/${name}"]);
});
