// ============================================================
// anexoIFormulario.js — el ANEXO A (declaración responsable de ayudas públicas,
// «hasta ahora llamado Anexo I») sobre el IMPRESO OFICIAL en formato formulario.
//
// Desde el 03/12/2026 TODOS los expedientes generan el Anexo A oficial
// (plantilla backend/plantillas/AnexoADeclaracionResponsable.pdf). Sustituye a la
// vez al impreso del Anexo I y a la maqueta HTML del Anexo A que usaba la vía FM:
// el contenido es el mismo y el impreso oficial vale para las dos vías. El nombre
// del fichero (anexoI…) se conserva por las importaciones; el documento es el A.
//
// Hermano de fichasFormulario.js: aquí solo se dice QUÉ CASILLA del impreso ocupa
// cada dato. Los datos salen de `deriveAnexoI` (docGenerators.js); lo que se
// declara sobre ayudas, de la pestaña SUBVENCIONES vía `anexoIStates`.
//
// El Anexo A ya NO tiene el apartado del bono social ni la tabla del beneficiario
// del ahorro, ni una segunda tabla de ayuda: el BOE los quitó.
//
// REGLA — las casillas del estado de la concesión se marcan POR POSICIÓN. El orden
// de `ESTADOS_CONCESION` ES el del impreso; una casilla mal marcada es una
// declaración responsable falsa firmada por el cliente.
//
// REGLA — los nombres de campo son los de la PLANTILLA, tal cual, con sus erratas:
// el impreso los trunca a 50 caracteres ("Comunidad autónoma en la que se ejecutó
// laactuació") y a la casilla del día la llama "a" y a la del año "de 20".
// ============================================================
import { deriveAnexoI } from '../utils/docGenerators.js';
import { fichaOficialDeExpediente } from './viaFm.js';

/** Las tres casillas del estado de la ayuda, en el orden de `ESTADOS_CONCESION`. */
const CASILLAS_ESTADO_AYUDA = [
    'Se ha obtenido dicha ayuda',
    'No se ha obtenido dicha ayuda',
    'Está pendiente de resolución dicha ayuda',
];

/** Los nueve datos de la ayuda, en el orden del impreso. */
const CAMPOS_AYUDA = {
    denominacion: 'Denominación delprograma de ayuda',
    entidad: 'Entidad u órgano gestor',
    anio: 'Año',
    disposicion: 'Disposición reguladora',
    num_expediente: 'Número de expediente',
    estado: 'Estado de la concesión',
    fecha_solicitud: 'Fecha de solicitud',
    fecha_resolucion: 'Fecha de la resolución deconcesión',
    cuantia: 'Cuantía de la ayuda esperada obtenida',
};

/**
 * El `formulario` del Anexo A: `{ plantilla: 'ANEXO_A', campos, fdo, copias? }`.
 *
 * `fdo` es el nombre que va sobre la línea "Fdo.: ____" del final, que NO es un
 * campo del formulario y lo escribe el backend sobre la página.
 *
 * @param {object} expediente
 * @param {object} results   para el ahorro/importe (lo pasa la vista que genera)
 * @param {object} states    edición en vivo del popup; por defecto, lo declarado
 *                           en la pestaña Subvenciones
 */
export function anexoIFormulario(expediente, results, states = {}) {
    // VARIOS CEDENTES (logic/cedentes.js): cada uno firma SU impreso. Se devuelve
    // el del titular y, si hay más, `copias` con uno por cedente: el backend
    // (formularioOficialService.rellenarDesdePeticion) los rellena y los une en un
    // solo PDF, en ese orden.
    const una = (i) => anexoIFormularioDe(expediente, results, states, i);
    const primero = una(0);
    const n = primero.nCedentes;
    delete primero.nCedentes;
    if (n <= 1) return primero;
    const copias = Array.from({ length: n }, (_, i) => {
        const c = i === 0 ? primero : una(i);
        delete c.nCedentes;
        return { campos: c.campos, fdo: c.fdo };
    });
    return { ...primero, copias };
}

