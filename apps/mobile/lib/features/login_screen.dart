import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/client.dart';
import '../app_state.dart';
import '../core/session.dart';

/// First run and after sign-out: server address (Tailscale name + optional LAN fallback) and account.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _primary = TextEditingController();
  final _fallback = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _device = TextEditingController(text: 'Android phone');
  bool _busy = false;
  bool _hide = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    final s = ref.read(sessionProvider).servers;
    if (s != null) {
      _primary.text = s.primary;
      _fallback.text = s.fallback ?? '';
    }
    DeviceInfoPlugin().androidInfo.then((i) {
      if (mounted && _device.text == 'Android phone') _device.text = '${i.manufacturer} ${i.model}'.trim();
    }).catchError((_) {});
  }

  @override
  void dispose() {
    for (final c in [_primary, _fallback, _email, _password, _device]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    // The keyboard's Done key also lands here: no second sign-in (and second device entry) while one runs.
    if (_busy || !_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final ctl = ref.read(sessionProvider.notifier);
      final fb = _fallback.text.trim();
      await ctl.setServers(Servers(primary: Servers.normalize(_primary.text), fallback: fb.isEmpty ? null : Servers.normalize(fb)));
      await ctl.login(_email.text.trim(), _password.text, _device.text.trim().isEmpty ? 'Android phone' : _device.text.trim());
    } catch (e) {
      if (mounted) setState(() => _error = e is StateError ? e.message : ApiError.from(e).message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String? _url(String? v, {bool optional = false}) {
    final s = (v ?? '').trim();
    if (s.isEmpty) return optional ? null : 'Enter the server address';
    final u = Uri.tryParse(Servers.normalize(s));
    return u == null || u.host.isEmpty || s.contains(' ') ? 'Not a valid address' : null;
  }

  @override
  Widget build(BuildContext context) {
    final message = ref.watch(sessionProvider).message;
    return Scaffold(
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(24), children: [
            const SizedBox(height: 24),
            Icon(Icons.home_rounded, size: 56, color: Theme.of(context).colorScheme.primary),
            const SizedBox(height: 8),
            Text('HomeHub', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 4),
            const Text('Sign in to your home server', textAlign: TextAlign.center),
            if (message != null) ...[
              const SizedBox(height: 16),
              Card(color: Theme.of(context).colorScheme.errorContainer, child: Padding(padding: const EdgeInsets.all(12), child: Text(message))),
            ],
            const SizedBox(height: 24),
            TextFormField(
              controller: _primary,
              decoration: const InputDecoration(labelText: 'Server address', hintText: 'homehub.your-tailnet.ts.net', helperText: 'Tailscale name, or https://… / http://…'),
              keyboardType: TextInputType.url,
              autocorrect: false,
              validator: _url,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _fallback,
              decoration: const InputDecoration(labelText: 'Home Wi-Fi address (optional)', hintText: 'http://192.168.1.10', helperText: 'Used when the first address cannot be reached'),
              keyboardType: TextInputType.url,
              autocorrect: false,
              validator: (v) => _url(v, optional: true),
            ),
            const SizedBox(height: 20),
            TextFormField(
              controller: _email,
              decoration: const InputDecoration(labelText: 'Email'),
              keyboardType: TextInputType.emailAddress,
              autocorrect: false,
              autofillHints: const [AutofillHints.email],
              validator: (v) => (v ?? '').trim().length < 3 ? 'Enter your email' : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _password,
              obscureText: _hide,
              autofillHints: const [AutofillHints.password],
              decoration: InputDecoration(
                labelText: 'Password',
                suffixIcon: IconButton(icon: Icon(_hide ? Icons.visibility : Icons.visibility_off), tooltip: _hide ? 'Show password' : 'Hide password', onPressed: () => setState(() => _hide = !_hide)),
              ),
              validator: (v) => (v ?? '').isEmpty ? 'Enter your password' : null,
              onFieldSubmitted: (_) => _submit(),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _device,
              decoration: const InputDecoration(labelText: 'Name of this phone', helperText: 'Shown in Settings > Devices, where it can be signed out remotely'),
              maxLength: 120,
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _submit,
              child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Sign in'),
            ),
          ]),
        ),
      ),
    );
  }
}
