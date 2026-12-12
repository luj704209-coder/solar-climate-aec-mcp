import { describe, expect, it } from "vitest";
import {
  calculatePsychrometrics,
  calculateSolarPosition,
  sizeShadingOverhang
} from "../src/physics.js";
import { analyzeClimateOpenMeteo, buildOpenMeteoUrl } from "../src/openMeteo.js";

describe("NOAA solar geometry", () => {
  it("matches Syracuse NY summer vs winter solstice solar noon altitude", () => {
    // Solar noon in Syracuse (~ -76.15 deg lon) is ~17:05 UTC.
    const summer = calculateSolarPosition({
      latitude: 43.0481,
      longitude: -76.1474,
      isoTimestamp: "2026-06-21T17:06:00Z",
      surfaceTiltDeg: 90,
      surfaceAzimuthDeg: 180
    });
    const winter = calculateSolarPosition({
      latitude: 43.0481,
      longitude: -76.1474,
      isoTimestamp: "2026-12-21T17:03:00Z",
      surfaceTiltDeg: 90,
      surfaceAzimuthDeg: 180
    });
    // Expected: 90 - 43.05 + 23.44 = ~70.39 deg summer; 90 - 43.05 - 23.44 = ~23.51 deg winter.
    expect(summer.altitudeDeg).toBeGreaterThan(69.5);
    expect(summer.altitudeDeg).toBeLessThan(71.0);
    expect(winter.altitudeDeg).toBeGreaterThan(23.0);
    expect(winter.altitudeDeg).toBeLessThan(24.0);
    expect(summer.azimuthDeg).toBeGreaterThan(170);
    expect(summer.azimuthDeg).toBeLessThan(190);
    expect(summer.surface?.sunInFrontOfSurface).toBe(true);
    expect(summer.surface?.profileAngleDeg).toBeGreaterThan(69.5);
  });

  it("reports night correctly", () => {
    const night = calculateSolarPosition({
      latitude: 40.4168,
      longitude: -3.7038,
      isoTimestamp: "2026-03-21T02:00:00Z"
    });
    expect(night.isDaylight).toBe(false);
    expect(night.altitudeDeg).toBeLessThan(-10);
  });
});

describe("ASHRAE psychrometrics", () => {
  it("matches sea-level standard chart at 20C and 50% RH", () => {
    const res = calculatePsychrometrics({
      dryBulbC: 20,
      relativeHumidityPct: 50,
      elevationM: 0
    });
    expect(res.barometricPressureKpa).toBeCloseTo(101.325, 2);
    expect(res.saturationVaporPressureKpa).toBeCloseTo(2.339, 2);
    expect(res.dewPointC).toBeCloseTo(9.26, 1);
    expect(res.wetBulbC).toBeCloseTo(13.78, 1);
    expect(res.humidityRatioKgPerKg).toBeCloseTo(0.00726, 4);
    expect(res.enthalpyKjPerKg).toBeCloseTo(38.5, 0);
  });

  it("reduces barometric pressure at high altitude", () => {
    const denver = calculatePsychrometrics({
      dryBulbC: 25,
      relativeHumidityPct: 40,
      elevationM: 1609
    });
    expect(denver.barometricPressureKpa).toBeLessThan(85);
    expect(denver.airDensityKgPerM3).toBeLessThan(1.05);
  });
});

describe("Architectural shading overhang sizing", () => {
  it("sizes south-facing overhang cleanly in Syracuse", () => {
    const overhang = sizeShadingOverhang({
      latitude: 43.0481,
      longitude: -76.1474,
      windowHeightM: 1.8,
      headGapM: 0.25,
      facadeAzimuthDeg: 180
    });
    expect(overhang.summerSolsticeNoonProfileDeg).toBeGreaterThan(69);
    expect(overhang.winterSolsticeNoonProfileDeg).toBeLessThan(24);
    expect(overhang.recommendedOverhangDepthM).toBeGreaterThan(0.5);
    expect(overhang.recommendedOverhangDepthM).toBeLessThan(0.9);
    expect(overhang.winterNoonSunlitFraction).toBeGreaterThan(0.95);
  });
});

describe("Open-Meteo climate integration", () => {
  it("routes historical vs forecast endpoints accurately", () => {
    const hist = buildOpenMeteoUrl(
      { latitude: 40.4168, longitude: -3.7038, startDate: "2026-07-01", endDate: "2026-07-07" },
      "2026-12-10"
    );
    expect(hist.sourceApi).toBe("archive");
    expect(hist.url).toContain("archive-api.open-meteo.com");

    const fc = buildOpenMeteoUrl(
      { latitude: 40.4168, longitude: -3.7038, startDate: "2026-12-10", endDate: "2026-12-15" },
      "2026-12-10"
    );
    expect(fc.sourceApi).toBe("forecast");
    expect(fc.url).toContain("api.open-meteo.com/v1/forecast");
  });

  it("computes HDD, CDD, and solar totals from Open-Meteo JSON", async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          latitude: 43.05,
          longitude: -76.15,
          elevation: 117,
          timezone: "UTC",
          daily: {
            time: ["2026-01-10", "2026-01-11"],
            temperature_2m_max: [2.0, 22.0],
            temperature_2m_min: [-4.0, 18.0],
            temperature_2m_mean: [-1.7, 20.3],
            shortwave_radiation_sum: [5.4, 18.0],
            precipitation_sum: [3.2, 0.0],
            wind_speed_10m_max: [24.5, 12.1]
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const out = await analyzeClimateOpenMeteo(
      {
        latitude: 43.0481,
        longitude: -76.1474,
        startDate: "2026-01-10",
        endDate: "2026-01-11"
      },
      mockFetch as typeof fetch
    );
    expect(out.elevationM).toBe(117);
    expect(out.heatingDegreeDays).toBeCloseTo(20.0, 1);
    expect(out.coolingDegreeDays).toBeCloseTo(2.0, 1);
    expect(out.totalSolarRadiationMjM2).toBeCloseTo(23.4, 1);
    expect(out.peakSolarDay?.date).toBe("2026-01-11");
  });
});
