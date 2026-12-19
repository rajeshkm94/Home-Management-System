import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';

import '../app_state.dart';

const _channel = MethodChannel('lan.homehub/secure');

/// Blocks screenshots and hides the screen in the recent-apps list while [child] is shown
/// (Android FLAG_SECURE). Used on document and health screens.
class SecureScreen extends StatefulWidget {
  const SecureScreen({super.key, required this.child});
  final Widget child;
  @override
  State<SecureScreen> createState() => _SecureScreenState();
}

class _SecureScreenState extends State<SecureScreen> {
  static int _depth = 0;

  @override
  void initState() {
    super.initState();
    if (_depth++ == 0) _set(true);
  }

  @override
  void dispose() {
    if (--_depth == 0) _set(false);
    super.dispose();
  }

  static Future<void> _set(bool on) async {
    try {
      await _channel.invokeMethod<void>('setSecure', on);
    } on MissingPluginException {
      // tests / non-Android
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// True for an authentication error that means the phone cannot check the person at all.
bool unlockWithoutCheck(Object error) =>
    error is LocalAuthException &&
    const {LocalAuthExceptionCode.noCredentialsSet, LocalAuthExceptionCode.noBiometricHardware, LocalAuthExceptionCode.noBiometricsEnrolled}
        .contains(error.code);

final lockEnabledProvider = FutureProvider<bool>((ref) => ref.read(sessionStoreProvider).lockEnabled());

/// Asks for fingerprint / face / screen lock when the app starts and when it returns after
/// [timeout] in the background, if the person turned the app lock on in Settings.
class AppLock extends ConsumerStatefulWidget {
  const AppLock({super.key, required this.child, this.timeout = const Duration(seconds: 60), this.authenticate = _systemAuth});
  final Widget child;
  final Duration timeout;
  /// Shows the system fingerprint / screen-lock prompt. Replaceable in tests.
  final Future<bool> Function() authenticate;

  static Future<bool> _systemAuth() => LocalAuthentication().authenticate(localizedReason: 'Unlock HomeHub', persistAcrossBackgrounding: true);
  @override
  ConsumerState<AppLock> createState() => _AppLockState();
}

class _AppLockState extends ConsumerState<AppLock> with WidgetsBindingObserver {
  bool _locked = true;
  bool _checking = false;
  DateTime? _pausedAt;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) => _unlock());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused) _pausedAt = DateTime.now();
    if (s == AppLifecycleState.resumed && _pausedAt != null && DateTime.now().difference(_pausedAt!) > widget.timeout) {
      setState(() => _locked = true);
      _unlock();
    }
    if (s == AppLifecycleState.resumed) ref.read(syncProvider.notifier).sync();
  }

  Future<void> _unlock() async {
    if (_checking) return;
    final enabled = await ref.read(sessionStoreProvider).lockEnabled();
    if (!enabled) {
      if (mounted) setState(() => _locked = false);
      return;
    }
    _checking = true;
    try {
      final ok = await widget.authenticate();
      if (mounted) setState(() => _locked = !ok);
    } catch (e) {
      // Only when the phone has no way to check the person (screen lock removed after the app lock was
      // turned on) is the app opened, so they are not locked out. Cancel, lockout after failed tries and
      // other errors keep it locked: otherwise pressing Back on the prompt would open the app.
      if (mounted) setState(() => _locked = !unlockWithoutCheck(e));
    } finally {
      _checking = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_locked) return widget.child;
    return Scaffold(
      body: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Icons.lock_outline, size: 56),
          const SizedBox(height: 16),
          const Text('HomeHub is locked'),
          const SizedBox(height: 16),
          FilledButton.icon(onPressed: _unlock, icon: const Icon(Icons.fingerprint), label: const Text('Unlock')),
        ]),
      ),
    );
  }
}
