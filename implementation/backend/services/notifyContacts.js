// ─── A quién se le escribe de un partner, y de qué ────────────────────────────
//
// Un instalador no tiene UN interlocutor: tiene el COMERCIAL (con el que se
// habla de la obra, las fotos y la propuesta) y el TÉCNICO (el que firma la
// Memoria RITE y el CIFO). Hasta 2026-09-09 la app no distinguía: había un solo
// interruptor, `contacto_notificaciones_activas`, que decía "manda a los
// contactos alternativos o al representante" sin saber DE QUÉ se estaba
// escribiendo. Consecuencia medida en INSTOTERMA SL: la Memoria RITE, que firma
// Jesús (654547042), salía al 654547040 — el móvil de Carlos, el comercial.
//
// REGLA — el ROL del contacto decide, y el ASUNTO del envío pide un rol. Cada
// persona de `contactos_notificacion` lleva `roles: ['comercial'|'tecnico']`, y
// quien envía pide `partnerNotifyTargets(p, 'tecnico')`. Si lo decidiera cada
// pantalla, el parte diario y el popup mandarían la misma cosa a personas
// distintas — el mismo motivo por el que los textos son fuente única en
// `recordatorios.js`.
//
// REGLA — el REPRESENTANTE LEGAL no es un buzón. `nombre_responsable` es quien
// FIRMA (va impreso en el CIFO y en su recuadro de firma, ver `firmanteCifo`):
// es una identidad documental. Usarlo además como destinatario por defecto es lo
// que producía el fallo, porque **67 de los 70 instaladores no tienen
// `tlf_responsable`** y su nombre acababa pegado al teléfono de la empresa: la
// app enseñaba "Jesús · 654547040" y ese número era de Carlos. Cuando no hay
// contacto para el rol se cae al canal GENERAL de la empresa y se dice que lo es.
//
// REGLA — al canal general de una EMPRESA se saluda en genérico. Las plantillas
// de `recordatorios.js` ya hacen `nombreSaludo(destinatario) ? '¡Hola X!' :
// '¡Hola!'`, así que basta con no inventar un nombre: "¡Hola Jesús!" en un
// número que coge otra persona es peor que "¡Hola!". En un AUTÓNOMO sí se saluda
// por su nombre, porque ahí la persona SÍ es la empresa.

// `capitalizar` vive en recordatorios.js (no importa nada, no hay ciclo): es la
// misma con la que se escriben los nombres de cliente en los mensajes.
const { capitalizar } = require('./recordatorios');

// ─── Los DOS roles ────────────────────────────────────────────────────────────
// Son dos y no tres a propósito (decisión 2026-09-09): hoy al instalador no se
// le manda nada de administración. Añadir un tercero es una entrada más aquí y
// una casilla más en su ficha; nada más.
const ROLES = ['comercial', 'tecnico'];

const ROL_LABEL = {
    comercial: 'Comercial',
    tecnico: 'Técnico',
};

// Qué recibe cada rol. Es lo que se le enseña a quien rellena la ficha: sin esta
// frase, "comercial" y "técnico" son dos etiquetas que cada uno interpreta a su
// manera y el reparto vuelve a salir mal.
const ROL_RECIBE = {
    comercial: 'Propuestas, documentación de la obra y seguimiento',
    tecnico: 'Memoria RITE, certificado de instalación y CIFO para firmar',
};

/** Los `select` de la BD que necesita `partnerNotifyTargets` para decidir. */
const PARTNER_CONTACT_FIELDS = 'razon_social, acronimo, es_autonomo, nombre_responsable, apellidos_responsable, tlf, tlf_responsable, tlf_contacto, landing_telefono_contacto, email, email_responsable, email_contacto, nombre_contacto, contacto_notificaciones_activas, contactos_notificacion';

