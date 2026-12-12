/**
 * Deterministic solar geometry (NOAA Solar Equations), ASHRAE moist-air
 * psychrometrics, and architectural overhang shading math.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface SolarPositionInput {
  latitude: number;
  longitude: number;
  isoTimestamp: string;
  surfaceTiltDeg?: number;
  surfaceAzimuthDeg?: number;
}

export interface SolarPositionResult {
  latitude: number;
  longitude: number;
  isoTimestamp: string;
  julianDay: number;
  declinationDeg: number;
  equationOfTimeMin: number;
  altitudeDeg: number;
  zenithDeg: number;
  azimuthDeg: number;
  isDaylight: boolean;
  surface?: {
    tiltDeg: number;
    azimuthDeg: number;
    angleOfIncidenceDeg: number;
    cosineLossFactor: number;
    sunInFrontOfSurface: boolean;
    profileAngleDeg: number | null;
  };
}

export function roundTo(value: number, decimals = 4): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export function toJulianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

export function calculateSolarPosition(input: SolarPositionInput): SolarPositionResult {
  const { latitude, longitude, isoTimestamp, surfaceTiltDeg, surfaceAzimuthDeg } = input;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error("latitude must be between -90 and 90 degrees.");
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error("longitude must be between -180 and 180 degrees.");
  }
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid isoTimestamp: '${isoTimestamp}'.`);
  }

  const jd = toJulianDay(date);
  const t = (jd - 2451545.0) / 36525.0;

  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const geomMeanLong = l0 < 0 ? l0 + 360 : l0;
  const geomMeanAnom = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccent = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);

  const mRad = geomMeanAnom * DEG2RAD;
  const sunEqCtr =
    Math.sin(mRad) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * mRad) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * mRad) * 0.000289;

  const sunTrueLong = geomMeanLong + sunEqCtr;
  const omega = 125.04 - 1934.136 * t;
  const sunAppLong = sunTrueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD);

  const meanObliq =
    23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * DEG2RAD);

  const sinDecl = Math.sin(obliqCorr * DEG2RAD) * Math.sin(sunAppLong * DEG2RAD);
  const declRad = Math.asin(Math.max(-1, Math.min(1, sinDecl)));
  const declDeg = declRad * RAD2DEG;

  const varY = Math.tan((obliqCorr / 2) * DEG2RAD) ** 2;
  const l0Rad = geomMeanLong * DEG2RAD;
  const eqOfTime =
    4 *
    RAD2DEG *
    (varY * Math.sin(2 * l0Rad) -
      2 * eccent * Math.sin(mRad) +
      4 * eccent * varY * Math.sin(mRad) * Math.cos(2 * l0Rad) -
      0.5 * varY * varY * Math.sin(4 * l0Rad) -
      1.25 * eccent * eccent * Math.sin(2 * mRad));

  const utcMinutes =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60 +
    date.getUTCMilliseconds() / 60000;
  const trueSolarTime = ((utcMinutes + eqOfTime + 4 * longitude) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTime / 4 < 0 ? trueSolarTime / 4 + 180 : trueSolarTime / 4 - 180;
  const haRad = hourAngleDeg * DEG2RAD;
  const latRad = latitude * DEG2RAD;

  const cosZenith = Math.max(
    -1,
    Math.min(1, Math.sin(latRad) * Math.sin(declRad) + Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad))
  );
  const zenithDeg = Math.acos(cosZenith) * RAD2DEG;
  const altitudeDeg = 90 - zenithDeg;

  const denom = Math.cos(latRad) * Math.sin(zenithDeg * DEG2RAD);
  let azimuthDeg = 180;
  if (Math.abs(denom) > 1e-9) {
    const cosAz = Math.max(
      -1,
      Math.min(1, (Math.sin(latRad) * cosZenith - Math.sin(declRad)) / denom)
    );
    const baseAz = Math.acos(cosAz) * RAD2DEG;
    azimuthDeg = hourAngleDeg > 0 ? (baseAz + 180) % 360 : (540 - baseAz) % 360;
  }

  const out: SolarPositionResult = {
    latitude: roundTo(latitude, 5),
    longitude: roundTo(longitude, 5),
    isoTimestamp: date.toISOString(),
    julianDay: roundTo(jd, 6),
    declinationDeg: roundTo(declDeg, 4),
    equationOfTimeMin: roundTo(eqOfTime, 4),
    altitudeDeg: roundTo(altitudeDeg, 4),
    zenithDeg: roundTo(zenithDeg, 4),
    azimuthDeg: roundTo(azimuthDeg, 4),
    isDaylight: altitudeDeg > -0.833
  };

  if (surfaceTiltDeg !== undefined && surfaceAzimuthDeg !== undefined) {
    if (surfaceTiltDeg < 0 || surfaceTiltDeg > 180) {
      throw new Error("surfaceTiltDeg must be between 0 and 180.");
    }
    const tiltRad = surfaceTiltDeg * DEG2RAD;
    const altRad = altitudeDeg * DEG2RAD;
    const relAzRad = (azimuthDeg - surfaceAzimuthDeg) * DEG2RAD;
    const cosInc = Math.max(
      -1,
      Math.min(1, Math.sin(altRad) * Math.cos(tiltRad) + Math.cos(altRad) * Math.sin(tiltRad) * Math.cos(relAzRad))
    );
    const angleOfIncidenceDeg = Math.acos(cosInc) * RAD2DEG;
    const cosRelAz = Math.cos(relAzRad);
    const sunInFront = altitudeDeg > 0 && cosRelAz > 1e-4;
    const profileAngleDeg = sunInFront
      ? Math.atan(Math.tan(altRad) / cosRelAz) * RAD2DEG
      : null;

    out.surface = {
      tiltDeg: roundTo(surfaceTiltDeg, 2),
      azimuthDeg: roundTo(((surfaceAzimuthDeg % 360) + 360) % 360, 2),
      angleOfIncidenceDeg: roundTo(angleOfIncidenceDeg, 4),
      cosineLossFactor: roundTo(Math.max(0, cosInc), 4),
      sunInFrontOfSurface: sunInFront,
      profileAngleDeg: profileAngleDeg === null ? null : roundTo(profileAngleDeg, 4)
    };
  }

  return out;
}

export interface PsychrometricInput {
  dryBulbC: number;
  relativeHumidityPct: number;
  elevationM?: number;
}

export interface PsychrometricResult {
  dryBulbC: number;
  relativeHumidityPct: number;
  elevationM: number;
  barometricPressureKpa: number;
  saturationVaporPressureKpa: number;
  partialVaporPressureKpa: number;
  humidityRatioKgPerKg: number;
  dewPointC: number;
  wetBulbC: number;
  enthalpyKjPerKg: number;
  specificVolumeM3PerKg: number;
  airDensityKgPerM3: number;
  comfortAssessment: string;
}

/**
 * ASHRAE Hyland-Wexler saturation vapor pressure (kPa) for temperature in C.
 */
