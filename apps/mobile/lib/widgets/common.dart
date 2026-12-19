import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/client.dart';
import '../app_state.dart';
import '../core/format.dart';

/// Shows loading / error / data for a [Loaded] value, with pull-to-refresh and an "offline copy" banner.
class LoadedView<T> extends StatelessWidget {
  const LoadedView({super.key, required this.value, required this.onRefresh, required this.builder});
  final AsyncValue<Loaded<T>> value;
  final Future<void> Function() onRefresh;
  final List<Widget> Function(BuildContext context, T data) builder;

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: value.when(
        skipLoadingOnRefresh: true,
        loading: () => ListView(physics: const AlwaysScrollableScrollPhysics(), children: const [SizedBox(height: 160), Center(child: CircularProgressIndicator())]),
        // Scrollable, so pull-to-refresh works here too.
        error: (e, _) => ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(24), children: [
          const SizedBox(height: 80),
          Icon(ApiError.from(e).offline ? Icons.cloud_off : Icons.error_outline, size: 48, color: Theme.of(context).colorScheme.error),
          const SizedBox(height: 12),
          Text(ApiError.from(e).message, textAlign: TextAlign.center),
          const SizedBox(height: 12),
          Center(child: OutlinedButton(onPressed: onRefresh, child: const Text('Try again'))),
        ]),
        data: (d) => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 96),
          children: [
            if (d.stale) OfflineBanner(at: d.cachedAt!),
            ...builder(context, d.data),
          ],
        ),
      ),
    );
  }
}

class OfflineBanner extends StatelessWidget {
  const OfflineBanner({super.key, required this.at});
  final DateTime at;
  @override
  Widget build(BuildContext context) {
    final c = Theme.of(context).colorScheme;
    return Container(
      color: c.tertiaryContainer,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Row(children: [
        Icon(Icons.cloud_off, size: 18, color: c.onTertiaryContainer),
        const SizedBox(width: 8),
        Expanded(child: Text('Server not reachable. Showing the copy from ${niceDateTime(at.toUtc().toIso8601String())}.', style: TextStyle(color: c.onTertiaryContainer))),
      ]),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState(this.text, {super.key, this.icon = Icons.inbox_outlined});
  final String text;
  final IconData icon;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 48, horizontal: 24),
        child: Column(children: [
          Icon(icon, size: 40, color: Theme.of(context).colorScheme.outline),
          const SizedBox(height: 8),
          Text(text, textAlign: TextAlign.center, style: TextStyle(color: Theme.of(context).colorScheme.outline)),
        ]),
      );
}

class SectionHeader extends StatelessWidget {
  const SectionHeader(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 20, 16, 6),
        child: Text(text, style: Theme.of(context).textTheme.titleSmall?.copyWith(color: Theme.of(context).colorScheme.primary)),
      );
}

/// Shows "N waiting to sync" in the app bar; tap opens the queue.
class SyncChip extends ConsumerWidget {
  const SyncChip({super.key, required this.onTap});
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(syncProvider);
    if (s.pending == 0 && !s.running) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: ActionChip(
        avatar: s.running ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.cloud_upload_outlined, size: 18),
        label: Text('${s.pending}'),
        tooltip: '${s.pending} change(s) waiting to sync',
        onPressed: onTap,
      ),
    );
  }
}

void showSnack(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}

/// Runs [action], showing its error as a snack bar. Returns false on error.
Future<bool> guarded(BuildContext context, Future<void> Function() action) async {
  try {
    await action();
    return true;
  } catch (e) {
    if (context.mounted) showSnack(context, ApiError.from(e).message);
    return false;
  }
}
