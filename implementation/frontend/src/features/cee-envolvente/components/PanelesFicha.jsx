import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ConGlifo, Glifo, useEnSencilla } from './Glifo';
import { CampoDecimal } from '../../../components/CampoDecimal';
import { aerotermiaGenericaLibre, cruceMedidasObra, equiposDeLibre } from '../logic/medidasObra';
import { ProduccionFotovoltaica } from '../../expedientes/components/ProduccionFotovoltaica';
import { ACTIVIDADES_ILUMINACION_CE3X, airesAcondicionados, AISLAMIENTOS_CE3X, AMBITOS_CE3X,
         COMBUSTIBLES_CE3X, esAire, esTerciarioCe3x, etiquetaTipoCe3x, GENERADORES_CE3X,
         LAMPARAS_CE3X, MAX_AIRES_CE3X, MODOS_AIRES, PERFILES_USO_CE3X, porCombustion,
         repartoAires, TIPOS_EQUIPO_CE3X, TIPOS_RESIDENCIAL_CE3X, tipoEquipo, usosDeEquipo,
         VERSIONES_CE3X, NORMATIVAS_23, NORMATIVAS_31, TITULACIONES_31, GRADOS_PROTECCION_31,
         PARTES_PROTEGIDAS_31, usosDePrograma, coberturaServicios, TIPOS_BDC_31, esCe3xModerna as esModerna }
    from '../logic/fichaCe3x';

// ─────────────────────────────────────────────────────────────────────────────
// Los apartados de la ficha, cada uno en SU ventana — como en CE3X.
//
// Antes esto era un `<details>` largo y todo se miraba haciendo scroll. Quien
// usa esta pantalla lleva años en CE3X, donde cada pestaña ES una pantalla: se
// entra, se rellena y se sale. Con un scroll largo no se sabe nunca si lo que
// falta está más abajo.
//
// REGLA — los ADMINISTRATIVOS no se TECLEAN aquí: se corrigen EN SU FUENTE.
// Los compone el backend desde el expediente, desde Catastro y desde las fichas
// de Clientes y Prescriptores, así que la pantalla los enseña con su
// procedencia; y cuando hay algo que arreglar, el botón de editar escribe en
// esas fichas —`clientes` y `prescriptores`—, nunca en una copia local. Un
// titular guardado en dos sitios acaba ganándolo el que se guarde el último.
//
// Quién puede: el equipo interno corrige al cliente; el TÉCNICO, sus once
// campos —son suyos, y es él quien sabe su nº de colegiado—. Un certificador no
// toca al titular, del que cuelgan el Anexo I y el convenio.
//
// REGLA — los GENERALES sí, y lo que se toque queda marcado. Catastro se
// equivoca —una ampliación sin declarar, una planta que consta como almacén y
// es vivienda— y el certificador tiene el edificio delante; lo que ponga manda y
// su procedencia pasa a decir que lo puso él.
// ─────────────────────────────────────────────────────────────────────────────

//: Lo que CE3X llama «Datos generales»: lo que fija la normativa y la zona.
const GENERALES = [
    { k: 'normativa', etiqueta: 'Normativa vigente', campo: 'normativa',
      opciones: ['Anterior', 'NBE-CT-79', 'C.T.E.', 'CTE 2013'] },
    { k: 'anio', etiqueta: 'Año construcción', campo: 'ano_construccion', tipo: 'number' },
    // El campo [1] del .cex: el tipo de vivienda en un residencial, y en un
    // terciario el PERFIL DE USO y si es el edificio entero o un local. Sale
    // uno u otro según el programa (`soloRes` / `soloTer`).
    { k: 'tipo_edificio', etiqueta: 'Tipo de edificio', campo: 'tipo_edificio',
      opciones: TIPOS_RESIDENCIAL_CE3X, soloRes: true },
    { k: 'perfil_uso', etiqueta: 'Perfil de uso', campo: 'perfil_uso',
      opciones: PERFILES_USO_CE3X, soloTer: true },
    { k: 'ambito', etiqueta: 'Se certifica', campo: 'ambito',
      opciones: AMBITOS_CE3X, soloTer: true },
    { k: 'zona', etiqueta: 'Zona climática HE-1', campo: 'zona_climatica_he1' },
    { k: 'zona_climatica_he4', etiqueta: 'Zona climática HE-4', campo: 'zona_climatica_he4',
      opciones: ['I', 'II', 'III', 'IV', 'V'] },
];

//: Y lo que llama «Definición del edificio»: lo que se mide.
const EDIFICIO = [
    { k: 'superficie_util_habitable', etiqueta: 'Superficie útil habitable',
      campo: 'superficie_util_habitable', tipo: 'number', unidad: 'm²' },
    { k: 'altura_libre_planta', etiqueta: 'Altura libre de planta',
      campo: 'altura_libre_planta', tipo: 'number', paso: '0.1', unidad: 'm' },
    { k: 'n_plantas_habitables', etiqueta: 'Número de plantas habitables',
      campo: 'n_plantas_habitables', tipo: 'number' },
    { k: 'ventilacion', etiqueta: 'Ventilación del inmueble', campo: 'ventilacion',
      tipo: 'number', paso: '0.01', unidad: 'ren/h' },
    { k: 'demanda_acs', etiqueta: 'Demanda diaria de ACS', campo: 'demanda_acs',
      tipo: 'number', unidad: 'l/día' },
    { k: 'masa_particiones', etiqueta: 'Masa de las particiones internas',
      campo: 'masa_particiones', opciones: ['Ligera', 'Media', 'Pesada'] },
];

//: Lo que CE3X 3.x pide de más en «Datos generales» (RD 390/2021). Sin ellos NO
//: califica. Se proponen de lo que ya dice la ficha y se pueden cambiar: se
//: guardan con el trabajo (`ajustes.ce3x31`), no en ninguna otra ficha. Los
//: rótulos dicen a QUÉ se refiere cada uno («Ampliación del manual de usuario
//: CE3X» de la 3.2, 6.2-6.6): la superficie útil y las unidades, a lo que se
//: certifica; las plantas sobre y bajo rasante, al EDIFICIO entero.
const GENERALES_31 = [
    { k: 'superficie_util', etiqueta: 'Superficie útil (RD 390/2021) · de lo que se certifica',
      tipo: 'number', unidad: 'm²' },
    { k: 'unidades_uso', etiqueta: 'Nº de viviendas o unidades de uso · de lo que se certifica',
      tipo: 'number' },
    { k: 'plantas_sobre_rasante', etiqueta: 'Plantas sobre rasante · del edificio entero',
      tipo: 'number' },
    { k: 'plantas_bajo_rasante', etiqueta: 'Plantas bajo rasante · del edificio entero',
      tipo: 'number' },
];

//: Lo que se corrige del TITULAR, y en qué columna de `clientes` se escribe.
//: Tiene que decir lo mismo que `CAMPOS_CLIENTE` en `ceeEnvolventeCex.js`, que
//: es la lista que MANDA: lo que no esté allí no se guarda, y desde aquí no se
//: vería por qué. Son los de «Datos del cliente» de CE3X y ni uno más.
const CLIENTE = [
    { k: 'nombre_razon_social', etiqueta: 'Nombre o razón social', ancho: true },
    { k: 'apellidos', etiqueta: 'Apellidos', ancho: true },
    { k: 'direccion', etiqueta: 'Dirección', ancho: true },
    { k: 'provincia', etiqueta: 'Provincia' },
    { k: 'municipio', etiqueta: 'Localidad' },
    { k: 'codigo_postal', etiqueta: 'Código postal' },
    { k: 'tlf', etiqueta: 'Teléfono' },
    { k: 'email', etiqueta: 'E-mail', ancho: true, minusculas: true },
];

//: Y los del TÉCNICO, que son los de su ficha de Prescriptores. El teléfono y
//: el correo se escriben en `*_responsable`: son los de la PERSONA que firma
//: —lo que CE3X pide—, no los generales de la empresa.
//:
//: Quien firma y la empresa en la que ejerce son DOS cosas y cada una tiene su
//: casilla en el .cex. `razon_social` es la identidad de la FICHA (con la que
//: sale en la app y en la facturación) y solo ocupa la casilla de la empresa
//: cuando no consta ninguna, que es lo correcto en un autónomo.
const TECNICO = [
    { k: 'nombre_responsable', etiqueta: 'Nombre' },
    { k: 'apellidos_responsable', etiqueta: 'Apellidos' },
    { k: 'nif_responsable', etiqueta: 'NIF' },
    { k: 'empresa_razon_social', etiqueta: 'Razón social (empresa)', ancho: true },
    { k: 'empresa_cif', etiqueta: 'CIF de la empresa' },
    { k: 'razon_social', etiqueta: 'Nombre de su ficha' },
    { k: 'cif', etiqueta: 'NIF/CIF de la ficha' },
    { k: 'direccion', etiqueta: 'Dirección', ancho: true },
    { k: 'provincia', etiqueta: 'Provincia' },
    { k: 'municipio', etiqueta: 'Localidad' },
    { k: 'codigo_postal', etiqueta: 'Código postal' },
    { k: 'tlf_responsable', etiqueta: 'Teléfono' },
    { k: 'email_responsable', etiqueta: 'E-mail', ancho: true, minusculas: true },
    { k: 'titulacion', etiqueta: 'Titulación', ancho: true },
    { k: 'colegio_profesional', etiqueta: 'Colegio profesional' },
    { k: 'numero_colegiado', etiqueta: 'Nº de colegiado' },
];

// ─────────────────────────────────────────────────────────────────────────────

/**
 * DATOS ADMINISTRATIVOS: de quién es, dónde está y quién lo firma.
 *
 * Se entra a COMPROBARLOS: un certificado a nombre de otro titular, o sin
 * técnico, es de las pocas cosas que no se arreglan reabriendo el `.cex`. Y lo
 * que haya que arreglar se arregla aquí mismo —sin cerrar la pestaña ni perder
 * el sitio del plano—, pero escribiendo en la FICHA de la que salen.
 */
export function PanelAdministrativos({ datos, fuente, puedeCliente = false,
                                       puedeTecnico = false,
                                       onGuardarCliente, onGuardarTecnico,
                                       version = null, terciario = false,
                                       ce3x31Puestos = {}, onCambiarCe3x31,
                                       obraExt = false }) {
    const a = datos?.ficha?.administrativos || {};
    const t = datos?.ficha?.tecnico;
    const v = (x) => x?.valor ?? null;
    //: El `de:` solo se enseña cuando NO es lo obvio: «ficha del cliente»
    //: repetido en siete filas es ruido, y lo que hay que ver es la excepción.
    const salvoObvio = (d) => (d && d !== 'ficha del cliente' ? d : null);
    //: La obra de un certificador EXTERNO (app de certificadores, origen `ext`)
    //: no tiene ficha de cliente ni de Prescriptores: el titular es de la obra y
    //: el técnico es su perfil. Se dice dónde se corrige cada uno.
    const pies = obraExt ? {
        ventana: 'Salen de la obra y de Catastro. No queda una copia dentro del .cex: '
                 + 'si algo no está bien, corrígelo en su sitio y vuelve a generarlo.',
        cliente: 'El titular se corrige en la ficha de la obra.',
        tecnico: 'Son los datos de tu perfil: se corrigen en «Perfil» y valen para todos tus certificados.',
        sinTecnico: 'No constan los datos del técnico: completa tu perfil (nombre, NIF y titulación) '
                    + 'para que salgan en el .cex, o ponlos después en CE3X.',
    } : {
        ventana: 'Salen del expediente y de Catastro. Lo que se edita aquí se guarda en la '
                 + 'ficha del cliente y en la de Prescriptores, que es de donde lo lee todo '
                 + 'lo demás: no queda una copia dentro del .cex.',
        cliente: 'Se escribe en la ficha del cliente, la misma que abre el expediente.',
        tecnico: 'Se escribe en su ficha de Prescriptores: vale para todos los certificados que '
                 + 'firme, no solo para éste. Sin empresa declarada, la casilla «Razón social» la '
                 + 'ocupa el nombre de su ficha — que es lo correcto en un autónomo.',
        sinTecnico: null,
    };
    return (
        <Ventana titulo="Datos administrativos" pie={pies.ventana}>
            <Grupo titulo="Localización e identificación del edificio">
                <Fila rotulo="Nombre del edificio" v={v(a.nombre_edificio)} ancho />
                <Fila rotulo="Dirección" v={v(a.direccion)} ancho />
                <Fila rotulo="Provincia" v={v(a.provincia)} />
                <Fila rotulo="Localidad" v={v(a.localidad_texto)} />
                <Fila rotulo="Código postal" v={v(a.codigo_postal)} />
                <Fila rotulo="Referencia catastral" v={v(a.referencia_catastral)} />
            </Grupo>

            <GrupoFicha titulo="Datos del cliente" campos={CLIENTE}
                        valores={fuente?.cliente} puede={puedeCliente}
                        onGuardar={onGuardarCliente}
                        pie={pies.cliente}>
                <Fila rotulo="Nombre o razón social" v={v(a.cliente_nombre)} ancho />
                <Fila rotulo="Dirección" v={v(a.cliente_direccion)} ancho />
                <Fila rotulo="Provincia" v={v(a.cliente_provincia)} />
                <Fila rotulo="Localidad" v={v(a.cliente_localidad)} />
                <Fila rotulo="Código postal" v={v(a.cliente_cp)} />
                {/* El teléfono y el correo pueden salir de la PERSONA DE
                    CONTACTO cuando el titular no dio los suyos, y entonces el
                    `de:` lo dice con su nombre: no es lo mismo el correo de
                    quien firma que el de quien lleva la obra. */}
                <Fila rotulo="Teléfono" v={v(a.cliente_telefono)}
                      de={salvoObvio(a.cliente_telefono?.de)} />
                <Fila rotulo="E-mail" v={v(a.cliente_email)}
                      de={salvoObvio(a.cliente_email?.de)} ancho />
            </GrupoFicha>

            <GrupoFicha titulo="Datos del técnico certificador" campos={TECNICO}
                        valores={fuente?.tecnico} puede={puedeTecnico && !!t}
                        onGuardar={onGuardarTecnico}
                        pie={pies.tecnico}>
                {t ? (
                    <>
                        <Fila rotulo="Nombre y apellidos" v={t.nombre} />
                        <Fila rotulo="NIF" v={t.nif} />
                        <Fila rotulo="Razón social" v={t.empresa} />
                        <Fila rotulo="CIF" v={t.cif_empresa} />
                        <Fila rotulo="Dirección" v={t.direccion} ancho />
                        <Fila rotulo="Provincia" v={t.provincia} />
                        <Fila rotulo="Localidad" v={t.municipio} />
                        <Fila rotulo="Código postal" v={t.codigo_postal} />
                        <Fila rotulo="Teléfono" v={t.telefono} />
                        <Fila rotulo="E-mail" v={t.email} ancho />
                        <Fila rotulo="Titulación habilitante" v={t.titulacion} ancho />
                    </>
                ) : pies.sinTecnico ? (
                    <p className="text-[12px] text-amber-300/90">{pies.sinTecnico}</p>
                ) : (
                    <p className="text-[12px] text-amber-300/90">
                        El expediente no tiene certificador asignado: el <code>.cex</code> sale
                        sin los datos del técnico y hay que ponerlos en CE3X. Asígnalo en el
                        módulo CEE del expediente.
                    </p>
                )}
            </GrupoFicha>

            {/* Lo que CE3X 3.x pide de más en Datos administrativos. No es de
                ninguna ficha de la app —es una decisión del certificado—, así
                que se guarda con el trabajo y no en Clientes ni Prescriptores. */}
            {esModerna(version?.version) && (
                <Administrativos31 version={version} terciario={terciario}
                                   tecnico={t} puestos={ce3x31Puestos}
                                   onCambiar={onCambiarCe3x31} />
            )}
        </Ventana>
    );
}

