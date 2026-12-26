// Stored form: uppercase letters and digits only, e.g. "MH12AB1234".
export function normalizeReg(input) {
  return String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidReg(reg) {
  return /^[A-Z0-9]{5,12}$/.test(reg) && /[A-Z]/.test(reg) && /[0-9]/.test(reg);
}

// "MH12AB1234" -> "MH 12 AB 1234" for easier reading; other formats are shown as typed.
export function formatReg(reg) {
  const std = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/.exec(reg);
  if (std) return [std[1], std[2], std[3], std[4]].filter(Boolean).join(' ');
  const bh = /^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/.exec(reg);
  if (bh) return bh.slice(1).join(' ');
  return reg;
}
