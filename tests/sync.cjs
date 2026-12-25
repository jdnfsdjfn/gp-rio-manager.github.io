// Run with Node.js and Playwright. Only synthetic data is used.
// The local server substitutes an isolated test project before serving the app.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium, webkit, devices } = require("playwright");
const root = path.resolve(__dirname, "..");
const owner = fs.readFileSync(path.join(root, "sync.js"), "utf8").match(/const OWNER\s*=\s*"([^"]+)"/)[1];
const types = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".css": "text/css",
  ".woff2": "font/woff2",
};
let api,
  networkDown = false;
const server = http.createServer(async (req, res) => {
  if (networkDown) return req.socket.destroy();
  if (/^\/(auth|rest)\//.test(req.url)) {
    let body = "";
    for await (const chunk of req) body += chunk;
    return api(req, res, body);
  }
  const name = new URL(req.url, "http://localhost").pathname.replace(/^\/app\//, "") || "index.html";
  const file = path.resolve(root, name);
  const mime = types[path.extname(file)];
  if (!file.startsWith(root + path.sep) || !mime || !fs.existsSync(file)) return res.writeHead(404).end();
  let data = fs.readFileSync(file);
  if (["sync.js", "viewer.html"].includes(name)) {
    data = data
      .toString()
      .replace(/https:\/\/[a-z0-9-]+\.supabase\.co/g, "https://gp-test.supabase.co")
      .replace(/window\.supabase\.createClient\(\s*(url|PROJECT),/, "window.supabase.createClient(location.origin,")
      .replace(/sb_publishable_[\w-]+/g, "sb_publishable_local_test");
  }
  res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-cache" }).end(data);
});

const initial = {
  version: 3,
  company: { name: "Test", shortName: "T" },
  products: [{ id: "P1", name: "Dầu", opening: 10, unit: "L" }],
  customers: [{ id: "C1", name: "Test" }, { id: "C2", name: "Đại lý số hai" }],
  imports: [],
  expenses: [],
  collections: [],
  invoices: [{ id: "I1", date: "2026-01-01", customerId: "C1", items: [{ spId: "P1", qty: 1, price: 1000 }] }],
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, label) {
  for (let i = 0; i < 120; i++) {
    if (await test()) return;
    await delay(50);
  }
  throw Error("Timed out: " + label);
}
async function run(engine, executablePath) {
  const browser = await engine.launch({ executablePath });
  const base = "http://127.0.0.1:" + server.address().port + "/app/";
  let revision = 1,
    db = structuredClone(initial),
    patches = 0,
    stale = 0,
    fullReads = 0;
  let slow = false,
    unavailable = false,
    missing = false;
  let allowed = true,
    viewerReads = 0;
  const historyRows = [{ backup_day:"2026-01-01", kind:"initial", revision:1, created_at:"2026-01-01T12:00:00Z" }];
  const errors = [];
  const log = (message) => console.log(engine.name(), message);
  const status = (p) => p.locator("#gp-cloud-indicator").textContent();
  const now = (p) => p.evaluate(() => gpSync.now());
  const save = (p, id) =>
    p.evaluate((id) => {
      state.db.expenses.push({ id, amount: 100, date: "2026-01-01" });
      if (!validDB(state.db)) throw Error("Invalid test expense " + id + " / " + JSON.stringify(state.db.expenses));
      return saveDB();
    }, id);
  const synced = async (p) =>
    until(async () => (await status(p)).includes("Đã đồng bộ • phiên bản " + revision), "sync " + revision);
  api = async (req, res, body) => {
    const url = new URL(req.url, base),
      params = url.searchParams;
    const json = (value, status = 200) =>
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname === "/auth/v1/token") {
      return json({
        access_token: "mock",
        refresh_token: "test",
        token_type: "bearer",
        expires_in: 3600,
        user: { id: JSON.parse(body).email === "viewer@example.invalid" ? "viewer" : owner },
      });
    }
    if (url.pathname === "/auth/v1/logout") return json({});
    if (url.pathname === "/rest/v1/gp_rio_readonly" && req.method === "GET") {
      if (!allowed) return json([]);
      const row = { revision, updated_at: new Date().toISOString() };
      if (params.get("select").includes("payload")) {
        row.payload = db;
        viewerReads++;
      }
      return json([row]);
    }
    if (url.pathname === "/rest/v1/gp_rio_backups" && req.method === "GET" && params.get("user_id") === "eq." + owner) {
      const rows = historyRows.filter(r => ["backup_day","kind","revision"].every(k =>
        !params.has(k) || params.get(k) === "eq." + r[k]));
      return json(params.get("select").includes("payload") ? rows.map(r => ({...r,payload:initial})) : rows);
    }
    if (url.pathname !== "/rest/v1/gp_rio_sync" || params.get("user_id") !== "eq." + owner) {
      errors.push("Unexpected request " + url.pathname);
      return json({}, 404);
    }
    if (req.method === "GET") {
      if (missing) return json([]);
      if (params.get("select") === "revision") return json([{ revision }]);
      fullReads++;
      return json([{ revision, payload: db }]);
    }
    if (req.method !== "PATCH") {
      errors.push("Unexpected write " + req.method);
      return json({}, 404);
    }
    patches++;
    if (unavailable) {
      return json({ message: "Temporary failure" }, 503);
    }
    if (slow) await delay(550);
    if (params.get("revision") !== "eq." + revision || missing) {
      stale++;
      return json(
        { code: "PGRST116", details: "The result contains 0 rows", message: "Expected a single row" },
        406,
      );
    }
    const update = JSON.parse(body);
    assert.equal(update.revision, revision + 1);
    db = update.payload;
    revision++;
    return json({ revision });
  };
  async function device() {
    const ctx = await browser.newContext(
      engine === webkit ? devices["iPhone 13"] : { viewport: { width: 1080, height: 780 } },
    );
    await ctx.route("https://**/*", (route) => route.abort());
    ctx.on("page", (p) => {
      p.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      p.on("dialog", (d) => d.accept());
      p.setDefaultTimeout(7000);
    });
    const page = await ctx.newPage();
    await page.goto(base);
    await page.locator("#gp-first-email").fill("test@example.invalid");
    await page.locator("#gp-first-pass").fill("test");
    await page.locator("#gp-first-submit").click();
    return page;
  }
  try {
    const a = await device();
    await synced(a);
    assert.equal(await a.locator("#gp-first-run").isVisible(), false);
    const b = await device();
    await synced(b);
    assert.equal(patches, 0);
    assert.equal(await a.evaluate(() => state.db.invoices.length), 1);
    log("PASS fresh install and sign-in restore without writing");
    const reads = fullReads;
    await a.evaluate(() => window.dispatchEvent(new Event("focus")));
    await delay(150);
    assert.equal(fullReads, reads);
    log("PASS idle checks request only the revision");
    await a.evaluate(() => openProductModal("P1"));
    await a.locator("#p-name").fill("Máy tính");
    await a.locator(".modal-foot .btn-primary").click();
    await until(() => db.products[0].name === "Máy tính", "first upload");
    await save(b, "B1");
    await now(b);
    await until(() => db.expenses.length === 1, "independent edits");
    assert.equal(db.products[0].name, "Máy tính");
    assert.ok(stale > 0);
    await now(a);
    await synced(a);
    log("PASS concurrent independent edits survive stale revision");
    await a.evaluate(() => updateStockField("P1", "opening", 12));
    await now(a);
    await b.evaluate(() => updateStockField("P1", "opening", 15));
    await now(b);
    await b.locator("#gp-review-btn").click();
    await b.locator("#gp-choice-0").selectOption("local");
    db.products[0].opening = 23;
    revision++;
    await b.locator(".modal-foot .btn-primary").click();
    await until(async () => !(await b.locator(".modal").count()), "stale review closes");
    await until(async () => await b.locator("#gp-review-btn").isVisible(), "recheck");
    assert.equal(db.products[0].opening, 23);
    await b.locator("#gp-review-btn").click();
    await b.locator("#gp-choice-0").selectOption("local");
    await b.locator(".modal-foot .btn-primary").click();
    await until(() => db.products[0].opening === 15, "review");
    await now(a);
    await synced(a);
    log("PASS conflicting edits require a choice, stale review cannot apply");
    const receipt = (p, id) =>
      p.evaluate((id) => {
        state.db.collections.push({ id, invoiceId: "I1", customerId: "C1", date: "2026-01-02", amount: 100 });
        saveDB();
      }, id);
    await receipt(a, "A");
    await now(a);
    await receipt(b, "B");
    await now(b);
    await b.locator("#gp-review-btn").click();
    await b.locator(".modal-foot .btn-primary").click();
    assert.equal(db.collections.length, 1);
    await b.locator("#gp-payment-0").check();
    await b.locator(".modal-foot .btn-primary").click();
    await until(() => db.collections.length === 2, "payment review");
    await now(a);
    await synced(a);
    log("PASS concurrent receipts wait for explicit confirmation");
    // Simulate another device reassigning the invoice while this one adds a receipt.
    await a.evaluate(() => openCollectionModal("I1"));
    db.invoices[0].customerId = "C2";
    db.collections.forEach((x) => { x.customerId = "C2"; });
    revision++;
    await a.locator("#pt-amt").fill("100");
    await a.locator(".modal-foot .btn-primary").click();
    await now(a);
    await a.locator("#gp-review-btn").click();
    assert.ok((await a.locator(".modal-body").textContent()).includes("sang C2"));
    assert.equal(db.collections.length, 2);
    await a.locator("#gp-payment-0").check();
    await a.locator(".modal-foot .btn-primary").click();
    await until(() => db.collections.length === 3, "confirm reassignment");
    assert.ok(db.collections.every((x) => x.customerId === "C2"));
    await synced(a);
    log("PASS a concurrent change of customer requires confirmation for the new receipt");
    slow = true;
    const before = patches;
    await save(a, "S1");
    await until(() => patches > before, "slow upload");
    await save(a, "S2");
    await until(() => db.expenses.some((x) => x.id === "S2"), "queued save");
    slow = false;
    assert.equal(db.expenses.filter((x) => x.id === "S1").length, 1);
    await synced(a);
    log("PASS second save during an upload is sent automatically");
    unavailable = true;
    await save(a, "retry");
    await now(a);
    await until(async () => (await status(a)).includes("Chưa đồng bộ"), "upload error");
    unavailable = false;
    await a.reload();
    await until(() => db.expenses.some((x) => x.id === "retry"), "retry after reload");
    await synced(a);
    log("PASS failed upload survives reload and retries");
    await a.evaluate(() => {
      window.originalSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === STORAGE_KEY) throw new DOMException("full", "QuotaExceededError");
        window.originalSet.call(this, k, v);
      };
    });
    assert.equal(await save(a, "quota"), false);
    await a.evaluate(() => {
      Storage.prototype.setItem = window.originalSet;
    });
    assert.ok((await status(a)).includes("Chưa lưu"));
    assert.equal(await a.evaluate(() => state.db.expenses.some((x) => x.id === "quota")), false);
    await now(a);
    assert.ok(!db.expenses.some((x) => x.id === "quota"));
    log("PASS local quota failure rolls back and blocks false success");
    await a.reload();
    await synced(a);
    const good = structuredClone(db);
    const prev = patches;
    db.products.push(db.products[0]);
    revision++;
    await now(a);
    await until(async () => (await status(a)).includes("trùng mã"), "invalid cloud data");
    assert.deepEqual(await a.evaluate(() => state.db), good);
    db = good;
    revision++;
    await now(a);
    await synced(a);
    assert.equal(patches, prev);
    log("PASS duplicate cloud IDs cannot replace valid local data");
    missing = true;
    const fresh = await device();
    await until(async () => (await status(fresh)).includes("Không tìm thấy"), "missing cloud");
    assert.equal(await fresh.locator("#gp-first-run").isVisible(), true);
    assert.equal(patches, prev);
    missing = false;
    await fresh.locator("#gp-first-retry").click();
    await synced(fresh);
    log("PASS missing cloud row keeps fresh devices locked and retry restores");
    await fresh.context().close();
    await b.context().close();
    {
      await a.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await a.waitForFunction(() => navigator.serviceWorker.controller !== null);
      // WebKit can fail navigation in Playwright offline mode before the worker runs.
      // Drop HTTP connections at the server so cached pages must work on their own.
      networkDown = true;
      if (engine === chromium) await a.context().setOffline(true);
      await a.reload();
      assert.equal(await a.evaluate(() => !!window.supabase && !!window.gpSync), true);
      assert.ok(await a.evaluate(async () => {
        const nav = document.getElementById("primary-nav");
        await document.fonts.ready;
        return !!getComputedStyle(nav).getPropertyValue("--primary") &&
          Array.from(document.fonts).some((f) => f.family === "Instrument" && f.status === "loaded");
      }));
      assert.equal(await a.evaluate(() => DueDates.daysUntil("2026-11-20", "2026-12-22")), -32);
      assert.ok(await a.evaluate(() => validDB(state.db) && !state.db.expenses.some(x => x.id === "offline")));
      assert.equal(await save(a, "offline"), true);
      await a.waitForFunction(() => navigator.serviceWorker.controller !== null);
      assert.ok(await a.evaluate(async () => !!(await caches.match(location.href))));
      await a.reload();
      assert.equal(await a.evaluate(() => state.db.expenses.some((x) => x.id === "offline")), true);
      assert.equal(
        db.expenses.some((x) => x.id === "offline"),
        false,
      );
      networkDown = false;
      if (engine === chromium) await a.context().setOffline(false);
      else await a.evaluate(() => window.dispatchEvent(new Event("online")));
      await until(() => db.expenses.some((x) => x.id === "offline"), "automatic reconnect");
      log("PASS offline PWA reload, save, reopen, automatic reconnect");
    }
    await synced(a);
    const tab = await a.context().newPage();
    await tab.goto(base);
    await synced(tab);
    await tab.evaluate(() => openProductModal("P1"));
    await tab.locator("#p-name").fill("Tab 2");
    await save(a, "other-tab");
    await tab.locator(".modal-foot .btn-primary").click();
    await until(() => db.products[0].name === "Tab 2", "cross-tab merge");
    assert.ok(db.expenses.some((x) => x.id === "other-tab"));
    await now(a);
    await synced(a);
    log("PASS open form in another tab preserves independent saved records");
    await tab.evaluate(() => openProductModal("P1"));
    await tab.locator("#p-name").fill("Duplicate");
    await a.evaluate(() => updateStockField("P1", "opening", 42));
    await tab.locator(".modal-foot .btn-primary").click();
    assert.ok((await status(tab)).includes("Tab khác đã sửa"));
    assert.equal(await tab.locator("#p-name").inputValue(), "Duplicate");
    await tab.evaluate(() => closeModal());
    await until(() => db.products[0].opening === 42, "other tab update");
    assert.equal(db.products[0].name, "Tab 2");
    await tab.close();
    log("PASS stale tab cannot overwrite the same product");
    await now(a);
    await synced(a);
    const originalCompany = db.company.name;
    await a.evaluate(() => goTab("settings"));
    await a.locator("#co-name").fill("Unfinished");
    db.expenses.push({ id: "other-device", amount: 12 });
    revision++;
    await a.locator("#gp-cloud-indicator").click();
    await now(a);
    assert.equal(await a.locator("#co-name").inputValue(), "Unfinished");
    assert.equal(db.company.name, originalCompany);
    await a.evaluate(() => saveCompany());
    await until(() => db.company.name === "Unfinished", "after finishing company settings");
    assert.ok(db.expenses.some((x) => x.id === "other-device"));
    log("PASS remote changes wait for unfinished company settings");
    await synced(a);
    const oldDB = structuredClone(db);
    const oldRev = revision;
    assert.equal(
      await a.evaluate(() => {
        state.db = deepClone(SEED_DATA);
        return saveDB();
      }),
      false,
    );
    await now(a);
    assert.equal(revision, oldRev);
    assert.deepEqual(await a.evaluate(() => state.db), oldDB);
    log("PASS empty snapshot blocked");
    await a.goto(base + "viewer.html");
    await a.locator("#email").fill("viewer@example.invalid");
    await a.locator("#password").fill("test");
    await a.locator("#sign-in").click();
    await until(async () => (await a.locator("#status").textContent()).includes("Đã đồng bộ"), "viewer snapshot");
    assert.equal(await a.locator("#admin").isVisible(), false);
    await a.evaluate(() => refresh());
    assert.equal(viewerReads, 1);
    await a.locator('[data-tab="customers"]').click();
    await a.locator("#search").fill("dai ly");
    await until(async () => (await a.locator("#results article").count()) === 1, "staff search");
    assert.equal(await a.locator("#results article h3").textContent(), "Đại lý số hai");
    await a.evaluate(() => { window.searchInput = document.activeElement; });
    revision++;
    await a.evaluate(() => refresh());
    await until(() => viewerReads === 2, "viewer revision change");
    await until(
      async () => (await a.locator("#status").textContent()).includes("Phiên bản " + revision),
      "viewer current",
    );
    assert.ok(await a.evaluate(() => window.searchInput === document.activeElement && window.searchInput === document.getElementById("search")));
    log("PASS staff search survives cloud updates and matches Vietnamese accents");
    allowed = false;
    await a.locator("#refresh").click();
    await until(
      async () => (await a.locator("#status").textContent()).includes("Không có quyền"),
      "viewer revoked",
    );
    assert.equal(await a.locator("#tabs").isVisible(), false);
    log("PASS staff refresh on revision change and clear data after revocation");
    const staleBeforeRestore = stale;
    // A genuine origin-private Chromium directory exercises handle persistence,
    // read-back and file creation without accessing the user's Downloads.
    const admin = await device();
    await synced(admin);
    await admin.goto(base + "#sao-luu");
    await admin.reload();
    await synced(admin);
    const copied = admin.locator("#folder-status");
    const beforeBackup = patches;
    if (engine === chromium) {
      await admin.evaluate(() => {
        window.showDirectoryPicker = async ({startIn, mode}) => {
          if (mode !== "readwrite" || startIn !== "downloads") throw Error("Bad picker options");
          const root = await navigator.storage.getDirectory();
          return root.getDirectoryHandle("File web nhớt", {create:true});
        };
      });
      await admin.locator("#choose-folder").click();
      await until(async () => (await copied.textContent()).includes("Đã kiểm tra 1 tệp"), "first local backup");
      const name = "GP_RIO_2026-01-01_v1_ban-dau.json";
      const fileText = () => admin.evaluate(async name => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("File web nhớt");
        return (await (await folder.getFileHandle(name)).getFile()).text();
      }, name);
      assert.deepEqual(JSON.parse(await fileText()), initial);
      historyRows.unshift({ ...historyRows[0], backup_day:"2026-01-02", created_at:"2026-01-02T16:00:00Z", kind:"daily" });
      await admin.reload();
      await synced(admin);
      await until(async () => (await copied.textContent()).includes("Đã kiểm tra 2 tệp"), "catch up across reload");
      log("PASS automatic folder backup and catch-up after a missed night");
      const latest = () => admin.evaluate(async () => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("File web nhớt");
        const file = await (await folder.getFileHandle("GP_RIO_moi_nhat.json")).getFile();
        return JSON.parse(await file.text());
      });
      assert.deepEqual(await latest(), db);
      db.company.name = "New synced version";
      revision++;
      await now(admin);
      await synced(admin);
      await until(async () => (await latest()).company.name === db.company.name, "live local backup");
      assert.deepEqual(await latest(), db);
      log("PASS automatic update of latest JSON after sync without clicking download");
      await admin.evaluate(async name => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("File web nhớt");
        const stream = await (await folder.getFileHandle(name)).createWritable();
        await stream.write("Existing user file");
        await stream.close();
      }, name);
      await admin.reload();
      await synced(admin);
      await until(async () => (await copied.textContent()).includes("trùng tên"), "conflicting file");
      assert.equal(await fileText(), "Existing user file");
      await admin.locator("#stop-backups").click();
      await until(async () => (await copied.textContent()).includes("Đã ngắt"), "disconnect");
      await admin.reload();
      await synced(admin);
      assert.equal(await admin.locator("#stop-backups").isVisible(), false);
      assert.equal(await fileText(), "Existing user file");
      log("PASS local file collision and disconnect preserve existing files");
    }
    await admin.locator(".backup-history-btn").click();
    const history = admin.locator("#backup-history");
    const restore = history.getByText("Khôi phục", {exact:true}).first();
    await restore.waitFor();
    assert.ok(await history.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.equal(patches, beforeBackup);
    // A new cloud revision while the review window is open must defeat the restore.
    const changed = structuredClone(db);
    changed.company.name = "Newer data";
    db = changed;
    revision++;
    await restore.click();
    await until(() => stale > staleBeforeRestore, "conditional restore blocked");
    assert.deepEqual(db, changed);
    await admin.evaluate(() => closeModal());
    await now(admin);
    await synced(admin);
    await admin.locator(".backup-history-btn").click();
    await restore.click();
    await until(() => db.company.name === initial.company.name, "confirmed restore");
    await synced(admin);
    assert.deepEqual(db, initial);
    assert.deepEqual(await admin.evaluate(() => state.db), initial);
    log("PASS admin-only history, conditional restore and stale revision protection");
    await admin.context().close();
    assert.deepEqual(errors, []);
  } catch (err) {
    for (const ctx of browser.contexts())
      for (const p of ctx.pages()) console.log("Status", await status(p).catch(() => "?"));
    throw err;
  } finally {
    await browser.close();
  }
}
server.listen(0, "127.0.0.1", async () => {
  try {
    if (process.argv[2] !== "webkit") await run(chromium, process.env.CHROMIUM_PATH);
    if (process.argv[2] !== "chromium") await run(webkit, process.env.WEBKIT_PATH);
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
