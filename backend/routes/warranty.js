const express = require("express");
const WarrantyRegistration = require("../models/WarrantyRegistration");
const OtpVerification = require("../models/OtpVerification");
const Complaint = require("../models/Complaint");
const { requireAdmin, requireRole } = require("../middleware/auth");
const { PRODUCTS, WARRANTY_YEARS_BY_PRODUCT } = require("../data/productMaster");
const { logActivity } = require("../utils/activityLog");
const { sendRegistrationApprovedEmail, sendRegistrationRejectedEmail } = require("../utils/email");
const { asText, containsRegex, exactRegex, mobileKey } = require("../utils/regex");
const { claimEligibility } = require("../utils/claimEligibility");
const { allPurchases, findPurchaseByInvoice, buildAdditionalPurchases, linkItemsToInvoices } = require("../utils/purchases");

const router = express.Router();

// A registered product as the customer sees it (without its internal database id).
const publicItem = (item) => {
  const { _id, ...rest } = item.toObject();
  return rest;
};



const TOP_LEVEL_FIELDS = [
  "customerName", "mobileNumber", "email", "customerType", "alternateMobile",
  "siteName", "houseNo", "street", "panchayat", "siteDistrict", "siteState",
  "pincode", "propertyType", "paintingType", "buildingAge",
  "purchaseDate", "invoiceNumber", "purchaseState", "purchaseDistrict", "outlet",
  "puttyUsed", "puttyBrand", "primerUsed", "primerBrand", "primerProductName", "primerCoats",
  "baseCoatUsed", "baseCoatDetails",
];

const REQUIRED_DECLARATIONS = [
  "infoAccurate", "applicationAccurate", "policyAccepted",
  "eligibilityUnderstood", "inspectionAccess", "privacyConsent",
];

// Sends the "registration approved" email. Never throws — a mail problem
// must not stop the registration from being saved.
async function notifyApproved(registration) {
  try {
    await sendRegistrationApprovedEmail(registration);
    return "sent";
  } catch (err) {
    console.error("Approval email failed:", err.message);
    return "failed";
  }
}

// The note our Admin / Happiness Manager leaves for the customer. The customer sees it on the
// claim page and in the "registration approved" e-mail, signed with the label below.
const NOTE_AUTHOR = { admin: "Admin", happiness_manager: "Happiness Manager" };
const NOTE_MAX = 1000;

// Copies the note from the request onto the registration (or onto the object we are about to create).
// It does nothing when the request has no "adminNote", or the text did not change, so saving a
// registration again never changes who the note is signed by.
// Returns an error message when the note can't be used, otherwise null.
function applyAdminNote(target, body, actor) {
  if (body.adminNote === undefined) return null;
  if (typeof body.adminNote !== "string") return "The note must be text.";
  const text = body.adminNote.trim();
  if (text.length > NOTE_MAX) return `The note can be at most ${NOTE_MAX} characters.`;
  if (text === (target.adminNote || "")) return null;
  target.adminNote = text;
  target.adminNoteBy = text ? NOTE_AUTHOR[actor.role] || "Admin" : "";
  target.adminNoteAt = text ? new Date() : undefined;
  return null;
}

const REJECTION_REASON_REQUIRED =
  "Please give a reason for rejecting this registration. It is emailed to the customer.";

// Emails the customer the reason their registration was rejected. Never throws.
async function notifyRejected(registration) {
  try {
    await sendRegistrationRejectedEmail(registration);
    return "sent";
  } catch (err) {
    console.error("Rejection email failed:", err.message);
    return "failed";
  }
}

// Shared validation for the product/application arrays — used by the
// public register, and by admin create/update.
function validateItemsAndApplications(items, applications) {
  if (!Array.isArray(items) || items.length === 0) {
    return "Add at least one product.";
  }
  if (items.some((it) => !Array.isArray(it.batchNumbers) || it.batchNumbers.length === 0)) {
    return "Enter at least one batch number for every product.";
  }
  const invalidProduct = items.find((it) => !PRODUCTS.includes(it.product));
  if (invalidProduct) {
    return `"${invalidProduct.product}" is not a Kerala Paints warranty-eligible product.`;
  }
  if (!Array.isArray(applications) || applications.length === 0) {
    return "Add at least one application entry.";
  }
  const completionBeforeStart = applications.find(
    (a) =>
      a.paintingStartDate &&
      a.paintingCompletionDate &&
      new Date(a.paintingCompletionDate) < new Date(a.paintingStartDate)
  );
  if (completionBeforeStart) {
    return "Painting completion date cannot be before the painting start date.";
  }
  // The warranty runs from the completion date, so a date in the future would stretch it.
  // (6 hours of slack: the server clock is on UTC and India is 5½ hours ahead of it.)
  const latestAllowed = Date.now() + 6 * 60 * 60 * 1000;
  const inFuture = applications.find(
    (a) => a && [a.paintingStartDate, a.paintingCompletionDate].some((d) => d && new Date(d).getTime() > latestAllowed)
  );
  if (inFuture) {
    return "Painting dates cannot be in the future. Please register after the painting is complete.";
  }
  return null;
}

