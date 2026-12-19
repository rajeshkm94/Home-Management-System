import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/client.dart';
import '../api/models.g.dart';
import '../app_state.dart';
import '../core/format.dart';
import '../core/local_db.dart';
import '../core/outbox.dart';
import '../core/security.dart';
import '../core/session.dart';
import '../widgets/common.dart';

final clientConfigProvider = FutureProvider.autoDispose<ClientConfig>((ref) => ref.read(apiProvider).clientConfig());
final devicesProvider = FutureProvider.autoDispose<List<Device>>((ref) => ref.read(apiProvider).devices());

class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final cfg = ref.watch(clientConfigProvider);
    final lock = ref.watch(lockEnabledProvider).valueOrNull ?? false;
    final sync = ref.watch(syncProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(children: [
        if (session.user != null) ListTile(leading: const Icon(Icons.person_outline), title: Text(session.user!.name), subtitle: Text('${session.user!.email} · ${session.user!.role}')),
        const SectionHeader('Server'),
        ListTile(
          leading: const Icon(Icons.dns_outlined),
          title: Text(session.servers?.primary ?? 'Not set'),
          subtitle: Text(session.servers?.fallback == null ? 'No home Wi-Fi fallback' : 'Fallback: ${session.servers!.fallback}'),
          trailing: const Icon(Icons.edit_outlined),
          onTap: () => _editServers(context, ref, session.servers),
        ),
        ListTile(
          leading: const Icon(Icons.cloud_sync_outlined),
          title: Text(sync.pending == 0 ? 'Everything is synced' : '${sync.pending} change(s) waiting to sync'),
          subtitle: sync.lastError != null ? Text(sync.lastError!) : (sync.lastReport == null ? null : Text('Last sync: ${sync.lastReport}')),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const OutboxScreen())),
        ),
        const SectionHeader('Notifications'),
        cfg.when(
          loading: () => const ListTile(title: Text('Loading…')),
          error: (e, _) => ListTile(leading: const Icon(Icons.cloud_off), title: const Text('Push notifications'), subtitle: Text(ApiError.from(e).message)),
          data: (c) => _NtfyTile(cfg: c.ntfy),
        ),
        const SectionHeader('Security'),
        SwitchListTile(
          secondary: const Icon(Icons.fingerprint),
          title: const Text('App lock'),
          subtitle: const Text('Ask for fingerprint or screen lock when HomeHub opens'),
          value: lock,
          onChanged: (on) async {
            if (on) {
              final auth = LocalAuthentication();
              try {
                if (!await auth.isDeviceSupported()) {
                  if (context.mounted) showSnack(context, 'Set a screen lock on the phone first');
                  return;
                }
                if (!await auth.authenticate(localizedReason: 'Turn on the HomeHub app lock')) return;
              } catch (e) {
                // cancelled, no screen lock, locked out after failed tries ...
                if (context.mounted) showSnack(context, unlockWithoutCheck(e) ? 'Set a screen lock on the phone first' : 'App lock not turned on');
                return;
              }
            }
            await ref.read(sessionStoreProvider).setLockEnabled(on);
            ref.invalidate(lockEnabledProvider);
          },
        ),
        ListTile(
          leading: const Icon(Icons.devices_other),
          title: const Text('Signed-in devices'),
          subtitle: const Text('Sign out a lost phone'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const DevicesScreen())),
        ),
        const SizedBox(height: 16),
        ListTile(
          leading: Icon(Icons.logout, color: Theme.of(context).colorScheme.error),
          title: Text('Sign out of this phone', style: TextStyle(color: Theme.of(context).colorScheme.error)),
          onTap: () async {
            final pending = ref.read(syncProvider).pending;
            final ok = await showDialog<bool>(
              context: context,
              builder: (c) => AlertDialog(
                title: const Text('Sign out?'),
                content: Text(pending > 0
                    ? '$pending change(s) have not reached the server yet. They stay on this phone and are sent after you sign in again with this account.'
                    : 'The offline copy of your data is removed from this phone.'),
                actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Sign out'))],
              ),
            );
            if (ok == true) await ref.read(sessionProvider.notifier).logout();
          },
        ),
      ]),
    );
  }

  Future<void> _editServers(BuildContext context, WidgetRef ref, Servers? current) async {
    final primary = TextEditingController(text: current?.primary ?? '');
    final fallback = TextEditingController(text: current?.fallback ?? '');
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Server address'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: primary, decoration: const InputDecoration(labelText: 'Tailscale / main address'), keyboardType: TextInputType.url),
          TextField(controller: fallback, decoration: const InputDecoration(labelText: 'Home Wi-Fi address (optional)'), keyboardType: TextInputType.url),
        ]),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Save'))],
      ),
    );
    final p = primary.text.trim(), fb = fallback.text.trim();
    if (ok != true || p.isEmpty) return;
    bool valid(String s) => (Uri.tryParse(Servers.normalize(s))?.host ?? '').isNotEmpty;
    if (!valid(p) || (fb.isNotEmpty && !valid(fb))) {
      if (context.mounted) showSnack(context, 'Not a valid address');
      return;
    }
    await ref.read(sessionProvider.notifier).setServers(Servers(primary: Servers.normalize(p), fallback: fb.isEmpty ? null : Servers.normalize(fb)));
    // A corrected address: send what waited while the server could not be reached.
    ref.read(syncProvider.notifier).sync();
  }
}

