// ─── routes/ceeDirectos.js ───────────────────────────────────────────────────
// CEE contratados SUELTOS — fuera del negocio CAE.
//
// Estas rutas son el gemelo de las rutas CEE de `expedientes.js`, no una
// bifurcación de ellas. Aquellas cargan la oportunidad, calculan la demanda
// objetivo del CAE, mueven la carpeta entre las 13 carpetas de estado y hablan
// de "plazos del programa de ayudas". Nada de eso existe en un CEE de
// compraventa, y meterlo todo detrás de un `if` convertiría el camino del CAE
// —que está en producción y funciona— en el sitio donde se rompe lo nuevo.
//
// Lo que sí se comparte, importado y no copiado: driveService, emailService,
// whatsappService, seguimientoTracking, buildCertClienteData y los slots del CEE.

const express = require('express');
const router = express.Router();
const supabase = require('../services/supabaseClient');
const driveService = require('../services/driveService');
const emailService = require('../services/emailService');
const whatsappService = require('../services/whatsappService');
const { enforceAuth, adminOnly, staffOnly, internalOnly, isStaff, isAdmin, staffOClaveInterna } = require('../middleware/auth');
const { buildCertClienteData } = require('../services/certClienteData');
const svc = require('../services/ceeDirectoService');
const folders = require('../services/ceeDirectoFolders');
const climateService = require('../services/climateService');
const uploads = require('../services/ceeDirectoUploadService');
const estados = require('../utils/ceeDirectoEstados');
const ack = require('../services/ceeDirectoAck');
const entrega = require('../services/ceeDirectoEntrega');
// Saludo por el NOMBRE de la persona de contacto, bien escrito.
const { saludoPartner } = require('../services/notifyContacts');

const APP_BASE = process.env.FRONTEND_URL || 'https://app.brokergy.es';

// Deep-link al expediente dentro de la app. `?cee=` y no `?exp=`: son tablas
// distintas y el mismo UUID no vale en las dos.
const enlaceApp = (id) => `${APP_BASE}/?cee=${id}`;

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Un CERTIFICADOR solo puede ver los encargos que tiene asignados.
 * Se comprueba en el HANDLER y no en un middleware porque hace falta la fila
 * cargada para saber a quién está asignada: un middleware tendría que cargarla
 * otra vez.
 */
function puedeVer(req, row) {
    if (isStaff(req)) return true;
    if (req.user?.rol_nombre !== 'CERTIFICADOR') return false;
    return !!req.user.prescriptor_id && row?.cee?.certificador_id === req.user.prescriptor_id;
}

/**
 * Ficha del cliente tal y como la va a recibir el certificador.
 *
 * El CEE se emite a nombre del CLIENTE del expediente, y punto. Hubo una version
 * con un `titular` aparte para el caso "nos contrata una empresa pero la vivienda
 * es de un particular"; se retiro porque ese caso ya lo cubre el modelo de
 * siempre: la empresa es el PARTNER que trae el encargo y el particular es el
 * CLIENTE. Dos campos contestando a "quien va en el certificado" es una
 * contradiccion esperando a ocurrir.
 */
function fichaCliente(row) {
    // `buildCertClienteData` habla el lenguaje del expediente CAE (instalacion +
    // oportunidad). Se le da esa forma con los datos de aqui en vez de duplicar
    // la logica de "la direccion de la instalacion no es el domicilio del cliente".
    const comoExpediente = {
        instalacion: {
            direccion: row.direccion,
            codigo_postal: row.codigo_postal,
            municipio: row.municipio,
            provincia: row.provincia,
            ref_catastral: row.ref_catastral
        }
    };
    const ficha = buildCertClienteData(comoExpediente, { ref_catastral: row.ref_catastral }, row.cliente);
    // La ZONA CLIMÁTICA viaja con la ficha porque el técnico la necesita para
    // emitir el certificado, y hasta ahora la buscaba él por su cuenta. Va con la
    // altitud entre paréntesis: es lo que permite comprobarla contra la tabla del
    // CTE en vez de tener que creérsela.
    if (row.zona_climatica) {
        ficha.data.zonaClimatica = row.altitud
            ? `${row.zona_climatica} (${row.altitud} m)`
            : row.zona_climatica;
    }
    return ficha;
}

