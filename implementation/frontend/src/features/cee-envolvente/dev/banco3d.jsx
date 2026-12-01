/**
 * Banco de pruebas del VISOR 3D del edificio (solo en desarrollo).
 *
 * No entra en el build (`vite build` solo toma `index.html`). Se abre en
 * http://localhost:PUERTO/envolvente3d-prueba.html con, opcionalmente:
 *   ?obra=dos-plantas|certapp|cae   la geometría de ejemplo (de `dev/*.json`,
 *                                   volcada en seco con `backend/scripts/volcar_ejemplo_3d.js`)
 *        =rect|ele|adosado|dos-tamanos  formas SINTÉTICAS para mirar el tejado
 *   ?tema=claro|oscuro  ?sel=FBO1  ?separar=1  ?cubierta=0  ?vista=SE|NE|SO|NO|planta
 *   ?tejado=inclinado|plano  fuerza el tejado (sin él, lo recordado o inclinado)
 *   ?demo-huecos=1  pone ventanas a las fachadas que no tienen (para ver huecos)
 * Expone `window.__e3d` (la api de `onListo`) y `window.__banco.ponGeoref(g)`
 * para probar la ortofoto sin guardar coordenadas en el repo.
 */
import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '../../../index.css';
import { tipoDe } from '../logic/tiposPared';
import { estadoDe } from '../logic/usePlanoEnvolvente';

const Edificio3D = lazy(() => import('../components/Edificio3D'));
const OBRAS = import.meta.glob('./ejemplo-*.json', { eager: true });

const q = new URLSearchParams(location.search);
const tema = q.get('tema') === 'oscuro' ? 'oscuro' : 'claro';
if (tema === 'claro') document.documentElement.classList.add('theme-light');

// ── Formas SINTÉTICAS para el tejado (no son de ninguna obra) ─────────────
//: Un anillo → sus muros: `tipos[i]` el del lado i ('F' fachada, 'M' medianera)
//: y `huecos[i]` sus huecos.
function anilloAMuros(anillo, { prefijo = 'B', nivel = 0, tipos = '', huecos = {} } = {}) {
    return anillo.map((a, i) => {
        const b = anillo[(i + 1) % anillo.length];
        const med = tipos[i] === 'M';
        const largo = Math.hypot(b[0] - a[0], b[1] - a[1]);
        return { id: `${med ? 'M' : 'F'}${prefijo}${i + 1}`, tipo: med ? 'MEDIANERA' : 'FACHADA',
                 subtipo: med ? 'EDIFICIO_COLINDANTE' : 'CALLE', nivel, fuera: false, largo,
                 svg: [a, b], huecos: huecos[i] || [] };
    });
}
const V = (id, ancho = 1.2, alto = 1.2) => ({ id, tipo: 'ventana', ancho, alto, estado: 'medido' });
const P = (id) => ({ id, tipo: 'puerta', ancho: 0.9, alto: 2.1, estado: 'medido' });
const SINTETICAS = {
    rect: () => ({ altura_planta: 2.7, plantas: [{ id: 'PB', nombre: 'PLANTA BAJA', nivel: 0,
        muros: anilloAMuros([[4, 4], [15, 4], [15, 11], [4, 11]], { huecos: { 0: [V('V1'), V('V2')], 1: [V('V3')], 2: [P('P1'), V('V4', 1.6)], 3: [V('V5')] } }) }] }),
    ele: () => ({ altura_planta: 2.7, plantas: [{ id: 'PB', nombre: 'PLANTA BAJA', nivel: 0,
        muros: anilloAMuros([[3, 3], [16, 3], [16, 9], [9, 9], [9, 16], [3, 16]],
                            { huecos: { 0: [V('V1'), V('V2'), V('V3')], 2: [V('V4')], 3: [P('P1')], 4: [V('V5')], 5: [V('V6'), V('V7')] } }) }] }),
    adosado: () => ({ altura_planta: 2.7, plantas: [
        { id: 'PB', nombre: 'PLANTA BAJA', nivel: 0,
          muros: anilloAMuros([[6, 4], [12, 4], [12, 15], [6, 15]], { tipos: 'FMFM', huecos: { 0: [P('P1'), V('V1')], 2: [V('V2', 1.6, 2.1)] } }) },
        { id: 'P1', nombre: 'PLANTA 1', nivel: 1,
          muros: anilloAMuros([[6, 4], [12, 4], [12, 15], [6, 15]], { prefijo: '1', nivel: 1, tipos: 'FMFM', huecos: { 0: [V('V3'), V('V4')], 2: [V('V5'), V('V6')] } }) },
    ] }),
    'dos-tamanos': () => ({ altura_planta: 2.7, plantas: [
        { id: 'PB', nombre: 'PLANTA BAJA', nivel: 0,
          muros: anilloAMuros([[3, 3], [17, 3], [17, 12], [3, 12]], { huecos: { 0: [V('V1'), P('P1'), V('V2')], 1: [V('V3')], 2: [V('V4'), V('V5')], 3: [V('V6')] } }) },
        { id: 'P1', nombre: 'PLANTA 1', nivel: 1,
          muros: anilloAMuros([[3, 3], [11, 3], [11, 12], [3, 12]], { prefijo: '1', nivel: 1, huecos: { 0: [V('V7'), V('V8')], 1: [V('V9')], 2: [V('V10')], 3: [V('V11')] } }) },
    ] }),
};