/**
 * Nombre con el que SALUDAR a un partner en un mensaje.
 *
 * El de la PERSONA DE CONTACTO, bien escrito ("Hola José Antonio"): en la ficha
 * los nombres se guardan en MAYÚSCULAS porque el formulario las fuerza, y
 * "¡Hola JOSÉ ANTONIO!" se lee como un grito. Solo el nombre de pila —
 * `nombre_responsable` ya es solo eso — porque con los apellidos deja de ser un
 * saludo y parece un encabezado de expediente.
 *
 * Si no consta la persona, el de la EMPRESA y TAL CUAL está escrito: una razón
 * social no se capitaliza ("AGUAHORRO, SL" → "Aguahorro, Sl" sería peor).
 *
 * OJO: esto sigue siendo lo correcto para el CERTIFICADOR (5 de 7 son autónomos
 * y se les saluda por su nombre). Para el canal general de una EMPRESA, quien
 * decide es `contactosDePartner`, que deja el nombre VACÍO a propósito.
 */
function saludoPartner(p) {
    const nombre = (p?.nombre_responsable || '').trim();
    if (nombre) return capitalizar(nombre);
    return p?.acronimo || p?.razon_social || '';
}

/** Parsea el array de contactos venga como array o como string JSON. */
function parseContactos(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
        catch { return []; }
    }
    return [];
}

/** Una entrada es válida si tiene al menos teléfono o email. */
function hasChannel(c) {
    return !!((c?.tlf && String(c.tlf).trim()) || (c?.email && String(c.email).trim()));
}

/**
 * Roles declarados de un contacto, saneados contra `ROLES`.
 *
 * Un contacto SIN roles no es un contacto sin uso: es uno de los ~20 partners
 * que ya tenían contactos antes de que existiera el reparto, y de los que no
 * sabemos qué era cada uno. Adivinarlo sería peor que no repartir, así que se
 * comporta como hasta ahora — vale para TODO (ver `contactosPara`).
 */
function rolesDe(c) {
    const raw = Array.isArray(c?.roles) ? c.roles : [];
    return ROLES.filter(r => raw.includes(r));
}

/**
 * Normaliza el array de contactos para persistir: recorta strings, descarta
 * entradas sin ningún dato y limita campos a { id, nombre, tlf, email, cargo, roles }.
 *
 * El `id` se CONSERVA si viene (no se genera aquí: leer no puede inventar ids
 * distintos en cada lectura). Los da `asignarIdsContactos` al guardar.
 */
const ID_CONTACTO_RE = /^[A-Za-z0-9_-]{2,40}$/;
function normalizeContactos(value) {
    return parseContactos(value)
        .map(c => ({
            ...(ID_CONTACTO_RE.test(String(c?.id || '')) ? { id: String(c.id) } : {}),
            nombre: (c?.nombre || '').toString().trim(),
            tlf:    (c?.tlf || '').toString().trim(),
            email:  (c?.email || '').toString().trim().toLowerCase(),
            cargo:  (c?.cargo || '').toString().trim(),
            roles:  rolesDe(c),
        }))
        .filter(c => c.nombre || c.tlf || c.email);
}

/**
 * REGLA — cada persona de `contactos_notificacion` lleva un `id` ESTABLE
 * (`ct_xxxxxxxxxx`) (2026-12-04). Lo apunta `oportunidades.comercial_contacto_id`
 * (el comercial de ESA obra), así que no puede cambiar al guardar la ficha, ni
 * depender de la posición en la lista (borrar a alguien desplazaría a los demás
 * y la obra pasaría a otra persona sin que nadie lo decida).
 *
 * Al guardar: el id que trae el formulario se respeta; a quien no lo trae se le
 * busca entre los que ya tenía la ficha (`previos`) por teléfono, email o nombre
 * —un formulario antiguo abierto antes del cambio no lo devuelve—, y si es nuevo
 * de verdad se le da uno. Dos con el mismo id: el segundo recibe otro.
 */
