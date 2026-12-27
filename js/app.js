(() => {
  'use strict';

  const EARTH_R = 6378137.0;
  const PREFS_KEY = 'pzw_katowice_bathy_prefs_v1';

  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  const isNative = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  const nativePlugins = isNative && cap.Plugins ? cap.Plugins : {};

  // DOM refs
  const viewport = document.getElementById('viewport');
  const measureSvg = document.getElementById('measure-svg');
  const measureLabelsEl = document.getElementById('measure-labels');
  const measureBar = document.getElementById('measure-bar');
  const btn3d = document.getElementById('btn-3d');
  const btnMeasureFab = document.getElementById('btn-measure-fab');
  const btnGpsFab = document.getElementById('btn-gps-fab');
  const readoutPill = document.getElementById('readout-pill');
  const cursorDepthEl = document.getElementById('cursor-depth');
  const gpsDepthChip = document.getElementById('gps-depth-chip');
  const legendPopover = document.getElementById('legend-popover');
  const legendStepTitle = document.getElementById('legend-step-title');
  const legendItemsEl = document.getElementById('legend-items');
  const offlinePill = document.getElementById('offline-pill');
  const loadingOverlay = document.getElementById('loading-overlay');
  const errorNotice = document.getElementById('error-notice');
  const errorNoticeText = document.getElementById('error-notice-text');
  const installBanner = document.getElementById('install-banner');
  const toastEl = document.getElementById('toast');

  // App state
  let DATA = null;
  const depthGrids = new Map();
  const depthGridPromises = new Map();

  let basemapIdx = 0;
  let stepIdx = 0;
  let hillshadeOn = true;
  let currentAlpha = 1.0;
  let activeZoneIdx = 0;
  let toastTimer = null;

  let map = null;
  let basemapLayers = {};
  let activeBasemapLayer = null;
  let bathyOverlays = [];
  let hillshadeOverlays = [];

  // GPS state
  let gpsWatchId = null;
  let gpsWatchIsNative = false;
  let gpsCircle = null;
  let gpsMarker = null;
  let gpsCenteredOnce = false;
  let gpsActive = false;
  let wakeLockSentinel = null;

  // Measurement state
  let measureActive = false;
  let measurePts = [];
  let measureHoverLatLng = null;

  // Legend & Back button state
  let legendOpen = false;
  let lastBackPress = 0;

  // PWA install prompt state
  let deferredInstallPrompt = null;

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function savePrefs() {
    try {
      if (!DATA) return;
      const prefs = {
        basemapId: DATA.basemapList[basemapIdx]?.id,
        stepKey: DATA.stepOrder[stepIdx],
        hillshadeOn,
        alpha: currentAlpha,
        zoneId: DATA.zones[activeZoneIdx]?.id
      };
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  function showToast(msg, duration = 2000) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
  }

  function showFatalError(message) {
    loadingOverlay.classList.add('hidden');
    errorNoticeText.textContent = message;
    errorNotice.style.display = 'block';
  }

  function updateOnlineStatus() {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    offlinePill.classList.toggle('visible', offline);
  }

  function latLonToMerc(lat, lon) {
    const latRad = Math.max(-85.05112878, Math.min(85.05112878, lat)) * (Math.PI / 180);
    const lonRad = lon * (Math.PI / 180);
    return [
      EARTH_R * lonRad,
      EARTH_R * Math.log(Math.tan(Math.PI / 4 + latRad / 2))
    ];
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371008.8;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function formatDist(m) {
    if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
    return `${m.toFixed(1)} m`;
  }

  async function ensureDepthGrid(zone) {
    if (!zone) return null;
    if (depthGrids.has(zone.id)) return depthGrids.get(zone.id);
    if (depthGridPromises.has(zone.id)) return depthGridPromises.get(zone.id);

    const p = fetch(zone.depthGridUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((grid) => {
        depthGrids.set(zone.id, grid);
        return grid;
      })
      .catch(() => null)
      .finally(() => {
        depthGridPromises.delete(zone.id);
      });

    depthGridPromises.set(zone.id, p);
    return p;
  }

  function preloadAllDepthGrids() {
    if (!DATA || !Array.isArray(DATA.zones)) return;
    // Load active zone first, then remaining zones in background
    const ordered = [
      DATA.zones[activeZoneIdx],
      ...DATA.zones.filter((_, idx) => idx !== activeZoneIdx)
    ].filter(Boolean);

    (async () => {
      for (const z of ordered) {
        await ensureDepthGrid(z);
      }
    })();
  }

  function sampleDepthAtLatLon(lat, lon) {
    if (!DATA) return null;
    const [mx, my] = latLonToMerc(lat, lon);
    for (let i = 0; i < DATA.zones.length; i++) {
      const z = DATA.zones[i];
      if (mx >= z.xMin && mx <= z.xMax && my >= z.yMin && my <= z.yMax) {
        const g = depthGrids.get(z.id);
        if (!g) {
          ensureDepthGrid(z);
          continue;
        }
        const rows = g.length;
        const cols = rows > 0 ? g[0].length : 0;
        if (!rows || !cols) continue;
        const fx = (mx - z.xMin) / (z.xMax - z.xMin);
        const fy = (my - z.yMin) / (z.yMax - z.yMin);
        const c = Math.min(cols - 1, Math.max(0, Math.round(fx * (cols - 1))));
        const r = Math.min(rows - 1, Math.max(0, Math.round(fy * (rows - 1))));
        const val = g[r][c];
        if (val !== null && val !== undefined) return val;
      }
    }
    return null;
  }

  function updateReadoutAtLatLon(lat, lon) {
    const d = sampleDepthAtLatLon(lat, lon);
    cursorDepthEl.textContent = d !== null && d !== undefined ? `${d.toFixed(2)} m` : '—';
  }

  function updateGpsDepthAtLatLon(lat, lon) {
    if (!gpsActive) {
      gpsDepthChip.classList.remove('visible');
      return;
    }
    const d = sampleDepthAtLatLon(lat, lon);
    if (d !== null && d !== undefined) {
      gpsDepthChip.textContent = `GPS ${d.toFixed(2)} m`;
      gpsDepthChip.classList.add('visible');
      if (cursorDepthEl.textContent === '—') {
        cursorDepthEl.textContent = `${d.toFixed(2)} m`;
      }
    } else {
      gpsDepthChip.classList.remove('visible');
    }
  }

  function renderLegend() {
    if (!DATA) return;
    const key = DATA.stepOrder[stepIdx];
    const st = DATA.steps[key];
    if (!st) return;

    legendStepTitle.textContent = `co ${st.step_label} m`;
    const levels = st.levels || [];
    const colors = st.colors || [];
    const rows = [];
    for (let i = 0; i < colors.length; i++) {
      const from = levels[i];
      const to = levels[i + 1];
      if (from === undefined || to === undefined) continue;
      rows.push(
        `<div class="legend-row">` +
          `<span class="legend-swatch" style="background:${colors[i]}"></span>` +
          `<span>${from.toFixed(2).replace(/\.00$/, '')} – ${to.toFixed(2).replace(/\.00$/, '')} m</span>` +
        `</div>`
      );
    }
    legendItemsEl.innerHTML = rows.join('');
  }

  function setLegendOpen(open) {
    legendOpen = Boolean(open);
    legendPopover.classList.toggle('visible', legendOpen);
    readoutPill.classList.toggle('legend-open', legendOpen);
    readoutPill.setAttribute('aria-expanded', String(legendOpen));
    if (legendOpen) renderLegend();
  }

  function toggleLegend() {
    setLegendOpen(!legendOpen);
  }

  function applyHillshadeState(notify = false) {
    btn3d.classList.toggle('active', hillshadeOn);
    const hsOp = hillshadeOn ? Math.min(1.0, currentAlpha * (DATA.hillshadeStrength || 1.0)) : 0.0;
    for (const hs of hillshadeOverlays) {
      if (hs) hs.setOpacity(hsOp);
    }
    savePrefs();
    if (notify) showToast(hillshadeOn ? 'Cieniowanie 3D: WŁĄCZONE' : 'Cieniowanie 3D: WYŁĄCZONE', 1500);
  }

  function toggleHillshade3D() {
    hillshadeOn = !hillshadeOn;
    applyHillshadeState(true);
  }

  function applyBasemapByIndex(idx, notify = false) {
    basemapIdx = ((idx % DATA.basemapList.length) + DATA.basemapList.length) % DATA.basemapList.length;
    const bm = DATA.basemapList[basemapIdx];
    if (map && basemapLayers[bm.id]) {
      if (activeBasemapLayer) map.removeLayer(activeBasemapLayer);
      activeBasemapLayer = basemapLayers[bm.id];
      activeBasemapLayer.addTo(map);
      if (activeBasemapLayer.bringToBack) activeBasemapLayer.bringToBack();
    }
    document.getElementById('basemap-lbl').textContent = bm.label;
    savePrefs();
    if (notify) showToast('Podkład: ' + bm.full, 1500);
  }

  function cycleBasemap() {
    applyBasemapByIndex(basemapIdx + 1, true);
  }

  function applyDepthStepByIndex(idx, notify = false) {
    stepIdx = ((idx % DATA.stepOrder.length) + DATA.stepOrder.length) % DATA.stepOrder.length;
    const key = DATA.stepOrder[stepIdx];
    const st = DATA.steps[key];
    if (!st) return;

    for (let i = 0; i < bathyOverlays.length; i++) {
      const z = DATA.zones[i];
      if (z.pngs && z.pngs[key]) {
        bathyOverlays[i].setUrl(z.pngs[key]);
      }
      if (hillshadeOverlays[i] && z.hillshadePngs && z.hillshadePngs[key]) {
        hillshadeOverlays[i].setUrl(z.hillshadePngs[key]);
      }
    }
    document.getElementById('step-lbl').textContent = `${st.step_label} m`;
    if (legendOpen) renderLegend();
    savePrefs();
    if (notify) showToast(`Przedziały głębokości: co ${st.step_label} m`, 1500);
  }

  function cycleDepthStep() {
    applyDepthStepByIndex(stepIdx + 1, true);
  }

  function updateZoneSwitcherUI() {
    const sw = document.getElementById('zone-switcher');
    if (DATA.zones.length <= 1) {
      sw.classList.remove('visible');
      return;
    }
    sw.classList.add('visible');
    const z = DATA.zones[activeZoneIdx];
    document.getElementById('zone-name-lbl').textContent = z.name;
    document.getElementById('zone-idx-lbl').textContent = `${activeZoneIdx + 1}/${DATA.zones.length}`;
  }

  function focusZone(idx, notify = false) {
    if (!map || DATA.zones.length === 0) return;
    activeZoneIdx = ((idx % DATA.zones.length) + DATA.zones.length) % DATA.zones.length;
    const z = DATA.zones[activeZoneIdx];
    ensureDepthGrid(z);
    map.fitBounds(z.bounds, { padding: [36, 36], maxZoom: 19 });
    updateZoneSwitcherUI();
    savePrefs();
    if (notify) showToast(`${z.name} (${z.depthMin.toFixed(1)}–${z.depthMax.toFixed(1)} m)`, 1700);
  }

  function cycleZone() {
    focusZone(activeZoneIdx + 1, true);
  }

  function updateScaleBar() {
    if (!map) return;
    const center = map.getCenter();
    const p1 = map.latLngToContainerPoint(center);
    const p2 = L.point(p1.x + 100, p1.y);
    const dist100 = center.distanceTo(map.containerPointToLatLng(p2));
    if (!dist100 || dist100 <= 0) return;

    const pxPerMeterNow = 100.0 / dist100;
    const targetPx = 90;
    const rawMeters = targetPx / pxPerMeterNow;
    const niceSteps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 25000, 50000];
    let chosen = niceSteps[0];
    for (const s of niceSteps) {
      if (s <= rawMeters * 1.25) chosen = s;
    }
    const barPx = Math.max(34, Math.round(chosen * pxPerMeterNow));
    document.getElementById('scale-line').style.width = barPx + 'px';
    document.getElementById('scale-label').textContent =
      chosen >= 1000
        ? `${(chosen / 1000).toFixed(chosen % 1000 === 0 ? 0 : 1)} km`
        : `${chosen} m`;
  }

  // Screen Wake Lock (keeps screen on while GPS tracking is active on the water)
  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator && navigator.wakeLock && !wakeLockSentinel) {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => {
          wakeLockSentinel = null;
        });
      }
    } catch {
      // Ignore if denied or unsupported
    }
  }

  async function releaseWakeLock() {
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch {
      wakeLockSentinel = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && gpsActive) {
      acquireWakeLock();
    }
  });

  // Unified GPS (Native Capacitor Geolocation on Android + Web Geolocation in PWA/browser)
  function handleGpsPosition(pos) {
    if (!gpsActive || !pos || !pos.coords) return;
    btnGpsFab.classList.remove('locating');
    const { latitude, longitude, accuracy } = pos.coords;
    const ll = [latitude, longitude];
    const acc = accuracy || 10;

    if (!gpsCircle) {
      gpsCircle = L.circle(ll, {
        radius: acc,
        color: '#38bdf8',
        weight: 1.5,
        fillColor: '#38bdf8',
        fillOpacity: 0.16,
        interactive: false
      }).addTo(map);
    } else {
      gpsCircle.setLatLng(ll);
      gpsCircle.setRadius(acc);
    }

    if (!gpsMarker) {
      gpsMarker = L.circleMarker(ll, {
        radius: 7,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#2563eb',
        fillOpacity: 1,
        interactive: false
      }).addTo(map);
    } else {
      gpsMarker.setLatLng(ll);
    }

    updateGpsDepthAtLatLon(latitude, longitude);

    if (!gpsCenteredOnce) {
      gpsCenteredOnce = true;
      map.setView(ll, Math.max(map.getZoom(), 17));
      showToast(`GPS aktywny (±${Math.round(acc)} m)`, 2200);
    }
  }

  function handleGpsError(err) {
    stopGps(true);
    const msg = String(err?.message || '').toLowerCase();
    if (err?.code === 1 || msg.includes('denied') || msg.includes('permission')) {
      if (!isNative && (location.protocol === 'file:' || !window.isSecureContext)) {
        showToast('Przeglądarka blokuje GPS dla pliku lokalnego (wymaga HTTPS).', 4500);
      } else {
        showToast('Brak zgody na lokalizację GPS. Włącz uprawnienia w ustawieniach.', 3500);
      }
    } else if (msg.includes('disabled') || msg.includes('location services')) {
      showToast('Włącz lokalizację (GPS) w ustawieniach telefonu.', 3500);
    } else if (err?.code === 2) {
      showToast('Nie udało się ustalić pozycji GPS.', 3000);
    } else {
      showToast('Przekroczono czas oczekiwania na sygnał GPS.', 3000);
    }
  }

  async function stopGps(silent = false) {
    const watchId = gpsWatchId;
    const wasNative = gpsWatchIsNative;
    gpsWatchId = null;
    gpsWatchIsNative = false;
    gpsActive = false;
    gpsCenteredOnce = false;

    btnGpsFab.classList.remove('active', 'locating');
    gpsDepthChip.classList.remove('visible');
    releaseWakeLock();

    if (watchId !== null) {
      try {
        if (wasNative && nativePlugins.Geolocation) {
          await nativePlugins.Geolocation.clearWatch({ id: watchId });
        } else if (navigator.geolocation) {
          navigator.geolocation.clearWatch(watchId);
        }
      } catch {
        // Ignore watch clear failures
      }
    }

    if (map) {
      if (gpsCircle) {
        map.removeLayer(gpsCircle);
        gpsCircle = null;
      }
      if (gpsMarker) {
        map.removeLayer(gpsMarker);
        gpsMarker = null;
      }
    }
    if (!silent) showToast('Wyłączono śledzenie GPS', 1500);
  }

  async function toggleGps() {
    if (!map) return;
    if (gpsActive || gpsWatchId !== null) {
      await stopGps();
      return;
    }

    const useNativeGeo = isNative && Boolean(nativePlugins.Geolocation);
    if (!useNativeGeo && !navigator.geolocation) {
      showToast('Twoje urządzenie nie obsługuje GPS.', 3000);
      return;
    }

    gpsActive = true;
    gpsCenteredOnce = false;
    btnGpsFab.classList.add('active', 'locating');
    showToast('Szukam sygnału GPS...', 2200);
    acquireWakeLock();

    if (useNativeGeo) {
      try {
        const Geo = nativePlugins.Geolocation;
        const perm = await Geo.checkPermissions();
        if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
          const req = await Geo.requestPermissions({ permissions: ['location', 'coarseLocation'] });
          if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
            handleGpsError({ code: 1, message: 'permission denied' });
            return;
          }
        }
        if (!gpsActive) return;

        gpsWatchIsNative = true;
        gpsWatchId = await Geo.watchPosition(
          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 3000,
            minimumUpdateInterval: 2000
          },
          (pos, err) => {
            if (err) {
              handleGpsError(err);
              return;
            }
            if (pos) handleGpsPosition(pos);
          }
        );
      } catch (err) {
        handleGpsError(err);
      }
      return;
    }

    gpsWatchIsNative = false;
    gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => handleGpsPosition(pos),
      (err) => handleGpsError(err),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }

  // Distance measurement
  function setMeasureMode(on) {
    measureActive = on;
    viewport.classList.toggle('measuring', on);
    btnMeasureFab.classList.toggle('active', on);
    if (map) {
      if (on) map.doubleClickZoom.disable();
      else map.doubleClickZoom.enable();
    }
    if (on) {
      setLegendOpen(false);
      measureBar.classList.add('visible');
      document.body.classList.add('measure-open');
    } else {
      measureHoverLatLng = null;
      if (measurePts.length === 0) {
        measureBar.classList.remove('visible');
        document.body.classList.remove('measure-open');
      }
    }
    renderMeasureOverlay();
  }

  function toggleMeasureMode() {
    if (measureActive) exitMeasureMode();
    else setMeasureMode(true);
  }

  function exitMeasureMode() {
    measurePts = [];
    measureHoverLatLng = null;
    setMeasureMode(false);
  }

  function clearMeasure() {
    measurePts = [];
    measureHoverLatLng = null;
    renderMeasureOverlay();
  }

  function undoMeasurePoint() {
    if (measurePts.length > 0) {
      measurePts.pop();
      renderMeasureOverlay();
    }
  }

  function addMeasurePoint(lat, lon) {
    measurePts.push([lat, lon]);
    measureBar.classList.add('visible');
    document.body.classList.add('measure-open');
    renderMeasureOverlay();
  }

  function renderMeasureOverlay() {
    if (!map) return;
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    measureSvg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);

    if (measurePts.length === 0) {
      measureSvg.innerHTML = '';
      measureLabelsEl.innerHTML = '';
      document.getElementById('measure-total').textContent = '0.0 m';
      document.getElementById('measure-hint').textContent = 'Dotknij punktów na mapie';
      return;
    }

    const screenPts = measurePts.map(([lat, lon]) => {
      const p = map.latLngToContainerPoint([lat, lon]);
      return [p.x, p.y];
    });

    const svgParts = [];
    const labelsHtml = [];
    let totalDist = 0.0;
    let lastSegDist = 0.0;

    if (screenPts.length >= 2) {
      const ptsAttr = screenPts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
      svgParts.push(
        `<polyline points="${ptsAttr}" fill="none" stroke="rgba(0,0,0,0.75)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />`
      );
      svgParts.push(
        `<polyline points="${ptsAttr}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />`
      );

      for (let i = 1; i < measurePts.length; i++) {
        const segM = haversineMeters(
          measurePts[i - 1][0],
          measurePts[i - 1][1],
          measurePts[i][0],
          measurePts[i][1]
        );
        totalDist += segM;
        lastSegDist = segM;

        const pA = screenPts[i - 1];
        const pB = screenPts[i];
        const segPx = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
        if (segPx > 42 || measurePts.length === 2) {
          const midX = (pA[0] + pB[0]) / 2;
          const midY = (pA[1] + pB[1]) / 2;
          if (midX >= -40 && midX <= vw + 40 && midY >= -40 && midY <= vh + 40) {
            labelsHtml.push(
              `<div class="m-seg-label" style="left:${midX.toFixed(1)}px;top:${midY.toFixed(1)}px;">${formatDist(segM)}</div>`
            );
          }
        }
      }
    }

    let previewDist = 0.0;
    if (measureActive && measureHoverLatLng && screenPts.length >= 1) {
      const lastScreen = screenPts[screenPts.length - 1];
      const hp = map.latLngToContainerPoint(measureHoverLatLng);
      previewDist = haversineMeters(
        measurePts[measurePts.length - 1][0],
        measurePts[measurePts.length - 1][1],
        measureHoverLatLng[0],
        measureHoverLatLng[1]
      );
      if (Math.hypot(hp.x - lastScreen[0], hp.y - lastScreen[1]) > 14) {
        svgParts.push(
          `<line x1="${lastScreen[0].toFixed(1)}" y1="${lastScreen[1].toFixed(1)}" x2="${hp.x.toFixed(1)}" y2="${hp.y.toFixed(1)}" stroke="rgba(0,0,0,0.65)" stroke-width="4" stroke-dasharray="6,6" />`
        );
        svgParts.push(
          `<line x1="${lastScreen[0].toFixed(1)}" y1="${lastScreen[1].toFixed(1)}" x2="${hp.x.toFixed(1)}" y2="${hp.y.toFixed(1)}" stroke="#38bdf8" stroke-width="2" stroke-dasharray="6,6" />`
        );
        const midX = (lastScreen[0] + hp.x) / 2;
        const midY = (lastScreen[1] + hp.y) / 2;
        labelsHtml.push(
          `<div class="m-seg-label preview" style="left:${midX.toFixed(1)}px;top:${midY.toFixed(1)}px;">+${formatDist(previewDist)}</div>`
        );
      }
    }

    for (let i = 0; i < screenPts.length; i++) {
      const [sx, sy] = screenPts[i];
      const fill = i === 0 ? '#2ecc71' : i === screenPts.length - 1 ? '#1d6fa5' : '#ffffff';
      svgParts.push(
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="6" fill="${fill}" stroke="#111111" stroke-width="2" />`
      );
      svgParts.push(
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.2" fill="${fill}" stroke="#ffffff" stroke-width="1.4" />`
      );
    }

    if (screenPts.length >= 3) {
      const last = screenPts[screenPts.length - 1];
      labelsHtml.push(
        `<div class="m-seg-label total-tag" style="left:${last[0].toFixed(1)}px;top:${last[1].toFixed(1)}px;">Razem: ${formatDist(totalDist)}</div>`
      );
    }

    measureSvg.innerHTML = svgParts.join('');
    measureLabelsEl.innerHTML = labelsHtml.join('');

    document.getElementById('measure-total').textContent = formatDist(totalDist);
    if (measurePts.length === 1) {
      document.getElementById('measure-hint').textContent =
        previewDist > 0 ? `Do kursora: ${formatDist(previewDist)}` : 'Dotknij drugiego punktu';
    } else if (measurePts.length === 2) {
      document.getElementById('measure-hint').textContent = '2 pkt (dodaj kolejne lub zamknij)';
    } else {
      document.getElementById('measure-hint').textContent =
        `${measurePts.length} pkt | ost.: ${formatDist(lastSegDist)}`;
    }
  }

  // Native Android integrations (StatusBar, SplashScreen, Hardware Back Button)
  async function initNativeIntegrations() {
    if (!isNative) return;

    if (nativePlugins.StatusBar) {
      try {
        await nativePlugins.StatusBar.setStyle({ style: 'DARK' });
        await nativePlugins.StatusBar.setBackgroundColor({ color: '#14171c' });
      } catch {
        // Ignore on unsupported Android versions
      }
    }

    if (nativePlugins.App) {
      try {
        nativePlugins.App.addListener('backButton', () => {
          if (legendOpen) {
            setLegendOpen(false);
            return;
          }
          if (measureActive) {
            exitMeasureMode();
            return;
          }
          const now = Date.now();
          if (now - lastBackPress < 2000) {
            nativePlugins.App.exitApp();
          } else {
            lastBackPress = now;
            showToast('Naciśnij ponownie, aby zamknąć aplikację', 1800);
          }
        });
      } catch {
        // Ignore listener setup error
      }
    }

    if (nativePlugins.SplashScreen) {
      try {
        await nativePlugins.SplashScreen.hide();
      } catch {
        // Ignore
      }
    }
  }

  // PWA Service Worker & Install prompt (only for browser / PWA, skipped in Capacitor APK)
  function initPwa() {
    if (isNative) return;

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
          // SW registration can fail on file:// or insecure HTTP; app still works
        });
      });
    }

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

    if (!isStandalone) {
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        try {
          if (sessionStorage.getItem('pzw_install_dismissed') === '1') return;
        } catch {
          // ignore
        }
        installBanner.classList.add('visible');
        document.body.classList.add('install-open');
      });

      window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        installBanner.classList.remove('visible');
        document.body.classList.remove('install-open');
        showToast('Aplikacja została zainstalowana!', 2500);
      });
    }
  }

  async function triggerPwaInstall() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch {
      // ignore
    }
    deferredInstallPrompt = null;
    installBanner.classList.remove('visible');
    document.body.classList.remove('install-open');
  }

  function dismissInstallBanner() {
    installBanner.classList.remove('visible');
    document.body.classList.remove('install-open');
    try {
      sessionStorage.setItem('pzw_install_dismissed', '1');
    } catch {
      // ignore
    }
  }

  function bindUIEvents() {
    document.getElementById('btn-basemap').addEventListener('click', cycleBasemap);
    document.getElementById('btn-step').addEventListener('click', cycleDepthStep);
    btn3d.addEventListener('click', toggleHillshade3D);
    btnMeasureFab.addEventListener('click', toggleMeasureMode);
    btnGpsFab.addEventListener('click', toggleGps);
    readoutPill.addEventListener('click', toggleLegend);
    document.getElementById('btn-zone-cycle').addEventListener('click', cycleZone);
    document.getElementById('btn-measure-undo').addEventListener('click', undoMeasurePoint);
    document.getElementById('btn-measure-clear').addEventListener('click', clearMeasure);
    document.getElementById('btn-measure-close').addEventListener('click', exitMeasureMode);
    document.getElementById('btn-install-now').addEventListener('click', triggerPwaInstall);
    document.getElementById('btn-install-dismiss').addEventListener('click', dismissInstallBanner);

    const alphaSlider = document.getElementById('alpha-slider');
    alphaSlider.addEventListener('input', (e) => {
      const pct = parseInt(e.target.value, 10);
      document.getElementById('alpha-val').textContent = pct + '%';
      currentAlpha = pct / 100.0;
      for (const ov of bathyOverlays) ov.setOpacity(currentAlpha);
      applyHillshadeState(false);
    });

    // Prevent map clicks/drags through floating HUD controls
    if (typeof L !== 'undefined' && L.DomEvent) {
      const overlayIds = [
        'top-bar',
        'readout-pill',
        'legend-popover',
        'zone-switcher',
        'measure-bar',
        'opacity-dock',
        'install-banner'
      ];
      for (const id of overlayIds) {
        const el = document.getElementById(id);
        if (el) {
          L.DomEvent.disableClickPropagation(el);
          L.DomEvent.disableScrollPropagation(el);
        }
      }
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (legendOpen) {
          e.preventDefault();
          setLegendOpen(false);
          return;
        }
        if (measureActive) {
          e.preventDefault();
          exitMeasureMode();
          return;
        }
      }
      if (
        measureActive &&
        (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        undoMeasurePoint();
      }
    });

    window.addEventListener('online', () => {
      updateOnlineStatus();
      showToast('Połączenie z internetem przywrócone', 2000);
    });
    window.addEventListener('offline', () => {
      updateOnlineStatus();
      showToast('Tryb offline — mapy batymetryczne działają nadal', 2600);
    });
    updateOnlineStatus();
  }

  async function initApp() {
    bindUIEvents();
    initPwa();

    if (typeof L === 'undefined') {
      showFatalError('Nie udało się załadować silnika mapy Leaflet.');
      return;
    }

    try {
      const res = await fetch('./data/manifest.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      DATA = await res.json();
    } catch (err) {
      showFatalError(`Nie udało się wczytać danych batymetrycznych (${err.message}).`);
      return;
    }

    const prefs = loadPrefs();
    basemapIdx = Math.max(
      0,
      DATA.basemapList.findIndex((b) => b.id === (prefs.basemapId || DATA.defaultBasemap))
    );
    stepIdx = Math.max(
      0,
      DATA.stepOrder.indexOf(prefs.stepKey || DATA.defaultStepKey)
    );
    hillshadeOn =
      typeof prefs.hillshadeOn === 'boolean' ? prefs.hillshadeOn : Boolean(DATA.initHillshade);
    currentAlpha =
      typeof prefs.alpha === 'number' && prefs.alpha >= 0 && prefs.alpha <= 1
        ? prefs.alpha
        : DATA.initAlpha;

    const savedZoneIdx =
      prefs.zoneId !== undefined ? DATA.zones.findIndex((z) => z.id === prefs.zoneId) : 0;
    activeZoneIdx = savedZoneIdx >= 0 ? savedZoneIdx : 0;

    // Sync slider UI with restored alpha
    const alphaPct = Math.round(currentAlpha * 100);
    document.getElementById('alpha-slider').value = String(alphaPct);
    document.getElementById('alpha-val').textContent = alphaPct + '%';

    map = L.map('map', {
      center: [50.417, 19.4],
      zoom: 15,
      zoomControl: false,
      maxZoom: 22,
      minZoom: 3,
      doubleClickZoom: true,
      attributionControl: true
    });
    map.attributionControl.setPosition('bottomright');

    basemapLayers = {
      google_sat: L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
        maxNativeZoom: 20,
        maxZoom: 22,
        attribution: 'Google'
      }),
      geoportal_standard: L.tileLayer.wms(
        'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/StandardResolution',
        {
          layers: 'Raster',
          format: 'image/jpeg',
          transparent: false,
          version: '1.1.1',
          maxZoom: 22,
          attribution: 'Geoportal'
        }
      )
    };

    const initKey = DATA.stepOrder[stepIdx];
    bathyOverlays = DATA.zones.map((z) =>
      L.imageOverlay(z.pngs[initKey], z.bounds, {
        opacity: currentAlpha,
        interactive: false
      }).addTo(map)
    );

    hillshadeOverlays = DATA.zones.map((z) => {
      const hsUrl = z.hillshadePngs ? z.hillshadePngs[initKey] : '';
      if (!hsUrl) return null;
      const hsOp = hillshadeOn
        ? Math.min(1.0, currentAlpha * (DATA.hillshadeStrength || 1.0))
        : 0.0;
      return L.imageOverlay(hsUrl, z.bounds, {
        opacity: hsOp,
        interactive: false,
        className: 'hs-3d-layer'
      }).addTo(map);
    });

    map.on('mousemove', (e) => {
      const { lat, lng } = e.latlng;
      updateReadoutAtLatLon(lat, lng);
      if (measureActive && measurePts.length >= 1) {
        measureHoverLatLng = [lat, lng];
        renderMeasureOverlay();
      }
    });

    map.on('click', (e) => {
      const { lat, lng } = e.latlng;
      if (legendOpen) setLegendOpen(false);
      updateReadoutAtLatLon(lat, lng);
      if (measureActive) addMeasurePoint(lat, lng);
    });

    map.on('contextmenu', (e) => {
      if (measureActive) {
        if (e.originalEvent) e.originalEvent.preventDefault();
        undoMeasurePoint();
      }
    });

    map.on('move zoom viewreset resize', () => {
      updateScaleBar();
      renderMeasureOverlay();
    });

    applyBasemapByIndex(basemapIdx, false);
    applyDepthStepByIndex(stepIdx, false);
    applyHillshadeState(false);
    updateZoneSwitcherUI();
    renderLegend();

    if (DATA.zones.length > 0) {
      focusZone(activeZoneIdx, false);
      updateScaleBar();
      preloadAllDepthGrids();
      if (DATA.zones.length > 1) {
        showToast(
          `Wczytano ${DATA.zones.length} zbiorniki — przełączaj w prawym górnym rogu`,
          2800
        );
      }
    }

    loadingOverlay.classList.add('hidden');
    await initNativeIntegrations();
  }

  initApp();
})();
