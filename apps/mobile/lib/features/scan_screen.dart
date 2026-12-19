import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_mlkit_document_scanner/google_mlkit_document_scanner.dart';
import 'package:image_picker/image_picker.dart';

import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../core/security.dart';
import '../widgets/common.dart';
import 'bills_screen.dart';
import 'expense_form.dart';

enum ScanTarget { bill, document, receipt }

/// Scan-first: capture a page with the document scanner (edge detection, crop) or the camera,
/// then send it as a bill (OCR on the server), a document for the vault, or an expense receipt.
class ScanScreen extends ConsumerStatefulWidget {
  const ScanScreen({super.key, this.initial = ScanTarget.bill});
  final ScanTarget initial;
  @override
  ConsumerState<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends ConsumerState<ScanScreen> {
  late ScanTarget _target = widget.initial;
  File? _file;
  bool _busy = false;

  Future<void> _scan() async {
    final scanner = DocumentScanner(options: DocumentScannerOptions(documentFormats: {DocumentFormat.jpeg}, mode: ScannerMode.full, pageLimit: 1, isGalleryImport: true));
    try {
      final r = await scanner.scanDocument();
      final path = r.images?.firstOrNull;
      if (path != null && mounted) setState(() => _file = File(path));
    } on PlatformException catch (e) {
      // The person closed the scanner: stay here. Anything else (no Google Play services scanner on
      // this phone): fall back to the plain camera.
      if (e.message == 'Operation cancelled' || !mounted) return;
      await _pick(ImageSource.camera);
    } catch (_) {
      if (mounted) await _pick(ImageSource.camera);
    } finally {
      scanner.close().ignore();
    }
  }

  Future<void> _pick(ImageSource src) async {
    // Camera or photo permission refused ...: say so instead of failing silently.
    await guarded(context, () async {
      final x = await ImagePicker().pickImage(source: src, imageQuality: 85, maxWidth: 2800);
      if (x != null && mounted) setState(() => _file = File(x.path));
    });
  }

  Future<void> _continue() async {
    final file = _file!;
    switch (_target) {
      case ScanTarget.receipt:
        await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => ExpenseFormScreen(receipt: file)));
      case ScanTarget.document:
        await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => DocumentFormScreen(file: file)));
      case ScanTarget.bill:
        setState(() => _busy = true);
        final outbox = ref.read(outboxProvider);
        final int id;
        try {
          id = await outbox.addBillScan(file, userId: ref.read(sessionProvider).user?.id);
        } catch (e) {
          if (mounted) {
            setState(() => _busy = false);
            showSnack(context, 'Could not save on the phone: $e');
          }
          return;
        }
        final r = await ref.read(syncProvider.notifier).sync();
        if (!mounted) return;
        // This scan's own id: the same pass may also have sent older scans that were waiting.
        final scanId = r?.billScanOf[id];
        if (scanId != null) {
          await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => BillReviewScreen(scanId: scanId)));
        } else {
          final message = await queuedMessage(ref, id,
              sent: 'Bill uploaded. Check it from Home.', queued: 'Saved on the phone. The bill is read when the server is reachable; check it from Home.');
          if (!mounted) return;
          showSnack(context, message);
          Navigator.pop(context);
        }
    }
  }

  @override
  Widget build(BuildContext context) {
    // The picked page may be an ID card or a bill: no screenshots, hidden in recent apps.
    return SecureScreen(child: Scaffold(
      appBar: AppBar(title: const Text('Scan')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        SegmentedButton<ScanTarget>(
          segments: const [
            ButtonSegment(value: ScanTarget.bill, icon: Icon(Icons.receipt_long), label: Text('Bill')),
            ButtonSegment(value: ScanTarget.document, icon: Icon(Icons.folder_outlined), label: Text('Document')),
            ButtonSegment(value: ScanTarget.receipt, icon: Icon(Icons.shopping_bag_outlined), label: Text('Receipt')),
          ],
          selected: {_target},
          onSelectionChanged: (s) => setState(() => _target = s.first),
        ),
        const SizedBox(height: 8),
        Text(
          switch (_target) {
            ScanTarget.bill => 'Electricity, water, gas, internet… The server reads the amount, units and due date for you to check.',
            ScanTarget.document => 'Aadhaar, PAN, insurance, warranty card… Stored in the document vault.',
            ScanTarget.receipt => 'A shop receipt, attached to a new expense.',
          },
          style: Theme.of(context).textTheme.bodySmall,
        ),
        const SizedBox(height: 16),
        if (_file == null) ...[
          FilledButton.icon(onPressed: _scan, icon: const Icon(Icons.document_scanner_outlined), label: const Text('Scan with camera')),
          const SizedBox(height: 8),
          OutlinedButton.icon(onPressed: () => _pick(ImageSource.gallery), icon: const Icon(Icons.photo_library_outlined), label: const Text('Choose a photo')),
        ] else ...[
          Card(clipBehavior: Clip.antiAlias, child: Image.file(_file!, height: 360, fit: BoxFit.contain)),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: _busy ? null : () => setState(() => _file = null), icon: const Icon(Icons.refresh), label: const Text('Retake'))),
            const SizedBox(width: 8),
            Expanded(
              child: FilledButton.icon(
                onPressed: _busy ? null : _continue,
                icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.arrow_forward),
                label: Text(_target == ScanTarget.bill ? 'Upload and read' : 'Continue'),
              ),
            ),
          ]),
        ],
      ]),
    ));
  }
}