function buildItemsPayload(items) {
  return items.map((it) => {
    const containers = Number(it.containers);
    const packMatch = String(it.packSize || "").match(/^([\d.]+)\s*(.*)$/);
    const packQty = packMatch ? parseFloat(packMatch[1]) : null;
    const unit = packMatch ? packMatch[2] : "";
    const totalQuantity =
      packQty !== null && !Number.isNaN(containers)
        ? `${(packQty * containers).toFixed(2).replace(/\.00$/, "")} ${unit}`.trim()
        : "";
    return {
      invoiceNumber: it.invoiceNumber || "",
      product: it.product,
      packSize: it.packSize,
      containers,
      totalQuantity,
      batchNumbers: it.batchNumbers,
      shadeType: it.shadeType,
      warrantyPeriod: WARRANTY_YEARS_BY_PRODUCT[it.product] || "",
    };
  });
}

function buildApplicationsPayload(applications) {
  return applications.map((a) => ({
    paintingStartDate: a.paintingStartDate,
    paintingCompletionDate: a.paintingCompletionDate,
    applicationArea: a.applicationArea,
    paintedAreaSqft: Number(a.paintedAreaSqft),
    topcoats: Number(a.topcoats),
    applicationMethod: a.applicationMethod || "",
    painterName: a.painterName,
    painterMobile: a.painterMobile,
  }));
}