function asignarIdsContactos(contactos, previos = []) {
    const crypto = require('crypto');
    const digitos = (t) => String(t || '').replace(/\D/g, '').slice(-9);
    const norm = (s) => String(s || '').trim().toLowerCase();
    const libres = parseContactos(previos).filter(p => ID_CONTACTO_RE.test(String(p?.id || '')));
    const usados = new Set();
    const nuevoId = () => {
        let id;
        do { id = `ct_${crypto.randomBytes(5).toString('hex')}`; } while (usados.has(id));
        return id;
    };
    const casa = (c, p) => (digitos(c.tlf) && digitos(c.tlf) === digitos(p.tlf))
        || (norm(c.email) && norm(c.email) === norm(p.email))
        || (norm(c.nombre) && norm(c.nombre) === norm(p.nombre));
    return (contactos || []).map(c => {
        let id = ID_CONTACTO_RE.test(String(c?.id || '')) ? String(c.id) : '';
        if (!id) {
            const previo = libres.find(p => !usados.has(String(p.id)) && casa(c, p));
            if (previo) id = String(previo.id);
        }
        if (!id || usados.has(id)) id = nuevoId();
        usados.add(id);
        return { ...c, id };
    });
}

/**
 * El canal GENERAL de la empresa: su teléfono y su email de ficha.
 *
 * Es el respaldo cuando nadie cubre el rol, y **50 de los 70 instaladores no
 * tienen ni un contacto dado de alta**, así que no es un caso raro: es el más
 * frecuente. Por eso no puede bloquear un envío — pero sí tiene que decir lo que
 * es, para que nadie lo confunda con el móvil de una persona.
 *
 * En un AUTÓNOMO lleva su nombre (la persona ES la empresa). En una sociedad va
 * SIN nombre, y las plantillas saludan "¡Hola!".
 */
function canalGeneral(p) {
    const tlf = p?.tlf || p?.landing_telefono_contacto || '';
    const email = p?.email || '';
    if (!tlf && !email) return null;
    const esAutonomo = p?.es_autonomo === true || p?.es_autonomo === 'true';
    return {
        id: 'empresa',
        nombre: esAutonomo ? saludoPartner(p) : '',
        etiqueta: esAutonomo
            ? ([p?.nombre_responsable, p?.apellidos_responsable].filter(Boolean).join(' ').trim() || p?.razon_social || 'Profesional')
            : (p?.razon_social || p?.acronimo || 'La empresa'),
        cargo: esAutonomo ? 'Trabajador autónomo' : 'Teléfono y email generales de la empresa',
        tlf: tlf || '',
        email: email || '',
        roles: [],
        general: true,
        esAutonomo,
    };
}

/**
 * TODOS los destinatarios posibles de un partner, en el orden en que se ofrecen.
 *
 * Fuente única de la lista que ven el popup de envío (vía las rutas que la
 * sirven) y la resolución automática. Antes esta composición estaba copiada en
 * cuatro sitios —`docContacts.js`, `EnviarBorradorRiteModal`,
 * `resolveSolicitudContacto` y `seguimientoLote`— y cada copia elegía un
 * respaldo distinto.
 */
function contactosDePartner(p) {
    if (!p) return [];
    const comercialObra = comercialDeObraMarcado(p);
    const out = normalizeContactos(p.contactos_notificacion)
        .filter(hasChannel)
        .map((c, i) => ({
            // `c{i}` sigue siendo el id de la FILA en los popups (espejo de
            // `instaladorContacts`); el de la persona, estable, es `contactoId`.
            id: `c${i}`,
            contactoId: c.id || null,
            nombre: c.nombre ? capitalizar(c.nombre) : '',
            etiqueta: c.nombre || 'Contacto',
            cargo: c.cargo || '',
            tlf: c.tlf || '',
            email: c.email || '',
            roles: c.roles,
            general: false,
            // El comercial que lleva ESTA obra (ver `conComercialDeObra`).
            asignado: !!comercialObra && c.id === comercialObra,
        }));

    // Respaldo de las fichas antiguas que solo tienen el contacto plano y nunca
    // llegaron a migrarse al array.
    if (!out.length && (p.nombre_contacto || p.tlf_contacto || p.email_contacto)) {
        out.push({
            id: 'contacto',
            nombre: p.nombre_contacto ? capitalizar(p.nombre_contacto) : '',
            etiqueta: p.nombre_contacto || 'Contacto',
            cargo: '',
            tlf: p.tlf_contacto || '',
            email: p.email_contacto || '',
            roles: [],
            general: false,
        });
    }

    const general = canalGeneral(p);
    if (general) out.push(general);
    return out;
}

