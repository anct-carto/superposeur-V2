// ===========================================================================
// MAP.JS — Carte interactive MapLibre (Optimisée)
// Raphaël Roumeau — Juin 2026
// ===========================================================================

// ---------------------------------------------------------------------------
// ÉTAT GLOBAL
// ---------------------------------------------------------------------------

let _communesRef = []; // features GeoJSON d'origine (une par commune)
let programmesOrdonnes = [];
const couleursParProg  = {};
let   programmesActifs = new Set();
let   filtreGeo        = null;
const fondsActifs = new Set(['ign']);
const _visibiliteIgn = {};   // id de couche du Plan IGN -> visibilité d'origine ('visible' / 'none')
const _layersPointsTop = []; // identifiants des couches "points" à garder toujours au sommet
const _cacheGeoJSON     = {};
let   panelOpen = false;
let _communesFiltrees = null;        // null = aucun filtre (France entière)

// ---------------------------------------------------------------------------
// INITIALISATION MAPLIBRE
// ---------------------------------------------------------------------------

const map = new maplibregl.Map({
    container: 'map',
    preserveDrawingBuffer: true,
    style: { version: 8, sources: {}, layers: [] },
    center: [2.35, 46.8],
    zoom: 5,
    maxZoom: 11,
});

map.addControl(new maplibregl.NavigationControl(), 'bottom-right');
map.addControl(new maplibregl.FullscreenControl(), 'bottom-right');
map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-right');

lucide.createIcons();

// ---------------------------------------------------------------------------
// ÉLÉMENTS DOM
// ---------------------------------------------------------------------------

const sliderTab = document.getElementById('slider-tab');
const panel = document.getElementById('panel');
const ctrlRight = document.getElementById('ctrl-top-right');
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');
const btnReset = document.getElementById('btn-reset');

// ---------------------------------------------------------------------------
// FONCTIONS UTILITAIRES
// ---------------------------------------------------------------------------





function _remonterCouchesAuSommet() {
    _layersPointsTop.forEach(id => {
        if (map.getLayer(id)) map.moveLayer(id);
    });
}

function appliquerFiltre() {
    reconstruirePoints();

    programmesOrdonnes.forEach((prog, i) => {
        const id = `prog-${i}`;
        if (!map.getLayer(id)) return;

        if (!programmesActifs.has(prog)) {
            map.setFilter(id, ['literal', false]);
            return;
        }
        const filtreProg = ['==', ['get', 'prog'], prog];
        map.setFilter(id, filtreGeo ? ['all', filtreProg, filtreGeo] : filtreProg);
    });
    COUCHES_TERRITORIALISABLES.forEach(key => {
        const layerId = `lyr-${key}`;
        if (map.getLayer(layerId)) map.setFilter(layerId, filtreGeo || null);
    });
}

function togglePanelOpen() {
    panelOpen = !panelOpen;
    panel.classList.toggle('open', panelOpen);
    sliderTab.innerHTML = `<i data-lucide="${panelOpen ? 'chevron-right' : 'chevron-left'}"></i>`;
    lucide.createIcons({ context: sliderTab });
    sliderTab.style.right = panelOpen ? `${PANEL_W}px` : '0';
    ctrlRight.style.right = panelOpen ? `${PANEL_W + 16}px` : '16px';
    setTimeout(() => { map.resize(); resizeCharts(); }, 220);
}

function updateChartsForActivePrograms() {
    if (typeof updateChartsWithActivePrograms !== 'undefined') {
        updateChartsWithActivePrograms();
    }
}

const ESPACE_POINTS_PX = 2 * RAYON_BASE + 4;

function reconstruirePoints() {
    const src = map.getSource('communes');
    if (!src) return;

    const ordre = new Map(programmesOrdonnes.map((p, i) => [p, i]));
    const features = [];

    for (const f of _communesRef) {
        const lp = f.properties.liste_programmes;
        const aQpv = !!String(f.properties.id_qp ?? '').trim();

        // Programmes distincts : 1 programme = 1 point, même s'il y a plusieurs sites
        const actifs = [...new Set(aQpv ? [...lp, 'qpv'] : lp)]
            .filter(p => programmesActifs.has(p) && ordre.has(p))
            .sort((a, b) => ordre.get(a) - ordre.get(b));
        const n = actifs.length;
        if (n === 0) continue;

        const creer = (prog, coords) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: coords },
            properties: { ...f.properties, prog, id_point: idsSites(f.properties, prog).join(' ; ') },
        });

        if (n === 1) {
            features.push(creer(actifs[0], f.geometry.coordinates));
            continue;
        }

        const pt = map.project(f.geometry.coordinates);
        const R = ESPACE_POINTS_PX / (2 * Math.sin(Math.PI / n));
        actifs.forEach((prog, k) => {
            const a = -Math.PI / 2 + (k / n) * Math.PI * 2;
            const ll = map.unproject([pt.x + R * Math.cos(a), pt.y + R * Math.sin(a)]);
            features.push(creer(prog, [ll.lng, ll.lat]));
        });
    }
    src.setData({ type: 'FeatureCollection', features });
}

// ---------------------------------------------------------------------------
// FOND DE CARTE : Plan IGN vectoriel (grisé) + satellite raster
// ---------------------------------------------------------------------------

const RE_COULEUR = /^(#[0-9a-f]{3,8}|rgba?\(.+\)|hsla?\(.+\))$/i;
const _ctxCouleur = document.createElement('canvas').getContext('2d');

/** Convertit n'importe quelle couleur CSS valide en [r, g, b, a]. */
function _rgbaDe(couleur) {
    _ctxCouleur.fillStyle = couleur;
    const v = _ctxCouleur.fillStyle;   // '#rrggbb' ou 'rgba(r, g, b, a)'
    if (v[0] === '#') {
        return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16), 1];
    }
    const m = v.match(/[\d.]+/g).map(Number);
    return [m[0], m[1], m[2], m[3] ?? 1];
}

/** Rapproche une couleur de son équivalent gris (mix : 0 à 1). */
function _griserCouleur(couleur, mix) {
    const [r, g, b, a] = _rgbaDe(couleur);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const f = v => Math.round(v + (lum - v) * mix);
    return `rgba(${f(r)},${f(g)},${f(b)},${a})`;
}

