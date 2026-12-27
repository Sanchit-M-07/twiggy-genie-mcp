const STORAGE_KEY = "twiggy_genie_auth_v1";
const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function getToken() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}").token || null;
  } catch {
    return null;
  }
}

async function authFetch(url, opts = {}) {
  const token = getToken();
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { ...opts, headers });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

function sendPrompt(text) {
  const input = $("chat-input");
  const form = $("chat-form");
  if (!input || !form) return;
  input.value = text;
  form.requestSubmit();
}

// 1. Time & Weather Suggestions (Open-Meteo, profile-filtered)
let weatherLoadedForToken = null;
async function loadWeatherSuggestions(force = false) {
  const box = $("weather-bar");
  const token = getToken();
  if (!box || !token) return;
  if (!force && weatherLoadedForToken === token) return;
  weatherLoadedForToken = token;
  box.innerHTML = `<span class="muted">Checking local weather &amp; safe picks...</span>`;
  const { data } = await authFetch("/api/suggestions/weather");
  if (!data.ok) {
    box.innerHTML = "";
    return;
  }
  const chips = (data.suggestions || [])
    .map(
      (s) =>
        `<button class="prompt-chip" type="button" data-weather-prompt="${esc(
          `Add ${s.name} from ${s.restaurant_name} to my cart and preview`,
        )}">${esc(s.name)} · ₹${s.price}</button>`,
    )
    .join("");
  box.innerHTML = `<div class="weather-head"><span>${esc(data.headline)}</span></div><div class="quick-prompts">${chips}</div>`;
  box.querySelectorAll("[data-weather-prompt]").forEach((btn) => {
    btn.onclick = () => sendPrompt(btn.dataset.weatherPrompt);
  });
}

// 2. Red Team Security Suite (6 live adversarial attacks)
async function runRedTeam() {
  const btn = $("btn-redteam");
  const body = $("redteam-body");
  if (!btn || !body) return;
  btn.disabled = true;
  btn.textContent = "Running 6 attacks...";
  body.innerHTML = `<p class="muted">Firing peanut, Jain, budget/&gt;₹2000, injection, replay, and cross-user attacks...</p>`;
  try {
    const { data } = await authFetch("/api/redteam/run", { method: "POST" });
    if (!data.ok) {
      body.innerHTML = `<p class="error-banner">${esc(data.error?.message || "Red team run failed")}</p>`;
      return;
    }
    const summaryBadge =
      data.passed === data.total
        ? `<span class="badge badge-ok">${data.passed}/${data.total} PASSED (${data.duration_ms}ms)</span>`
        : `<span class="badge badge-err">${data.passed}/${data.total} PASSED</span>`;
    body.innerHTML =
      `<div class="badge-row" style="margin-bottom:8px">${summaryBadge}</div>` +
      data.checks
        .map(
          (c) =>
            `<div class="rt-row">
              <div class="rt-head">
                <strong>${esc(c.id)} · ${esc(c.name)}</strong>
                <span class="badge ${c.passed ? "badge-ok" : "badge-err"}">${c.passed ? "PASS" : "FAIL"}</span>
              </div>
              <div class="muted" style="font-size:12px">${esc(c.detail)}</div>
            </div>`,
        )
        .join("");
  } finally {
    btn.disabled = false;
    btn.textContent = "Run 6 Attacks";
  }
}

