import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const config = window.QBC_CONFIG || {};
const firstAdminEmail = "qualitybeddingscollection@gmail.com";
const supabase = config.supabaseUrl && config.supabaseAnonKey
  ? createClient(config.supabaseUrl, config.supabaseAnonKey)
  : null;
const currency = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 0 });
const categories = {
  bedsheets: "Bedsheets",
  duvets: "Duvets",
  comforters: "Comforters",
  blankets: "Blankets",
  pillows: "Pillows",
  "mattress-protectors": "Mattress protectors",
  "door-mats": "Door mats",
  "toilet-mats": "Toilet mats",
  carpets: "Carpets",
  bathrobes: "Bathrobes",
  "indoor-slippers": "Indoor slippers",
  "duvet-covers": "Duvet covers",
  towels: "Towels"
};
function moneyText(value) {
  const amount = Number(value) || 0;
  const usd = Math.round(amount / (Number(config.usdKshRate) || 128));
  return `KSh ${currency.format(amount)} (about $${currency.format(usd)})`;
}

const state = {
  user: null,
  products: [],
  orders: [],
  messages: [],
  previewUrl: null,
  busy: false,
  authorizingUserId: null,
  authorizedUserId: null,
  adminSetupComplete: true,
  firstAdminSetupAvailable: false
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let adminRealtimeChannel = null;
let adminRefreshTimer = null;
let adminRefreshInterval = null;
let adminVisibilityHandler = null;

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function setVisible(selector, visible) {
  $(selector).hidden = !visible;
}

function setStatus(selector, text, isError = false) {
  const element = $(selector);
  element.textContent = text;
  element.classList.toggle("is-error", isError);
}

function isEmailRateLimitError(error) {
  const details = `${error?.code || ""} ${error?.message || ""}`.toLowerCase();
  return details.includes("email rate limit") || details.includes("over_email_send_rate_limit");
}

function emailRateLimitMessage() {
  return "Supabase has temporarily limited email delivery. Don’t request another verification or reset email now. Wait for the limit to clear; signing in does not send email, so try signing in directly once the account is verified.";
}

function toast(message) {
  const element = $("#admin-toast");
  element.textContent = message;
  element.classList.add("is-visible");
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => element.classList.remove("is-visible"), 3200);
}

function emptyMessage(message) {
  return `<div class="admin-empty">${escapeHtml(message)}</div>`;
}

function showLogin() {
  setVisible("#admin-dashboard", false);
  setVisible("#admin-setup", false);
  setVisible("#admin-first-admin", false);
  setVisible("#admin-password-reset", false);
  setVisible("#admin-access-denied", false);
  setVisible("#admin-login", true);
  setVisible("#admin-signout", false);
}

function showPasswordReset(message = "", isError = false) {
  setVisible("#admin-dashboard", false);
  setVisible("#admin-setup", false);
  setVisible("#admin-first-admin", false);
  setVisible("#admin-login", false);
  setVisible("#admin-password-reset", true);
  setVisible("#admin-access-denied", false);
  setVisible("#admin-signout", false);
  setStatus("#password-reset-status", message, isError);
}

function showFirstAdmin(message = "", isError = false) {
  setVisible("#admin-dashboard", false);
  setVisible("#admin-setup", false);
  setVisible("#admin-password-reset", false);
  setVisible("#admin-login", false);
  setVisible("#admin-access-denied", false);
  setVisible("#admin-first-admin", true);
  setVisible("#admin-signout", false);
  setStatus("#first-admin-status", message, isError);
}

function showDashboard() {
  setVisible("#admin-login", false);
  setVisible("#admin-password-reset", false);
  setVisible("#admin-setup", false);
  setVisible("#admin-first-admin", false);
  setVisible("#admin-access-denied", false);
  setVisible("#admin-dashboard", true);
  setVisible("#admin-signout", true);
  const fullName = state.user?.user_metadata?.full_name?.trim().split(/\s+/)[0];
  $("#admin-name").textContent = fullName ? `, ${fullName}` : "";
  if (!$("#admin-variant-rows").children.length) variantRow();
}

