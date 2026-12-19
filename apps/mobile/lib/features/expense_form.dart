import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../widgets/common.dart';

// Not autoDispose: the Expenses tab keeps them. They reload with the other lists after a sync sent something,
// and a form that opens after a failed load (e.g. offline, nothing cached) loads them again.
final expenseCategoriesProvider = FutureProvider<Loaded<List<Category>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'categories.expense', (api) => api.getJsonList(ApiPaths.categories, {'kind': 'expense'}),
      (j) => (j as List).map((x) => Category.fromJson(x as Map<String, dynamic>)).toList());
});

final peopleProvider = FutureProvider<Loaded<List<Person>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'people', (api) => api.getJsonList(ApiPaths.people), (j) => (j as List).map((x) => Person.fromJson(x as Map<String, dynamic>)).toList());
});

/// Loads [provider] again if its last load failed.
void reloadIfFailed<T>(WidgetRef ref, FutureProvider<T> provider) {
  if (ref.read(provider).hasError) ref.invalidate(provider);
}

const paymentLabels = {
  'upi': 'UPI', 'cash': 'Cash', 'card': 'Debit card', 'credit_card': 'Credit card', 'netbanking': 'Net banking', 'cheque': 'Cheque', 'other': 'Other',
};

/// What happened to outbox item [id] after a sync: [sent], waiting ([queued]), or refused by the server.
Future<String> queuedMessage(WidgetRef ref, int id, {required String sent, required String queued}) async {
  final item = (await ref.read(localDbProvider).outbox()).where((i) => i.id == id).firstOrNull;
  if (item == null) return sent;
  if (item.lastError != null) return 'Saved on the phone, but the server did not take it: ${item.lastError} See the sync queue.';
  return queued;
}

/// Add an expense. It is saved on the phone first and sent to the server right away, or later when offline.
class ExpenseFormScreen extends ConsumerStatefulWidget {
  const ExpenseFormScreen({super.key, this.receipt});
  final File? receipt;
  @override
  ConsumerState<ExpenseFormScreen> createState() => _ExpenseFormState();
}