const nombreCliente = (cli) => cli
    ? `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim()
    : '';

const telefonoDe = (p) => p?.telefono || p?.movil || p?.tlf || null;

// ════════════════════════════════════════════════════════════════════════════
// ALTA Y LISTADO
// ════════════════════════════════════════════════════════════════════════════

// ⚠️ `/siguiente-numero` va ANTES que `/:id` o Express lo tomaría por un id
// (mismo gotcha que `/fin-obra` en las subidas públicas y `/parte/global`).
router.get('/siguiente-numero', staffOnly, async (req, res) => {
    try {
        const anio = parseInt(req.query.anio, 10) || new Date().getFullYear();
        res.json(await svc.siguienteNumero(anio));
    } catch (err) {
        console.error('[cee-directos siguiente-numero]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Comprobación de un número tecleado a mano, para poder avisar EN EL FORMULARIO
// y no después de pulsar "Crear".
router.get('/comprobar-numero', staffOnly, async (req, res) => {
    try {
        const numero = String(req.query.numero || '').trim().toUpperCase();
        if (!numero) return res.status(400).json({ error: 'Falta el número' });
        const usado = await svc.numeroEnUso(numero);
        res.json({ libre: !usado, usadoPor: usado ? { id: usado.id, nombre: usado.nombre } : null });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── GET / ── Listado ───────────────────────────────────────────────────────
router.get('/', internalOnly, async (req, res) => {
    try {
        let q = supabase.from(svc.TABLA).select(svc.SELECT_LISTA).order('correlativo', { ascending: false });

        // El técnico ve SOLO lo suyo. Se filtra en la consulta, no después: traer
        // la cartera entera para descartarla en Node es enviar por la red datos
        // que no le tocan.
        if (!isStaff(req)) {
            if (req.user?.rol_nombre !== 'CERTIFICADOR' || !req.user.prescriptor_id) {
                return res.status(403).json({ error: 'Acceso denegado' });
            }
            q = q.eq('cee->>certificador_id', req.user.prescriptor_id);
        }

        if (req.query.prescriptor_id) q = q.eq('prescriptor_id', req.query.prescriptor_id);
        if (req.query.estado) q = q.eq('estado', req.query.estado);
        if (req.query.anio) q = q.eq('anio', parseInt(req.query.anio, 10));

        const { data, error } = await q;
        if (error) throw new Error(error.message);

        // Nombres de cliente, prescriptor y certificador en UNA consulta por tabla,
        // no una por fila (regla 22: nada de N+1 sobre el listado).
        const ids = {
            cli: [...new Set(data.map(r => r.cliente_id).filter(Boolean))],
            pres: [...new Set([
                ...data.map(r => r.prescriptor_id),
                ...data.map(r => r.cee_certificador)
            ].filter(Boolean))]
        };
        const [{ data: clientes }, { data: presc }] = await Promise.all([
            ids.cli.length
                ? supabase.from('clientes').select('id_cliente, nombre_razon_social, apellidos, tlf, email').in('id_cliente', ids.cli)
                : Promise.resolve({ data: [] }),
            ids.pres.length
                ? supabase.from('prescriptores').select('id_empresa, razon_social, acronimo').in('id_empresa', ids.pres)
                : Promise.resolve({ data: [] })
        ]);
        const mapCli = Object.fromEntries((clientes || []).map(c => [c.id_cliente, c]));
        const mapPre = Object.fromEntries((presc || []).map(p => [p.id_empresa, p]));

        // Mismo criterio que en el detalle: al técnico no se le dice quién nos
        // contrata, tampoco en el listado.
        const verPartner = isStaff(req);
        const filas = data.map(({ presentacion, ...r }) => ({
            ...r,
            // Derivado al vuelo, no el sellado: así un encargo de presentación
            // ya enviado se ve aunque la fila se guardara antes de contar con él.
            estado: estados.deriveEstado({ ...r, presentacion }),
            // Del encargo de presentación solo viaja QUIÉN presenta (nunca su
            // correo ni el nonce del enlace), y solo al equipo.
            presentador: verPartner
                ? (estados.encargoPresentacion({ presentacion }, estados.faseActiva(r))?.nombre || null)
                : undefined,
            prescriptor_id: verPartner ? r.prescriptor_id : undefined,
            cliente_nombre: nombreCliente(mapCli[r.cliente_id]),
            prescriptor_nombre: verPartner
                ? (mapPre[r.prescriptor_id]?.razon_social || mapPre[r.prescriptor_id]?.acronimo || null)
                : undefined,
            certificador_nombre: mapPre[r.cee_certificador]?.razon_social || mapPre[r.cee_certificador]?.acronimo || null,
            fase_activa: estados.faseActiva(r),
            responsable: estados.responsable({ ...r, presentacion })
        }));

        res.json(filas);
    } catch (err) {
        console.error('[cee-directos listado]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST / ── Alta ─────────────────────────────────────────────────────────
router.post('/', staffOnly, async (req, res) => {
    try {
        const {
            modo = 'auto',            // 'auto' | 'manual'
            numero_manual,
            anio: anioBody,
            nombre,
            alcance = 'UNICO',
            cliente_id,
            prescriptor_id = null,
            direccion = null,
            ref_catastral = null,
            ccaa = null, provincia = null, municipio = null, codigo_postal = null,
            certificador_id = null,
            notas = null
        } = req.body || {};

        if (!nombre || !String(nombre).trim()) {
            return res.status(400).json({ error: 'El nombre del expediente es obligatorio' });
        }
        // El cliente es obligatorio y con ficha: es lo que recibe el certificador
        // cuando se le encarga el trabajo. Un encargo con "un nombre y un móvil"
        // obliga a perseguir los datos justo cuando ya hay prisa.
        if (!cliente_id) {
            return res.status(400).json({ error: 'Hay que asignar un cliente al expediente' });
        }
        const { data: cli } = await supabase.from('clientes')
            .select('id_cliente, nombre_razon_social, apellidos, dni, tlf, email')
            .eq('id_cliente', cliente_id).maybeSingle();
        if (!cli) return res.status(400).json({ error: 'El cliente indicado no existe' });

        // Número
        let anio, correlativo, numero_expediente;
        if (modo === 'manual') {
            const num = String(numero_manual || '').trim().toUpperCase();
            const m = num.match(/^(\d{4})CEE_(\d+)$/);
            if (!m) {
                return res.status(400).json({ error: 'El número debe tener el formato AAAACEE_N (por ejemplo 2026CEE_55)' });
            }
            anio = parseInt(m[1], 10);
            correlativo = parseInt(m[2], 10);
            numero_expediente = num;
            const usado = await svc.numeroEnUso(numero_expediente);
            if (usado) {
                return res.status(409).json({
                    error: `El número ${numero_expediente} ya está usado por "${usado.nombre}". Elige otro o usa la numeración automática.`,
                    usadoPor: { id: usado.id, nombre: usado.nombre }
                });
            }
        } else {
            const sig = await svc.siguienteNumero(anioBody);
            anio = sig.anio; correlativo = sig.correlativo; numero_expediente = sig.numero;
        }

        const alcanceOk = String(alcance).toUpperCase() === 'DOBLE' ? 'DOBLE' : 'UNICO';

        const fila = {
            numero_expediente, anio, correlativo,
            nombre: String(nombre).trim(),
            alcance: alcanceOk,
            cliente_id, prescriptor_id,
            direccion, ref_catastral, ccaa, provincia, municipio, codigo_postal,
            // La zona climática se deriva ya en el alta: si se da de alta con
            // dirección, el dato está desde el primer minuto y no hay que
            // reguardar el formulario para que aparezca.
            ...(() => {
                const info = municipio ? climateService.getClimateByNames(provincia, municipio) : null;
                return { zona_climatica: info?.climateZone ?? null, altitud: info?.altitude ?? null };
            })(),
            cee: certificador_id ? { certificador_id } : {},
            // Nace pendiente de encargar: es lo que de verdad falta el día 1.
            seguimiento: { cee_inicial: 'PTE_ENVIO_CERT' },
            documentacion: {},
            portal_token: svc.nuevoPortalToken(),
            notas,
            created_by: req.user?.id_usuario || null,
            estado: 'PTE. CEE INICIAL'
        };

        const { data: creado, error } = await supabase.from(svc.TABLA).insert(fila).select().single();
        if (error) {
            // La carrera que el índice único sí puede pillar: dos altas manuales
            // con el mismo número en el mismo instante.
            if (error.code === '23505') {
                return res.status(409).json({ error: `El número ${numero_expediente} acaba de ser usado por otro alta. Vuelve a intentarlo.` });
            }
            throw new Error(error.message);
        }

        // Drive NO bloquea el alta (regla 1). Si Google falla, el expediente
        // existe y la carpeta se arregla después: perder el alta por un 503 es
        // peor que arreglar una carpeta.
        setImmediate(async () => {
            try {
                const carpeta = await folders.crearCarpeta(numero_expediente, fila.nombre, alcanceOk);
                if (carpeta?.id) {
                    await supabase.from(svc.TABLA)
                        .update({ drive_folder_id: carpeta.id, drive_folder_link: carpeta.link })
                        .eq('id', creado.id);
                }
            } catch (e) {
                console.error('[cee-directos alta] carpeta Drive:', e.message);
            }
        });

        res.status(201).json(creado);
    } catch (err) {
        console.error('[cee-directos alta]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ════════════════════════════════════════════════════════════════════════════
// OFERTAS — el paso ANTERIOR al expediente (ver services/ceeOfertaService.js)
// ⚠️ Declaradas ANTES que `/:id`, o Express tomaría "ofertas" por un id.
// ════════════════════════════════════════════════════════════════════════════
const ofertas = require('../services/ceeOfertaService');

router.get('/ofertas', staffOnly, async (req, res) => {
    try {
        const estados = req.query.todas ? ['ENVIADA', 'ACEPTADA', 'ANULADA'] : ['ENVIADA'];
        res.json(await ofertas.listar({ estados }));
    } catch (err) {
        console.error('[cee-ofertas listado]', err.message);
        res.status(500).json({ error: err.message });
    }
});

/**
 * Crea la oferta y la envía en el mismo gesto. Si NINGÚN canal sale, la oferta
 * se borra: nunca llegó a nadie, y dejarla viva la pintaría como "enviada".
 */
router.post('/ofertas', staffOnly, async (req, res) => {
    const { envio = {}, ...datos } = req.body || {};
    let oferta = null;
    try {
        oferta = await ofertas.crear(datos, { usuarioId: req.user?.id_usuario || null, usuarioNombre: req.user?.email || null });
        const r = await ofertas.enviar(oferta, { ...envio, usuario: req.user?.email || null });
        if (!r.canalesOk.length) {
            await ofertas.descartar(oferta);
            return res.status(502).json({ error: 'No salió por ningún canal', resultados: r.resultados });
        }
        res.status(201).json({ oferta: { id: oferta.id, numero: oferta.numero }, ...r });
    } catch (err) {
        if (oferta?.id) {
            // El PDF no se pudo preparar (o el envío falló antes de salir): no ha
            // salido nada, así que no queda ni la oferta ni la ficha rápida.
            await ofertas.descartar(oferta);
        }
        console.error('[cee-ofertas alta]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.get('/ofertas/:ofertaId/pdf', staffOnly, async (req, res) => {
    try {
        const o = await ofertas.cargar(req.params.ofertaId);
        if (!o) return res.status(404).json({ error: 'Oferta no encontrada' });
        const { buffer, filename } = await ofertas.pdfDe(o);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
        res.send(buffer);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/ofertas/:ofertaId/enviar', staffOnly, async (req, res) => {
    try {
        const o = await ofertas.cargar(req.params.ofertaId);
        if (!o) return res.status(404).json({ error: 'Oferta no encontrada' });
        const r = await ofertas.enviar(o, { ...(req.body || {}), usuario: req.user?.email || null });
        if (!r.canalesOk.length) return res.status(502).json({ error: 'No salió por ningún canal', resultados: r.resultados });
        res.json(r);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.post('/ofertas/:ofertaId/anular', staffOnly, async (req, res) => {
    try {
        res.json(await ofertas.anular(req.params.ofertaId, req.user?.email || null));
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

// ─── FACTURA ────────────────────────────────────────────────────────────────
// Se emite contra el libro de facturas de la hoja de AppSheet (misma serie
// {YY}ING_{n}): ver services/ceeFacturaService.js. Solo ADMIN: son importes y
// un número de factura que no se puede tirar.
const facturas = require('../services/ceeFacturaService');

router.get('/:id/factura', adminOnly, async (req, res) => {
    try {
        res.json(await facturas.borrador(req.params.id));
    } catch (err) {
        console.error('[cee-directos factura borrador]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.post('/:id/factura', adminOnly, async (req, res) => {
    try {
        res.json(await facturas.emitir(req.params.id, req.body || {}, { usuario: req.user?.email || null }));
    } catch (err) {
        console.error('[cee-directos factura emitir]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.get('/:id/factura/:numero/pdf', adminOnly, async (req, res) => {
    try {
        const { buffer, filename } = await facturas.pdfDe(req.params.id, req.params.numero);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.send(buffer);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.post('/:id/factura/:numero/pdf', adminOnly, async (req, res) => {
    try {
        res.json(await facturas.rehacerPdf(req.params.id, req.params.numero));
    } catch (err) {
        console.error('[cee-directos factura pdf]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.post('/:id/factura/:numero/fecha', adminOnly, async (req, res) => {
    try {
        res.json(await facturas.cambiarFecha(req.params.id, req.params.numero, { fecha: req.body?.fecha, usuario: req.user?.email || null }));
    } catch (err) {
        console.error('[cee-directos factura fecha]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.post('/:id/factura/:numero/enviar', adminOnly, async (req, res) => {
    try {
        res.json(await facturas.enviar(req.params.id, req.params.numero, { ...(req.body || {}), usuario: req.user?.email || null }));
    } catch (err) {
        console.error('[cee-directos factura enviar]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

// ─── GET /:id ── Detalle ────────────────────────────────────────────────────
router.get('/:id', internalOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!puedeVer(req, row)) {
            // "Acceso denegado" a secas es un callejón sin salida: el técnico lo
            // lee como que la app está rota y lo reporta como un enlace roto —
            // pasó el 27/08 con el encargo de 2026CEE_54. Casi siempre es una de
            // dos cosas normales: el expediente se reasignó a otro (y su enlace
            // deja de valer, que es lo correcto) o le han reenviado un enlace que
            // no era suyo. Se dice, y se le dice a quién preguntar.
            const esCert = req.user?.rol_nombre === 'CERTIFICADOR';
            return res.status(403).json({
                error: esCert
                    ? `Este expediente no está asignado a tu cuenta, así que no puedes abrirlo. `
                      + `Si te encargamos el certificado y luego lo reasignamos, tu enlace deja de valer. `
                      + `Escríbenos y te lo volvemos a asignar.`
                    : 'Acceso denegado'
            });
        }

        res.json({
            ...row,
            fase_activa: estados.faseActiva(row),
            responsable: estados.responsable(row),
            // El técnico no ve el candado de cobro: no es asunto suyo y enseñárselo
            // solo invita a preguntar por qué no está cobrado.
            cobrado: isStaff(req) ? row.cobrado : undefined,
            portal_token: isStaff(req) ? row.portal_token : undefined,
            // Ni el enlace de la carpeta RAÍZ, que contiene presupuestos y facturas.
            // Sus carpetas le llegan en el encargo, una a una.
            drive_folder_id: isStaff(req) ? row.drive_folder_id : undefined,
            drive_folder_link: isStaff(req) ? row.drive_folder_link : undefined,
            // ⚠️ Ni QUIÉN NOS CONTRATA. El trabajo del técnico es el certificado
            // del inmueble; que detrás haya una empresa encargándonos volumen es
            // información comercial NUESTRA. Se quita en el servidor y no solo
            // escondiendo la pastilla: lo que no sale de aquí no se puede leer
            // abriendo las herramientas del navegador.
            prescriptor: isStaff(req) ? row.prescriptor : undefined,
            prescriptor_id: isStaff(req) ? row.prescriptor_id : undefined,
            // Las NOTAS son internas de verdad: en 2026CEE_54 llevan lo que le
            // cobramos al cliente y lo que costaron las tasas. El rótulo decía
            // "internas" pero el campo viajaba entero a quien preguntara.
            notas: isStaff(req) ? row.notas : undefined
        });
    } catch (err) {
        console.error('[cee-directos detalle]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── PUT /:id ── Autoguardado ───────────────────────────────────────────────
// Mismo modelo que el expediente CAE: el módulo está siempre editable y guarda
// solo. Solo se aceptan los campos que el módulo puede tocar — `estado`,
// `cobrado`, `numero_expediente` y `correlativo` NO están: se derivan o tienen
// su propia ruta con su propio permiso.
const CAMPOS_EDITABLES = [
    'nombre', 'cee', 'seguimiento', 'documentacion', 'direccion', 'ref_catastral',
    'ccaa', 'provincia', 'municipio', 'codigo_postal', 'prescriptor_id', 'notas', 'alcance',
    // Los 55 importados llegaron SIN cliente (una carpeta del Drive antiguo no
    // tiene ficha de cliente). Asignárselo desde la ficha es el primer paso para
    // poder trabajarlos, así que tiene que poder escribirse por aquí.
    'cliente_id'
];

// Lo que un CERTIFICADOR puede escribir: SU trabajo, nada más. El resto de
// CAMPOS_EDITABLES es del equipo — quién es el cliente, quién nos lo trae, las
// notas internas (que llevan lo que cobramos) y el nombre, que además renombra la
// carpeta de Drive.
const CAMPOS_CERTIFICADOR = ['cee', 'seguimiento', 'documentacion'];

router.put('/:id', internalOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        // ⚠️ Esta ruta era `staffOnly`, y ahí estaba el fallo: el técnico SÍ podía
        // subir ficheros (esa ruta es `internalOnly`) pero el guardado que los
        // registra en el expediente le respondía 403. Resultado medido en
        // 2026CEE_54 el 01/09: el .cex, el PDF firmado, la etiqueta y el
        // justificante de registro estaban en Drive con su nombre canónico, la
        // fila no se había tocado desde el día anterior, los slots salían vacíos
        // al recargar —"me aparecen borrados"— la fase seguía en REVISADO y al
        // equipo no le llegó ningún aviso. En el CAE esta misma ruta es
        // `enforceAuth` desde siempre, que es justo por lo que allí funciona.
        if (!puedeVer(req, row)) return res.status(403).json({ error: 'Acceso denegado' });

        const permitidos = isStaff(req) ? CAMPOS_EDITABLES : CAMPOS_CERTIFICADOR;
        const patch = {};
        for (const k of permitidos) {
            if (Object.prototype.hasOwnProperty.call(req.body, k)) patch[k] = req.body[k];
        }
        // El alcance solo se amplía por su ruta, que además reorganiza la carpeta.
        delete patch.alcance;

        // Las FACTURAS emitidas las escribe solo su ruta. La ficha reenvía
        // `documentacion` entera desde la copia que cargó al abrirse, y una
        // pestaña abierta antes de emitir borraría el registro de la factura
        // (su número ya está en el libro de facturas: perderlo aquí es perder
        // el rastro de un número emitido).
        // Lo mismo con lo que escriben otras rutas por la RPC de MERGE: la entrega
        // al cliente y la guía de la deducción del IRPF. La copia del navegador no
        // los trae al día y el autoguardado se los llevaría por delante.
        // Y los sellos del PROCEDIMIENTO (ceeDirectoProceso: aviso de facturar,
        // justificante de pago, factura de la instalación), los avisos al cliente y
        // lo que sube el cliente (`reforma_uploads`, por su RPC): llegan mientras la
        // ficha está abierta, y su copia no los tiene.
        if (patch.documentacion && typeof patch.documentacion === 'object') {
            patch.documentacion = { ...patch.documentacion };
            for (const clave of ['facturas_emitidas', 'entrega_cliente', 'guia_irpf',
                'aviso_facturar', 'justificante_pago', 'factura_instalacion',
                'aviso_registrado', 'aviso_cliente_cee', 'reforma_uploads', 'docs_overrides']) {
                const guardado = row.documentacion?.[clave];
                if (guardado) patch.documentacion[clave] = guardado;
                else delete patch.documentacion[clave];
            }
        }

        // El sello del AGENTE IA (`cee.agente_ia`) lo escribe la skill desde el PC
        // por su RPC, y la ficha manda `cee` ENTERO desde la copia que cargó al
        // abrirse: sin esto, el primer autoguardado se lo llevaría por delante.
        if (patch.cee && typeof patch.cee === 'object') {
            patch.cee = { ...patch.cee };
            // Y el encargo de PRESENTACIÓN (`cee.presentacion`), que lleva el nonce
            // del enlace de quien presenta y solo lo escribe su ruta.
            // Y la revisión HUMANA del plano (`cee.envolvente_revision`), idem.
            // Y lo que escribe la ventana de la envolvente desde OTRA pestaña: el
            // trabajo, sus fotos e imágenes y qué construcciones cuentan. La copia
            // de la ficha es la de cuando se abrió y borraría lo puesto después.
            // Y el SELLO del `.cex` (`cex_sello`), que escriben la ventana y la skill,
            // con su HISTORIAL de versiones (`cex_versiones`, 2026-11-30).
            for (const k of ['agente_ia', 'presentacion', 'envolvente_revision',
                             'envolvente', 'envolvente_fotos', 'envolvente_imagenes',
                             'construcciones_elegidas', 'construcciones_elegidas_detalle', 'cex_sello',
                             'cex_versiones']) {
                if (row.cee && k in row.cee) patch.cee[k] = row.cee[k];
                else delete patch.cee[k];
            }
            // El AGENTE IA no se guarda como certificador: elegirlo es
            // encargárselo (lo sella `notify-certificador`) y queda el de la casa.
            if (patch.cee.certificador_id) {
                const ag = await require('../services/agenteIa').agente().catch(() => null);
                patch.cee.certificador_id = require('../utils/certificadorCasa')
                    .normalizarCertificador(patch.cee.certificador_id, ag?.id_empresa);
            }
        }

        if (!isStaff(req)) {
            // El técnico manda el objeto `cee` ENTERO (es lo que tiene en pantalla)
            // y `guardar` lo reemplaza, así que sin esto podría retirarse del
            // expediente o asignárselo a otro sin querer. Quién es el técnico y qué
            // contestó al encargo lo decide el equipo, no él.
            if (patch.cee) {
                patch.cee = { ...patch.cee };
                for (const k of ['certificador_id', 'ack_token', 'ack_respuesta', 'ack_respuesta_at',
                                 'ack_aceptado_at', 'ack_aceptado_por', 'ack_enviado_at', 'ack_phase', 'rechazos']) {
                    if (k in (row.cee || {})) patch.cee[k] = row.cee[k]; else delete patch.cee[k];
                }
            }
            // REGISTRADO es terminal: el certificado ya está inscrito. El módulo
            // reenvía una copia de `seguimiento` que puede ir un refetch por detrás
            // y lo degradaría sin que nadie lo pida. Mismo blindaje que en el CAE.
            if (patch.seguimiento) {
                for (const clave of ['cee_inicial', 'cee_final']) {
                    if (row.seguimiento?.[clave] === 'REGISTRADO') patch.seguimiento[clave] = 'REGISTRADO';
                }
            }
        }

        const guardado = await svc.guardar(row.id, patch, { seguimientoPrev: row.seguimiento });

        // AVISO AL EQUIPO cuando el que avanza la fase NO es del equipo.
        //
        // En la rejilla, los popups que avisan ("entregado", "registrado") son
        // ADMIN-only, así que cuando el trabajo lo hace el técnico no los dispara
        // nadie y el avance pasaba en silencio. Va en diferido y no puede tumbar el
        // guardado: el trabajo es guardar; avisar es la consecuencia.
        if (!isStaff(req)) {
            const quien = req.user?.razon_social || req.user?.email || 'El técnico';
            for (const [k, fase] of [['cee_inicial', 'inicial'], ['cee_final', 'final']]) {
                const antes = row.seguimiento?.[k];
                const ahora = guardado.seguimiento?.[k];
                if (!ahora || ahora === antes) continue;
                if (!['PRESENTADO', 'PTE_REVISION', 'REGISTRADO'].includes(String(ahora).toUpperCase())) continue;
                const faseLabel = estados.nombreFase(row, fase);
                const titular = ahora === 'REGISTRADO'
                    ? `✅ ${faseLabel} REGISTRADO`
                    : `📋 ${faseLabel} entregado — pendiente de revisar`;
                setImmediate(() => {
                    svc.anotarHistorial(row.id, {
                        tipo: 'CERTIFICADOR',
                        texto: `${faseLabel.toUpperCase()} → ${String(ahora).toUpperCase()} POR ${quien.toUpperCase()}`,
                        usuario: req.user?.email || null
                    }).catch(() => {});
                    enviar({
                        canales: ['email', 'whatsapp'],
                        email: process.env.ADMIN_EMAIL,
                        telefono: process.env.WHATSAPP_ADMIN_CHAT,
                        asunto: `${row.numero_expediente} — ${titular.replace(/^[^ ]+ /, '')}`,
                        cuerpo: `${titular} — ${row.numero_expediente}`
                            + `${nombreCliente(row.cliente) ? ` (${nombreCliente(row.cliente)})` : ''}
