import {
  probeHost,
  labelForBundle,
  helperHelp,
  installCommand,
  HELPER,
} from "../popup/native-host.js";

const DEFAULTS = {
  directPaste: false,
  defaultArea: false,
  autoPaste: true,
  targetBundleId: "com.apple.Terminal",
};

const els = {
  directPaste: document.getElementById("direct-paste"),
  defaultArea: document.getElementById("default-area"),
  autoPaste: document.getElementById("auto-paste"),
  targetBundle: document.getElementById("target-bundle"),
  helperCard: document.getElementById("helper-card"),
  helperDot: document.getElementById("helper-dot"),
  helperText: document.getElementById("helper-text"),
  helperRecheck: document.getElementById("helper-recheck"),
  helperFix: document.getElementById("helper-fix"),
  helperFixBody: document.getElementById("helper-fix-body"),
  helperFixCta: document.getElementById("helper-fix-cta"),
  helperCmd: document.getElementById("helper-cmd"),
  helperCopy: document.getElementById("helper-copy"),
  helperGuide: document.getElementById("helper-guide"),
  helperDetail: document.getElementById("helper-detail"),
  openShortcuts: document.getElementById("open-shortcuts"),
  shortcutRow: document.getElementById("shortcut-row"),
  shortcutWarn: document.getElementById("shortcut-warn"),
  shortcutHint: document.getElementById("shortcut-hint"),
  saved: document.getElementById("saved"),
};

async function load() {
  const { prefs } = await chrome.storage.local.get("prefs");
  const p = { ...DEFAULTS, ...(prefs ?? {}) };
  els.directPaste.checked = p.directPaste;
  els.defaultArea.checked = p.defaultArea;
  els.autoPaste.checked = p.autoPaste;
  els.targetBundle.value = p.targetBundleId;
  await Promise.all([refreshHelperStatus(), refreshShortcutStatus()]);
}

// Chrome hands a suggested shortcut to the first extension that claims it and
// never tells the loser. If another extension already held ⌘⇧S at install
// time, ours is simply unassigned and pressing it does nothing, with no error
// anywhere. Detect that and say so instead of leaving the user to guess.
async function refreshShortcutStatus() {
  let commands = [];
  try {
    commands = await chrome.commands.getAll();
  } catch (e) {
    console.warn("[claude-shot] commands.getAll failed:", e);
    return;
  }
  const send = commands.find((c) => c.name === "capture-and-send");
  const assigned = send?.shortcut;
  els.shortcutWarn.hidden = Boolean(assigned);
  els.shortcutRow.classList.toggle("warn", !assigned);
  els.shortcutHint.textContent = assigned
    ? `${assigned} sends a screenshot to Claude instantly. Chrome manages extension shortcuts, so this opens its shortcuts page in a new tab.`
    : "Chrome manages extension shortcuts, so this opens its shortcuts page in a new tab.";
}

let savedTimer = null;
async function persist() {
  const prefs = {
    directPaste: els.directPaste.checked,
    defaultArea: els.defaultArea.checked,
    autoPaste: els.autoPaste.checked,
    targetBundleId: els.targetBundle.value,
  };
  await chrome.storage.local.set({ prefs });
  els.saved.hidden = false;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => (els.saved.hidden = true), 1200);
}

async function refreshHelperStatus() {
  els.helperDot.className = "dot checking";
  els.helperText.textContent = "Checking helper…";
  els.helperRecheck.disabled = true;

  const r = await probeHost();
  els.helperRecheck.disabled = false;

  if (r.state === HELPER.OK) {
    els.helperCard.classList.remove("needs-fix");
    els.helperDot.className = "dot ok";
    els.helperText.textContent = `Ready. Screenshots paste straight into ${labelForBundle(els.targetBundle.value)}.`;
    els.helperFix.hidden = true;
    return;
  }

  const help = helperHelp(r.state);
  els.helperCard.classList.add("needs-fix");
  els.helperDot.className = "dot err";
  els.helperText.textContent = help.title;
  els.helperFixBody.textContent = help.body;
  els.helperFixCta.textContent = help.cta;
  els.helperCmd.textContent = installCommand();
  els.helperDetail.textContent = r.error ?? "No details reported.";
  els.helperFix.hidden = false;
}

async function copyInstallCommand() {
  const original = "Copy";
  try {
    await navigator.clipboard.writeText(installCommand());
    els.helperCopy.textContent = "Copied";
  } catch {
    els.helperCopy.textContent = "Copy failed";
  }
  setTimeout(() => (els.helperCopy.textContent = original), 1500);
}

els.directPaste.addEventListener("change", persist);
els.defaultArea.addEventListener("change", persist);
els.autoPaste.addEventListener("change", persist);
els.targetBundle.addEventListener("change", async () => {
  await persist();
  await refreshHelperStatus();
});
els.helperRecheck.addEventListener("click", refreshHelperStatus);
els.helperCopy.addEventListener("click", copyInstallCommand);
els.helperGuide.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("onboarding/onboarding.html") });
});
// Chrome blocks chrome:// links, but an extension may open the shortcuts page
// programmatically. tabs.create needs no extra permission.
els.openShortcuts.addEventListener("click", () => {
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
});
// Assigning the shortcut happens on Chrome's own page, in another tab. Re-read
// it when the user comes back so the warning clears itself.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshShortcutStatus();
});

load();