/**
 * Los contactos que cubren un rol. Sin `rol` → todos los que no son el general.
 *
 * Un contacto SIN roles marcados cuenta para CUALQUIERA: es una ficha anterior
 * al reparto y su comportamiento no puede cambiar por una migración que nadie ha
 * revisado. En cuanto alguien le marca un rol, deja de valer para el otro — que
 * es justo lo que se le está pidiendo al marcarlo.
 */
function contactosPara(p, rol) {
    const lista = contactosDePartner(p).filter(c => !c.general);
    if (!lista.length) return [];

    // El comercial de ESTA obra manda sobre el reparto de la ficha: lo comercial
    // le llega solo a él, tenga marcado el rol que tenga (en SH, Juanma es el
    // ingeniero y lleva obras suyas). Lo técnico no cambia.
    if (rol === 'comercial') {
        const asignado = lista.find(c => c.asignado);
        if (asignado) return [asignado];
    }

    const conRol = rol ? lista.filter(c => c.roles.includes(rol)) : [];
    if (conRol.length) return conRol;

    // Nadie marcado para este asunto: mandan los contactos SIN repartir, pero solo
    // si la ficha tenía activado el desvío de siempre. Hay 3 instaladores con un
    // contacto dado de alta y el interruptor APAGADO a propósito (Esther, David,
    // Pedro): encenderlos de rebote sería empezar a escribir a tres personas que
    // hoy no reciben nada, y eso no lo ha pedido nadie. Un rol marcado sí manda
    // siempre — marcarlo ES la decisión.
    const desvioActivo = p?.contacto_notificaciones_activas === true
        || p?.contacto_notificaciones_activas === 'true'
        || p?.contacto_notificaciones_activas === 1;
    if (!desvioActivo) return [];
    return lista.filter(c => !c.roles.length);
}

/**
 * A quién avisar de un asunto de este partner: [{ nombre, email, tlf, general }].
 *
 * @param {object} p    fila de `prescriptores` (con PARTNER_CONTACT_FIELDS)
 * @param {string} rol  'comercial' | 'tecnico'. Sin rol → los contactos de siempre.
 *
 * Nunca devuelve [] salvo que la ficha no tenga NINGÚN dato de contacto.
 */
function partnerNotifyTargets(p, rol = null) {
    if (!p) return [];
    const elegidos = contactosPara(p, rol);
    if (elegidos.length) {
        return elegidos.map(c => ({
            nombre: c.nombre || null,
            email: c.email || null,
            tlf: c.tlf || null,
            general: false,
            ...(c.asignado ? { asignado: true } : {}),
        }));
    }
    const general = canalGeneral(p);
    return general
        ? [{ nombre: general.nombre || null, email: general.email || null, tlf: general.tlf || null, general: true }]
        : [];
}

/**
 * El destinatario ÚNICO de un asunto, en la forma { nombre, tlf, email } que
 * esperan `resolveSolicitudContacto` y `seguimientoLote.resolverContacto`.
 *
 * Devuelve además `general` y `sinRol` para que la pantalla pueda DECIRLO: un
 * desvío silencioso al teléfono de la empresa es exactamente el fallo que esto
 * viene a arreglar.
 */
function partnerNotifyTarget(p, rol = null) {
    const [primero] = partnerNotifyTargets(p, rol);
    const cubierto = !!rol && (!!primero?.asignado
        || contactosDePartner(p).some(c => !c.general && c.roles.includes(rol)));
    return {
        nombre: primero?.nombre || null,
        tlf: primero?.tlf || null,
        email: primero?.email || null,
        general: !!primero?.general,
        // `sinRol` = nadie está marcado para este asunto en la ficha. No impide
        // enviar; es lo que el popup enseña en ámbar para poder arreglarlo.
        sinRol: !!rol && !cubierto,
        // El destinatario es el comercial elegido para ESTA obra.
        asignado: !!primero?.asignado,
    };
}

