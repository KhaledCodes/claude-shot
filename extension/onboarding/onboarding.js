// Welcome page shown once on first install (opened by background.js).
// Inline scripts are blocked by the extension CSP, so handlers live here.

// The install one-liner, built centrally so an unpacked/dev copy automatically
// gets its own extension ID appended. Process substitution (not a pipe) keeps
// the installer's stdin free.
import { installCommand } from "../popup/native-host.js";

const INSTALL_CMD = installCommand();
document.getElementById("install-cmd").textContent = INSTALL_CMD;

// Open a real page so the user can immediately press the shortcut to try it.
document.getElementById("try").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://example.com" });
});

const openSettings = () => chrome.runtime.openOptionsPage();
document.getElementById("settings").addEventListener("click", openSettings);
document.getElementById("settings-link").addEventListener("click", (e) => {
  e.preventDefault();
  openSettings();
});

const openShortcuts = () =>
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
document.getElementById("shortcut-link").addEventListener("click", (e) => {
  e.preventDefault();
  openShortcuts();
});
document.getElementById("fix-shortcut").addEventListener("click", (e) => {
  e.preventDefault();
  openShortcuts();
});

// Don't promise a shortcut Chrome never actually assigned: if another
// extension already held ⌘⇧S, ours is unbound and pressing it does nothing.
// Show the real keys, or say so and offer the fix.
async function showShortcut() {
  let send;
  try {
    send = (await chrome.commands.getAll()).find((c) => c.name === "capture-and-send");
  } catch (e) {
    console.warn("[claude-shot] commands.getAll failed:", e);
    return;
  }
  const assigned = send?.shortcut;
  document.getElementById("keys").hidden = !assigned;
  document.getElementById("keys-warn").hidden = Boolean(assigned);
  if (!assigned) return;
  // Render whatever Chrome actually bound, which may not be ⌘⇧S. Chrome
  // reports Mac bindings as glyphs ("⌘⇧S") and others as "Ctrl+Shift+S".
  const keys = document.getElementById("keys");
  keys.innerHTML = '<span class="label">Your shortcut</span>';
  const parts = assigned.includes("+") ? assigned.split("+") : [...assigned];
  parts.forEach((ch, i) => {
    if (i > 0) {
      const plus = document.createElement("span");
      plus.className = "plus";
      plus.textContent = "+";
      keys.append(plus);
    }
    const kbd = document.createElement("kbd");
    kbd.textContent = ch;
    keys.append(kbd);
  });
}

showShortcut();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) showShortcut();
});

document.getElementById("copy-cmd").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  try {
    await navigator.clipboard.writeText(INSTALL_CMD);
    btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = "Copy"; }, 1500);
  } catch {
    btn.textContent = "Copy failed";
    setTimeout(() => { btn.textContent = "Copy"; }, 1500);
  }
});