`
                            + `Lo ha hecho ${quien}.\n\n`
                            // Registrado: lo que toca según el procedimiento (cobrado →
                            // sale solo; factura enviada → esperar el justificante;
                            // sin factura → el popup «Avisar al cliente», con ella).
                            + (ahora === 'REGISTRADO'
                                ? require('../services/ceeDirectoProceso').siguienteTrasRegistro({ ...row, cobrado: guardado.cobrado }, fase)
                                : enlaceApp(row.id))
                    }).catch(e => console.warn('[cee-directos aviso avance]', e.message));
                });
            }
        }

        // Disparo de la entrega: una fase acaba de pasar a REGISTRADO. Es una de
        // las dos mitades de la condición; si la otra (cobrado) ya estaba, el
        // certificado sale solo. `intentarEntregaAsync` comprueba el resto y no
        // puede hacer fallar este guardado.
        for (const [k, fase] of [['cee_inicial', 'inicial'], ['cee_final', 'final']]) {
            if (guardado.seguimiento?.[k] === 'REGISTRADO' && row.seguimiento?.[k] !== 'REGISTRADO') {
                entrega.intentarEntregaAsync(row.id, fase, `${k} → REGISTRADO`);
            }
        }

        // Si cambió el nombre, la carpeta de Drive sigue al expediente. Best-effort
        // y fuera de la respuesta: el guardado no puede depender de Google.
        if (patch.nombre && patch.nombre !== row.nombre && row.drive_folder_id) {
            setImmediate(() => folders.renombrarCarpeta(row.drive_folder_id, row.numero_expediente, patch.nombre));
        }

        res.json(guardado);
    } catch (err) {
        console.error('[cee-directos PUT]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/alcance ── Ampliar a doble o corregir a único ────────────────
// Reducir a ÚNICO solo si la fase final está virgen: hace falta poder corregir
// un alcance mal deducido (los 55 importados lo sacaron de cómo estaba la
// carpeta), pero nunca esconder un certificado ya emitido. El 422 lleva el
// motivo concreto — qué subestado o qué ficheros lo impiden.
router.post('/:id/alcance', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const destino = String(req.body?.alcance || 'DOBLE').toUpperCase() === 'UNICO' ? 'UNICO' : 'DOBLE';
        if (destino === row.alcance) return res.json(row);

        let out;
        try {
            out = await svc.cambiarAlcance(row.id, destino);
        } catch (e) {
            return res.status(422).json({ error: e.message });
        }

        await svc.anotarHistorial(row.id, {
            tipo: 'ALCANCE',
            texto: destino === 'DOBLE' ? 'EL ENCARGO PASA A CEE INICIAL + FINAL' : 'EL ENCARGO PASA A UN SOLO CEE',
            usuario: req.user?.email || null
        });
        res.json(out);
    } catch (err) {
        console.error('[cee-directos alcance]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Compat con el botón "+ Añadir CEE final" de la primera versión.
router.post('/:id/ampliar-doble', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const out = await svc.cambiarAlcance(row.id, 'DOBLE');
        await svc.anotarHistorial(row.id, {
            tipo: 'ALCANCE',
            texto: 'EL ENCARGO PASA A CEE INICIAL + FINAL',
            usuario: req.user?.email || null
        });
        res.json(out);
    } catch (err) {
        console.error('[cee-directos ampliar]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── PATCH /:id/cobrado ─────────────────────────────────────────────────────
// Solo ADMIN: es lo que abre la descarga al cliente y toca dinero.
router.patch('/:id/cobrado', adminOnly, async (req, res) => {
    try {
        // Lo mismo que «Cobrada» de una factura suya en la pestaña Facturación:
        // una sola función (ceeFacturaService.cobrarExpediente).
        const r = await facturas.cobrarExpediente(req.params.id, req.body?.cobrado === true, {
            usuarioId: req.user?.id_usuario || null, usuarioEmail: req.user?.email || null,
        });
        res.json({ id: r.id, cobrado: r.cobrado, cobrado_at: r.cobrado_at });
    } catch (err) {
        console.error('[cee-directos cobrado]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

// ─── DELETE /:id ────────────────────────────────────────────────────────────
// Solo ADMIN, y NO borra la carpeta de Drive: los ficheros son el trabajo hecho
// y un borrado en la app no puede llevárselos por delante.
router.delete('/:id', adminOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { error } = await supabase.from(svc.TABLA).delete().eq('id', row.id);
        if (error) throw new Error(error.message);
        res.json({ ok: true, carpetaConservada: row.drive_folder_link || null });
    } catch (err) {
        console.error('[cee-directos delete]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ════════════════════════════════════════════════════════════════════════════
// CERTIFICADOR
// ════════════════════════════════════════════════════════════════════════════

// Ficha del cliente + lo que falta, para avisar ANTES de mandar un encargo
// incompleto (el técnico no puede visitar sin dirección ni llamar sin teléfono).
router.get('/:id/cert-cliente-data', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { data, missing } = fichaCliente(row);
        res.json({ data, missing, clienteId: row.cliente_id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Enlaces que acompañan al visto bueno: la carpeta de descarga y el enlace de
// subida del CEE registrado.
router.get('/:id/approve-cee-links', staffOnly, async (req, res) => {
    try {
        const phase = req.query.phase === 'final' ? 'final' : 'inicial';
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        let presentFolderLink = null;
        try { presentFolderLink = await uploads.findSectionFolderLink(row, phase); }
        catch (e) { console.warn('[cee-directos approve-links]', e.message); }

        const token = uploads.uploadSignature(row.id, phase);
        const ceeUploadLink = `${APP_BASE}/subir-cee-directo/${row.id}?token=${token}&phase=${phase}`;
        res.json({ presentFolderLink, ceeUploadLink });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * Envía por los canales pedidos y devuelve por dónde salió.
 * Centralizado para que las tres rutas que escriben al certificador (encargo,
 * visto bueno, recordatorio) no diverjan en el manejo de errores: un fallo de
 * WhatsApp NO puede tumbar un email que ya se mandó.
 */
async function enviar({ canales, email, telefono, asunto, cuerpo, html, attachments }) {
    const enviados = [];
    const errores = [];
    if (canales.includes('email') && email) {
        try {
            await emailService.sendMail({
                to: email, subject: asunto,
                text: cuerpo,
                html: html || `<pre style="font-family:inherit;white-space:pre-wrap">${cuerpo}</pre>`,
                attachments
            });
            enviados.push('email');
        } catch (e) { errores.push(`email: ${e.message}`); }
    }
    if (canales.includes('whatsapp') && telefono) {
        try {
            await whatsappService.sendText(telefono, cuerpo);
            enviados.push('whatsapp');
        } catch (e) { errores.push(`whatsapp: ${e.message}`); }
    }
    return { enviados, errores };
}

/**
 * Qué canales pide una petición del módulo CEE.
 *
 * ⚠️ El módulo y la rejilla están COMPARTIDOS con el CAE y hablan SU contrato:
 * mandan `sendEmail` / `sendWhatsApp`. `channels` es la forma que usan mis
 * propias llamadas. Leyendo solo `channels` y cayendo en `['email']`, elegir
 * "solo WhatsApp" mandaba un email y no mandaba el WhatsApp. Se admiten las dos.
 *
 * `porDefectoEmail` reproduce el criterio del CAE (`sendEmail !== false`): en las
 * rutas donde el email es el canal natural, no mandar nada por no venir el flag
 * sería peor que mandarlo.
 */
function canalesDe(req, { porDefectoEmail = true } = {}) {
    if (Array.isArray(req.body?.channels)) return req.body.channels;
    const tieneFlags = 'sendEmail' in (req.body || {}) || 'sendWhatsApp' in (req.body || {});
    if (!tieneFlags) return porDefectoEmail ? ['email'] : [];
    return [
        req.body?.sendEmail !== false ? 'email' : null,
        req.body?.sendWhatsApp === true ? 'whatsapp' : null
    ].filter(Boolean);
}

// ════════════════════════════════════════════════════════════════════════════
// AVISOS AL CLIENTE — como en el CAE, con textos de CEE suelto
// ────────────────────────────────────────────────────────────────────────────
// Al ENCARGAR el certificado sale, por el mismo botón y a la vez, un aviso al
// cliente (quién es su técnico y que le llamará para la visita). Los textos
// viven en `recordatorios.js`; el destinatario, en `svc.contactoCliente`, que
// aplica el desvío a la persona de contacto igual que el CAE.
// ════════════════════════════════════════════════════════════════════════════
const recordatorios = require('../services/recordatorios');

/** El técnico con nombre de PERSONA (firma como tal), o la razón social. */
const nombreTecnico = (p) => {
    if (!p) return null;
    const persona = [p.nombre_responsable, p.apellidos_responsable].filter(Boolean).join(' ').trim();
    return persona || p.razon_social || p.acronimo || null;
};

async function buildAvisoClienteCeeDirecto(row, phase, certificadorId = null) {
    const fase = svc.faseCliente(row, phase);
    const contacto = svc.contactoCliente(row.cliente);
    let tecnico = null;
    const certId = certificadorId || row.cee?.certificador_id;
    if (certId) {
        const { data: p } = await supabase.from('prescriptores')
            .select('razon_social, acronimo, nombre_responsable, apellidos_responsable')
            .eq('id_empresa', certId).maybeSingle();
        tecnico = nombreTecnico(p);
    }
    const mensaje = recordatorios.encargoCeeDirectoClienteMsg({
        destinatario: contacto.nombre, numExp: row.numero_expediente, fase, tecnico,
        tercero: contacto.tercero, obra: contacto.tercero ? svc.obraDe(row) : null
    });
    const asunto = `Hemos encargado tu certificado energético · ${row.numero_expediente}`;
    const clave = phase === 'final' ? 'final' : 'inicial';
    const sello = (row.documentacion?.aviso_cliente_cee || {})[clave] || null;
    return { fase: clave, ...contacto, mensaje, asunto, avisadoEn: sello?.at || null, avisadoA: sello?.to || null };
}

/** Envía un texto al cliente por los canales pedidos. Best-effort por canal. */
async function enviarAlCliente({ tlf, email }, { channels = [], texto, asunto }) {
    const canales = [];
    if (channels.includes('whatsapp') && tlf) {
        try { await whatsappService.sendText(tlf, texto); canales.push('WhatsApp'); }
        catch (e) { console.warn('[cee-directo aviso cliente] WA:', e.message); }
    }
    if (channels.includes('email') && email) {
        const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;font-size:15px;line-height:24px">${texto.replace(/\*/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n|\r|\n/g, '<br>')}</div>`;
        try { await emailService.sendMail({ to: email, subject: asunto, text: texto.replace(/\*/g, ''), html }); canales.push('Email'); }
        catch (e) { console.warn('[cee-directo aviso cliente] Email:', e.message); }
    }
    return canales;
}

// ════════════════════════════════════════════════════════════════════════════
// DOCUMENTACIÓN PARA EL CEE — fachada, patios, vídeo, planos
// La MISMA gestión que el CAE (ver ceeDirectoDocsService). Lo ven el equipo Y el
// técnico asignado (son las fotos con las que trabaja); validar, rechazar y
// pedirla, solo el equipo.
// ════════════════════════════════════════════════════════════════════════════
const docsCee = require('../services/ceeDirectoDocsService');
const multerDocs = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 30 } }).array('files', 30);

async function filaConAcceso(req, res) {
    const row = await svc.cargar(req.params.id);
    if (!row) { res.status(404).json({ error: 'Expediente no encontrado' }); return null; }
    if (!puedeVer(req, row)) { res.status(403).json({ error: 'Acceso denegado' }); return null; }
    return row;
}

router.get('/:id/docs', internalOnly, async (req, res) => {
    try {
        const row = await filaConAcceso(req, res); if (!row) return;
        // El justificante de pago, solo al equipo: el técnico también abre esta ficha.
        const v = await docsCee.vista(row, { admin: true, conPago: isStaff(req) });
        // Para el botón de pedírselo al cliente.
        const contacto = svc.contactoCliente(row.cliente);
        res.json({ ...v, recipients: { cliente: contacto.tlf || contacto.email ? contacto : null, instalador: null } });
    } catch (err) {
        console.error('[cee-directos docs]', err.message);
        res.status(500).json({ error: 'No se pudo cargar la documentación.' });
    }
});