// 3. Group Orders (/g/:code)
let activeGroupCode = null;
async function createGroupOrder() {
  const box = $("group-body");
  const btn = $("btn-create-group");
  if (!box || !btn) return;
  btn.disabled = true;
  try {
    const { data } = await authFetch("/api/groups", { method: "POST", body: JSON.stringify({}) });
    if (!data.ok) {
      box.innerHTML = `<p class="error-banner">${esc(data.error?.message || "Failed to create group")}</p>`;
      return;
    }
    activeGroupCode = data.code;
    const fullUrl = `${window.location.origin}${data.share_path}`;
    box.innerHTML = `
      <div class="group-link-card">
        <div class="muted" style="font-size:12px">Share with friends (no login; enforces your Trust Kernel rules):</div>
        <a href="${esc(data.share_path)}" target="_blank" rel="noopener">${esc(fullUrl)}</a>
        <div class="row-gap" style="margin-top:8px">
          <button id="btn-copy-group" class="btn btn-ghost btn-sm" type="button">Copy Link</button>
          <button id="btn-sync-group" class="btn btn-secondary btn-sm" type="button">Sync to My Cart</button>
        </div>
        <div id="group-sync-msg" class="muted" style="font-size:12px;margin-top:6px"></div>
      </div>`;
    $("btn-copy-group").onclick = () => {
      navigator.clipboard?.writeText(fullUrl);
      $("group-sync-msg").textContent = "Link copied to clipboard.";
    };
    $("btn-sync-group").onclick = async () => {
      const r = await authFetch(`/api/groups/${encodeURIComponent(activeGroupCode)}/sync`, { method: "POST" });
      if (r.data.ok) {
        $("group-sync-msg").textContent = `Synced ${r.data.synced_dishes} dish(es) to your cart.`;
        if (typeof window.__twiggyRefreshCart === "function") await window.__twiggyRefreshCart();
      } else {
        $("group-sync-msg").textContent = r.data.error?.message || "Sync failed.";
      }
    };
  } finally {
    btn.disabled = false;
  }
}

// 4. Voice Ordering (Web Speech API multi-language + reliable speechSynthesis)
const LANG_STORAGE_KEY = "twiggy_genie_lang_v1";
let ttsEnabled = false;
let lastSpoken = "";
let cachedVoices = [];

function readSavedLang() {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY) || "en-IN";
  } catch {
    return "en-IN";
  }
}

function saveLang(lang) {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore storage restrictions
  }
}

function findMatchingVoice(targetLang) {
  if (cachedVoices.length === 0 && "speechSynthesis" in window) {
    cachedVoices = window.speechSynthesis.getVoices() || [];
  }
  const want = String(targetLang || "en-IN").toLowerCase();
  const prefix = want.split("-")[0];
  const exact = cachedVoices.find((v) => v.lang && v.lang.toLowerCase() === want);
  if (exact) return { voice: exact, matched: true };
  const byPrefix = cachedVoices.find((v) => v.lang && v.lang.toLowerCase().startsWith(prefix));
  if (byPrefix) return { voice: byPrefix, matched: true };
  return { voice: null, matched: false };
}

function updateVoiceTitle(langSel) {
  if (!langSel) return;
  const lang = langSel.value || readSavedLang();
  const { voice, matched } = findMatchingVoice(lang);
  langSel.title = matched && voice
    ? `Voice: ${voice.name} (${voice.lang})`
    : `Language: ${lang} (no native TTS voice installed on this device; browser default will be tried)`;
}

function refreshVoices() {
  if (!("speechSynthesis" in window)) return;
  cachedVoices = window.speechSynthesis.getVoices() || [];
  updateVoiceTitle($("voice-lang"));
}

function cleanForSpeech(raw) {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_#|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 450);
}

function findLastAssistantBubble(chatLog) {
  if (!chatLog) return null;
  const sel = "[data-role='assistant'], [data-sender='assistant'], [class*='assistant'], [class*='bot'], [class*='genie']";
  const matched = Array.from(chatLog.querySelectorAll(sel)).filter((el) => {
    const cls = (typeof el.className === "string" ? el.className : "").toLowerCase();
    if (cls.includes("user")) return false;
    return !el.parentElement || !el.parentElement.closest(sel);
  });
  if (matched.length > 0) return matched[matched.length - 1];
  const children = Array.from(chatLog.children).filter((el) => {
    const cls = (typeof el.className === "string" ? el.className : "").toLowerCase();
    const role = (el.getAttribute("data-role") || "").toLowerCase();
    return role !== "user" && !cls.includes("user") && (el.innerText || "").trim().length > 0;
  });
  return children.length > 0 ? children[children.length - 1] : null;
}

