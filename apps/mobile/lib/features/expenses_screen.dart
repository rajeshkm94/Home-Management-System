import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../core/outbox.dart';
import '../widgets/common.dart';
import 'expense_form.dart';

class MonthExpenses {
  MonthExpenses(this.page, this.report);
  final ExpensePage page;
  final MonthReport report;
}

/// Month as "YYYY-MM".
final expenseMonthProvider = StateProvider<String>((ref) => todayIst().substring(0, 7));

final monthExpensesProvider = FutureProvider.autoDispose<Loaded<MonthExpenses>>((ref) {
  ref.watch(refreshTickProvider);
  final month = ref.watch(expenseMonthProvider);
  final start = DateTime.parse('$month-01');
  final end = DateTime(start.year, start.month + 1, 0);
  return cached(
    ref,
    'expenses.$month',
    (api) async => {
      'page': await api.getJson(ApiPaths.expenses, {'from': isoDate(start), 'to': isoDate(end), 'limit': 500}),
      'report': await api.getJson(ApiPaths.expenseMonth, {'month': month}),
    },
    (j) {
      final m = j as Map<String, dynamic>;
      return MonthExpenses(ExpensePage.fromJson(m['page'] as Map<String, dynamic>), MonthReport.fromJson(m['report'] as Map<String, dynamic>));
    },
  );
});

/// Expenses saved on the phone that have not reached the server yet.
final queuedExpensesProvider = FutureProvider.autoDispose<List<ExpenseInput>>((ref) async {
  ref.watch(syncProvider);
  final items = await ref.read(localDbProvider).outbox();
  return items.where((i) => i.kind == OutboxKind.expense && i.payload['expenseId'] == null).map((i) => ExpenseInput.fromJson(Map<String, dynamic>.from(i.payload['input'] as Map))).toList();
});

class ExpensesScreen extends ConsumerWidget {
  const ExpensesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final month = ref.watch(expenseMonthProvider);
    final data = ref.watch(monthExpensesProvider);
    final queued = ref.watch(queuedExpensesProvider).valueOrNull ?? const <ExpenseInput>[];
    final cats = {for (final c in ref.watch(expenseCategoriesProvider).valueOrNull?.data ?? const <Category>[]) c.id: c.name};
    final monthDate = DateTime.parse('$month-01');
    void shift(int by) => ref.read(expenseMonthProvider.notifier).state = isoDate(DateTime(monthDate.year, monthDate.month + by, 1)).substring(0, 7);

    return Scaffold(
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpenseFormScreen())),
        icon: const Icon(Icons.add),
        label: const Text('Expense'),
      ),
      body: Column(children: [
        Material(
          elevation: 1,
          child: Row(children: [
            IconButton(onPressed: () => shift(-1), icon: const Icon(Icons.chevron_left), tooltip: 'Previous month'),
            Expanded(child: Text(DateFormat('MMMM yyyy').format(monthDate), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium)),
            IconButton(onPressed: month == todayIst().substring(0, 7) ? null : () => shift(1), icon: const Icon(Icons.chevron_right), tooltip: 'Next month'),
          ]),
        ),
        Expanded(
          child: LoadedView<MonthExpenses>(
            value: data,
            onRefresh: () async {
              await ref.read(syncProvider.notifier).sync();
              ref.invalidate(expenseCategoriesProvider);
              return ref.refresh(monthExpensesProvider.future);
            },
            builder: (context, d) {
              final r = d.report;
              final byDay = <String, List<Expense>>{};
              for (final e in d.page.items) {
                byDay.putIfAbsent(e.spentOn, () => []).add(e);
              }
              return [
                Card(
                  margin: const EdgeInsets.all(16),
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('Spent this month', style: Theme.of(context).textTheme.bodySmall),
                      Text(inr(r.totalSpentPaise), style: Theme.of(context).textTheme.headlineMedium),
                      if (r.totalBudgetPaise > 0) ...[
                        const SizedBox(height: 8),
                        LinearProgressIndicator(value: (r.totalSpentPaise / r.totalBudgetPaise).clamp(0, 1).toDouble()),
                        const SizedBox(height: 4),
                        Text('${r.budgetUsedPercent?.round() ?? 0}% of ${inr(r.totalBudgetPaise)} budget', style: Theme.of(context).textTheme.bodySmall),
                      ],
                    ]),
                  ),
                ),
                if (queued.isNotEmpty) ...[
                  const SectionHeader('Waiting to sync'),
                  for (final q in queued)
                    ListTile(
                      leading: const Icon(Icons.cloud_upload_outlined),
                      title: Text(q.description),
                      subtitle: Text(niceDate(q.spentOn)),
                      trailing: Text(inr(q.amountPaise)),
                    ),
                ],
                if (d.page.items.isEmpty && queued.isEmpty) const EmptyState('No expenses this month', icon: Icons.account_balance_wallet_outlined),
                for (final day in byDay.keys) ...[
                  SectionHeader(niceDate(day)),
                  for (final e in byDay[day]!)
                    ListTile(
                      title: Text(e.description),
                      subtitle: Text([if (e.categoryId != null) cats[e.categoryId] ?? '', paymentLabels[e.paymentMethod] ?? e.paymentMethod, if (e.merchant != null) e.merchant!]
                          .where((s) => s.isNotEmpty)
                          .join(' · ')),
                      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                        if (e.isPrivate) const Padding(padding: EdgeInsets.only(right: 4), child: Icon(Icons.lock_outline, size: 16)),
                        Text(inr(e.amountPaise), style: Theme.of(context).textTheme.titleSmall),
                      ]),
                    ),
                ],
              ];
            },
          ),
        ),
      ]),
    );
  }
}
