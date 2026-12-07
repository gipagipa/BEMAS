import { CulinaryCategory, CulinaryPlace, MenuItem, PriceRange } from '../types';
import {
  calculateHaversineKm,
  isValidCoordinate,
  sanitizeImageUrl,
  sanitizeText
} from '../utils/security';

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface OsmCandidatePlace {
  osmId: string;
  osmType: 'node' | 'way' | 'relation';
  name: string;
  category: CulinaryCategory;
  address: string;
  lat: number;
  lng: number;
  operatingHours: string;
  phone?: string;
  featuredMenu: string;
  priceRange: PriceRange;
  imageUrl: string;
  menuList: MenuItem[];
  distanceKm: number;
  alreadyExists: boolean;
  sourceTag?: string;
}

export type OsmFetcher = (params: {
  lat: number;
  lng: number;
  radiusMeters: number;
  existingPlaces: CulinaryPlace[];
}) => Promise<{ candidates: OsmCandidatePlace[]; source: string }>;

const OVERPASS_MIRRORS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

const GENERIC_PLACEHOLDER_NAMES = new Set([
  'restoran',
  'restaurant',
  'cafe',
  'kafe',
  'warung',
  'warung makan',
  'rumah makan',
  'food court',
  'fast food'
]);

const OSM_CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_OSM_CACHE_ENTRIES = 100;
const rawElementsCache = new Map<
  string,
  { elements: OsmElement[]; source: string; expiresAt: number }
>();

function setOsmCacheEntry(cacheKey: string, elements: OsmElement[], source: string): void {
  const now = Date.now();
  for (const [k, v] of rawElementsCache.entries()) {
    if (v.expiresAt <= now) {
      rawElementsCache.delete(k);
    }
  }
  if (rawElementsCache.size >= MAX_OSM_CACHE_ENTRIES) {
    const oldestKey = rawElementsCache.keys().next().value;
    if (oldestKey !== undefined) {
      rawElementsCache.delete(oldestKey);
    }
  }
  rawElementsCache.set(cacheKey, {
    elements,
    source,
    expiresAt: now + OSM_CACHE_TTL_MS
  });
}

const CATEGORY_DEFAULTS: Record<
  CulinaryCategory,
  { featuredMenu: string; defaultPrice: number; imageUrl: string }
> = {
  Cafe: {
    featuredMenu: 'Kopi Susu & Camilan Hangat',
    defaultPrice: 18000,
    imageUrl:
      'https://images.unsplash.com/photo-1509042239860-f550ce710b93?auto=format&fit=crop&w=800&q=80'
  },
  'Bakso & Mie': {
    featuredMenu: 'Bakso & Mie Pangsit Hangat',
    defaultPrice: 16000,
    imageUrl:
      'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=800&q=80'
  },
  'Street Food': {
    featuredMenu: 'Jajanan & Kuliner Kaki Lima',
    defaultPrice: 15000,
    imageUrl:
      'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=800&q=80'
  },
  Restoran: {
    featuredMenu: 'Paket Hidangan Keluarga',
    defaultPrice: 28000,
    imageUrl:
      'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=800&q=80'
  },
  'Warung Makan': {
    featuredMenu: 'Nasi & Lauk Masakan Rumahan',
    defaultPrice: 16000,
    imageUrl:
      'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=800&q=80'
  }
};

function normalizePlaceName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function resolveCategory(name: string, amenity: string, cuisine: string): CulinaryCategory {
  if (/bakso|mie|ramen|noodle|soto|pangsit/i.test(name) || /noodle|ramen/i.test(cuisine)) {
    return 'Bakso & Mie';
  }
  if (amenity === 'cafe' || /coffee|cafe|kopi/i.test(name) || /coffee|cafe|kopi/i.test(cuisine)) {
    return 'Cafe';
  }
  if (
    amenity === 'food_court' ||
    /street|angkringan|kaki lima|martabak|sate|gorengan/i.test(name)
  ) {
    return 'Street Food';
  }
  if (amenity === 'restaurant' && !/warung|warteg|depot|lalapan|penyet/i.test(name)) {
    return 'Restoran';
  }
  return 'Warung Makan';
}

function formatCuisineFeaturedMenu(cuisineRaw: string | undefined, fallback: string): string {
  if (!cuisineRaw) return fallback;
  const tokens = cuisineRaw
    .split(/[;,]/)
    .map(token => sanitizeText(token.replace(/_/g, ' ')))
    .filter(token => token.length >= 2)
    .slice(0, 2);
  if (tokens.length === 0) return fallback;
  const formatted = tokens
    .map(tok => tok.replace(/\b\w/g, char => char.toUpperCase()))
    .join(' & ');
  return `Menu ${formatted}`.slice(0, 140);
}

