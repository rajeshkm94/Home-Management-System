import 'package:intl/intl.dart';

/// Money is stored in paise on the server. Shown as ₹ with Indian grouping (1,23,456.00).
final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);
final _inrWhole = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);

String inr(int paise) => paise % 100 == 0 ? _inrWhole.format(paise / 100) : _inr.format(paise / 100);

/// The largest amount the server accepts (₹2 crore), in paise.
const maxPaise = 2000000000;

/// Parses what a person types in an amount box ("1,250.5", "₹ 99") into paise. Null if not a positive amount
/// or above [maxPaise].
int? parsePaise(String text) {
  final clean = text.replaceAll(RegExp(r'[₹,\s]'), '');
  // At most 10 digits of rupees: a longer number would overflow int.parse.
  if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(clean)) return null;
  final parts = clean.split('.');
  final rupees = int.parse(parts[0]);
  final paise = parts.length > 1 ? int.parse(parts[1].padRight(2, '0')) : 0;
  final total = rupees * 100 + paise;
  return total > 0 && total <= maxPaise ? total : null;
}

/// India time (UTC+5:30, no daylight saving). "Today" on the server is India time too.
/// The fields (year, month, day, hour ...) of the returned value are India wall-clock time. [at] is for tests.
DateTime nowIst([DateTime? at]) => (at ?? DateTime.now()).toUtc().add(const Duration(hours: 5, minutes: 30));

String isoDate(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

String todayIst([DateTime? at]) => isoDate(nowIst(at));

/// "2026-12-19" -> "19 Dec 2026"
String niceDate(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final d = DateTime.tryParse(iso);
  if (d == null) return iso;
  return DateFormat('d MMM yyyy').format(d);
}

/// An ISO timestamp shown in India time: "19 Dec, 9:30 am".
String niceDateTime(String? iso) {
  final d = iso == null ? null : DateTime.tryParse(iso);
  if (d == null) return iso ?? '';
  final ist = d.toUtc().add(const Duration(hours: 5, minutes: 30));
  return DateFormat('d MMM, h:mm a').format(ist).replaceAll('AM', 'am').replaceAll('PM', 'pm');
}

/// Whole days from today (India) to an ISO date; negative when past.
int daysUntil(String iso) {
  // Compared as UTC dates: in a phone time zone with daylight saving, a local-time difference
  // across the switch is 23 or 25 hours and inDays would be off by one.
  DateTime day(String s) => DateTime.parse('${s.substring(0, 10)}T00:00:00Z');
  return day(iso).difference(day(todayIst())).inDays;
}

String relativeDays(String iso) {
  final n = daysUntil(iso);
  if (n == 0) return 'today';
  if (n == 1) return 'tomorrow';
  if (n == -1) return 'yesterday';
  return n > 0 ? 'in $n days' : '${-n} days ago';
}