function showSetup() {
  setVisible("#admin-login", false);
  setVisible("#admin-password-reset", false);
  setVisible("#admin-dashboard", false);
  setVisible("#admin-first-admin", false);
  setVisible("#admin-access-denied", false);
  setVisible("#admin-signout", false);
  setVisible("#admin-setup", true);
}

function variantRow(variant = {}) {
  const row = document.createElement("div");
  row.className = "admin-variant-row";
  row.innerHTML = `<input type="hidden" name="variantId" value="${escapeHtml(variant.id || "")}">
    <input name="variantSize" aria-label="Size name" placeholder="Size (e.g. Queen)" maxlength="40" required value="${escapeHtml(variant.size || "")}">
    <input name="variantPrice" aria-label="Price in Kenyan shillings" type="number" min="1" step="1" placeholder="Price (KSh)" required value="${escapeHtml(variant.price_ksh ?? "")}">
    <input name="variantStock" aria-label="Available stock" type="number" min="0" step="1" placeholder="Stock" required value="${escapeHtml(variant.stock ?? "")}">
    <button class="remove-variant" type="button" aria-label="Remove size">×</button>`;
  $("#admin-variant-rows").append(row);
}

function resetProductForm() {
  const form = $("#admin-product-form");
  form.reset();
  form.elements.productId.value = "";
  $("#product-form-title").textContent = "Publish a product";
  $("#photo-requirement").textContent = "Required · JPEG, PNG, or WebP · up to 5 MB";
  $("#product-photo").required = true;
  $("#cancel-edit").hidden = true;
  $("#publish-product-button").innerHTML = 'Publish product <span aria-hidden="true">→</span>';
  $("#admin-variant-rows").replaceChildren();
  variantRow();
  setStatus("#product-status", "");
  previewPhoto(null, "");
  $("#publish-product").scrollIntoView({ behavior: "smooth", block: "start" });
}