function buildCandidatesFromElements(
  elements: OsmElement[],
  originLat: number,
  originLng: number,
  existingPlaces: CulinaryPlace[]
): OsmCandidatePlace[] {
  const byNormalizedName = new Map<string, OsmCandidatePlace>();
  for (const el of elements) {
    const candidate = mapOsmElementToCandidate(el, originLat, originLng, existingPlaces);
    if (!candidate) continue;
    const key = normalizePlaceName(candidate.name);
    if (!key) continue;
    const prev = byNormalizedName.get(key);
    if (!prev || candidate.distanceKm < prev.distanceKm) {
      byNormalizedName.set(key, candidate);
    }
  }

  return Array.from(byNormalizedName.values())
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 25);
}

/**
 * Memetakan elemen node/way dari OpenStreetMap Overpass menjadi kandidat data kuliner BEMAS.
 */
export function mapOsmElementToCandidate(
  el: OsmElement,
  originLat: number,
  originLng: number,
  existingPlaces: CulinaryPlace[]
): OsmCandidatePlace | null {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!isValidCoordinate(lat, lng) || typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }

  const name = sanitizeText(el.tags?.name).slice(0, 160);
  if (name.length < 2 || GENERIC_PLACEHOLDER_NAMES.has(name.toLowerCase())) {
    return null;
  }

  const tags = el.tags ?? {};
  const amenity = sanitizeText(tags.amenity).toLowerCase();
  const cuisine = sanitizeText(tags.cuisine);

  const category = resolveCategory(name, amenity, cuisine);
  const priceRange: PriceRange = category === 'Cafe' || category === 'Restoran' ? 'Sedang' : 'Murah';
  const defaults = CATEGORY_DEFAULTS[category];

  const fullAddr = sanitizeText(tags['addr:full']);
  const addrParts = [
    sanitizeText(tags['addr:street']),
    sanitizeText(tags['addr:housenumber']),
    sanitizeText(tags['addr:suburb'] || tags['addr:village']),
    sanitizeText(tags['addr:city'] || 'Balikpapan')
  ].filter(Boolean);
  const combinedAddress = (fullAddr || addrParts.join(', ')).slice(0, 250);
  const address =
    combinedAddress.length >= 4
      ? combinedAddress
      : 'Balikpapan, Kalimantan Timur (OpenStreetMap)';

  const rawHours = sanitizeText(tags.opening_hours).slice(0, 100);
  const operatingHours = rawHours.length >= 3 ? rawHours : '09:00 - 21:00 WITA';

  const rawPhone = sanitizeText(tags.phone || tags['contact:phone']).slice(0, 40);
  const phone = rawPhone.length > 0 ? rawPhone : undefined;

  const featuredMenu = formatCuisineFeaturedMenu(tags.cuisine, defaults.featuredMenu);
  const imageUrl = sanitizeImageUrl(defaults.imageUrl);
  const menuList: MenuItem[] = [
    {
      id: `osm-${el.id}-m1`,
      name: featuredMenu,
      price: defaults.defaultPrice,
      isPopular: true
    }
  ];

  const distanceKm = calculateHaversineKm(originLat, originLng, lat, lng);
  const normCandidateName = normalizePlaceName(name);
  const alreadyExists = existingPlaces.some(place => {
    const normExistingName = normalizePlaceName(place.name);
    if (!normCandidateName || !normExistingName) return false;
    if (normCandidateName === normExistingName) return true;
    const distBetween = calculateHaversineKm(lat, lng, place.lat, place.lng);
    return (
      distBetween <= 0.05 &&
      (normCandidateName.includes(normExistingName) || normExistingName.includes(normCandidateName))
    );
  });

  const sourceTag = [amenity, cuisine].filter(Boolean).join(' • ') || undefined;

  return {
    osmId: `${el.type}-${el.id}`,
    osmType: el.type,
    name,
    category,
    address,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    operatingHours,
    ...(phone ? { phone } : {}),
    featuredMenu,
    priceRange,
    imageUrl,
    menuList,
    distanceKm,
    alreadyExists,
    ...(sourceTag ? { sourceTag } : {})
  };
}

interface NominatimItem {
  osm_id?: number | string;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  type?: string;
  extratags?: {
    opening_hours?: string;
    phone?: string;
    cuisine?: string;
  };
}

async function fetchFromOverpassMirror(
  mirrorUrl: string,
  query: string,
  controller: AbortController
): Promise<{ elements: OsmElement[]; source: string }> {
  const response = await fetch(mirrorUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'BEMAS-IPPL-ITK/1.0'
    },
    body: `data=${encodeURIComponent(query)}`,
    signal: controller.signal
  });

  if (!response.ok) {
    throw new Error(`Mirror ${mirrorUrl} returned HTTP ${response.status}`);
  }

  const json = (await response.json()) as { elements?: OsmElement[] };
  if (!Array.isArray(json?.elements)) {
    throw new Error(`Mirror ${mirrorUrl} returned invalid Overpass payload`);
  }

  return { elements: json.elements, source: mirrorUrl };
}

