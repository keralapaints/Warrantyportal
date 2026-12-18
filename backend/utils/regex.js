// Helpers for turning what a person TYPED into a safe, literal search pattern.
//
// Without these, text like "KL/26(1)" or "+91..." was handed to MongoDB as a
// regular expression, so brackets and "+" either errored or matched the wrong
// thing (and "." matched any character).

// Returns the trimmed text, or "" if the value isn't plain text
// (for example when someone sends ?search[]=a or ?search[$ne]=a).
function asText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Puts a backslash in front of every character that has a special meaning in a pattern.
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Matches the text ANYWHERE in a field, ignoring upper/lower case (for search boxes).
// Returns null when there is nothing to search for.
function containsRegex(value) {
  const text = asText(value);
  return text ? new RegExp(escapeRegex(text), "i") : null;
}

// Matches the WHOLE field exactly, ignoring upper/lower case (for lookups like invoice number).
// Returns null when there is nothing to look up.
function exactRegex(value) {
  const text = asText(value);
  return text ? new RegExp("^" + escapeRegex(text) + "$", "i") : null;
}

// The last 10 digits of a phone number, so "+91 98470 12345", "098470-12345" and
// "9847012345" all count as the same number. Returns "" when there are no digits.
function mobileKey(value) {
  return asText(value).replace(/\D/g, "").slice(-10);
}

module.exports = { asText, escapeRegex, containsRegex, exactRegex, mobileKey };