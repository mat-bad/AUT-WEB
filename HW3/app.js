(function () {
  "use strict";

  const DEFAULT_API_BASE_URL = "http://localhost:4010";
  const MAX_URLS = 20;

  const STORAGE_KEYS = {
    token: "httpMonitor.token",
    username: "httpMonitor.username",
    apiBaseUrl: "httpMonitor.apiBaseUrl",
  };

  const STATUS_LABELS = {
    pending: "در انتظار",
    up: "در دسترس",
    down: "قطع",
  };

  const state = {
    token: localStorage.getItem(STORAGE_KEYS.token) || null,
    username: localStorage.getItem(STORAGE_KEYS.username) || "",
    apiBaseUrl: DEFAULT_API_BASE_URL,
    urls: [],
    selectedUrlId: null,
    editingUrlId: null,
    statsRequestId: 0,
    alertsRequestId: 0,
  };

  class ApiError extends Error {
    constructor(message, options) {
      super(message);
      const opts = options || {};
      this.name = "ApiError";
      this.status = opts.status || 0;
      this.code = opts.code || "";
      this.serverMessage = opts.serverMessage || "";
      this.network = Boolean(opts.network);
      this.handled = Boolean(opts.handled);
    }
  }

  // ------------------------------ DOM references ------------------------------

  const dom = {
    apiBaseDisplay: document.getElementById("api-base-display"),
    userBadge: document.getElementById("user-badge"),
    logoutButton: document.getElementById("logout-button"),

    authView: document.getElementById("auth-view"),
    authFeedback: document.getElementById("auth-feedback"),

    loginForm: document.getElementById("login-form"),
    loginUsername: document.getElementById("login-username"),
    loginPassword: document.getElementById("login-password"),
    loginSubmit: document.getElementById("login-submit"),

    registerForm: document.getElementById("register-form"),
    registerUsername: document.getElementById("register-username"),
    registerPassword: document.getElementById("register-password"),
    registerSubmit: document.getElementById("register-submit"),
    registerResult: document.getElementById("register-result"),

    dashboardView: document.getElementById("dashboard-view"),
    urlsPanel: document.getElementById("urls-panel"),
    urlsSummary: document.getElementById("urls-summary"),
    refreshUrlsButton: document.getElementById("refresh-urls-button"),
    createUrlForm: document.getElementById("create-url-form"),
    createUrl: document.getElementById("create-url"),
    createInterval: document.getElementById("create-interval"),
    createThreshold: document.getElementById("create-threshold"),
    createUrlSubmit: document.getElementById("create-url-submit"),
    urlsResult: document.getElementById("urls-result"),
    urlsList: document.getElementById("urls-list"),

    monitorPanel: document.getElementById("monitor-panel"),
    selectedUrlSelect: document.getElementById("selected-url-select"),
    refreshAlertsButton: document.getElementById("refresh-alerts-button"),
    statsForm: document.getElementById("stats-form"),
    statsDate: document.getElementById("stats-date"),
    statsSubmit: document.getElementById("stats-submit"),
    statsError: document.getElementById("stats-error"),
    statsOutput: document.getElementById("stats-output"),
    alertsOutput: document.getElementById("alerts-output"),

    serverForm: document.getElementById("server-form"),
    apiBaseInput: document.getElementById("api-base-input"),
    resetServerButton: document.getElementById("reset-server-button"),
    serverFeedback: document.getElementById("server-feedback"),

    editDialog: document.getElementById("edit-dialog"),
    editUrlForm: document.getElementById("edit-url-form"),
    editUrlText: document.getElementById("edit-url-text"),
    editInterval: document.getElementById("edit-interval"),
    editThreshold: document.getElementById("edit-threshold"),
    editSaveButton: document.getElementById("edit-save-button"),
    editCancelButton: document.getElementById("edit-cancel-button"),
  };

  // ------------------------------ Helpers ------------------------------

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function toPersianDigits(value) {
    return String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
  }

  function normalizeBaseUrl(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim().replace(/\/+$/, "");
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      return trimmed;
    } catch (_error) {
      return null;
    }
  }

  function configureInitialApiBaseUrl() {
    const configured =
      (window.HTTP_MONITOR_CONFIG && window.HTTP_MONITOR_CONFIG.apiBaseUrl) || DEFAULT_API_BASE_URL;
    const params = new URLSearchParams(window.location.search);
    const fromQuery = normalizeBaseUrl(params.get("api"));
    const fromStorage = normalizeBaseUrl(localStorage.getItem(STORAGE_KEYS.apiBaseUrl));

    if (fromQuery) {
      state.apiBaseUrl = fromQuery;
    } else if (fromStorage) {
      state.apiBaseUrl = fromStorage;
    } else {
      state.apiBaseUrl = normalizeBaseUrl(configured) || DEFAULT_API_BASE_URL;
    }
    updateApiBaseDisplay();
  }

  function updateApiBaseDisplay() {
    dom.apiBaseDisplay.textContent = `API: ${state.apiBaseUrl}`;
    dom.apiBaseDisplay.title = `آدرس پایهٔ سرور: ${state.apiBaseUrl}`;
    dom.apiBaseInput.value = state.apiBaseUrl;
  }

  function removeApiQueryParam() {
    try {
      const pageUrl = new URL(window.location.href);
      if (pageUrl.searchParams.has("api")) {
        pageUrl.searchParams.delete("api");
        window.history.replaceState({}, "", pageUrl.toString());
      }
    } catch (_error) {
      // History API may be unavailable in some embedded contexts; ignore.
    }
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  const dateTimeFormatter = new Intl.DateTimeFormat("fa-IR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });

  function formatDateTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return `${dateTimeFormatter.format(date)} UTC`;
  }

  function todayUtcDateString() {
    const now = new Date();
    const month = String(now.getUTCMonth() + 1).padStart(2, "0");
    const day = String(now.getUTCDate()).padStart(2, "0");
    return `${now.getUTCFullYear()}-${month}-${day}`;
  }

  function isValidDateString(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return false;
    return date.toISOString().slice(0, 10) === value;
  }

  function setButtonLoading(button, isLoading, loadingText) {
    if (!button) return;
    if (isLoading) {
      if (!button.dataset.originalText) {
        button.dataset.originalText = button.textContent;
      }
      button.disabled = true;
      if (loadingText) button.textContent = loadingText;
    } else {
      button.disabled = false;
      if (button.dataset.originalText) {
        button.textContent = button.dataset.originalText;
        delete button.dataset.originalText;
      }
    }
  }

  // ------------------------------ Notices & form errors ------------------------------

  function showAuthFeedback(message, tone) {
    dom.authFeedback.textContent = message;
    dom.authFeedback.className = `notice notice-${tone || "success"}`;
    dom.authFeedback.hidden = false;
  }

  function hideAuthFeedback() {
    dom.authFeedback.textContent = "";
    dom.authFeedback.hidden = true;
  }

  function showTextError(element, message) {
    element.textContent = message;
    element.hidden = false;
  }

  function clearTextError(element) {
    element.textContent = "";
    element.hidden = true;
  }

  function setFieldError(input, message) {
    input.setAttribute("aria-invalid", "true");
    const field = input.closest(".field");
    const errorElement = field ? field.querySelector(".field-error") : null;
    if (errorElement) {
      errorElement.textContent = message;
      if (!errorElement.id) {
        if (!input.id) input.id = `field-${Math.random().toString(36).slice(2, 8)}`;
        errorElement.id = `${input.id}-error`;
      }
      input.setAttribute("aria-describedby", errorElement.id);
    }
  }

  function clearFormErrors(form) {
    form.querySelectorAll('[aria-invalid="true"]').forEach((element) => {
      element.removeAttribute("aria-invalid");
    });
    form.querySelectorAll(".field-error").forEach((element) => {
      element.textContent = "";
    });
    const errorBox = form.querySelector(".form-error");
    if (errorBox) {
      errorBox.textContent = "";
      errorBox.hidden = true;
    }
  }

  function setFormError(form, message) {
    const errorBox = form.querySelector(".form-error");
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  // ------------------------------ Validation ------------------------------

  function readUsername(value) {
    const username = value.trim();
    if (!username) return { error: "نام کاربری را وارد کنید." };
    if (username.length < 3 || username.length > 32) {
      return { error: "نام کاربری باید بین ۳ تا ۳۲ کاراکتر باشد." };
    }
    if (!/^[A-Za-z0-9_]+$/.test(username)) {
      return { error: "نام کاربری فقط می‌تواند شامل حروف انگلیسی، رقم و زیرخط (_) باشد." };
    }
    return { value: username };
  }

  function readPassword(value) {
    if (!value) return { error: "گذرواژه را وارد کنید." };
    if (value.length < 8 || value.length > 64) {
      return { error: "گذرواژه باید بین ۸ تا ۶۴ کاراکتر باشد." };
    }
    return { value };
  }

  function readUrl(value) {
    const url = value.trim();
    if (!url) return { error: "آدرس اینترنتی را وارد کنید." };
    if (url.length > 2048) return { error: "آدرس اینترنتی حداکثر می‌تواند ۲۰۴۸ کاراکتر باشد." };
    if (!/^https?:\/\//.test(url)) {
      return { error: "آدرس اینترنتی باید با http:// یا https:// شروع شود." };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { error: "آدرس اینترنتی معتبر نیست." };
      }
    } catch (_error) {
      return { error: "آدرس اینترنتی معتبر نیست." };
    }
    return { value: url };
  }

  function readInteger(value, label, min, max) {
    const trimmed = String(value).trim();
    if (!trimmed) return { error: `${label} را وارد کنید.` };
    if (!/^\d+$/.test(trimmed)) return { error: `${label} باید یک عدد صحیح باشد.` };
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      return {
        error: `${label} باید عدد صحیح بین ${toPersianDigits(min)} و ${toPersianDigits(max)} باشد.`,
      };
    }
    return { value: parsed };
  }

  // ------------------------------ API client ------------------------------

  function clearSession() {
    state.token = null;
    state.username = "";
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.removeItem(STORAGE_KEYS.username);
  }

  function saveSession(token, username) {
    state.token = token;
    state.username = username;
    localStorage.setItem(STORAGE_KEYS.token, token);
    localStorage.setItem(STORAGE_KEYS.username, username);
  }

  function handleUnauthorized() {
    const previousUsername = state.username;
    clearSession();
    showAuthView("نشست شما منقضی شده است. لطفاً دوباره وارد شوید.", "warning");
    if (previousUsername) dom.loginUsername.value = previousUsername;
  }

  async function apiRequest(path, options) {
    const opts = options || {};
    const method = opts.method || "GET";
    const auth = opts.auth !== false;
    const headers = { Accept: "application/json" };

    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (auth && state.token) headers.Authorization = `Bearer ${state.token}`;

    const fetchOptions = { method, headers };
    if (opts.body !== undefined) fetchOptions.body = JSON.stringify(opts.body);

    let response;
    try {
      response = await fetch(`${state.apiBaseUrl}${path}`, fetchOptions);
    } catch (_error) {
      throw new ApiError("network", { network: true });
    }

    let data = null;
    const rawBody = await response.text();
    if (rawBody) {
      try {
        data = JSON.parse(rawBody);
      } catch (_error) {
        data = rawBody;
      }
    }

    if (!response.ok) {
      const bodyObject = data && typeof data === "object" ? data : {};
      const code = typeof bodyObject.code === "string" ? bodyObject.code : "";
      const serverMessage = typeof bodyObject.message === "string" ? bodyObject.message : "";

      if (response.status === 401 && auth) {
        handleUnauthorized();
        throw new ApiError("unauthorized", {
          status: 401,
          code,
          serverMessage,
          handled: true,
        });
      }

      throw new ApiError(serverMessage || `HTTP ${response.status}`, {
        status: response.status,
        code,
        serverMessage,
      });
    }

    return data;
  }

  function userFriendlyError(error, context) {
    if (error && error.network) {
      return "ارتباط با سرور برقرار نشد. مطمئن شوید سرور شبیه‌سازی‌شده در حال اجرا است و آدرس سرور درست است.";
    }

    const status = error && error.status ? error.status : 0;
    const code = error && error.code ? error.code : "";

    switch (code) {
      case "conflict":
        return "این نام کاربری قبلاً ثبت شده است. نام کاربری دیگری انتخاب کنید.";
      case "url_limit_reached":
        return "به سقف ۲۰ آدرس مجاز برای هر کاربر رسیده‌اید؛ امکان ثبت آدرس جدید وجود ندارد.";
      case "not_found":
        return "آدرس مورد نظر پیدا نشد یا به حساب شما تعلق ندارد.";
      case "unauthorized":
        return context === "login"
          ? "نام کاربری یا گذرواژه نادرست است."
          : "احراز هویت ناموفق بود. لطفاً دوباره وارد شوید.";
      case "invalid_request":
        return "درخواست نامعتبر است. مقادیر واردشده را بررسی کنید.";
      case "unsupported_media_type":
        return "نوع محتوای درخواست پشتیبانی نمی‌شود.";
      case "internal_error":
        return "خطای غیرمنتظره‌ای در سرور رخ داد. لطفاً دوباره تلاش کنید.";
      default:
        break;
    }

    if (status === 401) {
      return context === "login"
        ? "نام کاربری یا گذرواژه نادرست است."
        : "احراز هویت ناموفق بود. لطفاً دوباره وارد شوید.";
    }
    if (status === 404) return "مورد درخواستی پیدا نشد.";
    if (status === 409) return "درخواست با وضعیت فعلی سرور تداخل دارد.";
    if (status === 400) return "درخواست نامعتبر است. مقادیر واردشده را بررسی کنید.";
    if (status >= 500) return "خطای غیرمنتظره‌ای در سرور رخ داد. لطفاً دوباره تلاش کنید.";
    if (error && error.serverMessage) return error.serverMessage;
    return "خطای ناشناخته‌ای رخ داد. لطفاً دوباره تلاش کنید.";
  }

  // ------------------------------ Views ------------------------------

  function resetDashboardState() {
    state.urls = [];
    state.selectedUrlId = null;
    state.editingUrlId = null;
    state.statsRequestId += 1;
    state.alertsRequestId += 1;

    dom.urlsList.replaceChildren();
    dom.urlsSummary.textContent = "";
    dom.urlsResult.replaceChildren();
    dom.urlsResult.hidden = true;
    dom.selectedUrlSelect.replaceChildren();
    dom.statsOutput.replaceChildren();
    dom.alertsOutput.replaceChildren();
    clearTextError(dom.statsError);
    dom.createUrlForm.reset();
    clearFormErrors(dom.createUrlForm);
  }

  function showAuthView(message, tone) {
    dom.dashboardView.hidden = true;
    dom.authView.hidden = false;
    dom.logoutButton.hidden = true;
    dom.userBadge.hidden = true;

    if (dom.editDialog.open) dom.editDialog.close();
    resetDashboardState();
    clearFormErrors(dom.loginForm);
    clearFormErrors(dom.registerForm);

    if (message) {
      showAuthFeedback(message, tone);
    } else {
      hideAuthFeedback();
    }
  }

  function showDashboard() {
    dom.authView.hidden = true;
    dom.dashboardView.hidden = false;
    dom.logoutButton.hidden = false;

    if (state.username) {
      dom.userBadge.textContent = state.username;
      dom.userBadge.hidden = false;
    } else {
      dom.userBadge.hidden = true;
    }

    hideAuthFeedback();
    clearTextError(dom.statsError);
    resetStats("برای دریافت آمار، تاریخ مورد نظر را انتخاب و دکمهٔ «دریافت آمار» را بزنید.");
    renderAlertsEmpty("در حال آماده‌سازی فهرست هشدارها...");
  }

  // ------------------------------ Auth handlers ------------------------------

  async function handleLoginSubmit(event) {
    event.preventDefault();
    clearFormErrors(dom.loginForm);

    const username = readUsername(dom.loginUsername.value);
    const password = readPassword(dom.loginPassword.value);
    let isValid = true;

    if (username.error) {
      setFieldError(dom.loginUsername, username.error);
      isValid = false;
    }
    if (password.error) {
      setFieldError(dom.loginPassword, password.error);
      isValid = false;
    }
    if (!isValid) return;

    setButtonLoading(dom.loginSubmit, true, "در حال ورود...");
    try {
      const data = await apiRequest("/login", {
        method: "POST",
        auth: false,
        body: { username: username.value, password: password.value },
      });

      if (!data || typeof data.access_token !== "string" || !data.access_token) {
        throw new ApiError("پاسخ سرور توکن معتبری برنگرداند.");
      }

      saveSession(data.access_token, username.value);
      dom.loginForm.reset();
      clearFormErrors(dom.loginForm);
      hideAuthFeedback();
      showDashboard();
      await loadUrls();
    } catch (error) {
      if (!error.handled) setFormError(dom.loginForm, userFriendlyError(error, "login"));
    } finally {
      setButtonLoading(dom.loginSubmit, false);
    }
  }

  async function handleRegisterSubmit(event) {
    event.preventDefault();
    clearFormErrors(dom.registerForm);
    dom.registerResult.replaceChildren();
    dom.registerResult.hidden = true;

    const username = readUsername(dom.registerUsername.value);
    const password = readPassword(dom.registerPassword.value);
    let isValid = true;

    if (username.error) {
      setFieldError(dom.registerUsername, username.error);
      isValid = false;
    }
    if (password.error) {
      setFieldError(dom.registerPassword, password.error);
      isValid = false;
    }
    if (!isValid) return;

    setButtonLoading(dom.registerSubmit, true, "در حال ثبت‌نام...");
    try {
      const data = await apiRequest("/users", {
        method: "POST",
        auth: false,
        body: { username: username.value, password: password.value },
      });

      const created = data && typeof data === "object" ? data : {};
      renderRegisterResult(created);
      dom.registerForm.reset();
      clearFormErrors(dom.registerForm);
      dom.loginUsername.value = username.value;
      dom.loginPassword.focus();
    } catch (error) {
      if (!error.handled) setFormError(dom.registerForm, userFriendlyError(error));
    } finally {
      setButtonLoading(dom.registerSubmit, false);
    }
  }

  function renderRegisterResult(created) {
    dom.registerResult.replaceChildren();
    dom.registerResult.hidden = false;
    dom.registerResult.appendChild(createElement("p", "result-title", "ثبت‌نام با موفقیت انجام شد"));
    const username = created.username !== undefined ? created.username : "—";
    const id = created.id !== undefined ? created.id : "—";
    dom.registerResult.appendChild(
      createElement(
        "p",
        null,
        `کاربر «${username}» با شناسهٔ ${id} ساخته شد. اکنون می‌توانید از فرم ورود استفاده کنید.`
      )
    );
  }

  function handleLogout() {
    clearSession();
    showAuthView("از حساب کاربری خارج شدید.", "success");
  }

  // ------------------------------ URLs ------------------------------

  function statusLabel(status) {
    return STATUS_LABELS[status] || String(status || "نامشخص");
  }

  function metaItem(label, value, extraClass) {
    const item = createElement("div", "meta-item");
    item.appendChild(createElement("dt", null, label));
    item.appendChild(createElement("dd", extraClass || null, value));
    return item;
  }

  function renderUrlCard(item) {
    const card = createElement("article", "url-card");

    const header = createElement("div", "url-card-header");
    header.appendChild(createElement("h3", "url-address", item.url));
    header.appendChild(createElement("span", `badge status-${item.status}`, statusLabel(item.status)));
    card.appendChild(header);

    const meta = createElement("dl", "meta-grid");
    meta.appendChild(metaItem("بازهٔ پایش", `${item.interval_seconds} ثانیه`));
    meta.appendChild(metaItem("آستانهٔ خطا", String(item.failure_threshold)));
    meta.appendChild(
      metaItem(
        "آخرین بررسی",
        item.last_checked_at ? formatDateTime(item.last_checked_at) : "هنوز بررسی نشده",
        item.last_checked_at ? null : "muted"
      )
    );
    meta.appendChild(
      metaItem(
        "کد وضعیت آخرین بررسی",
        item.last_status_code === null || item.last_status_code === undefined
          ? "—"
          : String(item.last_status_code)
      )
    );
    meta.appendChild(metaItem("خطاهای متوالی", String(item.consecutive_failures)));
    meta.appendChild(metaItem("زمان ثبت", formatDateTime(item.created_at), "muted"));
    card.appendChild(meta);

    const actions = createElement("div", "card-actions");
    const editButton = createElement("button", "btn btn-small btn-secondary", "ویرایش تنظیمات");
    editButton.type = "button";
    editButton.dataset.action = "edit";
    editButton.dataset.id = String(item.id);

    const monitorButton = createElement("button", "btn btn-small", "آمار و هشدارها");
    monitorButton.type = "button";
    monitorButton.dataset.action = "monitor";
    monitorButton.dataset.id = String(item.id);

    actions.appendChild(editButton);
    actions.appendChild(monitorButton);
    card.appendChild(actions);
    return card;
  }

  function renderUrls() {
    dom.urlsList.replaceChildren();

    if (!state.urls.length) {
      const empty = createElement("div", "state-box");
      empty.appendChild(
        createElement("p", null, "هنوز هیچ آدرسی ثبت نکرده‌اید. با فرم بالا اولین آدرس خود را اضافه کنید.")
      );
      dom.urlsList.appendChild(empty);
      return;
    }

    state.urls.forEach((item) => {
      dom.urlsList.appendChild(renderUrlCard(item));
    });
  }

  function updateUrlsSummary() {
    if (!state.urls.length) {
      dom.urlsSummary.textContent = "فهرست آدرس‌ها خالی است.";
      return;
    }
    dom.urlsSummary.textContent = `${toPersianDigits(state.urls.length)} آدرس ثبت‌شده (حداکثر ${toPersianDigits(
      MAX_URLS
    )} آدرس برای هر کاربر)`;
  }

  function renderUrlsState(kind, message) {
    dom.urlsList.replaceChildren();
    const box = createElement("div", `state-box state-${kind}`);
    box.appendChild(createElement("p", null, message));
    if (kind === "error") {
      const retryButton = createElement("button", "btn btn-small btn-secondary", "تلاش دوباره");
      retryButton.type = "button";
      retryButton.addEventListener("click", () => loadUrls());
      box.appendChild(retryButton);
    }
    dom.urlsList.appendChild(box);
  }

  async function loadUrls() {
    setButtonLoading(dom.refreshUrlsButton, true, "در حال دریافت...");
    renderUrlsState("loading", "در حال دریافت فهرست آدرس‌ها...");

    try {
      const data = await apiRequest("/urls");
      if (!Array.isArray(data)) throw new ApiError("پاسخ سرور برای فهرست آدرس‌ها معتبر نیست.");

      state.urls = data.slice().sort((a, b) => a.id - b.id);
      renderUrls();
      updateUrlsSummary();
      syncMonitorSelection();
    } catch (error) {
      if (!error.handled) {
        state.urls = [];
        renderUrlsState("error", userFriendlyError(error));
        updateUrlsSummary();
        syncMonitorSelection();
      }
    } finally {
      setButtonLoading(dom.refreshUrlsButton, false);
    }
  }

  // ------------------------------ Create / Edit URL ------------------------------

  function renderUrlResult(container, title, url) {
    const data = url && typeof url === "object" ? url : {};
    container.replaceChildren();
    container.hidden = false;
    container.appendChild(createElement("p", "result-title", title));

    const meta = createElement("dl", "meta-grid");
    meta.appendChild(metaItem("شناسه", data.id !== undefined ? String(data.id) : "—"));
    meta.appendChild(metaItem("آدرس", data.url !== undefined ? String(data.url) : "—"));
    meta.appendChild(
      metaItem(
        "بازهٔ پایش",
        data.interval_seconds !== undefined ? `${data.interval_seconds} ثانیه` : "—"
      )
    );
    meta.appendChild(
      metaItem(
        "آستانهٔ خطا",
        data.failure_threshold !== undefined ? String(data.failure_threshold) : "—"
      )
    );
    meta.appendChild(metaItem("وضعیت", statusLabel(data.status)));
    meta.appendChild(
      metaItem(
        "آخرین بررسی",
        data.last_checked_at ? formatDateTime(data.last_checked_at) : "هنوز بررسی نشده"
      )
    );
    meta.appendChild(
      metaItem(
        "کد وضعیت آخرین بررسی",
        data.last_status_code === null || data.last_status_code === undefined
          ? "—"
          : String(data.last_status_code)
      )
    );
    meta.appendChild(
      metaItem(
        "خطاهای متوالی",
        data.consecutive_failures !== undefined ? String(data.consecutive_failures) : "—"
      )
    );
    meta.appendChild(metaItem("زمان ثبت", formatDateTime(data.created_at)));
    container.appendChild(meta);
  }

  async function handleCreateUrlSubmit(event) {
    event.preventDefault();
    clearFormErrors(dom.createUrlForm);
    dom.urlsResult.replaceChildren();
    dom.urlsResult.hidden = true;

    const url = readUrl(dom.createUrl.value);
    const interval = readInteger(dom.createInterval.value, "بازهٔ پایش", 30, 300);
    const threshold = readInteger(dom.createThreshold.value, "آستانهٔ خطا", 0, 100);
    let isValid = true;

    if (url.error) {
      setFieldError(dom.createUrl, url.error);
      isValid = false;
    }
    if (interval.error) {
      setFieldError(dom.createInterval, interval.error);
      isValid = false;
    }
    if (threshold.error) {
      setFieldError(dom.createThreshold, threshold.error);
      isValid = false;
    }
    if (!isValid) return;

    setButtonLoading(dom.createUrlSubmit, true, "در حال ثبت...");
    try {
      const created = await apiRequest("/urls", {
        method: "POST",
        body: {
          url: url.value,
          interval_seconds: interval.value,
          failure_threshold: threshold.value,
        },
      });
      renderUrlResult(
        dom.urlsResult,
        "آدرس جدید با موفقیت ثبت شد",
        created && typeof created === "object" ? created : {}
      );
      dom.createUrlForm.reset();
      clearFormErrors(dom.createUrlForm);
      await loadUrls();
    } catch (error) {
      if (!error.handled) setFormError(dom.createUrlForm, userFriendlyError(error));
    } finally {
      setButtonLoading(dom.createUrlSubmit, false);
    }
  }

  function openEditDialog(item) {
    state.editingUrlId = item.id;
    dom.editUrlText.textContent = item.url;
    dom.editInterval.value = String(item.interval_seconds);
    dom.editThreshold.value = String(item.failure_threshold);
    clearFormErrors(dom.editUrlForm);
    setButtonLoading(dom.editSaveButton, false);

    if (typeof dom.editDialog.showModal === "function") {
      dom.editDialog.showModal();
    } else {
      dom.editDialog.setAttribute("open", "");
    }
    dom.editInterval.focus();
  }

  function closeEditDialog() {
    if (typeof dom.editDialog.close === "function") {
      dom.editDialog.close();
    } else {
      dom.editDialog.removeAttribute("open");
    }
  }

  async function handleEditSubmit(event) {
    event.preventDefault();
    clearFormErrors(dom.editUrlForm);

    const urlId = state.editingUrlId;
    if (urlId === null) return;

    const interval = readInteger(dom.editInterval.value, "بازهٔ پایش", 30, 300);
    const threshold = readInteger(dom.editThreshold.value, "آستانهٔ خطا", 0, 100);
    let isValid = true;

    if (interval.error) {
      setFieldError(dom.editInterval, interval.error);
      isValid = false;
    }
    if (threshold.error) {
      setFieldError(dom.editThreshold, threshold.error);
      isValid = false;
    }
    if (!isValid) return;

    setButtonLoading(dom.editSaveButton, true, "در حال ذخیره...");
    try {
      const updated = await apiRequest(`/urls/${urlId}`, {
        method: "PATCH",
        body: {
          interval_seconds: interval.value,
          failure_threshold: threshold.value,
        },
      });
      closeEditDialog();
      renderUrlResult(
        dom.urlsResult,
        `تنظیمات آدرس #${urlId} با موفقیت ویرایش شد`,
        updated && typeof updated === "object" ? updated : {}
      );
      await loadUrls();
      dom.urlsResult.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "nearest",
      });
    } catch (error) {
      if (!error.handled) setFormError(dom.editUrlForm, userFriendlyError(error));
    } finally {
      setButtonLoading(dom.editSaveButton, false);
    }
  }

  // ------------------------------ Monitoring selection ------------------------------

  function resetStats(message) {
    state.statsRequestId += 1;
    dom.statsOutput.replaceChildren();
    if (message) {
      dom.statsOutput.appendChild(createElement("div", "state-box", message));
    }
  }

  function renderAlertsEmpty(message, isError) {
    dom.alertsOutput.replaceChildren();
    const box = createElement("div", `state-box${isError ? " state-error" : ""}`, message);
    dom.alertsOutput.appendChild(box);
  }

  function syncMonitorSelection() {
    const previousSelection = state.selectedUrlId;
    dom.selectedUrlSelect.replaceChildren();

    if (!state.urls.length) {
      state.selectedUrlId = null;
      state.alertsRequestId += 1;
      state.statsRequestId += 1;

      const placeholder = createElement("option", null, "آدرسی برای انتخاب وجود ندارد");
      placeholder.value = "";
      dom.selectedUrlSelect.appendChild(placeholder);
      dom.selectedUrlSelect.disabled = true;
      setButtonLoading(dom.statsSubmit, false);
      setButtonLoading(dom.refreshAlertsButton, false);
      dom.statsSubmit.disabled = true;
      dom.refreshAlertsButton.disabled = true;

      renderAlertsEmpty("برای مشاهدهٔ هشدارها ابتدا یک آدرس ثبت کنید.");
      resetStats("برای مشاهدهٔ آمار ابتدا یک آدرس ثبت کنید.");
      return;
    }

    state.urls.forEach((item) => {
      const option = createElement("option", null, `${item.url} (#${item.id})`);
      option.value = String(item.id);
      dom.selectedUrlSelect.appendChild(option);
    });

    dom.selectedUrlSelect.disabled = false;
    dom.statsSubmit.disabled = false;
    dom.refreshAlertsButton.disabled = false;

    const stillExists = state.urls.some((item) => item.id === previousSelection);
    state.selectedUrlId = stillExists ? previousSelection : state.urls[0].id;
    dom.selectedUrlSelect.value = String(state.selectedUrlId);

    resetStats("برای دریافت آمار، تاریخ مورد نظر را انتخاب و دکمهٔ «دریافت آمار» را بزنید.");
    loadAlerts(state.selectedUrlId);
  }

  function selectUrlForMonitoring(urlId) {
    if (!state.urls.some((item) => item.id === urlId)) return;
    state.selectedUrlId = urlId;
    dom.selectedUrlSelect.value = String(urlId);
    clearTextError(dom.statsError);
    resetStats("برای دریافت آمار، تاریخ مورد نظر را انتخاب و دکمهٔ «دریافت آمار» را بزنید.");
    loadAlerts(urlId);
  }

  // ------------------------------ Statistics ------------------------------

  async function handleStatsSubmit(event) {
    event.preventDefault();
    clearTextError(dom.statsError);

    if (state.selectedUrlId === null) {
      showTextError(dom.statsError, "ابتدا یک آدرس را برای پایش انتخاب کنید.");
      return;
    }

    const date = dom.statsDate.value.trim();
    if (!isValidDateString(date)) {
      showTextError(dom.statsError, "تاریخ را به قالب YYYY-MM-DD وارد کنید.");
      return;
    }

    const requestId = ++state.statsRequestId;
    setButtonLoading(dom.statsSubmit, true, "در حال دریافت...");
    dom.statsOutput.replaceChildren();
    dom.statsOutput.appendChild(createElement("div", "state-box state-loading", "در حال دریافت آمار..."));

    try {
      const data = await apiRequest(
        `/urls/${state.selectedUrlId}/statistics?date=${encodeURIComponent(date)}`
      );
      if (requestId !== state.statsRequestId) return;
      if (!data || typeof data !== "object") {
        resetStats();
        showTextError(dom.statsError, "پاسخ سرور برای آمار معتبر نیست.");
        return;
      }
      renderStats(data);
    } catch (error) {
      if (requestId !== state.statsRequestId || error.handled) return;
      resetStats();
      showTextError(dom.statsError, userFriendlyError(error));
    } finally {
      setButtonLoading(dom.statsSubmit, false);
      if (!state.urls.length) dom.statsSubmit.disabled = true;
    }
  }

  function createStatCard(label, value, className) {
    const card = createElement("div", `stat-card ${className}`);
    card.appendChild(createElement("span", "stat-label", label));
    card.appendChild(createElement("span", "stat-value", String(value)));
    return card;
  }

  function createBarRow(label, count, percent, className) {
    const row = createElement("div", "bar-row");
    row.appendChild(createElement("span", "bar-label", label));

    const track = createElement("div", "bar-track");
    const fill = createElement("div", `bar-fill ${className}`);
    const safePercent = Math.max(0, Math.min(100, percent));
    fill.style.width = `${safePercent}%`;
    fill.title = `${safePercent}٪`;
    track.appendChild(fill);
    row.appendChild(track);

    row.appendChild(createElement("span", "bar-value", `${count} (${safePercent}٪)`));
    return row;
  }

  function renderStats(data) {
    dom.statsOutput.replaceChildren();

    const total = Number(data.total_checks) || 0;
    const successful = Number(data.successful_checks) || 0;
    const failed = Number(data.failed_checks) || 0;

    const summary = createElement("div", "statistics-summary");
    summary.appendChild(
      createElement("p", "stats-meta", `آدرس #${data.url_id} — تاریخ ${data.date} (بر مبنای UTC)`)
    );

    const cards = createElement("div", "stats-cards");
    cards.appendChild(createStatCard("کل بررسی‌ها", total, "stat-total"));
    cards.appendChild(createStatCard("بررسی‌های موفق", successful, "stat-success"));
    cards.appendChild(createStatCard("بررسی‌های ناموفق", failed, "stat-fail"));
    summary.appendChild(cards);
    dom.statsOutput.appendChild(summary);

    if (total === 0) {
      dom.statsOutput.appendChild(
        createElement(
          "div",
          "state-box",
          "برای این تاریخ هیچ بررسی‌ای ثبت نشده است؛ داده‌ای برای نمایش وجود ندارد."
        )
      );
      return;
    }

    const successPercent = Math.round((successful / total) * 100);
    const failPercent = Math.round((failed / total) * 100);

    const chart = createElement("div", "bar-chart");
    chart.setAttribute("role", "img");
    chart.setAttribute(
      "aria-label",
      `مقایسهٔ بررسی‌های موفق و ناموفق: ${successful} موفق و ${failed} ناموفق از ${total} بررسی`
    );
    chart.appendChild(createBarRow("موفق", successful, successPercent, "bar-success"));
    chart.appendChild(createBarRow("ناموفق", failed, failPercent, "bar-fail"));
    dom.statsOutput.appendChild(chart);
  }

  // ------------------------------ Alerts ------------------------------

  async function loadAlerts(urlId) {
    if (urlId === null) return;
    const requestId = ++state.alertsRequestId;

    setButtonLoading(dom.refreshAlertsButton, true, "در حال دریافت...");
    dom.alertsOutput.replaceChildren();
    dom.alertsOutput.appendChild(createElement("div", "state-box state-loading", "در حال دریافت هشدارها..."));

    try {
      const data = await apiRequest(`/urls/${urlId}/alerts`);
      if (requestId !== state.alertsRequestId) return;
      if (!Array.isArray(data)) {
        renderAlertsEmpty("پاسخ سرور برای هشدارها معتبر نیست.", true);
        return;
      }
      renderAlerts(data, urlId);
    } catch (error) {
      if (requestId !== state.alertsRequestId || error.handled) return;
      renderAlertsEmpty(userFriendlyError(error), true);
    } finally {
      if (requestId === state.alertsRequestId) setButtonLoading(dom.refreshAlertsButton, false);
      if (!state.urls.length) dom.refreshAlertsButton.disabled = true;
    }
  }

  function renderAlerts(alerts, urlId) {
    dom.alertsOutput.replaceChildren();
    dom.alertsOutput.appendChild(createElement("p", "stats-meta", `آدرس #${urlId}`));

    if (!alerts.length) {
      dom.alertsOutput.appendChild(
        createElement("div", "state-box", "برای این آدرس هیچ هشداری ثبت نشده است.")
      );
      return;
    }

    dom.alertsOutput.appendChild(
      createElement("p", "stats-meta", `${toPersianDigits(alerts.length)} هشدار ثبت‌شده (جدیدترین در بالا)`)
    );

    const list = createElement("ol", "alert-list");
    alerts.forEach((alert) => {
      const item = createElement("li", "alert-item");
      item.appendChild(createElement("div", "alert-time", `زمان ایجاد: ${formatDateTime(alert.created_at)}`));

      const details = createElement("div", "alert-details");

      const countWrap = createElement("span");
      countWrap.append(
        "تعداد خطاهای ثبت‌شده: ",
        createElement("strong", null, alert.failure_count !== undefined ? String(alert.failure_count) : "—")
      );

      const thresholdWrap = createElement("span");
      thresholdWrap.append(
        "آستانهٔ خطا در زمان هشدار: ",
        createElement(
          "strong",
          null,
          alert.failure_threshold !== undefined ? String(alert.failure_threshold) : "—"
        )
      );

      details.appendChild(countWrap);
      details.appendChild(thresholdWrap);
      item.appendChild(details);
      list.appendChild(item);
    });
    dom.alertsOutput.appendChild(list);
  }

  // ------------------------------ Server settings ------------------------------

  function handleServerSubmit(event) {
    event.preventDefault();
    dom.serverFeedback.classList.remove("is-error");

    const normalized = normalizeBaseUrl(dom.apiBaseInput.value);
    if (!normalized) {
      dom.serverFeedback.textContent = "آدرس سرور باید یک URL معتبر با http:// یا https:// باشد.";
      dom.serverFeedback.classList.add("is-error");
      return;
    }

    state.apiBaseUrl = normalized;
    localStorage.setItem(STORAGE_KEYS.apiBaseUrl, normalized);
    removeApiQueryParam();
    updateApiBaseDisplay();
    dom.serverFeedback.textContent = `آدرس سرور روی ${normalized} تنظیم شد.`;

    if (!dom.dashboardView.hidden && state.token) loadUrls();
  }

  function handleServerReset() {
    localStorage.removeItem(STORAGE_KEYS.apiBaseUrl);
    removeApiQueryParam();

    const configured =
      (window.HTTP_MONITOR_CONFIG && window.HTTP_MONITOR_CONFIG.apiBaseUrl) || DEFAULT_API_BASE_URL;
    state.apiBaseUrl = normalizeBaseUrl(configured) || DEFAULT_API_BASE_URL;
    updateApiBaseDisplay();
    dom.serverFeedback.classList.remove("is-error");
    dom.serverFeedback.textContent = "آدرس سرور به مقدار پیش‌فرض بازگشت.";

    if (!dom.dashboardView.hidden && state.token) loadUrls();
  }

  // ------------------------------ Event wiring ------------------------------

  function bindEvents() {
    dom.loginForm.addEventListener("submit", handleLoginSubmit);
    dom.registerForm.addEventListener("submit", handleRegisterSubmit);
    dom.logoutButton.addEventListener("click", handleLogout);

    dom.refreshUrlsButton.addEventListener("click", () => loadUrls());
    dom.createUrlForm.addEventListener("submit", handleCreateUrlSubmit);

    dom.urlsList.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const urlId = Number(button.dataset.id);
      const urlItem = state.urls.find((item) => item.id === urlId);
      if (!urlItem) return;

      if (button.dataset.action === "edit") {
        openEditDialog(urlItem);
      } else if (button.dataset.action === "monitor") {
        selectUrlForMonitoring(urlId);
        dom.monitorPanel.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "start",
        });
      }
    });

    dom.selectedUrlSelect.addEventListener("change", () => {
      const urlId = Number(dom.selectedUrlSelect.value);
      if (!Number.isInteger(urlId) || urlId < 1) return;
      clearTextError(dom.statsError);
      selectUrlForMonitoring(urlId);
      dom.statsDate.focus();
    });

    dom.refreshAlertsButton.addEventListener("click", () => {
      if (state.selectedUrlId !== null) loadAlerts(state.selectedUrlId);
    });

    dom.statsForm.addEventListener("submit", handleStatsSubmit);

    dom.editUrlForm.addEventListener("submit", handleEditSubmit);
    dom.editCancelButton.addEventListener("click", () => closeEditDialog());
    dom.editDialog.addEventListener("close", () => {
      state.editingUrlId = null;
    });

    dom.serverForm.addEventListener("submit", handleServerSubmit);
    dom.resetServerButton.addEventListener("click", handleServerReset);
  }

  // ------------------------------ Initialization ------------------------------

  function init() {
    dom.statsDate.value = todayUtcDateString();
    configureInitialApiBaseUrl();
    bindEvents();

    if (state.token) {
      showDashboard();
      loadUrls();
    } else {
      showAuthView();
    }
  }

  init();
})();
