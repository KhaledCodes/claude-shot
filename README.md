# claude-shot

One-click screenshot → Claude, for macOS. A small Chrome (Manifest V3) extension
that captures the visible tab and sends the image straight into your Claude
session (claude.ai, Claude Desktop, or Claude Code).

## Install (developer build)

1. Clone or download this folder.
2. Open `chrome://extensions`.
3. Toggle **Developer mode** (top right).
4. Click **Load unpacked** and pick the `extension/` directory.
5. Pin the orange claude-shot icon to your toolbar so it's one click away.

## Use

1. **Navigate** the browser tab to whatever you want to screenshot (a website,
   an app you're testing, anything).
2. **Press ⌘⇧S.** Claude Shot screenshots the active tab and sends it to Claude
   instantly. By default the image lands on your system clipboard.
3. **Switch to your Claude window** (this terminal, Claude Desktop, claude.ai)
   and press **⌘V** to paste.
4. **Want just a region, or prefer a click?** Click the toolbar icon: hit
   **Send** for the whole tab, or **Crop** to drag a region (it sends as soon as
   you're done).

The popup header shows the hostname of the captured tab so you always know
which page got screenshotted. There's a small **↻** button next to it if you
want to retake from the same tab without closing the popup.

### Opt-in: paste directly into Claude.ai

If you toggle **Paste directly into Claude.ai when the active tab is claude.ai**
in the extension's options, screenshots taken while you're on claude.ai are
pasted straight into the chat composer instead of going to the clipboard. Off
by default because the common case is "screenshot a different page, then paste
in Claude."

### Opt-in: auto-paste into your terminal (macOS only)

Skip the manual ⌘V entirely. With the helper installed, **Send** activates
your terminal app and pastes the screenshot for you, landing it directly in
Claude Code's prompt.

#### Install the helper (one-time)

```sh
bash <(curl -fsSL https://raw.githubusercontent.com/KhaledCodes/claude-shot/main/host/scripts/install.sh)
```

No clone, no Xcode, no Swift toolchain, and no extension ID to look up (the
published Web Store ID is baked in). The installer:
1. Downloads the prebuilt, signed helper from the latest GitHub release and
   verifies its checksum.
2. Copies it to `~/Library/Application Support/claude-shot/claude-shot-host`.
3. Registers the Chrome native-messaging manifest so only Claude Shot can talk
   to the helper.

Testing an unpacked dev build (different ID)? Pass it so it's allowed too:
`bash <(curl -fsSL .../host/scripts/install.sh) <dev-extension-id>`.

Prefer to build it yourself? Clone the repo and run
`bash host/scripts/install-from-source.sh` (needs the Xcode Command Line Tools).

#### Grant Accessibility

The helper needs Accessibility permission to post a ⌘V keystroke. macOS
prompts the first time you try auto-paste; click through to System Settings →
Privacy & Security → Accessibility and toggle on
`claude-shot-host`. After that, it's automatic.

#### Configure the target

In the extension's Options page, turn on **Auto-paste into a terminal** and
pick the target app (Terminal.app, iTerm2, VS Code, Cursor, Warp, WezTerm,
kitty, Claude Desktop). The options page shows a green dot once it's confirmed
the helper is reachable.

#### Use it

1. Open the page you want to screenshot.
2. Click the claude-shot icon → preview pops up.
3. Click **Send** → claude-shot activates your terminal and pastes. The
   image lands in Claude Code's prompt area; press Enter to send.

If the helper isn't installed or returns an error, the popup transparently
falls back to the regular clipboard path and tells you what happened.

#### If the options page says the helper isn't ready

The status line names the problem and shows the exact one-line fix, with a
Copy button. The three cases:

| Status | Cause | Fix |
| --- | --- | --- |
| One-time setup needed | No native-messaging manifest registered | Run the install line |
| The helper needs relinking | Manifest exists but `allowed_origins` doesn't list this extension's ID (a dev build vs the store build, or a reinstall under a new ID) | Run the install line shown in options: it carries this copy's ID |
| The helper didn't start | Binary moved, quarantined, or damaged | Run the install line to replace it |

Re-running the installer is always safe. Both installers register the
published Web Store ID, so a local build never locks out the store copy.

#### Uninstall

```sh
bash host/scripts/uninstall.sh
```

Doesn't touch the Accessibility grant, revoke that yourself in System
Settings if you want a clean slate.

#### Releasing the helper (maintainers)

`install.sh` downloads a prebuilt binary, so a release has to exist. To cut one:

```sh
# optional, for a Developer ID signature + notarization (recommended):
export CODESIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export NOTARY_PROFILE="claude-shot"   # from: xcrun notarytool store-credentials

bash host/scripts/build-release.sh
gh release create host-v1 \
  host/dist/claude-shot-host-macos.zip \
  host/dist/claude-shot-host-macos.zip.sha256
```

`build-release.sh` builds a universal binary when full Xcode is present (Intel +
Apple Silicon), or this Mac's architecture with the Command Line Tools alone. A
Developer ID signature is recommended: it keeps the Accessibility grant stable
across versions. Without it the binary is ad-hoc signed, which still works for
the curl-install path.

### Platform

Claude Shot is built for **macOS**. The auto-paste helper relies on macOS-only
APIs (`NSPasteboard`, `CGEventPost`, `NSRunningApplication`), and the whole
experience is tuned for the Mac (⌘⇧S, ⌘V, the System Settings Accessibility
flow).

### Crop a region

Hit **Crop** in the popup, drag a rectangle, then **Use crop**. Cropping happens
in-browser at the screenshot's native pixel resolution; Send works the same way
afterwards.

## Settings

Open the extension's options (right-click the icon → **Options**) to:

- Toggle the direct-paste-into-Claude.ai behavior on or off
- (Coming) Start in area-select mode when triggered by the hotkey

## Permissions

claude-shot asks for only what it needs:

- `activeTab`, read the page you're on when you invoke the extension, to
  screenshot it
- `scripting`, inject the Claude.ai paste helper into a claude.ai tab
- `storage`, remember your preferences and stash the captured PNG between the
  service worker and the popup
- `downloads`, fallback when the system clipboard refuses the image
- `notifications`, tell you when a capture is blocked (e.g. chrome:// pages)

No `<all_urls>` host permission. Screenshots never leave your device unless you
paste them somewhere yourself.

## What it can't capture

Chrome blocks tab capture on `chrome://` pages, the Chrome Web Store, the new
tab page, and PDF-viewer surfaces. The extension surfaces a notification when
this happens instead of failing silently.

## Roadmap

- **Phase 2:** Opt-in native messaging host (signed, notarized Swift binary)
  that pastes the image straight into the most-recently-active VS Code /
  Terminal / iTerm2 / Claude Desktop window. Eliminates the manual Cmd+V step
  for non-web targets. Requires a one-time install and an Accessibility
  permission grant.
- Annotation tools (arrows, boxes, text).
- Full-page (scrolling) capture.

## Layout

```
extension/
  manifest.json
  background.js              # service worker, capture + stash + command handling
  popup/
    popup.html               # preview UI
    popup.js                 # orchestrator: capture → render → send
    popup.css
    claude-ai-target.js      # picks claude.ai-direct-paste vs clipboard
    clipboard.js             # ClipboardItem write with downloads fallback
    crop.js                  # OffscreenCanvas-based area-select crop
  options/
    options.html / .js / .css
  icons/
    generate.py              # stdlib-only PNG generator for placeholder icons
    icon-16.png / icon-48.png / icon-128.png
```

## Regenerating icons

The toolbar/store icons are rendered from `store-assets/icon.html` (a coral
camera-focus reticle) with headless Chrome, then downscaled with `sips`:

```sh
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless --disable-gpu --force-device-scale-factor=1 \
  --default-background-color=00000000 \
  --screenshot=store-assets/icon-source-512.png --window-size=512,512 \
  "file://$PWD/store-assets/icon.html"
for s in 16 48 128; do
  sips -z $s $s store-assets/icon-source-512.png --out extension/icons/icon-$s.png
done
```

The legacy `extension/icons/generate.py` (pure-stdlib placeholder generator) is
kept for reference but is no longer the source of the shipped icons.
