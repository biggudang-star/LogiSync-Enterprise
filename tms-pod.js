/* ============================================================
   LogiSync — TMS · LIVE DELIVERY & POD
   tms-pod.js — muat SETELAH app.js (atau tempel di akhir app.js).
   Memakai api(), readSession(), dan antrean lokal dari app.js,
   jadi tidak ada fetch kedua yang ditulis ulang di sini.

   0. NAVIGASI — tambahkan satu entri ini ke NAV_BY_ROLE.tms
      dan NAV_BY_ROLE.fms di app.js:
        { id: "pod", label: "Live POD", icon: ICONS.handover }

   1. Kompresi gambar di sisi klien (Canvas)
   2. Posisi perangkat
   3. Alpine.data("tmsPod") — papan live, transisi status, POD
   ============================================================ */

/* ---------- 1. Kompresi gambar (Canvas → JPEG Base64) ---------- */

var PHOTO_RULES = {
  maxSide: 1280,        // sisi terpanjang setelah diperkecil (px)
  quality: 0.72,        // mutu JPEG awal
  floorQuality: 0.42,   // batas bawah saat mutu diturunkan bertahap
  maxBytes: 300 * 1024, // target ukuran akhir
};

function base64Bytes(dataUrl) {
  var body = String(dataUrl).split(",")[1] || "";
  return Math.round((body.length * 3) / 4);
}

function loadBitmap(file) {
  if (window.createImageBitmap) {
    return createImageBitmap(file, { imageOrientation: "from-image" }).catch(function () {
      return createImageBitmap(file);
    });
  }
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(file);
    var image = new Image();
    image.onload = function () {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error("Foto tidak bisa dibaca perangkat ini."));
    };
    image.src = url;
  });
}

/**
 * compressImage(file) → { dataUrl, base64, mime, bytes, width, height }
 * Perkecil ke maxSide, sandikan JPEG, lalu turunkan mutu sampai di bawah maxBytes.
 */
async function compressImage(file, options) {
  var rules = Object.assign({}, PHOTO_RULES, options || {});
  var source = await loadBitmap(file);
  var width = source.width || source.naturalWidth;
  var height = source.height || source.naturalHeight;
  if (!width || !height) throw new Error("Dimensi foto tidak terbaca.");

  var scale = Math.min(1, rules.maxSide / Math.max(width, height));
  var canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);

  var ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source.close) source.close();

  var quality = rules.quality;
  var dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (base64Bytes(dataUrl) > rules.maxBytes && quality > rules.floorQuality) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }

  return {
    dataUrl: dataUrl,
    base64: dataUrl.split(",")[1],
    mime: "image/jpeg",
    bytes: base64Bytes(dataUrl),
    width: canvas.width,
    height: canvas.height,
    quality: Number(quality.toFixed(2)),
  };
}

/* ---------- 2. Posisi perangkat ---------- */

