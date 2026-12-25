/* Cloud snapshots are made by pg_cron. This page mirrors them only to an
   owner-approved directory on this computer. No service keys or file uploads. */
window.gpBackups = (() => {
  "use strict";
  const folderName = "File web nhớt";
  const access = { mode: "readwrite" };
  const supported = typeof window.showDirectoryPicker === "function" && !!window.indexedDB;
  const el = id => document.getElementById(id);
  let copiedRevision = 0, appFolder, working = false, needsPermission = false, lastCheck = 0, lastDay = "";
  let note = "", warning = false, warned = false;
  const savedTime = entry => new Date(entry.created_at).toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit"
  }) + " • " + fmtDate(entry.backup_day);
  function filename(entry) {
    return "GP_RIO_" + entry.backup_day + "_v" + entry.revision +
      (entry.kind === "initial" ? "_ban-dau" : "") + ".json";
  }

  // IndexedDB can persist a directory handle. Windows paths and permission
  // grants themselves are never stored in the ledger or sent to Supabase.
  function directory(value) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("gp-rio-folder-v1", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("settings");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction("settings", value === undefined ? "readonly" : "readwrite");
          const store = tx.objectStore("settings");
          const request = value === undefined ? store.get("target") :
            value === null ? store.delete("target") : store.put(value, "target");
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = () => reject(tx.error || Error("Không thể lưu lựa chọn thư mục."));
        } catch (err) { reject(err); }
        finally { db.close(); }
      };
    });
  }

  function draw() {
    const status = el("folder-status");
    if (!status) return;
    status.textContent = supported ? note || "Chưa kết nối thư mục trên máy này." :
      "Muốn chép tự động vào thư mục, hãy mở trang này trên máy tính bằng Chrome hoặc Edge. Bạn vẫn xem được lịch sử trên điện thoại.";
    status.classList.toggle("text-amber", warning);
    for (const id of ["choose-folder","grant-folder","stop-backups"]) {
      el(id).hidden = !supported || (id === "grant-folder" ? !needsPermission :
        id === "stop-backups" && !appFolder);
      el(id).disabled = working;
    }
    el("choose-folder").textContent = appFolder ? "Chọn lại thư mục" : "Chọn thư mục File web nhớt";
  }
  function report(message, warn = false) {
    note = message;
    warning = warn;
    if (warn && appFolder && !warned && !el("folder-status") && !document.hidden) {
      toast("Chưa chép đủ bản sao vào File web nhớt. Hãy kiểm tra mục Cài đặt.", "warn");
      warned = true;
    }
    draw();
  }
  function problem(err) {
    if (err.name === "AbortError") return;
    if (err.name === "NotAllowedError") {
      needsPermission = !!appFolder;
      report("Chưa có quyền ghi. Chọn thư mục và cho phép chỉnh sửa tệp.", true);
    } else if (err.name === "NotFoundError") {
      report("Không tìm thấy thư mục. Hãy chọn lại thư mục.", true);
    } else {
      report("Chưa lưu đủ bản trên máy. " + (err.message || "Hãy kiểm tra quyền ghi và dung lượng."), true);
    }
  }
  async function locked(task) {
    if (working) return;
    working = true;
    draw();
    try {
      if (navigator.locks) await navigator.locks.request("gp-rio-folder-v1", task);
      else await task();
    } catch (err) { problem(err); }
    finally { working = false; draw(); }
  }

  async function copyOne(folder, entry, verified) {
    const name = filename(entry);
    let handle, file;
    try {
      handle = await folder.getFileHandle(name);
      file = await handle.getFile();
    } catch (err) {
      if (err.name !== "NotFoundError") throw err;
    }
    const signature = f => f.size + ":" + f.lastModified;
    if (file && file.size && verified[name] === signature(file)) return signature(file);
    const payload = await gpSync.backups(entry);
    const text = JSON.stringify(payload, null, 2);
    if (file && file.size) {
      if (await file.text() !== text) throw Error("Tệp trùng tên có nội dung khác. Hãy đổi tên tệp " + name + " rồi thử lại.");
      return signature(file);
    }
    if (!gpSync.canReadBackups()) throw Error("Cần đăng nhập lại.");
    if (!handle) handle = await folder.getFileHandle(name, { create: true });
    if ((await handle.getFile()).size) throw Error("Tệp vừa thay đổi. Hãy kiểm tra " + name);
    return signature(await writeVerified(handle, text));
  }

  async function writeVerified(handle, text) {
    if (!gpSync.canReadBackups()) throw Error("Cần đăng nhập lại.");
    const stream = await handle.createWritable();
    try {
      await stream.write(text);
      await stream.close();
    } catch (err) {
      await stream.abort().catch(() => {});
      throw err;
    }
    const written = await handle.getFile();
    if (await written.text() !== text) throw Error("Không xác minh được " + handle.name);
    return written;
  }

  async function fingerprint(text) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes)).join("-");
  }

  // Replace only our last verified file. If someone edited it outside the app,
  // preserve their copy and start a new rolling file alongside it.
  async function updateLatest(config, current) {
    const prior = config.latest;
    if (prior && prior.revision > current.revision) return;
    const payload = JSON.parse(current.json);
    if (!validDB(payload)) throw Error("Bản đồng bộ không hợp lệ.");
    const text = JSON.stringify(payload, null, 2);
    const hash = await fingerprint(text);
    let name = prior?.name || "GP_RIO_moi_nhat.json";
    let handle = await config.folder.getFileHandle(name, {create: true});
    const file = await handle.getFile();
    const existing = file.size ? await fingerprint(await file.text()) : null;
    if (existing !== hash) {
      if (existing && existing !== prior?.hash) {
        name = "GP_RIO_moi_nhat_" + crypto.randomUUID().slice(0, 8) + ".json";
        handle = await config.folder.getFileHandle(name, {create: true});
        if ((await handle.getFile()).size) throw Error("Tên tệp đã được sử dụng.");
      }
      if (gpSync.confirmedLedger()?.revision !== current.revision) return;
      await writeVerified(handle, text);
    }
    config.latest = { name, hash, revision: current.revision };
    await directory(config);
    copiedRevision = current.revision;
  }


  async function mirror(includeHistory = true) {
    if (includeHistory) lastCheck = Date.now();
    const config = await directory();
    appFolder = config?.folder;
    if (!appFolder) return report("Chưa kết nối thư mục trên máy này.");
    if (!gpSync.canReadBackups()) return report("Đăng nhập tài khoản quản trị để chép bản sao.", true);
    needsPermission = (await appFolder.queryPermission(access)) !== "granted";
    if (needsPermission) return report("Trình duyệt cần cấp lại quyền ghi vào File web nhớt.", true);
    report("Đang kiểm tra các bản sao trên máy…");
    const current = gpSync.confirmedLedger();
    if (current) await updateLatest(config, current);
    const message = config.latest ? "Đã tự lưu " + config.latest.name + " • phiên bản " + config.latest.revision + ". " : "";
    if (!includeHistory) {
      report(message || "Chờ đồng bộ để tự lưu.");
      return;
    }
    const rows = await gpSync.backups();
    if (!rows.length) throw Error("Chưa tìm thấy bản sao trên máy chủ.");
    const verified = {};
    let firstError;
    for (const entry of rows) {
      if (!gpSync.canReadBackups()) throw Error("Đã đăng xuất.");
      try {
        verified[filename(entry)] = await copyOne(appFolder, entry, config.verified || {});
      } catch (err) {
        if (!firstError) firstError = err;
        if (err.name === "NotAllowedError" || !navigator.onLine) break;
      }
    }
    await directory({...config, verified});
    if (firstError) throw firstError;
    const newest = rows[0];
    // During the first afternoon there is no previous nightly run to catch up on.
    lastDay = rows.find(r => r.kind === "daily")?.backup_day || addDays(newest.backup_day, -1);
    warned = false;
    report(message + "Đã kiểm tra " + rows.length + " tệp trong lịch sử. Bản lưu gần nhất lúc " +
      savedTime(newest) + " • phiên bản " + newest.revision + ".");
  }

  // Called after sync and on return to the app. Retry missing nights without
  // querying the history on every normal 15-second sync poll.
  function tick() {
    if (!appFolder || working || needsPermission || !gpSync.canReadBackups() || !navigator.onLine) return;
    const hour = Number(new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Ho_Chi_Minh",hour:"2-digit",hourCycle:"h23"}).format(new Date()));
    const expected = hour >= 23 ? todayStr() : addDays(todayStr(), -1);
    const historyDue = lastDay < expected && Date.now() - lastCheck >= 55000;
    const current = gpSync.confirmedLedger();
    if (!historyDue && (!current || current.revision <= copiedRevision)) return;
    void locked(() => mirror(historyDue));
  }
  async function choose() {
    if (!gpSync.canReadBackups()) return toast("Đăng nhập tài khoản quản trị trước khi chọn thư mục.", "warn");
    try {
      let folder = await window.showDirectoryPicker({id:"gp-rio-backup", startIn:"downloads", mode:"readwrite"});
      if (folder.name.toLowerCase() === "downloads") {
        folder = await folder.getDirectoryHandle(folderName, {create: true});
      }
      if (folder.name.normalize("NFC").toLowerCase() !== folderName.toLowerCase()) {
        return toast("Hãy tạo hoặc chọn đúng thư mục File web nhớt trong Downloads.", "warn");
      }
      await locked(async () => {
        const prior = await directory();
        if (!prior || !await prior.folder.isSameEntry(folder)) await directory({folder, verified:{}});
        copiedRevision = 0;
        appFolder = folder;
        needsPermission = false;
        lastDay = "";
        await mirror();
      });
    } catch (err) { problem(err); }
  }
  async function grant() {
    if (!appFolder || !gpSync.canReadBackups()) return toast("Hãy đăng nhập lại.", "warn");
    try {
      if (await appFolder.requestPermission(access) === "granted") await locked(mirror);
      else report("Chưa được cấp quyền ghi. Bản trên Supabase vẫn được giữ.", true);
    } catch (err) { problem(err); }
  }
  function stop() {
    return locked(async () => {
      await directory(null);
      appFolder = null;
      copiedRevision = 0;
      needsPermission = false;
      lastDay = "";
      report("Đã ngắt kết nối trên máy này. Các tệp đã sao lưu vẫn được giữ.");
    });
  }

  async function history() {
    openModal("Lịch sử sao lưu", '<div id="backup-history">Đang tải từ Supabase…</div>',
      '<label class="btn">Khôi phục từ tệp trên máy<input type="file" accept=".json" hidden onchange="importJSONFile(this)"></label>' +
      '<button class="btn" onclick="closeModal()">Đóng</button>');
    const container = el("backup-history");
    try {
      const rows = await gpSync.backups();
      if (!container.isConnected) return;
      container.innerHTML = '<p class="text-muted">Giờ Việt Nam · 30 ngày gần nhất. Khôi phục sẽ thay thế dữ liệu trên các thiết bị sau khi bạn xác nhận.</p>';
      if (!rows.length) container.textContent = "Chưa có bản sao trên máy chủ.";
      for (const row of rows) {
        const item = document.createElement("div");
        item.className = "backup-row";
        item.innerHTML = '<div><strong></strong><small></small></div><div class="flex flex-wrap gap-2">' +
          '<button class="btn btn-sm">Khôi phục</button></div>';
        item.querySelector("strong").textContent = savedTime(row);
        item.querySelector("small").textContent = (row.kind === "initial" ? "Bản đầu tiên" : "Hằng ngày") +
          " · phiên bản " + row.revision;
        const restore = item.querySelector("button");
        restore.onclick = async () => {
          restore.disabled = true;
          try { await gpSync.restoreBackup(row); }
          catch (err) { toast(err.message, "err"); }
          finally { restore.disabled = false; }
        };
        container.appendChild(item);
      }
    } catch (err) { container.textContent = err.message; }
  }

  function start() {
    draw();
    if (!supported || !window.gpSync?.canReadBackups) return;
    directory().then(config => {
      appFolder = config?.folder;
      if (!appFolder) return;
      report("Đã chọn File web nhớt. Chờ kết nối với Supabase.");
      tick();
    }).catch(problem);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
    setInterval(tick, 60000);
  }
  window.addEventListener("load", start);
  return { draw, tick, choose, grant, stop, history };
})();