export function saturationVaporPressureKpa(tempC: number): number {
  const T = tempC + 273.15;
  let lnPwsPa: number;
  if (tempC < 0) {
    lnPwsPa =
      -5674.5359 / T +
      6.3925247 -
      9.677843e-3 * T +
      6.2215701e-7 * T * T +
      2.0747825e-9 * T * T * T -
      9.484024e-13 * T * T * T * T +
      4.1635019 * Math.log(T);
  } else {
    lnPwsPa =
      -5800.2206 / T +
      1.3914993 -
      0.048640239 * T +
      4.1764768e-5 * T * T -
      1.4452093e-8 * T * T * T +
      6.5459673 * Math.log(T);
  }
  return Math.exp(lnPwsPa) / 1000.0;
}

function humidityRatioFromPv(pvKpa: number, pressureKpa: number): number {
  const denom = Math.max(1e-6, pressureKpa - pvKpa);
  return 0.621945 * (pvKpa / denom);
}

export function calculatePsychrometrics(input: PsychrometricInput): PsychrometricResult {
  const { dryBulbC, relativeHumidityPct, elevationM = 0 } = input;
  if (!Number.isFinite(dryBulbC) || dryBulbC < -50 || dryBulbC > 70) {
    throw new Error("dryBulbC must be between -50 and 70 C.");
  }
  if (!Number.isFinite(relativeHumidityPct) || relativeHumidityPct < 0 || relativeHumidityPct > 100) {
    throw new Error("relativeHumidityPct must be between 0 and 100.");
  }
  if (!Number.isFinite(elevationM) || elevationM < -500 || elevationM > 9000) {
    throw new Error("elevationM must be between -500 and 9000 meters.");
  }

  const pressureKpa = 101.325 * (1 - 2.25577e-5 * elevationM) ** 5.2559;
  const pwsKpa = saturationVaporPressureKpa(dryBulbC);
  const rh = relativeHumidityPct / 100.0;
  const pwKpa = Math.min(pressureKpa * 0.99, rh * pwsKpa);
  const w = humidityRatioFromPv(pwKpa, pressureKpa);

  // Dew point via bisection on saturation curve for exact ASHRAE inverse.
  let dewPointC = dryBulbC;
  if (pwKpa > 1e-6) {
    let lo = -60;
    let hi = dryBulbC;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (saturationVaporPressureKpa(mid) < pwKpa) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    dewPointC = (lo + hi) / 2;
  } else {
    dewPointC = -60;
  }

  // Exact ASHRAE wet-bulb energy balance solved via bisection between dewPoint and dryBulb.
  let loWb = dewPointC;
  let hiWb = dryBulbC;
  for (let i = 0; i < 60; i++) {
    const twb = (loWb + hiWb) / 2;
    const pwsWb = saturationVaporPressureKpa(twb);
    const wsWb = humidityRatioFromPv(pwsWb, pressureKpa);
    const wCalc =
      twb >= 0
        ? ((2501 - 2.326 * twb) * wsWb - 1.006 * (dryBulbC - twb)) /
          (2501 + 1.86 * dryBulbC - 4.186 * twb)
        : ((2830 - 0.24 * twb) * wsWb - 1.006 * (dryBulbC - twb)) /
          (2830 + 1.86 * dryBulbC - 2.1 * twb);
    if (wCalc < w) {
      loWb = twb;
    } else {
      hiWb = twb;
    }
  }
  const wetBulbC = (loWb + hiWb) / 2;

  const enthalpyKjPerKg = 1.006 * dryBulbC + w * (2501 + 1.86 * dryBulbC);
  const tempK = dryBulbC + 273.15;
  const specificVolumeM3PerKg = (0.287042 * tempK * (1 + 1.607858 * w)) / pressureKpa;
  const airDensityKgPerM3 = (1 + w) / specificVolumeM3PerKg;

  let comfortAssessment = "Outside standard indoor thermal comfort envelope.";
  if (dryBulbC >= 20 && dryBulbC <= 26 && relativeHumidityPct >= 30 && relativeHumidityPct <= 60) {
    comfortAssessment = "Inside standard ASHRAE indoor comfort zone (20-26 C, 30-60% RH).";
  } else if (dryBulbC >= 18 && dryBulbC <= 28 && relativeHumidityPct >= 20 && relativeHumidityPct <= 70) {
    comfortAssessment = "Marginal indoor comfort zone; minor heating/cooling or dehumidification helpful.";
  }

  return {
    dryBulbC: roundTo(dryBulbC, 2),
    relativeHumidityPct: roundTo(relativeHumidityPct, 2),
    elevationM: roundTo(elevationM, 1),
    barometricPressureKpa: roundTo(pressureKpa, 3),
    saturationVaporPressureKpa: roundTo(pwsKpa, 4),
    partialVaporPressureKpa: roundTo(pwKpa, 4),
    humidityRatioKgPerKg: roundTo(w, 6),
    dewPointC: roundTo(dewPointC, 2),
    wetBulbC: roundTo(wetBulbC, 2),
    enthalpyKjPerKg: roundTo(enthalpyKjPerKg, 3),
    specificVolumeM3PerKg: roundTo(specificVolumeM3PerKg, 4),
    airDensityKgPerM3: roundTo(airDensityKgPerM3, 4),
    comfortAssessment
  };
}

