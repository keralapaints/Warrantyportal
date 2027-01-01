const { Resend } = require("resend");
const { allPurchases } = require("./purchases");

const resend = new Resend(process.env.RESEND_API_KEY);

// Until you verify your own domain in Resend, keep this as onboarding@resend.dev —
// it works immediately for testing. Once your domain is verified, change this
// to something like "Kerala Paints <warranty@yourdomain.com>".
const FROM_ADDRESS = process.env.RESEND_FROM || "Kerala Paints <onboarding@resend.dev>";

// Customer-supplied values (name, product text) end up inside HTML emails,
// so escape them rather than trusting them.
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// FRONTEND_URL can hold several addresses separated by commas; links in emails use the first one.
function siteUrl() {
  return (process.env.FRONTEND_URL || "").split(",")[0].trim().replace(/\/+$/, "");
}

async function sendOtpEmail(email, otp) {
  const { data, error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: email,
    subject: `${otp} is your Kerala Paints verification code`,
    html: `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 14px; color: #56697a;">Kerala Paints · Warranty Registration</p>
        <h2 style="color: #1f2160;">Verify your email</h2>
        <p style="font-size: 14px; color: #0b1f2a;">Use this code to verify your email and continue your warranty registration:</p>
        <div style="font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 6px; color: #0a78ab; margin: 20px 0;">
          ${otp}
        </div>
        <p style="font-size: 13px; color: #56697a;">This code expires in 10 minutes. If you didn't request this, you can ignore this email.</p>
      </div>
    `,
  });

  // The Resend SDK never throws on API errors — it always resolves with
  // { data, error }. Without this check, a bad API key or unverified sender
  // would silently "succeed" while no email was ever actually sent.
  if (error) {
    console.error("Resend error:", error);
    throw new Error(error.message || "Failed to send email via Resend");
  }

  return data;
}

// The "Note from our team" box in the approval e-mail. Empty when there is no note.
function teamNoteHtml(registration) {
  if (!registration.adminNote) return "";
  return `
        <div style="background: #eef6fb; border-left: 3px solid #0a78ab; border-radius: 6px; padding: 12px 14px; margin: 16px 0; font-size: 14px; color: #0b1f2a;">
          <strong>Note from our team</strong><br>
          ${escapeHtml(registration.adminNote).replace(/\r?\n/g, "<br>")}
          <div style="margin-top: 8px; font-size: 12.5px; color: #56697a;">Added by our ${escapeHtml(registration.adminNoteBy || "Admin")}</div>
        </div>`;
}

async function sendRegistrationApprovedEmail(registration) {
  const baseUrl = siteUrl();
  const claimUrl = `${baseUrl}/claim`;

  const productList = (registration.items || [])
    .map(
      (it) =>
        `<li>${escapeHtml(it.product)} — ${escapeHtml(it.packSize)}${
          it.warrantyPeriod ? ` (${escapeHtml(it.warrantyPeriod)} warranty)` : ""
        }</li>`
    )
    .join("");

  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: registration.email,
    // The customer's code (the random one), never the staff running number.
    subject: `Your Kerala Paints warranty registration ${registration.publicCode} is approved`,
    html: `
      <div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 14px; color: #56697a;">Kerala Paints · Warranty</p>
        <h2 style="color: #1f2160;">Your warranty registration is approved</h2>
        <p style="font-size: 14px; color: #0b1f2a;">Hi ${escapeHtml(registration.customerName)},</p>
        <p style="font-size: 14px; color: #0b1f2a;">
          Good news — we've reviewed and approved your warranty registration.
        </p>
        <div style="font-family: monospace; font-size: 20px; font-weight: 700; color: #0a78ab; margin: 16px 0;">
          ${escapeHtml(registration.publicCode)}
        </div>
        ${teamNoteHtml(registration)}
        <p style="font-size: 14px; color: #0b1f2a; margin-bottom: 6px;">Registered products:</p>
        <ul style="font-size: 14px; color: #0b1f2a; margin-top: 0;">${productList}</ul>
        <p style="font-size: 14px; color: #0b1f2a;">
          If you ever need to raise a claim, go to
          <a href="${escapeHtml(claimUrl)}">${escapeHtml(claimUrl)}</a>
          and enter your invoice number (${escapeHtml(allPurchases(registration).map((p) => p.invoiceNumber).join(", "))}) and the mobile number
          you registered with.
        </p>
        <p style="font-size: 13px; color: #56697a;">
          Please keep this email and your purchase invoice for the duration of the warranty period.
          Your warranty remains subject to the Kerala Paints Master Warranty Policy and the applicable
          product-specific terms.
        </p>
      </div>
    `,
  });

  if (error) {
    console.error("Resend error:", error);
    throw new Error(error.message || "Failed to send email via Resend");
  }
}

