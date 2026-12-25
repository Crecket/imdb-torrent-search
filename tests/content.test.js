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

// A script cannot make a trusted click, so the viewer's own is played by
// calling the button's listener directly.
const clickListeners = new WeakMap();
const press = () => clickListeners.get($(ICON))({ isTrusted: true });

const rerenderHero = () => {
    $("#hero").outerHTML = HERO;
};

beforeAll(async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const { addEventListener } = HTMLButtonElement.prototype;
    jest.spyOn(HTMLButtonElement.prototype, "addEventListener").mockImplementation(function (type, listener, options) {
        if (type === "click") clickListeners.set(this, listener);
        return addEventListener.call(this, type, listener, options);
    });
    settings = {};
    respond = async () => ({ ok: true, data: { data: [], fetchedAt: Date.now(), stale: false } });
    global.chrome = {
        runtime: {
            id: "test",
            getURL: (path) => `chrome-extension://test/${path}`,
            sendMessage: jest.fn((message) => respond(message)),
        },
        storage: {
            local: { get: async () => settings, set: jest.fn(async () => {}) },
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
    press();
    await settle();
    rerenderHero();
    await settle();
    expect($(ICON).getAttribute("aria-expanded")).toBe("true");
    expect($(PANEL).textContent).toContain("No torrents were found");
});

test("a re-rendered title does not reopen a panel the viewer closed", async () => {
    await changeSettings({ autoShow: true });
    await open("Movie");
    expect($(ICON).getAttribute("aria-expanded")).toBe("true");
    press();
    rerenderHero();
    await settle();
    expect($(ICON).getAttribute("aria-expanded")).toBe("false");
});

test("losing only the title node never leaves two panels", async () => {
    await open("Movie");
    press();
    $("h1").outerHTML = '<h1 data-testid="hero__pageTitle">Show</h1>';
    await settle();
    expect(document.querySelectorAll(PANEL)).toHaveLength(1);
    expect(document.querySelectorAll(ICON)).toHaveLength(1);
});

const rowsOf = (...seasons) =>
    seasons.map((season) => ({ season, episode: 1, quality: "1080p", seeds: 3, magnet, title: "Show" }));

test("a background refresh keeps the season the viewer chose, and keyboard focus", async () => {
    let finishRefresh;
    respond = (message) => {
        if (message.type !== "series") return Promise.resolve({ ok: true, data: { data: [], episodes: [] } });
        const data = { data: rowsOf(1, 2), fetchedAt: Date.now(), stale: !message.revalidate };
        return message.revalidate
            ? new Promise((resolve) => (finishRefresh = () => resolve({ ok: true, data })))
            : Promise.resolve({ ok: true, data });
    };
    await open("TVSeries");
    press();
    await settle();
    const chosen = () => $('.its-season [aria-pressed="true"]');
    expect(chosen().textContent).toBe("Season 2");
    expect($(".its-status").textContent).toBe("Updating…");
    $('.its-season [data-value="1"]').focus();
    $('.its-season [data-value="1"]').click();
    finishRefresh();
    await settle();
    expect($(".its-status").textContent).toBe("Updated just now");
    expect(chosen().textContent).toBe("Season 1");
    expect(document.activeElement).toBe(chosen());
});

test("opens at the latest real season, not at stray releases EZTV files later", async () => {
    respond = async ({ type }) => ({
        ok: true,
        data: {
            data: type === "series" ? rowsOf(1, 9, 2025) : [],
            seasons: [
                { season: 1, count: 1 },
                { season: 5, count: 1 },
            ],
        },
    });
    await open("TVSeries");
    press();
    await settle();
    expect($(".its-select").value).toBe("5");
});

test("fills an incomplete season, and retries what failed", async () => {
    let attempts = 0;
    respond = async (message) => {
        if (message.type === "series") {
            return { ok: true, data: { data: rowsOf(1), seasons: [{ season: 1, count: 2 }], fetchedAt: Date.now() } };
        }
        if (message.type === "season") return { ok: true, data: { data: [] } };
        attempts += 1;
        const found = attempts > 1 ? [{ ...rowsOf(1)[0], episode: 2 }] : [];
        const episodes = [
            { episode: 1, name: "Pilot" },
            { episode: 2, name: "Second" },
        ];
        return { ok: true, data: { data: found, episodes, partial: attempts === 1 } };
    };
    await open("TVSeries");
    press();
    await settle();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "episodes", have: [1] }));
    expect(document.querySelectorAll(".its-missing")).toHaveLength(1);
    $("[data-action=retry]").click();
    await settle();
    expect(document.querySelectorAll(".its-missing")).toHaveLength(0);
    expect($(PANEL).textContent).toContain("Second");
    expect($("[data-action=retry]")).toBeNull();
});