function readPosition() {
  return new Promise(function (resolve, reject) {
    if (!navigator.geolocation) {
      reject(new Error("Perangkat tidak mendukung GPS."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: pos.coords.accuracy || 0,
        });
      },
      function () {
        reject(new Error("Izin lokasi ditolak atau GPS belum siap."));
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  });
}

/* ---------- 3. State Alpine ---------- */

var POD_TONE = {
  Planned: "bg-slate-100 text-slate-600",
  Assigned: "bg-sky-50 text-sky-700",
  Dispatched: "bg-amber-50 text-amber-700",
  In_Transit: "bg-indigo-50 text-indigo-700",
  Arrived: "bg-emerald-50 text-emerald-700",
  Delivered: "bg-emerald-600 text-white",
  Failed: "bg-red-50 text-red-700",
  Cancelled: "bg-slate-200 text-slate-600",
};

var POD_NEXT = { Planned: "Dispatched", Assigned: "Dispatched", Dispatched: "In_Transit", In_Transit: "Arrived" };
var POD_NEXT_LABEL = {
  Planned: "Berangkatkan",
  Assigned: "Berangkatkan",
  Dispatched: "Mulai jalan",
  In_Transit: "Tiba di lokasi",
};

function blankPodForm() {
  return {
    shipment_id: "",
    received_by_name: "",
    received_by_phone: "",
    received_by_relation: "Customer",
    delivery_condition: "Good",
    qty_received: 0,
    qty_rejected: 0,
    rejection_reason: "",
  };
}

function tmsPodData() {
  return {
    deliveries: [],
    pods: [],
    busy: 0,
    note: "",
    error: "",
    query: "",
    statusFilter: "",
    online: navigator.onLine,

    podOpen: false,
    photo: null,
    photoBusy: false,
    photoError: "",
    coords: null,
    form: blankPodForm(),

    /* --- siklus hidup --- */
    init() {
      var self = this;
      this.reload();

      this.liveTimer = setInterval(function () {
        // Berhenti menyegarkan selama modal POD terbuka agar isian tidak tertimpa.
        if (document.visibilityState === "visible" && navigator.onLine && !self.podOpen) self.reload(true);
      }, 20000);

      window.addEventListener("online", function () {
        self.online = true;
        self.reload(true);
      });
      window.addEventListener("offline", function () {
        self.online = false;
      });
    },

    async reload(silent) {
      if (!silent) this.busy += 1;
      try {
        var result = await api("listDeliveries", { limit: 100 });
        this.deliveries = (result && result.items) || [];
        this.pods = (result && result.pods) || [];
        if (!silent) this.note = this.deliveries.length + " pengiriman aktif.";
      } catch (error) {
        this.note = error.message || "Gagal memuat pengiriman.";
      } finally {
        if (!silent) this.busy -= 1;
      }
    },

    /* --- transisi status di jalan --- */
    nextStatus(row) {
      return POD_NEXT[row.delivery_status] || null;
    },

    nextLabel(row) {
      return POD_NEXT_LABEL[row.delivery_status] || "";
    },

    async advance(row) {
      var next = this.nextStatus(row);
      if (!next) return;
      this.busy += 1;
      try {
        var coords = null;
        try {
          coords = await readPosition();
        } catch (error) {
          coords = null; // status tetap dikirim walau GPS belum siap
        }
        var result = await api(
          "updateDeliveryStatus",
          {
            shipment_id: row.shipment_id,
            status: next,
            latitude: coords ? coords.latitude : "",
            longitude: coords ? coords.longitude : "",
            accuracy_m: coords ? Math.round(coords.accuracy) : "",
            recorded_at: new Date().toISOString(),
          },
          { write: true }
        );
        this.note = result.queued
          ? "Luring — perubahan status masuk antrean."
          : row.shipment_id + " → " + next;
        await this.reload(true);
      } catch (error) {
        this.note = error.message || "Gagal memperbarui status.";
      } finally {
        this.busy -= 1;
      }
    },

    /* --- POD --- */
    openPod(row) {
      this.error = "";
      this.photoError = "";
      this.photo = null;
      this.coords = null;
      this.form = blankPodForm();
      this.form.shipment_id = row.shipment_id;
      this.form.qty_received = Number(row.total_items || 0);
      this.podOpen = true;
      this.locate();
    },

    closePod() {
      this.podOpen = false;
      this.photo = null;
      this.photoError = "";
      this.error = "";
      this.coords = null;
      this.form = blankPodForm();
    },

    async onPhoto(event) {
      var file = event.target.files && event.target.files[0];
      if (!file) return;
      this.photoBusy = true;
      this.photoError = "";
      try {
        this.photo = await compressImage(file, { maxSide: 1280, maxBytes: 300 * 1024 });
      } catch (error) {
        this.photo = null;
        this.photoError = error.message || "Foto gagal diproses.";
      } finally {
        this.photoBusy = false;
        event.target.value = ""; // kamera bisa dipakai lagi untuk foto berikutnya
      }
    },

    async locate() {
      try {
        this.coords = await readPosition();
      } catch (error) {
        this.coords = null;
        this.photoError = this.photoError || error.message;
      }
    },

    async submit() {
      this.error = "";
      if (!this.form.shipment_id) {
        this.error = "Shipment belum dipilih.";
        return;
      }
      if (!this.form.received_by_name.trim()) {
        this.error = "Nama penerima wajib diisi.";
        return;
      }
      if (!this.photo) {
        this.error = "Foto bukti wajib diambil sebelum POD dikirim.";
        return;
      }

      this.busy += 1;
      try {
        if (!this.coords) {
          try {
            this.coords = await readPosition();
          } catch (error) {
            this.coords = null;
          }
        }
        var result = await api(
          "confirmPod",
          {
            shipment_id: this.form.shipment_id,
            received_by_name: this.form.received_by_name.trim(),
            received_by_phone: this.form.received_by_phone.trim(),
            received_by_relation: this.form.received_by_relation,
            delivery_condition: this.form.delivery_condition,
            qty_received: Number(this.form.qty_received || 0),
            qty_rejected: Number(this.form.qty_rejected || 0),
            rejection_reason: this.form.rejection_reason.trim(),
            latitude: this.coords ? this.coords.latitude : "",
            longitude: this.coords ? this.coords.longitude : "",
            received_at: new Date().toISOString(),
            photo_base64: this.photo.base64,
            photo_mime: this.photo.mime,
            photo_width: this.photo.width,
            photo_height: this.photo.height,
          },
          { write: true }
        );

        if (result.queued) {
          this.note = "Luring — POD " + this.form.shipment_id + " masuk antrean (" + result.queue_id + ").";
        } else {
          this.note =
            "POD " + result.pod_id + " tersimpan · foto " + result.photo_size_kb + " KB · " + result.delivery_status;
        }
        this.closePod();
        await this.reload(true);
      } catch (error) {
        this.error = error.message || "POD gagal disimpan.";
      } finally {
        this.busy -= 1;
      }
    },

    /* --- tampilan --- */
    filtered() {
      var needle = this.query.trim().toLowerCase();
      var status = this.statusFilter;
      return this.deliveries.filter(function (row) {
        if (status && row.delivery_status !== status) return false;
        if (!needle) return true;
        return [row.shipment_number, row.shipment_id, row.destination_name, row.destination_city, row.vehicle_id]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .indexOf(needle) > -1;
      });
    },

    kpi() {
      var rows = this.deliveries;
      var moving = rows.filter(function (row) {
        return row.delivery_status === "Dispatched" || row.delivery_status === "In_Transit";
      }).length;
      var late = rows.filter(this.late.bind(this)).length;
      var today = new Date().toISOString().slice(0, 10);
      var podsToday = this.pods.filter(function (pod) {
        return String(pod.received_at || pod.created_at || "").slice(0, 10) === today;
      }).length;
      return [
        { label: "Aktif", value: String(rows.length) },
        { label: "Di jalan", value: String(moving) },
        { label: "Terlambat", value: String(late) },
        { label: "POD hari ini", value: String(podsToday) },
      ];
    },

    tone(status) {
      return POD_TONE[status] || "bg-slate-100 text-slate-600";
    },

    address(row) {
      return [row.destination_city, row.destination_postal_code].filter(Boolean).join(" · ") || "—";
    },

    when(value) {
      if (!value) return "—";
      var date = new Date(value);
      if (isNaN(date.getTime())) return String(value);
      return date.toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Jakarta",
      });
    },

    late(row) {
      if (!row.planned_delivery_at) return false;
      if (row.delivery_status === "Delivered") return false;
      var planned = new Date(row.planned_delivery_at).getTime();
      return !isNaN(planned) && planned < Date.now();
    },

    kb(bytes) {
      return Math.round(Number(bytes || 0) / 1024) + " KB";
    },
  };
}

document.addEventListener("alpine:init", function () {
  Alpine.data("tmsPod", tmsPodData);
});

window.LogiSync = Object.assign(window.LogiSync || {}, { compressImage: compressImage });
