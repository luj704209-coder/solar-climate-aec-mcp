import express, { Request, Response } from "express";
import cors from "cors";
import { Actor, log } from "apify";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as z from "zod";
import {
  calculatePsychrometrics,
  calculateSolarPosition,
  sizeShadingOverhang
} from "./physics.js";
import { analyzeClimateOpenMeteo } from "./openMeteo.js";

await Actor.init();

async function chargeToolCall(
  eventName: "tool-call" | "batch-analysis" = "tool-call",
  requestId?: string
): Promise<void> {
  if (Actor.isAtHome() || process.env.APIFY_TOKEN) {
    const result = await Actor.charge({
      eventName,
      ...(requestId ? { requestId, idempotencyKey: requestId } : {})
    });
    if (result && typeof result.chargedCount === "number" && result.chargedCount === 0) {
      throw new Error("Apify pay-per-event charge limit reached.");
    }
  }
}

export function createMcpServer(actorRequestId?: string): McpServer {
  const server = new McpServer(
    { name: "solar-climate-aec-mcp", version: "1.0.0" },
    { capabilities: { logging: {} } }
  );

  server.registerTool(
    "calculate_solar_position",
    {
      description:
        "Calculate deterministic NOAA solar altitude, azimuth, zenith, declination, equation of time, and optional tilted surface incidence angle and overhang profile angle for any coordinate and UTC ISO-8601 timestamp.",
      inputSchema: {
        latitude: z.number().min(-90).max(90).describe("Site latitude in decimal degrees"),
        longitude: z.number().min(-180).max(180).describe("Site longitude in decimal degrees"),
        isoTimestamp: z.string().describe("UTC ISO-8601 timestamp, e.g. 2026-06-21T17:00:00Z"),
        surfaceTiltDeg: z
          .number()
          .min(0)
          .max(180)
          .optional()
          .describe("Optional surface tilt from horizontal (0=flat roof, 90=vertical facade)"),
        surfaceAzimuthDeg: z
          .number()
          .min(0)
          .max(360)
          .optional()
          .describe("Optional surface normal azimuth clockwise from North (180=South)")
      }
    },
    async (args) => {
      const result = calculateSolarPosition(args);
      await chargeToolCall("tool-call", actorRequestId);
      return {
        content: [
          {
            type: "text",
            text: `Solar position at (${result.latitude}, ${result.longitude}) on ${result.isoTimestamp}: altitude=${result.altitudeDeg}°, azimuth=${result.azimuthDeg}°.`
          }
        ],
        structuredContent: result as unknown as Record<string, unknown>
      };
    }
  );

  server.registerTool(
    "calculate_psychrometrics",
    {
      description:
        "Calculate ASHRAE Hyland-Wexler moist air psychrometric properties: barometric pressure, saturation and partial vapor pressure, humidity ratio, dew point, iterative wet-bulb temperature, enthalpy, air density, specific volume, and indoor comfort status.",
      inputSchema: {
        dryBulbC: z.number().min(-50).max(70).describe("Dry-bulb air temperature in degrees Celsius"),
        relativeHumidityPct: z.number().min(0).max(100).describe("Relative humidity percentage (0-100)"),
        elevationM: z.number().min(-500).max(9000).optional().describe("Site elevation above sea level in meters (default 0)")
      }
    },
    async (args) => {
      const result = calculatePsychrometrics(args);
      await chargeToolCall("tool-call", actorRequestId);
      return {
        content: [
          {
            type: "text",
            text: `Psychrometrics at ${result.dryBulbC}°C, ${result.relativeHumidityPct}% RH (${result.elevationM}m): dewPoint=${result.dewPointC}°C, wetBulb=${result.wetBulbC}°C, enthalpy=${result.enthalpyKjPerKg} kJ/kg.`
          }
        ],
        structuredContent: result as unknown as Record<string, unknown>
      };
    }
  );

  server.registerTool(
    "size_shading_overhang",
    {
      description:
        "Compute optimal horizontal architectural shading overhang depth to block summer solstice solar noon glare while admitting winter solstice passive solar gain.",
      inputSchema: {
        latitude: z.number().min(-90).max(90).describe("Site latitude in decimal degrees"),
        longitude: z.number().min(-180).max(180).optional().describe("Optional site longitude in decimal degrees (default 0)"),
        windowHeightM: z.number().gt(0).max(20).describe("Glazed window opening height in meters"),
        headGapM: z.number().min(0).max(5).optional().describe("Vertical gap from top of glazing to overhang soffit in meters (default 0.2)"),
        facadeAzimuthDeg: z.number().min(0).max(360).optional().describe("Facade azimuth clockwise from North (default 180 South in N. Hemisphere)"),
        year: z.number().int().min(1900).max(2100).optional().describe("Reference calendar year (default 2026)")
      }
    },
    async (args) => {
      const result = sizeShadingOverhang(args);
      await chargeToolCall("tool-call", actorRequestId);
      return {
        content: [
          {
            type: "text",
            text: `Recommended overhang depth for ${result.windowHeightM}m window at lat ${result.latitude}: ${result.recommendedOverhangDepthM ?? "N/A"}m (summer shaded ${(result.summerNoonShadedFraction * 100).toFixed(0)}%, winter sunlit ${(result.winterNoonSunlitFraction * 100).toFixed(0)}%).`
          }
        ],
        structuredContent: result as unknown as Record<string, unknown>
      };
    }
  );

  server.registerTool(
    "analyze_climate_open_meteo",
    {
      description:
        "Fetch official Open-Meteo archive or forecast daily climate data for any global coordinate and date range (up to 366 days) and compute elevation, mean/min/max temperatures, Heating/Cooling Degree Days (HDD/CDD), total solar irradiance (MJ/m2 & kWh/m2), and precipitation.",
      inputSchema: {
        latitude: z.number().min(-90).max(90).describe("Site latitude in decimal degrees"),
        longitude: z.number().min(-180).max(180).describe("Site longitude in decimal degrees"),
        startDate: z.string().describe("Start date as YYYY-MM-DD"),
        endDate: z.string().describe("End date as YYYY-MM-DD (at most 366 days from startDate)"),
        heatingBaseC: z.number().min(-10).max(30).optional().describe("Heating degree day base temperature in C (default 18.3)"),
        coolingBaseC: z.number().min(-10).max(35).optional().describe("Cooling degree day base temperature in C (default 18.3)"),
        timezone: z.string().optional().describe("IANA timezone or 'UTC' (default 'UTC')")
      }
    },
    async (args) => {
      const result = await analyzeClimateOpenMeteo(args);
      await chargeToolCall("batch-analysis", actorRequestId);
      return {
        content: [
          {
            type: "text",
            text: `Open-Meteo (${result.sourceApi}) ${result.startDate}..${result.endDate} (${result.daysCount}d): mean=${result.meanTempC}°C, HDD=${result.heatingDegreeDays}, CDD=${result.coolingDegreeDays}, solar=${result.totalSolarRadiationKwhM2} kWh/m2.`
          }
        ],
        structuredContent: result as unknown as Record<string, unknown>
      };
    }
  );

  return server;
}

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    cors({
      origin: "*",
      exposedHeaders: ["Mcp-Session-Id"]
    })
  );

  app.get("/", (req: Request, res: Response) => {
    if (req.headers["x-apify-container-server-readiness-probe"]) {
      res.status(200).end("ok\n");
      return;
    }
    res.json({
      name: "solar-climate-aec-mcp",
      status: "ready",
      mcpPath: "/mcp"
    });
  });

  app.post("/mcp", async (req: Request, res: Response) => {
    const rawReqId = req.headers["x-actor-request-id"];
    const actorRequestId = typeof rawReqId === "string" ? rawReqId : undefined;
    const server = createMcpServer(actorRequestId);
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on("close", () => {
        transport.close();
        server.close();
      });
    } catch (error) {
      log.error("Error handling MCP request", { error: String(error) });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null
        });
      }
    }
  });

  app.get("/mcp", (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null
    });
  });

  app.delete("/mcp", (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null
    });
  });

  return app;
}

const isDirectEntry =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  (process.argv[1].endsWith("main.ts") || process.argv[1].endsWith("main.js"));

if (isDirectEntry) {
  if (Actor.isAtHome() && process.env.APIFY_META_ORIGIN !== "STANDBY") {
    log.info("Actor launched outside Standby mode; writing MCP instructions to OUTPUT and exiting cleanly.");
    await Actor.setValue("OUTPUT", {
      status: "Standby MCP Server Ready",
      mcpPath: "/mcp",
      note: "Connect via Apify Standby Streamable HTTP MCP URL."
    });
    await Actor.exit();
  } else {
    const PORT = process.env.APIFY_CONTAINER_PORT ? parseInt(process.env.APIFY_CONTAINER_PORT, 10) : 3000;
    const app = createApp();
    app.listen(PORT, () => {
      log.info(`Solar & Climate AEC MCP Server listening on port ${PORT}`);
    });
  }
}