/**
 * Datos administrativos de la 3.1: la TITULACIÓN como desplegable, el USO del
 * edificio y su PROTECCIÓN. La titulación sale de la del técnico; el uso, del
 * programa (en un terciario, de la actividad de la iluminación). Todo editable,
 * y lo tocado se dice como el resto de la ficha.
 */
function Administrativos31({ version, terciario, tecnico, puestos = {}, onCambiar }) {
    const val = version?.valores || {};
    const de = version?.de || {};
    const v = (k) => ({ valor: val[k] ?? null, de: de[k] });
    const grado = puestos.grado_proteccion || val.grado_proteccion || 'Ninguna';
    const partes = Array.isArray(puestos.partes_protegidas) ? puestos.partes_protegidas
        : (val.partes_protegidas || []);
    const alternarParte = (x) => onCambiar?.('partes_protegidas',
        partes.includes(x) ? partes.filter(y => y !== x) : [...partes, x]);
    return (
        <Grupo titulo={`Lo que pide CE3X ${version?.version || ''}`}>
            <Campo c={{ k: 'uso', etiqueta: 'Uso del edificio', opciones: usosDePrograma(terciario),
                        ancho: true }}
                   v={v('uso')} puesto={puestos.uso} onCambiar={onCambiar} />
            <Campo c={{ k: 'grado_proteccion', etiqueta: 'Grado de protección',
                        opciones: GRADOS_PROTECCION_31, ancho: true }}
                   v={v('grado_proteccion')} puesto={puestos.grado_proteccion}
                   onCambiar={onCambiar} />
            {grado !== 'Ninguna' && (
                <div className="flex flex-wrap items-center gap-2 text-[12px] md:col-span-2">
                    <dt className="w-44 shrink-0 text-white/45">Partes protegidas</dt>
                    <dd className="flex flex-wrap gap-1.5">
                        {PARTES_PROTEGIDAS_31.map(x => (
                            <button key={x} onClick={() => alternarParte(x)}
                                    className={`rounded-md border px-2 py-0.5 text-[11px] font-bold
                                        ${partes.includes(x) ? 'border-brand/60 text-brand'
                                                             : 'border-white/10 text-white/45'}`}>
                                {partes.includes(x) ? <><Glifo g="✓" size={12} />{' '}</> : ''}{x}
                            </button>
                        ))}
                    </dd>
                </div>
            )}
            {/* La titulación: en la 3.1 es un DESPLEGABLE. Un texto que no casa
                sale en el XML como «Otra(.*)», así que se propone la opción que
                corresponde a la que tiene escrita el técnico en su ficha. */}
            {tecnico && (
                <Campo c={{ k: 'titulacion', etiqueta: 'Titulación (desplegable)',
                            opciones: TITULACIONES_31.slice(0, -1), ancho: true }}
                       v={v('titulacion')} puesto={puestos.titulacion} onCambiar={onCambiar} />
            )}
        </Grupo>
    );
}

/**
 * Un recuadro de la ficha que además se puede CORREGIR.
 *
 * Dos caras a propósito. En lectura enseña lo que va a ir al `.cex` —el nombre
 * ya compuesto con los apellidos, la provincia pasada por el desplegable de
 * CE3X— que es lo que hay que revisar. En edición enseña las COLUMNAS, que es
 * lo único sobre lo que se puede escribir: sobre un valor compuesto no se
 * puede, y dejar editable «Nombre o razón social» obligaría a adivinar dónde
 * acaba el nombre y empiezan los apellidos.
 *
 * Sin permiso no hay botón: el certificador ve el bloque del cliente igual que
 * hasta ahora.
 */
function GrupoFicha({ titulo, campos, valores, puede, onGuardar, pie, children }) {
    const [editando, setEditando] = useState(false);
    const [form, setForm] = useState({});
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState(null);

    const abrir = () => {
        setForm(Object.fromEntries(campos.map(c => [c.k, valores?.[c.k] ?? ''])));
        setError(null);
        setEditando(true);
    };

    const guardar = async () => {
        setGuardando(true);
        setError(null);
        try {
            await onGuardar?.(form);
            setEditando(false);
        } catch (e) {
            setError(e?.response?.data?.error || 'No se ha podido guardar.');
        } finally {
            setGuardando(false);
        }
    };

    const accion = !puede ? null : editando ? (
        <div className="flex items-center gap-2">
            <button onClick={() => setEditando(false)} disabled={guardando}
                    className="text-[10px] font-bold uppercase tracking-widest
                               text-white/35 hover:text-white/70">
                Cancelar
            </button>
            <button onClick={guardar} disabled={guardando}
                    className="rounded-lg bg-brand/15 px-2.5 py-1 text-[10px] font-black
                               uppercase tracking-widest text-brand hover:bg-brand/25
                               disabled:opacity-50">
                {guardando ? 'Guardando…' : 'Guardar'}
            </button>
        </div>
    ) : (
        <button onClick={abrir}
                className="text-[10px] font-bold uppercase tracking-widest
                           text-white/35 hover:text-brand">
            <Glifo g="✎" size={12} /> Editar
        </button>
    );

    return (
        <Grupo titulo={titulo} accion={accion}>
            {editando
                ? campos.map(c => (
                    <CampoFuente key={c.k} c={c} valor={form[c.k] ?? ''}
                                 onCambiar={x => setForm(f => ({ ...f, [c.k]: x }))} />
                  ))
                : children}
            {editando && pie && (
                <p className="md:col-span-2 pt-1 text-[10.5px] text-white/30">{pie}</p>
            )}
            {error && (
                <p className="md:col-span-2 text-[11px] text-red-300">{error}</p>
            )}
        </Grupo>
    );
}

/** Un campo del formulario: una COLUMNA, con su rótulo de CE3X. */
function CampoFuente({ c, valor, onCambiar }) {
    return (
        <div className={`flex items-center gap-2 text-[12px] ${c.ancho ? 'md:col-span-2' : ''}`}>
            <dt className="w-44 shrink-0 text-white/45">{c.etiqueta}</dt>
            <dd className="min-w-0 flex-1">
                <input
                    value={valor} aria-label={c.etiqueta}
                    onChange={e => onCambiar(e.target.value)}
                    // `no-uppercase` en el correo: la regla global de `index.css`
                    // pone en MAYÚSCULAS todo `input`, y un email se guarda en
                    // minúsculas — se vería una cosa y se guardaría otra.
                    className={`w-full rounded-md border border-white/10 bg-white/[0.04]
                                px-2 py-1 text-[12.5px] font-bold
                                ${c.minusculas ? 'no-uppercase lowercase' : ''}`} />
            </dd>
        </div>
    );
}

/** DATOS GENERALES: la normativa, la zona y lo que mide el edificio. */
export function PanelGenerales({ datos, puestos = {}, retocadas = {},
                                 tipoCe3x, onCambiarTipo,
                                 version = null, onCambiarVersion,
                                 ce3x31Puestos = {}, onCambiarCe3x31,
                                 onCambiarDato, onCambiarU, construcciones,
                                 onCambiarConstrucciones, guardandoConstrucciones,
                                 imagenes, traendoImagenes, onTraerImagenes,
                                 onSustituirImagen, onQuitarImagen }) {
    const g = datos?.ficha?.generales || {};
    const a = datos?.ficha?.administrativos || {};
    const t = datos?.ficha?.termicas || {};
    const terciario = esTerciarioCe3x(tipoCe3x?.tipo);
    const es31 = esModerna(version?.version);
    //: La normativa tiene los tramos de SU versión: cuatro en la 2.3, siete en
    //: la 3.1. El resto de campos no cambia.
    const generales = GENERALES.filter(c => (terciario ? !c.soloRes : !c.soloTer))
        .map(c => (c.k === 'normativa'
            ? { ...c, opciones: es31 ? NORMATIVAS_31 : NORMATIVAS_23 } : c));
    //: Las que el certificador puede retocar. La medianera no está: es
    //: adiabática (U = 0) por definición, y si al otro lado hay un local, lo
    //: que se cambia es el TIPO de la pared, no su transmitancia.
    const us = [
        ['fachada', 'Fachada', t.fachada], ['cubierta', 'Cubierta', t.cubierta],
        ['suelo_terreno', 'Suelo', t.suelo_terreno],
        ['particion_superior', 'Particiones', t.particion_superior],
    ];
    const campo = (c) => (
        <Campo key={c.k} c={c} v={g[c.campo]} puesto={puestos[c.k]} onCambiar={onCambiarDato} />
    );
    return (
        <Ventana titulo="Datos generales">
            {/* El PROGRAMA de CE3X: lo primero que pregunta al crear un
                certificado. Va arriba del todo porque de él cuelga qué se pide
                debajo (tipo de vivienda o perfil de uso) y la iluminación. */}
            {tipoCe3x && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border
                                border-white/[0.07] px-4 py-2.5">
                    <p className="text-[11px] font-bold text-brand">Tipo de edificio (CE3X)</p>
                    <b className={`rounded-md border px-2 py-0.5 text-[11.5px] font-black uppercase
                                   tracking-wider ${tipoCe3x.elegido ? 'border-brand/40 text-brand'
                                                                    : 'border-amber-500/40 text-amber-200'}`}>
                        {etiquetaTipoCe3x(tipoCe3x.tipo)}
                    </b>
                    {!tipoCe3x.elegido && (
                        <span className="text-[11px] text-amber-200/80">propuesto, sin confirmar</span>
                    )}
                    <button onClick={onCambiarTipo}
                            className="ml-auto rounded-lg border border-white/10 px-2.5 py-1
                                       text-[10px] font-bold uppercase tracking-wider text-white/45
                                       hover:border-white/30 hover:text-white">
                        {tipoCe3x.elegido ? 'Cambiar' : 'Elegir'}
                    </button>
                </div>
            )}

            {/* La VERSIÓN de CE3X: la 3.2 es la vigente desde el 08/10/2026 y la
                que sale si nadie dice otra cosa. Va arriba porque de ella cuelga
                qué se pide debajo. */}
            {version && (
                <VersionCe3x version={version} onCambiar={onCambiarVersion} />
            )}

            <Grupo titulo="Datos generales">
                {generales.map(campo)}
                {/* CE3X los repite aquí y salen de los administrativos: se
                    enseñan para poder comprobarlos, no para teclearlos dos veces. */}
                <Fila rotulo="Provincia" v={a.provincia?.valor} />
                <Fila rotulo="Localidad" v={a.localidad_texto?.valor} />
            </Grupo>

            <Grupo titulo="Definición del edificio">
                {EDIFICIO.map(campo)}
            </Grupo>

            {/* Lo que la 3.x pide de más: sin ello NO califica. Se propone de
                lo de arriba y se puede cambiar. */}
            {es31 && (
                <Grupo titulo={`Lo que pide CE3X ${version?.version}`}>
                    {GENERALES_31.map(c => (
                        <Campo key={c.k} c={c}
                               v={{ valor: version?.valores?.[c.k] ?? null, de: version?.de?.[c.k] }}
                               puesto={ce3x31Puestos[c.k]} onCambiar={onCambiarCe3x31} />
                    ))}
                </Grupo>
            )}

            <Construcciones lista={construcciones} onCambiar={onCambiarConstrucciones}
                            guardando={guardandoConstrucciones} />

            <Imagenes imagenes={imagenes} trayendo={traendoImagenes}
                      onTraer={onTraerImagenes}
                      onSustituir={onSustituirImagen} onQuitar={onQuitarImagen} />

            {/* No es un apartado de CE3X: allí la U va dentro de cada
                cerramiento. Aquí sale de la GUÍA DE TRANSMITANCIAS por época y
                zona —la misma que estudió la oportunidad— y vale para todo el
                edificio, así que va con el año y la normativa, que es de donde
                sale. La de UNA pared concreta se cambia en su panel del plano. */}
            <Grupo titulo="Transmitancias de la época (W/m²K)">
                {us.map(([clave, etiqueta, v]) => (
                    <div key={clave} className="flex items-center gap-2 text-[12px]">
                        <dt className="w-44 shrink-0 text-white/45">{etiqueta}</dt>
                        <dd className="flex items-center gap-2">
                            <CampoDecimal
                                valor={v?.u ?? ''}
                                aria-label={`transmitancia de ${etiqueta}`}
                                onCambio={n => onCambiarU?.(clave, n)}
                                alVaciar={() => onCambiarU?.(clave, null)}
                                className={`w-[74px] rounded-md border bg-white/[0.04] px-2 py-1
                                            text-[12.5px] font-bold tabular-nums
                                    ${retocadas[clave] !== undefined
                                        ? 'border-brand/60 text-brand' : 'border-white/10'}`} />
                            <span className="text-[11px] text-white/30">masa {v?.masa}</span>
                            {retocadas[clave] !== undefined && (
                                <button onClick={() => onCambiarU?.(clave, null)}
                                        className="text-[10px] text-white/35 hover:text-white/70">
                                    volver a la tabla
                                </button>
                            )}
                        </dd>
                    </div>
                ))}
                <p className="col-span-full text-[10.5px] leading-relaxed text-white/35">
                    {t._de}
                </p>
            </Grupo>
        </Ventana>
    );
}

/**
 * La VERSIÓN de CE3X con la que se escribe el `.cex`.
 *
 * La 3.2 es la vigente (desde el 08/10/2026); la 3.1 la guarda con la misma
 * forma, y la 2.3 queda para cuando se pida expresamente. El CÁLCULO es el mismo
 * en las tres (medido con el motor de cada una); cambian la forma del fichero y
 * lo que pide cada versión.
 */
