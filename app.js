"use strict";

const config = window.CRAZY_MOMOS_CONFIG || {};
const supabaseClient = window.supabase && config.supabaseUrl && config.supabasePublishableKey
  ? window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey)
  : null;

const state = {
  settings: { free_roll_visits: 5, shop_open: true },
  menu: [],
  cart: new Map(),
  user: null,
  profile: null,
  isAdmin: false,
  pendingName: "",
  pendingPhone: "",
  otpRequested: false,
  otpExpiresAt: "",
  selectedStars: 0,
  adminMenu: [],
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "Price shop par confirm karein";
  return `₹${number.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function safeImageUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function setMessage(id, text = "", type = "") {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = `message${type ? ` ${type}` : ""}`;
}

let toastTimer = null;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.remove("hidden");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add("hidden"), 4200);
}

function requireClient(messageId) {
  if (supabaseClient) return true;
  const text = "Website backend connect nahi ho paya. Page refresh karke dobara try karo.";
  if (messageId) setMessage(messageId, text, "error");
  toast(text);
  return false;
}

async function withBusy(button, busyText, work) {
  if (!button) return work();
  const original = button.textContent;
  button.disabled = true;
  if (busyText) button.textContent = busyText;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function validateImageFile(file, label = "Photo") {
  if (!file) return `${label} select karo.`;
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) return `${label} sirf JPG, PNG ya WebP honi chahiye.`;
  if (file.size > 5 * 1024 * 1024) return `${label} 5 MB se badi hai. Chhoti photo select karo.`;
  if (file.size === 0) return `${label} empty lag rahi hai. Dusri photo select karo.`;
  return "";
}

function fileExtension(file) {
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  return "jpg";
}

function uniqueFileName(file) {
  const random = window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${Date.now()}-${random}.${fileExtension(file)}`;
}

function friendlyError(error, fallback = "Kuch galat ho gaya. Dobara try karo.") {
  const raw = String(error?.message || error || "").trim();
  const lower = raw.toLowerCase();
  if (lower.includes("anonymous")) {
    return "Counter OTP setup abhi baaki hai: admin ko Supabase mein Anonymous sign-ins ON karna hai. Menu phir bhi dekh sakte ho.";
  }
  if (
    lower.includes("request_counter_otp") || lower.includes("verify_counter_otp") ||
    lower.includes("counter_otps") || lower.includes("verified")
  ) {
    return "Counter OTP setup abhi baaki hai: admin ko pehle counter OTP migration SQL run karna hai. Menu phir bhi dekh sakte ho.";
  }
  if (lower.includes("invalid login credentials")) return "Email ya password galat hai.";
  if (lower.includes("token has expired") || lower.includes("otp expired")) return "Counter code expire ho gaya hai. Naya code maango.";
  if (lower.includes("invalid otp") || lower.includes("token") && lower.includes("invalid")) return "Code galat hai. Counter se mila sahi code daalo.";
  if (lower.includes("rate limit") || lower.includes("too many")) return "Bahut zyada attempts ho gaye hain. Thodi der baad try karo.";
  if (lower.includes("duplicate") || lower.includes("unique")) return "Ye mobile number pehle se kisi account se juda hai. Shop par contact karo.";
  if (lower.includes("row-level security") || lower.includes("permission denied")) return "Is action ki permission nahi hai. Login check karke dobara try karo.";
  return raw || fallback;
}

/* ---------------- View switching ---------------- */
function showView(view) {
  const admin = view === "admin";
  $("#customerView").classList.toggle("hidden", admin);
  $("#adminView").classList.toggle("hidden", !admin);
  $("#showCustomerBtn").classList.toggle("active", !admin);
  $("#showAdminBtn").classList.toggle("active", admin);
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (admin) refreshAdminAccess(false);
}
$("#showCustomerBtn").addEventListener("click", () => showView("customer"));
$("#showAdminBtn").addEventListener("click", () => showView("admin"));

/* ---------------- Settings + menu ---------------- */
function renderSettings() {
  const threshold = Number(state.settings.free_roll_visits) || 5;
  const open = Boolean(state.settings.shop_open);
  const status = $("#shopStatusBadge");
  status.textContent = open ? "Shop open hai" : "Shop abhi closed hai";
  status.className = `badge ${open ? "badge-open" : "badge-closed"}`;
  $("#freeRollBadge").textContent = `${threshold} approved visits = 1 Roll FREE`;
  $("#offerTitle").textContent = `${threshold} visits par 1 Roll FREE`;
  $("#offerText").textContent = "Sirf check-in se streak nahi badhegi. Payment screenshot admin approve karega tabhi visit count hogi.";
  $("#settingFreeRollVisits").value = threshold;
  $("#settingShopOpen").checked = open;
  renderCart();
}

async function loadSettings() {
  if (!requireClient("menuMessage")) return;
  const { data, error } = await supabaseClient
    .from("settings")
    .select("free_roll_visits, shop_open")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    setMessage("menuMessage", `Shop settings load nahi hui: ${friendlyError(error)}`, "error");
    return;
  }
  if (data) state.settings = data;
  renderSettings();
}

function cartEntries() {
  return [...state.cart.entries()]
    .map(([id, qty]) => ({ item: state.menu.find((menuItem) => menuItem.id === id), qty }))
    .filter(({ item, qty }) => item && qty > 0 && item.price !== null && item.price !== undefined);
}

function cartTotal() {
  return cartEntries().reduce((sum, { item, qty }) => sum + Number(item.price) * qty, 0);
}

