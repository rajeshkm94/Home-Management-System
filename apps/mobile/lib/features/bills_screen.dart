import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../api/client.dart';
import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../widgets/common.dart';
import 'home_screen.dart';

const billTypeLabels = {
  'electricity': 'Electricity', 'water': 'Water', 'gas': 'Gas', 'internet': 'Internet', 'mobile': 'Mobile', 'dth': 'DTH', 'other': 'Other',
};

final unpaidBillsProvider = FutureProvider.autoDispose<Loaded<List<Bill>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'bills.unpaid', (api) => api.getJsonList(ApiPaths.bills, {'status': 'unpaid'}), (j) => (j as List).map((x) => Bill.fromJson(x as Map<String, dynamic>)).toList());
});

class BillsScreen extends ConsumerWidget {
  const BillsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scans = ref.watch(pendingScansProvider).valueOrNull ?? const <int>[];
    return Scaffold(
      appBar: AppBar(title: const Text('Unpaid bills')),
      body: LoadedView<List<Bill>>(
        value: ref.watch(unpaidBillsProvider),
        onRefresh: () {
          ref.invalidate(pendingScansProvider);
          return ref.refresh(unpaidBillsProvider.future);
        },
        builder: (context, bills) {
          final sorted = [...bills]..sort((a, b) => a.dueDate.compareTo(b.dueDate));
          return [
            for (final id in scans)
              ListTile(
                leading: const Icon(Icons.fact_check_outlined),
                title: Text('Scanned bill #$id'),
                subtitle: const Text('Check what was read and save it'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => BillReviewScreen(scanId: id))),
              ),
            if (sorted.isEmpty) const EmptyState('No unpaid bills', icon: Icons.check_circle_outline),
            for (final b in sorted)
              ListTile(
                title: Text('${billTypeLabels[b.billType] ?? b.billType} · ${b.provider}'),
                subtitle: Text('Due ${niceDate(b.dueDate)} (${relativeDays(b.dueDate)})',
                    style: daysUntil(b.dueDate) < 0 ? TextStyle(color: Theme.of(context).colorScheme.error) : null),
                trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(inr(b.amountPaise), style: Theme.of(context).textTheme.titleSmall),
                  IconButton(
                    tooltip: 'Mark paid',
                    icon: const Icon(Icons.task_alt),
                    onPressed: () async {
                      if (await guarded(context, () => ref.read(apiProvider).payBill(b.id))) {
                        ref.invalidate(unpaidBillsProvider);
                        if (context.mounted) showSnack(context, 'Marked paid');
                      }
                    },
                  ),
                ]),
              ),
          ];
        },
      ),
    );
  }
}

/// Waits for the server's OCR, then shows what it read in an editable form. Saving creates the bill
/// (linked to the scan, so the photo is attached) and a due-date reminder.
class BillReviewScreen extends ConsumerStatefulWidget {
  const BillReviewScreen({super.key, required this.scanId});
  final int scanId;
  @override
  ConsumerState<BillReviewScreen> createState() => _BillReviewState();
}

