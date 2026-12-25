/* GP & RIO — account-scoped cloud sync. No service-role key in browser. */
(function () {
  "use strict";
  const CFG = "gp_rio_sync_config_v1",
    META = "gp_rio_sync_meta_v1",
    BACKUP = "gp_rio_sync_pre_pull_v1";
  const OWNER = "04b30c6c-2b43-40f3-95fb-79a37da2aa6b";
  const projectDefaults = {
    url: "https://xbwtofrknbshbxyrezae.supabase.co",
    key: "sb_publishable_OVonEYg9VqNH0SZ8y6uT7Q_ObcNzMXl",
  };
  let cfg = Object.assign({}, projectDefaults, read(CFG) || {}),
    msg = "Chưa đăng nhập đồng bộ";
  const firstGate = document.getElementById("gp-first-run");
  const MERGE_GROUPS = ["products", "customers", "invoices", "imports", "collections", "expenses"];
  let client = null,
    uid = null,
    meta = null,
    timer = null,
    busy = false,
    queued = false;
  let reviewPlan = null,
    displayedPlan = null,
    retry = false,
    tone = "",
    saveError = "";
  let savedRaw = rawDB();
  let firstRun = !hasLocalBusiness(read(STORAGE_KEY));
  function rawDB() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      return null;
    }
  }
  function read(k) {
    try {
      return JSON.parse(localStorage.getItem(k) || "null");
    } catch (e) {
      return null;
    }
  }
  function put(k, v) {
    localStorage.setItem(k, JSON.stringify(v));
  }
  function snapshot() {
    return JSON.stringify(state.db);
  }
  function draw() {
    for (const id of ["gp-sync-status", "gp-first-status", "gp-cloud-indicator"]) {
      const el = document.getElementById(id);
      if (el && el.textContent !== (saveError || msg)) el.textContent = saveError || msg;
    }
    const box = document.querySelector(".gp-cloud-wrap");
    if (box) box.dataset.status = saveError ? "attention" : tone;
    const link = document.getElementById("gp-link-btn");
    if (link) {
      link.classList.toggle("hidden", firstRun || !!meta || retry);
      link.textContent = uid ? "Thiết lập" : "Đăng nhập";
    }
    document.getElementById("gp-review-btn")?.classList.toggle("hidden", !reviewPlan);
    document.getElementById("gp-retry-btn")?.classList.toggle("hidden", !retry || !!saveError);
  }
  function status(t, kind = "", canRetry = false) {
    msg = t;
    tone = kind;
    retry = canRetry;
    draw();
  }
  function validData(d) {
    // During a PWA update a cached v7 page can briefly load this script.
    if (typeof validDB === "function") return validDB(d);
    return d && d.company && MERGE_GROUPS.every((k) => Array.isArray(d[k]));
  }
  function hasLocalBusiness(d) {
    return validData(d) && MERGE_GROUPS.some((k) => d[k].length);
  }
  function checkData(d, source = "Dữ liệu") {
    if (!validData(d)) throw Error(source + " sai cấu trúc hoặc trùng mã. Hãy kiểm tra bản sao lưu.");
    if (!MERGE_GROUPS.some(k => d[k].length)) throw Error("Dữ liệu trống. Đã dừng để tránh ghi đè.");
  }
  function checkRow(r) {
    if (!r) throw Error("Không tìm thấy bản cloud");
    if (!Number.isSafeInteger(Number(r.revision)) || Number(r.revision) < 1)
      throw Error("Phiên bản cloud không hợp lệ");
    checkData(r.payload);
  }
  function keyValid(k) {
    if (k.startsWith("sb_publishable_")) return true;
    try {
      let p = k.split(".")[1];
      return JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))).role === "anon";
    } catch (e) {
      return false;
    }
  }
  // A suspended mobile connection must not keep all later saves waiting indefinitely.
  async function timedFetch(input, options = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timeout = setTimeout(abort, 20000);
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort);
    try {
      return await fetch(input, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }
  function createClient({ url, key }) {
    if (!window.supabase) throw Error("Chưa tải được thư viện đồng bộ. Mở lại ứng dụng khi có mạng.");
    return window.supabase.createClient(url, key, {
      global: { fetch: timedFetch },
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
  }
  function accountMeta() {
    const m = read(META);
    if (!m || m.uid !== uid || m.url !== cfg.url || !Number.isSafeInteger(m.revision) || m.revision < 1)
      return null;
    try {
      return validData(JSON.parse(m.base)) ? m : null;
    } catch (e) {
      return null;
    }
  }
  function remember(revision, base) {
    const m = { uid, url: cfg.url, revision: Number(revision), base };
    put(META, m);
    meta = m;
  }
  const MERGE_NAMES = {
    products: "Sản phẩm",
    customers: "Khách hàng",
    invoices: "Hóa đơn",
    imports: "Nhập kho",
    collections: "Phiếu thu",
    expenses: "Chi phí",
    company: "Công ty",
  };
  const MERGE_ARCHIVE = "gp_rio_merge_archive_v1";
  function canonical(v) {
    if (v === undefined) return "undefined";
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
    return (
      "{" +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
        .join(",") +
      "}"
    );
  }
  function equal(a, b) {
    return canonical(a) === canonical(b);
  }
  function records(arr) {
    const map = new Map();
    for (const x of arr) {
      if (!x || typeof x.id !== "string" || !x.id || map.has(x.id))
        throw Error("Có mã dữ liệu trùng hoặc không hợp lệ. Hãy sao lưu JSON và kiểm tra trước khi đồng bộ.");
      map.set(x.id, x);
    }
    return map;
  }
  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  function orphanKeys(d) {
    const keys = {};
    for (const k of ["customers", "products", "invoices"]) keys[k] = new Set(d[k].map((x) => x.id));
    const bad = new Set(),
      test = (group, id, field, target, key) => {
        if (key && !keys[target].has(key)) bad.add(JSON.stringify([group, id, field, target, key]));
      };
    for (const x of d.invoices) {
      test("invoices", x.id, "customerId", "customers", x.customerId);
      for (const i of x.items || []) test("invoices", x.id, "spId", "products", i.spId);
    }
    for (const x of d.imports) test("imports", x.id, "spId", "products", x.spId);
    for (const x of d.collections) {
      test("collections", x.id, "invoiceId", "invoices", x.invoiceId);
      test("collections", x.id, "customerId", "customers", x.customerId);
    }
    return bad;
  }
  function paymentState(d) {
    const out = new Map();
    for (const x of d.invoices) out.set(x.id, { direct: Number(x.paidDirect) || 0, entries: [] });
    for (const x of d.collections) {
      if (!out.has(x.invoiceId)) out.set(x.invoiceId, { direct: 0, entries: [] });
      out.get(x.invoiceId).entries.push({ id: x.id, amount: Number(x.amount) || 0 });
    }
    for (const x of out.values()) x.entries.sort((a, b) => a.id.localeCompare(b.id));
    return out;
  }
  function mergeDB(base, local, remote, choices = {}) {
    if (!validData(base) || !validData(local) || !validData(remote))
      throw Error("Bản dữ liệu không đúng cấu trúc.");
    const result = clone(remote),
      clashes = [],
      warnings = [];
    function pick(group, id, b, l, r) {
      if (equal(l, r)) return clone(l);
      if (equal(l, b)) return clone(r);
      if (equal(r, b)) return clone(l);
      const key = JSON.stringify([group, id]);
      if (choices[key] === "local") return clone(l);
      if (choices[key] === "remote") return clone(r);
      clashes.push({ key, group, id, base: b, local: l, remote: r });
      return clone(r);
    }
    for (const group of MERGE_GROUPS) {
      const b = records(base[group]),
        l = records(local[group]),
        r = records(remote[group]);
      const ids = new Set([...r.keys(), ...l.keys(), ...b.keys()]);
      result[group] = [];
      for (const id of ids) {
        let v = pick(group, id, b.get(id), l.get(id), r.get(id));
        if (v !== undefined) result[group].push(v);
      }
    }
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    for (const k of keys) {
      if (MERGE_GROUPS.includes(k)) continue;
      const v = pick(k, k, base[k], local[k], remote[k]);
      if (v === undefined) delete result[k];
      else result[k] = v;
    }
    if (!clashes.length) {
      const known = new Set([...orphanKeys(base), ...orphanKeys(local), ...orphanKeys(remote)]);
      for (const k of orphanKeys(result))
        if (!known.has(k)) {
          let z = JSON.parse(k);
          warnings.push({
            message:
              "Mã " +
              z[1] +
              " đang tham chiếu tới " +
              z[4] +
              " đã bị xóa trên thiết bị khác. Kiểm tra và sửa dữ liệu liên quan trước khi đồng bộ.",
          });
        }
      // A receipt entered concurrently with an invoice reassignment still belongs
      // to that invoice. Show the proposed customer change before applying it.
      const customers = new Map(result.invoices.map(x => [x.id, x.customerId]));
      const priorReceipts = records(base.collections);
      for (const entry of result.collections) {
        const customer = customers.get(entry.invoiceId);
        if (!customer || customer === entry.customerId) continue;
        const prior = priorReceipts.get(entry.id);
        if (prior && prior.customerId === entry.customerId && prior.invoiceId === entry.invoiceId &&
            base.invoices.some(x => x.id === entry.invoiceId && x.customerId === customer)) continue;
        warnings.push({
          payment: entry.invoiceId,
          message: "Hóa đơn " + entry.invoiceId + " đã đổi khách hàng. Chuyển phiếu thu " + entry.id +
            " (" + fmtMoney(entry.amount) + ") từ " + entry.customerId + " sang " + customer + " theo hóa đơn?",
          label: "Tôi xác nhận chuyển phiếu thu này",
        });
        entry.customerId = customer;
      }
      const bp = paymentState(base),
        lp = paymentState(local),
        rp = paymentState(remote),
        mp = paymentState(result);
      for (const id of new Set([...bp.keys(), ...lp.keys(), ...rp.keys()])) {
        const b = bp.get(id),
          l = lp.get(id),
          r = rp.get(id),
          m = mp.get(id);
        if (m && !equal(l, b) && !equal(r, b) && !equal(l, r) && !equal(m, l) && !equal(m, r)) {
          const details = [
            "Thu trực tiếp: " + fmtMoney(m.direct),
            ...m.entries.map((x) => x.id + ": " + fmtMoney(x.amount)),
          ];
          warnings.push({
            payment: id,
            message:
              "Hai thiết bị cùng thu tiền cho hóa đơn " +
              id +
              ". Sau khi gộp: " +
              details.join(" · ") +
              ". Nếu thu trùng, đóng cửa sổ và sửa phiếu thu trên máy trước.",
          });
        }
      }
    }
    return { data: result, clashes, warnings };
  }
  function isEditing() {
    if (document.querySelector("#modal-root .modal")) return true;
    if (document.querySelector("#view-root input:focus, #view-root textarea:focus, #view-root select:focus"))
      return true;
    return (
      state.tab === "settings" &&
      Array.from(document.querySelectorAll('[id^="co-"]')).some((el) => el.value !== el.defaultValue)
    );
  }
  function dirty() {
    // Most polls see the exact JSON we just saved. Fall back to key-order-independent
    // comparison for older clients and PostgreSQL's jsonb ordering.
    return meta && snapshot() !== meta.base && !equal(state.db, JSON.parse(meta.base));
  }
  function synced() {
    status("Đã đồng bộ • phiên bản " + meta.revision, "ok");
    window.gpBackups?.tick();
  }
  function offline() {
    status("Mất mạng • giữ dữ liệu trên máy, tự thử lại khi có mạng", "attention", true);
  }
  function fail(e) {
    if (navigator.onLine === false) return offline();
    status("Chưa đồng bộ • " + (e.message || String(e)) + " • dữ liệu máy vẫn được giữ", "attention", true);
  }
  function schedule(delay = 300) {
    clearTimeout(timer);
    timer = setTimeout(() => tick(false), delay);
  }
  function finish() {
    busy = false;
    if (queued) {
      queued = false;
      schedule(0);
    }
  }
  function assertCurrent() {
    if (localStorage.getItem(STORAGE_KEY) !== savedRaw) throw Error("Tab khác vừa lưu, đang kiểm tra lại");
  }
  // A second tab shares both keys. Never pair its new base with this tab's stale data.
  function refreshTab() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== savedRaw) {
      if (isEditing()) {
        status("Tab khác vừa lưu. Hoàn tất chỉnh sửa để cập nhật.", "attention");
        return false;
      }
      const newer = JSON.parse(raw);
      checkData(newer);
      savedRaw = raw;
      state.db = newer;
      reviewPlan = null;
      firstRun = false;
      showFirstGate();
      render();
    }
    if (uid && !firstRun) meta = accountMeta();
    return true;
  }
  function save() {
    let previous;
    try {
      previous = savedRaw ? JSON.parse(savedRaw) : null;
      if (firstRun) throw Error("Hãy tải dữ liệu cloud trước.");
      checkData(state.db);
      const current = localStorage.getItem(STORAGE_KEY);
      if (current !== savedRaw) {
        const other = JSON.parse(current);
        checkData(other, "Dữ liệu ở tab khác");
        const merged = mergeDB(previous, state.db, other);
        if (merged.clashes.length || merged.warnings.length)
          throw Error("Tab khác đã sửa cùng dữ liệu. Đóng biểu mẫu và kiểm tra lại trước khi nhập tiếp.");
        checkData(merged.data, "Dữ liệu sau khi gộp");
        state.db = merged.data;
      }
      const next = snapshot();
      localStorage.setItem(STORAGE_KEY, next);
      savedRaw = next;
    } catch (e) {
      state.db = validData(previous) ? previous : loadDB();
      saveError =
        "Chưa lưu • " +
        (e.name === "QuotaExceededError"
          ? "Bộ nhớ trình duyệt đầy. Hãy giải phóng dung lượng rồi lưu lại."
          : e.message);
      draw();
      toast(saveError, "err");
      return false;
    }
    saveError = "";
    reviewPlan = null;
    if (navigator.onLine === false) offline();
    else if (!uid) status("Đã lưu trên máy • đăng nhập để đồng bộ", "attention");
    else if (!meta) status("Chỉ lưu trên máy • kiểm tra thiết lập đồng bộ", "attention");
    else status("Đã lưu trên máy • chờ đồng bộ", "attention");
    schedule();
    return true;
  }
  function keepReview(base, local, r, m, choices = {}) {
    reviewPlan = {
      base: clone(base),
      local: clone(local),
      remote: clone(r.payload),
      revision: Number(r.revision),
      clashes: m.clashes,
      warnings: m.warnings,
      choices,
    };
    try {
      put(MERGE_ARCHIVE, { savedAt: new Date().toISOString(), ...reviewPlan });
    } catch (e) {
      console.warn("Merge archive", e);
    }
    status(
      "Cần đối chiếu " + (m.clashes.length + m.warnings.length) + " thay đổi • chưa ghi đè dữ liệu",
      "attention",
    );
  }
  // Persist the data and its common ancestor together, rolling back on quota errors.
  function applyCloud(r, next, local) {
    checkRow(r);
    checkData(next);
    assertCurrent();
    if (local)
      put(MERGE_ARCHIVE, {
        savedAt: new Date().toISOString(),
        revision: Number(r.revision),
        base: JSON.parse(meta.base),
        local,
        remote: r.payload,
      });
    else if (savedRaw) localStorage.setItem(BACKUP, savedRaw);
    const raw = JSON.stringify(next);
    localStorage.setItem(STORAGE_KEY, raw);
    try {
      remember(r.revision, JSON.stringify(r.payload));
    } catch (e) {
      if (savedRaw === null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, savedRaw);
      throw e;
    }
    savedRaw = raw;
    state.db = next;
    reviewPlan = null;
    firstRun = false;
    showFirstGate();
    render();
    if (dirty()) status("Đã gộp trên máy • chờ đồng bộ", "attention");
    else synced();
  }
  function exportReview() {
    const a = reviewPlan || read(MERGE_ARCHIVE);
    if (!a) return toast("Chưa có bản đối chiếu.", "warn");
    downloadBlob(
      JSON.stringify(a, null, 2),
      "GP_RIO_Doi_Chieu_" + todayStr() + ".json",
      "application/json;charset=utf-8",
    );
  }
  function openReview() {
    if (!reviewPlan) {
      toast("Không có xung đột đang chờ. Bấm Đồng bộ ngay để kiểm tra.", "warn");
      return;
    }
    if (isEditing()) return toast("Hãy hoàn tất chỉnh sửa trước khi đối chiếu.", "warn");
    const plan = (displayedPlan = reviewPlan);
    const canApply = plan.warnings.every((w) => w.payment);
    const fmt = (v) => (v === undefined ? "(Đã xóa / chưa có)" : JSON.stringify(v, null, 2));
    let body =
      '<p class="mb-3">Chọn bản đúng cho từng mục. Các thay đổi độc lập sẽ được gộp tự động. Nếu chưa chắc, hãy tải bản đối chiếu và kiểm tra trước.</p>';
    body += plan.warnings
      .map(
        (w, i) =>
          '<div class="card mb-3 text-amber"><p>' +
          esc(w.message) +
          "</p>" +
          (w.payment
            ? '<label><input type="checkbox" id="gp-payment-' +
              i +
              '"> ' + esc(w.label || "Tôi đã kiểm tra, giữ tất cả khoản thu trên") + '</label>'
            : "") +
          "</div>",
      )
      .join("");
    body += plan.clashes
      .map(
        (c, i) =>
          '<div class="card mb-3"><b>' +
          esc((MERGE_NAMES[c.group] || c.group) + " — " + c.id) +
          '</b><div class="grid-2 mt-2"><div><label>Trên máy này</label><pre class="sync-compare">' +
          esc(fmt(c.local)) +
          '</pre></div><div><label>Trên cloud</label><pre class="sync-compare">' +
          esc(fmt(c.remote)) +
          '</pre></div></div><select id="gp-choice-' +
          i +
          '" class="select mt-2"><option value="">Chọn bản chính xác</option><option value="local">Giữ bản máy này</option><option value="remote">Giữ bản cloud</option></select></div>',
      )
      .join("");
    openModal(
      "Đối chiếu dữ liệu đồng bộ",
      body,
      '<button class="btn" onclick="gpSync.exportReview()">Tải bản đối chiếu JSON</button><button class="btn" onclick="closeModal()">Đóng</button>' +
        (canApply
          ? '<button class="btn btn-primary" onclick="gpSync.resolveReview()">Áp dụng lựa chọn</button>'
          : ""),
      "modal-lg",
    );
  }
  async function resolveReview() {
    if (busy || !displayedPlan || !meta || !uid) return;
    const p = displayedPlan,
      choices = { ...p.choices };
    for (let i = 0; i < p.clashes.length; i++) {
      const val = document.getElementById("gp-choice-" + i)?.value;
      if (!val) return toast("Hãy chọn bản đúng cho từng mục.", "warn");
      choices[p.clashes[i].key] = val;
    }
    if (p.warnings.some((w, i) => !w.payment || !document.getElementById("gp-payment-" + i)?.checked))
      return toast("Hãy đối chiếu các khoản thu trước khi xác nhận.", "warn");
    if (!confirm("Áp dụng lựa chọn này? Bản đối chiếu trước khi gộp vẫn được lưu trên máy.")) return;
    busy = true;
    try {
      const r = await row();
      if (!document.querySelector("#modal-root .modal") || displayedPlan !== p) return;
      if (
        !r ||
        Number(r.revision) !== p.revision ||
        !equal(r.payload, p.remote) ||
        !equal(state.db, p.local) ||
        !equal(JSON.parse(meta.base), p.base) ||
        rawDB() !== savedRaw ||
        reviewPlan !== p
      ) {
        closeModal();
        reviewPlan = null;
        toast("Dữ liệu đã thay đổi. Hãy đối chiếu lại.", "warn");
        queued = true;
        return;
      }
      const merged = mergeDB(p.base, p.local, r.payload, choices);
      if (merged.clashes.length || !equal(merged.warnings, p.warnings)) {
        keepReview(p.base, p.local, r, merged, choices);
        closeModal();
        openReview();
        return;
      }
      applyCloud(r, merged.data, p.local);
      closeModal();
      queued = true;
    } catch (e) {
      fail(e);
      toast(msg, "err");
    } finally {
      finish();
    }
  }
  function showFirstGate() {
    firstGate?.classList.toggle("hidden", !firstRun);
  }
  async function row(fields = "revision,payload") {
    const r = await client.from("gp_rio_sync").select(fields).eq("user_id", uid).maybeSingle();
    if (r.error) throw r.error;
    return r.data;
  }
  async function restoreFirstData() {
    status("Đang tải dữ liệu đã lưu trên cloud…");
    const r = await row();
    checkRow(r);
    if (savedRaw && !validData(read(STORAGE_KEY))) {
      if (!confirm("Bản lưu trên máy không hợp lệ. Tải bản sao để kiểm tra rồi khôi phục dữ liệu cloud?")) {
        status("Đã dừng khôi phục để giữ bản lưu trên máy.", "attention");
        return;
      }
      downloadBlob(savedRaw, "GP_RIO_Kiem_Tra_" + todayStr() + ".json", "application/json;charset=utf-8");
    }
    applyCloud(r, r.payload);
  }
  async function session() {
    if (!client) client = createClient(cfg);
    const r = await client.auth.getSession();
    if (r.error) throw r.error;
    const id = r.data.session?.user?.id;
    if (id && id !== OWNER) {
      uid = null;
      meta = null;
      await client.auth.signOut({ scope: "local" });
      location.replace("./viewer.html");
      return false;
    }
    if (!id) {
      uid = null;
      meta = null;
      reviewPlan = null;
      status(firstRun ? "" : "Chỉ lưu trên máy • đăng nhập để đồng bộ", "attention");
      return false;
    }
    uid = id;
    return true;
  }
  function unlinked() {
    status("Chỉ lưu trên máy • sao lưu JSON và kiểm tra thiết lập đồng bộ", "attention");
  }
  async function tick(manual = false) {
    clearTimeout(timer);
    if (busy) {
      queued = true;
      return;
    }
    if (navigator.onLine === false) return offline();
    if (document.querySelector("#modal-root .modal") && displayedPlan) return;
    busy = true;
    try {
      const reconnect = !uid;
      if (!(await session()) || !refreshTab()) return;
      if (firstRun) {
        await restoreFirstData();
        return;
      }
      if (!meta) {
        // A missing baseline is never a reason to push the local snapshot.
        if (manual || reconnect) {
          const current = await row();
          assertCurrent();
          if (current && equal(state.db, current.payload)) {
            checkRow(current);
            remember(current.revision, snapshot());
            synced();
            return;
          }
        }
        unlinked();
        return;
      }
      if ((!manual && !dirty()) || reviewPlan) {
        // Avoid downloading the entire ledger every 15 seconds while idle.
        const latest = await row("revision");
        if (!latest) throw Error("Không tìm thấy bản cloud");
        assertCurrent();
        if (Number(latest.revision) === meta.revision && !dirty()) {
          synced();
          return;
        }
        if (reviewPlan && Number(latest.revision) === reviewPlan.revision && !manual) {
          status("Cần đối chiếu • chưa ghi đè dữ liệu", "attention");
          return;
        }
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        assertCurrent();
        if (dirty() && !reviewPlan) {
          checkData(state.db);
          const sent = snapshot(),
            revision = meta.revision;
          status("Đã lưu trên máy • đang đồng bộ");
          // Only the client with the current revision can win this write.
          const res = await client
            .from("gp_rio_sync")
            .update({ payload: JSON.parse(sent), revision: revision + 1, updated_at: new Date().toISOString() })
            .eq("user_id", uid)
            .eq("revision", revision)
            .select("revision")
            .maybeSingle();
          if (res.error) throw res.error;
          if (res.data) {
            assertCurrent();
            if (Number(res.data.revision) !== revision + 1) throw Error("Phản hồi phiên bản không hợp lệ");
            remember(res.data.revision, sent);
            reviewPlan = null;
            if (!dirty()) {
              synced();
              return;
            }
            // Another local save landed while the upload was in flight.
            continue;
          }
        }
        const r = await row();
        checkRow(r);
        assertCurrent();
        if (
          Number(r.revision) < meta.revision ||
          (Number(r.revision) === meta.revision && !equal(JSON.parse(meta.base), r.payload))
        ) {
          throw Error("Phiên bản cloud không khớp. Hãy sao lưu và kiểm tra lại");
        }
        if (Number(r.revision) === meta.revision) {
          if (!dirty()) {
            synced();
            return;
          }
          continue;
        }
        if (isEditing()) {
          status("Có bản mới • sẽ cập nhật khi bạn hoàn tất chỉnh sửa", "attention");
          return;
        }
        if (!dirty()) {
          applyCloud(r, r.payload);
          return;
        }
        const base = JSON.parse(meta.base),
          local = clone(state.db);
        const merged = mergeDB(base, local, r.payload);
        if (merged.clashes.length || merged.warnings.length) {
          keepReview(base, local, r, merged);
          return;
        }
        applyCloud(r, merged.data, local);
        if (!dirty()) return;
      }
      status("Có thay đổi chờ gửi • sẽ tự thử lại", "attention", true);
      schedule(2000);
    } catch (e) {
      fail(e);
    } finally {
      finish();
    }
  }
  function open() {
    let body =
      '<p class="text-muted mb-3">Dùng cùng dự án Supabase và cùng tài khoản trên hai thiết bị. Không nhập secret key hoặc service_role key.</p>' +
      '<div class="form-grid"><div class="field col-span-2"><label>Project URL</label><input id="gs-url" class="input" placeholder="https://...supabase.co" value="' +
      esc(cfg.url || "") +
      '"></div>' +
      '<div class="field col-span-2"><label>Publishable key (hoặc anon key)</label><input id="gs-key" class="input" value="' +
      esc(cfg.key || "") +
      '"></div>' +
      '<div class="field"><label>Email</label><input id="gs-email" class="input" type="email" autocomplete="username"></div>' +
      '<div class="field"><label>Mật khẩu</label><input id="gs-pass" class="input" type="password" autocomplete="current-password"></div></div>' +
      '<p class="mt-3 text-muted">Thiết bị mới sẽ tải dữ liệu sau khi đăng nhập. Khi thay sổ riêng chưa liên kết, ứng dụng sẽ tạo bản dự phòng trên máy.</p>' +
      '<div class="flex flex-wrap gap-2 mt-3"><button class="btn btn-primary" onclick="gpSync.login()">Đăng nhập</button><button class="btn" onclick="gpSync.initCloud()">Tạo bản cloud đầu tiên</button><button class="btn" onclick="gpSync.loadCloud()">Tải bản cloud về máy</button><button class="btn" onclick="gpSync.logout()">Đăng xuất</button></div>';
    openModal(
      "Đồng bộ dữ liệu",
      body,
      '<button class="btn" onclick="closeModal()">Đóng</button>',
      "modal-lg",
    );
  }
  async function login(fromFirst) {
    if (busy) return toast("Đang kiểm tra kết nối, vui lòng thử lại.", "warn");
    let url = fromFirst ? projectDefaults.url : document.getElementById("gs-url").value.trim().replace(/\/+$/, ""),
      key = fromFirst ? projectDefaults.key : document.getElementById("gs-key").value.trim(),
      email = document.getElementById(fromFirst ? "gp-first-email" : "gs-email").value.trim(),
      password = document.getElementById(fromFirst ? "gp-first-pass" : "gs-pass").value;
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !keyValid(key) || !email || !password)
      return toast("Kiểm tra URL, publishable key, email và mật khẩu.", "err");
    busy = true;
    try {
      let next = { url, key };
      const candidate = client && cfg.url === url && cfg.key === key ? client : createClient(next);
      const r = await candidate.auth.signInWithPassword({ email, password });
      if (r.error) throw r.error;
      if (r.data.user.id !== OWNER) {
        await candidate.auth.signOut({ scope: "local" });
        location.replace("./viewer.html");
        return;
      }
      put(CFG, next);
      cfg = next;
      client = candidate;
      uid = r.data.user.id;
      meta = firstRun ? null : accountMeta();
      const field = document.getElementById(fromFirst ? "gp-first-pass" : "gs-pass");
      if (field) field.value = "";
      if (firstRun) {
        await restoreFirstData();
        if (firstRun) return;
        closeModal();
      } else if (meta) {
        closeModal();
        queued = true;
      } else {
        unlinked();
        queued = true;
      }
      toast("Đăng nhập thành công");
    } catch (e) {
      fail(e);
      toast(msg, "err");
    } finally {
      finish();
    }
  }
  async function initCloud() {
    if (firstRun) return toast("Thiết bị mới phải tải dữ liệu cloud, không tạo bản trống.", "warn");
    if (!uid || busy) return toast("Cần đăng nhập và đợi đồng bộ hoàn tất.", "warn");
    if (!confirm("Tạo bản cloud từ dữ liệu trên máy này? Chỉ thực hiện trên máy có dữ liệu đầy đủ.")) return;
    busy = true;
    try {
      if (await row("revision")) {
        toast("Đã có dữ liệu cloud. Không ghi đè.", "warn");
        return;
      }
      assertCurrent();
      checkData(state.db);
      const sent = snapshot();
      const r = await client
        .from("gp_rio_sync")
        .insert({ user_id: uid, revision: 1, payload: JSON.parse(sent) })
        .select("revision")
        .single();
      if (r.error) throw r.error;
      assertCurrent();
      remember(r.data.revision, sent);
      closeModal();
      if (dirty()) queued = true;
      else synced();
    } catch (e) {
      fail(e);
      toast(msg, "err");
    } finally {
      finish();
    }
  }
  async function loadCloud() {
    if (!uid || busy) return toast("Cần đăng nhập và đợi đồng bộ hoàn tất.", "warn");
    if (dirty() || reviewPlan) return toast("Còn thay đổi chưa gửi. Hãy dùng Đồng bộ ngay hoặc Đối chiếu.", "warn");
    if (!confirm("Thay dữ liệu máy bằng bản cloud? Dữ liệu riêng chưa liên kết sẽ được sao lưu trước.")) return;
    busy = true;
    try {
      const before = snapshot(),
        r = await row();
      checkRow(r);
      if (snapshot() !== before) throw Error("Dữ liệu máy vừa thay đổi, thử lại");
      if (meta && Number(r.revision) < meta.revision) throw Error("Bản cloud cũ hơn bản trên máy");
      if (!meta && !equal(state.db, r.payload)) exportJSON();
      applyCloud(r, r.payload);
      closeModal();
      toast("Đã tải dữ liệu cloud");
    } catch (e) {
      fail(e);
      toast(msg, "err");
    } finally {
      finish();
    }
  }
  async function logout() {
    if (!client || busy) return;
    if (!confirm("Đăng xuất đồng bộ? Dữ liệu trên máy vẫn được giữ.")) return;
    busy = true;
    try {
      const r = await client.auth.signOut({ scope: "local" });
      if (r.error) throw r.error;
      uid = null;
      meta = null;
      reviewPlan = null;
      status("Đã đăng xuất • dữ liệu lưu trên máy", "attention");
      closeModal();
    } catch (e) {
      fail(e);
    } finally {
      finish();
    }
  }
  async function originalSeed() {
    if (!client || uid !== OWNER) throw Error("Cần đăng nhập tài khoản Admin");
    let r = await client.from("gp_rio_original_seed").select("payload").eq("id", 1).single();
    if (r.error) throw r.error;
    if (!validData(r.data.payload)) throw Error("Dữ liệu gốc không hợp lệ");
    return r.data.payload;
  }
  // Read snapshots using the signed-in owner's session and the table's SELECT-only policy.
  function canReadBackups() {
    return !!client && uid === OWNER && cfg.url === projectDefaults.url;
  }
  async function backups(entry) {
    if (!canReadBackups()) throw Error("Cần đăng nhập tài khoản quản trị.");
    const account = client;
    const fields = "backup_day,kind,revision,created_at";
    let query = account.from("gp_rio_backups").select(entry ? fields + ",payload" : fields).eq("user_id", uid);
    if (entry) {
      query = query.eq("backup_day", entry.backup_day).eq("kind", entry.kind).eq("revision", entry.revision);
    }
    const result = await query.order("created_at", { ascending: false }).limit(entry ? 1 : 31);
    if (account !== client || !canReadBackups()) throw Error("Phiên đăng nhập đã thay đổi.");
    if (result.error) throw Error("Chưa đọc được lịch sử. Kiểm tra mạng và đăng nhập lại nếu cần.");
    if (!entry) return result.data;
    const record = result.data[0];
    if (!record) throw Error("Bản sao không còn trong lịch sử.");
    checkRow(record);
    return record.payload;
  }
  async function restoreBackup(entry) {
    const checkReady = () => {
      assertCurrent();
      if (!canReadBackups() || !meta || dirty() || reviewPlan || saveError || firstRun || !navigator.onLine)
        throw Error("Hoàn tất đồng bộ và đối chiếu trước khi khôi phục.");
      if (Array.from(document.querySelectorAll('[id^="co-"]')).some(el => el.value !== el.defaultValue))
        throw Error("Lưu thông tin công ty đang sửa trước khi khôi phục.");
    };
    if (busy) throw Error("Đang đồng bộ. Hãy thử lại sau vài giây.");
    checkReady();
    busy = true;
    try {
      const revision = meta.revision;
      const payload = await backups(entry);
      checkReady();
      if (!document.getElementById("backup-history")) return;
      if (equal(state.db, payload)) return toast("Dữ liệu hiện tại đã giống bản sao này.");
      if (!confirm("Khôi phục bản " + fmtDate(entry.backup_day) + " (phiên bản " + entry.revision +
        ", " + payload.invoices.length + " hóa đơn)? Toàn bộ sổ hiện tại trên các thiết bị sẽ được thay thế. Các thay đổi mới hơn có thể mất.")) return;
      checkReady();
      localStorage.setItem(BACKUP, savedRaw);
      // A restore must never merge silently with newer data on another device.
      const res = await client.from("gp_rio_sync")
        .update({ payload, revision: revision + 1, updated_at: new Date().toISOString() })
        .eq("user_id", uid).eq("revision", revision).select("revision").maybeSingle();
      if (res.error || !res.data || Number(res.data.revision) !== revision + 1) {
        queued = true;
        throw Error("Chưa xác nhận khôi phục. Hãy đồng bộ và kiểm tra phiên bản hiện tại.");
      }
      checkReady();
      applyCloud({ payload, revision: revision + 1 }, payload);
      closeModal();
      toast("Đã khôi phục và đồng bộ bản " + fmtDate(entry.backup_day));
    } finally {
      finish();
    }
  }
  window.gpSync = {
    canReadBackups,
    confirmedLedger: () => canReadBackups() && meta && tone === "ok" && !saveError && !reviewPlan
      ? {revision: meta.revision, json: meta.base} : null,
    backups,
    restoreBackup,
    save,
    open,
    login,
    initCloud,
    loadCloud,
    logout,
    originalSeed,
    now: () => tick(true),
    review: openReview,
    resolveReview,
    exportReview,
  };
  if (typeof validDB !== "function") saveDB = save;
  const previousRender = render;
  render = function () {
    previousRender();
    draw();
    window.gpBackups?.draw();
  };
  const previousClose = closeModal;
  closeModal = function () {
    const hadModal = !!document.querySelector("#modal-root .modal");
    displayedPlan = null;
    previousClose();
    if (hadModal && saveError) {
      saveError = "";
      schedule(0);
    } else if (reviewPlan || dirty()) schedule();
  };
  setInterval(() => {
    if (!document.hidden && navigator.onLine !== false) tick();
  }, 15000);
  window.addEventListener("online", () => tick());
  window.addEventListener("offline", offline);
  window.addEventListener("focus", () => tick());
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY || e.key === META) schedule(50);
  });
  function flush() {
    if (!firstRun && uid && dirty()) tick();
  }
  window.addEventListener("pagehide", flush);
  window.addEventListener("pageshow", (event) => { if (event.persisted) tick(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush();
    else tick();
  });
  const firstForm = document.getElementById("gp-first-form");
  if (firstForm)
    firstForm.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      let b = document.getElementById("gp-first-submit");
      b.disabled = true;
      try {
        await login(true);
      } finally {
        b.disabled = false;
      }
    });
  const firstRetry = document.getElementById("gp-first-retry");
  if (firstRetry)
    firstRetry.onclick = () => {
      if (!window.supabase) location.reload();
      else tick(true);
    };
  const firstRelogin = document.getElementById("gp-first-relogin");
  if (firstRelogin)
    firstRelogin.onclick = async () => {
      if (busy) return;
      if (uid) await logout();
      if (!uid) document.getElementById("gp-first-email")?.focus();
    };
  showFirstGate();
  tick();
})();