function renderMenu() {
  const grid = $("#menuGrid");
  if (!state.menu.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <h3>Menu jald aa raha hai</h3>
        <p class="muted">Admin abhi menu items aur prices add karega. Tab tak shop par call karke aaj ka menu pooch sakte ho.</p>
        <p><a class="btn btn-primary" href="tel:+919404370623">9404370623 par call karo</a></p>
      </div>`;
    renderCart();
    return;
  }

  grid.innerHTML = state.menu.map((item) => {
    const qty = state.cart.get(item.id) || 0;
    const image = safeImageUrl(item.image_url);
    const hasPrice = item.price !== null && item.price !== undefined && Number.isFinite(Number(item.price));
    return `
      <article class="menu-card">
        ${image
          ? `<img class="menu-photo" src="${esc(image)}" alt="${esc(item.name)}" loading="lazy" />`
          : `<div class="menu-photo menu-placeholder" aria-label="Photo jald aayegi">CRAZY MOMOS</div>`}
        <div class="menu-body">
          <div>
            <div class="category">${esc(item.category || "Momos")}</div>
            <div class="menu-title-row">
              <h3>${esc(item.name)}</h3>
              <span class="price">${esc(money(item.price))}</span>
            </div>
          </div>
          <div class="qty-control">
            <span class="muted">${hasPrice ? "Quantity" : "Order ke liye shop par confirm karo"}</span>
            <span class="qty-buttons">
              <button class="qty-btn" type="button" data-cart-action="minus" data-item-id="${esc(item.id)}" aria-label="${esc(item.name)} quantity kam karo" ${qty === 0 ? "disabled" : ""}>−</button>
              <span class="qty-value">${qty}</span>
              <button class="qty-btn" type="button" data-cart-action="plus" data-item-id="${esc(item.id)}" aria-label="${esc(item.name)} quantity badhao" ${hasPrice ? "" : "disabled"}>+</button>
            </span>
          </div>
        </div>
      </article>`;
  }).join("");
  renderCart();
}

async function loadMenu() {
  if (!requireClient("menuMessage")) return;
  setMessage("menuMessage", "Menu load ho raha hai…");
  const { data, error } = await supabaseClient
    .from("menu_items")
    .select("id, name, category, price, image_url, is_available, sort_order, created_at")
    .eq("is_available", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) {
    state.menu = [];
    renderMenu();
    setMessage("menuMessage", `Menu load nahi hua: ${friendlyError(error)}`, "error");
    return;
  }
  state.menu = data || [];
  const validIds = new Set(state.menu.map((item) => item.id));
  for (const id of [...state.cart.keys()]) if (!validIds.has(id)) state.cart.delete(id);
  setMessage("menuMessage", "");
  renderMenu();
}
$("#refreshMenuBtn").addEventListener("click", () => withBusy($("#refreshMenuBtn"), "Refresh…", loadMenu));
$("#menuGrid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-cart-action]");
  if (!button) return;
  const id = button.dataset.itemId;
  const current = state.cart.get(id) || 0;
  const next = button.dataset.cartAction === "plus" ? current + 1 : Math.max(0, current - 1);
  if (next === 0) state.cart.delete(id);
  else state.cart.set(id, Math.min(next, 50));
  renderMenu();
});

function renderCart() {
  const box = $("#cartBox");
  if (!box) return;
  const entries = cartEntries();
  if (!entries.length) {
    box.innerHTML = `<div class="empty-state"><h3>Cart empty hai</h3><p class="muted">Menu se item ki quantity badhao, phir payment screenshot ke saath order bhejo.</p></div>`;
    return;
  }
  box.innerHTML = entries.map(({ item, qty }) => `
    <div class="cart-row">
      <span><strong>${esc(item.name)}</strong><br /><small>${esc(money(item.price))} × ${qty}</small></span>
      <strong>${esc(money(Number(item.price) * qty))}</strong>
    </div>`).join("") + `
    <div class="cart-total"><span>Total</span><span>${esc(money(cartTotal()))}</span></div>
    ${state.settings.shop_open ? "" : `<p class="message error">Shop abhi closed hai, isliye naya order accept nahi hoga.</p>`}`;
}

/* ---------------- Customer auth + profile ---------------- */
function validateCustomerName(name) {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) return { error: "Naam daalo." };
  if (/\d/.test(clean)) return { error: "Naam mein number nahi chalega. Sirf letters aur space daalo." };
  if (!/^[A-Za-z][A-Za-z ]*$/.test(clean)) return { error: "Naam mein sirf English letters aur space chalenge." };
  return { value: clean };
}

function validateIndianMobile(phone) {
  const clean = phone.replace(/\D/g, "");
  if (!/^[6-9]\d{9}$/.test(clean)) return { error: "Sahi 10-digit Indian mobile number daalo." };
  return { value: clean };
}

$("#customerName").addEventListener("input", (event) => {
  if (/\d/.test(event.target.value)) {
    setMessage("accountMessage", "Naam mein number nahi chalega. Sirf letters aur space daalo.", "error");
  }
});
$("#customerPhone").addEventListener("input", (event) => {
  event.target.value = event.target.value.replace(/\D/g, "").slice(0, 10);
});

function isVerifiedCustomer() {
  return Boolean(state.user && state.profile && state.profile.verified);
}

function renderProfile() {
  const box = $("#profileBox");
  const verified = isVerifiedCustomer();
  $("#otpRequestForm").classList.toggle("hidden", verified || state.otpRequested);
  $("#otpVerifyForm").classList.toggle("hidden", verified || !state.otpRequested);
  if (!state.profile) {
    box.classList.add("hidden");
    box.innerHTML = "";
    $("#latestProofBox").classList.add("hidden");
    return;
  }
  if (!verified) {
    box.classList.remove("hidden");
    box.innerHTML = `
      <p class="eyebrow">Verification pending</p>
      <h3>${esc(state.profile.name)}</h3>
      <div>${esc(state.profile.phone)}</div>
      <p>Shop counter se 4-digit code lekar neeche daalo. Verify hone ke baad hi order, payment screenshot aur rating bhej sakte ho.</p>`;
    $("#latestProofBox").classList.add("hidden");
    return;
  }
  const threshold = Math.max(1, Number(state.settings.free_roll_visits) || 5);
  const inCycle = Math.min(Number(state.profile.visits_in_cycle) || 0, threshold);
  const dots = Array.from({ length: threshold }, (_, index) =>
    `<span class="streak-dot ${index < inCycle ? "filled" : ""}">${index + 1}</span>`).join("");
  const remaining = Math.max(0, threshold - inCycle);
  box.classList.remove("hidden");
  box.innerHTML = `
    <p class="eyebrow">Verified customer</p>
    <h3>${esc(state.profile.name)}</h3>
    <div>${esc(state.profile.phone)}</div>
    <div class="streak-track" aria-label="${inCycle} of ${threshold} approved visits">${dots}</div>
    <p>${remaining === 0 ? "Free roll ready hona chahiye — shop par confirm karo." : `${remaining} approved visit${remaining === 1 ? "" : "s"} aur, phir 1 Roll FREE.`}</p>
    <div class="profile-stats">
      <div><strong>${Number(state.profile.total_visits) || 0}</strong><span>Total visits</span></div>
      <div><strong>${Number(state.profile.free_rolls_earned) || 0}</strong><span>Free rolls earned</span></div>
      <div><strong>${Number(state.profile.free_rolls_redeemed) || 0}</strong><span>Redeemed</span></div>
    </div>`;
}

async function loadProfile() {
  if (!state.user) {
    state.profile = null;
    renderProfile();
    return null;
  }
  const { data, error } = await supabaseClient
    .from("customers")
    .select("id, name, phone, verified, verified_at, visits_in_cycle, total_visits, free_rolls_earned, free_rolls_redeemed, created_at")
    .eq("id", state.user.id)
    .maybeSingle();
  if (error) throw error;
  state.profile = data || null;
  if (state.profile?.verified) state.otpRequested = false;
  renderProfile();
  if (isVerifiedCustomer()) await loadLatestProof();
  return state.profile;
}

async function ensureCustomerSession() {
  const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
  if (sessionError) throw sessionError;
  if (sessionData.session?.user) {
    state.user = sessionData.session.user;
    return state.user;
  }
  const { data, error } = await supabaseClient.auth.signInAnonymously();
  if (error) throw error;
  state.user = data.user || data.session?.user || null;
  if (!state.user) throw new Error("Anonymous session nahi bana. Dobara try karo.");
  return state.user;
}

async function refreshSession() {
  if (!supabaseClient) return;
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    setMessage("accountMessage", friendlyError(error), "error");
    return;
  }
  state.user = data.session?.user || null;
  state.profile = null;
  state.isAdmin = false;
  if (state.user) {
    const { data: admin, error: adminError } = await supabaseClient.rpc("is_admin");
    if (!adminError) state.isAdmin = admin === true;
    if (!state.isAdmin) {
      try { await loadProfile(); }
      catch (profileError) { setMessage("accountMessage", friendlyError(profileError), "error"); }
    }
  }
  renderProfile();
  updateAdminVisibility();
}

$("#otpRequestForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireClient("accountMessage")) return;
  const nameCheck = validateCustomerName($("#customerName").value);
  const phoneCheck = validateIndianMobile($("#customerPhone").value);
  if (nameCheck.error || phoneCheck.error) {
    setMessage("accountMessage", nameCheck.error || phoneCheck.error, "error");
    return;
  }
  state.pendingName = nameCheck.value;
  state.pendingPhone = phoneCheck.value;
  await withBusy($("#sendOtpBtn"), "Code maang rahe hain…", async () => {
    try {
      await ensureCustomerSession();
      const { data: admin } = await supabaseClient.rpc("is_admin");
      state.isAdmin = admin === true;
      if (state.isAdmin) {
        setMessage("accountMessage", "Admin account se customer verify nahi hoga. Customer ke apne phone se ye page kholo.", "error");
        return;
      }
      const { data, error } = await supabaseClient.rpc("request_counter_otp", {
        p_name: state.pendingName,
        p_phone: state.pendingPhone,
      });
      if (error) throw error;
      await loadProfile();
      if (data?.status === "already_verified") {
        state.otpRequested = false;
        renderProfile();
        setMessage("accountMessage", "Tum pehle se verified ho. Ab order aur payment screenshot bhej sakte ho.", "success");
        return;
      }
      state.otpRequested = true;
      state.otpExpiresAt = data?.expires_at || "";
      renderProfile();
      $("#otpCode").value = "";
      $("#otpCode").focus();
      setMessage(
        "accountMessage",
        `Shop counter par apna naam aur mobile number bata kar 4-digit code lo, phir yahan daalo. Code 10 minute valid hai${state.otpExpiresAt ? ` (${formatDate(state.otpExpiresAt)} tak)` : ""}.`,
        "success"
      );
    } catch (error) {
      setMessage("accountMessage", friendlyError(error), "error");
    }
  });
});

$("#changeNumberBtn").addEventListener("click", () => {
  state.otpRequested = false;
  renderProfile();
  setMessage("accountMessage", "");
});

$("#otpVerifyForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireClient("accountMessage")) return;
  const token = $("#otpCode").value.replace(/\D/g, "");
  if (token.length !== 4) {
    setMessage("accountMessage", "Counter se mila sahi 4-digit code daalo.", "error");
    return;
  }
  await withBusy($("#verifyOtpBtn"), "Verify ho raha hai…", async () => {
    try {
      const { data: sessionData } = await supabaseClient.auth.getSession();
      state.user = sessionData.session?.user || null;
      if (!state.user) {
        state.otpRequested = false;
        renderProfile();
        setMessage("accountMessage", "Session khatm ho gaya hai. Dobara counter OTP maango.", "error");
        return;
      }
      const { data, error } = await supabaseClient.rpc("verify_counter_otp", { p_code: token });
      if (error) throw error;
      const status = data?.status || "";
      if (status === "verified" || status === "already_verified") {
        state.otpRequested = false;
        await loadProfile();
        setMessage("accountMessage", "Verify ho gaya! Ab order aur payment screenshot bhej sakte ho. Streak admin approval ke baad badhegi.", "success");
        toast("Customer verified");
        return;
      }
      if (status === "wrong_code") {
        setMessage("accountMessage", `Code galat hai. ${Number(data.attempts_remaining) || 0} attempt aur bache hain. Counter se code dobara confirm karo.`, "error");
        return;
      }
      state.otpRequested = false;
      renderProfile();
      const messages = {
        invalid_code: "Sahi 4-digit code daalo.",
        no_active_code: "Active code nahi mila. Dobara counter OTP maango.",
        expired: "Code expire ho gaya hai. Naya counter OTP maango.",
        locked: "Galat code ki wajah se ye OTP band ho gaya hai. Naya counter OTP maango.",
      };
      setMessage("accountMessage", messages[status] || "Verify nahi hua. Dobara counter OTP maango.", "error");
    } catch (error) {
      setMessage("accountMessage", friendlyError(error), "error");
    }
  });
});

/* ---------------- Order + payment proof ---------------- */
$("#paymentScreenshot").addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  const preview = $("#screenshotPreview");
  preview.innerHTML = "";
  preview.classList.add("hidden");
  if (!file) return;
  const error = validateImageFile(file, "Payment screenshot");
  if (error) {
    setMessage("orderMessage", error, "error");
    event.target.value = "";
    return;
  }
  const url = URL.createObjectURL(file);
  preview.innerHTML = `<img src="${esc(url)}" alt="Selected payment screenshot preview" />`;
  preview.classList.remove("hidden");
  setMessage("orderMessage", "");
});

function proofStatusText(status) {
  if (status === "approved") return "Approved — visit streak update ho gayi hai.";
  if (status === "rejected") return "Rejected — sahi payment screenshot ke saath naya order/proof bhejo.";
  return "Pending — admin screenshot check karke approve karega.";
}

async function loadLatestProof() {
  const box = $("#latestProofBox");
  if (!supabaseClient || !isVerifiedCustomer()) {
    box.classList.add("hidden");
    return;
  }
  const { data, error } = await supabaseClient
    .from("payment_proofs")
    .select("id, order_id, status, reviewed_at, created_at")
    .eq("customer_id", state.profile.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="card-top"><strong>Latest payment proof</strong><span class="status-pill status-${esc(data.status)}">${esc(data.status)}</span></div>
    <p>${esc(proofStatusText(data.status))}</p>
    <small>${esc(formatDate(data.created_at))}</small>`;
}

$("#placeOrderBtn").addEventListener("click", async () => {
  if (!requireClient("orderMessage")) return;
  if (!state.settings.shop_open) {
    setMessage("orderMessage", "Shop abhi closed hai. Open hone par order karo.", "error");
    return;
  }
  if (!isVerifiedCustomer()) {
    setMessage("orderMessage", "Pehle counter OTP se verify karo, phir order aur payment screenshot bhejo.", "error");
    $("#accountSection").scrollIntoView({ behavior: "smooth" });
    return;
  }
  const entries = cartEntries();
  if (!entries.length) {
    setMessage("orderMessage", "Cart empty hai. Menu se pehle item select karo.", "error");
    return;
  }
  const file = $("#paymentScreenshot").files?.[0];
  const fileError = validateImageFile(file, "Payment screenshot");
  if (fileError) {
    setMessage("orderMessage", fileError, "error");
    return;
  }

  await withBusy($("#placeOrderBtn"), "Order bhej rahe hain…", async () => {
    let uploadedPath = "";
    try {
      const total = cartTotal();
      const { data: order, error: orderError } = await supabaseClient
        .from("orders")
        .insert({ customer_id: state.profile.id, total, status: "pending" })
        .select("id, total, status, created_at")
        .single();
      if (orderError) throw orderError;

      const orderItems = entries.map(({ item, qty }) => ({
        order_id: order.id,
        menu_item_id: item.id,
        item_name: item.name,
        price: Number(item.price),
        qty,
      }));
      const { error: itemsError } = await supabaseClient.from("order_items").insert(orderItems);
      if (itemsError) throw itemsError;

      uploadedPath = `${state.user.id}/${uniqueFileName(file)}`;
      const { error: uploadError } = await supabaseClient.storage
        .from("payment-proofs")
        .upload(uploadedPath, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;

      const { error: proofError } = await supabaseClient
        .from("payment_proofs")
        .insert({
          customer_id: state.profile.id,
          order_id: order.id,
          screenshot_path: uploadedPath,
          status: "pending",
        });
      if (proofError) throw proofError;

      state.cart.clear();
      $("#paymentScreenshot").value = "";
      $("#screenshotPreview").innerHTML = "";
      $("#screenshotPreview").classList.add("hidden");
      renderMenu();
      await loadLatestProof();
      setMessage("orderMessage", "Order aur payment screenshot admin ko bhej diya hai. Approval ke baad streak badhegi.", "success");
      toast("Order submitted");
    } catch (error) {
      if (uploadedPath) {
        // Best-effort cleanup if the proof row could not be created.
        await supabaseClient.storage.from("payment-proofs").remove([uploadedPath]).catch(() => {});
      }
      setMessage("orderMessage", `Order submit nahi hua: ${friendlyError(error)}`, "error");
    }
  });
});

/* ---------------- Ratings ---------------- */
function renderStars() {
  $$("#starPicker button").forEach((button) => {
    button.classList.toggle("selected", Number(button.dataset.stars) <= state.selectedStars);
    button.setAttribute("aria-checked", Number(button.dataset.stars) === state.selectedStars ? "true" : "false");
  });
}
$("#starPicker").addEventListener("click", (event) => {
  const button = event.target.closest("[data-stars]");
  if (!button) return;
  state.selectedStars = Number(button.dataset.stars);
  renderStars();
});

function starsText(stars) {
  const count = Math.max(0, Math.min(5, Number(stars) || 0));
  return `${"★".repeat(count)}${"☆".repeat(5 - count)}`;
}

async function loadRatings() {
  if (!requireClient("ratingMessage")) return;
  const { data, error } = await supabaseClient
    .from("ratings")
    .select("id, stars, comment, created_at")
    .order("created_at", { ascending: false })
    .limit(20);
  const list = $("#ratingsList");
  if (error) {
    list.innerHTML = `<div class="empty-state"><h3>Ratings load nahi hui</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
    return;
  }
  const ratings = data || [];
  $("#ratingAverage").textContent = ratings.length
    ? `${(ratings.reduce((sum, rating) => sum + Number(rating.stars), 0) / ratings.length).toFixed(1)} ★`
    : "—";
  list.innerHTML = ratings.length ? ratings.map((rating) => `
    <article class="list-card">
      <div class="card-top"><strong>Customer</strong><span class="stars">${esc(starsText(rating.stars))}</span></div>
      ${rating.comment ? `<p>${esc(rating.comment)}</p>` : ""}
      <small>${esc(formatDate(rating.created_at))}</small>
    </article>`).join("")
    : `<div class="empty-state"><h3>Abhi koi rating nahi hai</h3><p class="muted">Pehli rating tum de sakte ho.</p></div>`;
}

$("#ratingForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireClient("ratingMessage")) return;
  if (!isVerifiedCustomer()) {
    setMessage("ratingMessage", "Rating dene ke liye pehle counter OTP se verify karo.", "error");
    $("#accountSection").scrollIntoView({ behavior: "smooth" });
    return;
  }
  if (!state.selectedStars) {
    setMessage("ratingMessage", "Pehle star rating select karo.", "error");
    return;
  }
  await withBusy($("#submitRatingBtn"), "Rating bhej rahe hain…", async () => {
    const comment = $("#ratingComment").value.trim().slice(0, 300) || null;
    const { error } = await supabaseClient.from("ratings").insert({
      customer_id: state.profile.id,
      stars: state.selectedStars,
      comment,
    });
    if (error) {
      setMessage("ratingMessage", friendlyError(error), "error");
      return;
    }
    $("#ratingComment").value = "";
    state.selectedStars = 0;
    renderStars();
    await loadRatings();
    setMessage("ratingMessage", "Rating ke liye dhanyavaad!", "success");
  });
});

/* ---------------- Admin ---------------- */
function updateAdminVisibility() {
  const showDashboard = Boolean(state.user && state.isAdmin);
  $("#adminDashboard").classList.toggle("hidden", !showDashboard);
  $("#adminLoginForm").classList.toggle("hidden", showDashboard);
  $("#adminLogoutBtn").classList.toggle("hidden", !showDashboard);
}

async function refreshAdminAccess(loadData = true) {
  if (!supabaseClient) return false;
  const { data: sessionData } = await supabaseClient.auth.getSession();
  state.user = sessionData.session?.user || null;
  if (!state.user) {
    state.isAdmin = false;
    updateAdminVisibility();
    return false;
  }
  const { data, error } = await supabaseClient.rpc("is_admin");
  state.isAdmin = !error && data === true;
  updateAdminVisibility();
  if (state.isAdmin && loadData) await loadAdminCounterOtps();
  return state.isAdmin;
}

$("#adminLoginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireClient("adminLoginMessage")) return;
  const email = $("#adminEmail").value.trim();
  const password = $("#adminPassword").value;
  if (!email || !password) {
    setMessage("adminLoginMessage", "Admin email aur password daalo.", "error");
    return;
  }
  await withBusy($("#adminLoginBtn"), "Login ho raha hai…", async () => {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) {
      setMessage("adminLoginMessage", friendlyError(error), "error");
      return;
    }
    state.user = data.user;
    const { data: admin, error: adminError } = await supabaseClient.rpc("is_admin");
    if (adminError || admin !== true) {
      await supabaseClient.auth.signOut();
      state.user = null;
      state.profile = null;
      state.isAdmin = false;
      updateAdminVisibility();
      renderProfile();
      setMessage("adminLoginMessage", "Ye account admin nahi hai. Admin panel sirf owner ke liye hai.", "error");
      return;
    }
    state.isAdmin = true;
    state.profile = null;
    $("#adminPassword").value = "";
    renderProfile();
    updateAdminVisibility();
    setMessage("adminMessage", "Admin login successful.", "success");
    await loadAdminCounterOtps();
  });
});

$("#adminLogoutBtn").addEventListener("click", async () => {
  if (!requireClient("adminMessage")) return;
  await withBusy($("#adminLogoutBtn"), "Logout…", async () => {
    await supabaseClient.auth.signOut();
    state.user = null;
    state.profile = null;
    state.isAdmin = false;
    updateAdminVisibility();
    renderProfile();
    setMessage("adminLoginMessage", "Admin logout ho gaya.", "success");
  });
});

$$(".admin-tab").forEach((tab) => {
  tab.addEventListener("click", async () => {
    $$(".admin-tab").forEach((item) => item.classList.toggle("active", item === tab));
    $$(".admin-pane").forEach((pane) => pane.classList.toggle("hidden", pane.dataset.adminPane !== tab.dataset.adminTab));
    if (!state.isAdmin) return;
    const loaders = {
      counterOtps: loadAdminCounterOtps,
      approvals: loadAdminApprovals,
      customers: loadAdminCustomers,
      orders: loadAdminOrders,
      ratings: loadAdminRatings,
      menu: loadAdminMenu,
      settings: loadSettings,
    };
    await loaders[tab.dataset.adminTab]?.();
  });
});

$$("[data-admin-refresh]").forEach((button) => {
  button.addEventListener("click", async () => {
    const loaders = {
      counterOtps: loadAdminCounterOtps,
      approvals: loadAdminApprovals,
      customers: loadAdminCustomers,
      orders: loadAdminOrders,
      ratings: loadAdminRatings,
      menu: loadAdminMenu,
    };
    await withBusy(button, "Refresh…", () => loaders[button.dataset.adminRefresh]());
  });
});

async function fetchCustomersByIds(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await supabaseClient
    .from("customers")
    .select("id, name, phone, verified, visits_in_cycle, total_visits, free_rolls_earned, free_rolls_redeemed")
    .in("id", unique);
  if (error) throw error;
  return new Map((data || []).map((customer) => [customer.id, customer]));
}

async function fetchOrderItemsByOrderIds(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await supabaseClient
    .from("order_items")
    .select("id, order_id, menu_item_id, item_name, price, qty")
    .in("order_id", unique);
  if (error) throw error;
  const grouped = new Map();
  for (const item of data || []) {
    if (!grouped.has(item.order_id)) grouped.set(item.order_id, []);
    grouped.get(item.order_id).push(item);
  }
  return grouped;
}

function orderLinesHtml(items = []) {
  if (!items.length) return `<p class="muted">Order items nahi mile.</p>`;
  return `<ul class="order-lines">${items.map((item) =>
    `<li>${esc(item.item_name)} × ${Number(item.qty)} — ${esc(money(Number(item.price) * Number(item.qty)))}</li>`).join("")}</ul>`;
}

function counterOtpExpiryText(expiresAt) {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "Expire ho gaya";
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  return `${minutes} minute aur valid • ${formatDate(expiresAt)} tak`;
}

async function loadAdminCounterOtps() {
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const box = $("#adminCounterOtps");
  box.innerHTML = `<div class="empty-state"><h3>Counter OTP requests load ho rahi hain…</h3></div>`;
  try {
    const { data: otps, error } = await supabaseClient
      .from("counter_otps")
      .select("id, customer_id, code, expires_at, attempts, created_at")
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: true });
    if (error) throw error;
    if (!otps?.length) {
      box.innerHTML = `<div class="empty-state"><h3>Koi counter OTP request nahi hai</h3><p class="muted">Customer website se code maangega to naam, number aur code yahan dikhega.</p></div>`;
      return;
    }
    const customers = await fetchCustomersByIds(otps.map((otp) => otp.customer_id));
    box.innerHTML = otps.map((otp) => {
      const customer = customers.get(otp.customer_id);
      return `
        <article class="list-card">
          <div class="card-top">
            <h3>${esc(customer?.name || "Customer")}</h3>
            <span class="status-pill status-pending">Pending</span>
          </div>
          <p><strong>Mobile:</strong> ${esc(customer?.phone || "—")}</p>
          <div class="counter-code" aria-label="Counter OTP code">${esc(otp.code)}</div>
          <p class="meta">${esc(counterOtpExpiryText(otp.expires_at))} • Galat attempts: ${Number(otp.attempts) || 0}/5</p>
          <div class="action-row">
            <button class="btn btn-danger" type="button" data-cancel-otp="${esc(otp.id)}">Request cancel karo</button>
          </div>
        </article>`;
    }).join("");
  } catch (error) {
    box.innerHTML = `<div class="empty-state"><h3>Counter OTP requests load nahi hui</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
  }
}

$("#adminCounterOtps").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-cancel-otp]");
  if (!button || !state.isAdmin) return;
  if (!window.confirm("Ye counter OTP request cancel kar dein? Customer ko naya code maangna padega.")) return;
  await withBusy(button, "Cancel…", async () => {
    const { error } = await supabaseClient
      .from("counter_otps")
      .delete()
      .eq("id", button.dataset.cancelOtp);
    if (error) {
      setMessage("adminMessage", friendlyError(error), "error");
      return;
    }
    setMessage("adminMessage", "Counter OTP request cancel ho gayi.", "success");
    await loadAdminCounterOtps();
  });
});

