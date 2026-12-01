// Filas del catálogo `aerotermia` de las unidades de calefacción de un RES060FM,
// para `inerciaFm(inst, catalogo)`: el mínimo de agua del fabricante y su fuente
// están en el catálogo, no en el expediente (ver logic/inerciaFm.js). Solo carga si
// el expediente lleva la hoja de inercia; en el resto devuelve null y no pide nada.
import { useEffect, useState } from 'react';
import axios from 'axios';
import { aplicaInerciaFm, idsCatalogoInercia } from '../logic/inerciaFm';

export function useInerciaCatalogo(numeroExpediente, instalacion) {
    const aplica = aplicaInerciaFm(numeroExpediente);
    const clave = aplica ? [...new Set(idsCatalogoInercia(instalacion || {}).filter(v => v != null))].join(',') : '';
    const [catalogo, setCatalogo] = useState(null);

    useEffect(() => {
        if (!aplica) { setCatalogo(null); return; }
        const ids = clave ? clave.split(',') : [];
        if (!ids.length) { setCatalogo({}); return; }
        let cancelado = false;
        (async () => {
            const out = {};
            await Promise.all(ids.map(async (id) => {
                try {
                    const { data } = await axios.get(`/api/aerotermia/${id}`);
                    if (data) out[id] = data;
                } catch { /* sin la fila, inerciaFm lo pide como falta */ }
            }));
            if (!cancelado) setCatalogo(out);
        })();
        return () => { cancelado = true; };
    }, [aplica, clave]);

    return catalogo;
}
