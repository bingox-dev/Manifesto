# Manifesto 2.1.0 · Interface and playlist changes

**Released December 28, 2026** · [User guide](https://github.com/bingox-dev/Manifesto/blob/v2.1.0/README.md)

## New features

- Export a single unprotected stream or several streams to a Kodi M3U8 playlist.
- Include InputStream Adaptive properties in playlist entries.
- Export only the streams visible after a search or filter.
- Jump directly to a section of Options from the new settings sidebar and return with the browser's Back button.

## Improvements and fixes

- Redesigned the popup and Options page with fewer borders and consistent light and dark themes across the Side Panel, popup and settings.
- Aligned the video quality buttons across rows.
- Gave audio and subtitle lists the full width of the popup to accommodate longer language names.
- Expanded the command preview from three lines to an optional eight while keeping the copy button visible.
- Moved search and filters out of the way until needed.
- Added checks for unexpected changes to bundled libraries and for accidental inclusion of private files.

## Community feedback

The Kodi export request covered two different cases. A button on the stream handles a single entry, while the footer button exports the visible list. Feedback on crowded track lists also led to the full-width selectors and a return to the more comfortable default spacing.

## Verification scope

Checks covered sample HLS and DASH playlist contents, settings navigation and both themes in Chrome. Kodi playback and compatibility with other browsers remain unverified.
