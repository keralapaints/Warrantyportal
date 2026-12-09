const { exactRegex } = require("./regex");

const FIELDS = ["purchaseDate", "invoiceNumber", "purchaseState", "purchaseDistrict", "outlet"];
const MAX_EXTRA_INVOICES = 9;

function allPurchases(registration) {
  const r = registration.toObject ? registration.toObject() : registration;
  const first = {
    purchaseDate: r.purchaseDate, invoiceNumber: r.invoiceNumber,
    purchaseState: r.purchaseState, purchaseDistrict: r.purchaseDistrict, outlet: r.outlet,
  };
  const extra = (r.additionalPurchases || []).map((p) => ({
    purchaseDate: p.purchaseDate, invoiceNumber: p.invoiceNumber,
    purchaseState: p.purchaseState, purchaseDistrict: p.purchaseDistrict, outlet: p.outlet,
  }));
  return [first, ...extra];
}

function findPurchaseByInvoice(registration, invoiceNumber) {
  const re = exactRegex(invoiceNumber);
  if (!re) return null;
  return allPurchases(registration).find((p) => re.test(p.invoiceNumber)) || null;
}

function buildAdditionalPurchases(list, primaryInvoice) {
  if (list === undefined || list === null) return { value: [] };
  if (!Array.isArray(list)) return { error: "Invoices were sent in a wrong format." };
  if (list.length > MAX_EXTRA_INVOICES) {
    return { error: `You can add up to ${MAX_EXTRA_INVOICES + 1} invoices in one registration.` };
  }
  const seen = new Set([String(primaryInvoice || "").trim().toLowerCase()]);
  const value = [];
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i] || {};
    const n = i + 2;
    const clean = {};
    for (const f of FIELDS) clean[f] = typeof p[f] === "string" ? p[f].trim() : p[f];
    if (!clean.invoiceNumber) return { error: `Enter the invoice number for invoice ${n}.` };
    if (!clean.purchaseDate || Number.isNaN(new Date(clean.purchaseDate).getTime())) {
      return { error: `Select the purchase date for invoice ${n}.` };
    }
    if (new Date(clean.purchaseDate) > new Date()) {
      return { error: `The purchase date for invoice ${n} cannot be in the future.` };
    }
    if (!clean.purchaseState || !clean.purchaseDistrict || !clean.outlet) {
      return { error: `Select the state, district and outlet for invoice ${n}.` };
    }
    const key = String(clean.invoiceNumber).toLowerCase();
    if (seen.has(key)) return { error: `Invoice number ${clean.invoiceNumber} is entered more than once.` };
    seen.add(key);
    value.push(clean);
  }
  return { value };
}

module.exports = { allPurchases, findPurchaseByInvoice, buildAdditionalPurchases, MAX_EXTRA_INVOICES };