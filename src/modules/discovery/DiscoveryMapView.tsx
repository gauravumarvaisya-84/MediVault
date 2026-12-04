import { useEffect, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { LocateFixed, MapPin } from 'lucide-react';
import { getAppConfig } from '../../core/config/env';
import { useI18n } from '../../core/i18n/I18nProvider';
import { useTheme } from '../../core/theme/ThemeProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { HealthcareListing } from './discoveryService';

interface DiscoveryMapViewProps {
  centerLat: number;
  centerLon: number;
  userLocation?: { lat: number; lon: number } | null;
  listings: HealthcareListing[];
  selectedId: string | null;
  pinpointing?: boolean;
  onPinpointMe?: () => void;
  onSelectListing: (listing: HealthcareListing) => void;
}

const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export function resolveMapStyleUrl(resolvedTheme: 'light' | 'dark'): string {
  const { geoapifyApiKey, mapboxAccessToken } = getAppConfig();
  if (geoapifyApiKey) {
    const styleName = resolvedTheme === 'dark' ? 'dark-matter' : 'osm-bright';
    return `https://maps.geoapify.com/v1/styles/${styleName}/style.json?apiKey=${encodeURIComponent(geoapifyApiKey)}`;
  }
  if (mapboxAccessToken) {
    const styleName = resolvedTheme === 'dark' ? 'dark-v11' : 'streets-v12';
    return `https://api.mapbox.com/styles/v1/mapbox/${styleName}?access_token=${encodeURIComponent(mapboxAccessToken)}`;
  }
  return OPENFREEMAP_STYLE_URL;
}

// Pure OpenStreetMap raster tile fallback when OpenFreeMap vector glyphs/PBFs fail.
const OSM_RASTER_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'osm-raster-tiles',
      type: 'raster',
      source: 'osm',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

let workerConfigured = false;
function ensureMapLibreWorker() {
  if (workerConfigured) return;
  if (typeof setWorkerUrl === 'function' && maplibreWorkerUrl) {
    setWorkerUrl(maplibreWorkerUrl);
  }
  workerConfigured = true;
}

/**
 * Interactive Map View powered by MapLibre GL JS (₹0, no API keys).
 * Uses bundled ES module worker, switches to OSM raster tiles if vector style fails,
 * and falls back cleanly to a pin summary list if WebGL is unavailable.
 */
export function DiscoveryMapView({
  centerLat,
  centerLon,
  userLocation = null,
  listings,
  selectedId,
  pinpointing = false,
  onPinpointMe,
  onSelectListing,
}: DiscoveryMapViewProps) {
  const { t } = useI18n();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const userMarkerRef = useRef<Marker | null>(null);
  const onSelectRef = useRef(onSelectListing);
  onSelectRef.current = onSelectListing;

  const [webglUnavailable, setWebglUnavailable] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let usedRasterFallback = false;
    let map: MapLibreMap | null = null;
    try {
      ensureMapLibreWorker();
      map = new MapLibreMap({
        container,
        style: resolveMapStyleUrl(resolvedTheme),
        center: [centerLon, centerLat],
        zoom: 13,
        attributionControl: false,
      });
      map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
      map.on('load', () => {
        if (!cancelled) map?.resize();
      });
      map.on('error', (event) => {
        if (cancelled || !map) return;
        const msg = String(event?.error?.message ?? '');
        if (/webgl|context/i.test(msg)) {
          setWebglUnavailable(true);
          return;
        }
        if (!usedRasterFallback && (/style|tile|pbf|fetch|worker|network/i.test(msg) || !map.isStyleLoaded())) {
          usedRasterFallback = true;
          try {
            map.setStyle(OSM_RASTER_FALLBACK_STYLE);
            map.once('styledata', () => {
              if (!cancelled) map?.resize();
            });
          } catch {
            setWebglUnavailable(true);
          }
        }
      });
      mapRef.current = map;

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!cancelled) map?.resize();
        });
        resizeObserver.observe(container);
      }

      return () => {
        cancelled = true;
        resizeObserver?.disconnect();
        for (const m of markersRef.current) {
          try {
            m.remove();
          } catch {
            // Ignore marker cleanup errors during unmount
          }
        }
        markersRef.current = [];
        if (userMarkerRef.current) {
          try {
            userMarkerRef.current.remove();
          } catch {
            // Ignore cleanup
          }
          userMarkerRef.current = null;
        }
        mapRef.current = null;
        if (map) {
          try {
            map.remove();
          } catch {
            // Ignore MapLibre teardown errors when unmounting mid-style load
          }
        }
      };
    } catch {
      setWebglUnavailable(true);
    }

    return () => {
      cancelled = true;
    };
  }, [resolvedTheme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglUnavailable) return;

    try {
      map.setCenter([centerLon, centerLat]);
    } catch {
      // Ignore if map was destroyed before center update
    }

    for (const m of markersRef.current) {
      try {
        m.remove();
      } catch {
        // Ignore cleanup
      }
    }
    markersRef.current = [];

    if (userMarkerRef.current) {
      try {
        userMarkerRef.current.remove();
      } catch {
        // Ignore cleanup
      }
      userMarkerRef.current = null;
    }

    if (userLocation) {
      const userEl = document.createElement('div');
      userEl.className = 'mv-map-user-pin';
      userEl.setAttribute('role', 'img');
      userEl.setAttribute('aria-label', t('discovery.yourLocationPin'));
      userEl.title = t('discovery.yourLocationPin');
      userMarkerRef.current = new Marker({ element: userEl })
        .setLngLat([userLocation.lon, userLocation.lat])
        .addTo(map);
    }

    for (const item of listings) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'mv-map-pin';
      el.setAttribute('aria-label', item.name);
      el.style.backgroundColor =
        item.id === selectedId
          ? '#164232'
          : item.source === 'ABDM HPR' || item.source === 'ABDM HFR'
            ? '#1D4ED8'
            : item.category === 'pharmacy'
              ? '#2D936C'
              : '#1E6F50';
      el.addEventListener('click', () => onSelectRef.current(item));

      const marker = new Marker({ element: el })
        .setLngLat([item.lon, item.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [centerLat, centerLon, userLocation, listings, selectedId, webglUnavailable, t]);

  return (
    <div className="mv-stack">
      <div className="mv-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        {onPinpointMe ? (
          <AccessibleButton
            variant="primary"
            icon={<LocateFixed size={18} />}
            label={pinpointing ? t('discovery.loading') : t('discovery.pinpointMe')}
            disabled={pinpointing}
            onClick={onPinpointMe}
          />
        ) : null}
        {userLocation ? (
          <span className="mv-badge" data-testid="user-pinpoint-coords">
            {t('discovery.pinpointActive', {
              lat: userLocation.lat.toFixed(4),
              lon: userLocation.lon.toFixed(4),
            })}
          </span>
        ) : null}
      </div>

      {webglUnavailable ? (
        <div className="mv-card-tint mv-stack" data-testid="map-fallback-summary">
          <div className="mv-brand">
            <MapPin size={20} aria-hidden="true" />
            <strong>{t('discovery.mapFallbackTitle')}</strong>
          </div>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('discovery.mapFallbackBody', {
              lat: centerLat.toFixed(4),
              lon: centerLon.toFixed(4),
              count: listings.length,
            })}
          </p>
          <div className="mv-button-group">
            {listings.slice(0, 12).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mv-btn ${item.id === selectedId ? 'mv-btn-primary' : ''}`}
                onClick={() => onSelectRef.current(item)}
              >
                <MapPin size={16} aria-hidden="true" />
                <span>
                  {item.name} ({item.distanceKm} km)
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="mv-map-canvas" aria-label={t('discovery.viewMap')} />
      )}

      <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.8rem' }}>
        {t('discovery.osmAttribution')}
      </p>
    </div>
  );
}
