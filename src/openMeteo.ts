import { roundTo } from "./physics.js";

export interface OpenMeteoQueryInput {
  latitude: number;
  longitude: number;
  startDate: string;
  endDate: string;
  heatingBaseC?: number;
  coolingBaseC?: number;
  timezone?: string;
}

export interface OpenMeteoSummaryResult {
  sourceApi: "archive" | "forecast";
  latitude: number;
  longitude: number;
  elevationM: number | null;
  timezone: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  heatingBaseC: number;
  coolingBaseC: number;
  meanTempC: number | null;
  minTempC: number | null;
  maxTempC: number | null;
  heatingDegreeDays: number;
  coolingDegreeDays: number;
  totalSolarRadiationMjM2: number;
  totalSolarRadiationKwhM2: number;
  totalPrecipitationMm: number;
  maxWindSpeedKmh: number | null;
  peakSolarDay: { date: string; mjM2: number } | null;
  sampleDaily: Array<{
    date: string;
    tMeanC: number | null;
    tMinC: number | null;
    tMaxC: number | null;
    solarMjM2: number | null;
    precipMm: number | null;
  }>;
}

export function buildOpenMeteoUrl(input: OpenMeteoQueryInput, todayIso?: string): {
  url: string;
  sourceApi: "archive" | "forecast";
} {
  const { latitude, longitude, startDate, endDate, timezone = "UTC" } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new Error("startDate and endDate must be formatted as YYYY-MM-DD.");
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    throw new Error("Invalid date range: endDate must be on or after startDate.");
  }
  const spanDays = Math.round((endMs - startMs) / 86400000) + 1;
  if (spanDays > 366) {
    throw new Error("Date range cannot exceed 366 days per request.");
  }

  const refToday = todayIso || new Date().toISOString().slice(0, 10);
  const cutoffMs = Date.parse(`${refToday}T00:00:00Z`) - 3 * 86400000;
  const sourceApi: "archive" | "forecast" = endMs <= cutoffMs ? "archive" : "forecast";
  const baseUrl =
    sourceApi === "archive"
      ? "https://archive-api.open-meteo.com/v1/archive"
      : "https://api.open-meteo.com/v1/forecast";

  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    start_date: startDate,
    end_date: endDate,
    daily: "temperature_2m_max,temperature_2m_min,temperature_2m_mean,shortwave_radiation_sum,precipitation_sum,wind_speed_10m_max",
    timezone
  });

  return { url: `${baseUrl}?${params.toString()}`, sourceApi };
}

export async function analyzeClimateOpenMeteo(
  input: OpenMeteoQueryInput,
  fetchImpl: typeof fetch = fetch
): Promise<OpenMeteoSummaryResult> {
  const {
    latitude,
    longitude,
    startDate,
    endDate,
    heatingBaseC = 18.3,
    coolingBaseC = 18.3,
    timezone = "UTC"
  } = input;

  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error("latitude must be between -90 and 90.");
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error("longitude must be between -180 and 180.");
  }

  const { url, sourceApi } = buildOpenMeteoUrl(input);
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": "solar-climate-aec-mcp/1.0" },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Open-Meteo HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    latitude?: number;
    longitude?: number;
    elevation?: number;
    timezone?: string;
    daily?: {
      time?: string[];
      temperature_2m_max?: Array<number | null>;
      temperature_2m_min?: Array<number | null>;
      temperature_2m_mean?: Array<number | null>;
      shortwave_radiation_sum?: Array<number | null>;
      precipitation_sum?: Array<number | null>;
      wind_speed_10m_max?: Array<number | null>;
    };
  };

  const daily = data.daily || {};
  const dates = daily.time || [];
  const tMaxArr = daily.temperature_2m_max || [];
  const tMinArr = daily.temperature_2m_min || [];
  const tMeanArr = daily.temperature_2m_mean || [];
  const radArr = daily.shortwave_radiation_sum || [];
  const precipArr = daily.precipitation_sum || [];
  const windArr = daily.wind_speed_10m_max || [];

  let sumMean = 0;
  let countMean = 0;
  let minTemp: number | null = null;
  let maxTemp: number | null = null;
  let hdd = 0;
  let cdd = 0;
  let totalRadMj = 0;
  let totalPrecip = 0;
  let maxWind: number | null = null;
  let peakSolar: { date: string; mjM2: number } | null = null;

  const sampleDaily: OpenMeteoSummaryResult["sampleDaily"] = [];

  for (let i = 0; i < dates.length; i++) {
    const tMean = tMeanArr[i] ?? (tMaxArr[i] != null && tMinArr[i] != null ? (tMaxArr[i]! + tMinArr[i]!) / 2 : null);
    const tMin = tMinArr[i] ?? null;
    const tMax = tMaxArr[i] ?? null;
    const rad = radArr[i] ?? null;
    const precip = precipArr[i] ?? null;
    const wind = windArr[i] ?? null;

    if (tMean !== null) {
      sumMean += tMean;
      countMean += 1;
      if (tMean < heatingBaseC) hdd += heatingBaseC - tMean;
      if (tMean > coolingBaseC) cdd += tMean - coolingBaseC;
    }
    if (tMin !== null && (minTemp === null || tMin < minTemp)) minTemp = tMin;
    if (tMax !== null && (maxTemp === null || tMax > maxTemp)) maxTemp = tMax;
    if (rad !== null) {
      totalRadMj += rad;
      if (peakSolar === null || rad > peakSolar.mjM2) {
        peakSolar = { date: dates[i], mjM2: roundTo(rad, 2) };
      }
    }
    if (precip !== null) totalPrecip += precip;
    if (wind !== null && (maxWind === null || wind > maxWind)) maxWind = wind;

    if (sampleDaily.length < 10) {
      sampleDaily.push({
        date: dates[i],
        tMeanC: tMean === null ? null : roundTo(tMean, 2),
        tMinC: tMin === null ? null : roundTo(tMin, 2),
        tMaxC: tMax === null ? null : roundTo(tMax, 2),
        solarMjM2: rad === null ? null : roundTo(rad, 2),
        precipMm: precip === null ? null : roundTo(precip, 2)
      });
    }
  }

  return {
    sourceApi,
    latitude: data.latitude ?? latitude,
    longitude: data.longitude ?? longitude,
    elevationM: data.elevation ?? null,
    timezone: data.timezone || timezone,
    startDate,
    endDate,
    daysCount: dates.length,
    heatingBaseC,
    coolingBaseC,
    meanTempC: countMean > 0 ? roundTo(sumMean / countMean, 2) : null,
    minTempC: minTemp === null ? null : roundTo(minTemp, 2),
    maxTempC: maxTemp === null ? null : roundTo(maxTemp, 2),
    heatingDegreeDays: roundTo(hdd, 2),
    coolingDegreeDays: roundTo(cdd, 2),
    totalSolarRadiationMjM2: roundTo(totalRadMj, 2),
    totalSolarRadiationKwhM2: roundTo(totalRadMj * 0.277778, 2),
    totalPrecipitationMm: roundTo(totalPrecip, 2),
    maxWindSpeedKmh: maxWind === null ? null : roundTo(maxWind, 2),
    peakSolarDay: peakSolar,
    sampleDaily
  };
}
