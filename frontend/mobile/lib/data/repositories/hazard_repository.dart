import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config.dart';
import '../../models/hazard.dart';
import '../mock_data.dart';
import '../services/api_client.dart';
import '../services/local_cache_service.dart';

/// Abstract hazard repository interface.
/// Covers PRD: A1, A2, A4 (Hazard collection and normalisation), B2 (Hazard pins)
abstract class HazardRepository {
  Future<List<Hazard>> getHazards({
    double? minLat,
    double? minLng,
    double? maxLat,
    double? maxLng,
    String? type,
    bool isOffline = false,
  });

  Future<Hazard?> getHazardById(String id);
}

/// Real API implementation of HazardRepository connecting to FastAPI backend.
class ApiHazardRepository implements HazardRepository {
  final ApiClient _apiClient;
  final LocalCacheService _cacheService;

  ApiHazardRepository({ApiClient? apiClient, LocalCacheService? cacheService})
      : _apiClient = apiClient ?? ApiClient(),
        _cacheService = cacheService ?? LocalCacheService();

  Hazard _mapHazardJson(Map<String, dynamic> json) {
    double lat = 0.0;
    double lng = 0.0;
    List<List<double>>? poly;

    final geom = json['geometry'];
    if (geom is Map) {
      final geomType = geom['type']?.toString();
      final coords = geom['coordinates'];
      if (geomType == 'Point' && coords is List && coords.length >= 2) {
        lng = (coords[0] as num).toDouble();
        lat = (coords[1] as num).toDouble();
      } else if (geomType == 'Polygon' && coords is List && coords.isNotEmpty) {
        final ring = coords[0] as List;
        poly = ring
            .map((pt) => [(pt[1] as num).toDouble(), (pt[0] as num).toDouble()])
            .toList();
        if (poly.isNotEmpty) {
          lat = poly[0][0];
          lng = poly[0][1];
        }
      }
    }

    return Hazard(
      id: json['id']?.toString() ?? '',
      type: json['type']?.toString() ?? 'hazard',
      lat: lat,
      lng: lng,
      polygon: poly,
      severity: (json['severity'] as num?)?.toInt() ?? 1,
      confidence: (json['confidence'] as num?)?.toDouble() ?? 1.0,
      source: json['source']?.toString() ?? 'RakshaPath',
      description: json['description']?.toString() ?? '',
      startTime: json['created_at'] != null
          ? DateTime.tryParse(json['created_at'].toString())
          : null,
      expiresAt: json['expires_at'] != null
          ? DateTime.tryParse(json['expires_at'].toString())
          : null,
      archivedAt: json['archived_at'] != null
          ? DateTime.tryParse(json['archived_at'].toString())
          : null,
    );
  }

  @override
  Future<List<Hazard>> getHazards({
    double? minLat,
    double? minLng,
    double? maxLat,
    double? maxLng,
    String? type,
    bool isOffline = false,
  }) async {
    if (isOffline) {
      final cached = await _cacheService.getCachedHazards();
      return cached?.hazards ?? [];
    }

    try {
      final queryParams = <String, dynamic>{
        'active_only': true,
      };
      if (minLat != null) queryParams['min_lat'] = minLat;
      if (minLng != null) queryParams['min_lng'] = minLng;
      if (maxLat != null) queryParams['max_lat'] = maxLat;
      if (maxLng != null) queryParams['max_lng'] = maxLng;
      if (type != null && type.isNotEmpty) queryParams['type'] = type;

      final res = await _apiClient.get('/hazards', queryParams: queryParams);
      if (res is List) {
        final hazards = res
            .whereType<Map<String, dynamic>>()
            .map(_mapHazardJson)
            .where((h) => h.isActive)
            .toList();

        // Update local persistent cache for offline resilience
        await _cacheService.saveHazards(hazards);
        return hazards;
      }
      return [];
    } catch (_) {
      // Graceful fallback to cached data if backend is unreachable
      final cached = await _cacheService.getCachedHazards();
      return cached?.hazards ?? [];
    }
  }

  @override
  Future<Hazard?> getHazardById(String id) async {
    try {
      final res = await _apiClient.get('/hazards/$id');
      if (res is Map<String, dynamic>) {
        return _mapHazardJson(res);
      }
    } catch (_) {
      final cached = await _cacheService.getCachedHazards();
      if (cached != null) {
        try {
          return cached.hazards.firstWhere((h) => h.id == id);
        } catch (_) {}
      }
    }
    return null;
  }
}

/// Concrete mock repository with automatic local caching and offline retrieval.
class MockHazardRepository implements HazardRepository {
  final LocalCacheService _cacheService;
  List<Hazard> _inMemoryHazards;

  MockHazardRepository({LocalCacheService? cacheService})
      : _cacheService = cacheService ?? LocalCacheService(),
        _inMemoryHazards = List.from(MockData.sampleHazards);

  @override
  Future<List<Hazard>> getHazards({
    double? minLat,
    double? minLng,
    double? maxLat,
    double? maxLng,
    String? type,
    bool isOffline = false,
  }) async {
    if (isOffline) {
      // Offline mode: load strictly from persistent cache
      final cached = await _cacheService.getCachedHazards();
      if (cached == null) {
        return [];
      }
      return cached.hazards;
    }

    // Online mode: use in-memory / backend data and cache it
    final active = _inMemoryHazards.where((h) => h.isActive).toList();
    await _cacheService.saveHazards(active);
    return active;
  }

  @override
  Future<Hazard?> getHazardById(String id) async {
    try {
      return _inMemoryHazards.firstWhere((h) => h.id == id);
    } catch (_) {
      final cached = await _cacheService.getCachedHazards();
      if (cached != null) {
        try {
          return cached.hazards.firstWhere((h) => h.id == id);
        } catch (_) {}
      }
      return null;
    }
  }

  void addHazard(Hazard hazard) {
    _inMemoryHazards.add(hazard);
  }

  void setHazards(List<Hazard> hazards) {
    _inMemoryHazards = List.from(hazards);
  }
}

final hazardRepositoryProvider = Provider<HazardRepository>((ref) {
  final cacheService = ref.watch(localCacheServiceProvider);
  if (AppConfig.useMock) {
    return MockHazardRepository(cacheService: cacheService);
  }
  return ApiHazardRepository(cacheService: cacheService);
});