function previewPhoto(file, existingUrl = "") {
  const image = $("#photo-preview");
  const placeholder = $("#photo-placeholder");
  if (state.previewUrl) {
    URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
  }
  if (file) {
    state.previewUrl = URL.createObjectURL(file);
    image.src = state.previewUrl;
    image.hidden = false;
    placeholder.hidden = true;
    $("#photo-file-name").textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MB · Uploads to Supabase when you publish.`;
    return;
  }
  if (existingUrl) {
    image.src = existingUrl;
    image.hidden = false;
    placeholder.hidden = true;
    $("#photo-file-name").textContent = "Current photo. Choose another image only if you want to replace it.";
    return;
  }
  image.removeAttribute("src");
  image.hidden = true;
  placeholder.hidden = false;
  $("#photo-file-name").textContent = "Images are uploaded to your Supabase product storage when you publish.";
}

async function loadAdminState() {
  const [productsResult, ordersResult, messagesResult] = await Promise.all([
    supabase.from("products").select("id,name,category,description,image_url,badge,is_active,created_at,product_variants(id,size,price_ksh,stock,is_available)").order("created_at", { ascending: false }),
    supabase.from("orders").select("id,order_number,status,total_ksh,created_at,recipient_name,phone,address_line,area,county,notes,order_items(product_name,size,quantity,unit_price_ksh)").order("created_at", { ascending: false }).limit(100),
    supabase.from("contact_messages").select("id,name,email,message,created_at,is_read").order("created_at", { ascending: false }).limit(100)
  ]);
  const error = productsResult.error || ordersResult.error || messagesResult.error;
  if (error) {
    console.error(error);
    throw new Error("Some dashboard data could not be loaded. Please check your Supabase permissions and refresh.");
  }
  state.products = productsResult.data || [];
  state.orders = ordersResult.data || [];
  state.messages = messagesResult.data || [];
  renderDashboard();
}

function startAdminUpdates() {
  if (!adminRealtimeChannel) {
    const scheduleRefresh = () => {
      clearTimeout(adminRefreshTimer);
      adminRefreshTimer = setTimeout(() => {
        if (!state.authorizedUserId || document.visibilityState !== "visible") return;
        loadAdminState().catch((error) => {
          console.error("Live dashboard refresh failed:", error);
          toast("The dashboard couldn't refresh. Try the Refresh button.");
        });
      }, 200);
    };
    adminRealtimeChannel = supabase.channel("admin-live-dashboard");
    ["products", "product_variants", "orders", "contact_messages"].forEach((table) => {
      adminRealtimeChannel.on("postgres_changes", { event: "*", schema: "public", table }, scheduleRefresh);
    });
    adminRealtimeChannel.subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.warn("Live admin updates are unavailable; automatic refresh will retry.");
      }
    });
  }
  if (!adminRefreshInterval) {
    adminRefreshInterval = window.setInterval(() => {
      if (!state.authorizedUserId || document.visibilityState !== "visible") return;
      loadAdminState().catch((error) => {
        console.error("Periodic dashboard refresh failed:", error);
      });
    }, 60000);
  }
  if (!adminVisibilityHandler) {
    adminVisibilityHandler = () => {
      if (!state.authorizedUserId || document.visibilityState !== "visible") return;
      loadAdminState().catch((error) => {
        console.error("Dashboard refresh after returning to the page failed:", error);
      });
    };
    document.addEventListener("visibilitychange", adminVisibilityHandler);
  }
}

function stopAdminUpdates() {
  if (adminRealtimeChannel) {
    supabase.removeChannel(adminRealtimeChannel);
    adminRealtimeChannel = null;
  }
  clearInterval(adminRefreshInterval);
  adminRefreshInterval = null;
}

function renderDashboard() {
  const liveProducts = state.products.filter((item) => item.is_active).length;
  const pendingOrders = state.orders.filter((item) => item.status === "pending").length;
  const unreadMessages = state.messages.filter((item) => !item.is_read).length;
  $("#stat-products").textContent = liveProducts;
  $("#stat-orders").textContent = pendingOrders;
  $("#stat-messages").textContent = unreadMessages;
  renderProducts($("#admin-product-search").value);
  renderOrders();
  renderMessages();
}

function renderProducts(query = "") {
  const list = $("#admin-product-list");
  const needle = query.trim().toLowerCase();
  const products = state.products.filter((item) => `${item.name} ${item.category}`.toLowerCase().includes(needle));
  if (!products.length) {
    list.innerHTML = emptyMessage(needle ? "No products match that search." : "No products yet. Upload your first product photo above to get started.");
    return;
  }
  list.innerHTML = products.map((product) => {
    const variants = product.product_variants || [];
    const prices = variants.map((item) => Number(item.price_ksh)).filter((price) => price > 0);
    const lowPrice = prices.length ? Math.min(...prices) : 0;
    const stock = variants.reduce((sum, item) => sum + Number(item.stock || 0), 0);
    const priceText = lowPrice ? `From ${moneyText(lowPrice)}` : "No sizes or prices";
    return `<article class="admin-product-row">
      <div class="admin-product-summary">
        <img src="${escapeHtml(product.image_url)}" alt="" loading="lazy">
        <div><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(categories[product.category] || product.category)} · ${variants.length} size${variants.length === 1 ? "" : "s"} · ${priceText} · ${stock} in stock · ${product.is_active ? "Live" : "Archived"}</small></div>
      </div>
      <div class="admin-row-actions">
        <button class="small-button" type="button" data-edit-product="${escapeHtml(product.id)}">Edit</button>
        <button class="small-button ${product.is_active ? "is-danger" : ""}" type="button" data-toggle-product="${escapeHtml(product.id)}" data-active="${product.is_active}">${product.is_active ? "Archive" : "Publish"}</button>
      </div>
    </article>`;
  }).join("");
}

function renderOrders() {
  const list = $("#admin-order-list");
  if (!state.orders.length) {
    list.innerHTML = emptyMessage("No customer orders yet. New cash-on-delivery orders will appear here.");
    return;
  }
  list.innerHTML = state.orders.map((order) => {
    const items = (order.order_items || []).map((item) => `${item.quantity} × ${escapeHtml(item.product_name)} · ${escapeHtml(item.size)} · ${escapeHtml(moneyText(item.unit_price_ksh))}`).join("<br>");
    const statuses = ["pending", "confirmed", "dispatched", "delivered", "cancelled"];
    return `<article class="admin-order-card">
      <div class="admin-order-head"><div><strong>${escapeHtml(order.order_number || order.id.slice(0, 8))} · ${escapeHtml(moneyText(order.total_ksh))}</strong><div class="admin-order-meta">${escapeHtml(new Date(order.created_at).toLocaleString("en-KE"))}</div></div>
        <label><span class="visually-hidden">Update order status</span><select class="admin-order-select" data-order-status="${escapeHtml(order.id)}" data-current-status="${escapeHtml(order.status)}">${statuses.map((status) => `<option value="${status}" ${status === order.status ? "selected" : ""}>${escapeHtml(status[0].toUpperCase() + status.slice(1))}</option>`).join("")}</select></label>
      </div>
      <p>${items}<br><br><strong>${escapeHtml(order.recipient_name)}</strong> · <a href="tel:${encodeURIComponent(order.phone)}">${escapeHtml(order.phone)}</a><br>${escapeHtml(order.address_line)}, ${escapeHtml(order.area)}, ${escapeHtml(order.county)}${order.notes ? `<br>Delivery note: ${escapeHtml(order.notes)}` : ""}</p>
    </article>`;
  }).join("");
}

function renderMessages() {
  const list = $("#admin-message-list");
  if (!state.messages.length) {
    list.innerHTML = emptyMessage("No customer messages yet.");
    return;
  }
  list.innerHTML = state.messages.map((message) => `<article class="admin-message-card">
    <div class="admin-message-head"><div><strong>${escapeHtml(message.name)}${message.is_read ? "" : " · New message"}</strong><div class="admin-order-meta">${escapeHtml(new Date(message.created_at).toLocaleString("en-KE"))}</div></div>${message.is_read ? "" : `<button class="small-button" type="button" data-mark-message="${escapeHtml(message.id)}">Mark as read</button>`}</div>
    <p><a href="mailto:${encodeURIComponent(message.email)}">${escapeHtml(message.email)}</a><br>${escapeHtml(message.message)}</p>
  </article>`).join("");
}

function editProduct(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) {
    toast("That product isn't available in the dashboard. Refresh and try again.");
    return;
  }
  const form = $("#admin-product-form");
  form.elements.productId.value = product.id;
  form.elements.name.value = product.name;
  form.elements.category.value = product.category;
  form.elements.description.value = product.description || "";
  form.elements.badge.value = product.badge || "";
  $("#product-form-title").textContent = "Edit product";
  $("#photo-requirement").textContent = "Optional · Leave empty to keep the current photo.";
  $("#product-photo").required = false;
  $("#cancel-edit").hidden = false;
  $("#publish-product-button").innerHTML = 'Save product changes <span aria-hidden="true">→</span>';
  $("#admin-variant-rows").replaceChildren();
  const variants = product.product_variants || [];
  if (variants.length) variants.forEach((variant) => variantRow(variant));
  else variantRow();
  previewPhoto(null, product.image_url);
  setStatus("#product-status", "You can update the listing details, size prices, or stock.");
  $("#publish-product").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitProduct(event) {
  event.preventDefault();
  if (state.busy) return;
  const form = event.currentTarget;
  const data = new FormData(form);
  const id = data.get("productId") || null;
  const photo = data.get("photo");
  const existing = id ? state.products.find((product) => product.id === id) : null;
  const variants = $$(".admin-variant-row", form).map((row) => ({
    id: $("[name=variantId]", row).value || null,
    size: $("[name=variantSize]", row).value.trim(),
    price_ksh: Number($("[name=variantPrice]", row).value),
    stock: Number($("[name=variantStock]", row).value)
  }));
  const names = variants.map((item) => item.size.toLocaleLowerCase());
  if (variants.length < 1 || variants.length > 30 || variants.some((item) => !item.size || !Number.isSafeInteger(item.price_ksh) || item.price_ksh < 1 || !Number.isSafeInteger(item.stock) || item.stock < 0) || new Set(names).size !== names.length) {
    setStatus("#product-status", "Add between 1 and 30 sizes. Size names must be unique; prices and stock must be whole numbers.", true);
    return;
  }
  if (photo.size && (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 5 * 1024 * 1024)) {
    setStatus("#product-status", "Choose a JPEG, PNG, or WebP photo under 5 MB.", true);
    return;
  }
  if (!existing && !photo.size) {
    setStatus("#product-status", "Choose a product photo before publishing.", true);
    return;
  }
  state.busy = true;
  const button = $("#publish-product-button");
  button.disabled = true;
  button.textContent = photo.size ? "Uploading photo and publishing…" : "Saving product…";
  setStatus("#product-status", "Your photo will be stored in Supabase and the listing will go live after it saves.");
  let uploadedPath = null;
  let newImageUrl = existing?.image_url || "";
  try {
    if (photo.size) {
      const extension = photo.name.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      uploadedPath = `${state.user.id}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage.from("product-images").upload(uploadedPath, photo, { contentType: photo.type, upsert: false });
      if (upload.error) {
        console.error(upload.error);
        setStatus("#product-status", "Photo upload failed. Check your connection and try again.", true);
        return;
      }
      newImageUrl = supabase.storage.from("product-images").getPublicUrl(uploadedPath).data.publicUrl;
    }
    const result = await supabase.rpc("admin_upsert_product", {
      p_product_id: id,
      p_name: data.get("name").trim(),
      p_category: data.get("category"),
      p_description: data.get("description").trim() || null,
      p_image_url: newImageUrl,
      p_badge: data.get("badge").trim() || null,
      p_variants: variants
    });
    if (result.error) {
      console.error(result.error);
      if (uploadedPath) {
        const cleanup = await supabase.storage.from("product-images").remove([uploadedPath]);
        if (cleanup.error) console.error("Could not remove the unpublished product photo:", cleanup.error);
      }
      setStatus("#product-status", "The product could not be published. Your live listing was not changed. Check the details and try again.", true);
      return;
    }
    const savedProductId = result.data || id;
    if (savedProductId) {
      form.elements.productId.value = savedProductId;
      $("#product-form-title").textContent = "Edit product";
      $("#photo-requirement").textContent = "Optional · Leave empty to keep the current photo.";
      $("#product-photo").required = false;
      $("#cancel-edit").hidden = false;
    }
    if (uploadedPath && existing?.image_url) {
      const oldPath = storagePathFromPublicUrl(existing.image_url);
      if (oldPath) {
        try {
          const cleanup = await supabase.storage.from("product-images").remove([oldPath]);
          if (cleanup.error) console.error("The product is live, but its previous photo could not be removed:", cleanup.error);
        } catch (error) {
          console.error("The product is live, but its previous photo could not be removed:", error);
        }
      }
    }
    try {
      await loadAdminState();
      const savedProduct = state.products.find((product) => product.id === savedProductId);
      const savedVariants = savedProduct?.product_variants || [];
      const variantsPersisted = savedProduct
        && savedVariants.length === variants.length
        && variants.every((submitted) => {
          const saved = savedVariants.find((variant) => variant.size.toLocaleLowerCase() === submitted.size.toLocaleLowerCase());
          return saved
            && Number(saved.price_ksh) === submitted.price_ksh
            && Number(saved.stock) === submitted.stock
            && Boolean(saved.is_available) === (submitted.stock > 0);
        });
      if (!variantsPersisted) {
        setStatus("#product-status", "The product saved, but its size, price, or stock rows did not persist. Run supabase-inventory-availability-fix.sql in Supabase, then save again.", true);
        return;
      }
      resetProductForm();
      toast(existing ? "Product updated and live in your shop." : "Product published and live in your shop.");
    } catch (error) {
      console.error(error);
      setStatus("#product-status", "The product was saved, but the dashboard could not refresh. Reload to see the live listing.", true);
    }
  } catch (error) {
    console.error("Product upload or save failed:", error);
    if (uploadedPath) {
      try {
        const cleanup = await supabase.storage.from("product-images").remove([uploadedPath]);
        if (cleanup.error) console.error("Could not remove the unpublished product photo:", cleanup.error);
      } catch (cleanupError) {
        console.error("Could not remove the unpublished product photo:", cleanupError);
      }
    }
    setStatus("#product-status", "We couldn't confirm the save. Check the product list before trying again.", true);
  } finally {
    finishSaving();
  }
}

