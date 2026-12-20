// Be lenient about common paste formats, but never silently truncate a number.
export function indianMobile(value: string): string | null {
  const digits = value.replace(/[\s().-]/g, "").replace(/^(?:\+?91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
