# Changelog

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