function finishSaving() {
  state.busy = false;
  $("#publish-product-button").disabled = false;
  if ($("#admin-product-form").elements.productId.value) $("#publish-product-button").innerHTML = 'Save product changes <span aria-hidden="true">→</span>';
  else $("#publish-product-button").innerHTML = 'Publish product <span aria-hidden="true">→</span>';
}

function storagePathFromPublicUrl(url) {
  try {
    const parsed = new URL(url);
    const marker = "/storage/v1/object/public/product-images/";
    const index = parsed.pathname.indexOf(marker);
    return index < 0 ? null : decodeURIComponent(parsed.pathname.slice(index + marker.length));
  } catch {
    return null;
  }
}

async function setProductActive(productId, active) {
  const { error } = await supabase.from("products").update({ is_active: active }).eq("id", productId);
  if (error) {
    console.error(error);
    toast("Product status couldn't be changed. Please try again.");
    return;
  }
  try {
    await loadAdminState();
    toast(active ? "Product published in your shop." : "Product archived from your shop.");
  } catch (error) {
    console.error(error);
    toast("The product status was saved, but the dashboard could not refresh.");
  }
}

async function updateOrderStatus(select) {
  const previous = select.dataset.currentStatus;
  select.disabled = true;
  const { error } = await supabase.rpc("admin_update_order_status", { p_order_id: select.dataset.orderStatus, p_status: select.value });
  select.disabled = false;
  if (error) {
    console.error(error);
    select.value = previous;
    toast("Order status couldn't be updated.");
    return;
  }
  select.dataset.currentStatus = select.value;
  try {
    await loadAdminState();
    toast("Order status updated.");
  } catch (error) {
    console.error(error);
    toast("Order status was saved, but the dashboard could not refresh.");
  }
}