async function loadAdminApprovals() {
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const box = $("#adminApprovals");
  box.innerHTML = `<div class="empty-state"><h3>Approvals load ho rahe hain…</h3></div>`;
  try {
    const { data: proofs, error } = await supabaseClient
      .from("payment_proofs")
      .select("id, customer_id, order_id, screenshot_path, status, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    if (error) throw error;
    if (!proofs?.length) {
      box.innerHTML = `<div class="empty-state"><h3>Koi pending approval nahi hai</h3><p class="muted">Naya payment screenshot aate hi yahan dikhega.</p></div>`;
      return;
    }
    const [customers, itemsByOrder] = await Promise.all([
      fetchCustomersByIds(proofs.map((proof) => proof.customer_id)),
      fetchOrderItemsByOrderIds(proofs.map((proof) => proof.order_id)),
    ]);
    const orderIds = [...new Set(proofs.map((proof) => proof.order_id).filter(Boolean))];
    let orders = new Map();
    if (orderIds.length) {
      const { data, error: ordersError } = await supabaseClient
        .from("orders")
        .select("id, total, status, created_at")
        .in("id", orderIds);
      if (ordersError) throw ordersError;
      orders = new Map((data || []).map((order) => [order.id, order]));
    }

    const cards = await Promise.all(proofs.map(async (proof) => {
      const customer = customers.get(proof.customer_id);
      const order = orders.get(proof.order_id);
      const { data: signed } = await supabaseClient.storage
        .from("payment-proofs")
        .createSignedUrl(proof.screenshot_path, 3600);
      const image = safeImageUrl(signed?.signedUrl);
      return `
        <article class="list-card">
          <div class="approval-grid">
            <div>
              <div class="card-top">
                <h3>${esc(customer?.name || "Customer")}</h3>
                <span class="status-pill status-pending">Pending</span>
              </div>
              <p><strong>Mobile:</strong> ${esc(customer?.phone || "—")}</p>
              <p><strong>Order total:</strong> ${esc(money(order?.total))}</p>
              <p class="meta">${esc(formatDate(proof.created_at))}</p>
              ${orderLinesHtml(itemsByOrder.get(proof.order_id) || [])}
              <div class="action-row">
                <button class="btn btn-approve" type="button" data-proof-action="approve" data-proof-id="${esc(proof.id)}">Approve + streak</button>
                <button class="btn btn-reject" type="button" data-proof-action="reject" data-proof-id="${esc(proof.id)}">Reject</button>
              </div>
            </div>
            <div>
              ${image
                ? `<a href="${esc(image)}" target="_blank" rel="noopener"><img class="proof-image" src="${esc(image)}" alt="Payment screenshot" /></a><p class="meta">Screenshot bada dekhne ke liye photo par tap karo. Link 1 ghante ke liye valid hai.</p>`
                : `<div class="empty-state"><h3>Screenshot load nahi hua</h3><p class="muted">Refresh karke dobara try karo.</p></div>`}
            </div>
          </div>
        </article>`;
    }));
    box.innerHTML = cards.join("");
  } catch (error) {
    box.innerHTML = `<div class="empty-state"><h3>Approvals load nahi hue</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
  }
}

$("#adminApprovals").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-proof-action]");
  if (!button || !state.isAdmin) return;
  const action = button.dataset.proofAction;
  const proofId = button.dataset.proofId;
  const rpc = action === "approve" ? "approve_payment_proof" : "reject_payment_proof";
  await withBusy(button, action === "approve" ? "Approve…" : "Reject…", async () => {
    const { data, error } = await supabaseClient.rpc(rpc, { proof_id: proofId });
    if (error) {
      setMessage("adminMessage", friendlyError(error), "error");
      return;
    }
    const messages = {
      approved_visit_counted: "Payment approve ho gaya aur customer ki streak +1 ho gayi.",
      approved_free_roll_earned: "Payment approve ho gaya — customer ne free roll earn kar liya!",
      approved_no_extra_visit_today: "Payment approve ho gaya. Aaj ki visit pehle hi count ho chuki thi, isliye extra streak nahi badhi.",
      already_reviewed: "Ye proof pehle hi review ho chuka hai.",
      rejected: "Payment proof reject kar diya. Streak nahi badhi.",
    };
    setMessage("adminMessage", messages[data] || "Approval update ho gaya.", "success");
    toast(messages[data] || "Approval update ho gaya");
    await loadAdminApprovals();
  });
});

async function loadAdminCustomers() {
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const box = $("#adminCustomers");
  const { data, error } = await supabaseClient
    .from("customers")
    .select("id, name, phone, verified, verified_at, visits_in_cycle, total_visits, free_rolls_earned, free_rolls_redeemed, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    box.innerHTML = `<div class="empty-state"><h3>Customers load nahi hue</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
    return;
  }
  box.innerHTML = data?.length ? data.map((customer) => `
    <article class="list-card">
      <div class="card-top"><h3>${esc(customer.name)}</h3><span class="status-pill ${customer.verified ? "status-approved" : "status-pending"}">${customer.verified ? "Verified" : "Pending"}</span></div>
      <p><strong>Mobile:</strong> ${esc(customer.phone)}</p>
      <p>Current streak: <strong>${Number(customer.visits_in_cycle) || 0}</strong> • Total visits: <strong>${Number(customer.total_visits) || 0}</strong></p>
      <p>Free rolls earned: <strong>${Number(customer.free_rolls_earned) || 0}</strong> • Redeemed: <strong>${Number(customer.free_rolls_redeemed) || 0}</strong></p>
      <small>${esc(formatDate(customer.created_at))}</small>
    </article>`).join("")
    : `<div class="empty-state"><h3>Abhi koi customer nahi hai</h3><p class="muted">Counter OTP maangne wale customers yahan dikhenge.</p></div>`;
}

async function loadAdminOrders() {
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const box = $("#adminOrders");
  try {
    const { data: orders, error } = await supabaseClient
      .from("orders")
      .select("id, customer_id, total, status, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    if (!orders?.length) {
      box.innerHTML = `<div class="empty-state"><h3>Abhi koi order nahi hai</h3></div>`;
      return;
    }
    const [customers, itemsByOrder] = await Promise.all([
      fetchCustomersByIds(orders.map((order) => order.customer_id)),
      fetchOrderItemsByOrderIds(orders.map((order) => order.id)),
    ]);
    box.innerHTML = orders.map((order) => {
      const customer = customers.get(order.customer_id);
      return `
        <article class="list-card">
          <div class="card-top">
            <h3>${esc(customer?.name || "Customer")}</h3>
            <span class="status-pill status-${esc(order.status)}">${esc(order.status)}</span>
          </div>
          <p><strong>Mobile:</strong> ${esc(customer?.phone || "—")} • <strong>Total:</strong> ${esc(money(order.total))}</p>
          ${orderLinesHtml(itemsByOrder.get(order.id) || [])}
          <small>${esc(formatDate(order.created_at))}</small>
        </article>`;
    }).join("");
  } catch (error) {
    box.innerHTML = `<div class="empty-state"><h3>Orders load nahi hue</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
  }
}

async function loadAdminRatings() {
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const box = $("#adminRatings");
  try {
    const { data: ratings, error } = await supabaseClient
      .from("ratings")
      .select("id, customer_id, stars, comment, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    if (!ratings?.length) {
      box.innerHTML = `<div class="empty-state"><h3>Abhi koi rating nahi hai</h3></div>`;
      return;
    }
    const customers = await fetchCustomersByIds(ratings.map((rating) => rating.customer_id));
    box.innerHTML = ratings.map((rating) => {
      const customer = customers.get(rating.customer_id);
      return `
        <article class="list-card">
          <div class="card-top"><h3>${esc(customer?.name || "Customer")}</h3><span class="stars">${esc(starsText(rating.stars))}</span></div>
          <p class="meta">${esc(customer?.phone || "")}</p>
          ${rating.comment ? `<p>${esc(rating.comment)}</p>` : ""}
          <small>${esc(formatDate(rating.created_at))}</small>
        </article>`;
    }).join("");
  } catch (error) {
    box.innerHTML = `<div class="empty-state"><h3>Ratings load nahi hui</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
  }
}

/* ---------------- Admin menu setting ---------------- */
async function uploadMenuPhoto(file) {
  const path = `menu/${uniqueFileName(file)}`;
  const { error } = await supabaseClient.storage
    .from("menu-photos")
    .upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  const { data } = supabaseClient.storage.from("menu-photos").getPublicUrl(path);
  return data.publicUrl;
}

function parseOptionalPrice(value) {
  if (String(value).trim() === "") return null;
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) throw new Error("Price sahi daalo. Price 0 ya usse zyada hona chahiye.");
  return price;
}

