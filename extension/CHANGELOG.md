# Changelog

## Unreleased

Local preview based on 2.0.0. A release number has not been assigned.

### Features

- Added single-stream and visible-list M3U8 export for Kodi with InputStream Adaptive properties. The playlist follows the active filters.
- Added a device selector and local file picker to the popup and Side Panel, covering both WVD and PRD files.
- Added a PlayReady section to Options and a system filter to the shared history view. This integration is under local review.

### Improvements

- Added Widevine fallback key recovery for players that register the EME license handler through `session.onmessage` instead of `addEventListener`. When a license response cannot be matched to a re-signed challenge, the extension now replays a license request from the captured `initData` and license URL using the selected WVD device, without altering the normal interception path.
- Stopped the isolated page bridge from processing events before the preference is confirmed or after opt-out. Cleared stale status information when access is revoked.
- Added package checks for unrecognized or changed minified JavaScript files. Refreshed the README screenshots using sample streams.
- Unified typography, colors, buttons and navigation across the popup, Side Panel and Options. Settings sections have direct links and adapt to narrow windows.
- Moved search and filters behind toolbar controls. Kept the soft red highlight on protected rows in both collapsed and expanded states.
- Aligned resolution buttons in a grid. Audio and subtitle lists now have room for language and codec information, with bulk selection controls.
- Combined the output tool choices into one selector, simplified mux controls and kept the primary copy action visible.
- Made the command preview expandable from three to eight lines in the standard popup. Restored the previous spacing after feedback on the extra-dense trial.

- Added a KID-based fallback when matching saved key records to a detected manifest: if no record links to the manifest URL, records whose saved key KIDs match the KIDs declared by the stream's DRM protection are now attached to the N_m3u8DL-RE command and shown in the stream details, so the copied command always carries its keys.

### Community feedback

- **Delivered locally** — Kodi export for one stream or a playlist, quick device selection and file loading, and a PlayReady interface.
- **Still open** — Kodi player validation, browser-specific compatibility and additional public demo coverage. Real license processing was outside this review.
- **Feedback incorporated** — keep the command visible, improve long track lists, minimize borders and retain comfortable spacing by default.

### Notes

- The declared permission names and host list are unchanged. Two new scripts are registered for all matching frames at document start. Review this change before distribution.
- The PlayReady adaptation carries a separate license and a local-development notice. Distribution clearance remains open.
- Playlists can contain private or time-limited URLs. Check the contents before sharing.

### Future

- Evaluate optional display density presets, more sorting options and duplicate-aware backup restoration.
- Extend keyboard, narrow-panel and browser coverage. Verify Kodi playback with authorized sample streams.
- Track service requests using public examples and redacted diagnostics.

## 2.0.0

### Features

- Integrated the DRM settings into the main Options page. The DRM toolbar button opens that section directly.
- Moved live license progress into the popup and side panel, with compact state indicators.
- Displayed associated stream details alongside the matching detected stream.
- Integrated matching saved key entries with the existing supported command format, including multiple entries without duplicates.
- Added synchronized light and charcoal themes with a persistent theme toggle.
- Added a dedicated Side Panel button to the popup toolbar.
- Consolidated the Key bank and History directly into Options and removed unused standalone pages and iframe layout files.
- Consolidated the remaining DRM icon into the shared icon registry and removed the redundant icon file.
- Reduced the size and spacing of track cards, format controls, and supporting text.
- Added a searchable Key bank in Options with a saved-entry count and JSON backup export.
- Improved the key history and library layouts for readability in both themes.

### Fixes

- Saved key entries no longer disappear from the settings library after a five-minute display window.
- Resetting general extension settings preserves saved key records.
- Opening the key library preserves expanded rows during live updates.
- Added confirmation before deleting individual saved records from History.
- Removed redundant command settings from the DRM interface.

### Maintenance

- Final dependency audit across the manifest, HTML pages, module imports, dynamic content scripts, localization, and image assets.
- Retained the three active HTML pages and only the resources required by their runtime dependencies.

### Future (planned)

- Backup import and restoration with duplicate detection.
- Additional library filters and sort options.
- Optional compact and comfortable density presets.
- Additional accessibility and narrow side-panel refinements.
- Add a lightweight automated smoke-test suite for popup, Options, and Side Panel.
- Add a release checklist to detect orphaned files and broken resource references.
