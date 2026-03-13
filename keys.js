// Keys page — reads order from localStorage (no server needed)

const subtitleEl = document.getElementById("keysSubtitle");
const loadingEl = document.getElementById("keysLoading");
const errorEl = document.getElementById("keysError");
const contentEl = document.getElementById("keysContent");
const keysListEl = document.getElementById("keysList");
const keysTotalEl = document.getElementById("keysTotal");
const keysCurrencyEl = document.getElementById("keysCurrency");
const historySectionEl = document.getElementById("keysHistory");
const historyListEl = document.getElementById("keysHistoryList");
const historyEmptyEl = document.getElementById("keysHistoryEmpty");

const KEY_HISTORY_STORAGE = "ghostcheats-key-history";

function formatMoney(amount) {
  return "$" + Number(amount || 0).toFixed(2);
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showError(message) {
  loadingEl.hidden = true;
  contentEl.hidden = true;
  errorEl.hidden = false;
  errorEl.textContent = message;
  subtitleEl.textContent = "We could not load keys for this session.";
}

function renderKeys(data) {
  const keys = Array.isArray(data.product_keys) ? data.product_keys : [];

  if (!keys.length) {
    showError("No product keys were found for this order.");
    return;
  }

  keysTotalEl.textContent = formatMoney(data.amount_total);
  keysCurrencyEl.textContent = String(data.currency || "usd").toUpperCase();
  subtitleEl.textContent = `Payment confirmed. ${keys.length} key${keys.length === 1 ? "" : "s"} ready to use.`;

  keysListEl.innerHTML = keys
    .map(
      (entry) => `
      <div class="key-item">
        <div>
          <p class="key-product">${escapeHtml(entry.product)}</p>
          <code class="key-value">${escapeHtml(entry.key)}</code>
        </div>
        <button type="button" class="copy-key-btn" data-key="${escapeHtml(entry.key)}">Copy Key</button>
      </div>
    `
    )
    .join("");

  loadingEl.hidden = true;
  errorEl.hidden = true;
  contentEl.hidden = false;
}

function renderHistory() {
  if (!historySectionEl) return;
  try {
    const raw = localStorage.getItem(KEY_HISTORY_STORAGE);
    const history = raw ? JSON.parse(raw) : [];
    const entries = Array.isArray(history) ? history : [];

    if (entries.length === 0) {
      historyEmptyEl.hidden = false;
      historyListEl.innerHTML = "";
      return;
    }

    historyEmptyEl.hidden = true;
    historyListEl.innerHTML = entries
      .map(
        (entry) => `
        <div class="key-item">
          <div>
            <p class="key-product">${escapeHtml(entry.product)}</p>
            <code class="key-value">${escapeHtml(entry.key)}</code>
            <small class="key-meta">${new Date(entry.created_at || Date.now()).toLocaleString()}</small>
          </div>
          <button type="button" class="copy-key-btn" data-key="${escapeHtml(entry.key)}">Copy Key</button>
        </div>
      `
      )
      .join("");
  } catch (err) {
    console.error("Failed to load key history", err);
    historyEmptyEl.hidden = false;
    historyEmptyEl.textContent = "Could not load key history.";
  }
}

function loadKeys() {
  try {
    const raw = localStorage.getItem("ghostcheats-last-order");
    if (!raw) {
      showError("No order found. Complete a purchase first to view your keys.");
      return;
    }

    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.product_keys) || data.product_keys.length === 0) {
      showError("No keys found in your last order.");
      return;
    }

    renderKeys(data);
    renderHistory();
  } catch (err) {
    showError("Could not load keys: " + (err.message || "Unknown error"));
  }
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest(".copy-key-btn");
  if (!button) return;

  const key = button.dataset.key;
  if (!key) return;

  try {
    await navigator.clipboard.writeText(key);
    const originalText = button.textContent;
    button.textContent = "Copied";
    button.classList.add("copied");
    setTimeout(() => {
      button.textContent = originalText;
      button.classList.remove("copied");
    }, 1200);
  } catch (_) {
    button.textContent = "Copy failed";
  }
});

loadKeys();