$("#addMenuForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const name = $("#newItemName").value.trim();
  const category = $("#newItemCategory").value.trim() || "Momos";
  const photo = $("#newItemPhoto").files?.[0];
  if (!name) {
    setMessage("adminMessage", "Menu item ka naam daalo.", "error");
    return;
  }
  if (photo) {
    const fileError = validateImageFile(photo, "Menu photo");
    if (fileError) {
      setMessage("adminMessage", fileError, "error");
      return;
    }
  }
  await withBusy($("#addMenuBtn"), "Item add ho raha hai…", async () => {
    try {
      const imageUrl = photo ? await uploadMenuPhoto(photo) : null;
      const { error } = await supabaseClient.from("menu_items").insert({
        name,
        category,
        price: parseOptionalPrice($("#newItemPrice").value),
        image_url: imageUrl,
        is_available: $("#newItemAvailable").checked,
        sort_order: Number.parseInt($("#newItemSort").value, 10) || 0,
      });
      if (error) throw error;
      event.target.reset();
      $("#newItemCategory").value = "Momos";
      $("#newItemSort").value = "0";
      $("#newItemAvailable").checked = true;
      setMessage("adminMessage", "Menu item add ho gaya.", "success");
      await Promise.all([loadAdminMenu(), loadMenu()]);
    } catch (error) {
      setMessage("adminMessage", friendlyError(error), "error");
    }
  });
});

