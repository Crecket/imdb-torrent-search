# Privacy Policy — IMDB Torrent Search

_Last updated: 2026-12-25_

## Summary

This extension collects no personal data, has no analytics, no tracking, and no
backend of its own. Nothing is transmitted to the developer.

## What the extension reads

On an IMDb title page, the extension reads the page's **IMDb ID, title, year and
type** (movie, series or episode) from the page itself. On an episode's page it also reads which show and season the episode belongs to. That is all it reads, and only on title pages: `https://*.imdb.com/title/*` and their translated versions, `https://*.imdb.com/*/title/*`.

## What is sent, and to whom

When you open the torrent panel, the IMDb ID is sent to third-party torrent
index APIs so they can return matching results:

| Service                         | What it receives | Purpose                                                    |
| ------------------------------- | ---------------- | ---------------------------------------------------------- |
| `torrentio.strem.fun`           | IMDb ID, plus season and episode numbers for series | Movie and season-pack listings; series episodes EZTV lacks |
| `movies-api.accel.li`           | IMDb ID          | Movie torrent listings (fallback)                          |
| `eztvx.to`                      | Numeric IMDb ID  | Series torrent listings                                    |
| `v3-cinemeta.strem.io`          | IMDb ID          | Seasons and episode names of a series                      |

Requests are made with `credentials: "omit"`, so no cookies are attached.

These are independent services with their own privacy practices, which the
developer does not control. Requests are only made when you open the panel — or
immediately on page load if you enable "Open automatically".

## What is stored, and where

Everything is stored locally in `chrome.storage.local` on your own device:

- **Settings** — your choices and any search sites you add.
- **Opened downloads** — which downloads you opened, as an IMDb ID with a season and episode or a torrent's hash, so they can be ticked off. At most 500 are kept.
- **A results cache** — torrent listings keyed by IMDb ID, so revisiting a title does not wait on the APIs. Listings older than one hour are refreshed when you revisit the title. They are not deleted on a timer: at most 40 are kept, and the oldest are removed as new ones arrive.

None of this is synced or transmitted anywhere. Removing the extension deletes
all of it. You can clear the results cache and the opened downloads at any time with **Clear** in the settings.

## Search links

The search links are ordinary links. Nothing is sent to those sites
unless you click one, at which point your browser visits them normally.

The links are part of the IMDb page while the panel is open, so scripts running on that page can read them, including the address of any site you added. The same goes for the results and the ticks on downloads you opened. Do not put a password, passkey or API token in a custom URL.

## Contact

Please open an issue on the project's GitHub repository.
