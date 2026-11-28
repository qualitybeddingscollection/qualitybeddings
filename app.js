import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const config = window.QBC_CONFIG || {};
const currency = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 0 });
const state = {
  supabase: null,
  products: [],
  adminProducts: [],
  cart: loadCart(),
  favorites: new Set(),
  category: "all",
  user: null,
  isAdmin: false,
  editingProductId: null,
  authMode: "signin",
  productRefreshPromise: null,
  productRefreshRequested: false,
  productRefreshAt: 0
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let catalogChannel = null;
let catalogRefreshTimer = null;
const elements = {
  grid: $("#product-grid"),
  notice: $("#setup-notice"),
  dialog: $("#app-dialog"),
  dialogContent: $("#dialog-content"),
  cart: $("#cart-drawer"),
  cartItems: $("#cart-items"),
  toast: $("#toast")
};

function money(value) {
  const amount = Number(value) || 0;
  const usd = Math.round(amount / (Number(config.usdKshRate) || 128));
  return `KSh ${currency.format(amount)} <small>($${currency.format(usd)} approx.)</small>`;
}

function moneyText(value) {
  const amount = Number(value) || 0;
  const usd = Math.round(amount / (Number(config.usdKshRate) || 128));
  return `KSh ${currency.format(amount)} (about $${currency.format(usd)})`;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem("qbc-cart") || "[]");
    return Array.isArray(saved)
      ? saved.filter((item) => item && item.variantId && item.productId && Number(item.quantity) > 0).slice(0, 50).map((item) => ({
        ...item,
        quantity: Math.min(99, Math.max(1, Math.floor(Number(item.quantity)))),
        price: Math.max(0, Number(item.price) || 0)
      }))
      : [];
  } catch {
    return [];
  }
}

function saveCart() {
  localStorage.setItem("qbc-cart", JSON.stringify(state.cart));
  renderCart();
}