export interface ShadingOverhangInput {
  latitude: number;
  longitude?: number;
  windowHeightM: number;
  headGapM?: number;
  facadeAzimuthDeg?: number;
  year?: number;
}

export interface ShadingOverhangResult {
  latitude: number;
  facadeAzimuthDeg: number;
  windowHeightM: number;
  headGapM: number;
  summerSolsticeNoonProfileDeg: number | null;
  winterSolsticeNoonProfileDeg: number | null;
  fullSummerShadeDepthM: number | null;
  maxWinterAdmitDepthM: number | null;
  recommendedOverhangDepthM: number | null;
  summerNoonShadedFraction: number;
  winterNoonSunlitFraction: number;
  notes: string;
}

function solarNoonUtc(latitude: number, longitude: number, year: number, month: number, day: number): SolarPositionResult {
  const approxUtcHour = 12 - longitude / 15;
  const baseMs = Date.UTC(year, month - 1, day, 0, 0, 0) + approxUtcHour * 3600000;
  const first = calculateSolarPosition({
    latitude,
    longitude,
    isoTimestamp: new Date(baseMs).toISOString()
  });
  const refinedMs = baseMs - first.equationOfTimeMin * 60000;
  return {
    ...first,
    ...calculateSolarPosition({
      latitude,
      longitude,
      isoTimestamp: new Date(refinedMs).toISOString()
    })
  };
}