async function fetchNominatimFallback(
  south: string,
  west: string,
  north: string,
  east: string
): Promise<{ elements: OsmElement[]; source: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const nominatimUrl =
      `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&limit=20&bounded=1` +
      `&viewbox=${encodeURIComponent(`${west},${north},${east},${south}`)}&q=restaurant`;
    const response = await fetch(nominatimUrl, {
      headers: {
        'User-Agent': 'BEMAS-IPPL-ITK/1.0'
      },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`Nominatim returned HTTP ${response.status}`);
    }
    const items = (await response.json()) as NominatimItem[];
    if (!Array.isArray(items)) {
      throw new Error('Nominatim returned invalid JSON array');
    }
    const elements: OsmElement[] = items.map((item, idx) => {
      const displayName = typeof item.display_name === 'string' ? item.display_name : '';
      const rawName =
        (typeof item.name === 'string' && item.name.trim()) || displayName.split(',')[0] || '';
      return {
        type: 'node',
        id: Number(item.osm_id) || idx + 1,
        lat: Number(item.lat),
        lon: Number(item.lon),
        tags: {
          name: rawName,
          amenity: item.type || 'restaurant',
          'addr:full': displayName,
          ...(item.extratags?.opening_hours
            ? { opening_hours: item.extratags.opening_hours }
            : {}),
          ...(item.extratags?.phone ? { phone: item.extratags.phone } : {}),
          ...(item.extratags?.cuisine ? { cuisine: item.extratags.cuisine } : {})
        }
      };
    });
    return { elements, source: 'https://nominatim.openstreetmap.org/search' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mengambil data tempat kuliner sekitar koordinat dari Overpass API OpenStreetMap secara paralel
 * menggunakan bounding-box query serta fallback ke Nominatim jika seluruh mirror Overpass sibuk.
 */
export async function fetchOsmNearbyPlaces(params: {
  lat: number;
  lng: number;
  radiusMeters: number;
  existingPlaces: CulinaryPlace[];
}): Promise<{ candidates: OsmCandidatePlace[]; source: string }> {
  const { lat, lng, radiusMeters, existingPlaces } = params;
  const cacheKey = `${lat.toFixed(3)}:${lng.toFixed(3)}:${radiusMeters}`;
  const cached = rawElementsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      candidates: buildCandidatesFromElements(cached.elements, lat, lng, existingPlaces),
      source: `${cached.source} (cache)`
    };
  }

  const latDelta = radiusMeters / 111320;
  const lngDelta = radiusMeters / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const south = (lat - latDelta).toFixed(5);
  const north = (lat + latDelta).toFixed(5);
  const west = (lng - lngDelta).toFixed(5);
  const east = (lng + lngDelta).toFixed(5);

  const query = `
[out:json][timeout:8];
(
  node["amenity"="restaurant"](${south},${west},${north},${east});
  node["amenity"="cafe"](${south},${west},${north},${east});
  node["amenity"="fast_food"](${south},${west},${north},${east});
  node["amenity"="food_court"](${south},${west},${north},${east});
  way["amenity"="restaurant"](${south},${west},${north},${east});
  way["amenity"="cafe"](${south},${west},${north},${east});
);
out center 40;
  `.trim();

  const mirrorAttempts = OVERPASS_MIRRORS.map(mirrorUrl => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    return { mirrorUrl, controller, timer };
  });

  try {
    const { elements, source } = await Promise.any(
      mirrorAttempts.map(async attempt => {
        try {
          return await fetchFromOverpassMirror(attempt.mirrorUrl, query, attempt.controller);
        } finally {
          clearTimeout(attempt.timer);
        }
      })
    );

    for (const attempt of mirrorAttempts) {
      clearTimeout(attempt.timer);
      attempt.controller.abort();
    }

    setOsmCacheEntry(cacheKey, elements, source);

    return {
      candidates: buildCandidatesFromElements(elements, lat, lng, existingPlaces),
      source
    };
  } catch (overpassErr) {
    for (const attempt of mirrorAttempts) {
      clearTimeout(attempt.timer);
      attempt.controller.abort();
    }

    try {
      const { elements, source } = await fetchNominatimFallback(south, west, north, east);
      setOsmCacheEntry(cacheKey, elements, source);
      return {
        candidates: buildCandidatesFromElements(elements, lat, lng, existingPlaces),
        source
      };
    } catch (nominatimErr) {
      console.error('[bemas-api] Overpass & Nominatim OSM fetch failed:', {
        overpassErr,
        nominatimErr
      });
      throw new Error(
        'Server OpenStreetMap (Overpass API) sedang sibuk. Silakan coba lagi sebentar.'
      );
    }
  }
}