function formatCategory(category = "") {
  return category.replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function imageUrl(product) {
  return product.image_url || "https://images.unsplash.com/photo-1631049307264-da0ec9d70304?auto=format&fit=crop&w=800&q=80";
}

function setNotice(text, visible = true) {
  elements.notice.replaceChildren();
  elements.notice.textContent = text;
  elements.notice.hidden = !visible;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  clearTimeout(showToast.timeout);
  showToast.timeout = setTimeout(() => elements.toast.classList.remove("is-visible"), 2800);
}

function currentProducts() {
  const query = $("#product-search").value.trim().toLowerCase();
  const size = $("#size-filter").value.toLowerCase();
  const sort = $("#sort-products").value;
  let items = state.products.filter((product) => {
    const matchesCategory = state.category === "all" || product.category === state.category;
    const matchesQuery = !query || `${product.name} ${product.description || ""} ${product.category}`.toLowerCase().includes(query);
    const variants = product.product_variants || [];
    const matchesSize = !size || variants.some((variant) => variant.size.toLowerCase() === size);
    return product.is_active && matchesCategory && matchesQuery && matchesSize;
  });
  if (sort === "price-low") items.sort((a, b) => minPrice(a) - minPrice(b));
  if (sort === "price-high") items.sort((a, b) => minPrice(b) - minPrice(a));
  if (sort === "name") items.sort((a, b) => a.name.localeCompare(b.name));
  return items;
}

function minPrice(product) {
  const variants = (product.product_variants || []).filter((variant) => variant.is_available);
  return variants.length ? Math.min(...variants.map((variant) => Number(variant.price_ksh))) : 0;
}

function renderProducts() {
  const products = currentProducts();
  if (!state.supabase) {
    elements.grid.innerHTML = `<div class="empty-state"><p>Our collection is getting ready.</p><p>Connect the store to Supabase to publish products.</p></div>`;
    return;
  }
  if (!products.length) {
    elements.grid.innerHTML = `<div class="empty-state"><p>No pieces found just yet.</p><p>Try a different size or category, or check back soon.</p></div>`;
    return;
  }
  elements.grid.innerHTML = products.map((product) => {
    const variants = (product.product_variants || []).filter((variant) => variant.is_available);
    const inStock = variants.length > 0;
    const isFavorite = state.favorites.has(product.id);
    return `<article class="product-card">
      <div class="product-image-wrap">
        <img class="product-image" src="${escapeHtml(imageUrl(product))}" alt="${escapeHtml(product.name)}" loading="lazy">
        ${product.badge ? `<span class="product-badge">${escapeHtml(product.badge)}</span>` : ""}
        <button class="favorite-button ${isFavorite ? "is-favorite" : ""}" type="button" data-favorite="${escapeHtml(product.id)}" aria-label="${isFavorite ? "Remove from" : "Add to"} favourites">${isFavorite ? "♥" : "♡"}</button>
      </div>
      <div class="product-info">
        <p class="product-category">${escapeHtml(formatCategory(product.category))}</p>
        <h3 class="product-title">${escapeHtml(product.name)}</h3>
        <p class="product-price">${inStock ? money(minPrice(product)) : "Currently unavailable"}</p>
        <select class="product-size" data-size-for="${escapeHtml(product.id)}" aria-label="Choose a size for ${escapeHtml(product.name)}" ${inStock ? "" : "disabled"}>
          ${inStock ? variants.map((variant) => `<option value="${escapeHtml(variant.id)}">${escapeHtml(variant.size)} · KSh ${currency.format(variant.price_ksh)} (about $${currency.format(Math.round(Number(variant.price_ksh) / (Number(config.usdKshRate) || 128)))})</option>`).join("") : `<option>No sizes available</option>`}
        </select>
        <button class="add-button" type="button" data-add="${escapeHtml(product.id)}" ${inStock ? "" : "disabled"}>${inStock ? "Add to bag" : "Out of stock"} <span aria-hidden="true">→</span></button>
      </div>
    </article>`;
  }).join("");
}

function updateSizeOptions() {
  const select = $("#size-filter");
  const selected = select.value;
  const known = ["Single", "Double", "Queen", "King"];
  const sizes = new Set(state.products.flatMap((product) => (product.product_variants || []).filter((variant) => variant.is_available).map((variant) => variant.size)));
  const options = [...known.filter((size) => sizes.has(size)), ...[...sizes].filter((size) => !known.includes(size)).sort((a, b) => a.localeCompare(b))];
  select.innerHTML = `<option value="">All sizes</option>${options.map((size) => `<option value="${escapeHtml(size)}">${escapeHtml(size)}</option>`).join("")}`;
  if (options.includes(selected)) select.value = selected;
}

function renderCart() {
  const count = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  $("#cart-count").textContent = count;
  $("#drawer-count").textContent = count ? `(${count})` : "";
  const total = state.cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  $("#cart-total").textContent = moneyText(total);
  if (!state.cart.length) {
    elements.cartItems.innerHTML = `<div class="cart-empty">Your bag is waiting<br>for something lovely.</div>`;
    return;
  }
  elements.cartItems.innerHTML = state.cart.map((item) => `<article class="cart-item">
    <img src="${escapeHtml(item.image)}" alt="">
    <div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.size)} · ${moneyText(item.price)}</p>
      <div class="quantity-control"><button type="button" data-quantity="-1" data-variant="${escapeHtml(item.variantId)}" aria-label="Reduce quantity">−</button><span>${item.quantity}</span><button type="button" data-quantity="1" data-variant="${escapeHtml(item.variantId)}" aria-label="Increase quantity">+</button></div>
    </div>
    <div><span class="cart-item-price">${escapeHtml(moneyText(item.price * item.quantity))}</span><button class="cart-remove" type="button" data-remove="${escapeHtml(item.variantId)}">Remove</button></div>
  </article>`).join("");
}

function openCart() {
  elements.cart.classList.add("is-open");
  elements.cart.setAttribute("aria-hidden", "false");
  $("#drawer-scrim").classList.add("is-open");
  document.body.classList.add("drawer-open");
}

function closeCart() {
  elements.cart.classList.remove("is-open");
  elements.cart.setAttribute("aria-hidden", "true");
  $("#drawer-scrim").classList.remove("is-open");
  document.body.classList.remove("drawer-open");
}

function openDialog(markup) {
  elements.dialogContent.innerHTML = markup;
  const title = $(".dialog-title", elements.dialogContent);
  if (title) title.id = "dialog-title";
  if (!elements.dialog.open) elements.dialog.showModal();
}

function closeDialog() {
  if (elements.dialog.open) elements.dialog.close();
}

function authForm(mode = "signin", message = "", isError = false) {
  state.authMode = mode;
  const signup = mode === "signup";
  return `<h2 class="dialog-title">${signup ? "Create your account" : "Welcome back"}</h2>
    <p class="dialog-lead">${signup ? "Save your favourites, delivery details, and order history in one cosy place." : "Sign in to see your orders and saved favourites."}</p>
    <form class="form-stack" id="auth-form">
      ${signup ? `<label class="form-field">Full name<input name="fullName" autocomplete="name" required maxlength="100"></label>` : ""}
      <label class="form-field">Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
      <label class="form-field">Password<input name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" minlength="8" required></label>
      <button class="button button-dark form-submit" type="submit">${signup ? "Create account" : "Sign in"} <span aria-hidden="true">→</span></button>
    </form>
    ${message ? `<p class="message ${isError ? "error" : ""}" role="${isError ? "alert" : "status"}">${escapeHtml(message)}</p>` : ""}
    ${signup ? "" : `<p class="form-switch"><button type="button" data-auth-reset>Forgot your password?</button></p>`}
    <p class="form-switch">${signup ? "Already have an account?" : "New around here?"} <button type="button" data-auth-mode="${signup ? "signin" : "signup"}">${signup ? "Sign in" : "Create an account"}</button></p>`;
}

function passwordResetForm(message = "") {
  return `<h2 class="dialog-title">Reset your password</h2><p class="dialog-lead">Enter your account email and we’ll send a secure reset link.</p>
    <form class="form-stack" id="password-reset-form"><label class="form-field">Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
      <button class="button button-dark form-submit" type="submit">Send reset link <span aria-hidden="true">→</span></button></form>
    ${message ? `<p class="message" role="status">${escapeHtml(message)}</p>` : ""}
    <p class="form-switch"><button type="button" data-auth-mode="signin">Back to sign in</button></p>`;
}

function passwordUpdateForm(message = "") {
  return `<h2 class="dialog-title">Choose a new password</h2><p class="dialog-lead">Use at least eight characters for your new password.</p>
    <form class="form-stack" id="password-update-form"><label class="form-field">New password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
      <button class="button button-dark form-submit" type="submit">Update password <span aria-hidden="true">→</span></button></form>
    ${message ? `<p class="message" role="status">${escapeHtml(message)}</p>` : ""}`;
}

async function loadAccount() {
  if (!state.user || !state.supabase) return;
  const [{ data: favoriteRows, error: favError }, { data: addresses, error: addressError }, { data: orders, error: orderError }, { data: role, error: roleError }] = await Promise.all([
    state.supabase.from("favorites").select("product_id").eq("user_id", state.user.id),
    state.supabase.from("saved_addresses").select("id,label,recipient_name,phone,address_line,area,county").eq("user_id", state.user.id).order("created_at", { ascending: false }),
    state.supabase.from("orders").select("id,order_number,status,total_ksh,created_at,order_items(product_name,size,quantity,unit_price_ksh)").eq("customer_id", state.user.id).order("created_at", { ascending: false }),
    state.supabase.from("user_roles").select("role").eq("user_id", state.user.id).eq("role", "admin").maybeSingle()
  ]);
  if (favError || addressError || orderError || roleError) {
    console.error(favError || addressError || orderError || roleError);
    showToast("We couldn't load all account details. Please refresh and try again.");
  }
  state.favorites = new Set((favoriteRows || []).map((row) => row.product_id));
  state.isAdmin = role?.role === "admin";
  $("#admin-entry").hidden = !state.isAdmin;
  renderProducts();
  return { addresses: addresses || [], orders: orders || [] };
}

function accountMarkup({ addresses = [], orders = [] } = {}) {
  const accountName = state.user.user_metadata?.full_name || state.user.email?.split("@")[0] || "there";
  const accountInitial = accountName.trim().charAt(0).toUpperCase() || "Q";
  const orderRows = orders.length ? orders.map((order) => {
    const items = (order.order_items || []).map((item) => `${item.quantity} × ${escapeHtml(item.product_name)} (${escapeHtml(item.size)}, ${escapeHtml(moneyText(item.unit_price_ksh))})`).join(", ");
    const stages = ["Order placed", "Confirmed", "On its way", "Delivered"];
    const progress = { pending: 0, confirmed: 1, dispatched: 2, delivered: 3 }[order.status] ?? 0;
    const tracking = order.status === "cancelled"
      ? `<p class="tracking-cancelled">This order was cancelled. Contact us if you need help.</p>`
      : `<ol class="tracking-steps" aria-label="Order progress">${stages.map((stage, index) => {
        const complete = index <= progress;
        const current = index === progress;
        return `<li class="tracking-step ${complete ? "is-complete" : ""} ${current ? "is-current" : ""}"><span class="tracking-dot">${index < progress ? "✓" : index + 1}</span><span>${stage}</span></li>`;
      }).join("")}</ol>`;
    return `<article class="tracking-card">
      <header class="tracking-card-head"><div><small>ORDER REFERENCE</small><strong>${escapeHtml(order.order_number || order.id.slice(0, 8))}</strong></div><div class="tracking-total"><small>${escapeHtml(new Date(order.created_at).toLocaleDateString("en-KE"))}</small><strong>${escapeHtml(moneyText(order.total_ksh))}</strong></div></header>
      <p class="tracking-items">${escapeHtml(items)}</p>
      ${tracking}
    </article>`;
  }).join("") : `<p class="message">Your orders will appear here after checkout.</p>`;
  const addressRows = addresses.map((address) => `<div class="account-row"><div><strong>${escapeHtml(address.label || "Delivery address")}</strong><small>${escapeHtml(address.recipient_name)} · ${escapeHtml(address.phone)}<br>${escapeHtml(address.address_line)}, ${escapeHtml(address.area)}, ${escapeHtml(address.county)}</small></div><button type="button" class="small-button" data-delete-address="${escapeHtml(address.id)}">Remove</button></div>`).join("");
  return `<div class="account-profile">
      <span class="account-avatar" aria-hidden="true">${escapeHtml(accountInitial)}</span>
      <div class="account-profile-copy"><p class="eyebrow">YOUR CUSTOMER PROFILE</p><h2 class="dialog-title">Hello, ${escapeHtml(accountName)}</h2>
      <p class="dialog-lead">${escapeHtml(state.user.email || "")} · Your comfort, all in one place.</p></div>
    </div>
    <div class="account-links"><button class="small-button" type="button" data-signout>Sign out</button>${state.isAdmin ? `<a class="small-button" href="admin.html" data-admin>Open store dashboard</a>` : ""}</div>
    <div class="admin-section"><h3>Your order history</h3><div class="account-list">${orderRows}</div></div>
    <div class="admin-section"><h3>Saved delivery details</h3><div class="account-list">${addressRows || `<p class="message">Add an address during checkout to save it here.</p>`}</div></div>
    <div class="admin-section"><h3>Saved favourites</h3><p class="dialog-lead">${state.favorites.size ? `${state.favorites.size} item${state.favorites.size === 1 ? "" : "s"} saved. Your favourites are marked with a heart in the collection.` : "Tap the heart on a product to save it here."}</p></div>`;
}

async function openAccount() {
  if (!state.supabase) {
    openDialog(`<h2 class="dialog-title">Account sign-in</h2><p class="dialog-lead">Store sign-in is not connected yet. Add your Supabase project URL and public anon key to <code>supabase-config.js</code>, then apply <code>supabase-schema.sql</code> in your Supabase project.</p>`);
    return;
  }
  if (!state.user) {
    openDialog(authForm());
    return;
  }
  const account = await loadAccount();
  openDialog(accountMarkup(account));
}

async function submitAuth(event) {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const signup = state.authMode === "signup";
  const submit = $("button[type=submit]", form);
  submit.disabled = true;
  submit.textContent = signup ? "Creating account…" : "Signing in…";
  let result;
  try {
    result = signup
      ? await state.supabase.auth.signUp({
        email: data.get("email"),
        password: data.get("password"),
        options: {
          data: { full_name: data.get("fullName").trim() },
          emailRedirectTo: window.location.origin
        }
      })
      : await state.supabase.auth.signInWithPassword({ email: data.get("email"), password: data.get("password") });
  } catch (error) {
    console.error("Authentication request failed:", error);
    elements.dialogContent.innerHTML = authForm(
      signup ? "signup" : "signin",
      "We couldn't connect to the account service. Please try again.",
      true
    );
    return;
  }
  if (result.error) {
    console.error("Authentication failed:", result.error);
    elements.dialogContent.innerHTML = authForm(signup ? "signup" : "signin", result.error.message, true);
    return;
  }
  if (signup && !result.data.session) {
    elements.dialogContent.innerHTML = `<h2 class="dialog-title">Check your inbox</h2><p class="dialog-lead">We sent a confirmation link to your email. Confirm your address, then sign in to continue.</p><button class="button button-dark" type="button" data-auth-mode="signin">Back to sign in</button>`;
    return;
  }
  state.user = result.data.user;
  await loadAccount();
  if (state.cart.length) {
    closeDialog();
    openCheckout();
  } else {
    openDialog(accountMarkup(await loadAccount()));
  }
  showToast(signup ? "Your account is ready." : "Welcome back.");
}

async function submitPasswordReset(event) {
  event.preventDefault();
  const email = new FormData(event.target).get("email").trim();
  const { error } = await state.supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
  if (error) {
    console.error(error);
    elements.dialogContent.innerHTML = passwordResetForm("We couldn't send that link. Please check the email and try again.");
    return;
  }
  elements.dialogContent.innerHTML = passwordResetForm("If an account exists for that email, a secure reset link is on its way.");
}

async function submitPasswordUpdate(event) {
  event.preventDefault();
  const password = new FormData(event.target).get("password");
  const { error } = await state.supabase.auth.updateUser({ password });
  if (error) {
    console.error(error);
    elements.dialogContent.innerHTML = passwordUpdateForm("Password could not be updated. Please try again.");
    return;
  }
  openDialog(`<h2 class="dialog-title">Password updated</h2><p class="dialog-lead">Your new password is ready to use.</p><button class="button button-dark" type="button" data-account>Continue to your account</button>`);
}

async function toggleFavorite(productId) {
  if (!state.user) {
    state.authMode = "signin";
    openDialog(authForm("signin", "Sign in to save your favourite pieces."));
    return;
  }
  const exists = state.favorites.has(productId);
  const result = exists
    ? await state.supabase.from("favorites").delete().eq("user_id", state.user.id).eq("product_id", productId)
    : await state.supabase.from("favorites").insert({ user_id: state.user.id, product_id: productId });
  if (result.error) {
    console.error(result.error);
    showToast("We couldn't update your favourites. Please try again.");
    return;
  }
  if (exists) state.favorites.delete(productId);
  else state.favorites.add(productId);
  renderProducts();
}

function addToCart(productId) {
  const product = state.products.find((item) => item.id === productId);
  const select = $(`[data-size-for="${CSS.escape(productId)}"]`);
  const variant = product?.product_variants?.find((item) => item.id === select?.value && item.is_available);
  if (!product || !variant) {
    showToast("That size is not available right now.");
    return;
  }
  const existing = state.cart.find((item) => item.variantId === variant.id);
  if (existing) {
    if (existing.quantity >= 99) {
      showToast("You can add up to 99 of one size per order.");
      return;
    }
    existing.quantity += 1;
  } else {
    if (state.cart.length >= 50) {
      showToast("Your bag has reached the 50-size limit.");
      return;
    }
    state.cart.push({ productId, variantId: variant.id, name: product.name, size: variant.size, price: Number(variant.price_ksh), quantity: 1, image: imageUrl(product) });
  }
  saveCart();
  showToast(`${product.name} added to your bag.`);
}

async function openCheckout(message = "") {
  if (!state.cart.length) {
    showToast("Your bag is empty.");
    return;
  }
  closeCart();
  if (!state.user) {
    state.authMode = "signin";
    openDialog(authForm("signin", "Please sign in or create an account to place your order."));
    return;
  }
  const total = state.cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const { data: addresses, error: addressError } = await state.supabase.from("saved_addresses").select("recipient_name,phone,address_line,area,county").eq("user_id", state.user.id).order("created_at", { ascending: false }).limit(1);
  if (addressError) console.error("Could not load a saved delivery address:", addressError);
  const saved = addresses?.[0];
  openDialog(`<h2 class="dialog-title">A few delivery details</h2>
    <p class="dialog-lead">Pay cash on delivery. We’ll confirm your delivery fee and timing before dispatch. Your order total is <strong>${escapeHtml(moneyText(total))}</strong>.</p>
    <form class="form-stack" id="checkout-form">
      <label class="form-field">Name for delivery<input name="recipient" autocomplete="name" required maxlength="100" value="${escapeHtml(saved?.recipient_name || state.user.user_metadata?.full_name || "")}"></label>
      <label class="form-field">Phone number<input name="phone" type="tel" autocomplete="tel" required maxlength="25" placeholder="+254 7XX XXX XXX" value="${escapeHtml(saved?.phone || "")}"></label>
      <label class="form-field">Delivery address<input name="address" autocomplete="street-address" required maxlength="240" placeholder="Building, street, estate" value="${escapeHtml(saved?.address_line || "")}"></label>
      <label class="form-field">Area / town<input name="area" required maxlength="100" value="${escapeHtml(saved?.area || "")}"></label>
      <label class="form-field">County<input name="county" required maxlength="100" value="${escapeHtml(saved?.county || "")}"></label>
      <label class="form-field">Delivery notes (optional)<textarea name="notes" maxlength="500" placeholder="Landmark or helpful instructions"></textarea></label>
      <label class="form-field"><span><input name="saveAddress" type="checkbox" checked> Save these details to my account</span></label>
      <button class="button button-dark form-submit" type="submit">Place cash-on-delivery order <span aria-hidden="true">→</span></button>
    </form>
    ${message ? `<p class="message error" role="alert">${escapeHtml(message)}</p>` : ""}`);
}

async function submitOrder(event) {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  button.textContent = "Placing your order…";
  const result = await state.supabase.rpc("place_cod_order", {
    p_recipient_name: data.get("recipient").trim(),
    p_phone: data.get("phone").trim(),
    p_address_line: data.get("address").trim(),
    p_area: data.get("area").trim(),
    p_county: data.get("county").trim(),
    p_notes: data.get("notes").trim() || null,
    p_items: state.cart.map((item) => ({ variant_id: item.variantId, quantity: item.quantity }))
  });
  if (result.error) {
    console.error(result.error);
    openCheckout(result.error.message.includes("stock") ? "One of these sizes is no longer available. Please refresh the collection and try again." : "We couldn't place that order. Please try again or contact us for help.");
    return;
  }
  const orderId = result.data;
  let addressSaveFailed = false;
  if (data.get("saveAddress")) {
    const saved = await state.supabase.from("saved_addresses").insert({
      user_id: state.user.id,
      label: "Delivery",
      recipient_name: data.get("recipient").trim(),
      phone: data.get("phone").trim(),
      address_line: data.get("address").trim(),
      area: data.get("area").trim(),
      county: data.get("county").trim()
    });
    if (saved.error) {
      addressSaveFailed = true;
      console.error("Order succeeded, but saving the address failed:", saved.error);
    }
  }
  state.cart = [];
  saveCart();
  closeDialog();
  showToast(addressSaveFailed ? "Order received, but we couldn't save that address. You can add it again in your account." : "Order received. We’ll be in touch to confirm delivery.");
  await loadProducts();
  openOrderConfirmation(orderId);
}

async function openOrderConfirmation(orderId) {
  const { data: order, error } = await state.supabase.from("orders").select("order_number,total_ksh").eq("id", orderId).single();
  if (error) console.error("The order was placed, but its receipt details could not be loaded:", error);
  const ref = order?.order_number || orderId.slice(0, 8);
  const totalLine = order ? `Your cash-on-delivery order total is <strong>${escapeHtml(moneyText(order.total_ksh))}</strong>.` : "We couldn't retrieve the receipt total, but your order was placed. We’ll confirm it with you.";
  openDialog(`<h2 class="dialog-title">Thank you for your order!</h2><p class="dialog-lead">Your reference is <strong>${escapeHtml(ref)}</strong>. ${totalLine} We’ll contact you to confirm the delivery details.</p><button class="button button-dark" type="button" data-account>View my orders</button>`);
  const wa = config.whatsappNumber;
  if (wa) {
    const message = encodeURIComponent(`Hello, I placed order ${ref} with Quality Beddings Collection. Please confirm delivery.`);
    const link = `https://wa.me/${encodeURIComponent(wa.replace(/\D/g, ""))}?text=${message}`;
    elements.dialogContent.insertAdjacentHTML("beforeend", `<p class="form-switch"><a class="text-link" href="${link}" target="_blank" rel="noopener noreferrer">Continue on WhatsApp</a></p>`);
  }
}

async function loadProducts() {
  if (!state.supabase) {
    renderProducts();
    return;
  }
  if (state.productRefreshPromise) {
    state.productRefreshRequested = true;
    return state.productRefreshPromise;
  }
  state.productRefreshPromise = (async () => {
    do {
      state.productRefreshRequested = false;
      let result;
      try {
        result = await state.supabase.from("products").select("id,name,category,description,image_url,badge,is_active,product_variants(id,size,price_ksh,is_available)").eq("is_active", true).order("created_at", { ascending: false });
      } catch (error) {
        console.error("Product catalog request failed:", error);
        setNotice("We couldn't load the collection. Please refresh in a moment.", true);
        elements.grid.innerHTML = `<div class="empty-state"><p>The collection couldn't be loaded.</p><p>Please try again shortly.</p></div>`;
        return;
      }
      if (result.error) {
        console.error(result.error);
        setNotice("We couldn't load the collection. Please refresh in a moment.", true);
        elements.grid.innerHTML = `<div class="empty-state"><p>The collection couldn't be loaded.</p><p>Please try again shortly.</p></div>`;
        return;
      }
      state.products = result.data || [];
      state.productRefreshAt = Date.now();
      updateSizeOptions();
      setNotice("", false);
      renderProducts();
    } while (state.productRefreshRequested);
  })();
  try {
    await state.productRefreshPromise;
  } finally {
    state.productRefreshPromise = null;
  }
}

function startCatalogUpdates() {
  const scheduleRefresh = () => {
    clearTimeout(catalogRefreshTimer);
    catalogRefreshTimer = setTimeout(() => {
      if (document.visibilityState === "visible") loadProducts();
    }, 180);
  };
  catalogChannel = state.supabase.channel("storefront-live-catalog")
    .on("postgres_changes", { event: "*", schema: "public", table: "products" }, scheduleRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "product_variants" }, scheduleRefresh)
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.warn("Live product updates are unavailable; automatic refresh will retry.");
      }
    });
  window.setInterval(() => {
    if (document.visibilityState === "visible") loadProducts();
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - state.productRefreshAt > 30000) loadProducts();
  });
}