async function loadAdminMenu() {
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const box = $("#adminMenuItems");
  const { data, error } = await supabaseClient
    .from("menu_items")
    .select("id, name, category, price, image_url, is_available, sort_order, created_at")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) {
    box.innerHTML = `<div class="empty-state"><h3>Menu load nahi hua</h3><p class="muted">${esc(friendlyError(error))}</p></div>`;
    return;
  }
  state.adminMenu = data || [];
  box.innerHTML = state.adminMenu.length ? state.adminMenu.map((item) => {
    const image = safeImageUrl(item.image_url);
    return `
      <article class="list-card admin-menu-card">
        ${image
          ? `<img class="admin-menu-thumb" src="${esc(image)}" alt="${esc(item.name)}" loading="lazy" />`
          : `<div class="admin-menu-thumb menu-placeholder">NO PHOTO</div>`}
        <form class="admin-menu-form form-grid" data-item-id="${esc(item.id)}" novalidate>
          <label>Item name<input name="name" type="text" maxlength="80" value="${esc(item.name)}" required /></label>
          <label>Category<input name="category" type="text" maxlength="50" value="${esc(item.category || "Momos")}" required /></label>
          <label>Price (₹)<input name="price" type="number" min="0" step="0.01" value="${item.price === null || item.price === undefined ? "" : esc(item.price)}" placeholder="Price daalo" /></label>
          <label>Sort order<input name="sort_order" type="number" step="1" value="${Number(item.sort_order) || 0}" /></label>
          <label class="wide">Photo change karo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /><small>Photo nahi chuni to purani photo rahegi.</small></label>
          <label class="check-label wide"><input name="is_available" type="checkbox" ${item.is_available ? "checked" : ""} /> Customer menu mein available</label>
          <div class="action-row wide">
            <button class="btn btn-primary" type="submit">Save karo</button>
            <button class="btn btn-danger" type="button" data-delete-menu="${esc(item.id)}">Delete</button>
          </div>
        </form>
      </article>`;
  }).join("")
    : `<div class="empty-state"><h3>Menu empty hai</h3><p class="muted">Upar wale form se pehla item photo aur price ke saath add karo.</p></div>`;
}

