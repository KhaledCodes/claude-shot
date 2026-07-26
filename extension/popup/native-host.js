// Thin wrapper around chrome.runtime.sendNativeMessage for the claude-shot
// helper, plus the shared diagnosis layer every surface uses.
//
// Chrome reports several distinct helper problems, and they need different
// fixes. We classify them once here so the popup, the options page and the
// background worker all say the same human-readable thing.

const HOST_NAME = "com.claudeshot.host";

// The Chrome Web Store build's ID. Any other ID means an unpacked/dev copy,
// whose ID has to be passed to the installer so the helper accepts it.
const PUBLISHED_ID = "omfglkencdaogkejhbgckigiiakkbjlg";
const INSTALL_URL =
  "https://raw.githubusercontent.com/KhaledCodes/claude-shot/main/host/scripts/install.sh";

export const HELPER = {
  OK: "ok",
  /** No native-messaging manifest registered for this browser. */
  MISSING: "missing",
  /** Manifest exists but doesn't list this extension ID in allowed_origins. */
  FORBIDDEN: "forbidden",
  /** Manifest points at a binary that won't start (moved, quarantined, damaged). */
  BROKEN: "broken",
  /** Something else went wrong talking to the helper. */
  UNKNOWN: "unknown",
};

export const KNOWN_TARGETS = [
  { id: "com.apple.Terminal",            label: "Terminal.app" },
  { id: "com.googlecode.iterm2",         label: "iTerm2" },
  { id: "com.microsoft.VSCode",          label: "VS Code" },
  { id: "com.microsoft.VSCodeInsiders",  label: "VS Code Insiders" },
  { id: "com.todesktop.230313mzl4w4u92", label: "Cursor" },
  { id: "dev.warp.Warp-Stable",          label: "Warp" },
  { id: "com.github.wez.wezterm",        label: "WezTerm" },
  { id: "net.kovidgoyal.kitty",          label: "kitty" },
  { id: "com.anthropic.claudefordesktop",label: "Claude Desktop" },
];

export function labelForBundle(bundleId) {
  return KNOWN_TARGETS.find((t) => t.id === bundleId)?.label ?? bundleId;
}

/**
 * The one-line setup command, with this copy's extension ID appended when it
 * isn't the published build. That's what makes the "wrong ID" case self-heal:
 * whatever copy of Claude Shot shows the command, the helper ends up trusting
 * that exact copy.
 */
export function installCommand() {
  const id = chrome.runtime?.id;
  const arg = id && id !== PUBLISHED_ID ? ` ${id}` : "";
  return `bash <(curl -fsSL ${INSTALL_URL})${arg}`;
}

/** Map Chrome's native-messaging error strings onto HELPER states. */
export function classifyHostError(message) {
  const m = String(message ?? "");
  if (/forbidden/i.test(m)) return HELPER.FORBIDDEN;
  if (/not found|not installed|host name not specified|specified native messaging host/i.test(m)) {
    return HELPER.MISSING;
  }
  if (/exited|failed to start|error when communicating|broken pipe/i.test(m)) {
    return HELPER.BROKEN;
  }
  return HELPER.UNKNOWN;
}

/**
 * Health check. Never throws: returns { state, version?, error? }.
 */
export async function probeHost() {
  try {
    const r = await chrome.runtime.sendNativeMessage(HOST_NAME, { type: "ping" });
    return { state: HELPER.OK, version: r?.version ?? "?" };
  } catch (e) {
    const error = e?.message ?? String(e);
    return { state: classifyHostError(error), error };
  }
}

/**
 * Plain-English copy for a helper state. `showCommand` marks the states that a
 * terminal one-liner actually fixes.
 */
export function helperHelp(state) {
  switch (state) {
    case HELPER.OK:
      return null;
    case HELPER.MISSING:
      return {
        short: "Auto-paste isn't set up yet",
        title: "One-time setup needed",
        body:
          "Auto-paste needs a small macOS helper that presses ⌘V into your terminal for you. " +
          "Until it's installed, screenshots go to your clipboard, so ⌘V still works.",
        cta: "Copy the line below, paste it into any terminal, press Return, then click Recheck.",
        showCommand: true,
      };
    case HELPER.FORBIDDEN:
      return {
        short: "The helper is set up for a different copy of Claude Shot",
        title: "The helper needs relinking",
        body:
          "The helper is installed, but it was set up for a different install of Claude Shot " +
          "(an older copy, or an unpacked dev build). It won't talk to this one until it's relinked.",
        cta: "Copy the line below, run it in any terminal, then click Recheck. It relinks the helper to this copy.",
        showCommand: true,
      };
    case HELPER.BROKEN:
      return {
        short: "The helper is installed but won't start",
        title: "The helper didn't start",
        body:
          "macOS may have blocked or quarantined it, or the file was moved or damaged. " +
          "Reinstalling replaces it with a fresh copy.",
        cta: "Run this line to reinstall, then click Recheck.",
        showCommand: true,
      };
    default:
      return {
        short: "Couldn't reach the helper",
        title: "Couldn't reach the helper",
        body:
          "Something went wrong talking to the helper. Reinstalling usually clears it. " +
          "Screenshots still go to your clipboard in the meantime.",
        cta: "Run this line, then click Recheck.",
        showCommand: true,
      };
  }
}

export async function pastePngViaHost(base64, bundleId) {
  if (!bundleId) throw new Error("No target bundleId configured.");
  try {
    const r = await chrome.runtime.sendNativeMessage(HOST_NAME, {
      type: "paste-png",
      base64,
      bundleId,
    });
    if (!r) throw new HelperUnavailableError(HELPER.UNKNOWN, "Helper returned no response.");
    if (!r.ok) throw new HostError(r.error ?? "Helper reported failure.");
    return { target: r.target ?? labelForBundle(bundleId) };
  } catch (e) {
    if (e instanceof HostError || e instanceof HelperUnavailableError) throw e;
    // chrome.runtime.lastError surfaces the reason the connection never
    // happened: no manifest, this extension not in allowed_origins, or a
    // binary that failed to launch.
    const msg = e?.message ?? String(e);
    throw new HelperUnavailableError(classifyHostError(msg), msg);
  }
}

/**
 * The helper couldn't be reached at all. Callers fall back to the clipboard
 * and use `state` to tell the user what would fix it.
 */
export class HelperUnavailableError extends Error {
  constructor(state, detail) {
    super(helperHelp(state)?.short ?? "Couldn't reach the helper");
    this.name = "HelperUnavailableError";
    this.state = state;
    this.detail = detail;
  }
}

/** The helper ran and reported a failure of its own (e.g. app not running). */
export class HostError extends Error {
  constructor(msg) {
    super(msg);
    this.name = "HostError";
  }
}