/** Applique fn à toutes les couleurs trouvées dans une valeur de style (simple ou expression). */
function _transformerCouleurs(val, fn) {
    if (typeof val === 'string') return RE_COULEUR.test(val.trim()) ? fn(val) : val;
    if (Array.isArray(val)) return val.map(v => _transformerCouleurs(v, fn));
    if (val && typeof val === 'object') {
        return Object.fromEntries(Object.entries(val).map(([k, v]) => [k, _transformerCouleurs(v, fn)]));
    }
    return val;
}

async function _appliquerStyleBase() {
    const vec = FONDS_CARTE.ignvec;
    const style = await fetch(vec.style).then(r => r.json());

    // 1. Sources vectorielles : schéma xyz obligatoire avec MapLibre
    Object.values(style.sources).forEach(s => {
        if (s.type === 'vector') { s.scheme = 'xyz'; s.attribution = vec.attribution; }
    });

    // 2. Masquage + désaturation des couches du Plan IGN vectoriel
    style.layers.forEach(l => {
        if (vec.masquer?.some(motif => new RegExp(motif, 'i').test(l.id))) {
            l.layout = { ...l.layout, visibility: 'none' };
        }
        if (l.paint && vec.desaturation) {
            Object.keys(l.paint).forEach(k => {
                if (k.endsWith('-color')) {
                    l.paint[k] = _transformerCouleurs(l.paint[k], c => _griserCouleur(c, vec.desaturation));
                }
            });
        }
        _visibiliteIgn[l.id] = l.layout?.visibility ?? 'visible';

        // Le vectoriel n'est visible au départ que s'il est le fond actif
        if (!fondsActifs.has('ignvec')) l.layout = { ...l.layout, visibility: 'none' };
    });

    // 3. Fonds raster (WMTS), placés sous le vectoriel
    Object.entries(FONDS_CARTE).forEach(([cle, f]) => {
        if (f.type !== 'raster') return;
        style.sources[`fond-src-${cle}`] = {
            type: 'raster', tiles: f.tiles, tileSize: 256, attribution: f.attribution,
        };
        style.layers.unshift({
            id:     `fond-${cle}`,
            type:   'raster',
            source: `fond-src-${cle}`,
            layout: { visibility: fondsActifs.has(cle) ? 'visible' : 'none' },
        });
    });

    // 4. Charge le style et attend qu'il soit prêt
    const pret = new Promise(resolve => map.once('style.load', resolve));
    map.setStyle(style, { diff: false });
    await pret;
}

// ---------------------------------------------------------------------------
// INITIALISATION PRINCIPALE
// ---------------------------------------------------------------------------