async function openProductAdmin(editId = null) {
  if (!state.isAdmin) return;
  const { data: catalog, error } = await state.supabase.from("products").select("id,name,category,description,image_url,badge,is_active,product_variants(id,size,price_ksh,stock,is_available)").order("created_at", { ascending: false });
  if (error) {
    console.error(error);
    showToast("The catalog couldn't be loaded for editing.");
    return;
  }
  state.adminProducts = catalog || [];
  state.editingProductId = editId;
  const editing = state.adminProducts.find((product) => product.id === editId);
  const categoryOptions = ["bedsheets", "duvets", "comforters", "blankets", "pillows", "mattress-protectors", "door-mats", "toilet-mats", "carpets", "bathrobes", "indoor-slippers", "duvet-covers", "towels"].map((item) => `<option value="${item}" ${editing?.category === item ? "selected" : ""}>${formatCategory(item)}</option>`).join("");
  const products = state.adminProducts.map((product) => `<div class="account-row"><div><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(formatCategory(product.category))} · ${(product.product_variants || []).length} sizes</small></div><div class="account-links"><button class="small-button" type="button" data-edit-product="${escapeHtml(product.id)}">Edit</button><button class="small-button" type="button" data-toggle-product="${escapeHtml(product.id)}" data-active="${product.is_active}">${product.is_active ? "Archive" : "Restore"}</button></div></div>`).join("");
  const variantRows = editing?.product_variants?.map((variant) => ({ id: variant.id, size: variant.size, price: variant.price_ksh, stock: variant.stock })) || [];
  openDialog(`<h2 class="dialog-title">Store admin</h2><p class="dialog-lead">Manage products, orders, and customer messages. Product changes are saved directly to Supabase.</p>
    <section class="admin-section"><h3>${editing ? "Edit product" : "Add a product"}</h3>
      <form class="form-stack" id="product-form" data-product-id="${escapeHtml(editing?.id || "")}">
        <label class="form-field">Product name<input name="name" required maxlength="120" value="${escapeHtml(editing?.name || "")}"></label>
        <label class="form-field">Category<select name="category" required>${categoryOptions}</select></label>
        <label class="form-field">Description<textarea name="description" maxlength="1000">${escapeHtml(editing?.description || "")}</textarea></label>
        <label class="form-field">Product photo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" ${editing ? "" : "required"}>${editing ? `<small>Leave blank to keep the current photo.</small>` : ""}</label>
        <label class="form-field">Badge (optional)<input name="badge" maxlength="40" placeholder="New arrival" value="${escapeHtml(editing?.badge || "")}"></label>
        <div><label class="form-field">Available sizes, prices in KSh, and stock</label><div id="variant-rows"></div><button type="button" class="small-button" id="add-variant">+ Add size</button></div>
        <button class="button button-dark form-submit" type="submit">${editing ? "Save product" : "Publish product"} <span aria-hidden="true">→</span></button>
        ${editing ? `<button class="text-link" type="button" data-new-product>Cancel editing</button>` : ""}
      </form>
    </section>
    <section class="admin-section"><h3>Catalog</h3><div class="account-list">${products || `<p class="message">There are no products yet.</p>`}</div></section>
    <section class="admin-section"><h3>Incoming orders</h3><div id="admin-orders"><p class="message">Loading orders…</p></div></section>
    <section class="admin-section"><h3>Customer messages</h3><div id="admin-inbox"><p class="message">Loading messages…</p></div></section>`);
  if (variantRows.length) variantRows.forEach((variant) => addVariantRow(variant.size, variant.price, variant.stock, variant.id));
  else addVariantRow();
  loadAdminOrders();
  loadAdminInbox();
}

