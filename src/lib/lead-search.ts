/** Leads board search: name, destination, email, lead numbers, and phone by digits. */

type Searchable = {
  name: string;
  destination_interest: string | null;
  phone: string | null;
  email: string | null;
  enquiry_no: string | null;
  meta: Record<string, unknown> | null;
};

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function matchesSearch(e: Searchable, search: string): boolean {
  const q = squash(search);
  if (!q) return true;
  const text = [e.name, e.destination_interest, e.email, e.enquiry_no, e.meta?.["Enquiry No"]]
    .map((v) => squash(String(v ?? "")))
    .join("\n");
  if (text.includes(q)) return true;
  // "+91 98181-76405", "098181 76405" and "9818176405" all find the same lead
  const digits = q.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return digits.length >= 4 && /^[\d\s+()-]+$/.test(q) && (e.phone ?? "").replace(/\D/g, "").includes(digits);
}
