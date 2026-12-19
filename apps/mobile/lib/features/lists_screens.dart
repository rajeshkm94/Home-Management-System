import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../core/security.dart';
import '../widgets/common.dart';

// ---------------- Reminders ----------------

final remindersProvider = FutureProvider.autoDispose<Loaded<List<Reminder>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'reminders.open', (api) => api.getJsonList(ApiPaths.reminders, {'status': 'open', 'limit': 200}),
      (j) => (j as List).map((x) => Reminder.fromJson(x as Map<String, dynamic>)).toList());
});

/// When a reminder shows next: its snooze time, else its due time. Compared as instants (the strings may
/// carry different offsets or fractions of a second).
DateTime reminderWhen(Reminder r) => DateTime.tryParse(r.snoozedUntil ?? r.dueAt) ?? DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);

class RemindersScreen extends ConsumerStatefulWidget {
  const RemindersScreen({super.key});
  @override
  ConsumerState<RemindersScreen> createState() => _RemindersScreenState();
}

class _RemindersScreenState extends ConsumerState<RemindersScreen> {
  /// Swiped away as done. A repeating reminder comes back with the same id and a new due time, and the
  /// old list is still shown while the new one loads: a dismissed Dismissible must not be built again.
  final _dismissed = <String>{};

  static String _swipeKey(Reminder r) => '${r.id}@${r.dueAt}';

  Future<void> _snooze(BuildContext context, WidgetRef ref, Reminder r) async {
    final ist = nowIst();
    final tomorrow9 = DateTime.utc(ist.year, ist.month, ist.day + 1, 9).subtract(const Duration(hours: 5, minutes: 30));
    final choice = await showModalBottomSheet<SnoozeInput>(
      context: context,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const ListTile(title: Text('Snooze until')),
          ListTile(leading: const Icon(Icons.timer_outlined), title: const Text('1 hour'), onTap: () => Navigator.pop(c, const SnoozeInput(minutes: 60))),
          ListTile(leading: const Icon(Icons.wb_sunny_outlined), title: const Text('Tomorrow 9 am'), onTap: () => Navigator.pop(c, SnoozeInput(until: tomorrow9.toIso8601String()))),
          ListTile(leading: const Icon(Icons.date_range), title: const Text('3 days'), onTap: () => Navigator.pop(c, const SnoozeInput(minutes: 3 * 24 * 60))),
          ListTile(leading: const Icon(Icons.calendar_month), title: const Text('1 week'), onTap: () => Navigator.pop(c, const SnoozeInput(minutes: 7 * 24 * 60))),
        ]),
      ),
    );
    if (choice == null || !context.mounted) return;
    if (await guarded(context, () => ref.read(apiProvider).snooze(r.id, choice))) {
      ref.invalidate(remindersProvider);
      if (context.mounted) showSnack(context, 'Snoozed');
    }
  }

  @override
  Widget build(BuildContext context) {
    return LoadedView<List<Reminder>>(
      value: ref.watch(remindersProvider),
      onRefresh: () => ref.refresh(remindersProvider.future),
      builder: (context, all) {
        final list = all.where((r) => !_dismissed.contains(_swipeKey(r))).toList();
        final sorted = [...list]..sort((a, b) => reminderWhen(a).compareTo(reminderWhen(b)));
        final now = DateTime.now();
        final due = sorted.where((r) => !reminderWhen(r).isAfter(now)).toList();
        final later = sorted.where((r) => reminderWhen(r).isAfter(now)).toList();
        Widget tile(Reminder r) => Dismissible(
              key: ValueKey(_swipeKey(r)),
              direction: DismissDirection.startToEnd,
              background: Container(color: Colors.green.shade600, alignment: Alignment.centerLeft, padding: const EdgeInsets.only(left: 24), child: const Icon(Icons.check, color: Colors.white)),
              confirmDismiss: (_) => guarded(context, () => ref.read(apiProvider).reminderDone(r.id)),
              onDismissed: (_) {
                setState(() => _dismissed.add(_swipeKey(r)));
                ref.invalidate(remindersProvider);
              },
              child: ListTile(
                title: Text(r.title),
                subtitle: Text([
                  r.snoozedUntil != null ? 'Snoozed to ${niceDateTime(r.snoozedUntil)}' : niceDateTime(r.dueAt),
                  if (r.rrule != null) 'repeats',
                ].join(' · ')),
                trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                  IconButton(tooltip: 'Snooze', icon: const Icon(Icons.snooze), onPressed: () => _snooze(context, ref, r)),
                  IconButton(
                    tooltip: 'Done',
                    icon: const Icon(Icons.check_circle_outline),
                    onPressed: () async {
                      if (await guarded(context, () => ref.read(apiProvider).reminderDone(r.id))) ref.invalidate(remindersProvider);
                    },
                  ),
                ]),
              ),
            );
        return [
          if (list.isEmpty) const EmptyState('No open reminders', icon: Icons.notifications_none),
          if (due.isNotEmpty) ...[const SectionHeader('Due now'), ...due.map(tile)],
          if (later.isNotEmpty) ...[const SectionHeader('Coming up'), ...later.take(50).map(tile)],
        ];
      },
    );
  }
}

