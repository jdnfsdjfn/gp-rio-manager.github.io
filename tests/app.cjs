// Exercise the production UI with a synthetic ledger and no external network access.
const { chromium, webkit } = require("playwright"),
  assert = require("node:assert/strict");
const matrix = [
  ["desktop", chromium, 1366, 900],
  ["android", chromium, 360, 780],
  ["compact", chromium, 320, 640],
  ["iphone", webkit, 390, 844],
  ["ipad", webkit, 834, 1100],
];
const seed = {
  version: 3,
  company: {
    name: "CÔNG TY DẦU NHỚT THỬ NGHIỆM",
    defaultCreator: "Người thử nghiệm",
    address: "Thành phố Cần Thơ",
    shortName: "TS",
  },
  products: [],
  customers: [],
  invoices: [],
  expenses: [{ id: "E01", date: "2026-12-02", amount: 12345 }],
  imports: [],
  collections: [],
};
for (let i = 0; i < 60; i++)
  seed.products.push({
    id: "SP" + (100 + i),
    name: "Dầu nhờn động cơ cao cấp loại " + i,
    unit: "Xô 18L",
    opening: 100,
    price: 1550000,
    cost: 1300000,
    minStock: 20,
  });
for (let i = 0; i < 43; i++)
  seed.customers.push({
    id: "KH" + (100 + i),
    name: "Công ty hàng hải số " + i,
    area: "Cần Thơ",
    address: "Đường số 3, phường 1",
  });
for (let i = 0; i < 110; i++) {
  const prod = seed.products[i % 60],
    customerId = seed.customers[i % 43].id,
    id = "HD2026-" + (i + 1) + "~0011223344AF",
    date = "2026-12-10";
  seed.imports.push({
    id: "PN" + i,
    date,
    spId: prod.id,
    spName: prod.name,
    qty: 123,
    cost: prod.cost,
    supplier: "Nhà cung cấp",
  });
  if (i < 67)
    seed.invoices.push({
      id,
      date,
      customerId,
      dueDate: "2026-12-12",
      paidDirect: 0,
      items: [{ spId: prod.id, spName: prod.name, qty: 40, unit: prod.unit, price: prod.price }],
    });
  if (i < 28) seed.collections.push({ id: "PT" + i, date, customerId, invoiceId: id, amount: 200000 });
}
// Same-day invoices share one date in the summary, but remain separate in the ledger.
const dueSeed = {
  ...seed,
  collections: [],
  invoices: ["2026-12-26", "", "2026-11-20", "2026-12-22", "2026-11-20", "2026-11-01"].map(
    (dueDate, i) => ({
      ...seed.invoices[i],
      customerId: seed.customers[0].id,
      date: "2026-10-01",
      paidDirect: i === 5 ? 62000000 : 0,
      dueDate,
    }),
  ),
};
const dueLabels = ["20/11/2026", "22/12/2026", "26/12/2026"];
const dayLabels = ["Quá hạn 32 ngày", "Đến hạn hôm nay", "Còn 4 ngày"];

