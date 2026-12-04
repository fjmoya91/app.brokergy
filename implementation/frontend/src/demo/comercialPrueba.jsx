/**
 * Banco de pruebas del COMERCIAL DE LA OBRA (solo en desarrollo).
 *
 * No entra en el build (`vite build` solo toma index.html). Se abre en
 * http://localhost:PUERTO/comercial-prueba.html y pinta, SIN sesión y SIN tocar
 * la BD, el selector `ComercialDeObra` tal y como sale en la app:
 *   · piel oscura (cabecera de la calculadora y del expediente, equipo interno);
 *   · piel clara `.po-` (la página de la oportunidad que ve el partner).
 * TODA la API va simulada en memoria (`/api/oportunidades/:id/comercial`): local
 * escribe en PRODUCCIÓN y aquí no sale nada. `?editar=0` para verlo sin permiso.
 * Personas inventadas (teléfonos de prueba, ningún dato real).
 */
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import axios from 'axios';
import '../index.css';
import { ComercialDeObra, useComercialDeObraId } from '../features/comisionistas/ComercialDeObra';

const EDITAR = new URLSearchParams(location.search).get('editar') !== '0';

const PERSONAS = [
    { id: 'ct_00000000a1', nombre: 'RUFINO', cargo: '', roles: ['comercial'], tieneCanal: true },
    { id: 'ct_00000000a2', nombre: 'DAVID', cargo: '', roles: ['comercial'], tieneCanal: true },
    { id: 'ct_00000000a3', nombre: 'JUANMA', cargo: 'INGENIERO', roles: ['tecnico'], tieneCanal: true },
    { id: 'ct_00000000a4', nombre: 'SIN CANAL', cargo: 'ADMINISTRACIÓN', roles: [], tieneCanal: false },
];
const OPS = {
    '26RES060_OP900': 'ct_00000000a2',          // ya con David
    '26RES060_OP901': null,                     // sin elegir
    '26RES060_OP902': 'ct_borrado000',          // marcado, pero ya no está en la ficha
};
const LOG = [];

const responder = (config, data, status = 200) => () => Promise.resolve({ data, status, statusText: 'OK', headers: {}, config });
const fallo = (config, status, error) => () => Promise.reject(Object.assign(new Error(error), { response: { status, data: { error } }, config }));

axios.interceptors.request.use((config) => {
    const url = String(config.url || '');
    const m = String(config.method || 'get').toLowerCase();
    const body = typeof config.data === 'string' ? JSON.parse(config.data || '{}') : (config.data || {});
    const hit = url.match(/^\/api\/oportunidades\/([^/]+)\/comercial$/);
    if (hit) {
        const id = decodeURIComponent(hit[1]);
        if (!(id in OPS)) { config.adapter = fallo(config, 404, 'No encontrada'); return config; }
        if (m === 'put') {
            if (!EDITAR) { config.adapter = fallo(config, 403, 'No puedes cambiarlo'); return config; }
            const nuevo = body.comercial_contacto_id || null;
            if (nuevo && !PERSONAS.some(p => p.id === nuevo)) { config.adapter = fallo(config, 400, 'Esa persona no está en la ficha del partner'); return config; }
            OPS[id] = nuevo;
            LOG.push(`${id} → ${nuevo || 'sin elegir'}`);
            window.dispatchEvent(new Event('banco:log'));
        }
        const actual = OPS[id];
        config.adapter = responder(config, {
            comercial_contacto_id: actual,
            vigente: !!actual && PERSONAS.some(p => p.id === actual),
            partner: { id: 'p-sh', nombre: 'LOS SIETE HERMANOS DEL BONILLO, SL' },
            personas: PERSONAS,
            puede_editar: EDITAR,
        });
    } else if (m !== 'get') {
        console.warn('[banco] BLOQUEADO', m.toUpperCase(), url);
        config.adapter = fallo(config, 418, 'Bloqueado en el banco de pruebas');
    }
    return config;
});

/** Lo que leería un popup de envío (anexos, rechazos…): se refresca solo al guardar. */
function PopupEnvio({ id }) {
    const marcado = useComercialDeObraId(id, true);
    const p = PERSONAS.find(x => x.id === marcado);
    return <span id={`popup-${id}`} className="text-[10px] text-white/50">Popup de envío: {p ? `a ${p.nombre}` : 'reparto de la ficha'}</span>;
}

function Registro() {
    const [, set] = useState(0);
    useEffect(() => {
        const f = () => set(n => n + 1);
        window.addEventListener('banco:log', f);
        return () => window.removeEventListener('banco:log', f);
    }, []);
    return (
        <ul id="registro" className="text-[10px] font-mono text-white/50 space-y-0.5">
            {LOG.length ? LOG.map((l, i) => <li key={i}>PUT {l}</li>) : <li>(nada guardado todavía)</li>}
        </ul>
    );
}

function Banco() {
    const ids = Object.keys(OPS);
    return (
        <div className="min-h-screen bg-bkg-deep p-6 text-white">
            <h1 className="text-lg font-black uppercase tracking-tight mb-1">Comercial de la obra · banco de pruebas</h1>
            <p className="text-[11px] text-white/40 mb-5">Puede editar: <b>{EDITAR ? 'sí' : 'no'}</b> · API simulada, nada se escribe.</p>

            <h2 className="text-[10px] font-black uppercase tracking-widest text-white/40 mb-2">Equipo interno · cabecera de la calculadora / expediente</h2>
            <div className="max-w-[640px] rounded-xl bg-bkg-surface/60 mb-8 divide-y divide-white/[0.06]">
                {ids.map(id => (
                    <div key={id} className="p-3 flex items-center gap-3 flex-wrap">
                        <span className="text-[11px] font-mono text-brand w-[140px]">{id}</span>
                        <span id={`oscuro-${id}`}><ComercialDeObra idOportunidad={id} size="sm" /></span>
                        <PopupEnvio id={id} />
                    </div>
                ))}
            </div>

            <h2 className="text-[10px] font-black uppercase tracking-widest text-white/40 mb-2">Partner · su página de la oportunidad (piel clara)</h2>
            <div className="max-w-[640px] rounded-[24px] bg-[#faf9f7] p-5 mb-8 space-y-3">
                {ids.map(id => (
                    <div key={id} className="flex items-center gap-3 flex-wrap">
                        <span className="text-[11px] font-mono w-[140px]" style={{ color: 'rgba(20,17,17,.6)' }}>{id}</span>
                        <span id={`claro-${id}`}><ComercialDeObra idOportunidad={id} tema="claro" /></span>
                    </div>
                ))}
            </div>

            <h2 className="text-[10px] font-black uppercase tracking-widest text-white/40 mb-2">Lo que se ha guardado</h2>
            <Registro />
        </div>
    );
}

ReactDOM.createRoot(document.getElementById('root')).render(<Banco />);