class _ExpenseFormState extends ConsumerState<ExpenseFormScreen> {
  final _form = GlobalKey<FormState>();
  final _amount = TextEditingController();
  final _desc = TextEditingController();
  final _merchant = TextEditingController();
  final _notes = TextEditingController();
  String _date = todayIst();
  int? _category;
  int? _payer;
  String _method = 'upi';
  bool _private = false;
  File? _receipt;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _receipt = widget.receipt;
    _payer = ref.read(sessionProvider).user?.personId;
    reloadIfFailed(ref, expenseCategoriesProvider);
    reloadIfFailed(ref, peopleProvider);
  }

  @override
  void dispose() {
    for (final c in [_amount, _desc, _merchant, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickDate() async {
    final now = nowIst();
    final d = await showDatePicker(context: context, initialDate: DateTime.parse(_date), firstDate: DateTime(now.year - 5), lastDate: DateTime(now.year + 1));
    if (d != null && mounted) setState(() => _date = isoDate(d));
  }

  Future<void> _pickReceipt(ImageSource src) async {
    // Camera or photo permission refused, no camera app ...: say so instead of failing silently.
    await guarded(context, () async {
      final x = await ImagePicker().pickImage(source: src, imageQuality: 80, maxWidth: 2400);
      if (x != null && mounted) setState(() => _receipt = File(x.path));
    });
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final input = ExpenseInput(
      amountPaise: parsePaise(_amount.text)!,
      spentOn: _date,
      description: _desc.text.trim(),
      categoryId: _category,
      payerId: _payer,
      paymentMethod: _method,
      merchant: _merchant.text.trim().isEmpty ? null : _merchant.text.trim(),
      notes: _notes.text.trim().isEmpty ? null : _notes.text.trim(),
      isPrivate: _private,
    );
    setState(() => _busy = true);
    final outbox = ref.read(outboxProvider);
    final int id;
    try {
      id = await outbox.addExpense(input, receipt: _receipt, userId: ref.read(sessionProvider).user?.id);
    } catch (e) {
      // e.g. the receipt photo could not be copied (storage full): nothing was saved, the form stays.
      if (mounted) {
        setState(() => _busy = false);
        showSnack(context, 'Could not save on the phone: $e');
      }
      return;
    }
    await ref.read(syncProvider.notifier).sync();
    final message = await queuedMessage(ref, id, sent: 'Expense saved', queued: 'Saved on the phone. It will be sent when the server is reachable.');
    if (!mounted) return;
    showSnack(context, message);
    Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(expenseCategoriesProvider).valueOrNull?.data ?? const <Category>[];
    final people = ref.watch(peopleProvider).valueOrNull?.data ?? const <Person>[];
    return Scaffold(
      appBar: AppBar(title: const Text('Add expense')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          TextFormField(
            controller: _amount,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(labelText: 'Amount (₹)', prefixText: '₹ '),
            style: Theme.of(context).textTheme.headlineSmall,
            validator: (v) => parsePaise(v ?? '') == null ? 'Enter an amount, e.g. 250 or 99.50' : null,
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: _desc,
            decoration: const InputDecoration(labelText: 'What for'),
            textCapitalization: TextCapitalization.sentences,
            maxLength: 300,
            validator: (v) => (v ?? '').trim().isEmpty ? 'Say what it was for' : null,
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.event),
            title: Text(niceDate(_date)),
            subtitle: const Text('Date'),
            onTap: _pickDate,
          ),
          DropdownButtonFormField<int?>(
            initialValue: _category,
            decoration: const InputDecoration(labelText: 'Category'),
            items: [const DropdownMenuItem(value: null, child: Text('Not set')), for (final c in cats) DropdownMenuItem(value: c.id, child: Text(c.name))],
            onChanged: (v) => setState(() => _category = v),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<int?>(
            initialValue: people.any((p) => p.id == _payer) ? _payer : null,
            decoration: const InputDecoration(labelText: 'Paid by'),
            items: [const DropdownMenuItem(value: null, child: Text('Not set')), for (final p in people) DropdownMenuItem(value: p.id, child: Text(p.fullName))],
            onChanged: (v) => setState(() => _payer = v),
          ),
          const SizedBox(height: 16),
          Text('Paid with', style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 6),
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final m in ExpenseInput.paymentMethodValues)
              ChoiceChip(label: Text(paymentLabels[m] ?? m), selected: _method == m, onSelected: (_) => setState(() => _method = m)),
          ]),
          const SizedBox(height: 12),
          TextFormField(controller: _merchant, decoration: const InputDecoration(labelText: 'Shop / merchant (optional)'), maxLength: 160),
          TextFormField(controller: _notes, decoration: const InputDecoration(labelText: 'Notes (optional)'), maxLines: 2, maxLength: 2000),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _private,
            onChanged: (v) => setState(() => _private = v),
            title: const Text('Private'),
            subtitle: const Text('Only you can see it'),
          ),
          const SizedBox(height: 8),
          if (_receipt != null)
            Card(
              clipBehavior: Clip.antiAlias,
              child: Column(children: [
                Image.file(_receipt!, height: 180, width: double.infinity, fit: BoxFit.cover),
                TextButton.icon(onPressed: () => setState(() => _receipt = null), icon: const Icon(Icons.delete_outline), label: const Text('Remove receipt')),
              ]),
            )
          else
            Row(children: [
              Expanded(child: OutlinedButton.icon(onPressed: () => _pickReceipt(ImageSource.camera), icon: const Icon(Icons.photo_camera_outlined), label: const Text('Receipt photo'))),
              const SizedBox(width: 8),
              Expanded(child: OutlinedButton.icon(onPressed: () => _pickReceipt(ImageSource.gallery), icon: const Icon(Icons.photo_library_outlined), label: const Text('From gallery'))),
            ]),
          const SizedBox(height: 24),
          FilledButton(onPressed: _busy ? null : _save, child: const Text('Save expense')),
        ]),
      ),
    );
  }
}