async function main() {
  for (const [device, engine, width, height] of matrix) {
    if (process.argv[2] && process.argv[2] !== device) continue;
    const browser = await engine.launch({
      executablePath: engine === webkit ? process.env.WEBKIT_PATH : process.env.CHROMIUM_PATH,
    });
    try {
      const p = await browser.newPage({
        viewport: { width, height },
        isMobile: device !== "desktop",
        hasTouch: device !== "desktop",
        serviceWorkers: "block",
        timezoneId: "Asia/Ho_Chi_Minh",
      });
      p.setDefaultTimeout(5000);
      const errors = [];
      p.on("pageerror", (err) => errors.push(err.message));
      p.on("dialog", (dialog) => dialog.accept());
      await p.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== "http://localhost") return route.abort();
        const file = url.pathname.slice(1);
        if (/^(index\.html|viewer\.html|interface\.css|fonts\/[\w-]+\.woff2|sync\.js|backups\.js|due-dates\.js|vendor\/[^/]+\/supabase\.js|[\w.-]+\.png)$/.test(file))
          return route.fulfill({ path: file });
        return route.abort();
      });
      await p.addInitScript((data) => localStorage.setItem("xt_gp_rio_manager_v3", JSON.stringify(data)), seed);
      await p.goto("http://localhost/index.html");
      await p.evaluate(() => document.fonts.ready.then(() => true));
      const nav = p.locator("#primary-nav [data-tab]");
      assert.equal(await nav.count(), 5);
      await p.locator("#sections .period select").selectOption("2026-12");
      assert.match(await p.locator(".metric small").first().innerText(), /^67 hóa đơn/);
      await p.locator(".columns button").last().click();
      assert.equal(await p.locator(".columns button").last().getAttribute("aria-expanded"), "true");
      await p.locator("#sections .period select").selectOption("all");
      await p.locator('[data-tab="imports"].nav-link').click();
      await p.locator("#sections .subtab").nth(1).click();
      assert.equal(await p.evaluate(() => state.tab), "inventory");
      await p.locator("#sections .subtab").nth(2).click();
      assert.equal(await p.evaluate(() => state.tab), "catalog");
      await p.locator('[data-tab="collections"].nav-link').click();
      const form = p.locator("form.entry-payment");
      await form.locator("[name=customer]").selectOption(seed.invoices[0].customerId);
      await form.locator("[name=invoice]").selectOption(seed.invoices[0].id);
      await form.locator("[name=amount]").fill("123000");
      await form.locator("[name=method]").selectOption("Tiền mặt");
      await form.locator("[name=note]").fill("Thu một phần");
      await form.locator(".btn-primary").click();
      assert.equal(await p.locator("#pt-inv").inputValue(), seed.invoices[0].id);
      assert.equal(await p.locator("#pt-amt").inputValue(), "123000");
      assert.equal(await p.locator("#pt-method").inputValue(), "Tiền mặt");
      assert.equal(await p.locator("#pt-note").inputValue(), "Thu một phần");
      assert.equal(await p.evaluate(() => state.db.collections.length), seed.collections.length);
      await p.evaluate(() => {
        closeModal();
        quickDraft = {};
        goTab("dashboard");
      });
      console.log(device, "PASS navigation, monthly dashboard and review before recording a payment");
      const result = await p.evaluate(() => {
        const issues = [];
        state.filters.printShowQR = false;
        const check = (name) => {
          const sw = document.documentElement.scrollWidth;
          if (sw > document.documentElement.clientWidth + 1) issues.push(name + " " + sw);
          const body = document.querySelector(".modal-body");
          if (body && body.scrollWidth > body.clientWidth + 1)
            issues.push(name + " modal " + body.scrollWidth + "/" + body.clientWidth);
        };
        for (const { id } of NAV_ITEMS.filter((x) => x.id)) {
          goTab(id);
          check(id);

          for (const sub of {
            debt: ["aging", "ledger"],
            catalog: ["customers"],
            imports: ["batches", "flat"],
            reports: ["profit", "monthly", "expenses"],
          }[id] || []) {
            setSubTab(id, sub);
            check(id + "-" + sub);
          }
          if (id === "collections") {
            state.fullHistory = true;
            render();
            check("full-history");
            state.fullHistory = false;
          }
          if (id === "print") {
            setFilter("printType", "statement");
            check("statement");
            setFilter("printType", "invoice");
          }
        }
        goTab("sales");
        for (const modal of [
          openInvoiceModal,
          openCollectionModal,
          openImportModal,
          openCustomerModal,
          openProductModal,
          openExpenseModal,
          openPrintInvoiceEditor,
        ]) {
          modal();
          check(modal.name);
          closeModal();
        }
        const search = document.querySelector('[data-fkey="salesQ"]');
        search.focus();
        return issues;
      });
      assert.deepEqual(result, []);
      console.log(device, "PASS 10 sections, subviews and 7 dialogs fit the viewport");
      await p.evaluate(() => {
        window.originalSearch = document.activeElement;
        window.initialMetrics = lastMetrics;
      });
      await p.locator('[data-fkey="salesQ"]').fill("cong ty hang hai so 32");
      await p.waitForFunction(() => document.querySelectorAll(".sales-ticket").length === 1);
      assert.ok(
        await p.evaluate(() => originalSearch === document.activeElement && initialMetrics === lastMetrics),
      );
      assert.ok((await p.locator(".ticket-customer").innerText()).includes("số 32"));
      console.log(device, "PASS unaccented search retains focus and reuses the ledger totals");
      const business = await p.evaluate(() => {
        const el = (id) => document.getElementById(id);
        const result = {};
        const first = state.db.products[0],
          originalStock = lastMetrics.invStock[0].endQ;
        openImportModal();
        saveImportBatch();
        result.import =
          state.db.imports.at(-1).spId === first.id && lastMetrics.invStock[0].endQ === originalStock + 12;
        openInvoiceModal();
        saveInvoice(false);
        const newInvoice = state.db.invoices.at(-1);
        result.sale =
          newInvoice.items[0].spId === first.id &&
          lastMetrics.invStock[0].endQ === originalStock &&
          lastMetrics.invRows.at(-1).remaining === 12 * first.price;
        openCollectionModal(newInvoice.id);
        setPtPct(0.5);
        saveCollection(false);
        const receipt = state.db.collections.at(-1);
        result.partial =
          receipt.amount === 6 * first.price && lastMetrics.invRows.at(-1).remaining === receipt.amount;
        openInvoiceModal(newInvoice.id);
        result.remaining = el("inv-draft-rem").textContent === fmtMoney(receipt.amount);
        document.querySelector("#modal-root button[onclick*='calcDraftInvTotal']").click();
        result.direct = Number(el("inv-paid").value) === receipt.amount;
        closeModal();
        openCollectionModal("", receipt.id);
        setPtPct(1);
        result.edit = Number(el("pt-amt").value) === 12 * first.price;
        saveCollection(true);
        openCollectionModal(state.db.invoices[0].id);
        el("pt-inv").value = newInvoice.id;
        el("pt-inv").dispatchEvent(new Event("change"));
        result.paid = el("pt-amt").value === "0" && lastMetrics.invRows.at(-1).remaining === 0;
        closeModal();
        openInvoiceModal(newInvoice.id);
        el("inv-cust").value = state.db.customers[1].id;
        saveInvoice(true);
        result.assignment = state.db.collections.at(-1).customerId === state.db.customers[1].id;
        goTab("print", { printInvId: newInvoice.id });
        result.creator = ["a4", "a5"].every((size) => {
          setFilter("printSize", size);
          return document.querySelector(".ps-sign-invoice").textContent.includes(state.db.company.defaultCreator);
        });
        openPrintInvoiceEditor();
        el("pe-creator").value = "Thử";
        savePrintInvoiceEdit();
        result.editPrint = document.querySelector(".ps-sign-invoice").textContent.includes("Thử");
        resetPrintInvoiceEdit();
        result.resetPrint = document
          .querySelector(".ps-sign-invoice")
          .textContent.includes(state.db.company.defaultCreator);
        result.save = JSON.stringify(state.db) === localStorage.getItem(STORAGE_KEY);
        return result;
      });
      for (const [name, value] of Object.entries(business)) assert.ok(value, device + " " + name);
      console.log(
        device,
        "PASS stock, invoice, partial payment, full payment, reassignment, print defaults and local save",
      );
      await p.evaluate(() => {
        goTab("settings");
      });
      assert.equal(await p.locator('#backup-card [onclick="exportJSON()"]').count(), 0);
      await p.locator(".backup-history-btn").click();
      const backup = structuredClone(seed);
      backup.products[0].id = "SP'123";
      backup.company.name = "Khôi phục";
      await p.locator("input[type=file]").setInputFiles({
        name: "test.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(backup)),
      });
      await p.waitForFunction(() => state.db.company.name === "Khôi phục");
      await p.evaluate(() => goTab("catalog", { sub: "products" }));
      await p.locator("#view-root table .icon-btn").first().click();
      assert.equal(await p.locator("#p-id").inputValue(), "SP'123");
      console.log(device, "PASS JSON restore and editing a quoted ID");
      await p.evaluate(() => {
        closeModal();
        state.db = deepClone(SEED_DATA);
        goTab("dashboard");
        openInvoiceModal();
        openImportModal();
        openCollectionModal();
        goTab("debt", { sub: "ledger" });
        goTab("print");
        setFilter("printType", "statement");
      });
      assert.ok((await p.locator("#view-root").innerText()).includes("Chưa có khách hàng"));
      assert.deepEqual(errors, []);
      console.log(device, "PASS empty product and customer lists");
      await p.clock.setFixedTime(new Date("2026-12-21T18:00:00Z")); // 22 December in Vietnam
      await p.evaluate((data) => {
        closeModal();
        state.db = data;
        goTab("debt", { sub: "summary" });
      }, dueSeed);
      const summary = p.locator(".debt-summary .debt-dates");
      assert.deepEqual(await summary.locator("time").allTextContents(), dueLabels);
      assert.deepEqual(await summary.locator(".due-date small").allTextContents(), dayLabels);
      assert.equal(await summary.first().getAttribute("data-label"), "Ngày đến hạn");
      await p.locator(".debt-summary button").first().click();
      const dates = p.locator(".ledger-invoices .debt-dates");
      assert.equal(await dates.count(), 6);
      assert.equal(await dates.nth(1).textContent(), "—");
      assert.equal(await dates.last().textContent(), "01/11/2026");
      assert.equal(await dates.locator(".overdue").count(), 2);
      assert.deepEqual(await p.evaluate(() => state.db.invoices), dueSeed.invoices);
      console.log(device, "PASS summary and statement due dates, including undated, paid and due today");

      await p.goto("http://localhost/viewer.html");
      // Let the initial signed-out check finish before populating the synthetic viewer.
      await p.evaluate(async () => { await client.auth.getSession(); });
      const viewerIssues = await p.evaluate((data) => {
        const problems = [];
        document.getElementById("login").classList.add("hide");
        for (const id of ["app", "logout", "tabs"]) document.getElementById(id).classList.remove("hide");
        model = initModel(data);
        for (const [key] of tabs) {
          active = key;
          render();
          if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) problems.push(key);
        }
        return problems;
      }, seed);
      assert.deepEqual(viewerIssues, []);
      await p.evaluate((data) => {
        model = initModel(data);
        active = "debt";
        render();
      }, dueSeed);
      assert.deepEqual(await p.locator(".debt-dates time").allTextContents(), dueLabels);
      assert.deepEqual(await p.locator(".due-date small").allTextContents(), dayLabels);
      assert.deepEqual(errors, []);
      console.log(device, "PASS five staff screens");
    } finally {
      await browser.close();
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