/// Reminders reach the phone through ntfy (no Google servers): install the ntfy app and subscribe to the topic.
class _NtfyTile extends StatelessWidget {
  const _NtfyTile({required this.cfg});
  final NtfyConfig cfg;
  @override
  Widget build(BuildContext context) {
    if (!cfg.enabled || cfg.url == null) {
      return const ListTile(
        leading: Icon(Icons.notifications_off_outlined),
        title: Text('Push notifications are off on the server'),
        subtitle: Text('An admin can set HOMEHUB_NTFY_URL in the server .env'),
      );
    }
    if (cfg.topic == null) {
      return const ListTile(
        leading: Icon(Icons.notifications_none),
        title: Text('No ntfy topic set for you'),
        subtitle: Text('Set one in HomeHub on the web: Settings > My account'),
      );
    }
    final uri = Uri.tryParse(cfg.url!);
    if (uri == null || uri.host.isEmpty) {
      return ListTile(leading: const Icon(Icons.notifications_off_outlined), title: const Text('Push notifications'), subtitle: Text('The server gave an invalid ntfy address: ${cfg.url}'));
    }
    final subscribe = Uri(
      scheme: 'ntfy',
      host: uri.host,
      port: uri.hasPort ? uri.port : null,
      path: '/${cfg.topic}',
      queryParameters: uri.scheme == 'http' ? {'secure': 'false'} : null,
    );
    return Column(children: [
      ListTile(
        leading: const Icon(Icons.notifications_active_outlined),
        title: Text('Topic "${cfg.topic}"'),
        subtitle: Text('on ${cfg.url}\nInstall the ntfy app (F-Droid or Play Store), then tap Subscribe.'),
        isThreeLine: true,
      ),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Row(children: [
          Expanded(
            child: FilledButton.tonalIcon(
              icon: const Icon(Icons.add_alert_outlined),
              label: const Text('Subscribe in ntfy'),
              onPressed: () async {
                if (!await launchUrl(subscribe, mode: LaunchMode.externalApplication) && context.mounted) {
                  showSnack(context, 'Install the ntfy app first');
                }
              },
            ),
          ),
          const SizedBox(width: 8),
          IconButton(
            tooltip: 'Copy server and topic',
            icon: const Icon(Icons.copy),
            onPressed: () {
              Clipboard.setData(ClipboardData(text: '${cfg.url}/${cfg.topic}'));
              showSnack(context, 'Copied');
            },
          ),
        ]),
      ),
    ]);
  }
}

