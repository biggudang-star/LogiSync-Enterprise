/* ============================================================
   LogiSync — SPA + PWA (GitHub Pages)
   app.js
   1. CONFIG          alamat Web App Apps Script
   2. api()           fetch terpusat: token, timeout, indikator
   3. antrean offline localStorage + flush otomatis
   4. NAV_BY_ROLE     navigasi dinamis per peran
   5. scanner         html5-qrcode untuk WMS / TMS
   6. Alpine.data     shell reaktif untuk index.html
   ============================================================ */

var CONFIG = {
  // Tempel URL hasil Deploy > New deployment > Web app (akhiran /exec)
  API_URL: "https://script.google.com/macros/s/AKfycbxcX2rSDU5ltgiG7lcWD9_OMq8Od7D3_KRnp0C-cfM4YXIWmIZ0FWHFrpZ-281j2nxm9g/exec",
  SESSION_KEY: "logisync.session",
  QUEUE_KEY: "logisync.queue",
  TIMEOUT_MS: 20000,
  FLUSH_INTERVAL_MS: 60000,
};

/* ---------- 1. Ikon (path SVG 24x24) ---------- */
var ICONS = {
  dashboard: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  inventory: "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10",
  inbound: "M12 3v12m0 0l4-4m-4 4l-4-4M4 19h16",
  outbound: "M12 21V9m0 0l4 4m-4-4l-4 4M4 5h16",
  shipments: "M3 7h11v8H3zM14 10h4l3 3v2h-7zM6 19a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 19a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
  handover: "M4 8V5h3M20 8V5h-3M4 16v3h3M20 16v3h-3M4 12h16",
  fleet: "M6 21V4h8v17M14 9h3l2 3v6a2 2 0 01-4 0z",
  users: "M8 11a3 3 0 100-6 3 3 0 000 6zM3 20a5 5 0 0110 0M17 8a3 3 0 100 6M21 20a5 5 0 00-4-4.9",
};

/* ---------- 2. Navigasi per peran ---------- */
var ROLE_LABEL = {
  admin: "Admin",
  wms: "Gudang · WMS",
  tms: "Dispatcher · TMS",
  fms: "Supir · FMS",
};

var NAV_BY_ROLE = {
  admin: [
    { id: "dashboard", label: "Dashboard", icon: ICONS.dashboard },
    { id: "inventory", label: "Inventaris", icon: ICONS.inventory },
    { id: "inbound", label: "Inbound", icon: ICONS.inbound },
    { id: "outbound", label: "Outbound", icon: ICONS.outbound },
    { id: "shipments", label: "Pengiriman", icon: ICONS.shipments },
    { id: "handover", label: "Serah Terima", icon: ICONS.handover },
    { id: "fleet", label: "Armada", icon: ICONS.fleet },
  ],
  wms: [
    { id: "dashboard", label: "Dashboard", icon: ICONS.dashboard },
    { id: "inbound", label: "Inbound", icon: ICONS.inbound },
    { id: "outbound", label: "Outbound", icon: ICONS.outbound },
    { id: "inventory", label: "Inventaris", icon: ICONS.inventory },
    { id: "handover", label: "Serah Terima", icon: ICONS.handover },
  ],
  tms: [
    { id: "dashboard", label: "Dashboard", icon: ICONS.dashboard },
    { id: "shipments", label: "Pengiriman", icon: ICONS.shipments },
    { id: "handover", label: "Serah Terima", icon: ICONS.handover },
    { id: "inventory", label: "Stok", icon: ICONS.inventory },
  ],
  fms: [
    { id: "dashboard", label: "Dashboard", icon: ICONS.dashboard },
    { id: "shipments", label: "Tugas Saya", icon: ICONS.shipments },
    { id: "handover", label: "Serah Terima", icon: ICONS.handover },
    { id: "fleet", label: "BBM", icon: ICONS.fleet },
  ],
};

