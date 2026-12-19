import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app_state.dart';
import 'core/background.dart';
import 'core/local_db.dart';
import 'core/security.dart';
import 'features/bills_screen.dart';
import 'features/expenses_screen.dart';
import 'features/home_screen.dart';
import 'features/lists_screens.dart';
import 'features/login_screen.dart';
import 'features/scan_screen.dart';
import 'features/settings_screen.dart';
import 'widgets/common.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final db = await LocalDb.open();
  try {
    await registerBackgroundSync();
  } catch (_) {
    // background sync is a bonus: the app also syncs on start, on resume and when the network returns
  }
  runApp(ProviderScope(overrides: [localDbProvider.overrideWithValue(db)], child: const HomeHubApp()));
}

final _navigatorKey = GlobalKey<NavigatorState>();

class HomeHubApp extends ConsumerWidget {
  const HomeHubApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = ref.watch(sessionProvider.select((s) => s.status));
    // When the session ends (sign-out, or the phone was signed out remotely) while a pushed screen such as
    // Settings is open, close it: `home` changes to the login screen, but pushed routes would stay on top.
    ref.listen(sessionProvider.select((s) => s.status), (prev, next) {
      if (prev == AuthStatus.signedIn && next != AuthStatus.signedIn) {
        _navigatorKey.currentState?.popUntil((r) => r.isFirst);
      }
    });
    const seed = Color(0xFF0F766E);
    return MaterialApp(
      navigatorKey: _navigatorKey,
      title: 'HomeHub',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: seed, useMaterial3: true, inputDecorationTheme: const InputDecorationTheme(border: OutlineInputBorder())),
      darkTheme: ThemeData(colorSchemeSeed: seed, brightness: Brightness.dark, useMaterial3: true, inputDecorationTheme: const InputDecorationTheme(border: OutlineInputBorder())),
      home: switch (status) {
        AuthStatus.loading => const Scaffold(body: Center(child: CircularProgressIndicator())),
        AuthStatus.needsServer || AuthStatus.signedOut => const LoginScreen(),
        AuthStatus.signedIn => const AppLock(child: Shell()),
      },
    );
  }
}

class Shell extends ConsumerStatefulWidget {
  const Shell({super.key});
  @override
  ConsumerState<Shell> createState() => _ShellState();
}

class _ShellState extends ConsumerState<Shell> {
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => ref.read(syncProvider.notifier).sync());
  }

  void _open(Widget page) => Navigator.push(context, MaterialPageRoute(builder: (_) => page));

  @override
  Widget build(BuildContext context) {
    const titles = ['HomeHub', 'Expenses', 'Reminders', 'More'];
    return Scaffold(
      appBar: AppBar(
        title: Text(titles[_tab]),
        actions: [SyncChip(onTap: () => _open(const OutboxScreen()))],
      ),
      body: IndexedStack(index: _tab, children: [
        const HomeScreen(),
        const ExpensesScreen(),
        const RemindersScreen(),
        _MoreScreen(open: _open),
      ]),
      floatingActionButton: _tab == 0
          ? FloatingActionButton(onPressed: () => _open(const ScanScreen()), tooltip: 'Scan', child: const Icon(Icons.document_scanner_outlined))
          : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'Home'),
          NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet), label: 'Expenses'),
          NavigationDestination(icon: Icon(Icons.notifications_none), selectedIcon: Icon(Icons.notifications), label: 'Reminders'),
          NavigationDestination(icon: Icon(Icons.menu), label: 'More'),
        ],
      ),
    );
  }
}

class _MoreScreen extends StatelessWidget {
  const _MoreScreen({required this.open});
  final void Function(Widget) open;
  @override
  Widget build(BuildContext context) => ListView(children: [
        ListTile(leading: const Icon(Icons.receipt_long), title: const Text('Bills'), subtitle: const Text('Unpaid bills, scanned bills to check'), onTap: () => open(const BillsScreen())),
        ListTile(leading: const Icon(Icons.event), title: const Text('Calendar'), subtitle: const Text('Birthdays, appointments, festivals'), onTap: () => open(const EventsScreen())),
        ListTile(leading: const Icon(Icons.kitchen_outlined), title: const Text('Assets'), subtitle: const Text('Appliances, warranties'), onTap: () => open(const AssetsScreen())),
        ListTile(leading: const Icon(Icons.folder_outlined), title: const Text('Documents'), subtitle: const Text('The document vault'), onTap: () => open(const DocumentsScreen())),
        ListTile(leading: const Icon(Icons.document_scanner_outlined), title: const Text('Scan'), subtitle: const Text('Bill, document or receipt'), onTap: () => open(const ScanScreen())),
        const Divider(),
        ListTile(leading: const Icon(Icons.settings_outlined), title: const Text('Settings'), subtitle: const Text('Server, notifications, app lock, devices'), onTap: () => open(const SettingsScreen())),
      ]);
}
