# Solar, Climate & Building Physics MCP Server (`solar-climate-aec-mcp`)

A stateless, zero-scraper **Apify Standby MCP Server** (`Streamable HTTP` at `/mcp`, Pay-Per-Event ready) for AI agents, energy modelers, agritech, PV installers, and AEC/architecture workflows.

## Tools Exposed
1. **`calculate_solar_position`**: High-precision NOAA solar altitude, azimuth, zenith, declination, equation of time, profile angle, and tilted-surface incidence angle + cosine factor for any coordinate and UTC timestamp.
2. **`calculate_psychrometrics`**: ASHRAE-grade moist-air thermodynamic state (barometric pressure vs. elevation, saturation/partial vapor pressure, humidity ratio, dew point, iterative wet-bulb temperature, enthalpy, air density, specific volume, comfort zone flag).
3. **`size_shading_overhang`**: Computes optimal fixed horizontal window overhang depth to block noon summer solstice sun while admitting winter solstice solar gain, plus solstice shade fractions.
4. **`analyze_climate_open_meteo`**: Queries Open-Meteo's official JSON archive/forecast API (no scraping, zero API key) to compute site elevation, mean/min/max temperatures, Heating & Cooling Degree Days (`HDD` / `CDD`), total shortwave solar irradiance (`MJ/m²` and `kWh/m²`), peak solar day, and precipitation.

## Pricing (Pay-Per-Event)
- `$0.05` per standard tool call (`tool-call`: solar position, psychrometrics, shading overhang) and `$0.15` per multi-day Open-Meteo archive/forecast analysis (`batch-analysis`), configured in `.actor/pay_per_event.json`.

## Local Development & Verification
```bash
npm install
npm run build
npm test
npm run start:prod
```
Endpoint: `POST http://127.0.0.1:3000/mcp` (`Streamable HTTP`, stateless JSON-RPC).
