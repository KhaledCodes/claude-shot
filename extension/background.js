// Service worker: handles the keyboard command and capture-on-demand requests
// from the popup. The popup is what the user actually sees; this file only
// produces the PNG dataURL and stashes it for the popup to consume.

const STASH_KEY = "pending";
const FORBIDDEN_SCHEMES = ["chrome:", "chrome-extension:", "edge:", "about:", "devtools:"];
const FORBIDDEN_HOSTS = ["chrome.google.com"];

// One-time rating ask: fires after RATE_MIN_CAPTURES successful sends spread
// over at least RATE_MIN_DAYS distinct days, then never again (regardless of
// whether the user rated, declined, or ignored it).
const RATE_KEY = "rating";
const RATE_NOTIFICATION_ID = "claude-shot-rate";
const RATE_MIN_CAPTURES = 10;
const RATE_MIN_DAYS = 2;
const REVIEWS_URL = `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`;

// Auto-paste is on but the helper can't be reached: the instant-send path
// falls back to the clipboard, and says so with a clickable notification that
// opens settings. Rate-limited so a user who's fine pasting manually isn't
// nagged on every screenshot.
const SETUP_NOTIFICATION_ID = "claude-shot-setup";
const SETUP_HINT_KEY = "setupHintAt";
const SETUP_HINT_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Show the welcome page once, on first install only (not on updates).
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("onboarding/onboarding.html") });
  }
  refreshShortcutBadge();
});

// Chrome awards a suggested shortcut to the first extension that claims it,
// at install time, and tells nobody when we lose. The command then silently
// does nothing forever, which reads as "this extension is broken". Badge the
// toolbar icon so users who never open settings still find out.
const SEND_COMMAND = "capture-and-send";

async function refreshShortcutBadge() {
  try {
    const cmds = await chrome.commands.getAll();
    const assigned = Boolean(cmds.find((c) => c.name === SEND_COMMAND)?.shortcut);
    await chrome.action.setBadgeText({ text: assigned ? "" : "!" });
    if (!assigned) {
      await chrome.action.setBadgeBackgroundColor({ color: "#e8594c" });
      await chrome.action.setTitle({
        title: "Claude Shot: no keyboard shortcut is assigned. Click to fix.",
      });
    } else {
      await chrome.action.setTitle({ title: "Send screenshot to Claude" });
    }
    return assigned;
  } catch (e) {
    console.warn("[claude-shot] shortcut check failed:", e);
    return true;
  }
}

chrome.runtime.onStartup.addListener(refreshShortcutBadge);

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

function capturableReason(url) {
  if (!url) return "No URL on the active tab.";
  let u;
  try {
    u = new URL(url);
  } catch {
    return "Active tab has an invalid URL.";
  }
  if (FORBIDDEN_SCHEMES.includes(u.protocol)) {
    return "Chrome blocks screenshots of internal pages (chrome://, devtools, etc.). Try a regular site.";
  }
  if (FORBIDDEN_HOSTS.includes(u.hostname)) {
    return "Chrome blocks screenshots of the Web Store. Try a different tab.";
  }
  return null;
}

async function loadRating() {
  const { [RATE_KEY]: rating } = await chrome.storage.local.get(RATE_KEY);
  return { count: 0, lastDay: null, daysUsed: 0, prompted: false, ...(rating ?? {}) };
}

// Count one successful send. Returns true when the rating ask should be shown
// now: threshold just met and the user has never been asked.
async function recordSendSuccess() {
  const rating = await loadRating();
  if (rating.prompted) return false;
  const day = new Date().toISOString().slice(0, 10);
  rating.count += 1;
  if (rating.lastDay !== day) {
    rating.lastDay = day;
    rating.daysUsed += 1;
  }
  await chrome.storage.local.set({ [RATE_KEY]: rating });
  return rating.count >= RATE_MIN_CAPTURES && rating.daysUsed >= RATE_MIN_DAYS;
}

async function markRatePrompted() {
  const rating = await loadRating();
  rating.prompted = true;
  await chrome.storage.local.set({ [RATE_KEY]: rating });
}

