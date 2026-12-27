const STORAGE_KEY = "twiggy_genie_auth_v1";
const ORDER_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const state = {
  token: null,
  user: null,
  sessionId: null,
  pendingConfirmation: null,
  activeOrderStream: null,
  activeOrderId: null,
};

const $ = (id) => document.getElementById(id);

function esc(val) {
  return String(val ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}


function formatInline(raw) {
  return esc(raw)
    .replaceAll("&lt;br&gt;", "<br>")
    .replaceAll("&lt;br/&gt;", "<br>")
    .replaceAll("&lt;br /&gt;", "<br>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderMarkdown(text) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const isTableStart = (idx) =>
    lines[idx].trim().startsWith("|") &&
    idx + 1 < lines.length &&
    /^\s*\|[\s:|-]+\|\s*$/.test(lines[idx + 1]);
  while (i < lines.length) {
    const line = lines[i];
    if (isTableStart(i)) {
      const splitRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      const thead = "<thead><tr>" + headers.map((h) => "<th>" + formatInline(h) + "</th>").join("") + "</tr></thead>";
      const tbody = "<tbody>" + rows.map((r) => "<tr>" + r.map((c) => "<td>" + formatInline(c) + "</td>").join("") + "</tr>").join("") + "</tbody>";
      out.push("<div class=\"md-table-wrap\"><table class=\"md-table\">" + thead + tbody + "</table></div>");
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push("<li>" + formatInline(lines[i].replace(/^\s*[-*]\s+/, "")) + "</li>");
        i++;
      }
      out.push("<ul>" + items.join("") + "</ul>");
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() !== "" && !isTableStart(i) && !/^\s*[-*]\s+/.test(lines[i])) {
      para.push(formatInline(lines[i]));
      i++;
    }
    out.push("<p>" + para.join("<br>") + "</p>");
  }
  return out.join("");
}

function showAuthError(msg) {
  const el = $("auth-error");
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({ ok: false, error: { message: `HTTP ${res.status}` } }));
  return { res, data };
}

async function loadCities() {
  const { data } = await api("/health");
  const cities = Array.isArray(data.cities) && data.cities.length > 0
    ? data.cities
    : ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
  const html = cities.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  $("demo-city").innerHTML = html;
  $("reg-city").innerHTML = html;
}

function saveSession(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, user }));
}

function clearSession() {
  state.token = null;
  state.user = null;
  state.sessionId = null;
  state.pendingConfirmation = null;
  if (state.activeOrderStream) {
    state.activeOrderStream.close();
    state.activeOrderStream = null;
  }
  localStorage.removeItem(STORAGE_KEY);
}

function renderProfileHeader() {
  const u = state.user;
  if (!u) return;
  $("user-pill").classList.remove("hidden");
  $("user-summary").textContent = `${u.name} · ${u.city}`;
  const allergens = u.allergens?.length ? u.allergens.join(", ") : "None";
  $("profile-badges").innerHTML = [
    `<span class="badge badge-neutral">City: ${esc(u.city)}</span>`,
    `<span class="badge badge-ok">Diet: ${esc(u.diet)}</span>`,
    `<span class="badge ${u.allergens?.length ? "badge-warn" : "badge-neutral"}">No: ${esc(allergens)}</span>`,
    u.budget ? `<span class="badge badge-neutral">Budget: ₹${esc(u.budget)}</span>` : "",
  ].join("");
}

let confirmExpiryTimer = null;

