// ============================================================================
// volcar_ejemplo_3d.js — SOLO LECTURA. Vuelca a un JSON la GEOMETRÍA ya
// sembrada (la misma siembra que la ventana: `estadoDeTrabajo`) de una obra,
// para el banco de pruebas del visor 3D (`envolvente3d-prueba.html`).
//
//   node implementation/backend/scripts/volcar_ejemplo_3d.js <id|nº> <cae|ext> <salida.json> [--online] [--con-georef]
//
// Lee la BD de PRODUCCIÓN (expediente/obra y su trabajo guardado) y pide la
// envolvente al motor con `offline:true` salvo `--online`. NO escribe nada en
// la BD ni en Drive. Del resultado SOLO sale geometría: muros (trazo, tipo,
// subtipo, nivel, huecos con su ancho/alto/tipo/pos), plantas, lienzo, huella
// del edificio, cubiertas por planta, lucernarios y zonas fuera; el `georef`
// (que sitúa la obra en el mapa) solo con --con-georef
// — nada de nombre, dirección, NIF ni referencia catastral.
// ============================================================================
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const cex = require('../services/ceeEnvolventeCex');
const { pedirGeometria } = require('../routes/ceeEnvolvente')._pruebasExt;

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'src', 'features');
const esm = (rel) => import(pathToFileURL(path.join(FRONT, rel)).href);

const [ID, ORIGEN = 'cae', SALIDA] = process.argv.slice(2);
const ONLINE = process.argv.includes('--online');

const r3 = (v) => (Number.isFinite(+v) ? Math.round(+v * 1000) / 1000 : v);
const pts = (a) => (a || []).map(([x, y]) => [r3(x), r3(y)]);

function hueco(h) {
    return {
        id: h.id, nombre: h.nombre, tipo: h.tipo, ancho: r3(h.ancho), alto: r3(h.alto),
        ...(Number.isFinite(h.pos) ? { pos: r3(h.pos) } : {}),
        estado: h.estado || null, cambia: !!h.cambia,
    };
}

//: WKT (POLYGON / MULTIPOLYGON en EPSG:25830) → lista de polígonos, cada uno
//: una lista de anillos [[x,y]…] YA en el lienzo (`x = X − dx`, `y = y0 − Y`).
function wktALienzo(wkt, lam) {
    if (!wkt || !lam) return [];
    const cuerpo = String(wkt).replace(/^\s*(MULTI)?POLYGON\s*/i, '');
    const polis = cuerpo.startsWith('(((') ? cuerpo.slice(1, -1).split(/\)\)\s*,\s*\(\(/) : [cuerpo];
    return polis.map(pl => pl.replace(/^\(+|\)+$/g, '').split(/\)\s*,\s*\(/).map(an =>
        an.split(',').map(par => {
            const [X, Y] = par.trim().split(/\s+/).map(Number);
            return [r3(X - lam.dx), r3(lam.y0 - Y)];
        })));
}