// Instant-send path only: fold the rating ask into the success notification so
// the user gets one notification, not two. Marked prompted before showing so a
// missed notification still counts as the one ask.
async function notifyWithRateAsk(successTitle) {
  await markRatePrompted();
  try {
    await chrome.notifications.create(RATE_NOTIFICATION_ID, {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title: successTitle,
      message: "Enjoying Claude Shot? Click here to rate it on the Chrome Web Store.",
      priority: 1,
    });
  } catch (e) {
    console.warn("rate-ask notify failed", e);
  }
}

chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId === RATE_NOTIFICATION_ID) {
    chrome.tabs.create({ url: REVIEWS_URL });
  } else if (notificationId === SETUP_NOTIFICATION_ID) {
    chrome.runtime.openOptionsPage();
  } else {
    return;
  }
  chrome.notifications.clear(notificationId);
});

// True at most once every SETUP_HINT_INTERVAL_MS, so the hint is a reminder
// rather than a nag.
async function setupHintDue() {
  const { [SETUP_HINT_KEY]: last } = await chrome.storage.local.get(SETUP_HINT_KEY);
  const now = Date.now();
  if (last && now - last < SETUP_HINT_INTERVAL_MS) return false;
  await chrome.storage.local.set({ [SETUP_HINT_KEY]: now });
  return true;
}

async function notifySetupNeeded() {
  try {
    await chrome.notifications.create(SETUP_NOTIFICATION_ID, {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title: "Copied. Cmd+V in Claude",
      message:
        "Auto-paste isn't set up yet, so the screenshot went to your clipboard. Click here to finish setup.",
      priority: 1,
    });
  } catch (e) {
    console.warn("setup notify failed", e);
  }
}

async function notify(title, message) {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title,
      message,
      priority: 1,
    });
  } catch (e) {
    console.warn("notify failed", e);
  }
}

async function captureActive() {
  const tab = await getActiveTab();
  if (!tab) return { ok: false, error: "No active tab." };

  const reason = capturableReason(tab.url);
  if (reason) return { ok: false, error: reason };

  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    return {
      ok: true,
      dataUrl,
      tabId: tab.id,
      tabUrl: tab.url,
      capturedAt: Date.now(),
    };
  } catch (e) {
    return { ok: false, error: e?.message ?? "captureVisibleTab failed." };
  }
}

let ensuringOffscreen = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  if (ensuringOffscreen) {
    await ensuringOffscreen;
    return;
  }
  ensuringOffscreen = chrome.offscreen
    .createDocument({
      url: "offscreen/offscreen.html",
      reasons: ["CLIPBOARD"],
      justification:
        "Write the captured screenshot PNG to the system clipboard from a focused document context.",
    })
    .catch((e) => {
      if (String(e?.message || e).includes("Only a single offscreen document")) return;
      throw e;
    });
  try {
    await ensuringOffscreen;
  } finally {
    ensuringOffscreen = null;
  }
}

async function writeClipboardViaOffscreen(base64) {
  await ensureOffscreen();
  // Brief settle delay so the offscreen doc's onMessage listener is attached.
  // createDocument resolves once the doc is loaded, but in practice the
  // listener can race with the immediate sendMessage on cold start.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await chrome.runtime.sendMessage({
        type: "offscreen-clipboard-write",
        base64,
      });
      if (r) return r;
    } catch (e) {
      if (attempt === 2) throw e;
    }
    await new Promise((res) => setTimeout(res, 50));
  }
  return { ok: false, error: "Offscreen document did not respond." };
}

