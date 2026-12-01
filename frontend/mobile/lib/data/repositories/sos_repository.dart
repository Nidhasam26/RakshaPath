import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config.dart';
import '../services/api_client.dart';
import '../../models/sos_alert.dart';
import '../../models/contact.dart';
import '../../models/sos_queue_item.dart';

/// Abstract emergency SOS repository interface.
/// Covers PRD: D3 (Capture GPS), D4 (Online SOS), D5 (Offline SMS SOS), D7 (Local retry queue)
abstract class SosRepository {
  Future<SosAlert> triggerSos({
    required String userId,
    required double lat,
    required double lng,
    required String channel,
    String? locationName,
    List<Contact>? contacts,
  });

  Future<void> cancelSos(String sosId);
  Future<SosAlert?> getSosStatus(String sosId);
  Future<void> syncQueuedAlert(SosQueueItem item);
}

/// Real API repository calling FastAPI backend (/sos, /sos/{id}/cancel, /sos/{id}).
class ApiSosRepository implements SosRepository {
  final ApiClient _client;

  ApiSosRepository(this._client);

  @override
  Future<SosAlert> triggerSos({
    required String userId,
    required double lat,
    required double lng,
    required String channel,
    String? locationName,
    List<Contact>? contacts,
  }) async {
    final payload = {
      'lat': lat,
      'lng': lng,
      'note': locationName,
      'channel': channel,
    };
    final res = await _client.post('/sos', body: payload);
    return SosAlert(
      id: res['id']?.toString() ?? '',
      userId: res['user_id']?.toString() ?? userId,
      lat: (res['lat'] as num?)?.toDouble() ?? lat,
      lng: (res['lng'] as num?)?.toDouble() ?? lng,
      locationName: locationName ?? 'GPS Fix',
      createdAt: res['created_at'] != null
          ? DateTime.parse(res['created_at'])
          : DateTime.now(),
      channel: res['channel'] ?? channel,
      status: res['status'] ?? 'queued',
      note: res['note'] ?? res['failure_reason'],
      failureReason: res['failure_reason'],
      policeIncidentNumber: res['police_incident_number'],
    );
  }

  @override
  Future<void> cancelSos(String sosId) async {
    await _client
        .post('/sos/$sosId/cancel', body: {'reason': 'Cancelled by user'});
  }

  @override
  Future<SosAlert?> getSosStatus(String sosId) async {
    try {
      final res = await _client.get('/sos/$sosId');
      return SosAlert(
        id: res['id']?.toString() ?? sosId,
        userId: res['user_id']?.toString() ?? '',
        lat: (res['lat'] as num?)?.toDouble() ?? 0.0,
        lng: (res['lng'] as num?)?.toDouble() ?? 0.0,
        createdAt: res['created_at'] != null
            ? DateTime.parse(res['created_at'])
            : DateTime.now(),
        channel: res['channel'] ?? 'online',
        status: res['status'] ?? 'queued',
        closedAt: res['cancelled_at'] != null
            ? DateTime.parse(res['cancelled_at'])
            : (res['closed_at'] != null
                ? DateTime.parse(res['closed_at'])
                : null),
        note: res['note'] ?? res['failure_reason'],
        failureReason: res['failure_reason'],
        policeIncidentNumber: res['police_incident_number'],
      );
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> syncQueuedAlert(SosQueueItem item) async {
    await triggerSos(
      userId: 'offline_user',
      lat: item.lat,
      lng: item.lng,
      channel: 'sms',
      locationName: 'Offline GPS Fix',
    );
  }
}

/// Concrete mock repository handling online simulated dispatches and synced alerts.
class MockSosRepository implements SosRepository {
  final Map<String, SosAlert> _alerts = {};

  @override
  Future<SosAlert> triggerSos({
    required String userId,
    required double lat,
    required double lng,
    required String channel,
    String? locationName,
    List<Contact>? contacts,
  }) async {
    final alert = SosAlert(
      id: 'sos_${DateTime.now().millisecondsSinceEpoch}',
      userId: userId,
      lat: lat,
      lng: lng,
      locationName: locationName ?? 'GPS Fix',
      createdAt: DateTime.now(),
      channel: channel,
      status: channel == 'online' ? 'acknowledged' : 'new',
      note: channel == 'online' ? 'Sent to server (demo)' : 'Prepared offline',
    );
    _alerts[alert.id] = alert;
    return alert;
  }

  @override
  Future<void> cancelSos(String sosId) async {
    final existing = _alerts[sosId];
    if (existing != null) {
      _alerts[sosId] = SosAlert(
        id: existing.id,
        userId: existing.userId,
        lat: existing.lat,
        lng: existing.lng,
        locationName: existing.locationName,
        createdAt: existing.createdAt,
        channel: existing.channel,
        status: 'closed',
        closedAt: DateTime.now(),
        note: 'Cancelled by user',
      );
    }
  }

  @override
  Future<SosAlert?> getSosStatus(String sosId) async {
    return _alerts[sosId];
  }

  @override
  Future<void> syncQueuedAlert(SosQueueItem item) async {
    final alert = SosAlert(
      id: item.id,
      userId: 'offline_user',
      lat: item.lat,
      lng: item.lng,
      locationName: 'Offline GPS Fix',
      createdAt: item.createdAt,
      channel: item.channel,
      status: 'acknowledged',
      note: 'Synced from offline queue',
    );
    _alerts[item.id] = alert;
  }
}

final sosRepositoryProvider = Provider<SosRepository>((ref) {
  if (AppConfig.useMock) {
    return MockSosRepository();
  }
  final client = ref.watch(apiClientProvider);
  return ApiSosRepository(client);
});