$("#adminMenuItems").addEventListener("submit", async (event) => {
  const form = event.target.closest(".admin-menu-form");
  if (!form || !state.isAdmin) return;
  event.preventDefault();
  const itemId = form.dataset.itemId;
  const formData = new FormData(form);
  const name = String(formData.get("name") || "").trim();
  const category = String(formData.get("category") || "").trim() || "Momos";
  const photo = formData.get("photo");
  if (!name) {
    setMessage("adminMessage", "Menu item ka naam daalo.", "error");
    return;
  }
  if (photo && photo.size > 0) {
    const fileError = validateImageFile(photo, "Menu photo");
    if (fileError) {
      setMessage("adminMessage", fileError, "error");
      return;
    }
  }
  const button = form.querySelector('[type="submit"]');
  await withBusy(button, "Save ho raha hai…", async () => {
    try {
      const update = {
        name,
        category,
        price: parseOptionalPrice(formData.get("price")),
        sort_order: Number.parseInt(formData.get("sort_order"), 10) || 0,
        is_available: formData.get("is_available") === "on",
      };
      if (photo && photo.size > 0) update.image_url = await uploadMenuPhoto(photo);
      const { error } = await supabaseClient.from("menu_items").update(update).eq("id", itemId);
      if (error) throw error;
      setMessage("adminMessage", "Menu item save ho gaya.", "success");
      await Promise.all([loadAdminMenu(), loadMenu()]);
    } catch (error) {
      setMessage("adminMessage", friendlyError(error), "error");
    }
  });
});

