/**
 * Mobile-number normalisation.
 *
 * Contacts are identified primarily by the normalised number. Indian numbers
 * are accepted with or without +91 / 0091 / 0 prefixes and with spaces,
 * hyphens, dots or brackets. Other international numbers are accepted only
 * when they carry an explicit "+" / "00" country prefix.
 */
export interface PhoneResult {
  /** Stable identity key: E.164 when valid, `invalid:<digits>` otherwise, null when missing. */
  key: string | null;
  e164: string | null;
  valid: boolean;
  original: string;
  issue?: string;
}

const MISSING: PhoneResult = { key: null, e164: null, valid: false, original: "", issue: "Missing mobile number" };

export function normalizePhone(input: unknown): PhoneResult {
  if (input === null || input === undefined) return MISSING;
  let raw: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return MISSING;
    raw = Number.isInteger(input) ? String(input) : input.toFixed(0);
  } else {
    raw = String(input);
  }
  const original = raw.trim();
  if (!original || /^(n\/?a|null|none|-+|nil|0)$/i.test(original)) return { ...MISSING, original };

  let s = original.replace(/^(whatsapp|tel|wa)\s*:\s*/i, "");

  // Excel sometimes turns long numbers into scientific notation: the digits are lost.
  if (/^\d(\.\d+)?e\+?\d+$/i.test(s.replace(/\s/g, ""))) {
    return invalid(original, s, "Number stored in scientific notation (digits lost) – re-export the column as text");
  }
  // Excel float strings such as "919876543210.0"
  s = s.replace(/^(\+?\d+)\.0+$/, "$1");

  let issue: string | undefined;
  // More than one number in the cell: take the first, flag it.
  const parts = s.split(/[,;/|]|\s{3,}/).map((p) => p.trim()).filter((p) => /\d{6,}/.test(p.replace(/\D/g, "")));
  if (parts.length > 1) {
    s = parts[0];
    issue = "Cell contains more than one number – the first was used";
  }

  const hadPlus = /^\s*\+/.test(s) || /^\s*00/.test(s);
  let digits = s.replace(/\D/g, "");
  if (!digits) return invalid(original, s, "No digits in mobile number");

  if (digits.startsWith("00")) digits = digits.slice(2);

  // Explicit non-Indian country code: never reinterpret as an Indian number.
  if (hadPlus && !digits.startsWith("91")) {
    if (digits.length >= 8 && digits.length <= 15) {
      const e164 = `+${digits}`;
      return { key: e164, e164, valid: true, original, issue };
    }
    return invalid(original, digits, "Unrecognised international number");
  }

  let national: string | null = null;
  if (digits.length === 10) national = digits;
  else if (digits.length === 11 && digits.startsWith("0")) national = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith("91")) national = digits.slice(2);
  else if (digits.length === 13 && digits.startsWith("091")) national = digits.slice(3);
  else if (hadPlus && digits.length >= 8 && digits.length <= 15 && !digits.startsWith("91")) {
    // Explicit non-Indian international number.
    const e164 = `+${digits}`;
    return { key: e164, e164, valid: true, original, issue };
  }

  if (!national) return invalid(original, digits, `Unrecognised mobile number length (${digits.length} digits)`);
  if (!/^[6-9]\d{9}$/.test(national)) return invalid(original, digits, "Not a valid Indian mobile number (must start with 6–9)");
  if (/^(\d)\1{9}$/.test(national)) return invalid(original, digits, "Placeholder number (all digits identical)");

  const e164 = `+91${national}`;
  return { key: e164, e164, valid: true, original, issue };
}

function invalid(original: string, digitsOrText: string, issue: string): PhoneResult {
  const d = digitsOrText.replace(/\D/g, "") || digitsOrText.toLowerCase().replace(/\s+/g, "");
  return { key: `invalid:${d}`, e164: null, valid: false, original, issue };
}

/** Last 10 digits – used for redaction searches in preserved source rows. */
export function phoneTail(key: string): string {
  return key.replace(/\D/g, "").slice(-10);
}