function addVariantRow(size = "", price = "", stock = "", id = "") {
  const target = $("#variant-rows");
  if (!target) return;
  const row = document.createElement("div");
  row.className = "variant-editor";
  row.innerHTML = `<input name="variantId" type="hidden" value="${escapeHtml(id)}"><input name="variantSize" aria-label="Size" placeholder="Size (e.g. Queen)" value="${escapeHtml(size)}" required maxlength="40"><input name="variantPrice" aria-label="Price in KSh" type="number" placeholder="Price (KSh)" value="${escapeHtml(price)}" min="1" step="1" required><input name="variantStock" aria-label="Stock quantity" type="number" placeholder="Stock" value="${escapeHtml(stock)}" min="0" step="1" required><button class="small-button" type="button" data-remove-variant aria-label="Remove size">×</button>`;
  target.appendChild(row);
}

async function submitProduct(event) {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  const productId = form.dataset.productId || null;
  const sizes = $$(".variant-editor", form).map((row) => ({
    id: $("[name=variantId]", row).value || null,
    size: $("[name=variantSize]", row).value.trim(),
    price_ksh: Number($("[name=variantPrice]", row).value),
    stock: Number($("[name=variantStock]", row).value)
  }));
  const uniqueSizes = new Set(sizes.map((item) => item.size.toLowerCase()));
  if (!sizes.length || sizes.some((item) => !item.size || item.price_ksh <= 0 || item.stock < 0) || uniqueSizes.size !== sizes.length) {
    showToast("Add at least one valid size, price, and stock amount.");
    return;
  }
  const file = data.get("photo");
  if (file.size && (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)) {
    showToast("Choose a JPEG, PNG, or WebP photo under 5 MB.");
    return;
  }
  if (!productId && !file.size) {
    showToast("Choose a product photo before publishing.");
    return;
  }
  button.disabled = true;
  button.textContent = productId ? "Saving changes…" : "Publishing…";
  let photoUrl = state.adminProducts.find((product) => product.id === productId)?.image_url || "";
  let uploadPath = null;
  if (file.size) {
    const extension = file.name.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    uploadPath = `${state.user.id}/${crypto.randomUUID()}.${extension}`;
    const uploaded = await state.supabase.storage.from("product-images").upload(uploadPath, file, { upsert: false, contentType: file.type });
    if (uploaded.error) {
      console.error(uploaded.error);
      showToast("Photo upload failed. Check image format and try again.");
      button.disabled = false;
      button.innerHTML = `${productId ? "Save product" : "Publish product"} <span aria-hidden="true">→</span>`;
      return;
    }
    photoUrl = state.supabase.storage.from("product-images").getPublicUrl(uploadPath).data.publicUrl;
  }
  const productFields = {
    name: data.get("name").trim(),
    category: data.get("category"),
    description: data.get("description").trim() || null,
    image_url: photoUrl,
    badge: data.get("badge").trim() || null,
    is_active: true
  };
  let savedProductId = productId;
  let saveError;
  if (productId) {
    const result = await state.supabase.from("products").update(productFields).eq("id", productId);
    saveError = result.error;
  } else {
    const result = await state.supabase.from("products").insert({ ...productFields, created_by: state.user.id }).select("id").single();
    saveError = result.error;
    savedProductId = result.data?.id;
  }
  if (saveError || !savedProductId) {
    if (saveError) console.error(saveError);
    if (uploadPath) {
      const cleanup = await state.supabase.storage.from("product-images").remove([uploadPath]);
      if (cleanup.error) console.error("Could not remove the unused product photo:", cleanup.error);
    }
    showToast("Product could not be saved. Check your admin permissions and try again.");
    button.disabled = false;
    button.innerHTML = `${productId ? "Save product" : "Publish product"} <span aria-hidden="true">→</span>`;
    return;
  }
  const existing = state.adminProducts.find((product) => product.id === productId)?.product_variants || [];
  const submittedIds = sizes.filter((item) => item.id).map((item) => item.id);
  const removedIds = existing.filter((variant) => !submittedIds.includes(variant.id)).map((variant) => variant.id);
  let variantError = null;
  if (removedIds.length) {
    const result = await state.supabase.from("product_variants").delete().in("id", removedIds);
    variantError = result.error;
  }
  for (const item of sizes.filter((variant) => variant.id)) {
    if (variantError) break;
    const result = await state.supabase.from("product_variants").update({
      size: item.size,
      price_ksh: item.price_ksh,
      stock: item.stock,
      is_available: item.stock > 0
    }).eq("id", item.id);
    variantError = result.error;
  }
  const added = sizes.filter((item) => !item.id);
  if (!variantError && added.length) {
    const result = await state.supabase.from("product_variants").insert(added.map((item) => ({
      product_id: savedProductId,
      size: item.size,
      price_ksh: item.price_ksh,
      stock: item.stock,
      is_available: item.stock > 0
    })));
    variantError = result.error;
  }
  if (variantError) {
    console.error(variantError);
    if (!productId) {
      const cleanupProduct = await state.supabase.from("products").delete().eq("id", savedProductId);
      if (cleanupProduct.error) console.error("Could not remove the incomplete product:", cleanupProduct.error);
      if (uploadPath) {
        const cleanupImage = await state.supabase.storage.from("product-images").remove([uploadPath]);
        if (cleanupImage.error) console.error("Could not remove the unused product photo:", cleanupImage.error);
      }
      showToast("Product sizes couldn't be saved. The incomplete product was removed; please try again.");
      await loadProducts();
      await openProductAdmin();
      return;
    }
    showToast("Product details were saved, but one or more sizes could not be updated. Reopen the product and review its variants.");
    await loadProducts();
    await openProductAdmin(savedProductId);
    return;
  }
  await loadProducts();
  openProductAdmin();
  showToast(productId ? "Product updated." : "Product published.");
}

