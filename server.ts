import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { CAMPUS_LOCATIONS, type RouteFareEstimateResponse } from './src/types.ts';
import {
  computeDynamicRouteFares,
  getPlaceSearchQuery,
  parseGoogleDurationSeconds,
} from './src/lib/routePricing.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const MAPS_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const PLACE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (< 30-day ToS ceiling)
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes for live traffic freshness & quota defense

interface CachedPlaceSummary {
  placeId?: string;
  name: string;
  formattedAddress?: string;
  cachedAt: number;
}

interface CachedRouteSummary {
  data: RouteFareEstimateResponse;
  cachedAt: number;
}

const VALID_LOCATION_IDS = new Set(CAMPUS_LOCATIONS.map((l) => l.id));
const placeCache = new Map<string, CachedPlaceSummary>();
const routeEstimateCache = new Map<string, CachedRouteSummary>();
const inflightPlaceResolves = new Map<string, Promise<CachedPlaceSummary>>();
const inflightRouteEstimates = new Map<string, Promise<{ status: number; body: RouteFareEstimateResponse }>>();

class MapsQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MapsQuotaError';
  }
}

function getServerMapsApiKey(): string {
  return (
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.SERVER_API_KEY ||
    ''
  ).trim();
}

function isQuotaErrorResponse(status: number, payload: unknown): boolean {
  if (status === 429) return true;
  if (payload && typeof payload === 'object') {
    const err = (payload as { error?: { status?: string; code?: number } }).error;
    if (err?.status === 'RESOURCE_EXHAUSTED' || err?.code === 429) {
      return true;
    }
  }
  return false;
}

async function resolveCampusPlace(
  locationId: string,
  apiKey: string
): Promise<CachedPlaceSummary> {
  const existing = placeCache.get(locationId);
  const now = Date.now();
  if (existing && now - existing.cachedAt < PLACE_CACHE_TTL_MS) {
    return existing;
  }

  const pending = inflightPlaceResolves.get(locationId);
  if (pending) return pending;

  const task = (async (): Promise<CachedPlaceSummary> => {
    const queryText = getPlaceSearchQuery(locationId);
    const fallback: CachedPlaceSummary = {
      name: queryText,
      cachedAt: Date.now(),
    };

    try {
      const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress',
          'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
        },
        body: JSON.stringify({
          textQuery: queryText,
          regionCode: 'in',
          languageCode: 'en',
          pageSize: 1,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        places?: Array<{
          id?: string;
          displayName?: { text?: string };
          formattedAddress?: string;
        }>;
        error?: { status?: string; message?: string };
      };

      if (isQuotaErrorResponse(response.status, payload)) {
        throw new MapsQuotaError(payload.error?.message || 'Places API quota exceeded.');
      }

      const first = payload.places?.[0];
      if (!response.ok || !first?.id) {
        return fallback;
      }

      const resolved: CachedPlaceSummary = {
        placeId: first.id,
        name: first.displayName?.text || queryText,
        formattedAddress: first.formattedAddress,
        cachedAt: Date.now(),
      };
      placeCache.set(locationId, resolved);
      return resolved;
    } catch (err) {
      if (err instanceof MapsQuotaError) throw err;
      return fallback;
    } finally {
      inflightPlaceResolves.delete(locationId);
    }
  })();

  inflightPlaceResolves.set(locationId, task);
  return task;
}

async function computeGoogleRouteEstimate(
  pickupId: string,
  dropId: string
): Promise<{ status: number; body: RouteFareEstimateResponse }> {
  const apiKey = getServerMapsApiKey();
  if (!apiKey) {
    return {
      status: 200,
      body: {
        ok: false,
        configured: false,
        pickupId,
        dropId,
        message: 'Google Maps API key not yet loaded in server environment.',
      },
    };
  }

  const cacheKey = `${pickupId}__${dropId}`;
  const cached = routeEstimateCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < ROUTE_CACHE_TTL_MS) {
    return {
      status: 200,
      body: {
        ...cached.data,
        source: 'cache',
      },
    };
  }

  const inflight = inflightRouteEstimates.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<{ status: number; body: RouteFareEstimateResponse }> => {
    try {
      const [originPlace, destinationPlace] = await Promise.all([
        resolveCampusPlace(pickupId, apiKey),
        resolveCampusPlace(dropId, apiKey),
      ]);

      const routeRes = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.staticDuration',
          'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
        },
        body: JSON.stringify({
          origin: originPlace.placeId
            ? { placeId: originPlace.placeId }
            : { address: getPlaceSearchQuery(pickupId) },
          destination: destinationPlace.placeId
            ? { placeId: destinationPlace.placeId }
            : { address: getPlaceSearchQuery(dropId) },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          regionCode: 'in',
        }),
      });

      const routePayload = (await routeRes.json().catch(() => ({}))) as {
        routes?: Array<{
          distanceMeters?: number;
          duration?: string;
          staticDuration?: string;
        }>;
        error?: { status?: string; code?: number; message?: string };
      };

      if (isQuotaErrorResponse(routeRes.status, routePayload)) {
        return {
          status: 429,
          body: {
            ok: false,
            configured: true,
            quotaExceeded: true,
            pickupId,
            dropId,
            message: 'Google Maps Platform quota reached.',
          },
        };
      }

      const primary = routePayload.routes?.[0];
      if (!routeRes.ok || !primary || typeof primary.distanceMeters !== 'number') {
        return {
          status: 200,
          body: {
            ok: false,
            configured: true,
            pickupId,
            dropId,
            message:
              routePayload.error?.message ||
              'Unable to compute Google Maps route metrics right now.',
          },
        };
      }

      const durationSeconds = parseGoogleDurationSeconds(primary.duration);
      const staticDurationSeconds = parseGoogleDurationSeconds(primary.staticDuration);
      const fares = computeDynamicRouteFares(
        primary.distanceMeters,
        durationSeconds || staticDurationSeconds || 300
      );

      const now = Date.now();
      const responseBody: RouteFareEstimateResponse = {
        ok: true,
        configured: true,
        source: 'google_routes_v2',
        pickupId,
        dropId,
        originPlace: {
          placeId: originPlace.placeId,
          name: originPlace.name,
          formattedAddress: originPlace.formattedAddress,
        },
        destinationPlace: {
          placeId: destinationPlace.placeId,
          name: destinationPlace.name,
          formattedAddress: destinationPlace.formattedAddress,
        },
        distanceMeters: primary.distanceMeters,
        distanceKm: fares.distanceKm,
        durationSeconds,
        durationMinutes: fares.durationMinutes,
        staticDurationMinutes: Math.max(
          1,
          Math.round((staticDurationSeconds || durationSeconds || 300) / 60)
        ),
        fares: {
          autoFare: fares.autoFare,
          autoRange: fares.autoRange,
          cabFare: fares.cabFare,
          cabRange: fares.cabRange,
        },
        cachedAt: now,
      };

      routeEstimateCache.set(cacheKey, { data: responseBody, cachedAt: now });
      return { status: 200, body: responseBody };
    } catch (err) {
      if (err instanceof MapsQuotaError) {
        return {
          status: 429,
          body: {
            ok: false,
            configured: true,
            quotaExceeded: true,
            pickupId,
            dropId,
            message: err.message,
          },
        };
      }
      return {
        status: 200,
        body: {
          ok: false,
          configured: true,
          pickupId,
          dropId,
          message: 'Unable to reach Google Maps Routes service.',
        },
      };
    } finally {
      inflightRouteEstimates.delete(cacheKey);
    }
  })();

  inflightRouteEstimates.set(cacheKey, task);
  return task;
}