async function main() {
    if (!ID || !SALIDA) throw new Error('Uso: <id> <cae|ext> <salida.json>');
    const ctx = await cex.cargarExpediente(ID, ORIGEN);
    if (!ctx) throw new Error('No encuentro la obra');
    const t = await cex.leerTrabajo(ID, ORIGEN);
    // Si el motor no está, la geometría que dejó en disco `cee_inicial.js`
    // (la misma petición) para esta obra, si la hay.
    const numero = ctx.expediente?.numero_expediente || null;
    console.warn('obra', numero);
    const enCache = numero && path.join(require('os').tmpdir(), 'brokergy-cee-inicial', `${numero}.geo.json`);
    let status = 200, geo = null;
    try {
      ({ status, datos: geo } = await pedirGeometria(ID, ORIGEN, {
        referencia_catastral: ctx.expediente?.instalacion?.ref_catastral || ctx.expediente?.ref_catastral || '',
        cuerpos_excluidos: t?.cuerpos_fuera || null,
        recorte_vivienda: t?.recorte_vivienda || null,
        zonas_fuera: t?.zonas_fuera || null,
        altura_planta: t?.ajustes?.altura_libre_planta || null,
        tipo_edificio_ce3x: t?.ajustes?.tipo_ce3x || null,
        offline: !ONLINE,
    }, { ctx }));
    } catch (e) {
      if (!enCache || !fs.existsSync(enCache)) throw e;
      console.warn('motor caído; uso la geometría en caché de', numero);
      geo = JSON.parse(fs.readFileSync(enCache, 'utf8'));
    }
    if (status < 200 || status >= 300) throw new Error(`motor ${status}: ${geo?.detail}`);
    const sen = await esm('cee-envolvente/logic/senalado.js');
    const st = sen.estadoDeTrabajo(geo, t || null);
    const plantas = sen.plantasDe(geo).filter(p => p.habitable !== false);
    const muroDe = (b) => {
        const m = { ...(st.muros[b.id] || b) };
        const mov = st.geometria?.movidas?.[b.id];
        return {
            id: m.id, tipo: m.tipo, tipo_manual: m.tipo_manual || null, subtipo: m.subtipo || null,
            nivel: m.nivel, orientacion: m.orientacion || null, rumbo: m.rumbo || null,
            fuera: !!m.fuera, excluida: !!m.excluida, como_particion: !!m.como_particion,
            revisada: !!m.revisada, largo: r3(m.largo), superficie: r3(m.superficie), alto: r3(m.alto),
            svg: pts(mov || b.svg), huecos: (m.huecos || []).map(hueco),
        };
    };
    const lam = st.lienzoAMundo;
    const zonas = (t?.zonas_fuera || []).filter(z => Array.isArray(z.poligono) && lam)
        .map(z => ({ uso: z.uso || null, nivel: z.nivel ?? null, planta: z.planta ?? null,
                     puntos: pts(z.poligono.map(([X, Y]) => [X - lam.dx, lam.y0 - Y])) }));
    const salida = {
        _nota: 'Geometría de ejemplo para el banco del visor 3D. Sin datos personales.',
        lienzo: { ancho: geo.ancho ?? null, alto: geo.alto ?? null },
        // El georef SITÚA la obra en el mapa (es casi una dirección): solo con --con-georef.
        georef: process.argv.includes('--con-georef') ? (geo.georef || null) : null,
        altura_planta: r3(t?.ajustes?.altura_libre_planta || geo?.geometria?.parametros?.floor_height_m || 2.8),
        plantas: plantas.map(p => ({
            id: p.id, nombre: p.nombre, nivel: p.nivel, habitable: p.habitable,
            // Las caras HORIZONTALES del motor en esta planta: cubierta al aire,
            // suelo y forjados contra lo no habitable, con su polígono.
            horizontales: (geo.geometria?.elementos || [])
                .filter(e => e.planta === p.id && /^(CUBIERTA|SUELO|PARTICION_INTERIOR_HORIZONTAL)$/.test(e.tipo))
                .map(e => ({ id: e.id, tipo: e.tipo, subtipo: e.subtipo || null,
                             poligonos: wktALienzo(e.geometria_wkt, lam) })),
            muros: (p.muros || []).map(muroDe).concat(
                (st.geometria?.dibujadas || []).filter(d => d.planta === p.id)
                    .map(d => ({ id: d.id, tipo: d.tipo || 'PARTICION_VERTICAL', subtipo: 'DIBUJADA', svg: pts(d.svg || d.pts), huecos: [] }))),
        })),
        cubiertasDePlanta: st.cubiertasDePlanta,
        lucernarios: Object.fromEntries(Object.entries(st.lucernarios || {}).map(([k, hs]) => [k, (hs || []).map(hueco)])),
        zonasFuera: zonas,
        contexto: geo.contexto ? { edificio: (geo.contexto.edificio || []).map(pts) } : null,
    };
    fs.writeFileSync(SALIDA, JSON.stringify(salida, null, 1));
    console.log('ok', SALIDA, plantas.map(p => `${p.id}:${p.muros.length}`).join(' '));
    process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