test("opens beside the page or in it, and follows the setting live", async () => {
    await open("Movie");
    press();
    await settle();
    expect($(PANEL).parentElement).toBe(document.body);
    await changeSettings({ view: "inline" });
    expect($(PANEL).parentElement.id).toBe("hero");
    rerenderHero();
    await settle();
    expect($(PANEL).parentElement.id).toBe("hero");
    expect($(PANEL).textContent).toContain("No torrents were found");
    await changeSettings({ view: "drawer" });
});

test("Escape closes the panel and returns focus, but not from IMDb's own fields", async () => {
    await open("Movie");
    press();
    $("#hero").insertAdjacentHTML("beforeend", "<input />");
    const escape = (node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    escape($("input"));
    expect($(PANEL)).not.toBeNull();
    escape($("[data-action=close]"));
    expect($(PANEL)).toBeNull();
    expect(document.activeElement).toBe($(ICON));
});

test("remembers an opened download", async () => {
    respond = async () => ({ ok: true, data: { data: rowsOf(1), fetchedAt: Date.now() } });
    await open("Movie");
    press();
    await settle();
    const link = $(".its-best a");
    link.addEventListener("click", (event) => event.preventDefault());
    link.click();
    await settle();
    expect($(".its-opened")).not.toBeNull();
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ opened: [expect.stringContaining("a".repeat(40))] });
});

test("a failed lookup says why and can be tried again", async () => {
    respond = async () => ({ ok: false, error: "offline" });
    await open("Movie");
    press();
    await settle();
    expect($(PANEL).textContent).toContain("offline");
    respond = async () => ({ ok: true, data: { data: rowsOf(1), fetchedAt: Date.now() } });
    $(".its-body [data-action=refresh]").click();
    await settle();
    expect($(".its-best")).not.toBeNull();
});

test("changing the links setting does not reload results", async () => {
    await open("Movie");
    press();
    await settle();
    chrome.runtime.sendMessage.mockClear();
    await changeSettings({ displayLinks: false });
    expect($(".its-links").childElementCount).toBe(0);
    expect($(PANEL).textContent).toContain("No torrents were found");
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test("says so when the extension was updated under an open tab", async () => {
    await open("Movie");
    chrome.runtime.id = undefined;
    press();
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
    press();
    await settle();
    expect(chrome.runtime.sendMessage.mock.calls.map(([message]) => message)).toEqual([
        { type: "series", imdbID: "tt0944947" },
        { type: "episodes", imdbID: "tt0944947", season: 2, have: [] },
        { type: "season", imdbID: "tt0944947", season: 2, episodeCount: 9 },
    ]);
});

test("a season numbered by year does not ask for season packs", async () => {
    const rows = [{ season: 2026, episode: 1210, airDate: "2026-12-10", quality: "720p", magnet, title: "Daily" }];
    respond = async () => ({ ok: true, data: { data: rows, fetchedAt: Date.now(), stale: false } });
    await open("TVSeries");
    chrome.runtime.sendMessage.mockClear();
    press();
    await settle();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect($(PANEL).textContent).toContain("2026-12-10");
});

test("a script on the page cannot open the panel", async () => {
    await open("Movie");
    chrome.runtime.sendMessage.mockClear();
    $(ICON).click();
    $(ICON).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect($(ICON).getAttribute("aria-expanded")).toBe("false");
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});