async function loadAdminOrders() {
  const target = $("#admin-orders");
  if (!target || !state.isAdmin) return;
  const { data, error } = await state.supabase.from("orders").select("id,order_number,status,total_ksh,created_at,recipient_name,phone,address_line,area,county,notes,order_items(product_name,size,quantity,unit_price_ksh)").order("created_at", { ascending: false }).limit(50);
  if (error) {
    console.error(error);
    target.innerHTML = `<p class="message error">Orders could not be loaded. Check admin permissions.</p>`;
    return;
  }
  if (!data?.length) {
    target.innerHTML = `<p class="message">No orders have been placed yet.</p>`;
    return;
  }
  target.innerHTML = data.map((order) => `<article class="admin-order">
    <div class="admin-order-head"><strong>${escapeHtml(order.order_number || order.id.slice(0, 8))} · ${escapeHtml(moneyText(order.total_ksh))}</strong><span>${escapeHtml(new Date(order.created_at).toLocaleDateString("en-KE"))}</span></div>
    <p>${(order.order_items || []).map((item) => `${item.quantity} × ${escapeHtml(item.product_name)} (${escapeHtml(item.size)})`).join("<br>")}<br>${escapeHtml(order.recipient_name)} · ${escapeHtml(order.phone)}<br>${escapeHtml(order.address_line)}, ${escapeHtml(order.area)}, ${escapeHtml(order.county)}${order.notes ? `<br>Note: ${escapeHtml(order.notes)}` : ""}</p>
    <label class="visually-hidden" for="status-${escapeHtml(order.id)}">Order status</label><select id="status-${escapeHtml(order.id)}" data-order-status="${escapeHtml(order.id)}" data-current-status="${escapeHtml(order.status)}"><option value="pending" ${order.status === "pending" ? "selected" : ""}>Pending</option><option value="confirmed" ${order.status === "confirmed" ? "selected" : ""}>Confirmed</option><option value="dispatched" ${order.status === "dispatched" ? "selected" : ""}>Dispatched</option><option value="delivered" ${order.status === "delivered" ? "selected" : ""}>Delivered</option><option value="cancelled" ${order.status === "cancelled" ? "selected" : ""}>Cancelled</option></select>
  </article>`).join("");
}