class DevicesScreen extends ConsumerWidget {
  const DevicesScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final devices = ref.watch(devicesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Signed-in devices')),
      body: devices.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ListView(children: [
          EmptyState(ApiError.from(e).message, icon: Icons.cloud_off),
          Center(child: OutlinedButton(onPressed: () => ref.invalidate(devicesProvider), child: const Text('Try again'))),
        ]),
        data: (list) => ListView(children: [
          for (final d in list)
            ListTile(
              leading: Icon(d.kind == 'mobile' ? Icons.smartphone : Icons.computer),
              title: Text(d.name + (d.current ? ' (this one)' : '')),
              subtitle: Text('Last used ${niceDateTime(d.lastSeenAt)}'),
              trailing: d.current
                  ? null
                  : IconButton(
                      tooltip: 'Sign out this device',
                      icon: const Icon(Icons.logout),
                      onPressed: () async {
                        final ok = await showDialog<bool>(
                          context: context,
                          builder: (c) => AlertDialog(
                            title: Text('Sign out ${d.name}?'),
                            content: const Text('It has to sign in again to use HomeHub.'),
                            actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Sign out'))],
                          ),
                        );
                        if (ok != true || !context.mounted) return;
                        if (await guarded(context, () => ref.read(apiProvider).revokeDevice(d.id))) ref.invalidate(devicesProvider);
                      },
                    ),
            ),
        ]),
      ),
    );
  }
}

final outboxItemsProvider = FutureProvider.autoDispose<List<OutboxItem>>((ref) {
  ref.watch(syncProvider);
  return ref.read(localDbProvider).outbox();
});

class OutboxScreen extends ConsumerWidget {
  const OutboxScreen({super.key});

  /// Rejected by the server: waits until the person sends it again or deletes it (see Outbox.flush).
  static bool _rejected(OutboxItem i) => i.nextTryAt > DateTime(3000).millisecondsSinceEpoch;

  static String _describe(OutboxItem i) {
    final input = i.payload['input'] as Map?;
    return switch (i.kind) {
      OutboxKind.expense => 'Expense: ${input?['description']} · ${inr((input?['amountPaise'] as num? ?? 0).toInt())}',
      OutboxKind.document => 'Document: ${input?['title']}',
      OutboxKind.billScan => 'Scanned bill',
      _ => i.kind,
    };
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final items = ref.watch(outboxItemsProvider);
    final sync = ref.watch(syncProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Waiting to sync')),
      floatingActionButton: (items.valueOrNull?.isEmpty ?? true)
          ? null
          : FloatingActionButton.extended(
              onPressed: sync.running
                  ? null
                  : () async {
                      final r = await ref.read(syncProvider.notifier).sync(includeFailed: true);
                      if (context.mounted) {
                        showSnack(
                            context,
                            r == null
                                ? (ref.read(syncProvider).lastError ?? 'Nothing to send')
                                : r.busy
                                    ? 'Already sending in the background. Try again in a minute.'
                                    : r.offline
                                        ? 'Server not reachable'
                                        : 'Sent ${r.sent}, failed ${r.failed}');
                      }
                    },
              icon: const Icon(Icons.sync),
              label: const Text('Send now'),
            ),
      body: items.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => EmptyState('$e'),
        data: (list) => list.isEmpty
            ? const EmptyState('Nothing waiting. Everything is on the server.', icon: Icons.cloud_done_outlined)
            : ListView(children: [
                for (final i in list)
                  ListTile(
                    leading: Icon(i.lastError == null ? Icons.schedule : Icons.error_outline, color: i.lastError == null ? null : Theme.of(context).colorScheme.error),
                    title: Text(_describe(i)),
                    subtitle: Text(i.lastError == null
                        ? 'Saved ${niceDateTime(i.createdAt.toUtc().toIso8601String())}'
                        : '${_rejected(i) ? 'Not accepted' : 'Will retry'}: ${i.lastError}'),
                    trailing: IconButton(
                      tooltip: 'Delete from phone',
                      icon: const Icon(Icons.delete_outline),
                      // not while it may be in the middle of being sent
                      onPressed: sync.running
                          ? null
                          : () async {
                        final ok = await showDialog<bool>(
                          context: context,
                          builder: (c) => AlertDialog(
                            title: const Text('Delete this change?'),
                            content: const Text('It has not reached the server and will be lost.'),
                            actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Delete'))],
                          ),
                        );
                        if (ok == true) {
                          await ref.read(outboxProvider).discard(i);
                          await ref.read(syncProvider.notifier).refreshCount();
                        }
                            },
                    ),
                  ),
              ]),
      ),
    );
  }
}
