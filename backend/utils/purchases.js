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

// Every product must be tied to one of the registration's invoices, and every invoice
// must have at least one product. A product with no invoice (older form) goes to invoice 1.
function linkItemsToInvoices(items, primaryInvoice, extras) {
  const names = [String(primaryInvoice || "").trim(), ...extras.map((p) => p.invoiceNumber)];
  const lower = names.map((n) => n.toLowerCase());
  for (const it of items) {
    const typed = String(it.invoiceNumber || "").trim() || names[0];
    const at = lower.indexOf(typed.toLowerCase());
    if (at === -1) return { error: `A product is linked to invoice "${typed}", which is not on this registration.` };
    it.invoiceNumber = names[at];
  }
  const used = new Set(items.map((it) => it.invoiceNumber.toLowerCase()));
  const empty = names.find((n) => !used.has(n.toLowerCase()));
  if (empty) return { error: `Add at least one product for invoice ${empty}.` };
  return {};
}

module.exports = { allPurchases, findPurchaseByInvoice, buildAdditionalPurchases, linkItemsToInvoices, MAX_EXTRA_INVOICES };