// POST /api/warranty/register — public customer registration. Requires a
// verified OTP for the given email before it will create anything.
router.post("/register", async (req, res) => {
  try {
    const { items, applications, surfaceCondition, declarations, email } = req.body;

    const normalizedEmail = String(email || "").trim().toLowerCase();
    const otpRecord = await OtpVerification.findOne({ email: normalizedEmail });
    if (!otpRecord || !otpRecord.verified) {
      return res.status(400).json({ message: "Please verify your email before submitting.", code: "EMAIL_NOT_VERIFIED" });
    }

    if (!declarations || REQUIRED_DECLARATIONS.some((key) => declarations[key] !== true)) {
      return res.status(400).json({ message: "All mandatory declarations must be accepted." });
    }

    const itemsError = validateItemsAndApplications(items, applications);
    if (itemsError) return res.status(400).json({ message: itemsError });
    const extras = buildAdditionalPurchases(req.body.additionalPurchases, req.body.invoiceNumber);
    if (extras.error) return res.status(400).json({ message: extras.error });
    const linked = linkItemsToInvoices(items, req.body.invoiceNumber, extras.value);
    if (linked.error) return res.status(400).json({ message: linked.error });

    if (req.body.purchaseDate) {
      const purchaseDate = new Date(req.body.purchaseDate);

      const beforePurchase = applications.find(
        (a) => a.paintingStartDate && new Date(a.paintingStartDate) < purchaseDate
      );
      if (beforePurchase) {
        return res.status(400).json({ message: "Painting start date cannot be before the purchase date." });
      }
    }

    const invoiceRes = [req.body.invoiceNumber, ...extras.value.map((p) => p.invoiceNumber)]
      .map((n) => exactRegex(n)).filter(Boolean);
    const siteRe = exactRegex(req.body.siteName);
    if (invoiceRes.length && siteRe && Array.isArray(items)) {
      const productNames = items.map((it) => it.product).filter(Boolean);
      const existing = await WarrantyRegistration.findOne({
        $or: [
          { invoiceNumber: { $in: invoiceRes } },
          { "additionalPurchases.invoiceNumber": { $in: invoiceRes } },
        ],
        siteName: siteRe,
        "items.product": { $in: productNames },
        status: { $nin: ["REJECTED", "CANCELLED"] }, // a rejected registration doesn't block registering again
      });
      if (existing) {
        return res.status(409).json({
          message: "This invoice and site combination already has a registration on file.",
        });
      }
    }

    const payload = {};
    for (const field of TOP_LEVEL_FIELDS) {
      if (req.body[field] !== undefined) payload[field] = req.body[field];
    }
    payload.additionalPurchases = extras.value;
    payload.items = buildItemsPayload(items);
    payload.applications = buildApplicationsPayload(applications);
    payload.surfaceCondition = surfaceCondition;
    payload.declarations = declarations;
    payload.declarationAcceptedAt = new Date();

    const registration = await WarrantyRegistration.create(payload);

    await logActivity({
      actor: { username: "customer", role: "public" },
      action: "warranty.created",
      entityType: "warranty",
      entityId: registration._id,
      entityToken: registration.token,
      summary: `${registration.customerName} self-registered warranty ${registration.token} via the public form`,
    });

    // Clean up the OTP record now that it's served its purpose.
    await OtpVerification.deleteOne({ email: normalizedEmail });

    res.status(201).json({
      message: "Registration submitted successfully.",
      token: registration.publicCode, // customers only ever see the random code
      status: registration.status,
    });
  } catch (err) {
    if (err.name === "ValidationError") {
      const errors = Object.fromEntries(
        Object.entries(err.errors).map(([key, val]) => [key, val.message])
      );
      return res.status(400).json({ message: "Please check the form for errors.", errors });
    }
    console.error(err);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

router.get("/verify", async (req, res) => {
  try {
    const invoiceRe = exactRegex(req.query.invoiceNumber);
       const mobile = mobileKey(req.query.contactNumber);
    if (!invoiceRe || !mobile) {
      return res
        .status(400)
        .json({ registered: false, message: "Enter your invoice number and mobile number." });
    }

    // A customer who was rejected and registered again has two records for the same invoice.
    // Show the newest one that is still alive; only fall back to a rejected one if that is all there is.
    // The invoice can be any one of the invoices on the registration.
    // Phone numbers are compared by their last 10 digits, so "+91 98470 12345" and "9847012345" match.
    const matches = (
      await WarrantyRegistration.find({
        $or: [{ invoiceNumber: invoiceRe }, { "additionalPurchases.invoiceNumber": invoiceRe }],
      }).sort({ createdAt: -1 })
    ).filter((r) => mobileKey(r.mobileNumber) === mobile);
    // One invoice can be on several registrations (another site, or products added later).
    // Send back every live one so the customer can choose; a rejected one only if that is all there is.
    const alive = matches.filter((r) => !["REJECTED", "CANCELLED"].includes(r.status));
    const pool = alive.length ? alive : matches.slice(0, 1);

    if (pool.length === 0) {
      return res.status(404).json({
        registered: false,
        message: "No warranty registration found for that invoice number and mobile number.",
      });
    }

    // The Claim page uses this to explain "still under review" / "warranty ended"
    // up front, instead of letting the person fill in a claim that will be refused.
    const describe = (registration) => {
    const eligibility = claimEligibility(registration);
    const purchase = findPurchaseByInvoice(registration, req.query.invoiceNumber) || allPurchases(registration)[0];

    return {
      registered: true,
      claimable: eligibility.claimable,
      claimMessage: eligibility.message,
      adminNote: registration.adminNote || "", // the note from our Admin / Happiness Manager
      adminNoteBy: registration.adminNote ? registration.adminNoteBy || "Admin" : "",
      token: registration.publicCode, // customers only ever see the random code
      status: registration.status,
      customerName: registration.customerName,
      mobileNumber: registration.mobileNumber,
      siteName: registration.siteName,
      street: registration.street,
      siteDistrict: registration.siteDistrict,
      purchaseDistrict: purchase.purchaseDistrict,
      outlet: purchase.outlet,
      invoiceNumber: purchase.invoiceNumber, // the invoice the customer typed
      invoices: allPurchases(registration).map((p) => p.invoiceNumber),
      items: registration.items.map((item, i) => ({
        ...publicItem(item),
        warrantyExpiresOn: eligibility.items[i].expiresOn,
        warrantyExpired: eligibility.items[i].expired,
      })),
    };
    };

    const registrations = pool.map(describe);
    // A claimable one goes first: an approved registration must never be hidden by a newer one still under review.
    const first = registrations.find((r) => r.claimable) || registrations[0];
    res.json({ ...first, registrations });
  } catch (err) {
    console.error(err);
    res.status(500).json({ registered: false, message: "Something went wrong. Please try again." });
  }
});

// --- Everything below requires login ---
router.use(requireAdmin);

// GET /api/warranty?search=... — any logged-in staff can view/search
// (admin, and happiness_manager for the Lost Invoice review search).
router.get("/", async (req, res) => {
  try {
    const { search, status } = req.query;
    const filter = {};
    if (status) filter.status = status;
    const re = containsRegex(search);
    if (re) {
      filter.$or = [{ token: re }, { publicCode: re }, { customerName: re }, { mobileNumber: re }, { invoiceNumber: re }, { "additionalPurchases.invoiceNumber": re }];
    }
    const registrations = await WarrantyRegistration.find(filter).sort({ createdAt: -1 });
    res.json(registrations);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

// POST /api/warranty — admin manually creates a registration (phone/walk-in).
// No OTP required (admin is trusted), and the 15-day window is not enforced
// since admin may be backdating an older, legitimate registration.
router.post("/", requireRole("admin"), async (req, res) => {
  try {
    const { items, applications, surfaceCondition, declarations, status, rejectionReason } = req.body;

    if (!declarations || REQUIRED_DECLARATIONS.some((key) => declarations[key] !== true)) {
      return res.status(400).json({ message: "All mandatory declarations must be accepted." });
    }

    const itemsError = validateItemsAndApplications(items, applications);
    if (itemsError) return res.status(400).json({ message: itemsError });
    const extras = buildAdditionalPurchases(req.body.additionalPurchases, req.body.invoiceNumber);
    if (extras.error) return res.status(400).json({ message: extras.error });
    const linked = linkItemsToInvoices(items, req.body.invoiceNumber, extras.value);
    if (linked.error) return res.status(400).json({ message: linked.error });

    const reason = asText(rejectionReason);
    if (status === "REJECTED" && !reason) {
      return res.status(400).json({ message: REJECTION_REASON_REQUIRED });
    }

    if (req.body.purchaseDate && applications) {
      const purchaseDate = new Date(req.body.purchaseDate);
      const beforePurchase = applications.find(
        (a) => a.paintingStartDate && new Date(a.paintingStartDate) < purchaseDate
      );
      if (beforePurchase) {
        return res.status(400).json({ message: "Painting start date cannot be before the purchase date." });
      }
    }

    const payload = {};
    for (const field of TOP_LEVEL_FIELDS) {
      if (req.body[field] !== undefined) payload[field] = req.body[field];
    }
    payload.additionalPurchases = extras.value;
    payload.items = buildItemsPayload(items);
    payload.applications = buildApplicationsPayload(applications);
    payload.surfaceCondition = surfaceCondition;
    payload.declarations = declarations;
    payload.declarationAcceptedAt = new Date();
    if (status) payload.status = status;
      if (status === "REJECTED") payload.rejectionReason = reason;

    const noteError = applyAdminNote(payload, req.body, req.admin);
    if (noteError) return res.status(400).json({ message: noteError });

    const registration = await WarrantyRegistration.create(payload);

    await logActivity({
      actor: req.admin,
      action: "warranty.created",
      entityType: "warranty",
      entityId: registration._id,
      entityToken: registration.token,
      summary: `${req.admin.username} manually created warranty registration ${registration.token} for ${registration.customerName}`,
    });

    // Created directly as APPROVED -> tell the customer.
    const approvalEmail =
      registration.status === "APPROVED" ? await notifyApproved(registration) : "not_applicable";

    const rejectionEmail =
      registration.status === "REJECTED" ? await notifyRejected(registration) : "not_applicable";

    res.status(201).json({ message: "Registration created.", registration, approvalEmail, rejectionEmail });
  } catch (err) {
    if (err.name === "ValidationError") {
      const errors = Object.fromEntries(
        Object.entries(err.errors).map(([key, val]) => [key, val.message])
      );
      return res.status(400).json({ message: "Please check the form for errors.", errors });
    }
    console.error(err);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

// PATCH /api/warranty/:id — admin edits any field of an existing registration.
router.patch("/:id", requireRole("admin"), async (req, res) => {
  try {
    const registration = await WarrantyRegistration.findById(req.params.id);
    if (!registration) return res.status(404).json({ message: "Registration not found." });

    const previousStatus = registration.status;

    const { items, applications, surfaceCondition, declarations, status, rejectionReason } = req.body;

    if (!declarations || REQUIRED_DECLARATIONS.some((key) => declarations[key] !== true)) {
      return res.status(400).json({ message: "All mandatory declarations must be accepted." });
    }

    const itemsError = validateItemsAndApplications(items, applications);
    if (itemsError) return res.status(400).json({ message: itemsError });
    const extras = buildAdditionalPurchases(req.body.additionalPurchases, req.body.invoiceNumber);
    if (extras.error) return res.status(400).json({ message: extras.error });
    const linked = linkItemsToInvoices(items, req.body.invoiceNumber, extras.value);
    if (linked.error) return res.status(400).json({ message: linked.error });

    // Rejecting needs a reason (unless one is already on file from an earlier rejection).
    const reason = asText(rejectionReason);
    if (status === "REJECTED" && !reason && !registration.rejectionReason) {
      return res.status(400).json({ message: REJECTION_REASON_REQUIRED });
    }

    for (const field of TOP_LEVEL_FIELDS) {
      if (req.body[field] !== undefined) registration[field] = req.body[field];
    }
    registration.additionalPurchases = extras.value;
    registration.items = buildItemsPayload(items);
    registration.applications = buildApplicationsPayload(applications);
    registration.surfaceCondition = surfaceCondition;
    registration.declarations = declarations;
    if (status) registration.status = status;

    // The reason only belongs to a rejected registration; re-opening it clears the reason.
    if (registration.status === "REJECTED") {
      if (reason) registration.rejectionReason = reason;
    } else {
      registration.rejectionReason = "";
    }

      const noteError = applyAdminNote(registration, req.body, req.admin);
    if (noteError) return res.status(400).json({ message: noteError });

    await registration.save();

    const statusChanged = status && status !== previousStatus;
    await logActivity({
      actor: req.admin,
      action: "warranty.updated",
      entityType: "warranty",
      entityId: registration._id,
      entityToken: registration.token,
      summary: statusChanged
        ? `${req.admin.username} updated registration ${registration.token} (status: ${previousStatus} → ${registration.status})`
        : `${req.admin.username} updated registration ${registration.token}`,
      meta: statusChanged
        ? { from: previousStatus, to: registration.status, ...(registration.status === "REJECTED" ? { reason: registration.rejectionReason } : {}) }
        : undefined,
    });

    // Email the customer only when the status newly becomes APPROVED —
    // not on every later edit of an already-approved registration.
    let approvalEmail = "not_applicable";
    if (previousStatus !== "APPROVED" && registration.status === "APPROVED") {
      approvalEmail = await notifyApproved(registration);
    }

    // Same for rejections: email the customer once, when the status newly becomes REJECTED.
    let rejectionEmail = "not_applicable";
    if (previousStatus !== "REJECTED" && registration.status === "REJECTED") {
      rejectionEmail = await notifyRejected(registration);
    }

    res.json({ message: "Registration updated.", registration, approvalEmail, rejectionEmail });
  } catch (err) {
    if (err.name === "ValidationError") {
      const errors = Object.fromEntries(
        Object.entries(err.errors).map(([key, val]) => [key, val.message])
      );
      return res.status(400).json({ message: "Please check the form for errors.", errors });
    }
    console.error(err);
    res.status(400).json({ message: "Could not update this registration." });
  }
});

// DELETE /api/warranty/:id — admin deletes a registration, blocked if any
// claim already references it (protects referential integrity).
router.delete("/:id", requireRole("admin"), async (req, res) => {
  try {
    const registration = await WarrantyRegistration.findById(req.params.id);
    if (!registration) return res.status(404).json({ message: "Registration not found." });

    const linkedClaims = await Complaint.countDocuments({ warrantyToken: registration.token });
    if (linkedClaims > 0) {
      return res.status(409).json({
        message: `Cannot delete — ${linkedClaims} claim(s) reference this registration (${registration.token}). Resolve those claims first.`,
      });
    }

    await WarrantyRegistration.deleteOne({ _id: registration._id });

    await logActivity({
      actor: req.admin,
      action: "warranty.deleted",
      entityType: "warranty",
      entityId: registration._id,
      entityToken: registration.token,
      summary: `${req.admin.username} deleted warranty registration ${registration.token} (${registration.customerName})`,
    });

    res.json({ message: "Registration deleted." });
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: "Could not delete this registration." });
  }
});

module.exports = router;