// ─── El COMERCIAL de una oportunidad ─────────────────────────────────────────
// REGLA — una oportunidad puede llevar marcado SU comercial
// (`oportunidades.comercial_contacto_id` = el `id` de una persona de
// `contactos_notificacion` de su partner), y entonces los avisos COMERCIALES de
// esa obra y de su expediente le llegan SOLO a él (2026-12-04, Fran, LOS SIETE
// HERMANOS DEL BONILLO: Rufino, David y Juanma llevan obras distintas y los
// avisos les llegaban a todos o a Rufino). Lo técnico (CIFO, RITE) sigue
// el reparto de la ficha. Sin marcar, o si esa persona ya no está en la ficha,
// el reparto de siempre: la marca nunca deja a nadie sin aviso.
//
// La marca viaja PEGADA a la ficha del partner (`_comercial_obra`), no como un
// parámetro más: así la respetan, sin tocarlos, todos los que ya reciben la
// ficha y piden 'comercial' (popups, parte diario, avisos automáticos). Y como
// el id es único, si se avisa a OTRA empresa (el instalador asociado) la marca
// no casa con nadie y no cambia nada.
const MARCA_COMERCIAL = '_comercial_obra';

/**
 * Devuelve la ficha del partner con el comercial de la obra marcado.
 * @param {object} p   fila de `prescriptores`
 * @param {object|string} op  la oportunidad (con `comercial_contacto_id`) o el id directamente
 */
function conComercialDeObra(p, op) {
    if (!p) return p;
    const id = typeof op === 'string' ? op : op?.comercial_contacto_id;
    if (!id || !ID_CONTACTO_RE.test(String(id))) return p;
    return { ...p, [MARCA_COMERCIAL]: String(id) };
}

function comercialDeObraMarcado(p) {
    const id = p?.[MARCA_COMERCIAL];
    return id && ID_CONTACTO_RE.test(String(id)) ? String(id) : null;
}

/**
 * Las personas que se pueden elegir como comercial de una obra: todas las de la
 * ficha que tienen id (con o sin canal: se elige a la persona, no el canal).
 */
function personasDelPartner(p) {
    return normalizeContactos(p?.contactos_notificacion)
        .filter(c => c.id)
        .map(c => ({
            id: c.id,
            nombre: c.nombre ? capitalizar(c.nombre) : 'Contacto',
            cargo: c.cargo || '',
            roles: c.roles,
            tieneCanal: hasChannel(c),
        }));
}

/**
 * Qué rol pide un DOCUMENTO del expediente.
 *
 * Existe para que el reparto no se decida a ojo en cada ruta: el CIFO y todo lo
 * del RITE los firma el técnico; lo demás (fotos, anexos del cliente, facturas)
 * es del comercial. Se consulta al rechazar un documento y al reclamar su firma.
 */
function rolDeDocumento(field) {
    const f = String(field || '').toLowerCase();
    if (f.includes('cifo') || f.includes('rite')) return 'tecnico';
    return 'comercial';
}

/** Resumen "quién recibe qué" de una ficha, para pintarlo sin recalcularlo. */
function repartoPartner(p) {
    return ROLES.reduce((acc, rol) => {
        const t = partnerNotifyTarget(p, rol);
        acc[rol] = {
            label: ROL_LABEL[rol],
            recibe: ROL_RECIBE[rol],
            nombre: t.nombre,
            tlf: t.tlf,
            email: t.email,
            general: t.general,
            sinRol: t.sinRol,
        };
        return acc;
    }, {});
}

// ─── El otro lado: el CLIENTE ────────────────────────────────────────────────
// Los `select` que hacen falta para saber a quién se le puede escribir de una
// ficha de cliente. `copropietarios` es la lista de los OTROS propietarios de la
// vivienda: destinatarios, nunca firmantes (los documentos siguen saliendo a
// nombre del titular).
const CLIENTE_CONTACT_FIELDS = 'nombre_razon_social, apellidos, tlf, email, '
    + 'persona_contacto_nombre, persona_contacto_tlf, persona_contacto_email, '
    + 'notificaciones_contacto_activas, copropietarios';

/**
 * TODOS los destinatarios posibles de un cliente, en el orden en que se ofrecen:
 * titular → otros propietarios → persona de contacto.
 *
 * ESPEJO de `clienteContacts` en frontend/utils/docContacts.js, por el mismo
 * motivo que `contactosDePartner`: el popup enseña a quién se le va a mandar y
 * el backend es quien manda cuando nadie elige. Los ids tienen que coincidir
 * (`cli`, `cop0`…, `cli_contacto`) o el popup marcaría a otro.
 *
 * Quien no tiene NI teléfono NI email no sale: en un popup de envío es una fila
 * que no se puede marcar.
 */