final documentCategoriesProvider = FutureProvider<Loaded<List<Category>>>((ref) {
  ref.watch(refreshTickProvider);
  return cached(ref, 'categories.document', (api) => api.getJsonList(ApiPaths.categories, {'kind': 'document'}),
      (j) => (j as List).map((x) => Category.fromJson(x as Map<String, dynamic>)).toList());
});

/// Details for a scanned document before it goes to the vault (saved through the outbox).
class DocumentFormScreen extends ConsumerStatefulWidget {
  const DocumentFormScreen({super.key, required this.file});
  final File file;
  @override
  ConsumerState<DocumentFormScreen> createState() => _DocumentFormState();
}

class _DocumentFormState extends ConsumerState<DocumentFormScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _number = TextEditingController();
  int? _category;
  int? _owner;
  String? _expires;
  bool _private = false;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    reloadIfFailed(ref, documentCategoriesProvider);
    reloadIfFailed(ref, peopleProvider);
  }

  @override
  void dispose() {
    _title.dispose();
    _number.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final input = DocumentInput(
      title: _title.text.trim(),
      categoryId: _category,
      ownerPersonId: _owner,
      docNumber: _number.text.trim().isEmpty ? null : _number.text.trim(),
      expiresOn: _expires,
      isPrivate: _private,
    );
    setState(() => _busy = true);
    final int id;
    try {
      id = await ref.read(outboxProvider).addDocument(input, widget.file, userId: ref.read(sessionProvider).user?.id);
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        showSnack(context, 'Could not save on the phone: $e');
      }
      return;
    }
    await ref.read(syncProvider.notifier).sync();
    final message = await queuedMessage(ref, id, sent: 'Document saved', queued: 'Saved on the phone. It will be uploaded when the server is reachable.');
    if (!mounted) return;
    showSnack(context, message);
    Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(documentCategoriesProvider).valueOrNull?.data ?? const <Category>[];
    final people = ref.watch(peopleProvider).valueOrNull?.data ?? const <Person>[];
    return SecureScreen(
      child: Scaffold(
        appBar: AppBar(title: const Text('New document')),
        body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Card(clipBehavior: Clip.antiAlias, child: Image.file(widget.file, height: 160, fit: BoxFit.cover)),
            const SizedBox(height: 12),
            TextFormField(
              controller: _title,
              autofocus: true,
              decoration: const InputDecoration(labelText: 'Title', hintText: 'e.g. PAN card - Rajesh'),
              maxLength: 200,
              validator: (v) => (v ?? '').trim().isEmpty ? 'Give it a title' : null,
            ),
            DropdownButtonFormField<int?>(
              initialValue: _category,
              decoration: const InputDecoration(labelText: 'Category'),
              items: [const DropdownMenuItem(value: null, child: Text('Not set')), for (final c in cats) DropdownMenuItem(value: c.id, child: Text(c.name))],
              onChanged: (v) => setState(() => _category = v),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<int?>(
              initialValue: _owner,
              decoration: const InputDecoration(labelText: 'Belongs to'),
              items: [const DropdownMenuItem(value: null, child: Text('Family (shared)')), for (final p in people) DropdownMenuItem(value: p.id, child: Text(p.fullName))],
              onChanged: (v) => setState(() => _owner = v),
            ),
            const SizedBox(height: 12),
            TextFormField(controller: _number, decoration: const InputDecoration(labelText: 'Document number (optional)'), maxLength: 80),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.event_busy_outlined),
              title: Text(_expires == null ? 'No expiry date' : 'Expires ${niceDate(_expires)}'),
              subtitle: const Text('You get a reminder before it expires'),
              trailing: _expires == null ? null : IconButton(icon: const Icon(Icons.clear), tooltip: 'Clear expiry', onPressed: () => setState(() => _expires = null)),
              onTap: () async {
                final now = nowIst();
                final d = await showDatePicker(context: context, initialDate: now.add(const Duration(days: 365)), firstDate: DateTime(now.year - 1), lastDate: DateTime(now.year + 30));
                if (d != null && mounted) setState(() => _expires = isoDate(d));
              },
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: _private,
              onChanged: (v) => setState(() => _private = v),
              title: const Text('Private'),
              subtitle: const Text('Only you can see it'),
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: _busy ? null : _save, child: const Text('Save to vault')),
          ]),
        ),
      ),
    );
  }
}