export function sizeShadingOverhang(input: ShadingOverhangInput): ShadingOverhangResult {
  const {
    latitude,
    longitude = 0,
    windowHeightM,
    headGapM = 0.2,
    facadeAzimuthDeg = latitude >= 0 ? 180 : 0,
    year = 2026
  } = input;

  if (!Number.isFinite(windowHeightM) || windowHeightM <= 0 || windowHeightM > 20) {
    throw new Error("windowHeightM must be > 0 and <= 20 meters.");
  }
  if (!Number.isFinite(headGapM) || headGapM < 0 || headGapM > 5) {
    throw new Error("headGapM must be >= 0 and <= 5 meters.");
  }

  const juneNoon = solarNoonUtc(latitude, longitude, year, 6, 21);
  const decNoon = solarNoonUtc(latitude, longitude, year, 12, 21);
  const juneEval = calculateSolarPosition({
    latitude,
    longitude,
    isoTimestamp: juneNoon.isoTimestamp,
    surfaceTiltDeg: 90,
    surfaceAzimuthDeg: facadeAzimuthDeg
  });
  const decEval = calculateSolarPosition({
    latitude,
    longitude,
    isoTimestamp: decNoon.isoTimestamp,
    surfaceTiltDeg: 90,
    surfaceAzimuthDeg: facadeAzimuthDeg
  });

  // Summer vs winter flips in the Southern Hemisphere.
  const summerEval = latitude >= 0 ? juneEval : decEval;
  const winterEval = latitude >= 0 ? decEval : juneEval;

  const summerProf = summerEval.surface?.profileAngleDeg ?? null;
  const winterProf = winterEval.surface?.profileAngleDeg ?? null;

  const fullSummerShadeDepthM =
    summerProf !== null && summerProf > 1
      ? (windowHeightM + headGapM) / Math.tan(summerProf * DEG2RAD)
      : null;

  const maxWinterAdmitDepthM =
    winterProf !== null && winterProf > 1
      ? headGapM / Math.tan(winterProf * DEG2RAD)
      : null;

  let recommended: number | null = null;
  let notes = "Fixed horizontal overhang effective for sun-facing facade.";
  if (fullSummerShadeDepthM === null) {
    notes = "Sun is behind or grazed relative to this facade at summer solar noon; vertical fins are more effective than a horizontal overhang.";
  } else if (maxWinterAdmitDepthM === null || headGapM === 0) {
    recommended = fullSummerShadeDepthM;
  } else {
    recommended = Math.min(fullSummerShadeDepthM, Math.max(0.1, maxWinterAdmitDepthM));
    if (fullSummerShadeDepthM > maxWinterAdmitDepthM) {
      notes = "Full summer shading requires deeper projection than zero-penalty winter admission; recommended depth balances winter passive gain.";
    }
  }

  const depth = recommended ?? 0;
  const summerShadowHeight =
    summerProf !== null && summerProf > 0 ? Math.max(0, depth * Math.tan(summerProf * DEG2RAD) - headGapM) : 0;
  const winterShadowHeight =
    winterProf !== null && winterProf > 0 ? Math.max(0, depth * Math.tan(winterProf * DEG2RAD) - headGapM) : 0;

  const summerNoonShadedFraction = Math.max(0, Math.min(1, summerShadowHeight / windowHeightM));
  const winterNoonSunlitFraction = Math.max(0, Math.min(1, 1 - winterShadowHeight / windowHeightM));

  return {
    latitude: roundTo(latitude, 4),
    facadeAzimuthDeg: roundTo(((facadeAzimuthDeg % 360) + 360) % 360, 2),
    windowHeightM: roundTo(windowHeightM, 3),
    headGapM: roundTo(headGapM, 3),
    summerSolsticeNoonProfileDeg: summerProf,
    winterSolsticeNoonProfileDeg: winterProf,
    fullSummerShadeDepthM: fullSummerShadeDepthM === null ? null : roundTo(fullSummerShadeDepthM, 3),
    maxWinterAdmitDepthM: maxWinterAdmitDepthM === null ? null : roundTo(maxWinterAdmitDepthM, 3),
    recommendedOverhangDepthM: recommended === null ? null : roundTo(recommended, 3),
    summerNoonShadedFraction: roundTo(summerNoonShadedFraction, 3),
    winterNoonSunlitFraction: roundTo(winterNoonSunlitFraction, 3),
    notes
  };
}