export function VersionCe3x({ version, onCambiar, compacto = false }) {
    return (
        <div className={`flex flex-wrap items-center gap-3 ${compacto ? ''
            : 'rounded-xl border border-white/[0.07] px-4 py-2.5'}`}>
            <p className={compacto ? 'text-[12px] text-white/45'
                                   : 'text-[11px] font-bold text-brand'}>
                {compacto ? 'Versión de CE3X' : 'Versión de CE3X'}
            </p>
            <div className="flex items-center gap-1">
                {VERSIONES_CE3X.map(x => (
                    <button key={x.valor} onClick={() => onCambiar?.(x.valor)}
                            title={x.ayuda}
                            className={`rounded-md border px-2 py-0.5 text-[11.5px] font-black
                                        uppercase tracking-wider transition
                                ${version?.version === x.valor
                                    ? 'border-brand/50 bg-brand/15 text-brand'
                                    : 'border-white/10 text-white/40 hover:text-white/75'}`}>
                        {x.etiqueta}
                    </button>
                ))}
            </div>
            <span className="text-[11px] text-white/40">
                {(VERSIONES_CE3X.find(x => x.valor === version?.version) || {}).ayuda}
                {!version?.elegida && ' · por defecto'}
            </span>
        </div>
    );
}

/**
 * La foto de fachada y el croquis de parcela, que van DENTRO del `.cex`.
 *
 * Se piden a demanda y no solas, y por eso hay un botón: son dos consultas a
 * Catastro, y esta pantalla se abre muchas veces. El helper las cachea por
 * referencia catastral, así que mirarlas aquí no cuesta una petición más cuando
 * luego se genere.
 *
 * REGLA — que falten NO impide generar. Muchos inmuebles no tienen foto de
 * fachada registrada y el certificado es igual de válido sin ella: se dice, y se
 * pone en CE3X si se tiene.
 */
/**
 * El desglose de construcciones del Catastro, con cuáles CUENTAN.
 *
 * Es la misma tabla de la ficha técnica de la oportunidad, donde una persona
 * marcó qué entra. De ahí salen la superficie útil habitable y el número de
 * plantas de arriba, y qué plantas se dibujan y se miden: un desglose que solo
 * vive en otra pantalla no lo comprueba nadie, y es justo donde se cuela que una
 * planta que consta como almacén sea en realidad vivienda.
 *
 * Se ENSEÑA, no se edita: se marca donde se marcó siempre. Editarlo aquí dejaría
 * la oportunidad diciendo una superficie y el certificado otra, que es el
 * descuadre que el botón ⓘ del módulo CEE viene avisando.
 */