function datosDe(nombre) {
    if (SINTETICAS[nombre]) return SINTETICAS[nombre]();
    const k = Object.keys(OBRAS).find(p => p.includes(`ejemplo-${nombre}.json`)) || Object.keys(OBRAS)[0];
    const d = structuredClone(OBRAS[k].default || OBRAS[k]);
    if (q.get('demo-huecos')) {
        let n = 0;
        d.plantas.forEach(p => p.muros.forEach((m) => {
            if ((m.tipo === 'FACHADA') && !m.huecos?.length && m.largo > 2.4) {
                m.huecos = [{ id: `V${++n}`, tipo: 'ventana', ancho: 1.2, alto: 1.2, estado: 'medido' }];
                if (m.largo > 7) m.huecos.push({ id: `P${n}`, tipo: 'puerta', ancho: 0.9, alto: 2.1, estado: 'medido' },
                                               { id: `V${++n}`, tipo: 'ventana', ancho: 1.6, alto: 2.1, estado: 'dudoso' });
                m.revisada = true;
            }
        }));
    }
    return d;
}

function Banco() {
    const obra = q.get('obra') || 'dos-plantas';
    const datos = useMemo(() => datosDe(obra), [obra]);
    const [sel, setSel] = useState(q.get('sel') || null);
    const [georef, setGeoref] = useState(null);
    useEffect(() => { window.__banco = { ponGeoref: setGeoref }; }, []);
    const plano = useMemo(() => ({
        plantas: datos.plantas,
        muros: Object.fromEntries(datos.plantas.flatMap(p => p.muros.map(m => [m.id, m]))),
        lucernarios: datos.lucernarios || {},
        contexto: null,
        tipoDe, estadoDe,
    }), [datos]);
    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'rgb(var(--bkg-base))' }}>
            <div style={{ padding: '6px 12px', fontSize: 13, color: 'var(--text-secondary)' }}>
                Banco del 3D · {obra} · pared elegida: <b id="elegida">{sel || 'ninguna'}</b>
            </div>
            <div style={{ flex: 1, minHeight: 0, margin: '0 12px 12px', borderRadius: 12, overflow: 'hidden',
                          border: '1px solid var(--border-default)' }}>
                <Suspense fallback={<div>Cargando el 3D…</div>}>
                    <Edificio3D plano={plano} altura={datos.altura_planta} seleccion={sel}
                                onSeleccionar={setSel} separar={q.get('separar') === '1'}
                                cubierta={q.get('cubierta') !== '0'}
                                tejado={q.get('tejado') || undefined}
                                georef={georef} satelite={!!georef}
                                onListo={(api) => {
                                    window.__e3d = api;
                                    if (q.get('vista')) api.vista(q.get('vista'));
                                }} />
                </Suspense>
            </div>
        </div>
    );
}

ReactDOM.createRoot(document.getElementById('root')).render(<Banco />);
export default Banco;
