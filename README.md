<p align="center">
  <img src="assets/manifesto.png" width="80" alt="Manifesto logo">
</p>

<h1 align="center">Manifesto</h1>

<p align="center">
  <strong>Stream discovery, track selection and playlist organization.</strong>
</p>

<p align="center">
  A Chrome extension that brings media stream details, video qualities, audio tracks, subtitles and command previews together in one interface.
</p>

<p align="center">
  <a href="https://github.com/bingox-dev/Manifesto/releases"><strong>Downloads &amp; releases</strong></a> &nbsp;·&nbsp;
  <a href="#whats-new-in-211">What's new in 2.1.1</a> &nbsp;·&nbsp;
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#interface">Interface</a>
</p>

<p align="center">
  <img src="screenshots/popup-streams.png" width="46%" alt="Manifesto stream details in light mode">
  &nbsp;
  <img src="screenshots/popup-list.png" width="46%" alt="Manifesto stream list in dark mode">
</p>

<p align="center"><sub>Stream details and session view in light and dark mode. Screenshots use example media.</sub></p>

## Features

- **Stream discovery** — View HLS and DASH streams, grouped by source, with searchable session results and filters.
- **Track selection** — Compare video resolutions, select audio and subtitle tracks, and set the output filename.
- **Command preview** — View, edit and copy generated commands directly from the popup.
- **Kodi playlists** — Export individual or filtered lists of unprotected streams as M3U8 playlists.
- **Flexible interface** — Use the popup or Side Panel, with a consistent light or dark theme across settings and controls.

## What's new in 2.1.1

The command preview now includes an editable multiline field.

- Select **Edit** to modify the generated command.
- Changes remain available when the popup refreshes.
- **Done** preserves the edited command, and **Reset** restores the original.
- **Copy command** copies the edited text exactly.

[Read the full 2.1.1 release notes](.github/RELEASE_NOTES.md).

## Interface

### Stream and track details

The stream view brings the media name, source, duration and available qualities together. Audio and subtitle selectors use the full width of the popup, with selected track counts remaining visible when collapsed.

<p align="center">
  <img src="screenshots/popup-audio.png" width="46%" alt="Audio track selector with selected languages">
  &nbsp;
  <img src="screenshots/popup.png" width="46%" alt="Expanded command preview and copy button">
</p>

<p align="center"><sub>Audio track selection and expanded command preview.</sub></p>

### Side Panel and session search

Use search and filters to focus on the streams, subtitles or individual files in a session. The Side Panel provides more space for the same stream controls.

<p align="center">
  <img src="screenshots/sidepanel.png" width="40%" alt="Manifesto Side Panel in dark mode">
  &nbsp;
  <img src="screenshots/popup-empty.png" width="46%" alt="Popup search and filter controls">
</p>

## Kodi playlists

Manifesto exports M3U8 playlists with InputStream Adaptive properties for unprotected streams.

| Export | Control | Included streams |
| --- | --- | --- |
| Single stream | Kodi button beside the command preview | Selected stream |
| Filtered list | Kodi button in the session footer | Visible search or filter results |
| Full list | Kodi button in the unfiltered session footer | All streams in the current view |

Playlist output has been checked with sample HLS and DASH streams. Kodi playback remains unverified.

Use media you have permission to access and share. Review exported playlists before sharing, since stream URLs may contain temporary or private information.

## Settings

The Options page groups detection, output files and notifications into a navigation sidebar. Use the browser's Back button to return to the previous section. Theme preferences apply consistently across the popup, Side Panel and Options.

<p align="center">
  <img src="screenshots/options.png" width="96%" alt="Manifesto Options page with sidebar navigation">
</p>

## Support

[Report an issue](https://github.com/bingox-dev/Manifesto/issues) with the browser and extension versions, affected view, expected result and observed behavior.

Remove personal details, cookies, private URLs and credentials from reports and screenshots.