function roleKey(raw) {
  var value = String(raw || "").toLowerCase();
  if (value.indexOf("admin") > -1) return "admin";
  if (value.indexOf("dispatch") > -1 || value.indexOf("tms") > -1) return "tms";
  if (value.indexOf("driver") > -1 || value.indexOf("supir") > -1 || value.indexOf("fms") > -1) return "fms";
  return "wms";
}

/* ---------- 3. Penyimpanan lokal ---------- */
function readSession() {
  try {
    return JSON.parse(localStorage.getItem(CONFIG.SESSION_KEY) || "null");
  } catch (error) {
    return null;
  }
}

function writeSession(session) {
  if (session) localStorage.setItem(CONFIG.SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(CONFIG.SESSION_KEY);
}

function readQueue() {
  try {
    var list = JSON.parse(localStorage.getItem(CONFIG.QUEUE_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch (error) {
    return [];
  }
}

function writeQueue(list) {
  localStorage.setItem(CONFIG.QUEUE_KEY, JSON.stringify(list));
}

function queueAdd(action, payload) {
  var list = readQueue();
  var entry = {
    id: "Q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
    action: action,
    payload: payload || {},
    queued_at: new Date().toISOString(),
  };
  list.push(entry);
  writeQueue(list);
  return entry;
}

/* ---------- 4. Fetch terpusat ---------- */
async function send(action, payload) {
  var session = readSession();
  var body = Object.assign({ action: action, token: session ? session.token : null }, payload || {});
  var controller = new AbortController();
  var timer = setTimeout(function () {
    controller.abort();
  }, CONFIG.TIMEOUT_MS);

  try {
    var response = await fetch(CONFIG.API_URL, {
      method: "POST",
      // text/plain = simple request, jadi tidak ada preflight CORS.
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
    var json = await response.json();
    if (!json || json.ok !== true) {
      var detail = json && json.error ? json.error : {};
      var failure = new Error(detail.message || "Permintaan ditolak server.");
      failure.code = detail.code || "UNKNOWN";
      failure.details = detail.details || null;
      throw failure;
    }
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * api(action, payload, { write: true })
 * - write:true  -> saat jaringan gagal, transaksi masuk antrean lokal
 * - write:false -> kegagalan langsung dilempar ke pemanggil
 */
async function api(action, payload, options) {
  var opts = options || {};
  if (!navigator.onLine && opts.write) {
    var entry = queueAdd(action, payload);
    return { queued: true, queue_id: entry.id };
  }
  try {
    return await send(action, payload);
  } catch (error) {
    var networkDown = error.name === "AbortError" || error instanceof TypeError || !navigator.onLine;
    if (opts.write && networkDown) {
      var pending = queueAdd(action, payload);
      return { queued: true, queue_id: pending.id };
    }
    throw error;
  }
}

/* ---------- 5. Antrean offline ---------- */
async function flushQueue() {
  var list = readQueue();
  var sent = 0;
  var dropped = 0;

  while (list.length) {
    if (!navigator.onLine) break;
    var entry = list[0];
    try {
      await send(entry.action, entry.payload);
      sent += 1;
    } catch (error) {
      if (error.code) dropped += 1;
      else break; // jaringan masih putus: hentikan, sisanya tetap di antrean
    }
    list.shift();
    writeQueue(list);
  }

  return { sent: sent, dropped: dropped, left: list.length };
}

/* ---------- 6. Scanner barcode / QR ---------- */
var scanner = null;

function stopScanner() {
  if (!scanner) return Promise.resolve();
  var instance = scanner;
  scanner = null;
  return instance
    .stop()
    .then(function () {
      return instance.clear();
    })
    .catch(function () {
      return null;
    });
}

function startScanner(elementId, onDecoded) {
  if (!window.Html5Qrcode) {
    return Promise.reject(new Error("Pustaka html5-qrcode belum termuat. Periksa koneksi."));
  }
  return stopScanner().then(function () {
    scanner = new Html5Qrcode(elementId, { verbose: false });
    return scanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 },
      function (text) {
        stopScanner();
        onDecoded(String(text).trim());
      },
      function () {
        return null; // frame tanpa kode: abaikan
      }
    );
  });
}

/* ---------- 7. State Alpine ---------- */
function shellData() {
  return {
    page: "dashboard",
    nav: [],
    role: "",
    roleLabel: "",
    user: null,
    online: navigator.onLine,
    busy: 0,
    queueCount: 0,
    toast: "",
    query: "",
    scanOpen: false,
    scanMode: "inbound",
    loginBusy: false,
    loginError: "",
    loginForm: { username: "", password: "" },
    data: {
      kpi: null,
      items: [],
      pos: [],
      sos: [],
      customers: [],
      shipments: [],
      vehicles: [],
      fuel: [],
      inboundScan: "",
    },
    outboundForm: { customer_id: "", warehouse_id: "WH-01", item_id: "", qty: 1 },
    handoverForm: { shipment_id: "", receiver_name: "" },
    fuelForm: { vehicle_id: "", liters: 0, odometer_km: 0 },

    /* --- siklus hidup --- */
    boot() {
      var self = this;
      var session = readSession();
      this.online = navigator.onLine;
      this.queueCount = readQueue().length;

      if (session && session.token) {
        this.applySession(session);
        this.load();
      }

      window.addEventListener("online", function () {
        self.onOnline();
      });
      window.addEventListener("offline", function () {
        self.online = false;
      });

      setInterval(function () {
        if (self.online) self.flush();
      }, CONFIG.FLUSH_INTERVAL_MS);

      if ("serviceWorker" in navigator) {
        // Didaftarkan langsung: skrip ini sudah berjalan setelah dokumen siap,
        // sehingga tidak perlu menunggu peristiwa load lagi.
        navigator.serviceWorker.register("sw.js").catch(function () {
          return null;
        });
      }
    },

    applySession(session) {
      var rawRole = session.user && session.user.role_name ? session.user.role_name : session.role;
      this.user = session.user || { full_name: "Pengguna", email: "" };
      this.role = roleKey(rawRole);
      this.roleLabel = ROLE_LABEL[this.role];
      this.nav = NAV_BY_ROLE[this.role];

      var exists = this.nav.some(
        function (item) {
          return item.id === this.page;
        }.bind(this)
      );
      if (!exists) this.page = this.nav[0].id;
    },

    /* --- navigasi --- */
    title() {
      var current = this.page;
      var found = this.nav.filter(function (item) {
        return item.id === current;
      })[0];
      return found ? found.label : "Dashboard";
    },

    async go(id) {
      this.page = id;
      window.scrollTo({ top: 0, behavior: "smooth" });
      await this.load();
    },

    async refresh() {
      await this.load();
      this.notify("Data dimuat ulang.");
    },

    /* --- pengambilan data per modul --- */
    async load() {
      if (!this.user) return;
      this.busy += 1;
      try {
        if (this.page === "dashboard") {
          this.data.kpi = await api("getDashboard", {});
          this.data.shipments = (await api("getMaster", { file: "tms", sheet: "Shipments" })) || [];
        } else if (this.page === "inventory") {
          this.data.items = (await api("getInventory", { limit: 200 })) || [];
        } else if (this.page === "inbound") {
          this.data.pos = (await api("getMaster", { file: "wms", sheet: "Inbound_PO" })) || [];
        } else if (this.page === "outbound") {
          this.data.sos = (await api("getMaster", { file: "wms", sheet: "Outbound_SO" })) || [];
          this.data.customers = (await api("getMaster", { file: "auth", sheet: "Customers" })) || [];
          if (!this.outboundForm.customer_id && this.data.customers.length) {
            this.outboundForm.customer_id = this.data.customers[0].customer_id;
          }
        } else if (this.page === "shipments" || this.page === "handover") {
          this.data.shipments = (await api("getMaster", { file: "tms", sheet: "Shipments" })) || [];
          this.data.vehicles = (await api("getMaster", { file: "fms", sheet: "Vehicles" })) || [];
        } else if (this.page === "fleet") {
          this.data.vehicles = (await api("getMaster", { file: "fms", sheet: "Vehicles" })) || [];
          this.data.fuel = (await api("getMaster", { file: "fms", sheet: "Fuel_Logs" })) || [];
        }
      } catch (error) {
        this.notify(error.message || "Gagal memuat data.");
      } finally {
        this.busy -= 1;
        this.queueCount = readQueue().length;
      }
    },

    /* --- autentikasi --- */
    async login() {
      this.loginBusy = true;
      this.loginError = "";
      try {
        var result = await api("loginUser", this.loginForm);
        var session = {
          token: result.token,
          expires_at: result.expires_at,
          role: roleKey(result.user ? result.user.role_name : ""),
          user: result.user,
          permissions: result.permissions || [],
        };
        writeSession(session);
        this.applySession(session);
        this.loginForm = { username: "", password: "" };
        await this.load();
        this.notify("Selamat datang, " + (session.user.full_name || "pengguna"));
      } catch (error) {
        this.loginError = error.message || "Gagal masuk.";
      } finally {
        this.loginBusy = false;
      }
    },

    async logout() {
      try {
        await api("logoutUser", {});
      } catch (error) {
        /* sesi lokal tetap dibersihkan walau server tidak terjangkau */
      }
      writeSession(null);
      this.user = null;
      this.nav = [];
      this.roleLabel = "";
      this.data.kpi = null;
    },

    /* --- transaksi --- */
    async createOutbound() {
      this.busy += 1;
      try {
        var result = await api(
          "createOutboundAndShipment",
          {
            customer_id: this.outboundForm.customer_id,
            warehouse_id: this.outboundForm.warehouse_id,
            requested_ship_date: new Date().toISOString().slice(0, 10),
            items: [{ item_id: this.outboundForm.item_id, qty: Number(this.outboundForm.qty) }],
          },
          { write: true }
        );
        if (result.queued) this.notify("Luring — transaksi masuk antrean (" + result.queue_id + ").");
        else this.notify("Outbound " + result.so_number + " · " + result.shipment_number);
        await this.load();
      } catch (error) {
        this.notify(error.message || "Transaksi gagal.");
      } finally {
        this.busy -= 1;
        this.queueCount = readQueue().length;
      }
    },

    async receivePo(po) {
      this.busy += 1;
      try {
        var result = await api(
          "receiveInbound",
          { po_id: po.po_id, received_by: this.user ? this.user.user_id : null },
          { write: true }
        );
        this.notify(result.queued ? "Luring — penerimaan masuk antrean." : "PO " + po.po_number + " diterima.");
        await this.load();
      } catch (error) {
        this.notify(error.message || "Gagal menerima PO.");
      } finally {
        this.busy -= 1;
        this.queueCount = readQueue().length;
      }
    },

    async assignShipment(row) {
      if (!row.vehicle_id) {
        this.notify("Pilih kendaraan lebih dulu.");
        return;
      }
      this.busy += 1;
      try {
        var result = await api(
          "createShipment",
          { so_id: row.so_id, vehicle_id: row.vehicle_id, shipment_id: row.shipment_id },
          { write: true }
        );
        this.notify(result.queued ? "Luring — penugasan masuk antrean." : "Kendaraan ditugaskan.");
        await this.load();
      } catch (error) {
        this.notify(error.message || "Gagal menugaskan kendaraan.");
      } finally {
        this.busy -= 1;
        this.queueCount = readQueue().length;
      }
    },

    async confirmPod() {
      if (!this.handoverForm.shipment_id || !this.handoverForm.receiver_name) {
        this.notify("Shipment dan nama penerima wajib diisi.");
        return;
      }
      this.busy += 1;
      try {
        var result = await api(
          "confirmPod",
          {
            shipment_id: this.handoverForm.shipment_id,
            receiver_name: this.handoverForm.receiver_name,
            received_at: new Date().toISOString(),
          },
          { write: true }
        );
        this.notify(result.queued ? "Luring — POD masuk antrean." : "POD tersimpan.");
        this.handoverForm = { shipment_id: "", receiver_name: "" };
        await this.load();
      } catch (error) {
        this.notify(error.message || "Gagal menyimpan POD.");
      } finally {
        this.busy -= 1;
        this.queueCount = readQueue().length;
      }
    },

    async logFuel() {
      if (!this.fuelForm.vehicle_id) {
        this.notify("Pilih kendaraan lebih dulu.");
        return;
      }
      this.busy += 1;
      try {
        var result = await api("logFuel", this.fuelForm, { write: true });
        this.notify(result.queued ? "Luring — log BBM masuk antrean." : "Log BBM tersimpan.");
        await this.load();
      } catch (error) {
        this.notify(error.message || "Gagal menyimpan log BBM.");
      } finally {
        this.busy -= 1;
        this.queueCount = readQueue().length;
      }
    },

    /* --- antrean --- */
    async flush() {
      if (!navigator.onLine) {
        this.notify("Masih luring. Antrean dikirim otomatis saat daring.");
        return;
      }
      var result = await flushQueue();
      this.queueCount = result.left;
      if (result.sent) this.notify(result.sent + " transaksi terkirim dari antrean.");
      if (result.dropped) this.notify(result.dropped + " transaksi ditolak server dan dibuang.");
    },

    onOnline() {
      this.online = true;
      this.flush();
    },

    /* --- scanner --- */
    openScan(mode) {
      var self = this;
      this.scanMode = mode;
      this.scanOpen = true;
      this.$nextTick(function () {
        startScanner("qr-reader", function (text) {
          self.scanOpen = false;
          self.handleScan(text);
        }).catch(function (error) {
          self.scanOpen = false;
          self.notify(error.message || "Kamera tidak bisa dibuka.");
        });
      });
    },

    closeScan() {
      this.scanOpen = false;
      stopScanner();
    },

    handleScan(text) {
      if (this.scanMode === "inbound") this.data.inboundScan = text;
      if (this.scanMode === "outbound") this.outboundForm.item_id = text;
      if (this.scanMode === "handover") this.handoverForm.shipment_id = text;
      if (this.scanMode === "fuel") this.fuelForm.vehicle_id = text;
      this.notify("Terbaca: " + text);
    },

    /* --- util tampilan --- */
    kpiCards() {
      var kpi = this.data.kpi || {};
      return [
        { label: "SKU aktif", value: this.num(kpi.sku_count), hint: "Master Items_SKU" },
        { label: "Shipment hari ini", value: this.num(kpi.shipment_today), hint: "Status Assigned / In_Transit" },
        { label: "Stok kritis", value: this.num(kpi.low_stock), hint: "qty_available di bawah reorder point" },
        { label: "Antrean lokal", value: String(this.queueCount), hint: "Transaksi menunggu koneksi" },
      ];
    },

    filteredItems() {
      var needle = this.query.trim().toLowerCase();
      if (!needle) return this.data.items || [];
      return (this.data.items || []).filter(function (row) {
        return [row.sku_code, row.item_name, row.warehouse_id]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .indexOf(needle) > -1;
      });
    },

    num(value) {
      var n = Number(value);
      if (!isFinite(n)) return "0";
      return n.toLocaleString("id-ID");
    },

    notify(message) {
      var self = this;
      this.toast = message;
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(function () {
        self.toast = "";
      }, 4200);
    },
  };
}

document.addEventListener("alpine:init", function () {
  Alpine.data("shell", shellData);
});

/* Debug dari konsol: LogiSync.api("ping") */
window.LogiSync = { api: api, flushQueue: flushQueue, CONFIG: CONFIG, readQueue: readQueue };
