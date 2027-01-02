# StrawVerse Extensions

> [!IMPORTANT]
> **Legal Disclaimer:** This repository contains open-source extensions, plugins, and parsers designed for research, educational, and developer testing purposes. These extensions function as client-side scrapers to parse publicly available web links. This repository does not host, store, stream, or distribute any copyrighted video, audio, or image files. The developers do not condone, promote, or encourage copyright infringement. Users are solely responsible for ensuring that their use of these extensions complies with all applicable local, national, and international copyright laws and terms of service of the target websites.

## Description

This repository contains official extensions and index parsers for [StrawVerse](https://github.com/TheYogMehta/StrawVerse).

StrawVerse features a **decentralized multi-repository architecture**. Anyone can create and host their own extensions repository on GitHub, and StrawVerse users can add custom repositories directly through the in-app Extensions Marketplace.

## 📚 Included Extensions

Install any of these from the in-app **Extensions Marketplace** — add this repo, then install with the `@RavenGod1` badge.

### Anime

| Extension | Version | Features |
|-----------|---------|----------|
| **anixo** | 1.1.0 | Sub & Dub · HLS |
| **piratexplay** | 1.0.10 | Multi Audio · HLS |
| **tooniboy** | 1.0.4 | Multi Audio · HLS |

### Manga

| Extension | Version | Features |
|-----------|---------|----------|
| **manhwatop** | 1.0.5 | English |
| **mangakatana** | 1.2.0 | English |
| **novelping** | 1.0.2 | English · Novel |
| **novelarchive** | 1.0.0 | English · Novel |
| **novelphoenix** | 1.0.0 | English · Novel |

### Movies & TV

| Extension | Version | Features |
|-----------|---------|----------|
| **multimovies** | 1.0.0 | HLS (movies + TV listings) |

## 📝 Recent Changes

**2027-01-02**

- **Added `multimovies`** — new **Movies & TV** (`movies-tvshows`) category: movie/TV catalog with playable HLS movie sources.
- **Removed `mangadoom`** (blocked site-side with 403s) and **`screenscape`** (metadata-only — its stream endpoint is auth-gated, so it never served playback).
- **Fixed** `multimovies` episode-id handling: it now strips the download queue's raw track suffix (`-en`, `-sub`, …), which was 404-ing movie downloads.
- **Removed `reanime`** — its only stream host (flixcloud) decrypts client-side and the hub forbids the server+WASM playback needs, so it could never play; piratexplay/tooniboy/anixo cover playback. **`anixo` reworked** for anixo.live, and additional manga sources added.
- Result rows now include **status/type/genres** so the GUI catalog filters work.

---

## 🛠️ Developing Your Own Extensions

Want to create an extension for a new anime or manga website, or host your own community repository?

👉 Check out our complete [**Developer Guide (DEVELOPER_GUIDE.md)**](./DEVELOPER_GUIDE.md).

It covers:

- Repository layout & `marketplace.json` manifest specification
- Scraper lifecycle methods for Anime & Manga
- Declarative header rules & dynamic stream headers (`global.registerStreamHeaders`)
- Automated Cloudflare bypass rules (`bypassDomains`, `isPageLoaded`, cookie sharing)
- Standardized info response format & automated catalog synchronization
- Built-in security sandbox & safety restrictions
- Publishing your repository to GitHub

---

## 📦 Adding a Custom Extension Repository to StrawVerse

1. Open **StrawVerse** and navigate to the **Extensions** (Marketplace) tab.
2. Click the **+ Add Repo** button in the header.
3. Paste the URL of any community GitHub repository (e.g., `https://github.com/username/repository`) or a direct `marketplace.json` link.
4. Extensions from that repository will immediately appear with an `@username` badge ready to install!
