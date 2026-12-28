<p align="center">
  <img src="assets/manifesto.png" width="68" alt="">
</p>
<h1 align="center">Manifesto</h1>
<p align="center">
  <strong>Version 2.1.0</strong><br>
  Compare video qualities, pick audio and subtitle tracks, and organize streams into Kodi playlists.
</p>
<p align="center">
  <a href="#popup">Popup</a> &nbsp; · &nbsp;
  <a href="#kodi-playlists">Kodi playlists</a> &nbsp; · &nbsp;
  <a href="#options">Options</a> &nbsp; · &nbsp;
  <a href="CHANGELOG-2.1.0.md">Changes</a>
</p>

> [Download Manifesto 2.1.0](https://github.com/bingox-dev/Manifesto/releases/download/v2.1.0/Manifesto-2.1.0.zip) · [Release notes](https://github.com/bingox-dev/Manifesto/releases/tag/v2.1.0)

The screenshots show fictional streams in Chrome.

## Popup

The redesigned popup puts the stream name, source and duration together. Search and filters open when you need them. In a long session, the **Streams** filter helps separate playlists from subtitles and individual files.

<p align="center">
  <img src="screenshots/popup-streams.png" width="46%" alt="Light popup with six video resolutions, track controls and a compact command preview">
  &nbsp;
  <img src="screenshots/popup-list.png" width="46%" alt="Dark popup with five streams grouped by page and the Streams filter selected">
</p>

### Tracks and command preview

- **Video quality** uses aligned rows so you can compare resolutions at a glance.
- **Audio** and **Subtitles** open into full-width lists. The selected count stays visible when you close the list.
- **Command** expands from three to eight lines. The copy button stays visible while you read.

<p align="center">
  <img src="screenshots/popup-audio.png" width="46%" alt="Audio list with English and Spanish selected out of four languages">
  &nbsp;
  <img src="screenshots/popup.png" width="46%" alt="Expanded preview showing a sample command and the Copy command button">
</p>

## Kodi playlists

Manifesto exports M3U8 playlists with InputStream Adaptive properties for unprotected streams. The two Kodi buttons have different scopes.

| What you want | Where to click | What the file contains |
| --- | --- | --- |
| One stream | Kodi beside the copy button on a stream | The selected stream |
| A selection | Search or filter, then choose Kodi in the footer | Only the visible streams |
| The full list | Clear the filters, then choose Kodi in the footer | All streams in the current view |

For example, if two of five streams match your search, the footer button exports those two entries. Use media you have permission to access and share. Review playlists before sharing them, as URLs may contain private or temporary information.

The exported text was checked with sample HLS and DASH streams. Playback in Kodi remains unverified.

<details>
<summary><strong>Side Panel and search results</strong></summary>

<p align="center">
  <img src="screenshots/sidepanel.png" width="40%" alt="Dark Side Panel with a stream open and track choices visible">
  &nbsp;
  <img src="screenshots/popup-empty.png" width="46%" alt="Empty search results for City lights with search and filter controls visible">
</p>
</details>

## Options

The new settings sidebar takes you directly to sections such as **Detection**, **Output files** and **Notifications**. Use the browser's Back button to return to the previous section. The popup, Side Panel and Options share light and dark themes.

<p align="center">
  <img src="screenshots/options.png" width="96%" alt="Redesigned Options page with Detection selected in the settings sidebar">
</p>

## Feedback

Tell us which view you used, your browser and extension versions, what you expected and what happened. A public example helps reproduce an issue. Please remove personal details, cookies, private links and credentials from reports and screenshots.
