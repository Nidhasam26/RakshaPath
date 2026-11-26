import 'dart:io' show Platform;
import 'package:flutter/foundation.dart' show kIsWeb;

/// Global application environment configuration.
class AppConfig {
  /// Master switch to toggle between Mock repository and real FastAPI backend.
  /// Set to true to revert to mock data, false for live backend.
  static const bool useMock = false;

  /// Custom override for local development if testing on a real physical phone.
  /// Replace with your machine's LAN IP (e.g. 'http://192.168.1.5:8000').
  static const String? customBaseUrl = null;

  /// Returns the appropriate backend base URL for the active runtime platform.
  static String get baseUrl {
    if (customBaseUrl != null && customBaseUrl!.isNotEmpty) {
      return customBaseUrl!;
    }

    if (kIsWeb) {
      return 'http://127.0.0.1:8000';
    }

    try {
      if (Platform.isAndroid) {
        // Android emulator maps 10.0.2.2 to host machine localhost
        return 'http://10.0.2.2:8000';
      }
    } catch (_) {}

    // iOS simulator, macOS desktop, Windows desktop, Linux
    return 'http://127.0.0.1:8000';
  }
}
