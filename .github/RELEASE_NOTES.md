Manifesto 2.0.0 introduces a unified interface, dark mode, improved stream-specific information, and a persistent saved library.

### Changes

- Dark and light themes with a persistent preference across the popup, side panel, and Options.
- Dedicated side panel button and more compact track, quality, and format controls.
- Live license status in the popup and side panel, with DRM settings and history integrated directly into Options.
- Stream-associated details and matching saved entries integrated with the supported command preview.
- Searchable saved library with manifest-type filters, JSON backup export, and confirmed deletion controls.
- Saved records are preserved when resetting general settings.
- Removed redundant UI pages, iframe layout files, and duplicate icons.

### Permissions

- This release adds `activeTab` and `unlimitedStorage` permissions.

### Verification

- All 30 core unit tests and the full Chrome end-to-end suite passed.
- Resource dependency and JavaScript syntax checks passed.
- Live DRM playback was not verified in this release test run.

### Install or update

1. Download **Manifesto-2.0.0.zip** below and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and enable Developer mode.
3. Choose **Load unpacked** for a new installation.
4. For existing installations, back up the saved library, update the existing extension directory, and click Reload on the extension card.

Full guide: [README](https://github.com/bingox-dev/Manifesto#readme).