async function markMessageRead(messageId) {
  const { error } = await supabase.from("contact_messages").update({ is_read: true }).eq("id", messageId);
  if (error) {
    console.error(error);
    toast("Message couldn't be marked as read.");
    return;
  }
  try {
    await loadAdminState();
  } catch (error) {
    console.error(error);
    toast("Message was marked as read, but the dashboard could not refresh.");
  }
}

async function authorizeUser(user) {
  if (state.authorizingUserId === user.id || state.authorizedUserId === user.id) return;
  state.authorizingUserId = user.id;
  state.user = user;
  let data;
  let error;
  try {
    ({ data, error } = await supabase.from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle());
  } catch (requestError) {
    console.error(requestError);
    state.authorizingUserId = null;
    showLogin();
    setStatus("#login-status", "Administrator access could not be checked. Please refresh and try again.", true);
    return;
  }
  if (error) {
    console.error(error);
    state.authorizingUserId = null;
    showLogin();
    setStatus("#login-status", "Administrator access could not be checked. Please refresh and try again.", true);
    return;
  }
  if (data?.role !== "admin" && !state.adminSetupComplete && state.firstAdminSetupAvailable && user.email?.toLowerCase() === firstAdminEmail) {
    try {
      const { data: claimed, error: claimError } = await supabase.rpc("admin_claim_first_slot");
      if (claimError) {
        console.error(claimError);
      } else if (claimed) {
        state.adminSetupComplete = true;
        data = { role: "admin" };
      }
    } catch (claimError) {
      console.error("One-time admin claim failed:", claimError);
    }
  }
  if (data?.role !== "admin") {
    const accessMessage = !state.adminSetupComplete && state.firstAdminSetupAvailable
      ? user.email?.toLowerCase() === firstAdminEmail
        ? "Verify qualitybeddingscollection@gmail.com, then sign in again to finish the one-time setup."
        : "The first administrator must sign in with the verified qualitybeddingscollection@gmail.com account."
      : "This account does not have administrator access.";
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) console.error("Could not sign out a non-admin account:", signOutError);
    } catch (signOutError) {
      console.error("Could not sign out a non-admin account:", signOutError);
    }
    state.user = null;
    state.authorizingUserId = null;
    state.authorizedUserId = null;
    stopAdminUpdates();
    showLogin();
    setStatus("#login-status", accessMessage, true);
    return;
  }
  state.authorizedUserId = user.id;
  state.authorizingUserId = null;
  showDashboard();
  startAdminUpdates();
  try {
    await loadAdminState();
  } catch (error) {
    console.error(error);
    toast(error.message);
  }
}