class _BillReviewState extends ConsumerState<BillReviewScreen> {
  final _form = GlobalKey<FormState>();
  final _provider = TextEditingController();
  final _consumer = TextEditingController();
  final _amount = TextEditingController();
  final _units = TextEditingController();
  String _type = 'electricity';
  String? _due;
  BillScan? _scan;
  String? _error;
  Timer? _poll;
  bool _busy = false;
  int _tries = 0;
  static const _maxTries = 60;   // 2 s apart: about 2 minutes
  /// One key per screen: a save whose response was lost is not stored twice when tapped again.
  final _saveKey = const Uuid().v4();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _poll?.cancel();
    for (final c in [_provider, _consumer, _amount, _units]) {
      c.dispose();
    }
    super.dispose();
  }

  static bool _waiting(BillScan? s) => s == null || s.status == 'queued' || s.status == 'running' || s.status == 'awaiting_upload';

  Future<void> _load() async {
    try {
      final s = await ref.read(apiProvider).billScan(widget.scanId);
      if (!mounted) return;
      if (_waiting(s) && _tries++ < _maxTries) {
        _poll = Timer(const Duration(seconds: 2), _load);
      } else {
        _fill(s);
      }
      setState(() {
        _scan = s;
        _error = null;
      });
    } catch (e) {
      final err = ApiError.from(e);
      if (err.status == 404) await ref.read(outboxProvider).forgetBillScan(widget.scanId);
      if (!mounted) return;
      // A short network drop while waiting: keep polling instead of spinning for ever.
      if (err.status != 404 && (err.offline || (err.status ?? 0) >= 500) && _scan != null && _tries++ < _maxTries) {
        _poll = Timer(const Duration(seconds: 2), _load);
        return;
      }
      setState(() {
        _error = err.message;
        _tries = _maxTries;   // stop the spinner: show the error (or the form, typed by hand)
      });
    }
  }

  void _retry() {
    _poll?.cancel();
    setState(() {
      _error = null;
      _tries = 0;
      _scan = null;
    });
    _load();
  }

  void _fill(BillScan s) {
    final p = s.parsed;
    if (p == null) return;
    if (p.billType != null) _type = p.billType!;
    _provider.text = p.provider ?? _provider.text;
    _consumer.text = p.consumerNo ?? _consumer.text;
    if (p.amountPaise != null) _amount.text = (p.amountPaise! / 100).toStringAsFixed(2);
    if (p.units != null) _units.text = p.units!.toString();
    _due = p.dueDate ?? _due;
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate() || _due == null) {
      if (_due == null) setState(() => _error = 'Pick the due date');
      return;
    }
    setState(() => _busy = true);
    final p = _scan?.parsed;
    final ok = await guarded(context, () async {
      await ref.read(apiProvider).createBill(key: _saveKey, BillInput(
            billType: _type,
            provider: _provider.text.trim(),
            consumerNo: _consumer.text.trim().isEmpty ? null : _consumer.text.trim(),
            dueDate: _due!,
            amountPaise: parsePaise(_amount.text)!,
            units: double.tryParse(_units.text.trim()),
            billDate: p?.billDate,
            periodStart: p?.periodStart,
            periodEnd: p?.periodEnd,
            scanId: widget.scanId,
          ));
      await ref.read(outboxProvider).forgetBillScan(widget.scanId);
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      ref.invalidate(pendingScansProvider);
      ref.invalidate(unpaidBillsProvider);
      showSnack(context, 'Bill saved. You will be reminded before the due date.');
      Navigator.pop(context, true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _scan;
    final reading = _waiting(s);
    return Scaffold(
      appBar: AppBar(title: const Text('Check bill')),
      body: s == null && _error != null
          ? ListView(children: [
              EmptyState(_error!, icon: Icons.error_outline),
              Center(child: OutlinedButton(onPressed: _retry, child: const Text('Try again'))),
            ])
          : reading && _tries < _maxTries
              ? const Center(child: Column(mainAxisSize: MainAxisSize.min, children: [CircularProgressIndicator(), SizedBox(height: 12), Text('Reading the bill…')]))
              : Form(
                  key: _form,
                  child: ListView(padding: const EdgeInsets.all(16), children: [
                    if (s!.status != 'done')
                      Card(
                        color: Theme.of(context).colorScheme.tertiaryContainer,
                        child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Text(switch (s.status) {
                            'unavailable' => 'Text reading (OCR) is not available on the server. Please type the details.',
                            'failed' => 'The bill could not be read${s.error == null ? '' : ' (${s.error})'}. Please type the details.',
                            _ => 'Reading the bill is taking long. Please type the details, or come back to it later from Home.',
                          }),
                        ),
                      )
                    else
                      const Text('Check what was read and correct anything wrong.'),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      initialValue: _type,
                      decoration: const InputDecoration(labelText: 'Bill type'),
                      items: [for (final t in BillInput.billTypeValues) DropdownMenuItem(value: t, child: Text(billTypeLabels[t] ?? t))],
                      onChanged: (v) => setState(() => _type = v ?? _type),
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _provider,
                      decoration: const InputDecoration(labelText: 'Provider', hintText: 'e.g. TPCODL'),
                      validator: (v) => (v ?? '').trim().isEmpty ? 'Enter the provider' : null,
                    ),
                    const SizedBox(height: 12),
                    TextFormField(controller: _consumer, decoration: const InputDecoration(labelText: 'Consumer number (optional)')),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _amount,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Amount (₹)', prefixText: '₹ '),
                      validator: (v) => parsePaise(v ?? '') == null ? 'Enter the amount' : null,
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _units,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Units (optional)', suffixText: 'kWh'),
                    ),
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.event),
                      title: Text(_due == null ? 'Pick the due date' : 'Due ${niceDate(_due)}'),
                      onTap: () async {
                        final now = nowIst();
                        final first = DateTime(now.year - 1), last = DateTime(now.year + 2, 12, 31);
                        // A due date read from an old bill can be outside the range: the picker would throw.
                        var initial = DateTime.tryParse(_due ?? '') ?? DateTime(now.year, now.month, now.day);
                        if (initial.isBefore(first)) initial = first;
                        if (initial.isAfter(last)) initial = last;
                        final d = await showDatePicker(context: context, initialDate: initial, firstDate: first, lastDate: last);
                        if (d != null && mounted) setState(() => _due = isoDate(d));
                      },
                    ),
                    if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                    const SizedBox(height: 16),
                    FilledButton(onPressed: _busy ? null : _save, child: const Text('Save bill')),
                  ]),
                ),
    );
  }
}