function anexoIFormularioDe(expediente, results, states, cedente) {
    // dash vacío: en un impreso oficial un dato que falta se ve como una casilla
    // en blanco, no como una fila de guiones bajos.
    const d = deriveAnexoI(expediente, results, states, { dash: '', sep: '\n', cedente });
    // En la vía FM la ficha es la oficial del factor multiplicador (RES060_FM…),
    // que `deriveAnexoI` no conoce.
    const fm = fichaOficialDeExpediente(expediente);
    const rep = !!d.hayRepresentante;

    const campos = {
        // 1. Identificación de la actuación
        'Nombre de la actuación': d.nombreActuacion,
        'Código y nombre de la ficha': fm ? `${fm.codigo}: ${fm.titulo}`.replace(/:\s*$/, '') : d.codigoFicha,
        // Texto libre en el impreso: el backend lo escribe con el nombre oficial
        // de la comunidad si casa con una (OPCIONES_TEXTO).
        'Comunidad autónoma en la que se ejecutó laactuació': d.ccaa,
        'Dirección postal de la instalación en que se ejecu': d.dirActuacion,
        'Referencia catastral de la localización de laactua': d.refCatastral,
        'Número de serie de los equipos': d.serialsLineas.join('\n'),

        // 2. Propietario inicial del ahorro
        'Propietario inicial del ahorro': d.nombrePropietario,
        'NIFNIE propietario': d.nif,
        'Domicilio propietario': d.domicilio,
        'Teléfono propietario': d.telefono,
        'Correo electrónico propietario': d.email,

        // 3. Representante: solo si lo hay (empresa → su representante legal;
        // particular → si está marcado como representado, logic/representacion.js).
        // Un particular que firma en su nombre deja el apartado EN BLANCO y sin
        // ninguna casilla marcada.
        'Representante': rep ? d.nombreRepresentante : '',
        'NIFNIE representante': rep ? d.dniRepresentante : '',
        'Domicilio representante': rep ? (d.domicilioRepresentante || '') : '',
        'Teléfono Representante': rep ? (d.tlfRepresentante || '') : '',
        'Correo electrónico representante': rep ? (d.emailRepresentante || '') : '',

        // Título que acredita la representación: poder notarial (fecha y nº de
        // protocolo) u otro documento (título y fecha de formalización). Su copia
        // va en el paquete de la actuación ("Se adjunta copia a la presente").
        // ("Textfield-5", junto a «Ostentando poderes suficientes según:», se deja
        // en blanco: lo dicen las casillas de debajo.)
        'Poder Notarial': rep && !!d.poderNotarial,
        'Poder Notarial de fecha-0': rep ? (d.poderFecha || '') : '',
        'y número de protocolo': rep ? (d.poderProtocolo || '') : '',
        'Otro documento 0': rep && !!d.otroDoc,
        'Otro documento': rep ? (d.otroDocumento || '') : '',

        // Declaración responsable de ayudas
        'NO': !!d.noSolicitado,
        'SE HA SOLICITADO a otros organismos': !!d.seSolicitado,
        ...Object.fromEntries(CASILLAS_ESTADO_AYUDA.map((c, i) => [c, !!d.ayudaOptions[i]])),
        ...Object.fromEntries(Object.entries(CAMPOS_AYUDA)
            .map(([clave, campo]) => [campo, d.ayudaFields?.[clave] || ''])),

        // Lugar y fecha de la firma: «en ____, a [día] de [mes] de 20[aa]»
        'Municipio': d.municipioFirma,
        'a': d.fechaPartes.dia,
        'Mes': d.fechaPartes.mes,
        'de 20': d.fechaPartes.anio2,
    };

    return { plantilla: 'ANEXO_A', campos, fdo: d.firmante, nCedentes: d.nCedentes };
}

export { CASILLAS_ESTADO_AYUDA, CAMPOS_AYUDA };