async function initApp() {
    const splash = document.getElementById('splash');
    const errorText = document.getElementById('error-text');

    try {
        await _appliquerStyleBase();
        await fetch(`${API_URL}/api/init`).then(r => r.json());
        const { programmes } = await fetch(`${API_URL}/api/programmes`).then(r => r.json());
        const geojson = await fetch(`${API_URL}/api/communes`).then(r => r.json());

        programmesOrdonnes = programmes.filter(p => !(p in PROGRAMMES_COUCHES));
        if (!programmesOrdonnes.includes('qpv')) programmesOrdonnes.push('qpv'); // programme virtuel, basé sur id_qp
        programmesOrdonnes.forEach(prog => {
            couleursParProg[prog] = (PROGRAMMES_META[prog] ?? {}).couleur ?? PALETTE[Object.keys(PROGRAMMES_META).indexOf(prog) % PALETTE.length];
        });

        // Normaliser liste_programmes
        geojson.features.forEach(f => {
            let lp = f.properties.liste_programmes;
            if (typeof lp === 'string') {
                try { lp = JSON.parse(lp); } catch { lp = JSON.parse(lp.replace(/'/g, '"')); }
            }
            f.properties.liste_programmes = Array.isArray(lp) ? lp : [];
        });

        _communesRef = geojson.features;
        map.addSource('communes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        _ajouterLayersConcentriques();
        _initialiserHandlers();
        construireLégende();
        construirePanneauCouches();
        appliquerFiltre();
        fetchDonneesTerritoire('', 'france', 'France');

        splash.style.opacity = '0';
        splash.style.pointerEvents = 'none';
    } catch (err) {
        errorText.style.display = 'block';
        errorText.textContent = '⚠️ Erreur lors du chargement. Veuillez rafraîchir la page.';
        console.error(err);
    }
}

map.on('load', initApp);
map.on('zoomend', reconstruirePoints);

// ---------------------------------------------------------------------------
// AJOUT DES LAYERS
// ---------------------------------------------------------------------------

function _ajouterLayersConcentriques() {
    programmesOrdonnes.forEach((prog, i) => {
        const id = `prog-${i}`;
        map.addLayer({
            id,
            type: 'circle',
            source: 'communes',
            filter: ['literal', false],
            paint: {
                'circle-radius': RAYON_BASE,
                'circle-color': couleursParProg[prog],
                'circle-opacity': 1,
                'circle-stroke-width': 0.8,
                'circle-stroke-color': '#ffffff',
            },
        });
        _layersPointsTop.push(id);
    });
}

// ---------------------------------------------------------------------------
// INITIALISATION DES HANDLERS
// ---------------------------------------------------------------------------

function _initialiserHandlers() {
    programmesOrdonnes.forEach((_, i) => {
        const id = `prog-${i}`;
        _coucheClicHandlers[id] = (f, e) => _gererClickProgramme(f, e, id);
        map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    });
}

let _popupProgramme = null;   // ← à placer juste avant la fonction

function _gererClickProgramme(f, e, id) {
    const insee = f.properties.insee_com;
    const lib_com = f.properties.lib_com || insee;
    const prog = f.properties.prog;

    // Ferme le popup précédent sans déclencher son retour à l'état de base
    if (_popupProgramme) {
        _popupProgramme._ignorerClose = true;
        _popupProgramme.remove();
    }

    const popup = new maplibregl.Popup({ maxWidth: '260px' })
        .setLngLat(f.geometry.coordinates)
        .setHTML(`<strong style="color:${couleursParProg[prog]}">${(PROGRAMMES_META[prog] ?? {}).nom ?? prog}</strong>
            <table style="margin-top:6px;width:100%;border-collapse:collapse;font-size:12px">
                <tr><th>Code INSEE</th><td>${insee}</td></tr>
                <tr><th>Commune</th><td>${lib_com}</td></tr>
                <tr><th>Identifiants</th><td style="max-height:90px;overflow:auto;display:block;word-break:break-word">${f.properties.id_point || '—'}</td></tr>
            </table>`)
        .addTo(map);

    popup.on('close', () => {
        if (popup._ignorerClose) return;
        _popupProgramme = null;
        _revenirAuTerritoireDeRecherche();
    });
    _popupProgramme = popup;

    fetchDonneesTerritoire(insee, 'commune', lib_com);
}

// ---------------------------------------------------------------------------
// LÉGENDE (PROGRAMMES + DISPOSITIFS)
// ---------------------------------------------------------------------------

function construireLégende() {
    const legende = document.getElementById('legende');
    legende.querySelectorAll('.legende-groupe, .legende-item').forEach(el => el.remove());

    // Regroupement unique (cercles + polygones confondus)
    const groupes = {};
    Object.entries(PROGRAMMES_META).forEach(([key, meta]) => {
        (groupes[meta.groupe] ??= []).push(key);
    });

    // Tri alphabétique : groupes, puis programmes à l'intérieur de chaque groupe
    const nomsGroupesTries = Object.keys(groupes).sort((a, b) =>
        a.localeCompare(b, 'fr', { sensitivity: 'base' })
    );
    nomsGroupesTries.forEach(g => {
        groupes[g].sort((a, b) =>
            PROGRAMMES_META[a].nom.localeCompare(PROGRAMMES_META[b].nom, 'fr', { sensitivity: 'base' })
        );
    });

    // Bouton "Tous sélectionner"
    const btnTous = document.createElement('div');
    btnTous.style.cssText = 'margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid #eee';
    btnTous.innerHTML = '<button id="btn-tous-programmes" style="width:auto;padding:8px;background:var(--color-bg-hover);border:1px solid var(--color-border);border-radius:4px;cursor:pointer;font-size:13px;color:var(--color-accent);font-weight:600;transition:background 0.15s ease">Tous sélectionner</button>';
    legende.appendChild(btnTous);

    const btnTousProgr = document.getElementById('btn-tous-programmes');
    const sontTousSelectionnes = () =>
        Object.entries(PROGRAMMES_META).every(([key, meta]) =>
            meta.type === 'cercle' ? programmesActifs.has(key) : !!map.getSource(`src-${key}`)
        );
    const updateBtnText = () => {
        btnTousProgr.textContent = sontTousSelectionnes() ? 'Tous désélectionner' : 'Tous sélectionner';
    };

    btnTousProgr.addEventListener('click', async () => {
        const activer = !sontTousSelectionnes();
        for (const [key, meta] of Object.entries(PROGRAMMES_META)) {
            const checkbox = legende.querySelector(`input[value="${key}"]`);
            if (meta.type === 'cercle') {
                activer ? programmesActifs.add(key) : programmesActifs.delete(key);
                if (checkbox) checkbox.checked = activer;
            } else {
                if (checkbox) checkbox.checked = activer;
                const sourceId = `src-${key}`, layerId = `lyr-${key}`;
                if (activer) await _chargerCoucheProgramme(key, sourceId, layerId, meta.couleur);
                else _retirerCouche(sourceId, layerId);
            }
        }
        appliquerFiltre();
        updateChartsForActivePrograms();
        updateBtnText();
    });

    // Construction des groupes et de leurs items
    nomsGroupesTries.forEach(nomGroupe => {
        const titreEl = document.createElement('p');
        titreEl.className = 'legende-groupe';
        titreEl.innerHTML = `<i data-lucide="${GROUPES_ICONES[nomGroupe] ?? 'circle'}"></i>${nomGroupe}`;
        legende.appendChild(titreEl);

        groupes[nomGroupe].forEach(key => {
            const meta = PROGRAMMES_META[key];
            const item = document.createElement('label');
            item.className = 'legende-item';
            const style = meta.type === 'cercle' ? `background:${meta.couleur}` : _stylePastille(key, meta);
            item.innerHTML = `<input type="checkbox" value="${key}"><span class="legende-carre" style="${style}"></span><span class="legende-label">${meta.nom}</span>`;

            item.querySelector('input').addEventListener('change', async e => {
                if (meta.type === 'cercle') {
                    e.target.checked ? programmesActifs.add(key) : programmesActifs.delete(key);
                    appliquerFiltre();
                    updateChartsForActivePrograms();
                } else {
                    const sourceId = `src-${key}`, layerId = `lyr-${key}`;
                    e.target.checked
                        ? await _chargerCoucheProgramme(key, sourceId, layerId, meta.couleur)
                        : _retirerCouche(sourceId, layerId);
                }
                updateBtnText();
            });
            legende.appendChild(item);
        });
    });

    lucide.createIcons({ context: legende });
}

// ---------------------------------------------------------------------------
// PANNEAU COUCHES
// ---------------------------------------------------------------------------

function construirePanneauCouches() {
    const panneau = document.getElementById('panneau-couches');
    panneau.innerHTML = '';

    const titreFond = document.createElement('p');
    titreFond.className = 'legende-groupe';
    titreFond.innerHTML = '<i data-lucide="map"></i>Fonds de carte';
    panneau.appendChild(titreFond);

    Object.entries(FONDS_CARTE).forEach(([key, meta]) => {
        const item = document.createElement('label');
        item.className = 'legende-item';
        item.innerHTML = `<input type="checkbox" value="${key}" ${fondsActifs.has(key) ? 'checked' : ''}><span class="legende-miniature fond-${key}"></span><span class="legende-label">${meta.nom}</span>`;
        item.querySelector('input').addEventListener('change', e => {
            if (e.target.checked) {
                panneau.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                    if (cb !== e.target && Object.keys(FONDS_CARTE).includes(cb.value)) {
                        cb.checked = false;
                        _toggleFond(cb.value, false);
                    }
                });
            }
            _toggleFond(key, e.target.checked);
        });
        panneau.appendChild(item);
    });

    _ajouterSectionCouches(panneau, 'Périmètres', 'land-plot', PERIMETRES_COUCHES, _chargerCoucheProgramme);
    _ajouterSectionCouches(panneau, 'Limites administratives', 'scan', LIMITES_ADMIN, _chargerCoucheAdmin);

    lucide.createIcons({ context: panneau });
}

function _ajouterSectionCouches(panneau, titre, icone, catalogue, chargerFn) {
    const titreEl = document.createElement('p');
    titreEl.className = 'legende-groupe';
    titreEl.innerHTML = `<i data-lucide="${icone}"></i>${titre}`;
    panneau.appendChild(titreEl);

    Object.entries(catalogue).forEach(([key, meta]) => {
        const item = document.createElement('label');
        item.className = 'legende-item';
        item.innerHTML = `<input type="checkbox" value="${key}"><span class="legende-carre" style="${_stylePastille(key, meta)}"></span><span class="legende-label">${meta.nom}</span>`;
        item.querySelector('input').addEventListener('change', async e => {
            const sourceId = `src-${key}`;
            const layerId = `lyr-${key}`;
            e.target.checked ? await chargerFn(key, sourceId, layerId, meta.couleur) : _retirerCouche(sourceId, layerId);
        });
        panneau.appendChild(item);
    });
}

// ---------------------------------------------------------------------------
// UTILITAIRES COUCHES
// ---------------------------------------------------------------------------

function _toggleFond(cle, visible) {
    if (FONDS_CARTE[cle].type === 'vecteur') {
        Object.keys(_visibiliteIgn).forEach(id => {
            if (map.getLayer(id)) {
                map.setLayoutProperty(id, 'visibility', visible ? _visibiliteIgn[id] : 'none');
            }
        });
    } else if (map.getLayer(`fond-${cle}`)) {
        map.setLayoutProperty(`fond-${cle}`, 'visibility', visible ? 'visible' : 'none');
    }
    visible ? fondsActifs.add(cle) : fondsActifs.delete(cle);
}

function _stylePastille(key, meta) {
    return COUCHES_CONTOUR.has(key) ? `background:transparent;border:2px solid ${meta.couleur}` : `background:${meta.couleur};opacity:0.6`;
}

async function _fetchGeoJSON(url) {
    if (!_cacheGeoJSON[url]) _cacheGeoJSON[url] = await fetch(url).then(r => r.json());
    return _cacheGeoJSON[url];
}

function _metaCouche(key) {
    return PROGRAMMES_COUCHES[key] ?? PERIMETRES_COUCHES[key] ?? DISPOSITIFS_LEGENDE[key];
}

const _cacheComposantes = new WeakMap(); // composantes + bbox par feature

function _composantes(g) {
    if (!g) return [];
    if (g.type === 'GeometryCollection') return g.geometries.flatMap(_composantes);
    if (g.type === 'MultiPolygon') return g.coordinates.map(c => ({ type: 'Polygon', coordinates: c }));
    if (g.type === 'MultiPoint') return g.coordinates.map(c => ({ type: 'Point', coordinates: c }));
    return [g];
}

function _pointsDe(g) {
    return g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : [];
}

const TOL_PT = 0.02; // ~2 km : tolérance pour rapprocher un point d'une commune

// Garde les périmètres qui touchent le territoire (affichés en entier).
function _filtrerCollection(data, key) {
    if (!_communesFiltrees) return data;
    const decoupe = COUCHES_DECOUPE_PARTIES.has(key);
    const inseeSet = new Set(_communesFiltrees.map(c => String(c.properties.insee_com)));
    const sirenEpci = new Set(
        _communesFiltrees.map(c => String(c.properties.siren_epci ?? '').trim()).filter(Boolean)
    );
    const pts = _communesFiltrees.map(c => c.geometry.coordinates);

    const partieTouche = ({ g, bb }) => {
        if (bb) {
            return pts.some(([x, y]) =>
                x >= bb[0] && x <= bb[2] && y >= bb[1] && y <= bb[3]
                && turf.booleanPointInPolygon([x, y], g));
        }
        return _pointsDe(g).some(([px, py]) =>
            pts.some(([x, y]) => Math.abs(x - px) < TOL_PT && Math.abs(y - py) < TOL_PT));
    };

    const features = [];
    data.features.forEach(f => {
        try {
            // Rattachement par code : uniquement pour les couches affichées en entier
            if (!decoupe) {
                if (f.properties?.insee_com && inseeSet.has(String(f.properties.insee_com))) { features.push(f); return; }
                const sirens = String(f.properties?.siren_groupement ?? '').split(',').map(s => s.trim());
                if (sirens.some(s => sirenEpci.has(s))) { features.push(f); return; }
            }

            let comps = _cacheComposantes.get(f);
            if (!comps) {
                comps = _composantes(f.geometry).map(g => ({
                    g,
                    bb: g.type === 'Polygon' ? turf.bbox(g) : null,
                }));
                _cacheComposantes.set(f, comps);
            }

            if (!decoupe) {
                if (comps.some(partieTouche)) features.push(f);
                return;
            }
            // Mode découpe : on ne garde que les morceaux qui touchent le territoire
            const gardees = comps.filter(partieTouche).map(c => c.g);
            if (gardees.length) {
                features.push({
                    ...f,
                    geometry: gardees.length === 1 ? gardees[0] : { type: 'GeometryCollection', geometries: gardees },
                });
            }
        } catch (err) {
            console.warn('[map.js] Feature ignorée par le filtre :', f.properties, err);
        }
    });
    return { type: 'FeatureCollection', features };
}

function _majPerimetres() {
    COUCHES_PERIMETRES_FILTREES.forEach(key => {
        const src = map.getSource(`src-${key}`);
        const meta = _metaCouche(key);
        const brut = meta && _cacheGeoJSON[meta.url];
        if (src && brut) src.setData(_filtrerCollection(brut, key));
    });
}

async function _chargerCoucheProgramme(key, sourceId, layerId, couleur) {
    if (map.getSource(sourceId)) return;
    try {
        const meta = _metaCouche(key);
        const data = await _fetchGeoJSON(meta.url);
        map.addSource(sourceId, {
            type: 'geojson',
            data: COUCHES_PERIMETRES_FILTREES.has(key) ? _filtrerCollection(data, key) : data,
        });

        const layerIdPts = `${layerId}-pts`;

        if (COUCHES_POINT.has(key)) {
            map.addLayer({ id: layerId, type: 'circle', source: sourceId, paint: {
                'circle-radius': 5, 'circle-color': couleur, 'circle-opacity': 0.75,
                'circle-stroke-width': 1, 'circle-stroke-color': '#ffffff',
            }});
            if (!_layersPointsTop.includes(layerId)) _layersPointsTop.push(layerId);

            if (COUCHES_TERRITORIALISABLES.has(key) && filtreGeo) {
                map.setFilter(layerId, filtreGeo);
            }
        } else if (COUCHES_MIXTES.has(key)) {
            map.addLayer({ id: layerId, type: 'fill', source: sourceId,
                filter: ['==', ['geometry-type'], 'Polygon'],
                paint: { 'fill-color': couleur, 'fill-opacity': 0.3 } });
            map.addLayer({ id: `${layerId}-stroke`, type: 'line', source: sourceId,
                filter: ['==', ['geometry-type'], 'Polygon'],
                paint: { 'line-color': couleur, 'line-width': 1.5 } });

            map.addLayer({ id: layerIdPts, type: 'circle', source: sourceId,
                filter: ['==', ['geometry-type'], 'Point'],
                paint: {
                    'circle-radius': 5, 'circle-color': couleur, 'circle-opacity': 0.75,
                    'circle-stroke-width': 1, 'circle-stroke-color': '#ffffff',
                }});
            if (!_layersPointsTop.includes(layerIdPts)) _layersPointsTop.push(layerIdPts);
        } else {
            map.addLayer({ id: layerId, type: 'fill', source: sourceId, paint: { 'fill-color': couleur, 'fill-opacity': 0.3 } });
            map.addLayer({ id: `${layerId}-stroke`, type: 'line', source: sourceId, paint: { 'line-color': couleur, 'line-width': 1.5 } });
        }

        _remonterCouchesAuSommet();

        programmesOrdonnes.forEach((_, i) => { if (map.getLayer(`prog-${i}`)) map.moveLayer(`prog-${i}`); });

        const onClick = (f, e) => {
            const p = f.properties;
            const idKey = Object.keys(p).find(k => k.startsWith('id_'));
            // Le surlignage animé ne s'applique qu'aux entités polygones (comme sur crte/ti)
            if (idKey && f.geometry.type !== 'Point') _surlignerPolygone(layerId, idKey, p[idKey], couleur);

            const lignes = [];
            if (p.code_qp) {
                if (p.lib_com) lignes.push(`<tr><th>Commune</th><td>${p.lib_com}</td></tr>`);
                if (p.code_qp) lignes.push(`<tr><th>Code QPV</th><td>${p.code_qp}</td></tr>`);
                if (p.lib_qp) lignes.push(`<tr><th>Quartiers</th><td>${p.lib_qp}</td></tr>`);
            } else {
                const libKey = Object.keys(p).find(k => k.startsWith('lib_') && k !== 'lib_groupement');
                if (idKey) lignes.push(`<tr><th>${idKey}</th><td>${p[idKey]}</td></tr>`);
                if (libKey) lignes.push(`<tr><th>${libKey}</th><td>${p[libKey]}</td></tr>`);
                if (p.lib_groupement) lignes.push(`<tr><th>Territoires</th><td>${p.lib_groupement}</td></tr>`);
                if (p.siren_groupement) lignes.push(`<tr><th>SIREN</th><td>${p.siren_groupement}</td></tr>`);
            }
            if (!lignes.length) return;
            new maplibregl.Popup({ maxWidth: '340px' }).setLngLat(e.lngLat).setHTML(`<strong style="color:${couleur}">${meta.nom}</strong><table style="margin-top:8px;width:100%;border-collapse:collapse;font-size:12px">${lignes.join('')}</table>`).addTo(map);
        };

        _coucheClicHandlers[layerId] = onClick;
        map.on('mouseenter', layerId, () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });

        if (COUCHES_MIXTES.has(key)) {
            _coucheClicHandlers[layerIdPts] = onClick;
            map.on('mouseenter', layerIdPts, () => { map.getCanvas().style.cursor = 'pointer'; });
            map.on('mouseleave', layerIdPts, () => { map.getCanvas().style.cursor = ''; });
        }
    } catch (err) {
        console.error(`[map.js] Erreur chargement couche "${key}" :`, err);
    }
}

async function _chargerCoucheAdmin(key, sourceId, layerId, couleur) {
    if (map.getSource(sourceId)) return;
    try {
        const data = await _fetchGeoJSON(LIMITES_ADMIN[key].url);
        map.addSource(sourceId, { type: 'geojson', data });
        map.addLayer({ id: layerId, type: 'line', source: sourceId, paint: { 'line-color': couleur, 'line-width': 2.5, 'line-opacity': 0.9 } });
        _remonterCouchesAuSommet();
    } catch (err) {
        console.error(`[map.js] Erreur chargement couche admin "${key}" :`, err);
    }
}

function _retirerCouche(sourceId, layerId) {
    delete _coucheClicHandlers[layerId];
    delete _coucheClicHandlers[`${layerId}-pts`];
    if (surlignage?.layerId === layerId) _reinitialiserSurlignage();
    const glowId = `${layerId}-glow`;
    [glowId, `${layerId}-stroke`, `${layerId}-pts`, layerId].forEach(id => { if (map.getLayer(id)) map.removeLayer(id); });
    if (map.getSource(sourceId)) map.removeSource(sourceId);

    const idx = _layersPointsTop.indexOf(`${layerId}-pts`);
    if (idx !== -1) _layersPointsTop.splice(idx, 1);
}

const _coucheClicHandlers = {}; // layerId -> (feature, event) => void

function _layersCliquables() {
    const pts = programmesOrdonnes.map((_, i) => `prog-${i}`).filter(id => map.getLayer(id));
    const polys = Object.keys(_coucheClicHandlers).filter(id => map.getLayer(id) && !pts.includes(id));
    return [...pts, ...polys];
}

map.on('click', e => {
    const layers = _layersCliquables();
    if (!layers.length) return;
    const features = map.queryRenderedFeatures(e.point, { layers });
    if (!features.length) { _reinitialiserSurlignage(); return; }
    const f = features[0];
    _coucheClicHandlers[f.layer.id]?.(f, e);
});


let surlignage = null; // { layerId, idKey, idValue, couleur, animId }

function _surlignerPolygone(layerId, idKey, idValue, couleur) {
    if (surlignage) _reinitialiserSurlignage();

    const glowId = `${layerId}-glow`;
    if (!map.getLayer(glowId)) {
        map.addLayer({
            id: glowId,
            type: 'line',
            source: map.getLayer(layerId).source,
            paint: {
                'line-color': couleur,
                'line-width': 0,
                'line-blur': 6,
                'line-opacity': 0,
            }
        }, `${layerId}-stroke`); // sous le contour net
    }

    map.setFilter(glowId, ['==', ['get', idKey], idValue]);
    map.setPaintProperty(`${layerId}-stroke`, 'line-width', ['case', ['==', ['get', idKey], idValue], 3, 1.5]);
    map.setPaintProperty(`${layerId}-stroke`, 'line-color', ['case', ['==', ['get', idKey], idValue], '#ffffff', couleur]);
    map.setPaintProperty(layerId, 'fill-opacity', ['case', ['==', ['get', idKey], idValue], 0.5, 0.3]);

    const start = performance.now();
    const anim = now => {
        const t = (now - start) / 1000;
        const pulse = 0.5 + 0.5 * Math.sin(t * 2); // 0 -> 1 -> 0, ~3s par cycle
        map.setPaintProperty(glowId, 'line-width', 6 + pulse * 6);
        map.setPaintProperty(glowId, 'line-opacity', 0.35 + pulse * 0.35);
        surlignage.animId = requestAnimationFrame(anim);
    };
    surlignage = { layerId, idKey, idValue, couleur, animId: null };
    surlignage.animId = requestAnimationFrame(anim);
}

function _reinitialiserSurlignage() {
    if (!surlignage) return;
    const { layerId, couleur, animId } = surlignage;
    if (animId) cancelAnimationFrame(animId);

    const glowId = `${layerId}-glow`;
    if (map.getLayer(glowId)) {
        map.setPaintProperty(glowId, 'line-width', 0);
        map.setPaintProperty(glowId, 'line-opacity', 0);
    }
    if (map.getLayer(`${layerId}-stroke`)) {
        map.setPaintProperty(`${layerId}-stroke`, 'line-width', 1.5);
        map.setPaintProperty(`${layerId}-stroke`, 'line-color', couleur);
    }
    if (map.getLayer(layerId)) map.setPaintProperty(layerId, 'fill-opacity', 0.3);
    surlignage = null;
}

// ---------------------------------------------------------------------------
// PANNEAU LATÉRAL
// ---------------------------------------------------------------------------

sliderTab.addEventListener('click', togglePanelOpen);

// ---------------------------------------------------------------------------
// RECHERCHE
// ---------------------------------------------------------------------------

let _searchTimer = null;
let _searchRequestId = 0;

searchInput.addEventListener('input', () => {
    clearTimeout(_searchTimer);
    const q = searchInput.value.trim();
    if (q.length < 2) { searchResults.classList.remove('visible'); return; }
    _searchTimer = setTimeout(_lancerRecherche, 200);
});

searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { clearTimeout(_searchTimer); _lancerRecherche(); }
});