function contactosDeCliente(cli) {
    if (!cli) return [];
    const out = [];
    const nombre = [cli.nombre_razon_social, cli.apellidos].filter(Boolean).join(' ').trim();
    const tlf = cli.tlf || cli.telefono || '';
    if (tlf || cli.email) {
        out.push({
            id: 'cli', nombre: nombre || 'Cliente', saludo: cli.nombre_razon_social || '',
            tipo: 'Titular', tlf, email: cli.email || '', roles: [], general: false,
        });
    }
    parseContactos(cli.copropietarios).forEach((c, i) => {
        if (!c) return;
        const t = (c.tlf || '').trim();
        const e = (c.email || '').trim();
        if (!t && !e) return;
        const nom = [c.nombre, c.es_empresa ? '' : c.apellidos].filter(Boolean).join(' ').trim();
        out.push({
            id: `cop${i}`, nombre: nom || 'Propietario', saludo: c.nombre || '',
            tipo: c.es_empresa ? 'Propietario (empresa)' : 'Propietario',
            tlf: t, email: e, roles: [], general: false,
        });
    });
    if (cli.persona_contacto_nombre && (cli.persona_contacto_tlf || cli.persona_contacto_email)) {
        out.push({
            id: 'cli_contacto', nombre: cli.persona_contacto_nombre, saludo: cli.persona_contacto_nombre,
            tipo: 'Persona de contacto',
            tlf: cli.persona_contacto_tlf || '', email: cli.persona_contacto_email || '',
            roles: [], general: false,
        });
    }
    return out;
}

// ─── El PARTNER como persona de contacto del cliente ──────────────────────────
// Hay partners que piden llevar ellos la relación con sus clientes (JOSE VICENTE
// RUIZ SL): todo lo que le escribiríamos al cliente —avisos, anexos, peticiones de
// documentación— tiene que llegarles a ellos.
//
// REGLA — se RELLENA la persona de contacto con los datos del partner, no se
// inventa un canal nuevo. Hay ~30 sitios que leen `persona_contacto_*` +
// `notificaciones_contacto_activas` (rutas públicas, cobro, parte diario, popups);
// un tercer modo de resolver el destinatario habría que enseñárselo a todos y
// alguno se quedaría atrás mandándole el mensaje al cliente. Con la copia, todos
// aciertan sin tocarlos.
//
// REGLA — la copia la mantiene el BACKEND (`clientes.contacto_es_partner`): se
// rehace al guardar el cliente y cada vez que cambian los contactos del partner,
// así que no envejece cuando el partner cambia de comercial.
//
// Es asunto COMERCIAL: el que lleva la obra con el cliente, no el que firma.
function contactoClienteDesdePartner(p) {
    if (!p) return null;
    const t = partnerNotifyTarget(p, 'comercial');
    if (!t.tlf && !t.email) return null;
    return {
        // Sin persona concreta (canal general) el nombre es el de la empresa: sin
        // nombre, `contactosDeCliente` no ofrece la fila en los popups de envío.
        persona_contacto_nombre: t.nombre || p.acronimo || p.razon_social || 'Partner',
        persona_contacto_tlf: t.tlf || null,
        persona_contacto_email: t.email || null,
        notificaciones_contacto_activas: true,
    };
}

module.exports = {
    ROLES, ROL_LABEL, ROL_RECIBE, PARTNER_CONTACT_FIELDS,
    CLIENTE_CONTACT_FIELDS, contactosDeCliente, contactoClienteDesdePartner,
    normalizeContactos, asignarIdsContactos, parseContactos, rolesDe,
    contactosDePartner, contactosPara, canalGeneral,
    conComercialDeObra, comercialDeObraMarcado, personasDelPartner,
    partnerNotifyTargets, partnerNotifyTarget, repartoPartner, rolDeDocumento,
    saludoPartner,
};