// ---------------- Events ----------------

final occurrencesProvider = FutureProvider.autoDispose<Loaded<List<Occurrence>>>((ref) {
  ref.watch(refreshTickProvider);
  final today = DateTime.parse(todayIst());
  final to = DateTime(today.year, today.month, today.day + 90);   // calendar days, not 90 x 24 h
  return cached(ref, 'events.upcoming', (api) => api.getJsonList(ApiPaths.occurrences, {'from': isoDate(today), 'to': isoDate(to)}),
      (j) => (j as List).map((x) => Occurrence.fromJson(x as Map<String, dynamic>)).toList());
});

const _eventIcons = {
  'birthday': Icons.cake_outlined, 'anniversary': Icons.favorite_border, 'appointment': Icons.medical_services_outlined,
  'festival': Icons.celebration_outlined, 'holiday': Icons.beach_access_outlined, 'other': Icons.event_outlined,
};

class EventsScreen extends ConsumerWidget {
  const EventsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      appBar: AppBar(title: const Text('Calendar')),
      body: LoadedView<List<Occurrence>>(
        value: ref.watch(occurrencesProvider),
        onRefresh: () => ref.refresh(occurrencesProvider.future),
        builder: (context, list) {
          final sorted = [...list]..sort((a, b) => a.date.compareTo(b.date));
          return [
            if (sorted.isEmpty) const EmptyState('Nothing in the next 90 days', icon: Icons.event_available),
            for (final o in sorted)
              ListTile(
                leading: Icon(_eventIcons[o.kind] ?? Icons.event_outlined),
                title: Text(o.years != null && o.years! > 0 ? '${o.title} (${o.years})' : o.title),
                subtitle: Text([
                  niceDate(o.date),
                  if (!o.allDay && o.startTime != null) o.startTime!,
                  if (o.location != null) o.location!,
                ].join(' · ')),
                trailing: Text(relativeDays(o.date), style: Theme.of(context).textTheme.bodySmall),
              ),
          ];
        },
      ),
    );
  }
}

// ---------------- Assets ----------------

final assetsProvider = FutureProvider.autoDispose<Loaded<List<Asset>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'assets.active', (api) => api.getJsonList(ApiPaths.assets, {'status': 'active'}), (j) => (j as List).map((x) => Asset.fromJson(x as Map<String, dynamic>)).toList());
});

class AssetsScreen extends ConsumerStatefulWidget {
  const AssetsScreen({super.key});
  @override
  ConsumerState<AssetsScreen> createState() => _AssetsScreenState();
}

