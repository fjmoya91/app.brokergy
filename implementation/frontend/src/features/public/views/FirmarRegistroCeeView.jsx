import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import AsistenteFirmaManuscrita from '../../firma/AsistenteFirmaManuscrita';
import { CAJAS_REGISTRO_CCAA } from '../../expedientes/logic/signBoxes';
import { Marco, Aviso, Spinner, CheckDibujado, IcoAlerta, nombrePila } from './FirmarAnexosView';

/**
 * `/firmar-registro-cee/:id` — los papeles que el PROPIETARIO firma para que el
 * técnico registre su certificado energético donde la comunidad los pide (regla 255):
 * en la Comunitat Valenciana, la DELEGACIÓN y el ACTA DE VISITA del IVACE; en
 * Andalucía, el ANEXO II de la Junta. Con su DNI, que es obligatorio.
 *
 * Es el MISMO asistente que el Convenio de Cesión (`AsistenteFirmaManuscrita`, con
 * `config`): leer hasta el final → firmar con el dedo → revisar → DNI → enviar. Los
 * PDF los rellena el servidor con los datos del expediente y la fecha de hoy; aquí
 * solo se firman. Estilo «carta de pago» (regla 164), con el `Marco` de /firmar-anexos.
 */
const API = '/api/public/registro-ccaa';

export function FirmarRegistroCeeView({ expedienteId }) {
    const [info, setInfo] = useState(null);
    const [error, setError] = useState(null);
    const [firmando, setFirmando] = useState(false);
    const [hecho, setHecho] = useState(false);

    const cargar = useCallback(async () => {
        setError(null);
        try {
            const { data } = await axios.get(`${API}/${expedienteId}`);
            setInfo(data);
        } catch (e) {
            setError(e.response?.data?.error || 'No se ha podido abrir el enlace. Comprueba la conexión e inténtalo otra vez.');
        }
    }, [expedienteId]);
    useEffect(() => { cargar(); }, [cargar]);

    const pendientes = useMemo(() => (info?.docs || []).filter(d => (info.pendientes || []).includes(d.clave)), [info]);
    const config = useMemo(() => (info ? {
        docs: pendientes.map(d => ({
            which: d.clave, label: d.titulo, corto: d.corto, campo: d.clave, firmantes: 1,
            boxDe: () => CAJAS_REGISTRO_CCAA[d.clave],
            fichero: `${info.numero_expediente} - ${d.corto}_fdo.pdf`,
        })),
        urlDoc: (d) => `${API}/${expedienteId}/descargar/${d.which}`,
        urlEnviar: `${API}/${expedienteId}`,
        dniYaEsta: !!info.dni_tenemos,
        textoDni: `Es obligatoria: sin la copia de tu DNI ${info.comunidad?.enOrganismo ? `${info.comunidad.enOrganismo.replace(/^en /, '')} no admite` : 'no se admite'} el registro del certificado.`,
        intro: 'No hace falta impresora ni escáner: lees cada documento, lo firmas con el dedo y nos mandas la foto de tu DNI. Son un par de minutos.',
    } : null), [info, pendientes, expedienteId]);

    if (!info && !error) {
        return <Marco><div className="fa-espera"><Spinner size={24} /> Abriendo tus documentos…</div></Marco>;
    }
    if (error) {
        return (
            <Marco>
                <div className="fa-stack fa-in">
                    <div className="fa-card">
                        <span className="fa-ico-tile" style={{ background: '#ffe9bd', color: '#7a4b00', width: 48, height: 48, borderRadius: 14 }}><IcoAlerta size={24} /></span>
                        <h1 className="fa-display fa-h2" style={{ marginTop: 14 }}>Este enlace no <span className="fa-mark">funciona</span></h1>
                        <p className="fa-txt">{error} Si te lo hemos mandado nosotros, contesta al mensaje y te enviamos uno nuevo.</p>
                    </div>
                </div>
            </Marco>
        );
    }

    const saludo = nombrePila(info.cliente_nombre);
    const nada = !pendientes.length;
    const lista = pendientes.map(d => d.enMensaje || d.corto.toLowerCase());
    const listaTxt = lista.length > 1 ? `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}` : lista[0];

    return (
        <Marco info={info} saludo={hecho || nada ? '' : saludo}>
            {hecho || nada ? (
                <div className="fa-in" style={{ marginTop: 6 }}><CheckDibujado /></div>
            ) : (
                <p className="fa-eyebrow fa-in" style={{ margin: '18px 2px 0' }}>Registro de tu certificado energético</p>
            )}
            <h1 className="fa-display fa-h1 fa-in">
                {hecho || nada ? <>Documentos <span className="fa-mark">recibidos</span></> : <>Firma para <span className="fa-mark">registrarlo</span></>}
            </h1>
            <p className="fa-sub fa-in fa-in-2">
                {hecho || nada
                    ? <>Ya tenemos lo que hacía falta. <b>Registramos tu certificado</b> y te avisamos en cuanto esté inscrito.</>
                    : <>Para inscribir tu certificado {info.comunidad?.enOrganismo || ''}, la {info.comunidad?.nombre || 'comunidad'} pide que firmes {listaTxt}, con una <b>copia de tu DNI</b>. Ya van rellenos con los datos de tu vivienda: solo tienes que leerlos y firmar.</>}
            </p>

            {!hecho && !nada && (
                <div className="fa-stack fa-in fa-in-2">
                    {!firmando ? (
                        <div className="fa-card">
                            <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                                {pendientes.map(d => (
                                    <li key={d.clave} className="fa-txt" style={{ marginTop: 8 }}><b>{d.titulo}</b></li>
                                ))}
                                {!info.dni_tenemos && <li className="fa-txt" style={{ marginTop: 8 }}><b>Copia de tu DNI</b> por las dos caras (obligatoria)</li>}
                            </ul>
                            <div className="fa-btns2">
                                <button className="fa-btn fa-btn-pri" onClick={() => setFirmando(true)}>Firmar con el dedo</button>
                            </div>
                        </div>
                    ) : (
                        <div className="fa-card">
                            <div className="theme-light">
                                <AsistenteFirmaManuscrita
                                    expedienteId={expedienteId}
                                    info={{ numero_expediente: info.numero_expediente }}
                                    apiUrl="/api/public"
                                    config={config}
                                    onHecho={() => { setHecho(true); setFirmando(false); }}
                                />
                            </div>
                        </div>
                    )}
                    {!firmando && (
                        <Aviso tono="ambar" titulo="¿Por qué te lo pedimos?">
                            <p className="fa-txt" style={{ marginTop: 4 }}>
                                Es lo que la {info.comunidad?.nombre} exige para inscribir el certificado: que autorices al técnico a presentarlo en tu nombre{pendientes.some(d => d.clave === 'acta') ? ' y que confirmes que visitó la vivienda' : ''}.
                            </p>
                        </Aviso>
                    )}
                </div>
            )}
        </Marco>
    );
}

export default FirmarRegistroCeeView;