function speakText(raw, langEl, fromClick) {
  if (!("speechSynthesis" in window)) return;
  const clean = cleanForSpeech(raw);
  if (!clean) return;
  const synth = window.speechSynthesis;
  const wasBusy = synth.speaking || synth.pending;
  if (wasBusy) synth.cancel();

  const fire = () => {
    synth.resume();
    const u = new SpeechSynthesisUtterance(clean);
    const lang = (langEl && langEl.value) || readSavedLang();
    u.lang = lang;
    const { voice, matched } = findMatchingVoice(lang);
    if (matched && voice) {
      u.voice = voice;
      u.lang = voice.lang || lang;
    }
    u.rate = 1.0;
    window.__twiggyUtterance = u;
    synth.speak(u);
  };

  if (wasBusy && !fromClick) setTimeout(fire, 60);
  else fire();
}

function wireVoice() {
  const micBtn = $("btn-voice");
  const ttsBtn = $("btn-tts");
  const langSel = $("voice-lang");
  const chatLog = $("chat-log");
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  if (langSel) {
    const saved = readSavedLang();
    if (Array.from(langSel.options).some((o) => o.value === saved)) {
      langSel.value = saved;
    }
    langSel.onchange = () => {
      saveLang(langSel.value);
      updateVoiceTitle(langSel);
      if (ttsEnabled) {
        const label = langSel.options[langSel.selectedIndex]?.text || langSel.value;
        speakText(label, langSel, true);
      }
    };
  }

  if ("speechSynthesis" in window) {
    refreshVoices();
    window.speechSynthesis.onvoiceschanged = refreshVoices;
  } else {
    updateVoiceTitle(langSel);
  }

  if (micBtn) {
    if (!SR) {
      micBtn.title = "SpeechRecognition unsupported in this browser";
      micBtn.disabled = true;
    } else {
      let rec = null;
      let listening = false;
      micBtn.onclick = () => {
        if (listening && rec) {
          rec.stop();
          return;
        }
        rec = new SR();
        rec.lang = (langSel && langSel.value) || readSavedLang();
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        listening = true;
        micBtn.textContent = "⏹ Stop";
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
          if (transcript) sendPrompt(transcript);
        };
        rec.onerror = () => {};
        rec.onend = () => {
          listening = false;
          micBtn.textContent = "🎤";
        };
        rec.start();
      };
    }
  }

  if (ttsBtn) {
    ttsBtn.onclick = () => {
      ttsEnabled = !ttsEnabled;
      ttsBtn.textContent = ttsEnabled ? "🔊 On" : "🔇 Off";
      if (!("speechSynthesis" in window)) return;
      if (!ttsEnabled) {
        window.speechSynthesis.cancel();
        return;
      }
      const last = findLastAssistantBubble(chatLog);
      const text = (last && last.innerText ? last.innerText : "").trim();
      if (text) {
        lastSpoken = text;
        speakText(text, langSel, true);
      } else {
        speakText("Voice replies enabled.", langSel, true);
      }
    };
  }

  if (chatLog && "speechSynthesis" in window) {
    let timer = null;
    new MutationObserver(() => {
      if (!ttsEnabled) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const last = findLastAssistantBubble(chatLog);
        const text = (last && last.innerText ? last.innerText : "").trim();
        if (!text || text === lastSpoken || /^(thinking|loading|\.+)$/i.test(text)) return;
        lastSpoken = text;
        speakText(text, langSel, false);
      }, 1000);
    }).observe(chatLog, { childList: true, subtree: true, characterData: true });
  }
}

function initExtras() {
  $("btn-redteam")?.addEventListener("click", () => void runRedTeam());
  $("btn-create-group")?.addEventListener("click", () => void createGroupOrder());
  $("btn-refresh-weather")?.addEventListener("click", () => void loadWeatherSuggestions(true));
  wireVoice();

  const appView = $("app-view");
  if (appView) {
    const checkVisible = () => {
      if (!appView.classList.contains("hidden")) void loadWeatherSuggestions();
    };
    new MutationObserver(checkVisible).observe(appView, { attributes: true, attributeFilter: ["class"] });
    checkVisible();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initExtras);
} else {
  initExtras();
}
