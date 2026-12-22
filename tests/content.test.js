import { jest } from "@jest/globals";

const ICON = "#imdb-torrent-search-icon";
const PANEL = "#imdb-torrent-search-panel";
const magnet = `magnet:?xt=urn:btih:${"a".repeat(40)}`;
const HERO = '<div id="hero"><h1 data-testid="hero__pageTitle">Show</h1></div>';

let settings;
let respond;
let onSettingsChanged;

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const $ = (selector) => document.querySelector(selector);

function setPage(path, type) {
    history.replaceState(null, "", path);
    document.body.innerHTML = `<script type="application/ld+json">${JSON.stringify({
        "@type": type,
        name: "Show",
        datePublished: "2020-01-01",
    })}</script>${HERO}`;
}

const rerenderHero = () => {
    $("#hero").outerHTML = HERO;
};

beforeAll(async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    settings = {};
    respond = async () => ({ ok: true, data: { data: [], fetchedAt: Date.now(), stale: false } });
    global.chrome = {
        runtime: {
            id: "test",
            getURL: (path) => `chrome-extension://test/${path}`,
            sendMessage: jest.fn((message) => respond(message)),
        },
        storage: {
            local: { get: async () => settings },
            onChanged: { addListener: (fn) => (onSettingsChanged = fn) },
        },
    };
    setPage("/title/tt0000001/", "Movie");
    await import("../src/content/index.js");
    await settle();
});

const changeSettings = async (next) => {
    settings = next;
    onSettingsChanged(Object.fromEntries(Object.keys(next).map((key) => [key, {}])), "local");
    await settle();
};

let titleNumber = 10;
async function open(type) {
    titleNumber += 1;
    setPage(`/title/tt00000${titleNumber}/`, type);
    await settle();
}

beforeEach(async () => {
    chrome.runtime.id = "test";
    respond = async () => ({ ok: true, data: { data: [], fetchedAt: Date.now(), stale: false } });
    await changeSettings({ autoShow: false, displayLinks: true });
});

test("a re-rendered title keeps an open panel open", async () => {
    await open("Movie");
    $(ICON).click();
    await settle();
    rerenderHero();
    await settle();
    expect($(ICON).getAttribute("aria-expanded")).toBe("true");
    expect($(PANEL).textContent).toContain("No direct torrents");
});

test("a re-rendered title does not reopen a panel the viewer closed", async () => {
    await changeSettings({ autoShow: true });
    await open("Movie");
    expect($(ICON).getAttribute("aria-expanded")).toBe("true");
    $(ICON).click();
    rerenderHero();
    await settle();
    expect($(ICON).getAttribute("aria-expanded")).toBe("false");
});

test("losing only the title node never leaves two panels", async () => {
    await open("Movie");
    $("h1").outerHTML = '<h1 data-testid="hero__pageTitle">Show</h1>';
    await settle();
    expect(document.querySelectorAll(PANEL)).toHaveLength(1);
});

test("a background refresh keeps the season the viewer jumped to", async () => {
    const rows = [{ season: 1, episode: 1, quality: "720p", magnet, title: "Show S01E01" }];
    let finishRefresh;
    respond = (message) => {
        if (message.type === "season") return Promise.resolve({ ok: true, data: { data: [] } });
        const reply = { ok: true, data: { data: rows, fetchedAt: Date.now(), stale: !message.revalidate } };
        return message.revalidate
            ? new Promise((resolve) => (finishRefresh = () => resolve(reply)))
            : Promise.resolve(reply);
    };
    await open("TVSeries");
    $(ICON).click();
    await settle();
    $(".its-season-jump-input").value = "5";
    $(".its-season-jump").dispatchEvent(new Event("submit", { cancelable: true }));
    $(".its-season-select").focus();
    finishRefresh();
    await settle();
    expect($(".its-status").textContent).toBe("Updated just now.");
    expect($(".its-season-select").value).toBe("5");
    expect(document.activeElement).toBe($(".its-season-select"));
});

test("changing the links setting does not reload results", async () => {
    await open("Movie");
    $(ICON).click();
    await settle();
    chrome.runtime.sendMessage.mockClear();
    await changeSettings({ displayLinks: false });
    expect($(".its-links")).toBeNull();
    expect($(PANEL).textContent).toContain("No direct torrents");
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test("says so when the extension was updated under an open tab", async () => {
    await open("Movie");
    chrome.runtime.id = undefined;
    $(ICON).click();
    expect($(PANEL).textContent).toContain("Reload this page");
});

test("an episode page looks up its show, opened at that season", async () => {
    respond = async ({ type }) => ({
        ok: true,
        data: { data: [], seasons: type === "series" ? [1, 2, 3].map((season) => ({ season, count: 9 })) : undefined },
    });
    await open("TVEpisode");
    $("#hero").insertAdjacentHTML(
        "beforeend",
        `<a data-testid="hero-title-block__series-link" href="/title/tt0944947/">Thrones</a>
         <p data-testid="hero-subnav-bar-season-episode-numbers-section">S2.E4</p>`,
    );
    chrome.runtime.sendMessage.mockClear();
    $(ICON).click();
    await settle();
    expect(chrome.runtime.sendMessage.mock.calls.map(([message]) => message)).toEqual([
        { type: "series", imdbID: "tt0944947" },
        { type: "episodes", imdbID: "tt0944947", season: 2 },
        { type: "season", imdbID: "tt0944947", season: 2, episodeCount: 9 },
    ]);
});

test("a season numbered by year does not ask for season packs", async () => {
    const rows = [{ season: 2026, episode: 1210, airDate: "2026-12-10", quality: "720p", magnet, title: "Daily" }];
    respond = async () => ({ ok: true, data: { data: rows, fetchedAt: Date.now(), stale: false } });
    await open("TVSeries");
    chrome.runtime.sendMessage.mockClear();
    $(ICON).click();
    await settle();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect($(".its-packs")).toBeNull();
});