function Construcciones({ lista, onCambiar, guardando }) {
    if (!lista?.length) return null;
    const cuentan = lista.filter(c => c.cuenta);
    const total = cuentan.reduce((s, c) => s + (Number(c.superficie) || 0), 0);
    const niveles = new Set(cuentan.map(c => c.nivel));
    //: Lo que cuenta porque Catastro no declara NINGUNA vivienda y se mide todo
    //: no lo ha decidido nadie: se dice aparte y con otras palabras.
    const porDefecto = lista.some(c => c.por_defecto);
    const corregidas = lista.filter(c => !c.por_defecto && c.catastro !== null
                                      && c.catastro !== undefined
                                      && !!c.catastro !== !!c.cuenta);
    //: Por CLAVE, no por código: dos filas pueden compartir código (la vivienda
    //: y la piscina de 26RES080_OP85) y al marcar una se marcaban las dos.
    const claveDe = (x) => x.clave || x.codigo;
    const alternar = (c) => onCambiar?.(
        lista.filter(x => (claveDe(x) === claveDe(c) ? !x.cuenta : x.cuenta)).map(claveDe));

    return (
        <div className="rounded-xl border border-white/[0.07] px-4 pb-3 pt-2.5">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-[11px] font-bold text-brand">Qué se mide de este edificio</p>
                <span className="text-[10.5px] text-white/35">
                    {onCambiar ? 'marca las que cuentan' : 'lo marcado en la ficha técnica'}
                </span>
                <span className="ml-auto text-[11px] tabular-nums text-white/55">
                    {guardando ? <span className="text-brand">volviendo a medir…</span> : <>
                        <b className="text-white/85">{miles(Math.round(total))} m²</b>
                        {' · '}{niveles.size} {niveles.size === 1 ? 'planta' : 'plantas'}
                    </>}
                </span>
            </div>

            <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-[11.5px]">
                    <thead>
                        <tr className="text-[9.5px] uppercase tracking-wider text-white/30">
                            <th className="w-9 py-1 text-left">Cal.</th>
                            <th className="py-1 text-left">Uso</th>
                            <th className="py-1 text-left">Planta</th>
                            <th className="py-1 text-left">Código</th>
                            <th className="py-1 text-right">Superficie</th>
                        </tr>
                    </thead>
                    <tbody>
                        {lista.map(c => (
                            <tr key={claveDe(c)}
                                // Lo que NO cuenta se atenúa, pero se LEE: en tema
                                // claro /25 daba 2,6:1 y saber qué se dejó fuera es
                                // la mitad del valor de este desglose.
                                className={`border-t border-white/[0.05] ${
                                    c.cuenta ? 'text-white/80' : 'text-white/60'}`}>
                                <td className="py-1">
                                    {onCambiar
                                        ? <input type="checkbox" checked={c.cuenta}
                                                 disabled={guardando}
                                                 onChange={() => alternar(c)}
                                                 aria-label={`contar ${c.uso} de ${c.planta}`}
                                                 className="h-3.5 w-3.5 accent-[var(--brand)]" />
                                        : (c.cuenta ? <Glifo g="✔" /> : '')}
                                </td>
                                <td className="py-1 font-semibold">{c.uso || '—'}</td>
                                <td className="py-1">{c.planta ?? '—'}</td>
                                <td className="py-1 tabular-nums text-white/30">{c.codigo}</td>
                                <td className="py-1 text-right tabular-nums">
                                    {miles(Math.round(Number(c.superficie) || 0))} m²
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {lista.some(c => c.por_tipo) && (
                <p className="mt-2 text-[10.5px] leading-relaxed text-white/50">
                    Es un <b className="text-white/70">terciario</b>: cuentan también los usos que
                    Catastro no da por vivienda ({[...new Set(lista.filter(c => c.por_tipo)
                        .map(c => c.uso).filter(Boolean))].join(', ')}). Almacén, garaje y comunes
                    siguen fuera. Desmarca lo que no se acondicione.
                </p>
            )}
            {porDefecto && (
                <p className="mt-2 text-[10.5px] leading-relaxed text-amber-200/80">
                    <Glifo g="⚠" size={12} /> Catastro no declara ninguna vivienda en esta finca (todo consta como{' '}
                    {[...new Set(lista.map(c => c.uso).filter(Boolean))].join(' / ') || 'otro uso'}),
                    así que se mide el edificio ENTERO. Desmarca lo que no sea vivienda.
                </p>
            )}
            {corregidas.length > 0 && (
                <p className="mt-2 text-[10.5px] leading-relaxed text-amber-200/80">
                    <Glifo g="⚠" size={12} /> {corregidas.map(c => (
                        `${c.uso} de ${c.planta ?? `nivel ${c.nivel}`} `
                        + (c.cuenta ? 'CUENTA aunque Catastro no lo tenga por habitable'
                                    : 'NO cuenta aunque Catastro lo tenga por habitable')
                    )).join('; ')}. Lo decidió una persona, no el uso de Catastro.
                </p>
            )}

            <p className="mt-2 text-[10.5px] leading-relaxed text-white/35">
                De aquí salen la superficie útil y el nº de plantas de arriba, y qué plantas
                se dibujan y se miden: al marcar, el edificio se vuelve a medir.
                <b className="text-white/50"> La simulación de la oportunidad no se
                recalcula</b> — lo que cambia es lo que mide el certificado.
            </p>
        </div>
    );
}

function Imagenes({ imagenes, trayendo, onTraer, onSustituir, onQuitar }) {
    // Se piden SOLAS al abrir esta ventana. El backend las cachea por referencia
    // catastral y es la misma caché con la que se genera el .cex, así que
    // mirarlas no cuesta ni una petición más a Catastro — y una imagen detrás de
    // un botón es una imagen que nadie comprueba.
    useEffect(() => { if (!imagenes && onTraer) onTraer(); },
              [imagenes, onTraer]);

    return (
        <div className="rounded-xl border border-white/[0.07] px-4 pb-3 pt-2.5">
            <div className="mb-2 flex flex-wrap items-center gap-3">
                <p className="text-[11px] font-bold text-brand">Imágenes del certificado</p>
                <span className="text-[10.5px] text-white/35">
                    Es lo que va a ir DENTRO del <code>.cex</code>.
                </span>
                <button onClick={onTraer} disabled={trayendo || !onTraer}
                        className="ml-auto rounded-lg border border-white/10 px-2.5 py-1
                                   text-[10px] font-bold uppercase tracking-wider text-white/45
                                   hover:border-white/30 hover:text-white disabled:opacity-40">
                    {trayendo ? 'Trayéndolas…' : <><Glifo g="↻" size={12} /> Refrescar</>}
                </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <Foto titulo="Imagen del edificio" cual="fachada"
                      b64={imagenes?.foto_edificio} cargando={trayendo && !imagenes}
                      puesta={imagenes?.sustituidas?.fachada}
                      fallo={!!imagenes?.fallos?.fachada}
                      onSustituir={onSustituir} onQuitar={onQuitar} />
                <Foto titulo="Plano de situación" cual="croquis"
                      b64={imagenes?.plano_situacion} cargando={trayendo && !imagenes}
                      puesta={imagenes?.sustituidas?.croquis}
                      fallo={!!imagenes?.fallos?.croquis}
                      onSustituir={onSustituir} onQuitar={onQuitar} />
            </div>

            {imagenes?.avisos?.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-[10.5px] leading-relaxed text-amber-200/80">
                    {imagenes.avisos.map((a, i) => <li key={i}>· {a}</li>)}
                </ul>
            )}
        </div>
    );
}

//: El `data:` se compone mirando los primeros bytes y no cableando un tipo: la
//: fachada llega en JPEG y el croquis de parcela en PNG, y con el tipo
//: equivocado el navegador no pinta ninguna de las dos.
function aDataUrl(b64) {
    if (!b64) return null;
    const tipo = b64.startsWith('/9j/') ? 'jpeg' : b64.startsWith('iVBOR') ? 'png' : 'jpeg';
    return `data:image/${tipo};base64,${b64}`;
}

/**
 * Una de las dos imágenes, con su botón de sustituirla.
 *
 * REGLA — lo que se enseña es lo que va al fichero, venga de donde venga. Con la
 * vista pidiendo la de Catastro y el `.cex` escribiendo otra, la comprobación no
 * comprueba nada: las dos salen de `imagenesDelCex`.
 */
function Foto({ titulo, cual, b64, puesta, cargando, fallo, onSustituir, onQuitar }) {
    const [subiendo, setSubiendo] = useState(false);
    const src = aDataUrl(b64);

    async function elegir(e) {
        const f = e.target.files?.[0];
        e.target.value = '';                       // poder repetir el mismo fichero
        if (!f || !onSustituir) return;
        setSubiendo(true);
        try { await onSustituir(cual, f); } finally { setSubiendo(false); }
    }

    return (
        <figure className="min-w-0">
            <figcaption className="mb-1 flex items-center gap-2 text-[10.5px] uppercase
                                   tracking-wider text-white/35">
                {titulo}
                {puesta && (
                    <span className="rounded border border-brand/40 px-1 text-[9px]
                                     font-bold tracking-wider text-brand">
                        LA TUYA
                    </span>
                )}
            </figcaption>

            {src
                ? <img src={src} alt={titulo}
                       className="max-h-44 w-full rounded-lg border border-white/10
                                  object-contain" />
                : cargando
                    ? <p className="rounded-lg border border-white/10 px-2.5 py-3
                                    text-[11px] text-white/35">Trayéndola…</p>
                    // «No la tiene» y «no ha respondido» son cosas distintas: una
                    // es definitiva y la otra se arregla pulsando Refrescar. Con
                    // el mismo texto, un corte pasajero del WAF se leía como que
                    // la vivienda no tenía foto en Catastro.
                    : fallo
                        ? <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.05]
                                        px-2.5 py-3 text-[11px] leading-relaxed text-amber-200/80">
                              Catastro no ha respondido ahora mismo. Pulsa <b><Glifo g="↻" size={12} /> Refrescar</b>
                              en un rato — o pon la tuya aquí abajo.
                          </p>
                        : <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.05]
                                        px-2.5 py-3 text-[11px] leading-relaxed text-amber-200/80">
                              Catastro no la tiene. El certificado vale igual sin ella — o pon
                              la tuya aquí abajo.
                          </p>}

            <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <label className={`cursor-pointer rounded-lg border border-white/10 px-2 py-1
                                   text-[10px] font-bold uppercase tracking-wider
                                   ${subiendo ? 'text-white/25'
                                              : 'text-white/45 hover:border-brand/50 hover:text-brand'}`}>
                    {subiendo ? 'Subiendo…' : puesta ? 'Cambiarla' : 'Poner otra'}
                    <input type="file" accept="image/*" className="hidden"
                           disabled={subiendo || !onSustituir} onChange={elegir} />
                </label>
                {puesta && (
                    <button onClick={() => onQuitar?.(cual)}
                            className="text-[10px] text-white/35 hover:text-white/70">
                        volver a la de Catastro
                    </button>
                )}
            </div>
        </figure>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// INSTALACIONES: el equipo que se va a escribir, y se puede teclear.
//
// Leer la placa con IA es lo más rápido cuando hay foto, pero no siempre la hay
// —y hay datos que no están en ninguna placa: el depósito de ACS, el reparto
// entre dos aparatos, si la caldera está aislada—. Hasta ahora todo eso había
// que teclearlo DENTRO de CE3X, con el fichero ya abierto.
//
// REGLA — lo tecleado MANDA sobre lo derivado, y sale dicho en los avisos: es un
// dato que va a un certificado y tiene que constar que lo puso una persona.
//
// REGLA — los rótulos y las opciones son los de CE3X, pero lo que se escribe es
// la cadena del FICHERO: no son la misma («Biomasa densificada (pelets)» se
// guarda como `BiomasaDens`). Lo que no se ha visto en un `.cex` real se ofrece
// igual —sin «Caldera Condensación» no se puede declarar media España— pero
// marcado y con aviso.
// ─────────────────────────────────────────────────────────────────────────────
export function PanelInstalaciones({ fase = 'inicial', onFase, equipo, superficie,
                                     ajustes = {}, onAjuste, extras = [], onExtra,
                                     onAnadir, onBorrar, dosFases = true, iluminacion = null,
                                     conservados = [], aires = null, version = '3.2',
                                     origenes = null, children }) {
    const esFinal = fase === 'final';
    const [abierta, setAbierta] = useState('principal');

    // El del expediente, con lo tecleado encima; y los añadidos a mano.
    const principal = { ...(equipo || {}), ...limpio(ajustes) };
    const todos = [{ eq: principal, propio: true }, ...extras.map(x => ({ eq: x }))];
    //: El que se acaba de añadir se abre solo: si no, pulsar «+ Añadir» deja una
    //: línea plegada que pone «sin datos» y parece que no ha pasado nada.
    const anadir = (slot) => { setAbierta(extras.length); onAnadir?.(slot); };

    return (
        <Ventana titulo="Instalaciones">
            <SelectorFase fase={fase} onFase={onFase} dosFases={dosFases} />
            {children}

            <div className="flex flex-col gap-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">
                    {esFinal ? 'Instalaciones después de la obra' : 'Instalaciones del edificio'}
                </p>

                {/* En el FINAL el equipo es la aerotermia del expediente, con su
                    SCOP ensayado. Se puede cambiar su USO —dejarla en solo
                    calefacción y que el agua la dé otro equipo— y añadir lo que
                    instale la obra; el SCOP bueno se corrige en el expediente. */}
                {esFinal && (
                    <p className="text-[11.5px] leading-relaxed text-white/40">
                        El equipo es la <b className="text-white/70">aerotermia del
                        expediente</b>, con su SCOP ensayado. Aquí se cambia su uso y se añade lo
                        que instale la obra; lo demás del CEE inicial lo conserva el motor al
                        copiarlo.
                    </p>
                )}

                {/* PLEGADAS por defecto: una vivienda puede tener tres
                    equipos, y tres formularios abiertos a la vez son una
                    pantalla por la que hay que bajar para ver qué hay. El
                    resumen dice lo que se pregunta de un vistazo: qué es,
                    cómo se llama y con qué anda. */}
                <Equipo eq={principal} abierta={abierta === 'principal'}
                        onAbrir={() => setAbierta(abierta === 'principal' ? null : 'principal')}
                        origen="del expediente">
                    <FormularioEquipo eq={principal} superficie={superficie} principal
                                      version={version} origenes={origenes}
                                      puesto={ajustes} onCampo={onAjuste} />
                </Equipo>

                {extras.map((x, i) => (
                    <Equipo key={i} eq={x} abierta={abierta === i}
                            onAbrir={() => setAbierta(abierta === i ? null : i)}
                            onBorrar={() => onBorrar?.(i)}
                            origen={esAire(x) ? 'aire existente' : 'añadido a mano'}>
                        <FormularioEquipo eq={x} superficie={superficie}
                                          puesto={x} version={version}
                                          onCampo={(k, v) => onExtra?.(i, k, v)} />
                    </Equipo>
                ))}

                {esFinal && conservados.length > 0 && (
                    <Conservados lista={conservados} />
                )}

                {/* Los AIRES existentes van en el INICIAL: el final los conserva
                    al copiarlo (regla 72), y declararlos solo en el final dejaría
                    los dos certificados describiendo viviendas distintas. */}
                {!esFinal && (
                    <AiresAcondicionados aires={aires} extras={extras} superficie={superficie}
                                         onPoner={onAnadir} />
                )}

                <Anadir onAnadir={anadir} />
            </div>

            <Reparto equipos={todos.map(t => t.eq)} conservados={esFinal ? conservados : []}
                     onAnadir={anadir} />

            {/* La ILUMINACIÓN de un terciario. En el FINAL no se escribe: el
                final COPIA el inicial y la obra (el generador) no la toca, así
                que va la que lleve el inicial — con lo que se corrigiera en CE3X. */}
            {iluminacion && (esFinal ? (
                <p className="text-[11.5px] leading-relaxed text-white/40">
                    <b className="text-white/70">Iluminación:</b> el CEE final copia la del inicial
                    —la obra no la toca—. Se cambia en la cara «CEE inicial».
                </p>
            ) : <IluminacionTerciario {...iluminacion} />)}
        </Ventana>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// ILUMINACIÓN — solo en un terciario.
//
// En CE3X terciario la iluminación es una instalación más, una por zona (aquí,
// por planta), y sin ella no calcula. Se estima como la estima CE3X («Estimado»):
// una actividad del CTE HE-3, un tipo de lámpara y la iluminancia media; la
// potencia sale sola, P = VEEI · S · E / 100, que es la cuenta que hace CE3X
// (comprobada en los 80 registros «Estimado» del corpus).
//
// Lo del EDIFICIO manda en todas las plantas; una planta que sea otra cosa —la
// iglesia con aulas en el primero— lleva su propia actividad.
// ─────────────────────────────────────────────────────────────────────────────
function IluminacionTerciario({ datos, ajustes = {}, onCambiar, onCambiarNivel }) {
    const filas = datos?.filas || [];
    const defecto = datos?.defecto;
    const propio = (nivel) => ajustes.ilum_por_nivel?.[nivel] || {};
    const opcionesAct = ACTIVIDADES_ILUMINACION_CE3X;
    const lux = (v) => opcionesAct.find(a => a.valor === v)?.lux;

    return (
        <div className="rounded-xl border border-white/[0.07] px-4 pb-3 pt-2.5">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-[11px] font-bold text-brand">Iluminación (terciario)</p>
                <span className="text-[10.5px] text-white/35">
                    estimada como CE3X: actividad, lámpara e iluminancia
                </span>
            </div>

            <div className="grid gap-2 md:grid-cols-3">
                <label className="flex flex-col gap-1 text-[11px] text-white/45">
                    Actividad del edificio
                    <select value={ajustes.ilum_actividad || ''} aria-label="Actividad del edificio"
                            onChange={e => onCambiar?.('ilum_actividad', e.target.value || null)}
                            className={caja(!!ajustes.ilum_actividad, 'w-full')}>
                        <option value="">— Elegir —</option>
                        {opcionesAct.map(a => (
                            <option key={a.valor} value={a.valor}>{a.etiqueta || a.valor}</option>
                        ))}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-white/45">
                    Tipo de lámpara
                    <select value={ajustes.ilum_lampara || defecto?.lampara || 'LED'}
                            aria-label="Tipo de lámpara"
                            onChange={e => onCambiar?.('ilum_lampara', e.target.value || null)}
                            className={caja(!!ajustes.ilum_lampara, 'w-full')}>
                        {LAMPARAS_CE3X.map(l => <option key={l.valor} value={l.valor}>{l.valor}</option>)}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-white/45">
                    Iluminancia media (lux)
                    <CampoDecimal valor={ajustes.ilum_iluminancia ?? defecto?.iluminancia ?? ''}
                                  aria-label="Iluminancia media"
                                  onCambio={n => onCambiar?.('ilum_iluminancia', n)}
                                  alVaciar={() => onCambiar?.('ilum_iluminancia', null)}
                                  className={caja(ajustes.ilum_iluminancia !== undefined, 'w-full')} />
                </label>
            </div>

            {!defecto && (
                <p className="mt-2 text-[11px] leading-relaxed text-amber-200/85">
                    <Glifo g="⚠" size={12} /> Sin actividad no se escribe la iluminación, y CE3X no calcula un terciario
                    sin ella.
                </p>
            )}

            {filas.length > 0 && (
                <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-[11.5px]">
                        <thead>
                            <tr className="text-[9.5px] uppercase tracking-wider text-white/30">
                                <th className="py-1 text-left">Planta</th>
                                <th className="py-1 text-right">m²</th>
                                <th className="py-1 pl-3 text-left">Actividad</th>
                                <th className="py-1 text-right">lux</th>
                                <th className="py-1 text-right">Potencia</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filas.map(f => {
                                const suyo = propio(String(f.nivel));
                                return (
                                    <tr key={f.nivel} className="border-t border-white/[0.05] text-white/80">
                                        <td className="py-1 font-semibold">{f.planta}</td>
                                        <td className="py-1 text-right tabular-nums">
                                            {Math.round(Number(f.superficie) || 0)}
                                        </td>
                                        <td className="py-1 pl-3">
                                            <select value={suyo.actividad || ''}
                                                    aria-label={`actividad de ${f.planta}`}
                                                    onChange={e => onCambiarNivel?.(String(f.nivel),
                                                        'actividad', e.target.value || null)}
                                                    className={caja(!!suyo.actividad, 'max-w-[230px]')}>
                                                <option value="">
                                                    = la del edificio{defecto ? '' : ' (sin elegir)'}
                                                </option>
                                                {opcionesAct.map(a => (
                                                    <option key={a.valor} value={a.valor}>
                                                        {a.etiqueta || a.valor}
                                                    </option>
                                                ))}
                                            </select>
                                        </td>
                                        <td className="py-1 text-right">
                                            <CampoDecimal
                                                valor={suyo.iluminancia ?? f.iluminancia
                                                       ?? lux(suyo.actividad) ?? ''}
                                                aria-label={`iluminancia de ${f.planta}`}
                                                onCambio={n => onCambiarNivel?.(String(f.nivel),
                                                    'iluminancia', n)}
                                                alVaciar={() => onCambiarNivel?.(String(f.nivel),
                                                    'iluminancia', null)}
                                                className={caja(suyo.iluminancia !== undefined, 'w-[64px] text-right')} />
                                        </td>
                                        <td className="py-1 text-right tabular-nums text-white/55">
                                            {f.potencia ? `${miles(f.potencia)} W` : '—'}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            <p className="mt-2 text-[10.5px] leading-relaxed text-white/35">
                Va una por planta, con su superficie. La potencia la recalcula CE3X al abrir
                Instalaciones; si en la visita consta la potencia real de las luminarias, se
                cambia allí a «Conocido».
            </p>
        </div>
    );
}

//: Los ajustes vienen con cadenas vacías cuando se borra un campo; para fundir
//: sobre el equipo derivado hay que quitarlas, o taparían lo que sí hay.
function limpio(o) {
    return Object.fromEntries(Object.entries(o || {})
        .filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

/** Una tarjeta de equipo: plegada dice lo justo, abierta se teclea. */
function Equipo({ eq, abierta, onAbrir, onBorrar, origen, children }) {
    const t = tipoEquipo(eq?.slot);
    return (
        <div className={`rounded-xl border ${abierta ? 'border-brand/40 bg-brand/[0.05]'
                                                     : 'border-white/[0.07] bg-white/[0.02]'}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                <span className="text-[12.5px] font-semibold text-white/80">{t.etiqueta}</span>
                <span className="min-w-0 truncate text-[11.5px] text-white/45">
                    {resumen(eq)}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-white/25">{origen}</span>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                    {onBorrar && (
                        <button onClick={onBorrar} aria-label="quitar este equipo" title="Quitar este equipo"
                                className="px-1 text-[15px] leading-none text-white/30
                                           hover:text-red-400"><Glifo g="×" Icono={X} size={14} /></button>
                    )}
                    <button onClick={onAbrir}
                            className="rounded-md border border-white/10 px-2 py-1 text-[10px]
                                       font-bold uppercase tracking-wider text-white/45
                                       hover:border-white/30 hover:text-white">
                        {abierta ? 'Ocultar' : 'Editar'}
                    </button>
                </div>
            </div>
            {abierta && <div className="border-t border-white/[0.07] px-3 pb-3 pt-2.5">{children}</div>}
        </div>
    );
}

//: Lo que se lee de un equipo sin abrirlo: cómo se llama y con qué anda.
function resumen(eq) {
    if (!eq?.nombre) return 'sin datos: ábrelo y complétalo';
    // El combustible que le toca por su tipo mientras nadie diga otra cosa: es
    // el que se va a escribir, así que es el que hay que leer aquí.
    const comb = eq.combustible || tipoEquipo(eq.slot).combustible;
    const con = comb ? ` de ${String(comb).toLowerCase()}` : '';
    //: La de una caldera va en su cola (`potencia`); la de los demás, por
    //: servicio (CE3X 3.1). Se enseña la de calefacción, o la que haya.
    const kw = eq.potencia ?? eq.potencia_calefaccion ?? eq.potencia_acs
        ?? eq.potencia_refrigeracion;
    const pot = kw ? ` · ${String(kw).replace('.', ',')} kW` : '';
    return `${eq.nombre}${con}${pot}`;
}

/**
 * Los campos de UN equipo, los que su tipo necesita y ninguno más.
 *
 * REGLA — el USO se cambia aquí, en cualquier equipo: el del expediente y los
 * añadidos, en las dos caras. Lo que sale por defecto (una caldera mixta que da
 * calefacción y ACS) casi siempre es lo que hay, pero no siempre: la caldera
 * puede dar solo la calefacción y el agua un termo. Antes eso obligaba a montar
 * el equipo a mano en CE3X; ahora se elige el uso y se añade el otro equipo.
 *
 * Qué campos se piden lo deciden el RENDIMIENTO y el COMBUSTIBLE, no el uso:
 * una caldera de gasóleo que se deja en solo ACS sigue pidiendo su potencia, y
 * unos radiadores eléctricos no (ver `porCombustion`, medido en el corpus).
 */
function FormularioEquipo({ eq, superficie, puesto = {}, onCampo, principal = false,
                           version = '3.2', origenes = null }) {
    const t = tipoEquipo(eq?.slot);
    const conocido = eq?.rendimiento === 'conocido' && t.valor !== 'refrigeracion';
    const combustion = !conocido && porCombustion(eq);
    const usos = usosDeEquipo({ rendimiento: conocido ? 'conocido' : 'estimado' }, { principal });
    const suyo = (k) => puesto[k] !== undefined && puesto[k] !== null && puesto[k] !== '';
    const v = (k, pd) => (eq?.[k] ?? pd ?? '');
    const acumula = puesto.acumulacion === undefined ? !!eq?.acumulacion : !!puesto.acumulacion;
    //: El ORIGEN de cada dato (la chapa del final de la fila, ver `ORIGEN_CAMPO`):
    //: tecleado aquí, de dónde lo sacó la ficha (`origenes`, en ESTRUCTURA), lo
    //: que se pone por su tipo mientras nadie diga otra cosa, o nada.
    const hay = (x) => x !== undefined && x !== null && x !== '';
    const origenDe = (k, pd, valor = eq?.[k]) => (suyo(k) ? 'tu'
        : hay(valor) ? (origenes?.[k] || (principal ? 'expediente' : 'tu'))
        : hay(pd) ? 'defecto' : 'falta');

    //: Cambiar cómo se da el rendimiento puede dejar el uso fuera de lo que el
    //: motor sabe escribir (un `mixto3` solo existe ensayado): entonces el uso
    //: se lleva al primero que sí vale, en el mismo gesto.
    const cambiaRendimiento = (r) => {
        onCampo('rendimiento', r);
        const validos = usosDeEquipo({ rendimiento: r }, { principal })
            .map(u => u.valor);
        if (!validos.includes(t.valor)) onCampo('slot', validos[0]);
    };

    const num = (k, rotulo, unidad, pd) => (
        <Editable key={k} rotulo={rotulo} unidad={unidad} suyo={suyo(k)}
                  origen={origenDe(k, pd)} onDeshacer={() => onCampo(k, null)}>
            <CampoDecimal valor={v(k, pd)} aria-label={rotulo}
                          onCambio={n => onCampo(k, n)}
                          alVaciar={() => onCampo(k, '')}
                          className={caja(suyo(k), 'w-[92px]')} />
        </Editable>
    );

    return (
        <dl className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">
            <Editable rotulo="Nombre" ancho suyo={suyo('nombre')} origen={origenDe('nombre')}
                      onDeshacer={() => onCampo('nombre', null)}>
                <input value={v('nombre')} aria-label="Nombre del equipo"
                       onChange={e => onCampo('nombre', e.target.value)}
                       className={caja(suyo('nombre'), 'w-full')} />
            </Editable>

            {/* El USO: qué servicios cubre este equipo. Es el «tipo de equipo»
                de CE3X —mixto, solo calefacción, solo ACS…—. */}
            <Editable rotulo="Uso (qué cubre)" ancho suyo={suyo('slot')}
                      origen={origenDe('slot', t.valor)} onDeshacer={() => onCampo('slot', null)}>
                <select value={t.valor} aria-label="Uso del equipo"
                        onChange={e => onCampo('slot', e.target.value)}
                        className={caja(suyo('slot'), 'w-full')}>
                    {usos.map(u => <option key={u.valor} value={u.valor}>{u.etiqueta}</option>)}
                </select>
            </Editable>

            {/* Con el valor que le toca a su tipo ya puesto: un equipo de ACS
                recién añadido es un termo por efecto Joule mientras nadie diga
                otra cosa, y es lo que va a escribirse. Un «—» invitaría a creer
                que sale vacío. */}
            <Editable rotulo="Tipo de generador" suyo={suyo('generador')}
                      origen={origenDe('generador', t.generador)} onDeshacer={() => onCampo('generador', null)}>
                <Desplegable lista={GENERADORES_CE3X} valor={v('generador', t.generador)}
                             propio={suyo('generador')} onCambio={x => onCampo('generador', x)} />
            </Editable>

            <Editable rotulo="Tipo de combustible" suyo={suyo('combustible')}
                      origen={origenDe('combustible', t.combustible)} onDeshacer={() => onCampo('combustible', null)}>
                <Desplegable lista={COMBUSTIBLES_CE3X} valor={v('combustible', t.combustible)}
                             propio={suyo('combustible')}
                             onCambio={x => onCampo('combustible', x)} />
            </Editable>

            {/* La casilla de CE3X del RENDIMIENTO: lo ESTIMA CE3X (una caldera,
                un termo) o viene ENSAYADO en la ficha (una bomba de calor con su
                SCOP). Decide qué se pide debajo. «Solo refrigeración» solo se
                sabe escribir estimado. */}
            {t.valor !== 'refrigeracion' && (
                <Editable rotulo="Rendimiento" suyo={suyo('rendimiento')}
                          origen={origenDe('rendimiento', 'estimado')} onDeshacer={() => onCampo('rendimiento', null)}>
                    <select value={conocido ? 'conocido' : 'estimado'} aria-label="Rendimiento"
                            onChange={e => cambiaRendimiento(e.target.value)}
                            className={caja(suyo('rendimiento'), '')}>
                        <option value="estimado">Estimado según instalación</option>
                        <option value="conocido">Conocido (ensayado / ficha)</option>
                    </select>
                </Editable>
            )}

            {conocido ? (
                // El SCOP/COP de la ficha, en % — como lo guarda CE3X (4,34 → 434).
                t.servicios.map(s => num(`rend_${s}`,
                    `Rendimiento de ${ROTULO_SERVICIO[s].toLowerCase()}`, '%'))
            ) : combustion ? (
                <>
                    {num('potencia', 'Potencia nominal', 'kW')}
                    {num('rend_combustion', 'Rendimiento de combustión', '%')}
                    <Editable rotulo="Aislamiento de la caldera" suyo={suyo('aislamiento')}
                              origen={origenDe('aislamiento', 'Sin aislamiento')} onDeshacer={() => onCampo('aislamiento', null)}>
                        <select value={v('aislamiento', 'Sin aislamiento')}
                                aria-label="Aislamiento de la caldera"
                                onChange={e => onCampo('aislamiento', e.target.value)}
                                className={caja(suyo('aislamiento'), '')}>
                            {AISLAMIENTOS_CE3X.map(x => <option key={x} value={x}>{x}</option>)}
                        </select>
                    </Editable>
                </>
            ) : t.valor === 'climatizacion' ? (
                // El aire que también calienta: un nominal por servicio (los de
                // 2026CEE_60, mientras nadie diga otra cosa).
                <>
                    {num('rend_nominal_calefaccion', 'Nominal de calefacción', '%',
                         t.nominal_calefaccion)}
                    {num('rend_nominal_refrigeracion', 'Nominal de refrigeración', '%',
                         t.nominal_refrigeracion)}
                </>
            ) : (
                num('rend_nominal', 'Rendimiento nominal', '%',
                    eq?.rend_combustion ?? t.nominal ?? '100.0')
            )}

            {/* La POTENCIA de cada servicio y el tipo de bomba de calor: CE3X 3.x
                los pide a todo equipo que no sea una caldera estimada (la suya va
                en su cola). Sin ellos califica, pero no escribe el XML. No mueven
                el cálculo. En la 2.3 no existen. */}
            {esModerna(version) && !combustion && (
                <>
                    {t.servicios.map(s => num(`potencia_${s}`,
                        `Potencia de ${ROTULO_SERVICIO[s].toLowerCase()}`, 'kW'))}
                    {/bomba de calor/i.test(v('generador', t.generador)) && (
                        <Editable rotulo="Tipo de bomba de calor" suyo={suyo('tipo_bdc')}
                                  origen={origenDe('tipo_bdc')} onDeshacer={() => onCampo('tipo_bdc', null)}>
                            <select value={eq?.tipo_bdc ?? ''} aria-label="Tipo de bomba de calor"
                                    onChange={e => onCampo('tipo_bdc', e.target.value === ''
                                        ? null : Number(e.target.value))}
                                    className={caja(suyo('tipo_bdc'), '')}>
                                <option value="">—</option>
                                {TIPOS_BDC_31.map(x => (
                                    <option key={x.valor} value={x.valor}>{x.etiqueta}</option>
                                ))}
                            </select>
                        </Editable>
                    )}
                </>
            )}

            {/* DEMANDA CUBIERTA, servicio a servicio. La superficie también se
                reparte: en el `.cex` medido la caldera da los 165 m² de
                calefacción y solo 82,5 de ACS, porque el resto lo da el termo. */}
            <p className="col-span-full mt-1 text-[10px] font-bold uppercase
                          tracking-widest text-white/35">
                Demanda cubierta
            </p>
            {t.servicios.map(serv => (
                <Servicio key={serv} serv={serv} eq={eq} superficie={superficie}
                          suyo={suyo} onCampo={onCampo} origenDe={origenDe} />
            ))}

            {t.servicios.includes('acs') && (
                <>
                    <label className="col-span-full flex items-center gap-2 text-[12px] text-white/70">
                        <input type="checkbox" checked={acumula}
                               onChange={e => onCampo('acumulacion', e.target.checked)}
                               className="h-3.5 w-3.5 accent-[var(--brand)]" />
                        Con acumulación
                    </label>
                    {acumula && (
                        <Editable rotulo="Volumen del depósito" unidad="litros"
                                  suyo={suyo('litros_acumulacion')}
                                  origen={origenDe('litros_acumulacion', null,
                                      puesto.litros_acumulacion ?? eq?.acumulacion?.volumen)}
                                  onDeshacer={() => onCampo('litros_acumulacion', null)}>
                            <CampoDecimal
                                   valor={puesto.litros_acumulacion
                                       ?? eq?.acumulacion?.volumen ?? ''}
                                   aria-label="Litros del depósito"
                                   onCambio={n => onCampo('litros_acumulacion', n)}
                                   alVaciar={() => onCampo('litros_acumulacion', '')}
                                   className={caja(suyo('litros_acumulacion'), 'w-[92px]')} />
                        </Editable>
                    )}
                </>
            )}
        </dl>
    );
}

const ROTULO_SERVICIO = { acs: 'ACS', calefaccion: 'Calefacción',
                          refrigeracion: 'Refrigeración' };

/** La superficie y el porcentaje que este equipo cubre de UN servicio. */
function Servicio({ serv, eq, superficie, suyo, onCampo, origenDe }) {
    const kSup = `superficie_${serv}`;
    const kPct = `pct_${serv}`;
    //: La superficie, si nadie la teclea, es la de la envolvente (la del plano).
    const sup = eq?.[kSup] ?? superficie;
    const origenSup = suyo(kSup) ? 'tu'
        : (sup !== undefined && sup !== null && sup !== '') ? 'envolvente' : 'falta';
    return (
        <>
            <Editable rotulo={`${ROTULO_SERVICIO[serv]} · superficie`} unidad="m²"
                      suyo={suyo(kSup)} origen={origenDe ? origenSup : undefined} onDeshacer={() => onCampo(kSup, null)}>
                <CampoDecimal
                       valor={eq?.[kSup] ?? superficie ?? ''}
                       aria-label={`superficie de ${ROTULO_SERVICIO[serv]}`}
                       onCambio={n => onCampo(kSup, n)}
                       alVaciar={() => onCampo(kSup, '')}
                       className={caja(suyo(kSup), 'w-[92px]')} />
            </Editable>
            <Editable rotulo={`${ROTULO_SERVICIO[serv]} · porcentaje`} unidad="%"
                      suyo={suyo(kPct)} origen={origenDe?.(kPct, 100)} onDeshacer={() => onCampo(kPct, null)}>
                <CampoDecimal valor={eq?.[kPct] ?? 100}
                       aria-label={`porcentaje de ${ROTULO_SERVICIO[serv]}`}
                       onCambio={n => onCampo(kPct, n)}
                       alVaciar={() => onCampo(kPct, '')}
                       className={caja(suyo(kPct), 'w-[76px]')} />
            </Editable>
        </>
    );
}

/**
 * Cuánta demanda cubren ENTRE TODOS, servicio a servicio.
 *
 * Es lo que hay que poder ver sin abrir las tarjetas: pasarse del 100 % declara
 * más demanda cubierta de la que hay, y quedarse corto casi siempre es que falta
 * un equipo por añadir. El motor lo repite en sus avisos —esa es la comprobación
 * que manda, porque la hace sobre lo que de verdad se escribe— y aquí se dice
 * mientras se teclea, que es cuando se puede arreglar.
 *
 * REGLA — el ACS sale SIEMPRE, aunque ningún equipo lo dé: es justo el caso de
 * dejar la caldera en solo calefacción, y CE3X no calcula nada con el agua
 * caliente sin cubrir al 100 % («la instalación de ACS no está bien definida»).
 * Por eso lleva ahí mismo el botón para añadir el equipo que falta.
 */
function Reparto({ equipos, conservados = [], onAnadir }) {
    //: La MISMA cuenta que la pestaña (`coberturaServicios`): lo conservado del
    //: inicial cubre su parte, y el frío corto no se avisa.
    const { filas, cortos } = coberturaServicios(equipos, conservados);
    const redondo = (x) => Math.round(x * 10) / 10;
    return (
        <div className="rounded-xl border border-white/[0.07] px-4 py-2.5">
            <p className="mb-1.5 text-[11px] font-bold text-brand">Demanda cubierta en total</p>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
                {filas.map(([serv, total]) => (
                    <span key={serv} className="text-[12px] text-white/60">
                        {ROTULO_SERVICIO[serv]}{' '}
                        <b className={`tabular-nums ${total > 100 ? 'text-red-400'
                            : total === 0 && serv === 'acs' ? 'text-red-400'
                            : total < 100 ? 'text-amber-400' : 'text-emerald-400'}`}>
                            {redondo(total)} %
                        </b>
                    </span>
                ))}
            </div>
            {filas.some(([, t]) => t > 100) && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-red-300">
                    Se pasa del 100 %: el certificado declararía más demanda cubierta de la que
                    hay. Repasa los porcentajes.
                </p>
            )}
            {cortos.includes('acs') && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-amber-200/85">
                    El ACS no está cubierto al 100 %, y CE3X no calcula así. Añade el equipo que
                    da el agua caliente —un termo, un aerotermo— o ajusta los porcentajes.
                </p>
            )}
            {cortos.includes('calefaccion') && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-amber-200/80">
                    Queda calefacción sin cubrir. Si hay otro aparato —unos radiadores
                    eléctricos, una estufa—, añádelo aquí.
                </p>
            )}
            {onAnadir && cortos.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                    {cortos.map(s => (
                        <button key={s} onClick={() => onAnadir(s === 'acs' ? 'ACS' : 'calefaccion')}
                                className="rounded-lg border border-brand/40 px-2.5 py-1.5 text-[11px]
                                           font-bold text-brand hover:bg-brand/10">
                            + Añadir equipo de {s === 'acs' ? 'ACS' : 'calefacción'}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/**
 * Lo que el CEE FINAL conserva del inicial: el motor copia ese fichero y solo
 * retira los servicios que asume el equipo nuevo. Se enseña para que el reparto
 * no mande a añadir un equipo que ya está.
 */
function Conservados({ lista }) {
    return (
        <div className="rounded-xl border border-dashed border-white/[0.1] px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-white/35">
                Se conserva del CEE inicial
            </p>
            {lista.map((c, i) => (
                <p key={i} className="mt-1 text-[12px] text-white/60">
                    <b className="text-white/75">{c.nombre}</b>
                    {' · '}
                    {Object.entries(c.pct || {}).map(([s, p]) =>
                        `${ROTULO_SERVICIO[s]} ${String(p).replace('.', ',')} %`).join(' · ')}
                    {c.hibridacion && <span className="text-white/35"> (hibridación)</span>}
                </p>
            ))}
            <p className="mt-1 text-[10.5px] leading-relaxed text-white/30">
                Calculado sobre la cara «CEE inicial». Al generar manda el .cex inicial que haya
                en la carpeta, con lo que se corrigiera en CE3X.
            </p>
        </div>
    );
}

/**
 * Los AIRES ACONDICIONADOS de la vivienda, de un clic: cuántos y cómo se
 * declaran. Crea uno por aparato con su parte de la refrigeración (y la
 * superficie en la misma proporción): solo frío, ~40 m² cada uno y como mucho el
 * 100 % entre todos (`repartoAires`); frío y calor, el 100 % repartido.
 *
 * REGLA — el número y el modo se PROPONEN (lo que dijo el cliente al aceptar, y
 * el negocio) y se cambian aquí. Volver a pulsar SUSTITUYE los aires que puso
 * este bloque, nunca los suma: sumarlos pasaría del 100 % sin que nadie lo
 * quisiera. Los equipos añadidos a mano no se tocan.
 */
function AiresAcondicionados({ aires, extras = [], superficie, onPoner }) {
    const puestos = extras.filter(esAire);
    const [abierto, setAbierto] = useState(false);
    const [ahoraNo, setAhoraNo] = useState(false);
    const [n, setN] = useState(() => puestos.length || aires?.num || 1);
    const [modo, setModo] = useState(() => puestos[0]?.slot
        || (aires?.modo === 'climatizacion' ? 'climatizacion' : 'refrigeracion'));

    //: El cliente dijo que tiene aires y aún no hay ninguno: el bloque se abre
    //: solo y en ámbar. Es la única forma de que no se quede sin declarar.
    const pendiente = aires?.tiene && puestos.length === 0
        && !extras.some(x => tipoEquipo(x?.slot).servicios.includes('refrigeracion'));
    const visible = abierto || (pendiente && !ahoraNo);
    const reparto = repartoAires(n, { superficie, modo });
    const iguales = reparto.every(p => p === reparto[0]);
    const total = reparto.reduce((s, p) => s + p, 0);

    const poner = () => {
        const nuevos = airesAcondicionados({ n, modo, superficie });
        onPoner?.((previos) => [...previos.filter(x => !esAire(x)), ...nuevos]);
        setAbierto(false);
    };
    const quitar = () => onPoner?.((previos) => previos.filter(x => !esAire(x)));

    // `aires.de` dice de dónde sale: lo que contestó el cliente al aceptar o lo
    // apuntado en la oportunidad (`airesDelCliente`).
    const segun = `Según ${aires?.de || 'lo que confirmó el cliente'}`;
    const dijo = aires?.tiene === true
        ? `${segun}, tiene ${aires.num
            ? `${aires.num} ${aires.num === 1 ? 'aparato' : 'aparatos'}` : 'aire acondicionado'}.`
        : aires?.tiene === false ? `${segun}, NO tiene aire acondicionado.` : null;

    if (!visible) {
        return (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border
                            border-white/[0.07] px-3 py-2">
                <span className="text-[12px] text-white/70">
                    <Glifo g="❄️" /> <b className="text-white/85">Aires acondicionados</b>
                    {puestos.length > 0
                        ? ` · ${puestos.length} declarados (${
                            puestos[0].slot === 'climatizacion' ? 'frío y calor' : 'solo frío'})`
                        : dijo ? ` · ${dijo}` : ''}
                </span>
                <button onClick={() => setAbierto(true)}
                        className="ml-auto rounded-md border border-white/10 px-2 py-1 text-[10px]
                                   font-bold uppercase tracking-wider text-white/55
                                   hover:border-brand/50 hover:text-brand">
                    {puestos.length ? 'Cambiar' : '+ Añadir aires'}
                </button>
            </div>
        );
    }

    return (
        <div className={`rounded-xl border px-3 py-3 ${pendiente
            ? 'border-amber-400/50 bg-amber-400/[0.06]' : 'border-white/[0.1] bg-white/[0.02]'}`}>
            <p className="text-[12.5px] font-bold text-white/85"><Glifo g="❄️" /> Aires acondicionados existentes</p>
            {dijo && (
                <p className={`mt-0.5 text-[11.5px] ${pendiente ? 'text-amber-200' : 'text-white/60'}`}>
                    {dijo}{pendiente ? ' Aún no están declarados.' : ''}
                </p>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-white/55">Aparatos</span>
                    <button onClick={() => setN(v => Math.max(1, v - 1))} aria-label="uno menos"
                            className="h-7 w-7 rounded-md border border-white/15 text-white/70
                                       hover:border-brand/50">−</button>
                    <span className="w-6 text-center text-[14px] font-black tabular-nums text-white">{n}</span>
                    <button onClick={() => setN(v => Math.min(MAX_AIRES_CE3X, v + 1))} aria-label="uno más"
                            className="h-7 w-7 rounded-md border border-white/15 text-white/70
                                       hover:border-brand/50">+</button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {MODOS_AIRES.map(m => (
                        <button key={m.valor} onClick={() => setModo(m.valor)} title={m.sub}
                                className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] ${
                                    modo === m.valor ? 'border-brand/60 bg-brand/10 text-brand'
                                                     : 'border-white/10 text-white/65 hover:border-white/30'}`}>
                            <b>{m.etiqueta}</b>
                            <span className="block text-[10px] opacity-80">{m.sub}</span>
                        </button>
                    ))}
                </div>
            </div>

            <p className="mt-2 text-[11px] leading-relaxed text-white/50">
                Uno por aparato, «{modo === 'climatizacion'
                    ? 'Equipo de calefacción y refrigeración' : 'Equipo de sólo refrigeración'}»,
                {' '}{modo === 'climatizacion'
                    ? 'bomba de calor con 270 % de calefacción y 250 % de refrigeración'
                    : 'máquina frigorífica con 250 % nominal'}, estimado y posterior a 2013. Entre
                todos cubren el {total} % de la refrigeración
                ({iguales ? `${reparto[0]} % cada uno` : reparto.join(' · ') + ' %'})
                {modo === 'climatizacion' ? ' y de la calefacción' : ''}
                {modo !== 'climatizacion' && total < 100
                    ? ': cada aparato enfría su estancia (~40 m²), no la casa; el resto lo pone CE3X por defecto'
                    : ''}. Se cambia después en cada tarjeta.
            </p>
            {modo === 'climatizacion' && (
                <p className="mt-1 text-[11px] leading-relaxed text-amber-200/85">
                    Con frío y calor los aires cubren también la calefacción: si la vivienda tiene
                    además caldera, repasa los porcentajes de calefacción (el total de abajo lo marca).
                </p>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button onClick={poner}
                        className="rounded-lg bg-brand px-3 py-1.5 text-[11.5px] font-black
                                   text-bkg-deep hover:opacity-90">
                    {puestos.length ? `Rehacer con ${n}` : `Añadir ${n} ${n === 1 ? 'aire' : 'aires'}`}
                </button>
                {puestos.length > 0 && (
                    <button onClick={quitar}
                            className="text-[11px] text-white/45 hover:text-red-400">
                        quitar los {puestos.length}
                    </button>
                )}
                <button onClick={() => { setAbierto(false); setAhoraNo(true); }}
                        className="ml-auto text-[10px] uppercase tracking-wider text-white/35
                                   hover:text-white/70">
                    {pendiente ? 'ahora no' : 'cerrar'}
                </button>
            </div>
        </div>
    );
}

/** «+ Añadir»: el tipo se elige al añadir, porque decide qué campos pide. */
function Anadir({ onAnadir }) {
    const [abierto, setAbierto] = useState(false);
    if (!abierto) {
        return (
            <button onClick={() => setAbierto(true)}
                    className="self-start rounded-lg border border-dashed border-white/15 px-3 py-2
                               text-[11px] font-bold uppercase tracking-wider text-white/45
                               hover:border-brand/50 hover:text-brand">
                + Añadir equipo
            </button>
        );
    }
    return (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed
                        border-white/15 px-3 py-2.5">
            <span className="mr-1 text-[11px] text-white/45">¿Qué equipo?</span>
            {TIPOS_EQUIPO_CE3X.map(t => (
                <button key={t.valor}
                        onClick={() => { onAnadir?.(t.valor); setAbierto(false); }}
                        className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px]
                                   text-white/70 hover:border-brand/50 hover:text-brand">
                    {t.etiqueta}
                </button>
            ))}
            <button onClick={() => setAbierto(false)}
                    className="ml-auto text-[10px] uppercase tracking-wider text-white/35
                               hover:text-white/70">
                cancelar
            </button>
        </div>
    );
}

const caja = (propio, ancho) => `${ancho} rounded-md border bg-white/[0.04] px-2 py-1 `
    + `text-[12.5px] font-bold ${propio ? 'border-brand/60 text-brand' : 'border-white/10'}`;

/**
 * Un desplegable de CE3X, con lo COMPROBADO separado de lo que no.
 *
 * Las dos mitades van en `optgroup` y no mezcladas: al elegir una de abajo sale
 * un aviso de la ficha diciendo que hay que comprobar que CE3X la reconoce, y el
 * rótulo del grupo es lo que explica ese aviso antes de que aparezca.
 */
function Desplegable({ lista, valor, propio, onCambio }) {
    const vistos = lista.filter(x => x.visto);
    const otros = lista.filter(x => !x.visto);
    return (
        <select value={valor || ''} onChange={e => onCambio(e.target.value)}
                className={caja(propio, '')}>
            <option value="">—</option>
            <optgroup label="Comprobadas en un .cex real">
                {vistos.map(x => <option key={x.valor} value={x.valor}>{x.etiqueta}</option>)}
            </optgroup>
            <optgroup label="Del desplegable de CE3X, sin comprobar">
                {otros.map(x => <option key={x.valor} value={x.valor}>{x.etiqueta}</option>)}
            </optgroup>
        </select>
    );
}

/**
 * La chapa «Origen» de un dato: de dónde sale lo que se va a escribir.
 *
 * Idea del alta de CENERTIC (02/12/2026), con nuestros orígenes: lo leído de
 * una PLACA o del CATÁLOGO (EPREL/Keymark) es firme; lo de SU TIPO, lo SIMULADO
 * y lo POR DEFECTO es supuesto (borde discontinuo: hay que confirmarlo), y SIN
 * DATO es lo que falta. Lo tecleado aquí es «Tú».
 */
const ORIGEN_CAMPO = {
    tu:          { rotulo: 'Tú',          tono: 'tu' },
    placa:       { rotulo: 'Placa',       tono: 'firme' },
    catalogo:    { rotulo: 'Catálogo',    tono: 'firme' },
    expediente:  { rotulo: 'Expediente',  tono: 'firme' },
    oportunidad: { rotulo: 'Oportunidad', tono: 'firme' },
    envolvente:  { rotulo: 'Envolvente',  tono: 'firme' },
    tipo:        { rotulo: 'Su tipo',     tono: 'supuesto' },
    simulado:    { rotulo: 'Simulado',    tono: 'supuesto' },
    defecto:     { rotulo: 'Por defecto', tono: 'supuesto' },
    falta:       { rotulo: 'Sin dato',    tono: 'falta' },
};
const TONO_ORIGEN = {
    tu: 'border-brand/50 text-brand',
    firme: 'border-emerald-400/30 text-emerald-300/80',
    supuesto: 'border-dashed border-amber-300/40 text-amber-200/75',
    falta: 'border-red-400/40 text-red-300/85',
};

function ChapaOrigen({ origen }) {
    //: En la VISTA SENCILLA (regla 247: para retocar, sin ruido) solo sale la
    //: chapa que pide algo —lo SUPUESTO y lo que FALTA—; lo firme y lo tecleado
    //: no dicen nada que haya que hacer (lo tecleado ya lleva su «deshacer»).
    const enSencilla = useEnSencilla();
    const o = ORIGEN_CAMPO[origen];
    if (!o) return null;
    if (enSencilla && (o.tono === 'firme' || o.tono === 'tu')) return null;
    return (
        <span data-origen={origen}
              className={`ml-auto shrink-0 rounded border px-1.5 py-px text-[9.5px] font-semibold
                          uppercase tracking-wider ${TONO_ORIGEN[o.tono]}`}>
            {o.rotulo}
        </span>
    );
}

/** Un campo con su rótulo, su unidad, su ORIGEN y el «deshacer» cuando se ha tocado. */
function Editable({ rotulo, unidad, suyo, onDeshacer, ancho, origen, children }) {
    return (
        <div className={`flex items-center gap-2 text-[12px] ${ancho ? 'md:col-span-2' : ''}`}>
            <dt className="w-44 shrink-0 text-white/45">{rotulo}</dt>
            <dd className="flex min-w-0 flex-1 items-center gap-2">
                {children}
                {unidad && <span className="text-[11px] text-white/30">{unidad}</span>}
                {suyo && (
                    <button onClick={onDeshacer}
                            className="text-[10px] text-white/35 hover:text-white/70">
                        deshacer
                    </button>
                )}
                <ChapaOrigen origen={origen} />
            </dd>
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// El SELLO del `.cex` que está en Drive (`cee.cex_sello[fase]`, 2026-10-15).
//
// REGLA — se dice qué LLEVA el fichero y si está AL DÍA con lo que se ve aquí,
// sin abrirlo: lo escribió la skill o la ventana, con qué medidas, kWp e
// inversión, y si CE3X ya lo calificó. Tres avisos distintos, porque se
// arreglan distinto: DESFASADO (se ha cambiado algo aquí: vuelve a generar),
// TOCADO (alguien lo guardó en CE3X: al regenerar se pierde eso) y POR
// CALIFICAR (lo escribió el servidor, sin CE3X: lo termina el PC).
// ─────────────────────────────────────────────────────────────────────────────
const POR_QUIEN = { ventana: 'desde esta ventana', skill: 'la skill (Agente IA)', pc: 'el PC con CE3X' };

export function SelloCex({ estado, huella = null, fase = 'inicial' }) {
    const s = estado?.sello;
    if (!s) {
        return (
            <p className="text-[11px] leading-snug text-white/35">
                Aún no hay un .cex {fase === 'final' ? 'FINAL' : 'INICIAL'} sellado: se sella al generarlo,
                desde aquí o con la skill.
            </p>
        );
    }
    const desfasado = !!(huella && s.huella && huella !== s.huella);
    const avisos = [];
    if (estado.falta) avisos.push(['text-red-300', 'ya no está en la carpeta de Drive']);
    else if (estado.tocado) avisos.push(['text-amber-300', 'se ha guardado a mano (en CE3X) después de generarlo']);
    if (desfasado) avisos.push(['text-amber-300', 'DESFASADO: lo de aquí ha cambiado desde que se generó — vuelve a generarlo']);
    if (s.por_calificar) avisos.push(['text-sky-200/85', 'POR CALIFICAR en el PC (sin XML ni PDF todavía)']);
    const cuando = s.at ? new Date(s.at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—';
    const c = s.calificacion;
    return (
        <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">
                    El .cex de Drive
                </p>
                <span className="text-[10.5px] text-white/35">
                    {cuando} · {POR_QUIEN[s.por] || s.por || '—'}{s.autor ? ` (${s.autor})` : ''}
                </span>
            </div>
            {avisos.length ? avisos.map(([tono, t]) => (
                <p key={t} className={`mt-1 text-[11.5px] font-semibold leading-snug ${tono}`}><Glifo g="⚠" size={12} /> {t}</p>
            )) : (
                <p className="mt-1 text-[11.5px] font-semibold text-emerald-300"><Glifo g="✓" size={12} /> Al día con lo que se ve aquí</p>
            )}
            <ul className="mt-1.5 space-y-0.5">
                {(s.medidas || []).length ? s.medidas.map((m, i) => (
                    <li key={`${m.id || m.nombre}-${i}`} className="text-[11px] leading-snug text-white/60">
                        {i + 1}. {m.nombre || m.id}
                        {m.kwp ? ` · ${String(m.kwp).replace('.', ',')} kWp` : ''}
                        {m.kwh ? ` · ${miles(m.kwh)} kWh/año` : ''}
                        {m.inversion ? ` · ${miles(m.inversion)} €` : ''}
                        {/* El último de los seis de CE3X: las emisiones GLOBALES. */}
                        {c?.medidas?.[i]?.ahorro?.length ? (
                            <span className="text-white/35">
                                {' · '}ahorro de emisiones {String(c.medidas[i].ahorro.at(-1)).replace('.', ',')} %
                            </span>
                        ) : null}
                    </li>
                )) : <li className="text-[11px] text-amber-300/80">Sin medidas de mejora.</li>}
            </ul>
            {c && (c.emisiones != null || c.epnr != null) && (
                <p className="mt-1 text-[11px] text-white/45">
                    CE3X: emisiones {String(c.emisiones ?? '—').replace('.', ',')} {c.emisiones_letra || ''}
                    {' · '}EPNR {String(c.epnr ?? '—').replace('.', ',')} {c.epnr_letra || ''}
                </p>
            )}
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// El VISTO BUENO de BROKERGY a la obra de un certificador de la app
// (backend: services/certapp/vistoBueno.js, 30/10/2026).
//
// REGLA — un clic deja el certificado listo para firmar: si lo que se ve no es
// lo generado, se genera antes; CE3X lo califica en el PC y se entrega solo, sin
// «Entregar». Vale para ESA receta: volver a generar con otros datos lo anula.
// El botón es del EQUIPO; el certificador solo ve si lo tiene.
// ─────────────────────────────────────────────────────────────────────────────
function lineaVistoBueno(vb) {
    if (!vb) return null;
    const f = vb.at ? new Date(vb.at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—';
    const quien = vb.por ? ` (${vb.por})` : '';
    if (vb.anulado_at) return ['text-amber-300', `⚠ El visto bueno del ${f} ya no vale: ${vb.anulado_motivo || 'Se ha vuelto a generar con otros datos.'}`];
    if (!vb.vigente) return ['text-amber-300', `⚠ El visto bueno del ${f} no es de lo que está generado ahora.`];
    if (vb.firmado) return ['text-emerald-300', `✓ Visto bueno del ${f}${quien}, dado al certificado ya firmado.`];
    if (vb.esperando_pc) return ['text-sky-200/85', `✓ Visto bueno del ${f}${quien}: se está calculando con CE3X y se entrega solo al terminar.`];
    if (vb.listo && vb.entregado_at) return ['text-emerald-300', `✓ Visto bueno del ${f}${quien}: entregado, listo para firmar.`];
    return ['text-emerald-300', `✓ Visto bueno del ${f}${quien}.`];
}

export function VistoBuenoCex({ vb, puedeDar, onDar, enCurso = false, deshabilitado = false, motivo = null, resultado = null }) {
    const linea = lineaVistoBueno(vb);
    if (!puedeDar && !linea) return null;
    return (
        <div className="rounded-lg border border-emerald-400/25 bg-emerald-400/[0.04] px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-200/70">Visto bueno de BROKERGY</p>
            {linea && <p className={`mt-1 text-[11.5px] font-semibold leading-snug ${linea[0]}`}><ConGlifo size={12}>{linea[1]}</ConGlifo></p>}
            {puedeDar && (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                    <button onClick={onDar} disabled={deshabilitado || enCurso} title={motivo || undefined}
                            className="rounded-xl bg-emerald-400 px-4 py-2.5 text-xs font-black uppercase
                                       tracking-widest text-black disabled:cursor-not-allowed disabled:opacity-40
                                       hover:brightness-110">
                        <ConGlifo size={12}>{enCurso ? 'Dando el visto bueno…' : vb?.vigente ? '↻ Volver a dar el visto bueno' : '✓ Visto bueno: listo para firmar'}</ConGlifo>
                    </button>
                    <span className="max-w-[28rem] text-[11px] leading-snug text-white/45">
                        {motivo || 'Si lo que ves está bien: se genera si hace falta, CE3X lo califica y se le entrega '
                                   + 'al certificador listo para firmar, sin «Entregar». Si es un encargo del CRM, al '
                                   + 'firmarlo el expediente queda con el visto bueno.'}
                    </span>
                </div>
            )}
            {resultado && (
                <p className={`mt-2 text-[11.5px] font-semibold leading-snug ${
                    resultado.tono === 'error' ? 'text-red-300' : resultado.tono === 'aviso' ? 'text-amber-300' : 'text-emerald-300'}`}>
                    {resultado.texto}
                </p>
            )}
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// Las MEDIDAS DE MEJORA que se escriben en el .cex.
//
// Se ELIGEN, no se rellenan solas: un certificado puede proponer una, las dos o
// ninguna, y quien lo firma decide. Vienen marcadas las que describen la fase
// —la aerotermia en el inicial, el autoconsumo en el final—, que es lo que se
// quiere casi siempre; desmarcarlas es un clic.
//
// REGLA — lo que NO procede se enseña, apagado y CON SU MOTIVO. Una medida que
// desaparece de la lista sin explicación se lee como un olvido, y el motivo es
// justo lo que hay que leer: «la vivienda ya tiene placas» no es un fallo, es la
// razón por la que ese certificado declara la fotovoltaica en otro sitio.
//
// REGLA — el TEXTO que se va a volcar se ve, y se puede reescribir. Son los tres
// campos del diálogo «Conjunto de medidas de mejora» de CE3X (nombre,
// características, otros datos) y son TEXTO: lo que compone la app es un
// borrador razonable, no un dato medido, y quien firma tiene que poder decirlo
// con sus palabras sin abrir el .cex para corregirlo después.
// ─────────────────────────────────────────────────────────────────────────────
export function PanelMedidas({ catalogo, elegidas, onElegir, fase = 'inicial', onFase,
                               textos = {}, onTexto, dosFases = true,
                               autoconsumoKwh = null, onAutoconsumo,
                               ubicacionFv = null, onAutoconsumoPvgis = null,
                               sello = null, generica = false, onGenerica = null,
                               libres = [], quitadas = [], onLibres = null,
                               obra = null, superficie = null }) {
    const [abierta, setAbierta] = useState(null);
    const [verPvgis, setVerPvgis] = useState(false);
    // Sin elección a mano manda lo que trae marcado la fase.
    const marcadas = elegidas || (catalogo || []).filter(m => m.porDefecto).map(m => m.id);
    const alternar = (id) => {
        const hay = marcadas.includes(id);
        onElegir(hay ? marcadas.filter(x => x !== id) : [...marcadas, id]);
    };
    //: Las MEDIDAS LIBRES de la receta (`ajustes.medidas_libres`): las que deja
    //: el PC y no están en el catálogo —la aerotermia genérica de una obra sin
    //: equipo—. Solo en el INICIAL, que es donde las escribe la ruta. Antes no se
    //: enseñaban: la pestaña decía «ninguna» y el `.cex` llevaba una (2026EXT_1).
    const vivas = fase === 'inicial' ? (libres || []) : [];
    const apagadas = fase === 'inicial' ? (quitadas || []) : [];
    const n = marcadas.length + vivas.length;
    const cruce = obra?.ids?.length
        ? cruceMedidasObra({ pedidas: obra.ids, marcadas, catalogo: catalogo || [], libres: vivas })
        : [];
    const aeroObra = obra && fase === 'inicial'
        ? aerotermiaGenericaLibre({ calefaccion: obra.calefaccion, superficie }) : null;
    const claveLibre = (puesta, i) => `libre-${puesta ? 'v' : 'q'}${i}`;

    return (
        <Ventana titulo="Medidas de mejora">
            <SelectorFase fase={fase} onFase={onFase} dosFases={dosFases} />

            {/* Lo que lleva el .cex que YA está en Drive (la elección de aquí es
                la RECETA: se guarda con el trabajo y la usa también la skill). */}
            {sello}

            <div>
                <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">
                        Medidas de mejora
                    </p>
                    <span className={`text-[10.5px] ${n ? 'text-white/35' : 'text-amber-400/80'}`}>
                        {n === 0 ? 'ninguna: el .cex sale sin medidas'
                            : n === 1 ? '1 se escribe' : `${n} se escriben`}
                        {elegidas && (
                            <button type="button" onClick={() => onElegir(null)}
                                    title="Volver a las que marca la fase por defecto"
                                    className="ml-2 underline decoration-dotted hover:text-white/70">
                                las de por defecto
                            </button>
                        )}
                    </span>
                </div>

                {cruce.length > 0 && (
                    <PedidasObra cruce={cruce} sugeridas={obra.sugeridas}
                                 onPonerAerotermia={aeroObra && onLibres
                                     ? () => onLibres([...vivas, aeroObra], apagadas) : null} />
                )}

                <div className="mt-2 space-y-1.5">
                    {(catalogo || []).map(m => {
                        const puesta = marcadas.includes(m.id);
                        const suyo = textos[m.id] || {};
                        return (
                            <div key={m.id}
                                 className={`rounded-lg border px-3 py-2 ${!m.disponible
                                     ? 'border-white/[0.05] bg-white/[0.01] opacity-60'
                                     : puesta ? 'border-brand/40 bg-brand/[0.07]'
                                              : 'border-white/[0.07] bg-white/[0.02]'}`}>
                                <div className="flex gap-2.5">
                                    {/* La casilla y su rótulo van en un `label` suyo: con
                                        la tarjeta entera de `label`, desplegar el texto
                                        marcaba la medida. */}
                                    <input type="checkbox" id={`medida-${m.id}`}
                                           checked={puesta && m.disponible}
                                           disabled={!m.disponible}
                                           onChange={() => alternar(m.id)}
                                           className="mt-0.5 h-3.5 w-3.5 shrink-0
                                                      accent-[var(--brand)]" />
                                    <label htmlFor={`medida-${m.id}`}
                                           className={`min-w-0 ${m.disponible ? 'cursor-pointer' : ''}`}>
                                        <span className="block text-[12.5px] font-semibold text-white/80">
                                            {m.titulo}
                                        </span>
                                        <span className="block truncate text-[11px] text-white/40">
                                            {m.resumen}
                                        </span>
                                        {(m.motivo || (puesta && m.nota)) && (
                                            <span className={`mt-1 block text-[10.5px] leading-relaxed ${
                                                m.motivo ? 'text-white/35' : 'text-amber-200/70'}`}>
                                                {m.motivo || m.nota}
                                            </span>
                                        )}
                                    </label>

                                    {m.datos && (
                                        <button
                                            onClick={() => setAbierta(abierta === m.id ? null : m.id)}
                                            className="ml-auto shrink-0 self-start rounded-md border
                                                       border-white/10 px-2 py-1 text-[10px] font-bold
                                                       uppercase tracking-wider text-white/45
                                                       hover:border-white/30 hover:text-white">
                                            {abierta === m.id ? 'Ocultar' : 'Ver el texto'}
                                        </button>
                                    )}
                                </div>

                                {/* Sin aerotermia elegida en el expediente, la de la
                                    SIMULACIÓN (SCOP, SCOP_dhw y potencia simulados),
                                    como hace la skill: queda en la receta. */}
                                {m.id === 'aerotermia' && onGenerica && (m.generica || m.generica_posible) && (
                                    <label className="mt-1.5 flex cursor-pointer items-center gap-2 pl-6 text-[10.5px]
                                                      text-white/50">
                                        <input type="checkbox" checked={generica}
                                               onChange={(e) => onGenerica(e.target.checked)}
                                               className="h-3 w-3 accent-[var(--brand)]" />
                                        Con la aerotermia de la SIMULACIÓN (aún no hay equipo elegido en Instalación)
                                    </label>
                                )}
                                {/* Los kWh del AUTOCONSUMO se teclean: sin un CEE
                                    cargado (todo CEE directo) no hay de dónde sacar
                                    el máximo, y con él el certificador puede declarar
                                    menos. Teclearlos en un CEE suelto ya marca la
                                    medida (ver `medidasCe3x`). */}
                                {m.id === 'autoconsumo' && onAutoconsumo && !/YA tiene placas/.test(m.motivo || '') && (
                                    <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
                                        <span className="text-[10.5px] text-white/45">
                                            Autoconsumo declarado
                                        </span>
                                        <CampoDecimal valor={autoconsumoKwh ?? ''}
                                                      onCambio={(n) => onAutoconsumo(n > 0 ? Math.round(n) : null)}
                                                      alVaciar={() => onAutoconsumo(null)}
                                                      aria-label="kWh/año de autoconsumo"
                                                      placeholder={m.kwh_maximo ? String(m.kwh_maximo) : 'kWh/año'}
                                                      className={`w-24 rounded-md border bg-white/[0.04] px-2 py-1
                                                                  text-[12px] ${autoconsumoKwh
                                                          ? 'border-brand/60 text-brand' : 'border-white/10'}`} />
                                        <span className="text-[10.5px] text-white/35">
                                            kWh/año{m.kwh_maximo
                                                ? ` · máximo del CEE cargado: ${miles(m.kwh_maximo)}`
                                                : ' · como mucho el 90 % del consumo eléctrico que calcule CE3X'}
                                        </span>
                                        {m.kwp_pvgis && (
                                            <span className="text-[10.5px] font-semibold text-amber-300/90">
                                                ≈ {String(m.kwp_pvgis).replace('.', ',')} kWp
                                            </span>
                                        )}
                                        {ubicacionFv && (
                                            <button type="button" onClick={() => setVerPvgis(v => !v)}
                                                    className={`rounded-md border px-2 py-1 text-[10px] font-bold
                                                                uppercase tracking-wider ${verPvgis
                                                        ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                                                        : 'border-amber-400/25 text-amber-300/80 hover:border-amber-400/50'}`}>
                                                <Glifo g="☀️" size={12} /> {verPvgis ? 'Ocultar PVGIS' : 'kWp con PVGIS'}
                                            </button>
                                        )}
                                    </div>
                                )}
                                {/* PVGIS: los kWp que hacen falta en ESTE sitio y el
                                    reparto mensual. «Usar en la medida» guarda los
                                    kWh y la producción del sitio, y con ella la
                                    medida lleva su potencia pico (la 3.x la exige). */}
                                {m.id === 'autoconsumo' && verPvgis && ubicacionFv
                                    && !/YA tiene placas/.test(m.motivo || '') && (
                                    <ProduccionFotovoltaica
                                        className="mt-2 ml-6 max-md:ml-0"
                                        ubicacion={ubicacionFv}
                                        kwhObjetivo={m.kwh_techo}
                                        kwhDeclarado={autoconsumoKwh || m.kwh_maximo}
                                        textoUsar="Usar en la medida"
                                        onUsar={onAutoconsumo ? ({ kwh, especifica }) => {
                                            onAutoconsumo(kwh > 0 ? Math.round(kwh) : null);
                                            onAutoconsumoPvgis?.(especifica);
                                        } : null} />
                                )}

                                {abierta === m.id && m.datos && (
                                    <TextoMedida datos={m.datos} suyo={suyo}
                                                 onTexto={(campo, v) => onTexto?.(m.id, campo, v)} />
                                )}
                            </div>
                        );
                    })}

                    {[...vivas.map((l, i) => ({ l, i, puesta: true })),
                      ...apagadas.map((l, i) => ({ l, i, puesta: false }))].map(({ l, i, puesta }) => (
                        <MedidaLibre key={claveLibre(puesta, i)} libre={l} puesta={puesta}
                                     abierta={abierta === claveLibre(puesta, i)}
                                     onAbrir={() => setAbierta(a => (a === claveLibre(puesta, i) ? null : claveLibre(puesta, i)))}
                                     onPoner={onLibres ? () => (puesta
                                         ? onLibres(vivas.filter((_, j) => j !== i), [...apagadas, l])
                                         : onLibres([...vivas, l], apagadas.filter((_, j) => j !== i))) : null}
                                     onCambiar={onLibres && puesta
                                         ? (campo, v) => onLibres(vivas.map((x, j) => (j === i ? { ...x, [campo]: v } : x)), apagadas)
                                         : null} />
                    ))}
                </div>

                <p className="mt-2 text-[10.5px] leading-relaxed text-white/30">
                    Van DEFINIDAS y sin calcular: su ahorro y su calificación los pone CE3X al
                    abrir Medidas de Mejora y pulsar Actualizar. Lo marcado se escribe en el
                    .cex {fase === 'final' ? 'FINAL' : 'INICIAL'}.
                </p>
            </div>
        </Ventana>
    );
}

/**
 * Lo que pidió la OBRA (app de certificadores), cruzado con lo que se escribe:
 * ✓ con el nombre con que sale en CE3X, o «falta» con lo que hay que hacer.
 */
function PedidasObra({ cruce, sugeridas, onPonerAerotermia }) {
    return (
        <div className="mt-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">
                {sugeridas ? 'Las que se proponen para esta obra (no se eligió ninguna)' : 'Las que pediste en la obra'}
            </p>
            <ul className="mt-1.5 space-y-1">
                {cruce.map(c => (
                    <li key={c.id} className="text-[11.5px] leading-snug">
                        <span className={c.va ? 'text-emerald-300/90' : 'text-amber-300/90'}>
                            <Glifo g={c.va ? '✓' : '⚠'} size={12} />
                        </span>{' '}
                        <span className="font-semibold text-white/75">{c.etiqueta}</span>
                        <span className="text-white/45">
                            {c.va ? <> <Glifo g="→" size={12} /> en el .cex como {c.como}</> : ` · ${c.falta}`}
                        </span>
                        {c.componible && onPonerAerotermia && (
                            <button type="button" onClick={onPonerAerotermia}
                                    className="ml-2 rounded-md border border-brand/50 px-2 py-0.5 text-[10px]
                                               font-bold uppercase tracking-wider text-brand hover:bg-brand/10">
                                + Ponerla
                            </button>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * Una MEDIDA LIBRE de la receta, enseñada como la verá el certificador en el
 * diálogo de CE3X: nombre del conjunto, inversión y vida útil, los equipos que
 * entran y, desplegado, los textos (editables) y la justificación del Anexo III.
 * Desmarcarla no la borra: pasa a `medidas_libres_quitadas` y se puede volver a
 * poner.
 */
function MedidaLibre({ libre, puesta, abierta, onAbrir, onPoner, onCambiar }) {
    const equipos = equiposDeLibre(libre);
    return (
        <div className={`rounded-lg border px-3 py-2 ${puesta
            ? 'border-brand/40 bg-brand/[0.07]' : 'border-white/[0.07] bg-white/[0.02] opacity-70'}`}>
            <div className="flex gap-2.5">
                <input type="checkbox" checked={puesta} disabled={!onPoner} onChange={() => onPoner?.()}
                       aria-label={puesta ? 'Quitar la medida' : 'Volver a poner la medida'}
                       className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--brand)]" />
                <div className="min-w-0">
                    <span className="block text-[12.5px] font-semibold text-white/80">{libre.nombre}</span>
                    <span className="block text-[11px] text-white/45">
                        {libre.inversion != null ? `${miles(libre.inversion)} €` : 'sin inversión'}
                        {libre.vida_util ? ` · vida útil ${libre.vida_util} años` : ''}
                        {' · de la receta'}
                    </span>
                    {equipos.map((t, k) => (
                        <span key={k} className="block truncate text-[10.5px] text-white/35">{t}</span>
                    ))}
                </div>
                <button onClick={onAbrir}
                        className="ml-auto shrink-0 self-start rounded-md border border-white/10 px-2 py-1
                                   text-[10px] font-bold uppercase tracking-wider text-white/45
                                   hover:border-white/30 hover:text-white">
                    {abierta ? 'Ocultar' : 'Ver el texto'}
                </button>
            </div>
            {abierta && (
                <>
                    <TextoMedida datos={libre} suyo={{}} onTexto={(campo, v) => onCambiar?.(campo, v ?? '')} />
                    {onCambiar && (
                        <label className="mt-2 flex items-center gap-2 text-[10.5px] text-white/45">
                            Inversión
                            <CampoDecimal valor={libre.inversion ?? ''} aria-label="Inversión de la medida"
                                          onCambio={(v) => onCambiar('inversion', v > 0 ? Math.round(v) : null)}
                                          alVaciar={() => onCambiar('inversion', null)}
                                          className="w-24 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[12px]" />
                            €
                        </label>
                    )}
                    {libre.justificacion && (
                        <p className="mt-2 text-[10.5px] leading-relaxed text-white/40">
                            <span className="font-semibold text-white/55">Justificación (Anexo III): </span>
                            {libre.justificacion}
                        </p>
                    )}
                </>
            )}
        </div>
    );
}

/**
 * El texto TAL CUAL se va a volcar, y editable.
 *
 * Son los tres campos del diálogo «Conjunto de medidas de mejora» de CE3X, con
 * sus mismos rótulos. Lo que se reescriba manda sobre lo compuesto y se guarda
 * con el trabajo; «volver al texto de la app» lo deshace.
 */
function TextoMedida({ datos, suyo, onTexto }) {
    const campos = [
        ['nombre', 'Nombre conjunto medidas mejora', 1],
        ['caracteristicas', 'Características', 4],
        ['otros_datos', 'Otros datos', 2],
    ];
    return (
        <div className="mt-2.5 flex flex-col gap-2 border-t border-white/[0.07] pt-2.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-white/35">
                Lo que se escribe en el .cex
            </p>
            {campos.map(([k, rotulo, filas]) => {
                const propio = suyo[k] !== undefined;
                return (
                    <label key={k} className="flex flex-col gap-1">
                        <span className="flex items-baseline gap-2">
                            <span className="text-[10.5px] text-white/45">{rotulo}</span>
                            {propio && (
                                <button onClick={() => onTexto(k, null)}
                                        className="text-[10px] text-white/35 hover:text-white/70">
                                    volver al texto de la app
                                </button>
                            )}
                        </span>
                        {/* `no-uppercase`: la regla global de `index.css` pone en
                            MAYÚSCULAS todo `input` y `textarea`, y esto son frases en
                            castellano que se leen tal cual dentro del certificado.
                            Con ella puestas, la pantalla enseñaba una cosa y el
                            fichero llevaba otra. */}
                        {filas === 1 ? (
                            <input value={datos[k] || ''} aria-label={rotulo}
                                   onChange={e => onTexto(k, e.target.value)}
                                   className={`no-uppercase w-full rounded-md border
                                               bg-white/[0.04] px-2 py-1.5 text-[12px]
                                       ${propio ? 'border-brand/60 text-brand' : 'border-white/10'}`} />
                        ) : (
                            <textarea
                                rows={filas} value={datos[k] || ''} aria-label={rotulo}
                                onChange={e => onTexto(k, e.target.value)}
                                className={`no-uppercase w-full resize-y rounded-md border
                                            bg-white/[0.04] px-2 py-1.5 text-[12px] leading-relaxed
                                    ${propio ? 'border-brand/60 text-brand' : 'border-white/10'}`} />
                        )}
                    </label>
                );
            })}
            <p className="text-[10.5px] leading-relaxed text-white/30">
                Inversión {miles(datos.inversion)} € · vida útil {datos.vida_util || 0} años ·
                mantenimiento {miles(datos.coste_mantenimiento)} €. Esos tres los pone la app y
                no se teclean aquí: salen del expediente.
            </p>
        </div>
    );
}

const miles = (n) => (Number(n) || 0).toLocaleString('es-ES');

/** ANÁLISIS ECONÓMICO: el único apartado que aquí no se escribe. */
export function PanelEconomico() {
    return (
        <Ventana titulo="Análisis económico">
            <p className="text-[12.5px] leading-relaxed text-white/45">
                Lo calcula <b className="text-white/70">CE3X</b> al abrir el <code>.cex</code>,
                con las medidas de mejora ya definidas. Aquí no se escribe nada de este
                apartado: llega al fichero sin calcular, igual que llegaría si lo montaras a
                mano, y se rellena al pulsar <i>Actualizar</i> dentro de CE3X.
            </p>
        </Ventana>
    );
}

// ─── Piezas ──────────────────────────────────────────────────────────────────

/** El marco de una ventana: su título y, si hace falta, su nota al pie. */
export function Ventana({ titulo, pie, children }) {
    return (
        <section className="flex flex-col gap-4 rounded-2xl border border-white/[0.06]
                            bg-white/[0.02] p-4">
            <h2 className="text-[13px] font-black uppercase tracking-widest text-white/70">
                {titulo}
            </h2>
            {children}
            {pie && <p className="text-[10.5px] leading-relaxed text-white/30">{pie}</p>}
        </section>
    );
}

/** Un recuadro con título, como los de CE3X. */
function Grupo({ titulo, accion, children }) {
    return (
        <div className="rounded-xl border border-white/[0.07] px-4 pb-3 pt-2.5">
            <div className="mb-2 flex min-h-[22px] items-center justify-between gap-3">
                <p className="text-[11px] font-bold text-brand">{titulo}</p>
                {accion}
            </div>
            <dl className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">{children}</dl>
        </div>
    );
}

/** Un dato de solo lectura. Lo que falta se dice; no se deja en blanco. */
function Fila({ rotulo, v, de, ancho }) {
    return (
        <div className={`flex items-baseline gap-2 text-[12px] ${ancho ? 'md:col-span-2' : ''}`}>
            <dt className="w-44 shrink-0 text-white/45">{rotulo}</dt>
            <dd className={`min-w-0 break-words ${v ? 'text-white/85' : 'text-amber-300/90'}`}>
                {v || 'no consta'}
                {/* De dónde sale, solo cuando NO es lo obvio: un teléfono que
                    es el de la persona de contacto y no el del titular hay que
                    poder verlo sin abrir la ficha del cliente. */}
                {v && de && (
                    <span className="ml-2 text-[10.5px] text-white/30">{de}</span>
                )}
            </dd>
        </div>
    );
}

/**
 * Un dato DERIVADO y editable.
 *
 * Enseña de dónde sale mientras nadie lo toque, y en cuanto se cambia pasa a
 * decir que lo puso el certificador y ofrece deshacerlo: un valor a mano tiene
 * que distinguirse de uno derivado sin tener que acordarse.
 */
function Campo({ c, v, puesto, onCambiar }) {
    //: Una opción es una cadena (se guarda y se enseña igual) o `{ valor,
    //: etiqueta }`, como los desplegables de la 3.1 («1998 - 2007» se enseña y
    //: se guarda «NBE-CT-79_aPartir1998»).
    const opciones = (c.opciones || []).map(o => (typeof o === 'string'
        ? { valor: o, etiqueta: o } : o));
    //: Lo puesto a mano que no es una opción de ESTA lista (una normativa de la
    //: 3.1 vista con la 2.3) no se enseña: se enseña lo que se va a escribir.
    const enLista = !c.opciones || opciones.some(o => String(o.valor) === String(puesto));
    const suyo = puesto !== undefined && enLista;
    const valor = suyo ? puesto : (v?.valor ?? '');
    return (
        <div className={`flex items-center gap-2 text-[12px] ${c.ancho ? 'md:col-span-2' : ''}`}>
            <dt className="w-44 shrink-0 text-white/45">{c.etiqueta}</dt>
            <dd className="flex min-w-0 items-center gap-2">
                {c.opciones ? (
                    <select
                        value={valor} aria-label={c.etiqueta}
                        onChange={e => onCambiar?.(c.k, e.target.value || null)}
                        // Con tope de ancho: una opción larga («Estructural o
                        // equivalente») estira el desplegable y echa el
                        // «deshacer» fuera del recuadro.
                        className={`rounded-md border bg-white/[0.04] px-2 py-1 text-[12.5px]
                                    font-bold ${c.ancho ? 'min-w-0 flex-1' : 'max-w-[13rem]'}
                            ${suyo ? 'border-brand/60 text-brand' : 'border-white/10'}`}>
                        <option value="">—</option>
                        {opciones.map(o => (
                            <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
                        ))}
                    </select>
                ) : (
                    <input
                        // Eco INMEDIATO de lo tecleado: la ficha vuelve del
                        // servidor medio segundo después y hasta entonces el
                        // campo parecería no responder.
                        type={c.tipo || 'text'} step={c.paso}
                        value={puesto ?? v?.valor ?? ''} aria-label={c.etiqueta}
                        onChange={e => onCambiar?.(c.k, e.target.value === ''
                            ? null
                            : (c.tipo === 'number' ? Number(e.target.value) : e.target.value))}
                        // Un número cabe en 96 px; un texto no: la regla global de
                        // `index.css` pone los `input` en MAYÚSCULAS y «Unifamiliar»
                        // se cortaba en «UNIFAMIL».
                        className={`rounded-md border bg-white/[0.04] px-2 py-1 text-[12.5px]
                                    font-bold tabular-nums
                            ${c.tipo === 'number' ? 'w-[96px]' : 'w-[152px]'}
                            ${suyo ? 'border-brand/60 text-brand' : 'border-white/10'}`} />
                )}
                {c.unidad && <span className="text-[11px] text-white/30">{c.unidad}</span>}
                {suyo
                    ? <button onClick={() => onCambiar?.(c.k, null)}
                              className="text-[10px] text-white/35 hover:text-white/70">
                          deshacer
                      </button>
                    : <span className="truncate text-[10.5px] text-white/30">{v?.de}</span>}
            </dd>
        </div>
    );
}

/**
 * El conmutador de FASE.
 *
 * La envolvente es la misma en las dos —la obra no la toca—: lo único que
 * cambia es el generador que se escribe, así que solo aparece donde eso se ve.
 *
 * `dosFases` a false lo quita entero: en un CEE contratado de ALCANCE ÚNICO no
 * hay un después, y su fichero se llamaría igual que el de la fase inicial —el
 * «final» archivaría al otro en OLD sin que nadie lo pidiera.
 */
export function SelectorFase({ fase = 'inicial', onFase, dosFases = true }) {
    if (!dosFases) return null;
    return (
        <div className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest">
            {[['inicial', 'CEE inicial · caldera'],
              ['final', 'CEE final · aerotermia']].map(([k, txt]) => (
                <button key={k} onClick={() => onFase?.(k)}
                        className={`rounded-lg px-2.5 py-1.5 transition
                            ${fase === k ? 'bg-brand/15 text-brand'
                                         : 'text-white/35 hover:text-white/70'}`}>
                    {txt}
                </button>
            ))}
        </div>
    );
}

export default PanelAdministrativos;
