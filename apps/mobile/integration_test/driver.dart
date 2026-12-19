// Host side of `flutter drive`: saves the test's screenshots to integration_test/screenshots/ (not in git).
//
//   flutter drive --driver=integration_test/driver.dart --target=integration_test/app_test.dart -d emulator-5554
import 'dart:io';

import 'package:integration_test/integration_test_driver_extended.dart';

Future<void> main() => integrationDriver(
  onScreenshot: (name, bytes, [args]) async {
    final file = File('integration_test/screenshots/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(bytes);
    return true;
  },
);