router.post('/:id/docs/:slot/validar', staffOnly, async (req, res) => {
    try {
        const row = await filaConAcceso(req, res); if (!row) return;
        await docsCee.marcar(row, req.params.slot, req.body?.name, { estado: 'validada', motivo: null, revisado_at: new Date().toISOString(), revisado_por: req.user?.email || null });
        res.json({ ok: true });
    } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// Rechazar una foto y, si se pide, decírselo al cliente con el enlace a ESE
// apartado (sin el motivo por delante, una foto rechazada no se sabe repetir).
router.post('/:id/docs/:slot/rechazar', staffOnly, async (req, res) => {
    try {
        const row = await filaConAcceso(req, res); if (!row) return;
        const motivo = String(req.body?.motivo || '').trim() || null;
        await docsCee.marcar(row, req.params.slot, req.body?.name, { estado: 'rechazada', motivo, revisado_at: new Date().toISOString(), revisado_por: req.user?.email || null });
        let avisado = null;
        if (req.body?.notifyTarget === 'cliente') {
            const contacto = svc.contactoCliente(row.cliente);
            const slotDef = docsCee.checklist().find(s => s.key === req.params.slot);
            const url = await docsCee.enlace(row, [req.params.slot]);
            const texto = `¡Hola!\n\nHemos revisado la foto de *${(slotDef?.labelCliente || slotDef?.label || 'tu documentación').toLowerCase()}* (expediente *${row.numero_expediente}*) y necesitamos que la repitas${motivo ? `: ${motivo}` : '.'}\n\nPuedes subirla aquí: ${url}\n\n¡Gracias!\n*BROKERGY · Ingeniería Energética*`;
            const canales = await enviarAlCliente(contacto, { channels: ['whatsapp', 'email'], texto, asunto: `${row.numero_expediente} — Necesitamos repetir una foto` });
            avisado = { canales };
        }
        res.json({ ok: true, avisado });
    } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.post('/:id/docs/:slot/waive', staffOnly, async (req, res) => {
    try {
        const row = await filaConAcceso(req, res); if (!row) return;
        await svc.mergeDoc(row.id, 'docs_overrides', { [req.params.slot]: { waived: !!req.body?.waived } });
        res.json({ ok: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// El buzón: soltar varias fotos y que se propongan sus apartados (mismo
// clasificador que el CAE, con el checklist de ESTE expediente).
router.post('/:id/docs/clasificar', staffOnly, multerDocs, async (req, res) => {
    try {
        const imagenes = (req.files || []).filter(f => (f.mimetype || '').startsWith('image/'));
        if (!imagenes.length) return res.status(400).json({ error: 'No se ha recibido ninguna imagen.' });
        const propuesta = await require('../services/clasificarFotosService').clasificar(
            imagenes.map(f => ({ buffer: f.buffer, mimeType: f.mimetype, nombre: f.originalname })),
            docsCee.checklist()
        );
        res.json({ propuesta });
    } catch (err) {
        res.status(err.status === 504 ? 504 : 500).json({ error: 'No se pudieron leer las fotos. Colócalas a mano.' });
    }
});

// Pedirle al cliente lo que falta, con el enlace filtrado a esos apartados.
router.post('/:id/docs/enviar-enlace', staffOnly, async (req, res) => {
    try {
        const row = await filaConAcceso(req, res); if (!row) return;
        const f = await docsCee.faltan(row);
        const pedir = Array.isArray(req.body?.slots) && req.body.slots.length ? req.body.slots : [...f.obligatorios, ...f.recomendados];
        const url = await docsCee.enlace(row, pedir.length ? pedir : null);
        const contacto = svc.contactoCliente(row.cliente);
        const lista = docsCee.lineasPeticion(pedir.length ? pedir : ['VIDEO_VIVIENDA', 'DOC_PLANOS']);
        const texto = String(req.body?.mensaje || '').trim() || [
            '¡Hola!', '',
            `📁 *Para poder hacer el certificado energético de tu vivienda* (expediente *${row.numero_expediente}*) *necesitamos* (puedes enviarlo poco a poco):`,
            ...lista.map(l => `• ${l}`),
            '', '🔗 *Puedes subir tu documentación aquí:*', url, '',
            '¡Quedamos a tu disposición para cualquier duda!', '*BROKERGY — Ingeniería Energética*'
        ].join('\n');
        const canales = await enviarAlCliente(contacto, {
            channels: Array.isArray(req.body?.channels) ? req.body.channels : ['whatsapp', 'email'],
            texto, asunto: `${row.numero_expediente} — Documentación para tu certificado energético`
        });
        if (!canales.length) return res.status(502).json({ error: 'No se pudo enviar (sin teléfono ni email del cliente, o fallo del canal).', url });
        await svc.anotarHistorial(row.id, { tipo: 'CLIENTE', texto: `DOCUMENTACIÓN PEDIDA AL CLIENTE POR ${canales.join(' Y ').toUpperCase()}`, usuario: req.user?.email || null });
        res.json({ ok: true, canales, url });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /:id/enlace-encargo?phase=  → la página del encargo del técnico ASIGNADO
// (gemela de la del CAE: el módulo CEE la pide sin saber de qué negocio es),
// con el enlace de la app si el técnico la usa.
router.get('/:id/enlace-encargo', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { enlaceEncargo } = require('../services/encargoTecnico');
        const certId = req.query.certificador_id || row.cee?.certificador_id || null;
        const app = await require('../services/certapp/crm')
            .enlaceAppPrevisto({ negocio: 'cee', id: row.id, fase: req.query.phase, certId })
            .catch((e) => { console.warn('[cee-directo enlace-encargo] app:', e.message); return null; });
        res.json({ url: enlaceEncargo({ negocio: 'cee', id: row.id, fase: req.query.phase, certId }),
                   url_app_encargo: app?.encargo || null, url_app_recordatorio: app?.recordatorio || null });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /:id/aviso-cliente-cee?phase=initial&certificador_id=  → borrador para el popup
router.get('/:id/aviso-cliente-cee', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        // Lo que contestó el cliente al aceptar la oferta (cuestionario de
        // climatización), para el mensaje del ENCARGO al certificador.
        let bloqueCertificador = '';
        try {
            const url = require('url').pathToFileURL(require('path').join(__dirname,
                '../../frontend/src/features/expedientes/logic/confirmacionCliente.js')).href;
            const { bloqueConfirmacionCertificador } = await import(url);
            bloqueCertificador = bloqueConfirmacionCertificador({
                cuestionario: row.documentacion?.cuestionario || null, cae: false });
        } catch (e) { console.warn('[cee-directo aviso-cliente-cee] cuestionario:', e.message); }
        // La PÁGINA DEL ENCARGO del técnico elegido: el popup la mete en el
        // mensaje en lugar del enlace a la app (services/encargoTecnico.js). Si
        // usa la app de certificadores, el de su app: el que pondrá el envío.
        const { enlaceEncargo } = require('../services/encargoTecnico');
        const certId = req.query.certificador_id || row.cee?.certificador_id || null;
        const app = await require('../services/certapp/crm')
            .enlaceAppPrevisto({ negocio: 'cee', id: row.id, fase: req.query.phase, certId })
            .catch((e) => { console.warn('[cee-directo aviso-cliente-cee] app:', e.message); return null; });
        res.json({ ...(await buildAvisoClienteCeeDirecto(row, req.query.phase === 'final' ? 'final' : 'inicial', req.query.certificador_id || null)),
                   bloque_certificador: bloqueCertificador,
                   enlace_encargo: app?.encargo
                       || enlaceEncargo({ negocio: 'cee', id: row.id, fase: req.query.phase, certId }),
                   enlace_en_app: !!app?.encargo });
    } catch (err) {
        console.error('[cee-directo aviso-cliente-cee]', err.message);
        res.status(500).json({ error: 'Error preparando el aviso al cliente' });
    }
});

// ─── POST /:id/notify-certificador ── Encargo y recordatorios ───────────────
router.post('/:id/notify-certificador', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const certId = req.body?.certificador_id || row.cee?.certificador_id;
        if (!certId) return res.status(400).json({ error: 'El expediente no tiene certificador asignado' });

        const { data: cert } = await supabase.from('prescriptores').select('*').eq('id_empresa', certId).maybeSingle();
        if (!cert) return res.status(404).json({ error: 'Certificador no encontrado' });

        // ⚠️ CANALES. El módulo CEE manda `sendEmail` / `sendWhatsApp` (es el
        // contrato del popup, compartido con el CAE); `channels` es la forma que
        // usan mis propias llamadas. Se admiten las dos.
        //
        // Y lo importante: si NO viene ninguna de las dos, NO se manda nada. Antes
        // esto caía en `['email']` por defecto, así que pulsar "Solo asignar"
        // —que manda `sendEmail:false`— le enviaba el encargo al técnico igual.
        const canales = Array.isArray(req.body?.channels)
            ? req.body.channels
            : [
                req.body?.sendEmail === true ? 'email' : null,
                req.body?.sendWhatsApp === true ? 'whatsapp' : null
              ].filter(Boolean);

        const soloAsignar = canales.length === 0;

        if (canales.includes('email') && !cert.email) {
            return res.status(400).json({
                error: `El certificador "${cert.razon_social || cert.acronimo || ''}" no tiene email en su ficha. Edítalo desde Prescriptores.`
            });
        }

        const faseLabel = estados.nombreFase(row, phase);
        const key = phase === 'final' ? 'cee_final' : 'cee_inicial';

        // Compartir las carpetas se hace SIEMPRE, se avise o no: el técnico las va
        // a necesitar en cuanto se le diga algo, y dejarlo para el envío significa
        // que un "solo asignar" deja el expediente asignado y sin acceso.
        //
        // NUNCA la carpeta RAÍZ: dentro está "3. PRESUPUESTO Y FACTURAS" y en Drive
        // los permisos se HEREDAN, así que compartir la raíz es enseñarle lo que le
        // cobramos al cliente. Solo la de SU fase y la de documentación.
        const compartidas = await folders.compartirConCertificador(row, phase);

        const cee = { ...(row.cee || {}), certificador_id: certId };
        const seguimiento = { ...(row.seguimiento || {}) };

        // ── REASIGNACIÓN: lo encargado, lo estaba a OTRO ──────────────────
        //
        // Si el técnico cambia y la fase iba por "encargado / en trabajo / pendiente
        // de que lo entregue", ese avance describe la situación del ANTERIOR: al
        // nuevo no se le ha dicho nada. Dejarlo como está hace que el parte diario
        // dé por encargado un trabajo del que nadie sabe nada y que la ficha diga
        // "en certificador" señalando a quien no ha recibido el encargo. Vuelve a
        // "pendiente de encargar", que es la verdad.
        //
        // Si YA hay algo entregado (PRESENTADO en adelante) no se toca: ese
        // certificado existe, lo haya emitido quien lo haya emitido.
        // El anterior lo dice QUIEN LLAMA: para cuando llega esta petición, el
        // autoguardado del módulo ya ha escrito el técnico nuevo en el expediente,
        // así que `row.cee.certificador_id` es el NUEVO y comparar contra él nunca
        // detectaría el cambio. Se cae a la fila solo para llamadas que no lo manden.
        const certAnterior = req.body?.certificador_anterior !== undefined
            ? (req.body.certificador_anterior || null)
            : (row.cee?.certificador_id || null);
        const cambiaTecnico = !!certAnterior && String(certAnterior) !== String(certId);
        const subestadoActual = row.seguimiento?.[key];
        const sinEntregarAun = estados.rankSubestado(subestadoActual) < estados.rankSubestado('PRESENTADO');

        if (cambiaTecnico && sinEntregarAun && estados.rankSubestado(subestadoActual) > estados.rankSubestado('PTE_ENVIO_CERT')) {
            seguimiento[key] = 'PTE_ENVIO_CERT';
            // Y se suelta el sello del último contacto: era con el OTRO técnico, y
            // si no, el parte diario silenciaría el aviso al nuevo durante toda la
            // ventana de reinsistencia.
            //
            // Se pone a null en vez de borrarlo: `guardar` FUNDE el seguimiento
            // (`{...prev, ...patch}`), así que quitar la clave del parche no la
            // quita del resultado — el valor viejo sobrevivía intacto.
            seguimiento[`${key}_last_contacto_at`] = null;
        }

        if (cambiaTecnico) {
            const { data: anterior } = await supabase.from('prescriptores')
                .select('razon_social, acronimo').eq('id_empresa', certAnterior).maybeSingle();
            await svc.anotarHistorial(row.id, {
                tipo: 'CERTIFICADOR',
                texto: `REASIGNADO DE ${((anterior?.razon_social || anterior?.acronimo) || 'SIN TÉCNICO').toUpperCase()}`
                    + ` A ${(cert.razon_social || cert.acronimo || '').toUpperCase()}`,
                usuario: req.user?.email || null
            });
        }

        // ─── Solo asignar: se guarda y se sale, sin mandar nada ────────────
        if (soloAsignar) {
            // El subestado NO pasa a ASIGNADO. ASIGNADO significa "encargo
            // enviado" (ver el ciclo de vida del CEE): dejarlo ahí sin haber
            // avisado a nadie haría que el parte diario diera por encargado un
            // trabajo del que el técnico no sabe nada.
            //
            // Salvo el AGENTE IA: a él no se le escribe nada —no hay a quién—, así
            // que asignárselo ES el encargo (como el certificador de la casa en el
            // CAE). Sin esto se quedaría para siempre «pendiente de encargar».
            const delAgente = require('../services/agenteIa').esAgenteIa(cert);
            if (delAgente && estados.rankSubestado(seguimiento[key]) < estados.rankSubestado('ASIGNADO')) {
                seguimiento[key] = 'ASIGNADO';
            }
            // El AGENTE IA no se GUARDA como certificador (26/10/2026): queda el de
            // la casa (Fran), que firma, y el encargo va al sello del agente.
            if (delAgente) {
                const faseSello = phase === 'final' ? 'final' : 'inicial';
                const prevSello = cee.agente_ia?.[faseSello] || {};
                cee.certificador_id = require('../utils/certificadorCasa').certificadorCasaId();
                cee.agente_ia = { ...(cee.agente_ia || {}),
                    [faseSello]: { ...prevSello,
                        estado: ['trabajando', 'terminado'].includes(prevSello.estado) ? prevSello.estado : 'encargado',
                        encargado_at: new Date().toISOString() } };
            }
            const guardadoSinAviso = await svc.guardar(row.id, { seguimiento, cee }, { seguimientoPrev: row.seguimiento });
            await svc.anotarHistorial(row.id, {
                tipo: 'CERTIFICADOR',
                texto: delAgente
                    ? `${faseLabel} ENCARGADO AL AGENTE IA: LO PREPARA CON LAS SKILLS Y AVISA AL TERMINAR`
                    : `ASIGNADO ${(cert.razon_social || cert.acronimo || '').toUpperCase()} SIN AVISAR`,
                usuario: req.user?.email || null
            });
            return res.json({
                ok: true, asignadoSinAviso: !delAgente, encargadoAgente: delAgente, enviados: [], errores: [],
                expediente: guardadoSinAviso, compartidas
            });
        }

        // Ficha con la que el técnico tiene que trabajar: a quién llamar y dónde
        // está el inmueble. Sale de la misma función que el aviso de "qué falta".
        const { data: ficha } = fichaCliente(row);

        // Token de acuse, de UN SOLO USO. Se regenera en cada encargo, así que el
        // enlace de un encargo viejo —o el del técnico al que ya se le retiró—
        // deja de valer solo, sin tener que ir a invalidarlo a ningún sitio.
        const ackToken = ack.nuevoToken(row.id, certId);
        cee.ack_token = ackToken;
        cee.ack_phase = phase;
        cee.ack_respuesta = null;
        cee.ack_respuesta_at = null;
        cee.ack_enviado_at = new Date().toISOString();
        const acuse = ack.enlacesAck(row.id, ackToken);
        // La PÁGINA DEL ENCARGO de ESTE técnico: todo en una (cliente, dirección,
        // fotos y enlaces). Ver services/encargoTecnico.js.
        const { enlaceEncargo, conEnlaceEncargo } = require('../services/encargoTecnico');
        let encargoLink = enlaceEncargo({ negocio: 'cee', id: row.id, fase: phase, certId });
        // ¿Usa la APP de certificadores? (cuenta con el MISMO email que su ficha):
        // el enlace lleva a su app, donde lo acepta o lo rechaza, y la obra se crea
        // al salir el encargo (services/certapp/crm.js). Si la app no responde, el
        // encargo sale como siempre.
        const certappCrm = require('../services/certapp/crm');
        const cuentaApp = await certappCrm.cuentaDe(cert).catch((e) => {
            console.warn('[cee-directos notify-certificador] cuenta de la app:', e.message);
            return null;
        });
        const urlApp = cuentaApp ? certappCrm.urlEncargo({ negocio: 'cee', id: row.id, fase: phase }) : null;
        if (urlApp) encargoLink = urlApp;
        // El texto del popup con UN enlace al encargo: el mismo en el WhatsApp y el EMAIL.
        const mensajeTecnico = certappCrm.textoParaTecnico((req.body?.customMessage || '').trim() || null,
            { urlApp, urlPagina: encargoLink });
        const bloqueCarpetas = compartidas.map(c => `📁 ${c.nombre}:\n${c.link}`).join('\n\n');

        const cuerpo = mensajeTecnico
            || `¡Hola ${saludoPartner(cert) || 'técnico'}!\n\n`
             + `Te encargamos el ${faseLabel} del expediente ${row.numero_expediente}.\n\n`
             + `👤 ${ficha.nombre || '(cliente sin nombre)'}${ficha.dni ? ` · ${ficha.dni}` : ''}\n`
             + `${ficha.tlf ? `📞 ${ficha.tlf}\n` : ''}`
             + `${ficha.email ? `✉️ ${ficha.email}\n` : ''}`
             + `${row.direccion ? `📍 ${row.direccion}\n` : ''}`
             + `${row.ref_catastral ? `🏠 Ref. catastral: ${row.ref_catastral}\n` : ''}`
             + `${bloqueCarpetas ? `\n${bloqueCarpetas}\n` : ''}`
             + `\n¡Gracias!\nBROKERGY · Ingeniería Energética`;

        // ── ENVÍO ─────────────────────────────────────────────────────────
        // El EMAIL va con la plantilla de marca (`sendCeeDirectoEncargoEmail`), la
        // misma que el encargo del CAE: al certificador le llegan los dos y dos
        // diseños distintos le hacen dudar de cuál es el bueno. El WhatsApp va en
        // texto plano — allí no hay HTML — con el mismo contenido.
        const enviados = [];
        const errores = [];

        if (canales.includes('email')) {
            try {
                await emailService.sendCeeDirectoEncargoEmail({
                    to: cert.email,
                    certName: cert.razon_social || cert.acronimo || 'técnico',
                    expedienteNum: row.numero_expediente,
                    clienteName: nombreCliente(row.cliente),
                    clienteData: ficha,
                    faseLabel,
                    alcanceLabel: estados.esDoble(row)
                        ? 'Dos certificados: inicial y final'
                        : 'Un solo certificado',
                    carpetas: compartidas,
                    expedienteLink: enlaceApp(row.id),
                    encargoLink,
                    acuse,
                    priority: req.body?.priority === 'urgent' ? 'urgent' : 'normal',
                    adminMessage: (req.body?.adminMessage || '').trim() || null,
                    // El texto editado en el popup SUSTITUYE al saludo y a la
                    // introducción, pero conserva ficha, carpetas y botones: es lo
                    // mismo que hace el encargo del CAE.
                    customMessage: mensajeTecnico
                });
                enviados.push('email');
            } catch (e) { errores.push(`email: ${e.message}`); }
        }

        if (canales.includes('whatsapp')) {
            try {
                // En WhatsApp los dos enlaces van etiquetados y en líneas
                // distintas: un enlace suelto que "acepta al pulsarlo" sin decir
                // cuál es cuál es una trampa.
                // Con la app, aceptar y rechazar se hacen allí: un solo enlace.
                await whatsappService.sendText(telefonoDe(cert), urlApp
                    ? certappCrm.conEnlaceApp(cuerpo, urlApp)
                    : `${conEnlaceEncargo(cuerpo, encargoLink)}\n\n✅ Me encargo:\n${acuse.aceptar}\n\n🚫 No puedo cogerlo:\n${acuse.rechazar}`);
                enviados.push('whatsapp');
            } catch (e) { errores.push(`whatsapp: ${e.message}`); }
        }

        if (!enviados.length) {
            return res.status(502).json({ error: `No se pudo enviar. ${errores.join(' · ')}` });
        }

        // El encargo mueve el subestado a ASIGNADO, pero solo si aún no había
        // pasado de ahí: un recordatorio no puede devolver a "asignado" un CEE
        // que ya está entregado y en revisión.
        if (estados.rankSubestado(row.seguimiento?.[key]) < estados.rankSubestado('ASIGNADO')) {
            seguimiento[key] = 'ASIGNADO';
        }
        // Sello del último contacto: es lo que silencia el botón del parte diario
        // durante la ventana de reinsistencia.
        seguimiento[`${key}_last_contacto_at`] = new Date().toISOString();

        const guardado = await svc.guardar(row.id, { seguimiento, cee }, { seguimientoPrev: row.seguimiento });

        // Salido el encargo, la obra en su app (nueva, o la misma si ya se le había encargado).
        let enApp = null;
        if (cuentaApp) {
            try {
                enApp = await certappCrm.encargar({ negocio: 'cee', id: row.id, fase: phase, cert, cuenta: cuentaApp });
            } catch (e) {
                console.error('[cee-directos notify-certificador] encargo en la app:', e.message);
            }
        }

        await svc.anotarHistorial(row.id, {
            tipo: 'CERTIFICADOR',
            texto: `ENCARGO/AVISO DE ${faseLabel.toUpperCase()} A ${(cert.razon_social || cert.acronimo || '').toUpperCase()} POR ${enviados.join(' Y ').toUpperCase()}`
                + (enApp ? ` · EN SU APP DE CERTIFICADORES (${enApp.obra.numero_expediente})` : ''),
            usuario: req.user?.email || null
        });

        // ── Aviso al cliente: SOLO si de verdad ha salido el encargo (el texto le
        // dice que ya se lo hemos encargado al técnico). Un fallo aquí no tumba
        // el encargo: el técnico ya lo tiene.
        let avisoCliente = null;
        if (req.body?.avisarCliente && enviados.length) {
            try {
                const rowFresco = await svc.cargar(row.id);
                const borrador = await buildAvisoClienteCeeDirecto(rowFresco, phase);
                const texto = String(req.body.clienteMessage || '').trim() || borrador.mensaje;
                const canalesCli = await enviarAlCliente(borrador, {
                    channels: Array.isArray(req.body.clienteChannels) ? req.body.clienteChannels : ['whatsapp'],
                    texto, asunto: req.body.clienteAsunto || borrador.asunto
                });
                if (canalesCli.length) {
                    const to = borrador.email || borrador.tlf || null;
                    await svc.mergeDoc(row.id, 'aviso_cliente_cee', { [borrador.fase]: { at: new Date().toISOString(), to, canales: canalesCli } });
                    await svc.anotarHistorial(row.id, {
                        tipo: 'CLIENTE',
                        texto: `AVISO AL CLIENTE DEL ENCARGO DEL ${faseLabel.toUpperCase()} POR ${canalesCli.join(' Y ').toUpperCase()}`,
                        usuario: req.user?.email || null
                    });
                }
                avisoCliente = { canales: canalesCli, nombre: borrador.nombre, to: borrador.email || borrador.tlf || null };
            } catch (e) {
                console.warn('[cee-directos aviso cliente]', e.message);
            }
        }

        res.json({ ok: true, enviados, errores, expediente: guardado, compartidas, avisoCliente,
            certapp: enApp ? { obra: enApp.obra.numero_expediente, nueva: !!enApp.nueva } : null });
    } catch (err) {
        console.error('[cee-directos notify-certificador]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/approve-cee ── Visto bueno para registrar ────────────────────
// Con la clave interna, la app de certificadores al firmar un encargo al que
// BROKERGY ya dio el visto bueno en la envolvente (certapp/vistoBueno.js), sin aviso.
router.post('/:id/approve-cee', staffOClaveInterna, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const certId = row.cee?.certificador_id;
        if (!certId) return res.status(400).json({ error: 'El expediente no tiene certificador asignado' });
        const { data: cert } = await supabase.from('prescriptores').select('*').eq('id_empresa', certId).maybeSingle();
        if (!cert) return res.status(404).json({ error: 'Certificador no encontrado' });

        const canales = canalesDe(req);
        const faseLabel = estados.nombreFase(row, phase);

        // La carpeta se hace pública AQUÍ: es el enlace por el que el técnico se
        // descarga lo que tiene que presentar.
        const { link: carpetaLink } = await uploads.ensureSectionFolder(row, phase);
        const token = uploads.uploadSignature(row.id, phase);
        const subirLink = `${APP_BASE}/subir-cee-directo/${row.id}?token=${token}&phase=${phase}`;

        const base = (req.body?.customMessage || '').trim()
            || `¡Hola ${saludoPartner(cert) || 'técnico'}!\n\n`
             + `Hemos revisado el ${faseLabel} del expediente ${row.numero_expediente}`
             + `${nombreCliente(row.cliente) ? ` (${nombreCliente(row.cliente)})` : ''} y tiene nuestro visto bueno. `
             + `Ya puedes registrarlo.\n\n¡Gracias!\nBROKERGY · Ingeniería Energética`;

        const cuerpo = `${base}\n\n`
            + `${carpetaLink ? `📁 Descargar los archivos:\n${carpetaLink}\n\n` : ''}`
            + `⬆️ Subir el CEE registrado (etiqueta + justificante):\n${subirLink}`;

        let attachments = req.body?.attachFiles === true
            ? await uploads.getSectionAttachments(row, phase)
            : undefined;

        // El borrador de presentación, igual que en el CAE: el visto bueno es el
        // momento en que el técnico puede presentar. No depende de `attachFiles`
        // (no sale de Drive) y un fallo suyo NUNCA tumba el aviso. Guardarlo en la
        // carpeta de la fase no depende de los canales, y se hace ANTES de enviar.
        const { adjunto: borradorAdjunto, borradorDrive } = await require('../services/borradorCeeService')
            .paraVistoBueno('cee_directo', row.id, phase, {
                adjuntar: req.body?.adjuntarBorrador !== false && canales.includes('email'),
                guardar: req.body?.guardarBorradorDrive === true,
            });
        if (borradorAdjunto) attachments = [...(attachments || []), borradorAdjunto];

        // Sin canales = visto bueno SIN AVISO: el certificador es el de la casa y
        // lo presenta la casa (desde el 25/10/2026, ya no Eva). Escribirse a uno
        // mismo no lo lee nadie. Mismo contrato que el CAE (`sendEmail:false`).
        const sinAviso = canales.length === 0;
        const { enviados, errores } = sinAviso ? { enviados: [], errores: [] } : await enviar({
            canales, email: cert.email, telefono: telefonoDe(cert),
            asunto: `${row.numero_expediente} — Visto bueno ${faseLabel}`,
            cuerpo, attachments
        });

        if (!sinAviso && !enviados.length) {
            return res.status(502).json({
                error: `No se pudo enviar. ${errores.join(' · ')}`
                    + (borradorDrive?.guardado ? ' (El borrador sí ha quedado guardado en Drive.)' : ''),
                borradorDrive,
            });
        }

        const key = phase === 'final' ? 'cee_final' : 'cee_inicial';
        const seguimiento = { ...(row.seguimiento || {}), [key]: 'REVISADO' };
        if (!sinAviso) seguimiento[`${key}_last_contacto_at`] = new Date().toISOString();
        const guardado = await svc.guardar(row.id, { seguimiento }, { seguimientoPrev: row.seguimiento });

        // Con el visto bueno, el borrador `_REVISAR` de la casa pasa a su nombre
        // definitivo (lo que se firma y se presenta). Nunca tumba el visto bueno.
        let canonico = null;
        try {
            canonico = await require('../services/cee/canonicoAlVistoBueno')
                .aCanonico({ negocio: 'cee', clave: row.id, fase: phase });
        } catch (e) { canonico = { ok: false, promovidos: [], archivados: [], avisos: [e.message] }; }

        // Procedimiento, paso 2: firmado y con visto bueno → toca la factura.
        if (phase === 'inicial') require('../services/ceeDirectoProceso').revisarFacturaAsync(row.id, 'visto bueno');

        const nota = (req.body?.notaAdicional || '').trim();
        await svc.anotarHistorial(row.id, {
            tipo: 'CERTIFICADOR',
            texto: sinAviso
                ? `VISTO BUENO DEL ${faseLabel.toUpperCase()} DADO (SIN AVISO AL TÉCNICO)${nota ? `. ${nota}` : ''}`
                : `VISTO BUENO DEL ${faseLabel.toUpperCase()} ENVIADO POR ${enviados.join(' Y ').toUpperCase()}`,
            usuario: req.user?.email || null
        });

        // ⚠️ La respuesta habla el contrato del CAE porque quien la lee es el
        // módulo COMPARTIDO: mira `emailSent` / `whatsAppSent` / `waReason`.
        // Devolviendo solo `enviados`, un envío correcto se anunciaba en pantalla
        // como "✉️ Email NO enviado". Medido en 2025CEE_43 el 27/08: el email
        // salió a Lanuza (consta en el log de producción) y la pantalla dijo que
        // había fallado. Se mantienen `enviados`/`errores` para mis llamadas.
        const tel = telefonoDe(cert);
        res.json({
            ok: true,
            emailSent: enviados.includes('email'),
            whatsAppSent: enviados.includes('whatsapp'),
            waReason: enviados.includes('whatsapp') ? null
                : !canales.includes('whatsapp') ? null
                : !tel ? 'sin_telefono' : 'error',
            sentTo: enviados.includes('email') ? cert.email : null,
            enviados, errores, expediente: guardado, carpetaLink, subirLink, borradorDrive, canonico
        });
    } catch (err) {
        console.error('[cee-directos approve-cee]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/notify-review ── El técnico avisa de que ya lo ha entregado ──
// La llama el CERTIFICADOR desde su propia sesión, así que es internalOnly.
router.post('/:id/notify-review', internalOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!puedeVer(req, row)) return res.status(403).json({ error: 'Acceso denegado' });

        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const key = phase === 'final' ? 'cee_final' : 'cee_inicial';
        const faseLabel = estados.nombreFase(row, phase);

        const seguimiento = { ...(row.seguimiento || {}), [key]: 'PTE_REVISION' };
        const guardado = await svc.guardar(row.id, { seguimiento }, { seguimientoPrev: row.seguimiento });

        const quien = req.user?.razon_social || req.user?.acronimo || req.user?.email || 'El técnico';
        const cuerpo = `📋 ${quien} ha entregado el ${faseLabel} del expediente ${row.numero_expediente}`
            + `${nombreCliente(row.cliente) ? ` (${nombreCliente(row.cliente)})` : ''}.\n\n`
            + `${(req.body?.techMessage || '').trim()}\n\n${enlaceApp(row.id)}`;

        // Aviso al equipo por los dos canales de siempre. Best-effort: que no
        // salga el WhatsApp no puede impedir que el subestado quede sellado.
        const adminChat = process.env.WHATSAPP_ADMIN_CHAT;
        const adminEmail = process.env.ADMIN_EMAIL;
        await enviar({
            canales: ['email', 'whatsapp'],
            email: adminEmail, telefono: adminChat,
            asunto: `${row.numero_expediente} — ${faseLabel} pendiente de revisar`,
            cuerpo
        });

        await svc.anotarHistorial(row.id, {
            tipo: 'CERTIFICADOR',
            texto: `${faseLabel.toUpperCase()} ENTREGADO POR EL TÉCNICO — PENDIENTE DE REVISIÓN`,
            usuario: req.user?.email || null
        });

        res.json({ ok: true, expediente: guardado });
    } catch (err) {
        console.error('[cee-directos notify-review]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/notify-registration ── CEE registrado ────────────────────────
router.post('/:id/notify-registration', internalOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!puedeVer(req, row)) return res.status(403).json({ error: 'Acceso denegado' });

        // ⚠️ La rejilla manda `type` (es el nombre que usa la ruta del CAE) y las
        // demás superficies mandan `phase`. Leyendo solo `phase`, una llamada
        // desde la rejilla caía siempre en 'inicial': registrar el CEE FINAL
        // marcaba como registrado el INICIAL, que es la fase equivocada.
        const phase = [req.body?.phase, req.body?.type].includes('final') ? 'final' : 'inicial';
        const key = phase === 'final' ? 'cee_final' : 'cee_inicial';
        const faseLabel = estados.nombreFase(row, phase);

        // REGLA — no se da un CEE por REGISTRADO sin el justificante.
        //
        // REGISTRADO es terminal y, en la fase final, es lo que pone el expediente
        // en FINALIZADO: a partir de ahí deja de salir en la cola de trabajo. Los
        // demás caminos que lo marcan lo hacen porque acaban de recibir el
        // justificante —la casilla REGISTRO de la rejilla y el enlace público del
        // técnico—, así que la prueba viaja con el gesto. Este popup es el único
        // sitio donde una persona lo AFIRMA sin aportar nada, y ahí es donde el
        // expediente se puede dar por cerrado sin que exista el papel.
        //
        // Solo se comprueba al ENTRAR en REGISTRADO: los ya sellados —los 17
        // importados del histórico, cuyo justificante está en la carpeta pero con
        // los nombres de la época manual— no se tocan ni se vuelven a validar.
        let justificanteId = null;
        if (row.seguimiento?.[key] !== 'REGISTRADO') {
            const enCarpeta = await uploads.scanSection(row, phase);
            if (!enCarpeta.registro) {
                return res.status(422).json({
                    error: `Falta el justificante de registro del ${faseLabel}. Súbelo a la casilla REGISTRO de la rejilla: `
                        + 'es lo que marca la fase como registrada, y sin él el expediente se daría por terminado sin la prueba.'
                });
            }
            justificanteId = enCarpeta.registro.id || null;
        }

        const seguimiento = { ...(row.seguimiento || {}), [key]: 'REGISTRADO' };
        const patch = { seguimiento };
        let fechaRegistro = req.body?.fecha_registro || null;
        // Aquí se AFIRMA que la fase está registrada sin subir nada: el justificante
        // ya estaba en la carpeta y su fecha no la ha leído nadie. Se lee ahora, o la
        // fase quedaría REGISTRADA sin fecha — que es justo el hueco que deja sin
        // devengo la facturación del certificador. Best-effort: si no se puede leer,
        // se marca igual (el papel existe, que es lo que exige la comprobación).
        if (!fechaRegistro && justificanteId && !row.documentacion?.[`fecha_registro_${key}`]) {
            try {
                const pdf = await require('../services/driveService').getFileContent(justificanteId);
                const lectura = await require('../services/registroCeeOcrService').resolverFechaRegistro(pdf);
                if (lectura.origen === 'justificante') fechaRegistro = lectura.fecha;
            } catch (e) { console.warn('[cee-directos notify-registration] fecha:', e.message); }
        }
        if (fechaRegistro) {
            const doc = { ...(row.documentacion || {}) };
            doc[`fecha_registro_${key}`] = fechaRegistro;
            patch.documentacion = doc;
        }
        const guardado = await svc.guardar(row.id, patch, { seguimientoPrev: row.seguimiento });

        await svc.anotarHistorial(row.id, {
            tipo: 'CEE',
            texto: `${faseLabel.toUpperCase()} REGISTRADO`,
            usuario: req.user?.email || null
        });

        // Al equipo, con el enlace del cliente a mano: registrado el certificado,
        // lo siguiente es cobrarlo y entregarlo.
        await enviar({
            canales: ['email', 'whatsapp'],
            email: process.env.ADMIN_EMAIL,
            telefono: process.env.WHATSAPP_ADMIN_CHAT,
            asunto: `${row.numero_expediente} — ${faseLabel} REGISTRADO`,
            cuerpo: `✅ ${faseLabel} REGISTRADO — ${row.numero_expediente}`
                + `${nombreCliente(row.cliente) ? ` (${nombreCliente(row.cliente)})` : ''}\n\n`
                + require('../services/ceeDirectoProceso').siguienteTrasRegistro(row, phase)
        });

        // Y a quien se haya marcado en el popup — antes este paso no existía y el
        // popup decía "notificaciones enviadas" habiendo avisado solo al equipo.
        // Al CLIENTE, con el texto de CEE suelto (y el recordatorio del pago si
        // aún no está cobrado); al PARTNER que trajo el encargo, una línea.
        const target = String(req.body?.target || '').toUpperCase();
        const canalesPedidos = Array.isArray(req.body?.channels) && req.body.channels.length
            ? req.body.channels.map(c => String(c).toLowerCase()) : ['whatsapp', 'email'];
        const avisos = {};
        if (target === 'CLIENTE' || target === 'AMBOS') {
            avisos.cliente = await require('../services/ceeDirectoEntrega')
                .avisarRegistrado(row.id, phase, { manual: true, channels: canalesPedidos, usuario: req.user?.email || null });
        }
        if ((target === 'PARTNER' || target === 'AMBOS') && row.prescriptor) {
            const { partnerNotifyTarget } = require('../services/notifyContacts');
            const dest = partnerNotifyTarget(row.prescriptor, 'comercial') || {};
            const texto = `¡Hola!\n\n✅ El *${faseLabel}* de *${nombreCliente(row.cliente) || row.nombre}* (expediente *${row.numero_expediente}*) ya está registrado en Industria.\n\n¡Gracias!\n*BROKERGY · Ingeniería Energética*`;
            avisos.partner = await enviar({
                canales: canalesPedidos, email: dest.email || null, telefono: dest.tlf || null,
                asunto: `${row.numero_expediente} — ${faseLabel} registrado`, cuerpo: texto
            }).catch(e => ({ error: e.message }));
        }

        res.json({ ok: true, expediente: guardado, avisos });
    } catch (err) {
        console.error('[cee-directos notify-registration]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ════════════════════════════════════════════════════════════════════════════
// DOCUMENTOS
// ════════════════════════════════════════════════════════════════════════════

// ─── GET /:id/borrador-cee ──────────────────────────────────────────────────
// Gemela de la del CAE (misma regla: el módulo CEE es el MISMO componente). Un
// CEE directo también se inscribe en el Registro, y con el mismo formulario.
router.get('/:id/borrador-cee', staffOnly, async (req, res) => {
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const fase = req.query.fase === 'final' ? 'final' : 'inicial';
        const out = await borradorCeeService.componer('cee_directo', req.params.id, fase);
        res.json(out);
    } catch (err) {
        console.error('[borrador-cee]', err.message);
        res.status(err.status || 500).json({ error: err.status === 404 ? err.message : 'Error componiendo el borrador' });
    }
});

// ─── POST /:id/borrador-cee/drive ───────────────────────────────────────────
// Gemela de la del CAE: el borrador en PDF a la carpeta de su fase (`1. CEE`, o
// `1. CEE INICIAL` / `2. CEE FINAL` en un encargo doble), sustituyendo el anterior.
router.post('/:id/borrador-cee/drive', staffOnly, async (req, res) => {
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const fase = (req.body?.fase || req.query.fase) === 'final' ? 'final' : 'inicial';
        const out = await borradorCeeService.guardarEnDrive('cee_directo', req.params.id, fase);
        res.status(out.guardado ? 200 : 409).json(out);
    } catch (err) {
        console.error('[borrador-cee/drive]', err.message);
        res.status(err.status || 500).json({ error: err.status === 404 ? err.message : 'No se pudo guardar el borrador en Drive' });
    }
});

// ─── /:id/guia-irpf… ────────────────────────────────────────────────────────
// Gemela de la del CAE: la guía de la deducción del IRPF y el envío de los
// certificados + la guía. Un CEE directo es, muchas veces, justo para esto.
require('./guiaIrpfRutas').montarGuiaIrpf(router, 'cee_directo', { staffOnly });
require('./presentacionCeeRutas').montarPresentacionCee(router, 'cee_directo', { staffOnly });

// ─── GET /:id/borrador-cee/fichero ──────────────────────────────────────────
// Gemela de la del CAE. Ver allí el porqué de pedir por CLAVE de documento.
router.get('/:id/borrador-cee/fichero', staffOnly, async (req, res) => {
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const fase = req.query.fase === 'final' ? 'final' : 'inicial';
        const { buffer, filename, mimeType } =
            await borradorCeeService.fichero('cee_directo', req.params.id, fase, req.query.doc);
        res.setHeader('Content-Type', mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition',
            `attachment; filename="${filename.replace(/[^\x20-\x7E]/g, '_')}"; `
            + `filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.send(buffer);
    } catch (err) {
        console.error('[borrador-cee/fichero]', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Error descargando el fichero' });
    }
});

// ─── POST /:id/cee/fecha-registro/leer ──────────────────────────────────────
// Gemela de la del CAE: el módulo CEE es el MISMO componente y llama a
// `${apiBase}/${id}/cee/fecha-registro/leer` sin saber en qué negocio está. Un
// endpoint declarado solo en una de las dos rutas deja el botón muerto en la otra.
//
// Relee el justificante que ya está en Drive y dice qué fecha pone. Por defecto
// solo PROPONE; con `aplicar: true` la escribe.
router.post('/:id/cee/fecha-registro/leer', staffOnly, async (req, res) => {
    try {
        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const aplicar = req.body?.aplicar === true;
        const fechaKey = phase === 'final' ? 'fecha_registro_cee_final' : 'fecha_registro_cee_inicial';

        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        let link = row.cee?.cee_files?.[phase]?.registro || null;
        let fileId = null;
        if (!link) {
            const enCarpeta = await uploads.scanSection(row, phase);
            fileId = enCarpeta?.registro?.id || null;
            link = enCarpeta?.registro?.link || null;
        }
        if (!fileId) {
            const m = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(String(link || ''))
                || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(String(link || ''));
            fileId = m ? m[1] : null;
        }
        if (!fileId) return res.status(400).json({ error: 'No hay justificante de registro en Drive para esa fase.' });

        const driveService = require('../services/driveService');
        let pdf;
        try { pdf = await driveService.getFileContent(fileId); }
        catch (e) { return res.status(400).json({ error: 'No se pudo descargar el justificante de Drive: ' + e.message }); }
        if (!pdf?.length) return res.status(400).json({ error: 'No se pudo descargar el justificante de Drive.' });

        const { resolverFechaRegistro } = require('../services/registroCeeOcrService');
        const lectura = await resolverFechaRegistro(pdf);
        const actual = row.documentacion?.[fechaKey] || null;

        if (lectura.origen !== 'justificante') {
            return res.json({ ok: false, phase, actual, leida: null, aviso: lectura.aviso, frase: lectura.frase, aplicada: false });
        }

        let aplicada = false;
        if (aplicar && lectura.fecha !== actual) {
            await svc.guardar(row.id, {
                documentacion: { ...(row.documentacion || {}), [fechaKey]: lectura.fecha }
            }, { seguimientoPrev: row.seguimiento });
            await svc.anotarHistorial(row.id, {
                tipo: 'CEE',
                texto: `FECHA DE REGISTRO DEL ${phase === 'final' ? 'CEE FINAL' : 'CEE'} CORREGIDA A ${lectura.fecha}`
                    + `${actual ? ` (ANTES ${actual})` : ''} LEYÉNDOLA DEL JUSTIFICANTE`,
                usuario: req.user?.email || null
            });
            aplicada = true;
        }

        res.json({
            ok: true, phase, actual,
            leida: lectura.fecha,
            coincide: actual === lectura.fecha,
            numero_registro: lectura.numero_registro,
            frase: lectura.frase,
            aplicada,
        });
    } catch (err) {
        console.error('[cee-directos fecha-registro/leer]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/documents/upload ─────────────────────────────────────────────
//
// REGLA — la carpeta de destino la decide el SERVIDOR, no el navegador.
//
// `CeeDocumentsGrid` es un componente COMPARTIDO con el CAE y escribía la ruta a
// mano: `["1. CEE", "CEE FINAL"]`, que es la estructura del CAE. Aquí la sección
// cuelga directamente de la raíz (`2. CEE FINAL`), así que el .cex de 2025CEE_43
// acabó en una `1. CEE/CEE FINAL` que la subida creó al vuelo — un sitio donde
// `scanSection` no mira y que no se comparte con nadie.
//
// Se resuelve con `uploads.uploadFile`, el MISMO camino que usa el enlace público
// del técnico: carpeta de la fase según el alcance, renombrado canónico y
// versionado a OLD. Así las dos superficies no pueden divergir.
//
// La fase y el slot se DEDUCEN si no vienen: un navegador con la versión anterior
// cargada sigue mandando la ruta del CAE, y el nombre canónico que ya aplica
// (`… – CEE FINAL.cex`) basta para saber a qué sección y a qué slot iba.
router.post('/:id/documents/upload', internalOnly, async (req, res) => {
    try {
        const { base64, fileName, mimeType, subfolders = [], section, slotId, originalName } = req.body || {};
        if (!base64 || !String(base64).trim() || !fileName) {
            return res.status(400).json({ error: 'base64 y fileName son obligatorios' });
        }
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!puedeVer(req, row)) return res.status(403).json({ error: 'Acceso denegado' });
        if (!row.drive_folder_id) {
            return res.status(400).json({ error: 'El expediente todavía no tiene carpeta de Drive' });
        }

        const rutaCae = subfolders.map(s => String(s).toUpperCase()).join('/');
        const fase = section
            || (rutaCae.includes('CEE FINAL') ? 'final'
                : rutaCae.includes('CEE INICIAL') || rutaCae.includes('1. CEE') ? 'inicial'
                : null);

        if (fase) {
            const slot = uploads.CEE_SLOTS.find(s => s.id === slotId)?.id || uploads.matchSlot(fileName);
            const buffer = Buffer.from(base64, 'base64');
            try {
                const subido = await uploads.uploadFile(
                    row, fase, slot, buffer, mimeType,
                    // Sin slot reconocible es el cajón "OTROS": conserva su nombre.
                    // El original si el navegador lo manda; si no, se le quita al
                    // renombrado el prefijo del expediente para no doblarlo.
                    slot ? {} : { nombreLibre: originalName || fileName.replace(/^\S+\s+–\s+/, '') }
                );
                // El justificante de registro trae impresa su fecha: se lee y se
                // devuelve para que la rejilla selle ÉSA y no el día de la subida.
                const { fechaRegistroDeSubida } = require('../services/registroCeeOcrService');
                const lectura = await fechaRegistroDeSubida({ slotId: slot, fileName, buffer });
                // El PDF firmado del inicial tras el visto bueno completa el paso 2
                // del procedimiento: toca la factura.
                if (slot === 'pdf' && uploads.normalizePhase(fase) === 'inicial') {
                    require('../services/ceeDirectoProceso').revisarFacturaAsync(row.id, 'PDF firmado subido');
                }
                return res.json({
                    drive_link: subido.link, drive_id: subido.id, fileName: subido.fileName,
                    ...(lectura ? {
                        fecha_registro: lectura.fecha,
                        fecha_registro_origen: lectura.origen,
                        fecha_registro_aviso: lectura.aviso,
                        fecha_registro_frase: lectura.frase,
                    } : {}),
                });
            } catch (e) {
                return res.status(502).json({ error: `Error al subir el archivo a Drive: ${e.message}` });
            }
        }

        // Escape para cualquier destino que NO sea una sección de CEE (hoy no lo
        // usa nadie; la rejilla siempre sube a una fase).
        let currentFolderId = row.drive_folder_id;
        for (const sub of subfolders) {
            currentFolderId = await driveService.getOrCreateSubfolder(currentFolderId, sub);
        }

        // Versionado: lo que ya había con ese nombre se ARCHIVA en OLD, no se
        // pierde. Es el mismo criterio que en el CAE — un certificado sustituido
        // sigue siendo la prueba de lo que se entregó ese día.
        const existingId = await driveService.findFileByName(currentFolderId, fileName);
        if (existingId) await driveService.archiveExistingToOld(currentFolderId, existingId, fileName);

        let saved;
        try {
            saved = await driveService.saveFileToFolder(
                currentFolderId, fileName, mimeType || 'application/octet-stream',
                Buffer.from(base64, 'base64'), { throwOnError: true }
            );
        } catch (e) {
            return res.status(502).json({ error: `Error al subir el archivo a Drive: ${e.message}` });
        }
        if (!saved) return res.status(500).json({ error: 'Error al subir el archivo a Drive' });

        // Los ficheros se marcan "cualquiera con el enlace" para que la
        // previsualización del navegador funcione sin estar logueado en la cuenta
        // de Brokergy. En presupuestos y facturas NO: ahí hay importes.
        if (folders.puedeHacersePublico(subfolders)) {
            try { await driveService.setFolderPublic(saved.id, 'reader'); } catch { /* noop */ }
        }
        res.json({ drive_link: saved.link, drive_id: saved.id });
    } catch (err) {
        console.error('[cee-directos upload]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/documents/scan-cee ────────────────────────────────────────────
// Reconciliación con Drive: si un fichero está en la carpeta, tiene que verse
// (regla 20). El .xml y el .cex se informan APARTE y no encienden su casilla:
// encenderla dice "hecho", y con esos dos no basta con que el fichero exista —
// pasar por la casilla es lo que parsea las demandas y mueve el subestado.
router.get('/:id/documents/scan-cee', internalOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!puedeVer(req, row)) return res.status(403).json({ error: 'Acceso denegado' });
        if (!row.drive_folder_id) return res.json({ inicial: {}, final: {} });

        const seccion = async (phase) => {
            const out = { xml: null, pdf: null, cex: null, registro: null, etiqueta: null, otros: [], sinVincular: {} };
            const encontrados = await uploads.scanSection(row, phase);
            for (const [slot, f] of Object.entries(encontrados)) {
                if (slot === 'xml' || slot === 'cex') out.sinVincular[slot] = f.link;
                else if (!out[slot]) out[slot] = f.link;
            }
            return out;
        };

        // Las dos fases en paralelo: son dos cadenas independientes contra Drive
        // y en serie duplicaban la espera del usuario delante de una tabla vacía.
        const [inicial, final] = await Promise.all([
            seccion('inicial'),
            estados.esDoble(row) ? seccion('final') : Promise.resolve({ xml: null, pdf: null, cex: null, registro: null, etiqueta: null, otros: [], sinVincular: {} })
        ]);

        res.json({ inicial, final });
    } catch (err) {
        console.error('[cee-directos scan-cee]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── DELETE /:id/documents/file ─────────────────────────────────────────────
router.delete('/:id/documents/file', staffOnly, async (req, res) => {
    try {
        const driveId = req.query.driveId || req.body?.driveId;
        if (!driveId) return res.status(400).json({ error: 'Falta driveId' });
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        await driveService.deleteFile(driveId);
        res.json({ ok: true });
    } catch (err) {
        console.error('[cee-directos delete file]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/documents/make-public ────────────────────────────────────────
router.post('/:id/documents/make-public', internalOnly, async (req, res) => {
    try {
        const { driveId } = req.body || {};
        if (!driveId) return res.status(400).json({ error: 'Falta driveId' });
        await driveService.setFolderPublic(driveId, 'reader');
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/documentos/validar-cee ───────────────────────────────────────
// Marca un fichero del CEE como revisado. El sello va por la RPC de MERGE, no
// por un read-modify-write de `documentacion`: validar dos casillas seguidas es
// justo el caso en el que el segundo guardado se lleva por delante al primero.
router.post('/:id/documentos/validar-cee', staffOnly, async (req, res) => {
    try {
        const field = String(req.body?.field || '').trim();
        if (!field) return res.status(400).json({ error: 'Falta el campo a validar' });
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        await svc.mergeDoc(row.id, 'docs_validados', { [field]: new Date().toISOString() });
        res.json({ ok: true, field });
    } catch (err) {
        console.error('[cee-directos validar-cee]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/documents/repair-cee-links ───────────────────────────────────
// Reconstruye los enlaces del CEE releyendo la carpeta. Drive es la fuente de
// verdad (regla 20): si un enlace guardado da 404 pero el fichero sigue ahí, el
// que está mal es el enlace.
router.post('/:id/documents/repair-cee-links', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!row.drive_folder_id) return res.json({ repaired: {} });

        const fases = estados.esDoble(row) ? ['inicial', 'final'] : ['inicial'];
        const encontrados = await Promise.all(fases.map(f => uploads.scanSection(row, f)));

        const repaired = {};
        const ceeFiles = { ...(row.cee?.cee_files || {}) };
        fases.forEach((fase, i) => {
            const slots = encontrados[i];
            repaired[fase] = Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, v.link]));
            ceeFiles[fase] = { ...(ceeFiles[fase] || {}), ...repaired[fase] };
        });

        await svc.guardar(row.id, { cee: { ...(row.cee || {}), cee_files: ceeFiles } },
            { seguimientoPrev: row.seguimiento });
        res.json({ repaired });
    } catch (err) {
        console.error('[cee-directos repair-links]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/resend-cee-notifications ─────────────────────────────────────
// Entrega del certificado al cliente.
//
// ⚠️ EL CANDADO DE COBRO SE COMPRUEBA AQUÍ, no solo en la pantalla del cliente.
// Este es el otro camino por el que el certificado puede salir de la app, y un
// candado que solo vive en el portal no es un candado: basta con pulsar "enviar"
// desde el panel para saltárselo sin querer. Sin cobrar, lo que sale es el aviso
// de «registrado» SIN ningún fichero (ver más abajo).
router.post('/:id/resend-cee-notifications', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const faseLabel = estados.nombreFase(row, phase);
        const preview = req.body?.preview === true;

        const key = phase === 'final' ? 'cee_final' : 'cee_inicial';
        if (!preview && row.seguimiento?.[key] !== 'REGISTRADO') {
            return res.status(400).json({ error: `El ${faseLabel} todavía no está registrado.` });
        }

        // Es la MISMA entrega que la del panel y la automática (ceeDirectoEntrega):
        // el destinatario es la PERSONA DE CONTACTO si el cliente la tiene —antes
        // esta ruta saludaba y escribía al titular (2026CEE_55)— y van el PDF
        // firmado, el justificante de registro, la etiqueta y, si procede, la guía
        // de la Renta. Por WhatsApp también: el certificado es lo que ha comprado.
        // El texto editado en la preview viaja en `overrides.CLIENTE`.
        const textoEditado = String(req.body?.overrides?.CLIENTE || req.body?.customMessage || '').trim();

        // SIN COBRAR se envía igual, pero SIN los certificados (2026-10-12): es el
        // aviso de «registrado» (`avisarRegistrado`, sin factura). En el INICIAL de
        // un encargo DOBLE el texto le pide que avise cuando la instalación esté
        // hecha y facturada: la factura va con el final. El candado no se mueve —
        // los ficheros salen solos al marcar cobrado—.
        if (preview) {
            const st = await entrega.estado(row, phase);
            return res.json({
                ok: true,
                preview: {
                    CLIENTE: textoEditado || (row.cobrado
                        ? await entrega.mensajeEntrega(row, phase, st)
                        : await entrega.textoSinCobrar(row, phase))
                },
                cobrado: row.cobrado,
                sinCertificado: !row.cobrado,
                destinatario: st.destinatario
            });
        }

        const aQuien = svc.contactoCliente(row.cliente).nombre || nombreCliente(row.cliente) || 'Cliente';

        if (!row.cobrado) {
            const r = await entrega.avisarRegistrado(row.id, phase, {
                manual: true, channels: canalesDe(req), usuario: req.user?.email || null,
                mensaje: textoEditado || await entrega.textoSinCobrar(row, phase)
            });
            if (!r.enviado) {
                return res.status(r.motivo === 'SIN_CONTACTO' ? 422 : 502).json({
                    ...r,
                    error: r.motivo === 'SIN_CONTACTO' ? 'El cliente no tiene ni email ni teléfono en su ficha.'
                        : (r.errores?.length ? r.errores.join(' · ') : 'No se pudo enviar el aviso.')
                });
            }
            return res.json({
                ok: true, sinCertificado: true,
                channels: {
                    email: r.canales.includes('email') ? [aQuien] : [],
                    whatsapp: r.canales.includes('whatsapp') ? [aQuien] : []
                },
                enviados: r.canales, errores: r.errores || []
            });
        }

        const r = await entrega.entregar(row.id, phase, {
            manual: true, reenviar: true, mensaje: textoEditado || null,
            channels: canalesDe(req), usuario: req.user?.email || null
        });
        if (!r.enviado) {
            return res.status(r.motivo === 'FALTAN_REQUISITOS' ? 422 : 502)
                .json({ error: r.faltan?.join(' · ') || `No se pudo enviar. ${(r.errores || []).join(' · ')}`, ...r });
        }

        // La rejilla enseña el resultado leyendo `channels.email` / `channels.whatsapp`
        // (nombres de los destinatarios).
        res.json({
            ok: true,
            channels: {
                email: r.canales.includes('email') ? [r.destinatario?.nombre || aQuien] : [],
                whatsapp: r.canales.includes('whatsapp') ? [r.destinatario?.nombre || aQuien] : []
            },
            enviados: r.canales, errores: r.errores || []
        });
    } catch (err) {
        console.error('[cee-directos resend]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/incidencias ──────────────────────────────────────────────────
// Existe porque el módulo CEE levanta una incidencia sola cuando la demanda del
// CEE final no cuadra con la del inicial. Sin esta ruta, ese aviso se perdía en
// un `console.warn` y solo se enteraba quien estuviera delante en ese momento.
router.post('/:id/incidencias', staffOnly, async (req, res) => {
    try {
        const texto = String(req.body?.texto || '').trim();
        if (!texto) return res.status(400).json({ error: 'Falta el texto de la incidencia' });
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        const doc = row.documentacion || {};
        const incidencias = Array.isArray(doc.incidencias) ? [...doc.incidencias] : [];
        incidencias.push({
            id: `${Date.now()}`,
            texto,
            severidad: req.body?.severidad === 'GRAVE' ? 'GRAVE' : 'LEVE',
            procedencia: req.body?.procedencia || 'MANUAL',
            estado: 'ABIERTA',
            fecha: new Date().toISOString(),
            usuario: req.user?.email || null
        });
        const { error } = await supabase.from(svc.TABLA)
            .update({ documentacion: { ...doc, incidencias }, updated_at: new Date().toISOString() })
            .eq('id', row.id);
        if (error) throw new Error(error.message);
        res.status(201).json({ ok: true, incidencias });
    } catch (err) {
        console.error('[cee-directos incidencias]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/certificadores-sugeridos ──────────────────────────────────────
// A quién proponer cuando un técnico dice que no puede. Excluye a los que ya
// rechazaron ESTE expediente y ordena por quién tiene menos trabajo abierto.
router.get('/:id/certificadores-sugeridos', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        res.json({
            sugeridos: await ack.sugerirCertificadores(row),
            rechazos: row.cee?.rechazos || []
        });
    } catch (err) {
        console.error('[cee-directos sugeridos]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/trazabilidad ── Qué ha pasado con este encargo ────────────────
// Enviado, aceptado, rechazado y cuándo. Sale de los sellos que ya se escriben
// (`cee.ack_*`, `seguimiento.*_ts`) y del historial: no hay una tabla aparte que
// pueda desincronizarse de lo que de verdad ocurrió.
router.get('/:id/trazabilidad', internalOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!puedeVer(req, row)) return res.status(403).json({ error: 'Acceso denegado' });

        const cee = row.cee || {};
        const seg = row.seguimiento || {};
        const hitos = [];

        const push = (fecha, tipo, texto) => { if (fecha) hitos.push({ fecha, tipo, texto }); };

        push(cee.ack_enviado_at, 'enviado', `Encargo enviado a ${row.certificador?.razon_social || row.certificador?.acronimo || 'el técnico'}`);
        push(cee.ack_aceptado_at, 'aceptado', 'El técnico aceptó el encargo');
        for (const r of (cee.rechazos || [])) {
            push(r.fecha, 'rechazado', `${r.nombre || 'El técnico'} no pudo cogerlo${r.motivo ? ` — ${r.motivo}` : ''}`);
        }
        for (const [k, etiqueta] of [['cee_inicial', 'CEE inicial'], ['cee_final', 'CEE final']]) {
            const ts = seg[`${k}_ts`] || {};
            for (const [sub, fecha] of Object.entries(ts)) {
                push(fecha, 'estado', `${etiqueta}: ${sub.replace(/_/g, ' ').toLowerCase()}`);
            }
        }
        push(seg.cee_inicial_last_contacto_at, 'contacto', 'Último contacto con el técnico (CEE inicial)');
        push(seg.cee_final_last_contacto_at, 'contacto', 'Último contacto con el técnico (CEE final)');

        hitos.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

        // El técnico ve SU proceso, no la trastienda: las entradas de COBRO dicen
        // cuándo se cobró y las de CLIENTE, qué se le entregó. Nada de eso es
        // asunto suyo, y el panel de trazabilidad se lo estaba enseñando entero.
        const historialVisible = (row.documentacion?.historial || [])
            .filter(h => isStaff(req) || ['CERTIFICADOR', 'CEE'].includes(String(h.tipo || '').toUpperCase()));

        res.json({
            hitos,
            historial: historialVisible.slice().reverse(),
            esperandoAcuse: !!cee.ack_token,
            respuesta: cee.ack_respuesta || null,
            rechazos: cee.rechazos || []
        });
    } catch (err) {
        console.error('[cee-directos trazabilidad]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/carpeta/preparar ── Dejar la carpeta lista ───────────────────
// Crea lo que falte: la carpeta del expediente si no la hay, y las subcarpetas
// que le tocan según el alcance. Es explícito y no automático al abrir la ficha
// porque los 55 importados vienen del Drive de siempre con estructuras
// irregulares, y crear carpetas en las 55 solo por mirarlas llenaría el Drive de
// carpetas vacías que nadie ha pedido.
router.post('/:id/carpeta/preparar', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        let folderId = row.drive_folder_id;
        let link = row.drive_folder_link;

        if (!folderId) {
            const creada = await folders.crearCarpeta(row.numero_expediente, row.nombre, row.alcance);
            if (!creada?.id) return res.status(502).json({ error: 'No se pudo crear la carpeta en Drive' });
            folderId = creada.id;
            link = creada.link;
            await supabase.from(svc.TABLA)
                .update({ drive_folder_id: folderId, drive_folder_link: link, updated_at: new Date().toISOString() })
                .eq('id', row.id);
        }

        const subcarpetas = await folders.asegurarSubcarpetas(folderId, row.alcance);
        res.json({ ok: true, drive_folder_id: folderId, drive_folder_link: link, subcarpetas: Object.keys(subcarpetas) });
    } catch (err) {
        console.error('[cee-directos preparar carpeta]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/entrega ── ¿Se le puede entregar ya? ──────────────────────────
// Misma función que usa el automático (`ceeDirectoEntrega.estado`), para que la
// pantalla no pueda decir que está listo mientras el backend dice que no.
router.get('/:id/entrega', staffOnly, async (req, res) => {
    try {
        const phase = req.query.phase === 'final' ? 'final' : 'inicial';
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const st = await entrega.estado(row, phase);
        res.json({
            ...st,
            phase,
            mensaje: await entrega.mensajeEntrega(row, phase, st),
            // Que el automático esté apagado es un dato de la pantalla: si no, en
            // local uno marca cobrado, no pasa nada y piensa que está roto.
            autoActivado: entrega.autoActivado()
        });
    } catch (err) {
        console.error('[cee-directos entrega GET]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/entrega ── Entregar ahora (manual) ───────────────────────────
// Salta el interruptor del automático (aquí hay una persona decidiendo), pero
// NO las condiciones: sin cobro, sin registro o sin los dos PDF no sale nada.
// La única que se puede saltar es el COBRO (`sinCobro`), y solo un ADMIN: es el
// atajo «Entregar sin esperar al pago» del procedimiento.
router.post('/:id/entrega', staffOnly, async (req, res) => {
    try {
        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const sinCobro = req.body?.sinCobro === true;
        if (sinCobro && !isAdmin(req)) return res.status(403).json({ error: 'Entregar sin cobrar es cosa de un administrador.' });
        const r = await entrega.entregar(req.params.id, phase, {
            manual: true,
            sinCobro,
            reenviar: req.body?.reenviar === true,
            mensaje: req.body?.mensaje,
            usuario: req.user?.email || null
        });
        if (!r.enviado) {
            const codigo = r.motivo === 'NO_EXISTE' ? 404 : r.motivo === 'YA_ENTREGADO' ? 409 : 422;
            return res.status(codigo).json(r);
        }
        res.json(r);
    } catch (err) {
        console.error('[cee-directos entrega POST]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/entrega-todo ── Los dos certificados de un DOBLE, en un mensaje ─
// El borrador del popup «Entregar todo»: qué falta, a quién, los cinco adjuntos
// en orden (CEE inicial, su etiqueta, CEE final, su etiqueta, guía) y el texto.
router.get('/:id/entrega-todo', staffOnly, async (req, res) => {
    try {
        const b = await entrega.borradorTodo(req.params.id);
        if (!b) return res.status(404).json({ error: 'Expediente no encontrado' });
        res.json(b);
    } catch (err) {
        console.error('[cee-directos entrega-todo GET]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /:id/entrega-todo ── Mandarlo todo junto ──────────────────────────
// Mismas condiciones que la entrega por fase; el cobro solo se lo salta un ADMIN.
router.post('/:id/entrega-todo', staffOnly, async (req, res) => {
    try {
        const sinCobro = req.body?.sinCobro === true;
        if (sinCobro && !isAdmin(req)) return res.status(403).json({ error: 'Entregar sin cobrar es cosa de un administrador.' });
        const r = await entrega.entregarTodo(req.params.id, {
            sinCobro,
            reenviar: req.body?.reenviar === true,
            mensaje: req.body?.mensaje,
            channels: req.body?.channels,
            usuario: req.user?.email || null
        });
        if (!r.enviado) {
            const codigo = r.motivo === 'NO_EXISTE' ? 404 : r.motivo === 'YA_ENTREGADO' ? 409 : 422;
            return res.status(codigo).json(r);
        }
        res.json(r);
    } catch (err) {
        console.error('[cee-directos entrega-todo POST]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/proceso ── El procedimiento del encargo, paso a paso ─────────
// Lo pinta el panel de la ficha (ProcesoCee): qué está hecho, qué toca y de
// quién es la pelota. Con el justificante de pago a mano para confirmar el
// cobro. Importes y enlaces de pago, solo ADMIN (regla 102).
router.get('/:id/proceso', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const proceso = require('../services/ceeDirectoProceso');
        const out = await proceso.pasos(row);
        if (isAdmin(req)) {
            // El justificante que ha subido, para mirarlo antes de confirmar el cobro.
            if (!row.cobrado && proceso.facturas(row).length) {
                try {
                    const v = await docsCee.vista(row, { need: docsCee.JUSTIFICANTE_PAGO, conPago: true });
                    out.justificantes = (v.slots[0]?.items || []).map(i => ({ name: i.name, link: i.link, at: i.at || null }));
                } catch (e) { out.justificantes = []; console.warn('[cee-directos proceso] justificantes:', e.message); }
            }
            out.enlaces = {
                pago: proceso.facturas(row).length ? await proceso.enlacePago(row) : null,
                facturaInstalacion: estados.esDoble(row) ? await proceso.enlaceFacturaInstalacion(row) : null,
            };
        } else {
            if (out.factura) delete out.factura.total;
            for (const p of out.pasos) if (p.clave === 'factura') p.detalle = p.estado === 'hecho' ? 'Enviada' : p.detalle.replace(/ · [^·]*€/, '');
        }
        res.json(out);
    } catch (err) {
        console.error('[cee-directos proceso]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── /:id/aviso-registrado ── «Ya está registrado» al cliente, con o sin factura ─
// Lo pregunta la app: al subirse el registro te llega un aviso con el enlace a
// este popup (`?cee=<id>&avisar=<fase>`). La factura —importes— es solo de ADMIN.
router.get('/:id/aviso-registrado', staffOnly, async (req, res) => {
    try {
        const b = await entrega.borradorAviso(req.params.id, req.query.phase);
        if (!b) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!isAdmin(req)) { b.factura = null; b.textos.conFactura = null; }
        res.json(b);
    } catch (err) {
        console.error('[cee-directos aviso-registrado GET]', err.message);
        res.status(500).json({ error: err.message });
    }
});

router.post('/:id/aviso-registrado', staffOnly, async (req, res) => {
    try {
        const conFactura = req.body?.factura === true;
        if (conFactura && !isAdmin(req)) return res.status(403).json({ error: 'Emitir o enviar la factura es cosa de un administrador.' });
        const channels = Array.isArray(req.body?.channels) && req.body.channels.length
            ? req.body.channels.map(c => String(c).toLowerCase()) : ['whatsapp', 'email'];
        const r = await entrega.avisarRegistrado(req.params.id, req.body?.phase, {
            manual: true, channels, factura: conFactura,
            mensaje: req.body?.mensaje || null, usuario: req.user?.email || null
        });
        if (!r.enviado) {
            const txt = r.motivo === 'SIN_CONTACTO' ? 'El contacto del cliente no tiene ni teléfono ni email.'
                : r.motivo === 'NO_EXISTE' ? 'Expediente no encontrado'
                : `No ha salido por ningún canal.${r.factura ? ` La factura ${r.factura.numero} ha quedado emitida: se puede enviar desde «Generar factura».` : ''}`;
            return res.status(r.motivo === 'NO_EXISTE' ? 404 : 422).json({ ...r, error: txt });
        }
        res.json(r);
    } catch (err) {
        console.error('[cee-directos aviso-registrado POST]', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

// ─── GET /:id/drive-link ────────────────────────────────────────────────────
// Gemelo de /api/expedientes/:id/drive-link: el enlace a la carpeta RAÍZ del
// encargo, para el botón "Drive" del listado de clientes sin cargar la ficha
// entera. Solo staff: la raíz lleva "3. PRESUPUESTO Y FACTURAS" y al
// certificador no se le enlaza nunca (ver "Qué ve el certificador").
router.get('/:id/drive-link', staffOnly, async (req, res) => {
    try {
        const { data: row, error } = await supabase.from('cee_directos')
            .select('id, drive_folder_link').eq('id', req.params.id).maybeSingle();
        if (error) throw error;
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!row.drive_folder_link) return res.status(404).json({ error: 'El CEE no tiene carpeta de Drive' });
        res.json({ drive_folder_link: row.drive_folder_link });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /:id/local-path ────────────────────────────────────────────────────
// Ruta LOCAL de Windows (espejo de Drive Desktop) para el botón "Carpeta Local".
router.get('/:id/local-path', staffOnly, async (req, res) => {
    try {
        const row = await svc.cargar(req.params.id, { conRelaciones: false });
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!row.drive_folder_id) return res.status(404).json({ error: 'El expediente no tiene carpeta de Drive' });

        const rawSegments = await driveService.getFolderPathSegments(row.drive_folder_id);
        if (!rawSegments.length) return res.status(502).json({ error: 'No se pudo resolver la ruta en Drive' });
        const segments = rawSegments.map(driveService.sanitizeWindowsSegment);
        const base = (process.env.LOCAL_DRIVE_BASE || 'C:\\Users\\Usuario\\Mi unidad').replace(/[\\/]+$/, '');
        res.json({ path: [base, ...segments].join('\\'), folderName: segments[segments.length - 1], segments });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
