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
                remove: async (keys) => keys.forEach((key) => delete store[key]),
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

function add(address) {
    $("#site-address").value = address;
    $("#add-site").dispatchEvent(new Event("submit", { cancelable: true }));
}

function choose(selector, value) {
    const control = $(selector);
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
}

const templates = () => store.customUrls.map((entry) => entry.urlTemplate);

test("saves each setting in the form the page reads", async () => {
    choose("#preferred-quality", "2160p");
    choose("#max-size", "0");
    choose("#view", "inline");
    choose("#auto-show", true);
    choose("#display-links", false);
    await settle();
    expect(store).toEqual({
        preferredQuality: "2160p",
        maxSizeGB: 0,
        view: "inline",
        autoShow: true,
        displayLinks: false,
    });
});

test("two quick additions are both kept, a repeat is not", async () => {
    add("https://a.to/?q=test");
    add("https://b.to/${name}");
    add("https://a.to/?q=test");
    await settle();
    expect(templates()).toEqual(["https://a.to/?q=${name}", "https://b.to/${name}"]);
    expect($("#site-error").textContent).toContain("already added");
});

test("explains an address it cannot use", async () => {
    add("https://a.to/?q=other");
    expect($("#site-error").textContent).toContain("does not contain “test”");
    add("magnet:?dn=${name}");
    expect($("#site-error").textContent).toContain("https://");
    await settle();
    expect(store.customUrls).toBeUndefined();
});

test("a failed save is reported and the switch reverts", async () => {
    full = true;
    choose("#auto-show", true);
    await settle();
    expect($("#auto-show").checked).toBe(false);
    expect($(".toast-host").dataset.tone).toBe("error");

    add("https://a.to/${name}");
    await settle();
    expect($(".toast-host").textContent).toBe("Could not save that change.");
});

test("built-in sites can be switched off and on", async () => {
    choose('[data-site="tpb"]', false);
    choose('[data-site="yts"]', false);
    await settle();
    expect(store.hiddenSites).toEqual(["tpb", "yts"]);
    choose('[data-site="tpb"]', true);
    await settle();
    expect(store.hiddenSites).toEqual(["yts"]);
});

test("a double click removes one site, and undo puts it back in place", async () => {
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

test("clears saved lookups and ticks, not settings", async () => {
    store = { view: "inline", opened: ["x"], "cache:movie:tt1": {} };
    $("#clear-saved").click();
    await settle();
    expect(store).toEqual({ view: "inline" });
    expect($("#saved-count").textContent).toBe("0 search results, 0 opened downloads");
});

test("the tabs switch by click and arrow key", () => {
    $("#tab-sites").click();
    expect([$("#general").hidden, $("#sites").hidden]).toEqual([true, false]);
    $("#tab-sites").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect([$("#general").hidden, $("#sites").hidden]).toEqual([false, true]);
});
