"""
End-to-end verification script for Phase 5 Universal Geocoding and Routing.
Tests:
1. Udupi -> Mumbai
2. Bengaluru -> Chennai
3. Delhi -> Jaipur
4. London -> Manchester
5. New York -> Washington, DC
"""
import json
import urllib.request
import urllib.parse
import time
import sys

BASE_URL = "http://127.0.0.1:8001"

TEST_PAIRS = [
    ("Udupi", "Mumbai"),
    ("Bengaluru", "Chennai"),
    ("Delhi", "Jaipur"),
    ("London", "Manchester"),
    ("New York", "Washington, DC"),
]

def geocode(query: str):
    time.sleep(1.2)  # Respect OpenStreetMap Nominatim 1-req/sec rate policy
    url = f"{BASE_URL}/route/geocode?q={urllib.parse.quote(query)}&limit=3"
    req = urllib.request.Request(url, headers={"User-Agent": "RakshaPath-Verifier/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode())
        results = data.get("results", [])
        if not results:
            raise ValueError(f"No geocoding results for query: {query}")
        top = results[0]
        return {
            "name": top.get("display_name", query),
            "lat": float(top["lat"]),
            "lon": float(top["lon"]),
        }

def calculate_route(origin_data, dest_data):
    time.sleep(1.0)
    payload = {
        "origin": {"lat": origin_data["lat"], "lon": origin_data["lon"]},
        "destination": {"lat": dest_data["lat"], "lon": dest_data["lon"]},
        "allow_fallback": True,
    }
    req = urllib.request.Request(
        f"{BASE_URL}/route",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "RakshaPath-Verifier/1.0"},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode())

def main():
    print("=" * 80)
    print("PHASE 5: UNIVERSAL GEOCODING & NAVIGATION VERIFICATION")
    print("=" * 80)

    summary_results = []
    all_passed = True

    for origin_name, dest_name in TEST_PAIRS:
        print(f"\n--- Testing Route: {origin_name} -> {dest_name} ---")
        try:
            # 1. Geocode Origin
            orig = geocode(origin_name)
            print(f"  [+] Origin Geocoded: {orig['name'][:45]}... -> ({orig['lat']:.4f}, {orig['lon']:.4f})")

            # 2. Geocode Destination
            dest = geocode(dest_name)
            print(f"  [+] Dest Geocoded:   {dest['name'][:45]}... -> ({dest['lat']:.4f}, {dest['lon']:.4f})")

            # 3. Calculate Route
            route_resp = calculate_route(orig, dest)
            routes = route_resp.get("routes", [])
            if not routes:
                raise ValueError("Route calculation returned 0 routes.")

            primary = routes[0]
            coords = primary["geometry"]["coordinates"]
            dist_m = primary.get("distance_meters", 0.0)
            dur_s = primary.get("duration_seconds", 0.0)
            dist_km = dist_m / 1000.0
            duration_mins = dur_s / 60.0
            score = primary.get("safety_score", 0.0)
            weather_summary = primary.get("weather_summary") or {}
            weather_timeline = weather_summary.get("timeline", [])
            hazards_along_route = primary.get("hazards", [])
            reasons = primary.get("score_reasons", [])
            steps = primary.get("steps", [])

            print(f"  [+] Routes Returned: {len(routes)} alternatives")
            print(f"  [+] Road Distance:   {dist_km:.1f} km, Duration: {duration_mins:.0f} mins")
            print(f"  [+] Road Geometry:   {len(coords)} coordinate vertices")
            print(f"  [+] Safety Score:    {score:.1f}/10 (estimate)")
            print(f"  [+] Weather Points:  {len(weather_timeline)} along route")
            print(f"  [+] Corridor Hazards:{len(hazards_along_route)}")
            print(f"  [+] Navigation Steps:{len(steps)}")
            if reasons:
                print(f"  [+] Score Factors:   {'; '.join(reasons[:2])}")

            # Validations
            assert len(coords) >= 2, "Geometry must have at least 2 coordinate pairs"
            assert dist_km > 0, "Distance must be greater than 0 km"
            assert duration_mins > 0, "Duration must be greater than 0 mins"
            assert 0.0 <= score <= 10.0, "Safety score must be between 0.0 and 10.0"

            summary_results.append({
                "pair": f"{origin_name} -> {dest_name}",
                "origin_coords": f"({orig['lat']:.4f}, {orig['lon']:.4f})",
                "dest_coords": f"({dest['lat']:.4f}, {dest['lon']:.4f})",
                "distance_km": dist_km,
                "duration_mins": duration_mins,
                "alternatives": len(routes),
                "geometry_points": len(coords),
                "weather_points": len(weather_timeline),
                "hazards_count": len(hazards_along_route),
                "navigation_steps": len(steps),
                "safety_score": score,
                "status": "PASS",
            })
        except Exception as e:
            print(f"  [-] FAILED: {e}")
            all_passed = False
            summary_results.append({
                "pair": f"{origin_name} -> {dest_name}",
                "status": f"FAIL: {e}",
            })

    print("\n" + "=" * 80)
    print("SUMMARY RESULTS TABLE")
    print("=" * 80)
    print(f"{'Route Pair':<28} | {'Distance':<10} | {'Duration':<10} | {'Vertices':<9} | {'Weather':<8} | {'Score':<6} | {'Status'}")
    print("-" * 85)
    for r in summary_results:
        if r["status"] == "PASS":
            print(f"{r['pair']:<28} | {r['distance_km']:>8.1f}km | {r['duration_mins']:>7.0f}min | {r['geometry_points']:>9} | {r['weather_points']:>8} | {r['safety_score']:>6.1f} | PASS")
        else:
            print(f"{r['pair']:<28} | {r['status']}")

    if all_passed:
        print("\nAll 5 universal location routing tests PASSED successfully!")
        sys.exit(0)
    else:
        print("\nOne or more routing tests failed.")
        sys.exit(1)

if __name__ == "__main__":
    main()