interface FirebaseConfigSummary {
  projectId: string;
  firestoreDatabaseId: string;
}

function readFirebaseConfigSummary(): FirebaseConfigSummary {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<FirebaseConfigSummary>;
    return {
      projectId: parsed.projectId ?? '',
      firestoreDatabaseId: parsed.firestoreDatabaseId ?? '',
    };
  } catch {
    return { projectId: '', firestoreDatabaseId: '' };
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const firebaseSummary = readFirebaseConfigSummary();

  app.get('/api/health', (_req, res) => {
    const isProd = process.env.NODE_ENV === 'production';
    const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
    const distReady = !isProd || fs.existsSync(distIndex);
    res.status(distReady ? 200 : 503).json({
      ok: distReady,
      backend: 'firebase-firestore',
      mapsConfigured: Boolean(getServerMapsApiKey()),
      projectId: firebaseSummary.projectId,
      databaseId: firebaseSummary.firestoreDatabaseId,
      mode: isProd ? 'production' : 'development',
      timestamp: Date.now(),
    });
  });

  app.get('/api/route-estimate', async (req, res) => {
    const pickup = String(req.query.pickup || '').trim();
    const drop = String(req.query.drop || '').trim();
    if (!VALID_LOCATION_IDS.has(pickup) || !VALID_LOCATION_IDS.has(drop) || pickup === drop) {
      res.status(400).json({
        ok: false,
        configured: Boolean(getServerMapsApiKey()),
        pickupId: pickup,
        dropId: drop,
        message: 'Provide distinct valid pickup and drop campus location IDs.',
      } satisfies RouteFareEstimateResponse);
      return;
    }

    const result = await computeGoogleRouteEstimate(pickup, drop);
    res.status(result.status).json(result.body);
  });

  const githubStarsCache = new Map<string, { stars: number; cachedAt: number }>();
  const GITHUB_STARS_TTL_MS = 10 * 60 * 1000;
  const REPO_SLUG_REGEX = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;

  app.get('/api/github-stars', async (req, res) => {
    const rawRepo = String(
      req.query.repo || process.env.VITE_GITHUB_REPO || process.env.GITHUB_REPO || ''
    )
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');

    if (!REPO_SLUG_REGEX.test(rawRepo)) {
      res.status(200).json({ ok: false, configured: false, repo: null, stars: null });
      return;
    }

    const now = Date.now();
    const cached = githubStarsCache.get(rawRepo);
    if (cached && now - cached.cachedAt < GITHUB_STARS_TTL_MS) {
      res.status(200).json({
        ok: true,
        configured: true,
        repo: rawRepo,
        stars: cached.stars,
        url: `https://github.com/${rawRepo}`,
      });
      return;
    }

    try {
      const ghRes = await fetch(`https://api.github.com/repos/${rawRepo}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'CampusPool-App',
        },
      });
      if (!ghRes.ok) {
        res.status(200).json({
          ok: false,
          configured: true,
          repo: rawRepo,
          stars: null,
          url: `https://github.com/${rawRepo}`,
        });
        return;
      }
      const data = (await ghRes.json()) as { stargazers_count?: unknown };
      const stars = typeof data.stargazers_count === 'number' ? data.stargazers_count : null;
      if (stars !== null) {
        githubStarsCache.set(rawRepo, { stars, cachedAt: now });
      }
      res.status(200).json({
        ok: stars !== null,
        configured: true,
        repo: rawRepo,
        stars,
        url: `https://github.com/${rawRepo}`,
      });
    } catch {
      res.status(200).json({
        ok: false,
        configured: true,
        repo: rawRepo,
        stars: null,
        url: `https://github.com/${rawRepo}`,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.resolve(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`CampusPool server running on http://0.0.0.0:${PORT}`);
  });

  // Tuned HTTP keep-alive & timeouts for 1,100+ concurrent student connections
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.maxRequestsPerSocket = 0;
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