async function loadAdminInbox() {
  const target = $("#admin-inbox");
  if (!target || !state.isAdmin) return;
  const { data, error } = await state.supabase.from("contact_messages").select("id,name,email,message,created_at,is_read").order("created_at", { ascending: false }).limit(50);
  if (error) {
    console.error(error);
    target.innerHTML = `<p class="message error">Messages could not be loaded. Check admin permissions.</p>`;
    return;
  }
  if (!data?.length) {
    target.innerHTML = `<p class="message">No customer messages yet.</p>`;
    return;
  }
  target.innerHTML = data.map((item) => `<article class="admin-order">
    <div class="admin-order-head"><strong>${escapeHtml(item.name)}${item.is_read ? "" : " · New"}</strong><span>${escapeHtml(new Date(item.created_at).toLocaleDateString("en-KE"))}</span></div>
    <p><a href="mailto:${encodeURIComponent(item.email)}">${escapeHtml(item.email)}</a><br>${escapeHtml(item.message)}</p>
    ${item.is_read ? "" : `<button class="small-button" type="button" data-mark-message="${escapeHtml(item.id)}">Mark as read</button>`}
  </article>`).join("");
}

async function toggleProduct(productId, active) {
  const { error } = await state.supabase.from("products").update({ is_active: active !== "true" }).eq("id", productId);
  if (error) {
    console.error(error);
    showToast("That product couldn't be updated.");
    return;
  }
  await loadProducts();
  openProductAdmin();
  showToast(active === "true" ? "Product archived." : "Product restored.");
}

