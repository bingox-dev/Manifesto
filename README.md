<p align="center">
  <img src="extension/icons/on-128.png" width="88" alt="Manifesto icon">
</p>

<h1 align="center">Manifesto</h1>

<p align="center">
  An advanced stream detector for Chrome and Edge.<br>
  Catches HLS and DASH manifests, reads them, and builds ready-to-run commands for your download tools.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-2f66d8" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chrome%20%7C%20Edge-116%2B-2f66d8" alt="Chrome and Edge 116+">
  <img src="https://img.shields.io/badge/license-MIT-2f66d8" alt="MIT license">
</p>

<p align="center">
  <a href="https://github.com/bingox-dev/Manifesto/releases/latest"><b>Download</b></a> &nbsp;·&nbsp;
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#install">Install</a> &nbsp;·&nbsp;
  <a href="#usage">Usage</a> &nbsp;·&nbsp;
  <a href="#notes">Notes</a>
</p>

<p align="center">
  <img src="screenshots/popup-streams.png" width="340" alt="Picking streams for N_m3u8DL-RE">
  &nbsp;
  <img src="screenshots/popup-drm.png" width="340" alt="Manifest details and quality picker">
</p>

---

## Features

**Detection**
- HLS, DASH, HDS and Smooth Streaming manifests
- Subtitles (VTT, SRT, TTML, DFXP) and, optionally, media files
- Matches by file extension or Content-Type, plus your own types
- Keeps the Cookie, Referer and User-Agent of each request
- Works on sites that block DevTools

**Manifest reading**
- Qualities, audio tracks, subtitle tracks, duration, live or VOD
- Protection info: CENC scheme, DRM system and key IDs
- Variant playlists grouped under their master
- Read from inside the tab, so CDN firewalls don't block it

**Commands**
- yt-dlp, N_m3u8DL-RE, FFmpeg, Streamlink, hlsdl, plain URL, Kodi URL, and three custom templates
- Quality picker for every item
- N_m3u8DL-RE: pick any mix of video, audio and subtitle tracks, then mux to MKV, MP4 or TS
- Save as: set the file name and watch the command update live
- One-click copy from the row or the panel

**Interface**
- Popup and side panel
- This tab, Session and History views, with search and type filters
- Badge counter for new detections
- Settings export and import (JSON), compatible with The Stream Detector
- Synchronized light and dark themes, compact controls, and a dedicated side panel button
- Unified Options page with DRM settings and a searchable saved library
- Live license status and stream-associated details

## Install

1. Download the latest **Manifesto-x.y.z.zip** from [Releases](https://github.com/bingox-dev/Manifesto/releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the unzipped folder.

To update, unzip the new release over the old folder and click the reload button on the extension's card.

## Usage

1. Open the page and **start playing the video**.
2. Click the **Manifesto** icon and find the item.
3. Click the row to open its panel.
4. Choose a tool: **yt-dlp**, **N_m3u8DL-RE**, **FFmpeg**, **Streamlink**, **URL**, or **More**.
5. Pick a quality, or the exact streams for N_m3u8DL-RE.
6. Optionally type a name in **Save as**.
7. Click **Copy command** and paste it into your terminal.

The copy button at the end of each row copies the same command without opening the panel.

<details>
<summary><b>Picking streams for N_m3u8DL-RE</b></summary>
<br>

| Section | Selection |
|---|---|
| **Video** | One quality, or none |
| **Audio** | Any number of tracks |
| **Subtitles** | Any number of tracks |

Only the picked streams are downloaded. By default that is the best video plus the main audio track.

**Mux** adds `-M` to merge everything into one file: MKV (ffmpeg or mkvmerge), MP4 or TS.

Manifesto writes exact filters and checks each one against the manifest before using it:

```
-sv res="1920x1080":for=best -sa lang="^(en|et-ET)$":for=all
-ss lang="en|nl":codecs=wvtt:for=all -M format=mkv:muxer=mkvmerge
```

</details>

<details>
<summary><b>Custom command templates</b></summary>
<br>

The Options page has three templates. These placeholders are filled in on copy:

```
%url% %filename% %name% %quality% %height% %variant% %useragent%
%referer% %cookie% %proxy% %origin% %tabtitle% %timestamp%
```

- `%name%`: the Save as name, or the automatic one
- `%quality%`, `%height%`: the chosen quality
- `%variant%`: the chosen quality's playlist URL

A regular expression can rewrite the final command (`$1` is the first group).

</details>

<details>
<summary><b>Settings</b></summary>
<br>

Open them with the sliders icon in the popup:

- Ignore rules and a blacklist
- File naming (tab title, timestamp, extension)
- Proxy and extra parameters for each tool
- Direct download of media files
- Notifications
- Export, import and reset

</details>

## Notes

- **Privacy:** settings and detected streams are stored in the browser. Manifest reads contact the source server. If you configure a Remote CDM, license-related requests can be sent to that selected service.
- **Cookies** are stored locally so commands still work after the tab is closed. **Clear list** or **Reset** removes them. Saved library records are retained when resetting general settings.
- **Not detected:** manifests fetched by a site's own service worker, and playlists built in JavaScript and played from `blob:` URLs.

<sub>Use DRM-related features only with content you are authorized to access. Saved library records are kept locally and can be exported or explicitly deleted.</sub>

## Development

```
cd test
npm install
node --test core.test.mjs   # 30 unit tests
node e2e.mjs ../screenshots # 103 checks in a real Chrome
```

## License

[MIT](LICENSE)
