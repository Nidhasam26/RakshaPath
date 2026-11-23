import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config.dart';
import '../../models/hazard.dart';
import '../../models/route_info.dart';
import '../mock_data.dart';
import '../services/api_client.dart';

/// Abstract trip and routing repository interface.
/// Covers PRD: B1 (Draw route), B5 (Alternate road), B6 (Safety score), C1, C2 (Trip tracking)
abstract class TripRepository {
  Future<RouteInfo> getRoute({
    required double startLat,
    required double startLng,
    required double destLat,
    required double destLng,
    bool calculateAlternate = true,
  });

  Future<String> startTrip({
    required String userId,
    required String routeId,
    required String pushToken,
    required double originLat,
    required double originLng,
    required double destLat,
    required double destLng,
  });

  Future<void> updateTripLocation({
    required String tripId,
    required double lat,
    required double lng,
    double? speedMps,
  });

  Future<void> endTrip(String tripId);
}

/// Real API trip repository connected to FastAPI backend endpoints.
class ApiTripRepository implements TripRepository {
  final ApiClient _apiClient;

  ApiTripRepository({ApiClient? apiClient})
      : _apiClient = apiClient ?? ApiClient();

  @override
  Future<RouteInfo> getRoute({
    required double startLat,
    required double startLng,
    required double destLat,
    required double destLng,
    bool calculateAlternate = true,
  }) async {
    final res = await _apiClient.post(
      '/route',
      body: {
        'origin': {'lat': startLat, 'lng': startLng, 'name': 'Current Location'},
        'destination': {'lat': destLat, 'lng': destLng, 'name': 'Destination'},
        'alternatives': calculateAlternate,
      },
    );

    if (res is Map && res['routes'] is List && (res['routes'] as List).isNotEmpty) {
      final routesList = res['routes'] as List;
      final primary = routesList[0] as Map<String, dynamic>;

      // Map primary route geometry [lng, lat] -> [lat, lng]
      List<List<double>> primaryCoords = [];
      if (primary['geometry'] is Map && primary['geometry']['coordinates'] is List) {
        primaryCoords = (primary['geometry']['coordinates'] as List).map((pt) {
          final p = pt as List;
          return [(p[1] as num).toDouble(), (p[0] as num).toDouble()];
        }).toList();
      }

      // Map alternate route geometry if available
      List<List<double>>? alternateCoords;
      if (routesList.length > 1) {
        final alt = routesList[1] as Map<String, dynamic>;
        if (alt['geometry'] is Map && alt['geometry']['coordinates'] is List) {
          alternateCoords = (alt['geometry']['coordinates'] as List).map((pt) {
            final p = pt as List;
            return [(p[1] as num).toDouble(), (p[0] as num).toDouble()];
          }).toList();
        }
      }

      final distMeters = (primary['distance_meters'] as num?)?.toDouble() ?? 5000.0;
      final durSeconds = (primary['duration_seconds'] as num?)?.toDouble() ?? 600.0;
      final safetyScore = (primary['safety_score'] as num?)?.toDouble() ?? 7.5;

      final breakdown = <String, double>{};
      if (primary['score_factors'] is List) {
        for (var f in primary['score_factors']) {
          breakdown[f.toString()] = 1.0;
        }
      }

      // Map hazards along route
      final hazardsList = <Hazard>[];
      if (primary['hazards_along_route'] is List) {
        for (var h in primary['hazards_along_route']) {
          if (h is Map) {
            double hLat = 0.0;
            double hLng = 0.0;
            if (h['geometry'] is Map && h['geometry']['coordinates'] is List) {
              final c = h['geometry']['coordinates'] as List;
              hLng = (c[0] as num).toDouble();
              hLat = (c[1] as num).toDouble();
            }
            hazardsList.add(
              Hazard(
                id: h['id']?.toString() ?? '',
                type: h['type']?.toString() ?? 'hazard',
                lat: hLat,
                lng: hLng,
                severity: (h['severity'] as num?)?.toInt() ?? 1,
                confidence: (h['confidence'] as num?)?.toDouble() ?? 1.0,
                source: h['source']?.toString() ?? 'Backend',
                description: h['description']?.toString() ?? '',
              ),
            );
          }
        }
      }

      return RouteInfo(
        routeId: primary['id']?.toString() ?? 'route_1',
        originName: 'Current Location',
        destinationName: 'Destination',
        distanceKm: (distMeters / 1000.0),
        durationMinutes: (durSeconds / 60.0).round(),
        safetyScore: safetyScore,
        scoreBreakdown: breakdown.isEmpty ? {'Base Safety': safetyScore} : breakdown,
        primaryCoordinates: primaryCoords,
        alternateCoordinates: alternateCoords,
        hazardsOnRoute: hazardsList,
      );
    }

    return MockData.sampleRoute;
  }

  @override
  Future<String> startTrip({
    required String userId,
    required String routeId,
    required String pushToken,
    required double originLat,
    required double originLng,
    required double destLat,
    required double destLng,
  }) async {
    final route = await getRoute(
      startLat: originLat,
      startLng: originLng,
      destLat: destLat,
      destLng: destLng,
    );

    // Convert primary coordinates to GeoJSON LineString [lng, lat]
    final geojsonCoords = route.primaryCoordinates
        .map((coord) => [coord[1], coord[0]])
        .toList();

    final res = await _apiClient.post(
      '/trips',
      body: {
        'route': {
          'type': 'LineString',
          'coordinates': geojsonCoords,
        },
        'destination': {
          'lat': destLat,
          'lng': destLng,
          'name': route.destinationName,
        },
        'origin_lat': originLat,
        'origin_lng': originLng,
      },
    );

    if (res is Map && res['id'] != null) {
      return res['id'].toString();
    }
    return 'trip_${DateTime.now().millisecondsSinceEpoch}';
  }

  @override
  Future<void> updateTripLocation({
    required String tripId,
    required double lat,
    required double lng,
    double? speedMps,
  }) async {
    await _apiClient.post(
      '/trips/$tripId/locations',
      body: {
        'lat': lat,
        'lng': lng,
        'speed_mps': speedMps,
        'recorded_at': DateTime.now().toUtc().toIso8601String(),
      },
    );
  }

  @override
  Future<void> endTrip(String tripId) async {
    await _apiClient.post('/trips/$tripId/end');
  }
}

/// Mock trip repository for offline scenarios and test stability.
class MockTripRepository implements TripRepository {
  @override
  Future<RouteInfo> getRoute({
    required double startLat,
    required double startLng,
    required double destLat,
    required double destLng,
    bool calculateAlternate = true,
  }) async {
    return MockData.sampleRoute;
  }

  @override
  Future<String> startTrip({
    required String userId,
    required String routeId,
    required String pushToken,
    required double originLat,
    required double originLng,
    required double destLat,
    required double destLng,
  }) async {
    return 'mock_trip_${DateTime.now().millisecondsSinceEpoch}';
  }

  @override
  Future<void> updateTripLocation({
    required String tripId,
    required double lat,
    required double lng,
    double? speedMps,
  }) async {}

  @override
  Future<void> endTrip(String tripId) async {}
}

final tripRepositoryProvider = Provider<TripRepository>((ref) {
  if (AppConfig.useMock) {
    return MockTripRepository();
  }
  return ApiTripRepository();
});