class _AssetsScreenState extends ConsumerState<AssetsScreen> {
  String _q = '';
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Assets')),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: TextField(
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Search fridge, AC, room…', border: OutlineInputBorder()),
            onChanged: (v) => setState(() => _q = v.toLowerCase()),
          ),
        ),
        Expanded(
          child: LoadedView<List<Asset>>(
            value: ref.watch(assetsProvider),
            onRefresh: () => ref.refresh(assetsProvider.future),
            builder: (context, list) {
              final shown = list.where((a) => _q.isEmpty || [a.name, a.room, a.brand, a.model].whereType<String>().any((s) => s.toLowerCase().contains(_q))).toList()
                ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
              return [
                if (shown.isEmpty) const EmptyState('No assets found', icon: Icons.kitchen_outlined),
                for (final a in shown)
                  ListTile(
                    title: Text(a.name),
                    subtitle: Text([a.room, a.brand, a.model].whereType<String>().join(' · ')),
                    trailing: a.warrantyExpiry == null ? null : _ExpiryChip(label: 'Warranty', date: a.warrantyExpiry!),
                    onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => AssetDetailScreen(asset: a))),
                  ),
              ];
            },
          ),
        ),
      ]),
    );
  }
}

class _ExpiryChip extends StatelessWidget {
  const _ExpiryChip({required this.label, required this.date});
  final String label;
  final String date;
  @override
  Widget build(BuildContext context) {
    final n = daysUntil(date);
    final c = Theme.of(context).colorScheme;
    final color = n < 0 ? c.outline : (n <= 60 ? c.error : c.primary);
    return Text(n < 0 ? '$label ended' : '$label ${relativeDays(date)}', style: TextStyle(color: color, fontSize: 12));
  }
}

class AssetDetailScreen extends StatelessWidget {
  const AssetDetailScreen({super.key, required this.asset});
  final Asset asset;
  @override
  Widget build(BuildContext context) {
    final a = asset;
    final rows = <(String, String?)>[
      ('Room', a.room),
      ('Brand', a.brand),
      ('Model', a.model),
      ('Serial number', a.serialNumber),
      ('Bought on', a.purchaseDate == null ? null : niceDate(a.purchaseDate)),
      ('Price', a.pricePaise == null ? null : inr(a.pricePaise!)),
      ('Shop', a.shop),
      ('Warranty until', a.warrantyExpiry == null ? null : '${niceDate(a.warrantyExpiry)} (${relativeDays(a.warrantyExpiry!)})'),
      ('AMC until', a.amcExpiry == null ? null : '${niceDate(a.amcExpiry)} (${relativeDays(a.amcExpiry!)})'),
      ('Notes', a.notes),
    ];
    return Scaffold(
      appBar: AppBar(title: Text(a.name)),
      body: ListView(children: [
        for (final (k, v) in rows)
          if (v != null && v.isNotEmpty) ListTile(title: Text(v), subtitle: Text(k)),
        const Padding(padding: EdgeInsets.all(16), child: Text('Edit assets, invoices and service history in HomeHub on the web.')),
      ]),
    );
  }
}

// ---------------- Documents ----------------

final documentsProvider = FutureProvider.autoDispose<Loaded<List<Document>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'documents', (api) => api.getJsonList(ApiPaths.documents), (j) => (j as List).map((x) => Document.fromJson(x as Map<String, dynamic>)).toList());
});

/// Document vault (titles and expiry; screenshots are blocked on this screen).
class DocumentsScreen extends ConsumerWidget {
  const DocumentsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return SecureScreen(
      child: Scaffold(
        appBar: AppBar(title: const Text('Documents')),
        body: LoadedView<List<Document>>(
          value: ref.watch(documentsProvider),
          onRefresh: () => ref.refresh(documentsProvider.future),
          builder: (context, list) {
            final sorted = [...list]..sort((a, b) => a.title.toLowerCase().compareTo(b.title.toLowerCase()));
            return [
              if (sorted.isEmpty) const EmptyState('No documents yet. Use Scan > Document to add one.', icon: Icons.folder_open),
              for (final d in sorted)
                ListTile(
                  leading: Icon(d.isPrivate ? Icons.lock_outline : Icons.description_outlined),
                  title: Text(d.title),
                  subtitle: Text([
                    if (d.docNumber != null) d.docNumber!,
                    '${d.attachments.length} file${d.attachments.length == 1 ? '' : 's'}',
                  ].join(' · ')),
                  trailing: d.expiresOn == null ? null : _ExpiryChip(label: 'Expires', date: d.expiresOn!),
                ),
            ];
          },
        ),
      ),
    );
  }
}
