const mongoose = require("mongoose");
const Counter = require("./Counter");
const { encodePublicCode } = require("../utils/publicCode");

const YES_NO_UNKNOWN = ["Yes", "No", "Not Known"];

const warrantyItemSchema = new mongoose.Schema(
  {
    // Which of the registration's invoices this product was bought on ("" on older records = invoice 1).
    invoiceNumber: { type: String, trim: true, default: "" },
    product: { type: String, required: true, trim: true },
    packSize: { type: String, required: true, trim: true },
    containers: { type: Number, required: true, min: 1 },
    totalQuantity: { type: String, trim: true, default: "" },
    batchNumbers: {
      type: [String],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "Enter at least one batch number.",
      },
    },
    shadeType: { type: String, enum: ["White", "Tinted Shade"], required: true },
    warrantyPeriod: { type: String, trim: true, default: "" },
  },
  { _id: false }
);

// One application entry — repeatable, since a site can have interior and
// exterior work done separately, or in different phases.
const applicationSchema = new mongoose.Schema(
  {
    paintingStartDate: { type: Date, required: true },
    paintingCompletionDate: { type: Date, required: true },
    applicationArea: { type: String, enum: ["Interior", "Exterior"], required: true },
    paintedAreaSqft: { type: Number, required: true },
    topcoats: { type: Number, required: true },
    applicationMethod: { type: String, enum: ["Brush", "Roller", "Spray", "Combination", ""], default: "" },
    painterName: { type: String, required: true, trim: true },
    painterMobile: {
      type: String,
      required: true,
      trim: true,
      match: [/^[0-9+\-\s]{7,15}$/, "Enter a valid mobile number"],
    },
  },
  { _id: false }
);

const warrantyRegistrationSchema = new mongoose.Schema(
  {
    token: { type: String, unique: true, index: true },
    // The code customers see (random). "token" above is the running number for staff.
    publicCode: { type: String, unique: true, sparse: true },
    warrantyNumber: { type: String, default: null },

    status: {
      type: String,
      enum: ["SUBMITTED", "UNDER_VERIFICATION", "APPROVED", "WARRANTY_ISSUED", "REJECTED", "CANCELLED"],
      default: "SUBMITTED",
    },
      rejectionReason: { type: String, trim: true, default: "" },

    // Note written by our Admin / Happiness Manager. The customer can read it on the
    // warranty portal, and it is printed in the "registration approved" email.
    adminNote: { type: String, trim: true, default: "", maxlength: 1000 },
    adminNoteBy: { type: String, trim: true, default: "" }, // "Admin" or "Happiness Manager"
    adminNoteAt: { type: Date },

    customerName: { type: String, required: true, trim: true, minlength: 2 },
    mobileNumber: {
      type: String,
      required: true,
      trim: true,
      match: [/^[0-9+\-\s]{7,15}$/, "Enter a valid mobile number"],
      index: true,
    },
    email: { type: String, required: true, trim: true, lowercase: true },
    customerType: {
      type: String,
      enum: ["Owner", "Tenant", "Builder", "Contractor", "Institution", "Other"],
      required: true,
    },
    alternateMobile: { type: String, trim: true, default: "" },

    siteName: { type: String, required: true, trim: true },
    houseNo: { type: String, trim: true, default: "" },
    street: { type: String, required: true, trim: true },
    panchayat: { type: String, required: true, trim: true },
    siteDistrict: { type: String, required: true, trim: true },
    siteState: { type: String, required: true, trim: true },
    pincode: { type: String, required: true, trim: true, match: [/^\d{6}$/, "Enter a 6-digit PIN code"] },
    propertyType: {
      type: String,
      enum: ["Residential", "Apartment", "Commercial", "Institutional", "Industrial", "Other"],
      required: true,
    },
    paintingType: { type: String, enum: ["New Building", "Repainting"], required: true },
    buildingAge: { type: Number, default: null },

    purchaseDate: { type: Date, required: true },
    invoiceNumber: { type: String, required: true, trim: true, index: true },
    purchaseState: { type: String, required: true, trim: true },
    purchaseDistrict: { type: String, required: true, trim: true },
    outlet: { type: String, required: true, trim: true },
        additionalPurchases: {
      type: [
        new mongoose.Schema(
          {
            purchaseDate: { type: Date, required: true },
            invoiceNumber: { type: String, required: true, trim: true, index: true },
            purchaseState: { type: String, required: true, trim: true },
            purchaseDistrict: { type: String, required: true, trim: true },
            outlet: { type: String, required: true, trim: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },

    items: {
      type: [warrantyItemSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "Add at least one product.",
      },
    },

    applications: {
      type: [applicationSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "Add at least one application entry.",
      },
    },

    puttyUsed: { type: String, enum: ["Yes", "No"], required: true },
    puttyBrand: { type: String, trim: true, default: "" },
    primerUsed: { type: String, enum: ["Yes", "No"], required: true },
    primerBrand: { type: String, trim: true, default: "" },
    primerProductName: { type: String, trim: true, default: "" },
    primerCoats: { type: Number, default: null },
    baseCoatUsed: { type: String, enum: ["Yes", "No", ""], default: "" },
    baseCoatDetails: { type: String, trim: true, default: "" },

    surfaceCondition: {
      waterLeakageBefore: { type: String, enum: YES_NO_UNKNOWN, required: true },
      dampnessRisingDamp: { type: String, enum: YES_NO_UNKNOWN, required: true },
      structuralCracks: { type: String, enum: YES_NO_UNKNOWN, required: true },
      loosePlaster: { type: String, enum: YES_NO_UNKNOWN, required: true },
      existingPeeling: { type: String, enum: YES_NO_UNKNOWN, required: true },
      efflorescence: { type: String, enum: YES_NO_UNKNOWN, required: true },
      fungusAlgae: { type: String, enum: YES_NO_UNKNOWN, required: true },
      plumbingLeakage: { type: String, enum: YES_NO_UNKNOWN, required: true },
    },

    declarations: {
      infoAccurate: { type: Boolean, required: true },
      applicationAccurate: { type: Boolean, required: true },
      policyAccepted: { type: Boolean, required: true },
      eligibilityUnderstood: { type: Boolean, required: true },
      inspectionAccess: { type: Boolean, required: true },
      privacyConsent: { type: Boolean, required: true },
      marketingConsent: { type: Boolean, default: false },
    },
    acceptedPolicyVersion: { type: String, default: "v1-draft" },
    declarationAcceptedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

warrantyRegistrationSchema.pre("validate", async function assignToken(next) {
  if (this.token) return next();

  try {
    const year = new Date().getFullYear();
    const counterId = `warranty-${year}`;

    const counter = await Counter.findByIdAndUpdate(
      counterId,
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );

    this.token = `WR-${year}-${String(counter.seq).padStart(4, "0")}`;
       // The code customers see: the staff number above, scrambled (it decodes back to it)
    this.publicCode = this.publicCode || encodePublicCode(this.token);
    next();
  } catch (err) {
    next(err);
  }
});

module.exports = mongoose.model("WarrantyRegistration", warrantyRegistrationSchema);