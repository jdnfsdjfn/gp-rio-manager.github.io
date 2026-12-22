// Shared by the management and read-only debt screens. Never change the saved invoices.
const DueDates = (() => {
  function isDate(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  }

  function byCustomer(invoices) {
    const dates = new Map();
    for (const {customerId, remaining, dueDate} of invoices) {
      if (!(remaining > 0) || !isDate(dueDate)) continue;
      if (!dates.has(customerId)) dates.set(customerId, new Set());
      dates.get(customerId).add(dueDate);
    }
    return new Map(Array.from(dates, ([id, values]) => [id, [...values].sort()]));
  }

  // Both inputs are calendar dates. The caller supplies today's date in Vietnam.
  function daysUntil(date, today) {
    return isDate(date) ? (Date.parse(date) - Date.parse(today)) / 86400000 : null;
  }

  function display(dates, today) {
    if (!dates || !dates.length) return "—";
    return dates.map(date => {
      if (!isDate(date)) return "—";
      const days = today ? daysUntil(date, today) : null;
      const tone = days === null ? "" : days < 0 ? " overdue" : days <= 7 ? " soon" : "";
      const label = days === null ? "" : days < 0 ? "Quá hạn " + (-days) + " ngày" :
        days === 0 ? "Đến hạn hôm nay" : "Còn " + days + " ngày";
      return '<span class="due-date' + tone + '"><time datetime="' + date + '">' +
        date.split("-").reverse().join("/") + '</time>' +
        (label ? '<small>' + label + '</small>' : '') + '</span>';
    }).join("");
  }

  return {byCustomer, daysUntil, display};
})();