document.getElementById('search-btn').addEventListener('click', _lancerRecherche);
document.addEventListener('click', e => {
    if (!e.target.closest('#ctrl-top-left')) searchResults.classList.remove('visible');
});

async function _lancerRecherche() {
    const q = searchInput.value.trim();
    if (q.length < 2) return;
    const requestId = ++_searchRequestId;
    try {
        const data = await fetch(`${API_URL}/api/recherche?q=${encodeURIComponent(q)}`).then(r => r.json());
        if (requestId === _searchRequestId) _afficherRésultats(data);
    } catch (err) {
        console.error('[map.js] Erreur recherche :', err);
    }
}

function _afficherRésultats(résultats) {
    searchResults.innerHTML = '';
    if (!résultats.length) { searchResults.classList.remove('visible'); return; }

    // Normalise : minuscules, sans accents (pour comparer "Île" et "ile", "É" et "e")
    const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const q = norm(searchInput.value);

    // Rang de pertinence (plus petit = plus haut dans la liste)
    //   0 : nom exactement égal à la saisie          ("Marne")
    //   1 : nom qui commence par la saisie           ("Marne-la-Vallée")
    //   2 : un mot du nom commence par la saisie     ("Haute-Marne", "Val-de-Marne")
    //   3 : la saisie est contenue ailleurs          ("Annet-sur-Marne")
    const rang = nom => {
        const n = norm(nom);
        if (n === q) return 0;
        if (n.startsWith(q)) return 1;
        if (n.split(/[\s\-'’]+/).some(mot => mot.startsWith(q))) return 2;
        return 3;
    };

    const tries = résultats
        .map(r => ({ r, rang: rang(r.nom) }))
        .sort((a, b) =>
            a.rang - b.rang ||
            a.r.nom.localeCompare(b.r.nom, 'fr', { sensitivity: 'base', numeric: true })
        )
        .map(x => x.r);

    const frag = document.createDocumentFragment();
    tries.forEach(r => {
        const li = document.createElement('li');
        li.innerHTML = `${r.nom} <span>(${TYPE_LABELS[r.type] ?? r.type})</span>`;
        li.addEventListener('click', () => {
            searchInput.value = r.nom;
            searchResults.classList.remove('visible');
            _zoomEtFiltrer(r);
        });
        frag.appendChild(li);
    });
    searchResults.appendChild(frag);
    searchResults.classList.add('visible');
}

function _zoomEtFiltrer(entite) {
    map.fitBounds([[entite.bbox[0], entite.bbox[1]], [entite.bbox[2], entite.bbox[3]]], { padding: 40, duration: 800 });
    const champ = CHAMPS_GEO_PAR_TYPE[entite.type];
    filtreGeo = champ ? ['==', ['get', champ], entite.code] : null;
    _communesFiltrees = champ
        ? _communesRef.filter(f => String(f.properties[champ] ?? '') === String(entite.code))
        : null;
    _reinitialiserSurlignage();
    appliquerFiltre();
    _majPerimetres();
    btnReset.style.display = 'inline-flex';
    _territoireRecherche = { code: entite.code, type: entite.type, nom: entite.nom };
    fetchDonneesTerritoire(entite.code, entite.type, entite.nom);
}

function _reinitialiser() {
    _territoireRecherche = null;
    _reinitialiserSurlignage();
    filtreGeo = null;
    _communesFiltrees = null;
    searchInput.value = '';
    appliquerFiltre();
    _majPerimetres();
    map.flyTo({ center: [2.35, 46.8], zoom: 5, duration: 800 });
    btnReset.style.display = 'none';
    fetchDonneesTerritoire('', 'france', 'France');
}

btnReset.addEventListener('click', _reinitialiser);

let _territoireRecherche = null;   // { code, type, nom } du dernier territoire recherché

function _revenirAuTerritoireDeRecherche() {
    if (_territoireRecherche) {
        fetchDonneesTerritoire(_territoireRecherche.code, _territoireRecherche.type, _territoireRecherche.nom);
    } else {
        fetchDonneesTerritoire('', 'france', 'France');
    }
}
// ---------------------------------------------------------------------------
// EXPORT EXCEL
// ---------------------------------------------------------------------------

document.getElementById('btn-exporter').addEventListener('click', async () => {
    // Territoire sélectionné → ses communes ; sinon → France entière
    const features = (_featuresEnCours && _featuresEnCours.length > 0)
        ? _featuresEnCours
        : _communesRef;

    if (!_featuresEnCours?.length && !_communesRef.length) { alert('Les données ne sont pas encore chargées.'); return; }

    const communes_insee = features.map(f => f.properties.insee_com);
    const programmes_noms = Array.from(programmesActifs)
        .map(p => (PROGRAMMES_META[p] ?? {}).nom ?? p);
    const territoire = document.getElementById('territoire').textContent.trim() || 'France';

    try {
        const response = await fetch(`${API_URL}/api/export-xlsx`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ communes_insee, programmes_noms, territoire }),
        });
        if (!response.ok) throw new Error(`Erreur ${response.status}`);
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `export_communes_${new Date().toISOString().split('T')[0]}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('[map.js] Erreur export :', err);
        alert('Erreur lors de l\'export.');
    }
});

async function _chargerLogo(url, hauteurMm) {
    const svg = await fetch(url).then(r => r.text());
    const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = ko; img.src = blobUrl; });
    URL.revokeObjectURL(blobUrl);

    const ratio = (img.naturalWidth / img.naturalHeight) || 3;   // repli si le SVG n'a pas de dimensions
    const hPx = 300, wPx = Math.round(hPx * ratio);
    const c = document.createElement('canvas');
    c.width = wPx; c.height = hPx;
    c.getContext('2d').drawImage(img, 0, 0, wPx, hPx);
    return { data: c.toDataURL('image/png'), w: hauteurMm * ratio, h: hauteurMm };
}

async function _chargerPolice(pdf, url, nom, style) {
    const buf = new Uint8Array(await fetch(url).then(r => {
        if (!r.ok) throw new Error(`Police introuvable : ${url}`);
        return r.arrayBuffer();
    }));
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    }
    const fichier = url.split('/').pop();
    pdf.addFileToVFS(fichier, btoa(bin));
    pdf.addFont(fichier, nom, style);
}

// ---------------------------------------------------------------------------
// EXPORT PDF
// ---------------------------------------------------------------------------

document.getElementById('btn-imprimer').addEventListener('click', async () => {
    if (_featuresEnCours.length === 0) { alert('Sélectionnez d\'abord un territoire.'); return; }
    const btn = document.getElementById('btn-imprimer');
    btn.disabled = true;
    btn.style.opacity = '0.5';

    try {
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF('l', 'mm', 'a4');
        const W = pdf.internal.pageSize.getWidth();
        const H = pdf.internal.pageSize.getHeight();
        const territoire = document.getElementById('territoire').textContent;
        const date = new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });

        await _chargerPolice(pdf, 'font/Marianne-Regular.ttf', 'Marianne', 'normal');
        await _chargerPolice(pdf, 'font/Marianne-Bold.ttf',    'Marianne', 'bold');
        const logo = await _chargerLogo('logo_anct.svg', 13);

        const hexToRgb = hex => [parseInt(hex.slice(1,3), 16), parseInt(hex.slice(3,5), 16), parseInt(hex.slice(5,7), 16)];
        const drawHeader = (sousTitre, pageW = W) => {
            pdf.setFont('Marianne', 'bold');
            pdf.setFontSize(16);
            pdf.setTextColor(30, 30, 30);
            pdf.text(territoire.toUpperCase(), 10, 13);
            pdf.setFont('Marianne', 'normal');
            pdf.setFontSize(8);
            pdf.setTextColor(140, 140, 140);
            pdf.text(sousTitre, 10, 19);
            pdf.text(date, pageW - 10 - logo.w - 4, 19, { align: 'right' });
            pdf.addImage(logo.data, 'PNG', pageW - 10 - logo.w, 5, logo.w, logo.h);
            pdf.setDrawColor(230, 230, 230);
            pdf.setLineWidth(0.3);
            pdf.line(10, 22, pageW - 10, 22);
        };
        const drawFooter = (pageNum, pageTotal, pageH = H, pageW = W) => {
            pdf.setDrawColor(230, 230, 230);
            pdf.setLineWidth(0.3);
            pdf.line(10, pageH - 8, pageW - 10, pageH - 8);
            pdf.setFontSize(7);
            pdf.setFont('Marianne', 'normal');
            pdf.setTextColor(180, 180, 180);
            pdf.text('Agence Nationale de la Cohésion des Territoires', 10, pageH - 4);
            pdf.text(`${pageNum} / ${pageTotal}`, pageW - 10, pageH - 4, { align: 'right' });
        };

        drawHeader('Cartographie des programmes');
        const CARTE_TOP = 25, LEGENDE_H = 50, FOOTER_H = 12;
        const mapMaxH = H - CARTE_TOP - LEGENDE_H - FOOTER_H;
        const mapCanvas = map.getCanvas();
        const mapImg = mapCanvas.toDataURL('image/png');
        const PX_TO_MM = 25.4 / 96;
        const naturalW = mapCanvas.width * PX_TO_MM;
        const naturalH = mapCanvas.height * PX_TO_MM;
        const mapScale = Math.min(1, mapMaxH / naturalH, (W - 20) / naturalW);
        const mapW_f = naturalW * mapScale;
        const mapH_f = naturalH * mapScale;
        const mapOffX = 10 + ((W - 20) - mapW_f) / 2;

        pdf.addImage(mapImg, 'PNG', mapOffX, CARTE_TOP, mapW_f, mapH_f);
        pdf.setDrawColor(210, 210, 210);
        pdf.setLineWidth(0.3);
        pdf.rect(mapOffX, CARTE_TOP, mapW_f, mapH_f, 'S');

        const legendeTop = CARTE_TOP + mapH_f + 6;
        const itemsLegende = [];
        programmesOrdonnes.filter(prog => programmesActifs.has(prog)).forEach(prog => {
            itemsLegende.push({ couleur: couleursParProg[prog], nom: (PROGRAMMES_META[prog] ?? { nom: prog }).nom, contour: false });
        });
        document.querySelectorAll('#legende input[type="checkbox"], #panneau-couches input[type="checkbox"]').forEach(cb => {
            if (!cb.checked || programmesOrdonnes.includes(cb.value)) return;
            const meta = DISPOSITIFS_LEGENDE[cb.value] ?? PERIMETRES_COUCHES[cb.value] ?? LIMITES_ADMIN[cb.value] ?? PROGRAMMES_COUCHES[cb.value];
            if (!meta) return;
            itemsLegende.push({ couleur: meta.couleur, nom: meta.nom, contour: COUCHES_CONTOUR?.has(cb.value) ?? false });
        });

        pdf.setFont('times', 'bold');
        pdf.setFontSize(7);
        pdf.setTextColor(140, 140, 140);
        pdf.setFont('Marianne', 'bold'); 
        pdf.text('LÉGENDE', 10, legendeTop);

        const colWidth = 60, dotR = 1.5, cols = Math.floor((W - 20) / colWidth);
        const lineH = 3.1;                                   // hauteur d'une ligne de texte (mm)
        const textW = colWidth - dotR * 2 - 5;               // largeur dispo pour le libellé
        pdf.setFont('times', 'normal');
        pdf.setFontSize(7.5);

        // Découpe chaque libellé en lignes qui tiennent dans la colonne
        pdf.setFont('Marianne', 'normal'); 
        const lignesItems = itemsLegende.map(item => pdf.splitTextToSize(item.nom, textW));

        let y = legendeTop + 5;
        for (let debut = 0; debut < itemsLegende.length; debut += cols) {
            const rangee = itemsLegende.slice(debut, debut + cols);
            const nbLignes = Math.max(...rangee.map((_, k) => lignesItems[debut + k].length));

            rangee.forEach((item, k) => {
                const x = 10 + k * colWidth;
                const [r, g, b] = hexToRgb(item.couleur);
                if (item.contour) {
                    pdf.setDrawColor(r, g, b);
                    pdf.setLineWidth(0.8);
                    pdf.rect(x + 0.5, y - dotR, dotR * 2, dotR * 2, 'S');
                } else {
                    pdf.setFillColor(r, g, b);
                    pdf.circle(x + dotR, y, dotR, 'F');
                }
                pdf.setTextColor(60, 60, 60);
                pdf.text(lignesItems[debut + k], x + dotR * 2 + 2, y + 1);
            });

            y += nbLignes * lineH + 1.5;                     // rangée suivante, avec petit espace
        }
        drawFooter(1, 2);

        pdf.addPage([210, 297], 'portrait');
        const W2 = 210, H2 = 297;
        drawHeader('Analyse statistique du territoire', W2);
        drawFooter(2, 2, H2, W2);

        // --- Capture des graphiques : contenu COMPLET, indépendant de la taille d'écran ---
        const panelEl = document.getElementById('panel-inner');
        const fullW = panelEl.scrollWidth;
        const fullH = panelEl.scrollHeight;

        const chartsCanvas = await html2canvas(panelEl, {
            scale: 2,                 // meilleure netteté (on réduit ensuite dans le PDF)
            useCORS: true,
            logging: false,
            backgroundColor: '#ffffff',
            width: fullW,
            height: fullH,
            windowWidth: Math.max(window.innerWidth, fullW),
            windowHeight: Math.max(window.innerHeight, fullH),
            scrollX: 0,
            scrollY: 0,
            onclone: (doc, el) => {
                // Supprime tout ce qui peut couper le contenu (overflow, hauteur max, décalage du panneau)
                let p = el;
                while (p && p !== doc.body) {
                    p.style.overflow = 'visible';
                    p.style.maxHeight = 'none';
                    p.style.height = 'auto';
                    p.style.transform = 'none';
                    p = p.parentElement;
                }
            },
        });

        // Ratio réel de l'image capturée (indépendant de la taille d'écran)
        const ratio = chartsCanvas.width / chartsCanvas.height;

        // Zone disponible sur la page 2 + plafond de largeur pour des graphiques plus petits
        const zoneW = W2 - 20;
        const zoneH = H2 - 27 - 14;          // haut (27) + footer (≈14)
        const LARGEUR_MAX_MM = 110;          // ← réduis cette valeur pour des graphiques encore plus petits

        let finalW = Math.min(zoneW, LARGEUR_MAX_MM);
        let finalH = finalW / ratio;
        if (finalH > zoneH) {                // si trop haut, on réduit pour que tout rentre
            finalH = zoneH;
            finalW = finalH * ratio;
        }
        const offsetX = 10 + (zoneW - finalW) / 2;

        pdf.addImage(chartsCanvas.toDataURL('image/png'), 'PNG', offsetX, 27, finalW, finalH);
        pdf.setDrawColor(210, 210, 210);
        pdf.setLineWidth(0.3);
        pdf.rect(offsetX, 27, finalW, finalH, 'S');
        const nomFichier = `export_${territoire}_${date}.pdf`
            .replace(/[\\/:*?"<>|]/g, '-')   // retire les caractères interdits dans un nom de fichier
            .replace(/\s+/g, '_');

        const blob = new Blob([pdf.output('arraybuffer')], { type: 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nomFichier;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
        console.error('[map.js] Erreur export PDF :', err);
        alert('Erreur lors de l\'export en PDF.');
    } finally {
        btn.disabled = false;
        btn.style.opacity = '1';
    }
});

// ---------------------------------------------------------------------------
// BOUTONS CONTRÔLE
// ---------------------------------------------------------------------------

document.getElementById('btn-legende').addEventListener('click', () => { document.getElementById('legende').hidden ^= true; });
document.getElementById('btn-couches').addEventListener('click', () => { document.getElementById('panneau-couches').hidden ^= true; });