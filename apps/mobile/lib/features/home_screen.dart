import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../widgets/common.dart';
import 'bills_screen.dart';
import 'expense_form.dart';
import 'scan_screen.dart';

final dashboardProvider = FutureProvider.autoDispose<Loaded<DashboardSummary>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'dashboard', (api) => api.getJson(ApiPaths.dashboard), (j) => DashboardSummary.fromJson(j as Map<String, dynamic>));
});

final pendingScansProvider = FutureProvider.autoDispose<List<int>>((ref) {
  ref.watch(refreshTickProvider);
  return ref.read(outboxProvider).pendingBillScans();
});

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final dash = ref.watch(dashboardProvider);
    final scans = ref.watch(pendingScansProvider).valueOrNull ?? const <int>[];
    final user = ref.watch(sessionProvider).user;
    return LoadedView<DashboardSummary>(
      value: dash,
      onRefresh: () async {
        await ref.read(syncProvider.notifier).sync();
        ref.invalidate(pendingScansProvider);
        return ref.refresh(dashboardProvider.future);
      },
      builder: (context, d) {
        final numbers = d.widgets.where((w) => w.kind == 'number').toList();
        final lists = d.widgets.where((w) => w.kind == 'list' && (w.items?.isNotEmpty ?? false)).toList();
        return [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
            child: Text('Namaste${user == null ? '' : ', ${user.name.split(' ').first}'}', style: Theme.of(context).textTheme.headlineSmall),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Wrap(spacing: 8, runSpacing: 8, children: [
              _Action(icon: Icons.add_card, label: 'Add expense', onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpenseFormScreen()))),
              _Action(icon: Icons.receipt_long, label: 'Scan bill', onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanScreen(initial: ScanTarget.bill)))),
              _Action(icon: Icons.document_scanner_outlined, label: 'Scan document', onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanScreen(initial: ScanTarget.document)))),
            ]),
          ),
          if (scans.isNotEmpty)
            Card(
              margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              color: Theme.of(context).colorScheme.secondaryContainer,
              child: ListTile(
                leading: const Icon(Icons.fact_check_outlined),
                title: Text('${scans.length} scanned bill${scans.length == 1 ? '' : 's'} to check'),
                subtitle: const Text('Confirm the amount and due date the server read'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => BillReviewScreen(scanId: scans.first))),
              ),
            ),
          if (numbers.isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                childAspectRatio: 1.9,
                children: [for (final w in numbers) _NumberTile(w)],
              ),
            ),
          for (final w in lists) ...[
            SectionHeader(w.title),
            for (final it in w.items!.take(5))
              ListTile(
                dense: true,
                title: Text(it.label),
                subtitle: it.sub == null ? null : Text(it.sub!),
                trailing: it.date == null ? null : Text(_when(it.date!), style: Theme.of(context).textTheme.bodySmall),
              ),
          ],
          if (d.widgets.isEmpty) const EmptyState('Nothing on the dashboard yet'),
        ];
      },
    );
  }

  static String _when(String date) {
    if (date.length < 10 || DateTime.tryParse(date) == null) return date;
    final n = daysUntil(date);
    return n.abs() <= 7 ? relativeDays(date) : niceDate(date);
  }
}

class _Action extends StatelessWidget {
  const _Action({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => FilledButton.tonalIcon(onPressed: onTap, icon: Icon(icon), label: Text(label));
}

class _NumberTile extends StatelessWidget {
  const _NumberTile(this.w);
  final DashboardWidget w;
  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
            Text(w.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 4),
            Text('${w.value ?? '–'}', maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleLarge),
          ]),
        ),
      );
}
