/** ₹ with lakh/crore grouping, e.g. 1234567.5 -> "₹12,34,567.50". Money is stored as paise (integers) on the server. */
export const formatInr = (rupees: number, decimals = 2) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(rupees);
export const formatPaise = (paise: number) => formatInr(paise / 100);

/** Financial year label (April-March): fyOf(new Date(2026, 2, 31)) === "2025-26". */
export function fyOf(d: Date): string {
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