$("#adminMenuItems").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete-menu]");
  if (!button || !state.isAdmin) return;
  const item = state.adminMenu.find((menuItem) => menuItem.id === button.dataset.deleteMenu);
  if (!window.confirm(`"${item?.name || "Ye item"}" menu se delete kar dein?`)) return;
  await withBusy(button, "Delete…", async () => {
    const { error } = await supabaseClient.from("menu_items").delete().eq("id", button.dataset.deleteMenu);
    if (error) {
      setMessage("adminMessage", friendlyError(error), "error");
      return;
    }
    setMessage("adminMessage", "Menu item delete ho gaya.", "success");
    await Promise.all([loadAdminMenu(), loadMenu()]);
  });
});

/* ---------------- Admin settings ---------------- */
$("#settingsForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.isAdmin || !requireClient("adminMessage")) return;
  const freeRollVisits = Number.parseInt($("#settingFreeRollVisits").value, 10);
  if (!Number.isInteger(freeRollVisits) || freeRollVisits < 1 || freeRollVisits > 100) {
    setMessage("adminMessage", "Free-roll visits 1 se 100 ke beech daalo.", "error");
    return;
  }
  await withBusy($("#saveSettingsBtn"), "Save ho raha hai…", async () => {
    const { data, error } = await supabaseClient
      .from("settings")
      .update({
        free_roll_visits: freeRollVisits,
        shop_open: $("#settingShopOpen").checked,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1)
      .select("free_roll_visits, shop_open")
      .single();
    if (error) {
      setMessage("adminMessage", friendlyError(error), "error");
      return;
    }
    state.settings = data;
    renderSettings();
    renderProfile();
    setMessage("adminMessage", "Shop settings save ho gayi.", "success");
  });
});

/* ---------------- Init ---------------- */
async function init() {
  renderStars();
  renderSettings();
  renderCart();
  if (!supabaseClient) {
    setMessage("menuMessage", "Website backend connect nahi ho paya. Internet check karke page refresh karo.", "error");
    $("#menuGrid").innerHTML = `<div class="empty-state"><h3>Menu load nahi hua</h3><p class="muted">Shop par call karo: 9404370623</p></div>`;
    return;
  }
  await Promise.allSettled([loadSettings(), loadMenu(), loadRatings(), refreshSession()]);
  renderProfile();
  updateAdminVisibility();
}

init();