async function bindEvents() {
  $("#show-admin-login").addEventListener("click", () => {
    showLogin();
    $("#admin-login-form").elements.email.value = firstAdminEmail;
  });
  $("#admin-forgot-password").addEventListener("click", () => {
    showPasswordReset();
    $("#admin-password-reset-form").elements.email.value =
      $("#admin-login-form").elements.email.value.trim() || firstAdminEmail;
  });
  $("#back-to-admin-login").addEventListener("click", () => showLogin());
  $("#admin-password-reset-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const email = new FormData(form).get("email").trim();
    const button = $("button[type=submit]", form);
    button.disabled = true;
    setStatus("#password-reset-status", "Sending a secure reset link…");
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin
      });
      if (error) throw error;
      setStatus("#password-reset-status", "If an account exists for that email, a secure reset link is on its way.");
    } catch (error) {
      console.error("Admin password reset request failed:", error);
      setStatus("#password-reset-status", isEmailRateLimitError(error)
        ? emailRateLimitMessage()
        : error.message || "We couldn't send the reset link. Please try again.", true);
    } finally {
      button.disabled = false;
    }
  });
  $("#admin-resend-confirmation").addEventListener("click", async () => {
    const email = $("#admin-login-form").elements.email.value.trim() || firstAdminEmail;
    setStatus("#login-status", "Requesting a verification email…");
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email });
      if (error) throw error;
      setStatus("#login-status", "If this account needs verification, a confirmation email is on its way.");
    } catch (error) {
      console.error("Admin verification email request failed:", error);
      setStatus("#login-status", isEmailRateLimitError(error)
        ? emailRateLimitMessage()
        : error.message || "We couldn't resend the verification email. Please try again.", true);
    }
  });
  $("#admin-first-admin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const button = $("button[type=submit]", form);
    button.disabled = true;
    setStatus("#first-admin-status", "Creating your one-time administrator account…");
    try {
      const setup = await supabase.rpc("admin_setup_complete");
      if (setup.error) throw setup.error;
      if (setup.data) {
        state.adminSetupComplete = true;
        showLogin();
        $("#admin-login-form").elements.email.value = firstAdminEmail;
        setStatus("#login-status", "The one-time admin account already exists. Sign in to continue.");
        return;
      }
      const { data: result, error } = await supabase.auth.signUp({
        email: firstAdminEmail,
        password: data.get("password"),
        options: {
          data: { full_name: data.get("fullName").trim() },
          emailRedirectTo: new URL("admin.html", window.location.href).href
        }
      });
      if (error) throw error;
      if (!result.session && result.user && Array.isArray(result.user.identities) && result.user.identities.length === 0) {
        showLogin();
        $("#admin-login-form").elements.email.value = firstAdminEmail;
        setStatus("#login-status", "An account already exists for this email. Sign in using its existing password, or use Forgot password to set a new one.");
        return;
      }
      if (result.session && result.user) {
        await authorizeUser(result.user);
        return;
      }
      showLogin();
      $("#admin-login-form").elements.email.value = firstAdminEmail;
      setStatus("#login-status", `Account created. Verify ${firstAdminEmail} from your inbox, then sign in here to finish setup.`);
    } catch (error) {
      console.error("One-time admin account creation failed:", error);
      showFirstAdmin(error.message || "We couldn't create the admin account. Please try again.", true);
    } finally {
      button.disabled = false;
    }
  });
  $("#admin-login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const button = $("button[type=submit]", event.currentTarget);
    button.disabled = true;
    setStatus("#login-status", "Signing in…");
    try {
      const { data: result, error } = await supabase.auth.signInWithPassword({
        email: data.get("email").trim(),
        password: data.get("password")
      });
      if (error) {
        console.error(error);
        const message = error.code === "email_not_confirmed"
          ? "This account's email is not verified yet. Check your inbox or request a new verification email."
          : isEmailRateLimitError(error)
            ? emailRateLimitMessage()
          : error.code === "invalid_credentials"
            ? "Supabase could not verify this email and password. If this account already existed, use Forgot password to set a new password."
            : `Sign-in failed: ${error.message || "Please try again."}`;
        setStatus("#login-status", message, true);
        return;
      }
      await authorizeUser(result.user);
    } catch (error) {
      console.error("Admin sign-in request failed:", error);
      setStatus("#login-status", "We couldn't connect to the account service. Please try again.", true);
    } finally {
      button.disabled = false;
    }
  });
  $("#admin-signout").addEventListener("click", async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error(error);
      toast("Sign out failed. Please try again.");
      return;
    }
    state.user = null;
    state.authorizedUserId = null;
    stopAdminUpdates();
    showLogin();
  });
  $("#access-signout").addEventListener("click", async () => {
    await supabase.auth.signOut();
    state.user = null;
    state.authorizedUserId = null;
    stopAdminUpdates();
    showLogin();
  });
  $("#add-admin-variant").addEventListener("click", () => variantRow());
  $("#admin-variant-rows").addEventListener("click", (event) => {
    const remove = event.target.closest(".remove-variant");
    if (!remove) return;
    if ($$(".admin-variant-row").length === 1) {
      toast("Every published product needs at least one size.");
      return;
    }
    remove.closest(".admin-variant-row").remove();
  });
  $("#product-photo").addEventListener("change", (event) => {
    const file = event.currentTarget.files[0];
    if (file) previewPhoto(file);
    else {
      const product = state.products.find((item) => item.id === $("#admin-product-form").elements.productId.value);
      previewPhoto(null, product?.image_url || "");
    }
  });
  $("#admin-product-form").addEventListener("submit", submitProduct);
  $("#cancel-edit").addEventListener("click", resetProductForm);
  $("#admin-product-search").addEventListener("input", (event) => renderProducts(event.currentTarget.value));
  $("#admin-product-list").addEventListener("click", (event) => {
    const edit = event.target.closest("[data-edit-product]");
    const toggle = event.target.closest("[data-toggle-product]");
    if (edit) editProduct(edit.dataset.editProduct);
    if (toggle) setProductActive(toggle.dataset.toggleProduct, toggle.dataset.active !== "true");
  });
  $("#admin-order-list").addEventListener("change", (event) => {
    const select = event.target.closest("[data-order-status]");
    if (select) updateOrderStatus(select);
  });
  $("#admin-message-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-mark-message]");
    if (button) markMessageRead(button.dataset.markMessage);
  });
  $("#refresh-orders").addEventListener("click", async () => {
    try {
      await loadAdminState();
      toast("Dashboard refreshed.");
    } catch (error) {
      console.error(error);
      toast(error.message);
    }
  });
  $$(".admin-tabs a").forEach((link) => link.addEventListener("click", () => {
    $$(".admin-tabs a").forEach((item) => item.classList.toggle("is-current", item === link));
  }));
  supabase.auth.onAuthStateChange((_event, session) => {
    if (!session?.user) {
      state.user = null;
      state.authorizedUserId = null;
      state.authorizingUserId = null;
      stopAdminUpdates();
      showLogin();
    } else {
      setTimeout(() => authorizeUser(session.user), 0);
    }
  });
}