function setupContactLinks() {
  $("#delivery-copy").textContent = config.deliveryNote || "Cash on delivery is available. We’ll confirm your delivery fee and timing before dispatch.";
  if (config.supportEmail) {
    $("#footer-email").href = `mailto:${config.supportEmail}`;
    $("#footer-email").textContent = config.supportEmail;
  } else {
    $("#footer-email").addEventListener("click", (event) => {
      event.preventDefault();
      showToast("Add your support email in supabase-config.js.");
    });
  }
  if (config.whatsappNumber) {
    const url = `https://wa.me/${encodeURIComponent(config.whatsappNumber.replace(/\D/g, ""))}`;
    $("#footer-whatsapp").href = url;
    $("#footer-whatsapp").target = "_blank";
    $("#footer-whatsapp").rel = "noopener noreferrer";
    $("#contact-whatsapp").href = url;
    $("#contact-whatsapp").target = "_blank";
    $("#contact-whatsapp").rel = "noopener noreferrer";
    $("#contact-whatsapp-number").href = url;
    $("#contact-whatsapp-number").target = "_blank";
    $("#contact-whatsapp-number").rel = "noopener noreferrer";
  } else {
    $("#footer-whatsapp").addEventListener("click", (event) => {
      event.preventDefault();
      showToast("Add your WhatsApp number in supabase-config.js.");
    });
    $("#contact-whatsapp").addEventListener("click", (event) => {
      event.preventDefault();
      showToast("Add your WhatsApp number in supabase-config.js.");
    });
    $("#contact-whatsapp-number").addEventListener("click", (event) => {
      event.preventDefault();
      showToast("Add your WhatsApp number in supabase-config.js.");
    });
  }
  $("#year").textContent = new Date().getFullYear();
}

async function submitContactMessage(event) {
  event.preventDefault();
  if (!state.supabase) {
    $("#contact-message").textContent = "The contact form is not connected yet. Please try WhatsApp after the store is configured.";
    return;
  }
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  button.textContent = "Sending…";
  const { error } = await state.supabase.from("contact_messages").insert({
    user_id: state.user?.id || null,
    name: data.get("name").trim(),
    email: data.get("email").trim(),
    message: data.get("message").trim()
  });
  if (error) {
    console.error(error);
    $("#contact-message").textContent = "We couldn't send your message. Please try again or contact us directly.";
    button.disabled = false;
    button.innerHTML = "Send your message <span aria-hidden=\"true\">→</span>";
    return;
  }
  form.reset();
  $("#contact-message").textContent = "Thank you — your message has been sent.";
  button.disabled = false;
  button.innerHTML = "Send your message <span aria-hidden=\"true\">→</span>";
}