function renderConfirmationBanner() {
  if (confirmExpiryTimer) {
    clearTimeout(confirmExpiryTimer);
    confirmExpiryTimer = null;
  }
  const box = $("confirm-banner");
  const p = state.pendingConfirmation;
  if (!p || (p.expires_at && Date.parse(p.expires_at) <= Date.now())) {
    state.pendingConfirmation = null;
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  if (p.expires_at) {
    const remainingMs = Date.parse(p.expires_at) - Date.now();
    if (remainingMs > 0) {
      confirmExpiryTimer = setTimeout(() => {
        state.pendingConfirmation = null;
        renderConfirmationBanner();
      }, remainingMs + 250);
    }
  }
  const needsSecond = p.requires_second_confirmation && !p.high_value_acknowledged;
  const label = needsSecond
    ? `High-Value Gate (> ₹2,000) — Step 1 of 2: Approve INR ${p.total}`
    : p.requires_second_confirmation
      ? `High-Value Gate — Step 2 of 2: Final Place Order (INR ${p.total})`
      : `Confirm & Place Order (INR ${p.total})`;

  box.classList.remove("hidden");
  box.innerHTML = `
    <div>
      <strong>Trust Kernel Confirmation Required</strong>
      <div class="muted">${esc(p.restaurant_name || p.restaurant_id)} · Total: ₹${esc(p.total)}</div>
    </div>
    <div class="row-gap">
      <button id="btn-gate-confirm" class="btn btn-primary btn-sm" type="button">${esc(label)}</button>
      <button id="btn-gate-decline" class="btn btn-ghost btn-sm" type="button">Cancel</button>
    </div>
  `;
  $("btn-gate-confirm").onclick = () => {
    $("btn-gate-confirm").disabled = true;
    $("btn-gate-decline").disabled = true;
    void sendChatMessage(needsSecond ? "yes" : "confirm");
  };
  $("btn-gate-decline").onclick = () => {
    $("btn-gate-confirm").disabled = true;
    $("btn-gate-decline").disabled = true;
    void sendChatMessage("no");
  };
}

function appendChatBubble(role, text = "") {
  const log = $("chat-log");
  const wrapper = document.createElement("div");
  wrapper.className = `msg msg-${role}`;
  if (role === "assistant") {
    const pills = document.createElement("div");
    pills.className = "tool-pills";
    const body = document.createElement("div");
    body.className = "msg-text";
    body.textContent = text;
    wrapper.append(pills, body);
  } else {
    wrapper.textContent = text;
  }
  log.appendChild(wrapper);
  log.scrollTop = log.scrollHeight;
  return wrapper;
}

async function sendChatMessage(message) {
  const text = message.trim();
  if (!text) return;
  $("chat-input").value = "";
  $("btn-send").disabled = true;

  appendChatBubble("user", text);
  const assistantEl = appendChatBubble("assistant", "Thinking...");
  const pillsEl = assistantEl.querySelector(".tool-pills");
  const textEl = assistantEl.querySelector(".msg-text");
  let streamedText = "";

  try {
    const res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${state.token}`,
      },
      body: JSON.stringify({
        message: text,
        ...(state.sessionId ? { session_id: state.sessionId } : {}),
      }),
    });

    if (!res.ok || !res.body) {
      textEl.textContent = `Request failed (HTTP ${res.status}). Check your LLM API key in .env.`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const handleFrame = (frame) => {
      const lines = frame.split("\n");
      let dataLine = "";
      for (const line of lines) {
        if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (!dataLine) return;
      const evt = JSON.parse(dataLine);

      if (evt.type === "meta") {
        state.sessionId = evt.session_id;
      } else if (evt.type === "tool_start") {
        const pill = document.createElement("span");
        pill.className = "tool-pill";
        pill.dataset.tool = evt.tool;
        pill.textContent = `⚙ ${evt.tool}...`;
        pillsEl.appendChild(pill);
      } else if (evt.type === "tool_result") {
        const pill = [...pillsEl.querySelectorAll(".tool-pill")]
          .reverse()
          .find((el) => el.dataset.tool === evt.tool);
        if (pill) {
          pill.classList.add(evt.ok ? "ok" : "fail");
          pill.textContent = `${evt.ok ? "✓" : "✕"} ${evt.tool} (${evt.duration_ms}ms)`;
        }
      } else if (evt.type === "confirmation_required") {
        state.pendingConfirmation = evt;
        renderConfirmationBanner();
      } else if (evt.type === "order_placed") {
        state.pendingConfirmation = null;
        renderConfirmationBanner();
        subscribeOrderStream(evt.order.id);
      } else if (evt.type === "delta") {
        streamedText += evt.text;
        textEl.innerHTML = renderMarkdown(streamedText);
        $("chat-log").scrollTop = $("chat-log").scrollHeight;
      } else if (evt.type === "done") {
        state.sessionId = evt.session_id;
        state.pendingConfirmation = evt.pending_confirmation || null;
        if (!streamedText && evt.reply) textEl.innerHTML = renderMarkdown(evt.reply);
        renderConfirmationBanner();
      } else if (evt.type === "error") {
        textEl.textContent = `Agent error: ${evt.message}`;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() || "";
      for (const frame of frames) {
        if (frame.trim()) handleFrame(frame);
      }
    }
    if (buffer.trim()) handleFrame(buffer);
  } catch (err) {
    textEl.textContent = `Connection error: ${err.message}`;
  } finally {
    $("btn-send").disabled = false;
    await Promise.all([refreshCart(), refreshOrders(), refreshAudit()]);
  }
}

async function refreshCart() {
  const { data } = await api("/api/cart");
  if (!data.ok) return;
  const { cart, safety } = data;

  $("safety-badges").innerHTML = [
    `<span class="badge ${safety.allergen_clear ? "badge-ok" : "badge-danger"}">${safety.allergen_clear ? "✓" : "✕"} Allergens</span>`,
    `<span class="badge ${safety.diet_ok ? "badge-ok" : "badge-danger"}">${safety.diet_ok ? "✓" : "✕"} Diet</span>`,
    `<span class="badge ${safety.within_budget ? "badge-ok" : "badge-warn"}">${safety.within_budget ? "✓" : "!"} Budget</span>`,
    safety.high_value ? `<span class="badge badge-warn">2-Step Gate &gt; ₹2000</span>` : "",
    safety.flagged_sources?.length ? `<span class="badge badge-danger">Untrusted Text Withheld</span>` : "",
  ].join("");

  const body = $("cart-body");
  if (!cart.items || cart.items.length === 0) {
    if (state.pendingConfirmation) {
      state.pendingConfirmation = null;
      renderConfirmationBanner();
    }
    body.innerHTML = `<p class="muted">Your cart is empty. Ask Genie to search dishes in ${esc(state.user?.city)}.</p>`;
    return;
  }

  const itemsHtml = cart.items.map((item) => `
    <div class="cart-item">
      <div>
        <div><strong>${esc(item.name)}</strong></div>
        <div class="muted">₹${esc(item.unit_price)} × ${esc(item.quantity)} = ₹${esc(item.line_total)}</div>
      </div>
      <div class="row-gap">
        <button class="btn btn-secondary btn-sm" data-qty-delta="-1" data-rest="${esc(item.restaurant_id)}" data-dish="${esc(item.dish_id)}" data-cur="${item.quantity}">-</button>
        <button class="btn btn-secondary btn-sm" data-qty-delta="1" data-rest="${esc(item.restaurant_id)}" data-dish="${esc(item.dish_id)}" data-cur="${item.quantity}">+</button>
      </div>
    </div>
  `).join("");

  body.innerHTML = `
    <div class="muted">From <strong>${esc(cart.restaurant_name || cart.restaurant_id)}</strong> · ETA ~${esc(cart.estimated_eta_minutes)} min</div>
    ${itemsHtml}
    <div class="totals-box">
      <div class="totals-row"><span>Subtotal</span><span>₹${esc(cart.subtotal)}</span></div>
      <div class="totals-row"><span>Delivery</span><span>₹${esc(cart.delivery_fee)}</span></div>
      <div class="totals-row"><span>Taxes</span><span>₹${esc(cart.taxes)}</span></div>
      <div class="totals-row total"><span>Total</span><span>₹${esc(cart.total)}</span></div>
    </div>
  `;

  body.querySelectorAll("[data-qty-delta]").forEach((btn) => {
    btn.onclick = async () => {
      const nextQty = Math.max(0, Number(btn.dataset.cur) + Number(btn.dataset.qtyDelta));
      await api("/api/cart", {
        method: "POST",
        body: JSON.stringify({
          restaurant_id: btn.dataset.rest,
          dish_id: btn.dataset.dish,
          quantity: nextQty,
        }),
      });
      if (state.pendingConfirmation) {
        state.pendingConfirmation = null;
        renderConfirmationBanner();
      }
      await refreshCart();
    };
  });
}

function renderOrdersList(orders) {
  const body = $("orders-body");
  if (!orders || orders.length === 0) {
    body.innerHTML = `<p class="muted">No orders yet.</p>`;
    return;
  }

  body.innerHTML = orders.slice(0, 4).map((o) => {
    const idx = ORDER_STEPS.indexOf(o.status);
    const isCancelled = o.status === "CANCELLED";
    const canCancel = o.status === "PLACED" || o.status === "ACCEPTED";
    const stepsHtml = ORDER_STEPS.map((_, i) =>
      `<div class="step ${isCancelled ? "cancelled" : i <= idx ? "done" : ""}"></div>`,
    ).join("");

    return `
      <div class="order-card" data-order-id="${esc(o.id)}">
        <div class="totals-row">
          <strong>${esc(o.id)}</strong>
          <span class="badge ${isCancelled ? "badge-danger" : o.status === "DELIVERED" ? "badge-ok" : "badge-warn"}">${esc(o.status)}</span>
        </div>
        <div class="muted">${esc(o.restaurant_name)} · ₹${esc(o.total)} · ETA ${esc(o.estimated_eta_minutes)}m</div>
        <div class="stepper">${stepsHtml}</div>
        <div class="row-gap">
          <button class="btn btn-ghost btn-sm" data-track-order="${esc(o.id)}" type="button">Live Track</button>
          ${canCancel ? `<button class="btn btn-danger btn-sm" data-cancel-order="${esc(o.id)}" type="button">Cancel</button>` : ""}
        </div>
      </div>
    `;
  }).join("");

  body.querySelectorAll("[data-track-order]").forEach((btn) => {
    btn.onclick = () => subscribeOrderStream(btn.dataset.trackOrder);
  });
  body.querySelectorAll("[data-cancel-order]").forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/orders/${encodeURIComponent(btn.dataset.cancelOrder)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: "Cancelled from Web UI" }),
      });
      await refreshOrders();
    };
  });
}

async function refreshOrders() {
  const { data } = await api("/api/orders");
  if (!data.ok) return;
  renderOrdersList(data.recent_orders || []);
}

function subscribeOrderStream(orderId) {
  if (state.activeOrderStream) {
    state.activeOrderStream.close();
    state.activeOrderStream = null;
  }
  state.activeOrderId = orderId;
  const indicator = $("sse-indicator");
  indicator.className = "badge badge-ok";
  indicator.textContent = `SSE · ${orderId}`;

  const url = `/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(state.token)}`;
  const es = new EventSource(url);
  state.activeOrderStream = es;

  es.onmessage = async (event) => {
    const payload = JSON.parse(event.data);
    await refreshOrders();
    if (payload.status === "DELIVERED" || payload.status === "CANCELLED") {
      es.close();
      indicator.className = "badge badge-neutral";
      indicator.textContent = payload.status;
    }
  };
  es.onerror = () => {
    indicator.className = "badge badge-warn";
    indicator.textContent = "Reconnecting...";
  };
}

async function refreshAudit() {
  const { data } = await api("/api/audit?limit=15");
  if (!data.ok) return;
  const body = $("audit-body");
  if (!data.logs?.length) {
    body.innerHTML = `<p class="muted">No audit events recorded yet.</p>`;
    return;
  }
  body.innerHTML = data.logs.map((l) => `
    <div class="audit-row">
      <span>${esc(l.tool_name || l.action)}</span>
      <span class="badge ${l.ok ? "badge-ok" : "badge-danger"}">${esc(l.ok ? "OK" : l.error_code || "BLOCKED")}</span>
    </div>
  `).join("");
}

async function enterApp() {
  $("auth-view").classList.add("hidden");
  $("app-view").classList.remove("hidden");
  renderProfileHeader();
  if ($("chat-log").children.length === 0) {
    appendChatBubble(
      "assistant",
      `Welcome, ${state.user.name}! I'm scoped to ${state.user.city} (${state.user.diet} diet${
        state.user.allergens?.length ? `, blocking ${state.user.allergens.join(", ")}` : ""
      }). What would you like to eat today?`,
    );
  }
  await Promise.all([refreshCart(), refreshOrders(), refreshAudit()]);
}

function wireEvents() {
  document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll("[data-auth-tab]").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.authTab;
      $("form-demo").classList.toggle("hidden", target !== "demo");
      $("form-login").classList.toggle("hidden", target !== "login");
      $("form-register").classList.toggle("hidden", target !== "register");
      showAuthError("");
    };
  });

  $("form-demo").onsubmit = async (e) => {
    e.preventDefault();
    showAuthError("");
    const allergens = [...document.querySelectorAll('input[name="allergen"]:checked')].map((el) => el.value);
    const budgetRaw = $("demo-budget").value.trim();
    const { data } = await api("/api/eval/token", {
      method: "POST",
      body: JSON.stringify({
        city: $("demo-city").value,
        diet: $("demo-diet").value,
        allergens,
        budget: budgetRaw ? Number(budgetRaw) : null,
      }),
    });
    if (!data.ok) return showAuthError(data.error?.message || "Failed to start demo session.");
    saveSession(data.token, data.user);
    await enterApp();
  };

  $("form-login").onsubmit = async (e) => {
    e.preventDefault();
    showAuthError("");
    const { data } = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("login-email").value,
        password: $("login-password").value,
      }),
    });
    if (!data.ok) return showAuthError(data.error?.message || "Invalid login.");
    saveSession(data.token, data.user);
    await enterApp();
  };

  $("form-register").onsubmit = async (e) => {
    e.preventDefault();
    showAuthError("");
    const { data } = await api("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: $("reg-name").value,
        city: $("reg-city").value,
        email: $("reg-email").value,
        password: $("reg-password").value,
        diet: $("reg-diet").value,
      }),
    });
    if (!data.ok) return showAuthError(data.error?.message || "Registration failed.");
    saveSession(data.token, data.user);
    await enterApp();
  };

  $("chat-form").onsubmit = (e) => {
    e.preventDefault();
    void sendChatMessage($("chat-input").value);
  };

  document.querySelectorAll("[data-prompt]").forEach((btn) => {
    btn.onclick = () => sendChatMessage(btn.dataset.prompt);
  });

  $("btn-preview-cart").onclick = () => sendChatMessage("Preview my cart please");
  $("btn-clear-cart").onclick = async () => {
    await api("/api/cart", { method: "DELETE" });
    state.pendingConfirmation = null;
    renderConfirmationBanner();
    await refreshCart();
  };
  $("btn-new-chat").onclick = async () => {
    if (state.sessionId) await api(`/api/chat/session/${encodeURIComponent(state.sessionId)}`, { method: "DELETE" });
    state.sessionId = null;
    state.pendingConfirmation = null;
    renderConfirmationBanner();
    $("chat-log").innerHTML = "";
    appendChatBubble("assistant", `Started a fresh chat for ${state.user.city}. What are you craving?`);
  };
  $("btn-refresh-audit").onclick = () => refreshAudit();
  $("btn-logout").onclick = () => {
    clearSession();
    $("user-pill").classList.add("hidden");
    $("app-view").classList.add("hidden");
    $("auth-view").classList.remove("hidden");
    $("chat-log").innerHTML = "";
  };
}

async function boot() {
  wireEvents();
  await loadCities();
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      state.token = parsed.token;
      const { data } = await api("/api/profile");
      if (data.ok && data.user) {
        saveSession(parsed.token, data.user);
        await enterApp();
        return;
      }
    } catch {
      // fall through to auth screen
    }
    clearSession();
  }
}

window.__twiggyRefreshCart = refreshCart;
void boot();