async function init() {
  if (!supabase) {
    showSetup();
    return;
  }
  let setup;
  try {
    setup = await supabase.rpc("admin_setup_complete");
  } catch (error) {
    console.error("One-time admin setup status could not be checked:", error);
  }
  if (!setup || setup.error) {
    if (setup?.error) console.error("One-time admin setup status could not be checked:", setup.error);
    state.firstAdminSetupAvailable = false;
    state.adminSetupComplete = true;
  } else {
    state.firstAdminSetupAvailable = true;
    state.adminSetupComplete = Boolean(setup.data);
  }
  await bindEvents();
  let data;
  let error;
  try {
    ({ data, error } = await supabase.auth.getSession());
  } catch (sessionError) {
    console.error("Could not check the current sign-in:", sessionError);
    showLogin();
    setStatus("#login-status", "We couldn't check your sign-in. Refresh the page to try again.", true);
    return;
  }
  if (error) {
    console.error(error);
    showLogin();
    setStatus("#login-status", "We couldn't check your sign-in. Refresh the page to try again.", true);
    return;
  }
  if (data.session?.user) await authorizeUser(data.session.user);
  else if (!state.adminSetupComplete && state.firstAdminSetupAvailable) showFirstAdmin();
  else {
    showLogin();
    if (!state.firstAdminSetupAvailable) {
      setStatus("#login-status", "Run supabase-admin-setup.sql in Supabase to enable one-time admin setup and live updates.", true);
    }
  }
}

init();