// The popup asks us to capture when it opens, and to write the clipboard via
// the offscreen document if its own attempt failed.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "capture-now") {
    captureActive().then(sendResponse);
    return true; // keep the channel open for the async response
  }
  if (msg?.type === "consume-stash") {
    chrome.storage.session.get(STASH_KEY).then(async (s) => {
      const stash = s[STASH_KEY] ?? null;
      if (stash) await chrome.storage.session.remove(STASH_KEY);
      sendResponse(stash);
    });
    return true;
  }
  if (msg?.type === "shortcut-status") {
    // The popup asks on open: it both renders the banner and re-clears the
    // badge once the user has assigned a key.
    refreshShortcutBadge().then(sendResponse);
    return true;
  }
  if (msg?.type === "rate-record") {
    // Popup reports a successful send. Respond true when the popup should show
    // its rating banner; prompted is marked here so no surface asks twice.
    recordSendSuccess().then(async (eligible) => {
      if (eligible) await markRatePrompted();
      sendResponse(eligible);
    });
    return true;
  }
  if (msg?.type === "offscreen-clipboard") {
    writeClipboardViaOffscreen(msg.base64)
      .then(sendResponse)
      .catch((e) =>
        sendResponse({ ok: false, error: e?.message ?? String(e) }),
      );
    return true;
  }
  return false;
});

// Keyboard command path: capture, stash, then ask Chrome to open the popup so
// it renders the freshly captured image. openPopup() requires default_popup to
// be set in the manifest, which it is.
chrome.commands.onCommand.addListener(async (command) => {
  if (command === "capture-visible") {
    const result = await captureActive();
    if (!result.ok) {
      await notify("Claude Shot", result.error);
      return;
    }
    await chrome.storage.session.set({ [STASH_KEY]: result });
    try {
      await chrome.action.openPopup();
    } catch (e) {
      await notify(
        "Screenshot ready",
        "Click the Claude Shot icon to preview and send.",
      );
    }
    return;
  }
  if (command === "capture-and-send") {
    await instantSend();
    return;
  }
});

// Instant-send path: capture the active tab and immediately route the PNG to
// the user's configured destination: native host with their target app if
// auto-paste is on, otherwise the system clipboard via the offscreen doc.
// No popup, no confirm. Lives entirely in the service worker.
async function loadPrefs() {
  const { prefs } = await chrome.storage.local.get("prefs");
  return {
    autoPaste: true,
    targetBundleId: "com.apple.Terminal",
    ...(prefs ?? {}),
  };
}

async function instantSend() {
  const result = await captureActive();
  if (!result.ok) {
    await notify("Claude Shot", result.error);
    return;
  }
  const base64 = result.dataUrl.replace(/^data:image\/png;base64,/, "");
  const prefs = await loadPrefs();
  // Set when auto-paste was wanted but the helper couldn't be reached, so the
  // clipboard result below can explain itself instead of looking like the
  // user's setting was ignored.
  let helperUnreachable = false;

  if (prefs.autoPaste && prefs.targetBundleId) {
    try {
      const r = await chrome.runtime.sendNativeMessage("com.claudeshot.host", {
        type: "paste-png",
        base64,
        bundleId: prefs.targetBundleId,
      });
      if (r?.ok) {
        const title = `Pasted into ${r.target ?? prefs.targetBundleId}`;
        if (await recordSendSuccess()) {
          await notifyWithRateAsk(title);
        } else {
          await notify("Claude Shot", title);
        }
        return;
      }
      // The helper ran and explained why it couldn't paste (target app not
      // open, Accessibility not granted). It puts the PNG on the pasteboard
      // before it tries to paste, so ⌘V still works: say so.
      const why = r?.error ?? "The helper couldn't paste.";
      const onClipboard = !/pasteboard/i.test(why);
      await notify(
        "Claude Shot",
        onClipboard ? `${why} The screenshot is on your clipboard, so ⌘V still works.` : why,
      );
      return;
    } catch (e) {
      // Helper missing, linked to another copy, or comms broken. Fall back to
      // the clipboard so the screenshot is never lost.
      helperUnreachable = true;
      console.warn("[claude-shot] instant-send via host failed, falling back:", e);
    }
  }

  const cb = await writeClipboardViaOffscreen(base64);
  if (cb?.ok) {
    if (helperUnreachable && (await setupHintDue())) {
      await recordSendSuccess();
      await notifySetupNeeded();
    } else if (await recordSendSuccess()) {
      await notifyWithRateAsk("Copied. Cmd+V in Claude");
    } else {
      await notify("Claude Shot", "Copied. Cmd+V in Claude");
    }
  } else {
    await notify("Claude Shot", cb?.error ?? "Clipboard write failed");
  }
}