function bindEvents() {
  $("#account-open").addEventListener("click", openAccount);
  $("#track-order-open").addEventListener("click", openAccount);
  $("#footer-track-order").addEventListener("click", openAccount);
  $("#cart-open").addEventListener("click", openCart);
  $("#search-submit").addEventListener("click", () => $("#shop").scrollIntoView({ behavior: "smooth" }));
  $("#cart-close").addEventListener("click", closeCart);
  $("#drawer-scrim").addEventListener("click", closeCart);
  $("#continue-shopping").addEventListener("click", closeCart);
  $("#checkout-button").addEventListener("click", () => openCheckout());
  $("#category-filters").addEventListener("click", (event) => {
    const button = event.target.closest("[data-category]");
    if (!button) return;
    state.category = button.dataset.category;
    $$(".filter-chip").forEach((item) => item.classList.toggle("is-selected", item === button));
    renderProducts();
  });
  $$(".category-card").forEach((button) => button.addEventListener("click", () => {
    state.category = button.dataset.category;
    $$(".filter-chip").forEach((item) => item.classList.toggle("is-selected", item.dataset.category === state.category));
    $("#shop").scrollIntoView({ behavior: "smooth" });
    renderProducts();
  }));
  $("#product-search").addEventListener("input", renderProducts);
  $("#size-filter").addEventListener("change", renderProducts);
  $("#sort-products").addEventListener("change", renderProducts);
  $("#contact-form").addEventListener("submit", submitContactMessage);
  elements.dialog.addEventListener("click", (event) => {
    if (event.target === elements.dialog || event.target.closest("[data-close-dialog]")) closeDialog();
  });
  elements.dialogContent.addEventListener("click", async (event) => {
    const authToggle = event.target.closest("[data-auth-mode]");
    if (authToggle) {
      elements.dialogContent.innerHTML = authForm(authToggle.dataset.authMode);
      return;
    }
    if (event.target.closest("[data-auth-reset]")) {
      elements.dialogContent.innerHTML = passwordResetForm();
      return;
    }
    if (event.target.closest("[data-signout]")) {
      const { error } = await state.supabase.auth.signOut();
      if (error) {
        showToast("Sign out failed. Please try again.");
        return;
      }
      state.user = null;
      state.isAdmin = false;
      state.favorites.clear();
      $("#admin-entry").hidden = true;
      renderProducts();
      closeDialog();
      showToast("You’ve signed out.");
    }
    if (event.target.closest("[data-account]")) openAccount();
    if (event.target.closest("#add-variant")) addVariantRow();
    if (event.target.closest("[data-remove-variant]")) {
      const rows = $$(".variant-editor");
      if (rows.length > 1) event.target.closest(".variant-editor").remove();
    }
    const deleteAddress = event.target.closest("[data-delete-address]");
    if (deleteAddress) {
      const { error } = await state.supabase.from("saved_addresses").delete().eq("id", deleteAddress.dataset.deleteAddress);
      if (error) showToast("That address couldn't be removed.");
      else openAccount();
    }
    const toggle = event.target.closest("[data-toggle-product]");
    if (toggle) toggleProduct(toggle.dataset.toggleProduct, toggle.dataset.active);
    const edit = event.target.closest("[data-edit-product]");
    if (edit) openProductAdmin(edit.dataset.editProduct);
    if (event.target.closest("[data-new-product]")) openProductAdmin();
    const markRead = event.target.closest("[data-mark-message]");
    if (markRead) {
      const { error } = await state.supabase.from("contact_messages").update({ is_read: true }).eq("id", markRead.dataset.markMessage);
      if (error) {
        console.error(error);
        showToast("Message status couldn't be updated.");
      } else loadAdminInbox();
    }
  });
  elements.dialogContent.addEventListener("submit", (event) => {
    if (event.target.id === "auth-form") submitAuth(event);
    if (event.target.id === "password-reset-form") submitPasswordReset(event);
    if (event.target.id === "password-update-form") submitPasswordUpdate(event);
    if (event.target.id === "checkout-form") submitOrder(event);
    if (event.target.id === "product-form") submitProduct(event);
  });
  elements.grid.addEventListener("click", (event) => {
    const favorite = event.target.closest("[data-favorite]");
    const add = event.target.closest("[data-add]");
    if (favorite) toggleFavorite(favorite.dataset.favorite);
    if (add) addToCart(add.dataset.add);
  });
  elements.cartItems.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove]");
    const quantity = event.target.closest("[data-quantity]");
    if (remove) state.cart = state.cart.filter((item) => item.variantId !== remove.dataset.remove);
    if (quantity) {
      const item = state.cart.find((entry) => entry.variantId === quantity.dataset.variant);
      if (item) {
        const change = Number(quantity.dataset.quantity);
        if (change > 0 && item.quantity >= 99) {
          showToast("You can add up to 99 of one size per order.");
          return;
        }
        item.quantity += change;
      }
      state.cart = state.cart.filter((item) => item.quantity > 0);
    }
    saveCart();
  });
  elements.dialogContent.addEventListener("change", async (event) => {
    const select = event.target.closest("[data-order-status]");
    if (!select) return;
    const { error } = await state.supabase.rpc("admin_update_order_status", { p_order_id: select.dataset.orderStatus, p_status: select.value });
    if (error) {
      console.error(error);
      select.value = select.dataset.currentStatus;
      showToast("Order status could not be updated.");
    } else {
      select.dataset.currentStatus = select.value;
      showToast("Order status updated.");
    }
  });
}

async function init() {
  bindEvents();
  setupContactLinks();
  renderCart();
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    setNotice("Live products, prices, and customer accounts are waiting for your Supabase store connection.", true);
    renderProducts();
    return;
  }
  state.supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
  const { data: { session }, error } = await state.supabase.auth.getSession();
  if (error) {
    console.error(error);
    setNotice("Account services couldn't connect. Please refresh or contact the store.", true);
  }
  state.user = session?.user || null;
  if (state.user) await loadAccount();
  await loadProducts();
  startCatalogUpdates();
  state.supabase.auth.onAuthStateChange((event, sessionState) => {
    state.user = sessionState?.user || null;
    if (event === "PASSWORD_RECOVERY") openDialog(passwordUpdateForm());
    if (!state.user) {
      state.isAdmin = false;
      state.favorites.clear();
      $("#admin-entry").hidden = true;
      renderProducts();
    } else {
      setTimeout(() => loadAccount(), 0);
    }
  });
}

init();
