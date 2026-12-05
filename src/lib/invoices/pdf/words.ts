// Invoice "amount in words", Indian system (lakh / crore), as on the mockups:
// 257040 → "Rupees Two Lakh Fifty-Seven Thousand Forty Only".

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

/** 0–99 */
function two(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
}

/** 0–999 */
function three(n: number): string {
  const h = Math.floor(n / 100);
  return [h ? ONES[h] + " Hundred" : "", two(n % 100)].filter(Boolean).join(" ");
}

/** Whole number → words; crores above 99 recurse ("One Hundred Crore"). */
function whole(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7);
  if (crore) parts.push(whole(crore) + " Crore");
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  if (lakh) parts.push(two(lakh) + " Lakh");
  n %= 1e5;
  const thousand = Math.floor(n / 1000);
  if (thousand) parts.push(two(thousand) + " Thousand");
  n %= 1000;
  if (n) parts.push(three(n));
  return parts.join(" ");
}

export function amountInWords(amount: number): string {
  const paiseTotal = Math.round(amount * 100);
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `Rupees ${whole(rupees)}${paise ? ` and ${two(paise)} Paise` : ""} Only`;
}