async function sendClaimSolvedEmail({ email, customerName, token, items }) {
  const baseUrl = siteUrl();
  const trackUrl = `${baseUrl}/track`;

  const productList = (items || [])
    .map((it) => `<li>${escapeHtml(it.product)}${it.packSize ? ` — ${escapeHtml(it.packSize)}` : ""}</li>`)
    .join("");

  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: email,
    subject: `Your Kerala Paints warranty claim ${token} has been resolved`,
    html: `
      <div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 14px; color: #56697a;">Kerala Paints · Warranty</p>
        <h2 style="color: #1f2160;">Your warranty claim has been resolved</h2>
        <p style="font-size: 14px; color: #0b1f2a;">Hi ${escapeHtml(customerName)},</p>
        <p style="font-size: 14px; color: #0b1f2a;">
          Our team has reviewed your warranty claim and marked it as resolved.
        </p>
        <div style="font-family: monospace; font-size: 20px; font-weight: 700; color: #0a78ab; margin: 16px 0;">
          ${escapeHtml(token)}
        </div>
        <p style="font-size: 14px; color: #0b1f2a; margin-bottom: 6px;">Claim covered:</p>
        <ul style="font-size: 14px; color: #0b1f2a; margin-top: 0;">${productList}</ul>
        <p style="font-size: 14px; color: #0b1f2a;">
          You can check the status of this claim any time at
          <a href="${escapeHtml(trackUrl)}">${escapeHtml(trackUrl)}</a> using the claim number above.
        </p>
        <p style="font-size: 13px; color: #56697a;">
          If you feel the issue has not been resolved, please contact us at
          warranty@keralapaints.com or +91 9539 320 999 and quote your claim number.
        </p>
      </div>
    `,
  });

  if (error) {
    console.error("Resend error:", error);
    throw new Error(error.message || "Failed to send email via Resend");
  }
}

// Sent when an admin rejects a warranty registration: the reason, and what the customer can do next.
async function sendRegistrationRejectedEmail(registration) {
  const registerUrl = `${siteUrl()}/warranty/register`;

  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: registration.email,
    subject: `Update on your Kerala Paints warranty registration ${registration.publicCode}`,
    html: `
      <div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 14px; color: #56697a;">Kerala Paints · Warranty</p>
        <h2 style="color: #1f2160;">About your warranty registration</h2>
        <p style="font-size: 14px; color: #0b1f2a;">Hi ${escapeHtml(registration.customerName)},</p>
        <p style="font-size: 14px; color: #0b1f2a;">
          We've reviewed your warranty registration and, unfortunately, we couldn't approve it.
        </p>
        <div style="font-family: monospace; font-size: 20px; font-weight: 700; color: #0a78ab; margin: 16px 0;">
          ${escapeHtml(registration.publicCode)}
        </div>
        <div style="background: #fdf3f2; border-radius: 8px; padding: 12px 14px; font-size: 14px; color: #0b1f2a;">
          <strong>Reason:</strong> ${escapeHtml(registration.rejectionReason)}
        </div>
        <p style="font-size: 14px; color: #0b1f2a; margin-bottom: 6px;"><strong>What you can do</strong></p>
        <ul style="font-size: 14px; color: #0b1f2a; margin-top: 0; padding-left: 20px;">
          <li style="margin-bottom: 6px;">
            If a detail was wrong or missing, register again with the correct details at
            <a href="${escapeHtml(registerUrl)}">${escapeHtml(registerUrl)}</a>.
          </li>
          <li>
            If you think this is a mistake, contact us at
            warranty@keralapaints.com or +91 9539 320 999 and quote the code above. We will look into it.
          </li>
        </ul>
      </div>
    `,
  });

  if (error) {
    console.error("Resend error:", error);
    throw new Error(error.message || "Failed to send email via Resend");
  }
}

module.exports = { sendOtpEmail, sendRegistrationApprovedEmail, sendClaimSolvedEmail, sendRegistrationRejectedEmail };