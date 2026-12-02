const express = require('express');
const router = express.Router();
const supabase = require('../services/supabaseClient');
const { enforceAuth, adminOnly, staffOnly, isStaff, isAdmin } = require('../middleware/auth');
const { stripDatosCalculoMargin } = require('../utils/financialScrub');
const { normalizeData, normalizeCliente } = require('../utils/normalization');
const { cargarRelaciones } = require('../services/clientesRelaciones');
const { PARTNER_CONTACT_FIELDS, contactoClienteDesdePartner } = require('../services/notifyContacts');
const { desvioDelPartner } = require('../services/avisosAlPartner');

const esSi = v => v === true || v === 'true';

/**
 * Los campos de la REPRESENTACIÓN del titular que vengan en el body
 * (frontend/.../logic/representacion.js): solo los presentes, saneados. El
 * enlace del documento NO se acepta aquí: lo escribe la subida
 * (`POST /:id/representacion`), igual que el justificante.
 */
function camposRepresentacion(body) {
    const out = {};
    if (body.representado !== undefined) out.representado = esSi(body.representado);
    if (body.representacion_tipo !== undefined) {
        const t = String(body.representacion_tipo || '').toUpperCase();
        out.representacion_tipo = (t === 'NOTARIAL' || t === 'OTRO') ? t : null;
    }
    if (body.representacion_fecha !== undefined) {
        const f = String(body.representacion_fecha || '').slice(0, 10);
        out.representacion_fecha = /^\d{4}-\d{2}-\d{2}$/.test(f) ? f : null;
    }
    if (body.representacion_protocolo !== undefined) out.representacion_protocolo = String(body.representacion_protocolo || '').trim().slice(0, 40) || null;
    if (body.representacion_documento !== undefined) out.representacion_documento = String(body.representacion_documento || '').trim().slice(0, 300) || null;
    // Contacto del representante (vacío = el del titular, logic/representacion.js).
    if (body.representante_domicilio !== undefined) out.representante_domicilio = String(body.representante_domicilio || '').trim().slice(0, 300) || null;
    if (body.representante_tlf !== undefined) out.representante_tlf = String(body.representante_tlf || '').trim().slice(0, 30) || null;
    if (body.representante_email !== undefined) out.representante_email = String(body.representante_email || '').trim().toLowerCase().slice(0, 200) || null;
    return out;
}

/**
 * Si el cliente tiene al PARTNER como persona de contacto, rellena en `payload`
 * los `persona_contacto_*` con el comercial de su ficha (ver
 * `contactoClienteDesdePartner`). Lo que llegue del navegador en esos campos se
 * IGNORA: los manda la ficha del partner, no un formulario.
 *
 * Devuelve un mensaje de error si no se puede (sin partner, o partner sin ningún
 * teléfono ni email): marcarlo y no tener a quién escribir dejaría al cliente sin
 * avisos y a nadie enterado.
 */
async function aplicarContactoPartner(payload, prescriptorId) {
    if (!prescriptorId) return 'Para que los avisos vayan al partner, asigna antes un prescriptor al cliente.';
    const { data: p } = await supabase.from('prescriptores')
        .select(PARTNER_CONTACT_FIELDS).eq('id_empresa', prescriptorId).maybeSingle();
    const c = contactoClienteDesdePartner(p);
    if (!c) return 'El partner asignado no tiene ningún teléfono ni email en su ficha.';
    Object.assign(payload, c);
    return null;
}

// GET /api/clientes -> Listar clientes
router.get('/', enforceAuth, async (req, res) => {
    try {
        // 1. Obtener clientes con relaciones básicas
        let query = supabase.from('clientes').select(`
            *,
            prescriptores (id_empresa, razon_social, acronimo),
            usuarios (id_usuario, nombre, apellidos, email)
        `).order('created_at', { ascending: false });
 
        // Filtro por prescriptor si no es equipo interno (ADMIN/TRABAJADOR)
        if (!isStaff(req)) {
            if (!req.user.prescriptor_id) return res.json([]);
            
            // 1.1 Obtener IDs de clientes vinculados a través de oportunidades de este partner
            // Si esta consulta falla, la lista saldría recortada a los clientes de su
            // empresa con pinta de completa: se corta aquí (regla 38).
            const { data: opClients, error: opErr } = await supabase
                .from('oportunidades')
                .select('cliente_id')
                .eq('prescriptor_id', req.user.prescriptor_id);
            if (opErr) throw Object.assign(new Error(opErr.message || 'BD'), { bdCaida: true });

            const linkedClientIds = [...new Set((opClients || []).map(oc => oc.cliente_id).filter(Boolean))];
            
            // 1.2 Construir filtro OR: prescriptor_id del cliente O id_cliente en la lista de vinculados
            let orFilter = `prescriptor_id.eq.${req.user.prescriptor_id}`;
            if (linkedClientIds.length > 0) {
                orFilter += `,id_cliente.in.(${linkedClientIds.join(',')})`;
            }
            
            query = query.or(orFilter);
        }
 
        const { data: clientes, error: cliError } = await query;
        if (cliError) throw Object.assign(new Error(cliError.message || 'BD'), { bdCaida: true });

        // Máscara de seguridad para no-admins
        const processedClientes = clientes.map(c => {
            if (!isStaff(req)) {
                return { ...c, numero_cuenta: c.numero_cuenta ? '**** **** **** ****' : null, representacion_doc_link: null };
            }
            return c;
        });

        // 2. Lo que se le tramita a cada cliente (oportunidades, y —solo para el
        // equipo— expedientes CAE y CEE directos). Fuente única con la
        // sincronización de etiquetas de WhatsApp: ver services/clientesRelaciones.
        const rel = await cargarRelaciones(processedClientes.map(c => c.id_cliente), { internos: isStaff(req) });
        res.json(processedClientes.map(c => ({ ...c, ...(rel.get(c.id_cliente) || { oportunidades: [], expedientes: [], cee_directos: [] }) })));
    } catch (err) {
        console.error('Error GET clientes:', err);
        // BD caída: 503, nunca una lista que parezca buena ni un 500 genérico (regla 38).
        if (err.bdCaida) return res.status(503).json({ error: 'No hemos podido cargar tus clientes. Vuelve a intentarlo en unos segundos.', code: 'CLIENTES_UNAVAILABLE' });
        res.status(500).json({ error: 'Error al recuperar clientes' });
    }
});

// GET /api/clientes/:id -> Obtener cliente por ID
router.get('/:id', enforceAuth, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('clientes')
            .select(`
                *,
                prescriptores (id_empresa, razon_social, acronimo),
                usuarios (id_usuario, nombre, apellidos, email)
            `)
            .eq('id_cliente', req.params.id)
            .single();

        if (error || !data) return res.status(404).json({ error: 'Cliente no encontrado' });

        // Verificar acceso: equipo interno (ADMIN/TRABAJADOR) o prescriptor propietario
        if (!isStaff(req) && data.prescriptor_id !== req.user.prescriptor_id) {
            // FALLBACK: Verificar si tiene alguna oportunidad vinculada que pertenezca a este partner
            const { count, error: countErr } = await supabase
                .from('oportunidades')
                .select('*', { count: 'exact', head: true })
                .eq('cliente_id', req.params.id)
                .eq('prescriptor_id', req.user.prescriptor_id);

            if (countErr || !count || count === 0) {
                console.warn(`[Clientes] Acceso denegado para partner ${req.user.prescriptor_id} al cliente ${req.params.id}`);
                return res.status(403).json({ error: 'No autorizado para ver este cliente' });
            }
            console.log(`[Clientes] Acceso concedido vía oportunidad vinculada al partner ${req.user.prescriptor_id}`);
        }

        // Buscar oportunidades vinculadas
        const CAMPOS_OP = 'id, id_oportunidad, referencia_cliente, ref_catastral, datos_calculo, created_at';
        const { data: opsDirectas } = await supabase
            .from('oportunidades')
            .select(CAMPOS_OP)
            .eq('cliente_id', req.params.id)
            .order('created_at', { ascending: false });
        const ops = opsDirectas || [];

        // Buscar expedientes vinculados. Se buscan por LOS DOS caminos y se fusionan:
        // por la oportunidad (`oportunidades.cliente_id`) y por el propio expediente
        // (`expedientes.cliente_id`). No siempre coinciden — un expediente migrado puede
        // tener ya el cliente real mientras su oportunidad sigue apuntando al cliente
        // placeholder que creó la migración, y entonces la ficha del cliente real se
        // quedaba vacía (caso 25RES060_78).
        // Los expedientes son INTERNOS de Brokergy: solo se exponen al ADMIN.
        // Un partner no debe ver ni poder acceder a los expedientes de sus clientes.
        let exps = [];
        if (isStaff(req)) {
            const CAMPOS = 'id, numero_expediente, created_at, cliente_id, oportunidad_id';
            const [porOportunidad, porExpediente] = await Promise.all([
                supabase.from('expedientes')
                    .select(`${CAMPOS}, oportunidades!inner (id_oportunidad, cliente_id)`)
                    .eq('oportunidades.cliente_id', req.params.id),
                supabase.from('expedientes')
                    .select(`${CAMPOS}, oportunidades (id_oportunidad, cliente_id)`)
                    .eq('cliente_id', req.params.id),
            ]);
            const porId = new Map();
            for (const e of [...(porOportunidad.data || []), ...(porExpediente.data || [])]) {
                if (e?.id && !porId.has(e.id)) porId.set(e.id, e);
            }
            exps = [...porId.values()].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

            // Y su oportunidad, si por el desajuste de arriba no venía en la lista.
            const faltan = exps
                .map(e => e.oportunidad_id)
                .filter(id => id && !ops.some(o => o.id === id));
            if (faltan.length) {
                const { data: opsExtra } = await supabase
                    .from('oportunidades').select(CAMPOS_OP).in('id', [...new Set(faltan)]);
                for (const o of opsExtra || []) ops.push(o);
                ops.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
            }
        }

        // CEE contratados sueltos del cliente. Mismo criterio que los expedientes:
        // son internos de Brokergy y solo los ve el equipo. Se listan aparte y no
        // mezclados con los CAE porque son otro negocio y otra numeracion: verlos
        // en la misma lista haria pensar que a un cliente con un CEE suelto se le
        // esta tramitando un bono.
        let ceeDirectos = [];
        if (isStaff(req)) {
            const { data: cees } = await supabase
                .from('cee_directos')
                .select('id, numero_expediente, nombre, estado, alcance, created_at, ref_catastral')
                .eq('cliente_id', req.params.id)
                .order('correlativo', { ascending: false });
            ceeDirectos = cees || [];
        }

        // Máscara de seguridad para no-staff (partners)
        if (!isStaff(req)) {
            data.numero_cuenta = data.numero_cuenta ? '**** **** **** ****' : null;
            data.representacion_doc_link = null;   // enlace de Drive: solo el equipo
        }

        // El MARGEN (precio al S.O., comisión, beneficio, `via_fm`) es solo de ADMIN
        // (Fran, 02/12/2026: «el rol trabajador no debe ver el margen, ni tampoco el
        // distribuidor, ni el instalador»). Esta ficha mandaba el `datos_calculo`
        // entero de cada oportunidad a cualquier rol.
        const opsVisibles = isAdmin(req)
            ? (ops || [])
            : (ops || []).map((o) => ({ ...o, datos_calculo: stripDatosCalculoMargin(o.datos_calculo) }));

        res.json({ 
            ...data, 
            oportunidades_vinculadas: opsVisibles,
            expedientes_vinculados: exps || [],
            cee_directos_vinculados: ceeDirectos
        });
    } catch (err) {
        console.error('Error GET cliente:', err);
        res.status(500).json({ error: 'Error al obtener el cliente' });
    }
});

// POST /api/clientes -> Crear cliente
router.post('/', enforceAuth, async (req, res) => {
    try {
        const body = normalizeData(req.body);
        const {
            nombre_razon_social, apellidos, email, tlf, dni, sexo,
            ccaa, provincia, municipio, direccion, codigo_postal,
            numero_cuenta, prescriptor_id, oportunidad_id,
            persona_contacto_nombre, persona_contacto_tlf, persona_contacto_email,
            notificaciones_contacto_activas, notas,
            es_empresa, representante_nombre, representante_apellidos, representante_dni,
            copropietarios
        } = body;


        if (!nombre_razon_social) {
            return res.status(400).json({ error: 'El nombre o razón social es obligatorio' });
        }

        // Determinar prescriptor_id según rol
        let finalPrescriptorId = prescriptor_id || null;
        if (!isStaff(req)) {
            // Prescriptor/Partner: se asigna automáticamente a sí mismo
            finalPrescriptorId = req.user.prescriptor_id || null;
        }

        // Determinar instalador_asociado_id según rol
        let finalInstaladorId = body.instalador_asociado_id || null;
        if (req.user.rol_nombre === 'INSTALADOR') {
            finalInstaladorId = req.user.prescriptor_id || null;
        }

        const payload = {
            id_usuario: req.user.id_usuario,
            nombre_razon_social,
            apellidos: apellidos || null,
            email: email || null,
            tlf: tlf || null,
            dni: dni || null,
            sexo: sexo || null,
            ccaa: ccaa || null,
            provincia: provincia || null,
            municipio: municipio || null,
            direccion: direccion || null,
            codigo_postal: codigo_postal || null,
            numero_cuenta: numero_cuenta || null,
            prescriptor_id: finalPrescriptorId,
            es_empresa: es_empresa === true || es_empresa === 'true' || false,
            representante_nombre: representante_nombre || null,
            representante_apellidos: representante_apellidos || null,
            representante_dni: representante_dni || null,
            // Representación del titular: poder notarial u otro documento.
            ...camposRepresentacion(body),
            persona_contacto_nombre: persona_contacto_nombre || null,
            persona_contacto_tlf: persona_contacto_tlf || null,
            // El correo del contacto se editaba en la ficha y NO se guardaba por
            // aquí (ni en el alta ni en el PUT): solo lo escribían las rutas
            // públicas. Es justo el dato del que tira `contactoCliente` cuando el
            // titular no da el suyo.
            persona_contacto_email: persona_contacto_email || null,
            notificaciones_contacto_activas: notificaciones_contacto_activas === true || notificaciones_contacto_activas === 'true' || false,
            // Otros propietarios de la vivienda: destinatarios, no firmantes.
            // Lo sanea `normalizeCliente` (fuente única, ver utils/normalization).
            copropietarios: copropietarios || [],

            notas: notas || null,
            contacto_es_partner: esSi(body.contacto_es_partner),
        };

        if (payload.contacto_es_partner) {
            const err = await aplicarContactoPartner(payload, finalPrescriptorId);
            if (err) return res.status(400).json({ error: err });
        } else {
            // El partner pide que TODOS los avisos de sus clientes le lleguen a él.
            const d = await desvioDelPartner(finalPrescriptorId);
            if (d) Object.assign(payload, d);
        }

        const { data, error } = await supabase.from('clientes').insert([normalizeCliente(payload)]).select().single();
        if (error) throw error;

        // Si se asocia a una oportunidad, actualizar el cliente_id y campos de partner/instalador en oportunidades
        if (oportunidad_id && data.id_cliente) {
            const opUpdates = { cliente_id: data.id_cliente };
            if (finalPrescriptorId) opUpdates.prescriptor_id = finalPrescriptorId;
            if (finalInstaladorId) opUpdates.instalador_asociado_id = finalInstaladorId;

            // Si viene cod_cliente_interno, actualizarlo en datos_calculo de la oportunidad
            if (body.cod_cliente_interno) {
                try {
                    const { data: opData } = await supabase
                        .from('oportunidades')
                        .select('datos_calculo')
                        .eq('id_oportunidad', oportunidad_id)
                        .single();
                    
                    if (opData) {
                        const newDatos = { 
                            ...(opData.datos_calculo || {}), 
                            cod_cliente_interno: body.cod_cliente_interno 
                        };
                        // También actualizar dentro de inputs si existe
                        if (newDatos.inputs) {
                            newDatos.inputs.cod_cliente_interno = body.cod_cliente_interno;
                        }
                        opUpdates.datos_calculo = newDatos;
                    }
                } catch (jsonErr) {
                    console.warn('No se pudo actualizar datos_calculo:', jsonErr.message);
                }
            }

            const { error: opError } = await supabase
                .from('oportunidades')
                .update(opUpdates)
                .eq('id_oportunidad', oportunidad_id);
            if (opError) {
                console.warn('No se pudo vincular el cliente/partner a la oportunidad:', opError.message);
            }
        }

        // Su chat de WhatsApp: etiquetas y nº de obra en el nombre (apagado salvo WA_AUTO_SYNC).
        require('../services/whatsappAutoSync').programarCliente(data.id_cliente, 'alta de cliente');
        res.status(201).json(data);
    } catch (err) {
        console.error('Error POST clientes:', err);
        if (err.code === '23505') {
            const dniFinal = body?.dni || null;
            let existingCliente = null;
            if (dniFinal) {
                const { data } = await supabase
                    .from('clientes')
                    .select('id_cliente, nombre_razon_social, apellidos, dni, municipio, email, tlf')
                    .eq('dni', dniFinal)
                    .maybeSingle();
                existingCliente = data;
            }
            return res.status(409).json({ error: 'Ya existe un cliente con ese DNI/NIF.', existing_cliente: existingCliente });
        }
        res.status(500).json({ error: 'Error al crear el cliente', details: err.message });
    }
});

// PUT /api/clientes/:id -> Actualizar cliente
// ─── Justificante de titularidad bancaria desde la FICHA DEL CLIENTE ─────────
// La ficha abierta desde Clientes (sin expediente detrás) no tenía dónde subirlo
// ni decía si lo tenemos. Se guarda en la carpeta del expediente abierto más
// reciente del cliente (o, sin expediente, en la de su oportunidad) por el MISMO
// camino que la subida desde el expediente (services/justificanteCliente.js).
// Solo ADMIN: el IBAN de la ficha solo lo ve el ADMIN.
// `?expediente=` fuerza ese expediente si es del cliente (ficha abierta desde él).
router.get('/:id/justificante', adminOnly, async (req, res) => {
    try {
        const { estadoJustificante } = require('../services/justificanteCliente');
        res.json(await estadoJustificante(req.params.id, { expedienteId: req.query.expediente || null }));
    } catch (e) {
        console.error('[clientes/justificante] GET:', e);
        res.status(500).json({ error: 'No se pudo comprobar el justificante' });
    }
});

router.post('/:id/justificante', adminOnly, async (req, res) => {
    try {
        const { base64, mimeType, cliente: clienteForm, expediente } = req.body || {};
        if (!base64 || String(base64).trim() === '') return res.status(400).json({ error: 'Archivo requerido' });
        const { subirDesdeCliente } = require('../services/justificanteCliente');
        const r = await subirDesdeCliente(req.params.id, {
            base64, mimeType, clienteForm, expedienteId: expediente || null, usuario: req.user?.email || null,
        });
        res.json({ success: true, ...r });
    } catch (e) {
        console.error('[clientes/justificante] POST:', e);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error al subir el justificante' });
    }
});

// ─── Documento que ACREDITA LA REPRESENTACIÓN del titular ───────────────────
// Poder notarial u otro documento: la copia que el Anexo I dice adjuntar y que va
// en el paquete de la actuación (services/representacionCliente.js).
router.post('/:id/representacion', staffOnly, async (req, res) => {
    try {
        const { base64, mimeType, expediente } = req.body || {};
        if (!base64 || String(base64).trim() === '') return res.status(400).json({ error: 'Archivo requerido' });
        const { subirRepresentacion } = require('../services/representacionCliente');
        const r = await subirRepresentacion(req.params.id, { base64, mimeType, expedienteId: expediente || null });
        res.json({ success: true, ...r });
    } catch (e) {
        console.error('[clientes/representacion] POST:', e);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error al subir el documento' });
    }
});

router.delete('/:id/representacion', staffOnly, async (req, res) => {
    try {
        const { quitarRepresentacion } = require('../services/representacionCliente');
        await quitarRepresentacion(req.params.id);
        res.json({ success: true });
    } catch (e) {
        console.error('[clientes/representacion] DELETE:', e);
        res.status(500).json({ error: 'No se pudo quitar el documento' });
    }
});

router.put('/:id', enforceAuth, async (req, res) => {
    try {
        const body = normalizeData(req.body);
        // Verificar que existe y tiene acceso
        const { data: existingData, error: fetchErr } = await supabase
            .from('clientes')
            .select('id_cliente, prescriptor_id, contacto_es_partner')
            .eq('id_cliente', req.params.id)
            .single();

        if (fetchErr || !existingData) return res.status(404).json({ error: 'Cliente no encontrado' });
        
        // Verificar permiso: admin o el prescriptor propietario
        if (!isStaff(req) && existingData.prescriptor_id !== req.user.prescriptor_id) {
            // FALLBACK: Permitir si el partner tiene al menos una oportunidad vinculada a este cliente
            const { count } = await supabase
                .from('oportunidades')
                .select('*', { count: 'exact', head: true })
                .eq('cliente_id', req.params.id)
                .eq('prescriptor_id', req.user.prescriptor_id);

            if (!count || count === 0) {
                return res.status(403).json({ error: 'No autorizado para editar este cliente' });
            }
        }

        const {
            nombre_razon_social, apellidos, email, tlf, dni, sexo,
            ccaa, provincia, municipio, direccion, codigo_postal,
            numero_cuenta, prescriptor_id,
            persona_contacto_nombre, persona_contacto_tlf, persona_contacto_email,
            notificaciones_contacto_activas, notas,
            es_empresa, representante_nombre, representante_apellidos, representante_dni,
            copropietarios
        } = body;


        const updates = {};
        if (nombre_razon_social !== undefined) updates.nombre_razon_social = nombre_razon_social;
        if (apellidos !== undefined) updates.apellidos = apellidos;
        if (email !== undefined) updates.email = email;
        if (tlf !== undefined) updates.tlf = tlf;
        if (dni !== undefined) updates.dni = dni;
        if (sexo !== undefined) updates.sexo = sexo || null;
        if (ccaa !== undefined) updates.ccaa = ccaa;
        if (provincia !== undefined) updates.provincia = provincia;
        if (municipio !== undefined) updates.municipio = municipio;
        if (direccion !== undefined) updates.direccion = direccion;
        if (codigo_postal !== undefined) updates.codigo_postal = codigo_postal;
        if (numero_cuenta !== undefined && isStaff(req)) updates.numero_cuenta = numero_cuenta;
        // Empresa + representante legal (quien firma los anexos por la sociedad)
        if (es_empresa !== undefined) updates.es_empresa = es_empresa === true || es_empresa === 'true' || false;
        if (representante_nombre !== undefined) updates.representante_nombre = representante_nombre;
        if (representante_apellidos !== undefined) updates.representante_apellidos = representante_apellidos;
        if (representante_dni !== undefined) updates.representante_dni = representante_dni;
        Object.assign(updates, camposRepresentacion(body));
        if (persona_contacto_nombre !== undefined) updates.persona_contacto_nombre = persona_contacto_nombre;
        if (persona_contacto_tlf !== undefined) updates.persona_contacto_tlf = persona_contacto_tlf;
        // Ver la nota del POST: el modal lo edita desde siempre y esta ruta no lo
        // recogía, así que el correo de la persona de contacto se perdía al guardar.
        if (persona_contacto_email !== undefined) updates.persona_contacto_email = persona_contacto_email;
        // Los otros propietarios se mandan SIEMPRE enteros (la lista es la verdad),
        // igual que las etiquetas de un chat de WhatsApp: un patch parcial dejaría
        // vivo a quien se acaba de quitar.
        if (copropietarios !== undefined) updates.copropietarios = copropietarios;
        // Habilitar varios propietarios en la aceptación de la propuesta: lo
        // decide el equipo, nunca el partner ni el cliente.
        if (body.aceptacion_varios_propietarios !== undefined && isStaff(req)) {
            updates.aceptacion_varios_propietarios = body.aceptacion_varios_propietarios === true || body.aceptacion_varios_propietarios === 'true';
        }
        if (notificaciones_contacto_activas !== undefined) updates.notificaciones_contacto_activas = notificaciones_contacto_activas === true || notificaciones_contacto_activas === 'true' || false;

        if (notas !== undefined) updates.notas = notas;
        // Solo el equipo interno (ADMIN/TRABAJADOR) puede reasignar prescriptor
        if (isStaff(req) && prescriptor_id !== undefined) {
            updates.prescriptor_id = prescriptor_id || null;
        }

        // Partner como persona de contacto: con la marca puesta (la que llega, o la
        // que ya tenía) la copia se rehace en cada guardado — también al cambiar
        // de prescriptor, que es cuando más fácil se quedaría apuntando al anterior.
        if (body.contacto_es_partner !== undefined) updates.contacto_es_partner = esSi(body.contacto_es_partner);
        // Al pasar a un partner que pide TODOS los avisos de sus clientes, el
        // cliente entra con el desvío (luego se le puede quitar a él solo).
        const cambiaPartner = updates.prescriptor_id !== undefined && updates.prescriptor_id !== existingData.prescriptor_id;
        if (cambiaPartner && !updates.contacto_es_partner && await desvioDelPartner(updates.prescriptor_id)) {
            updates.contacto_es_partner = true;
        }
        const marcaPartner = updates.contacto_es_partner ?? esSi(existingData.contacto_es_partner);
        if (marcaPartner) {
            const presId = updates.prescriptor_id !== undefined ? updates.prescriptor_id : existingData.prescriptor_id;
            const err = await aplicarContactoPartner(updates, presId);
            if (err) return res.status(400).json({ error: err });
        }

        const { data, error } = await supabase
            .from('clientes')
            .update(normalizeCliente(updates))
            .eq('id_cliente', req.params.id)
            .select()
            .single();

        if (error) throw error;
        res.json(data);
    } catch (err) {
        console.error('Error PUT cliente:', err);
        if (err.code === '23505') {
            const dniFinal = (req.body?.dni || '').toString().trim().toUpperCase() || null;
            let existingCliente = null;
            if (dniFinal) {
                const { data } = await supabase
                    .from('clientes')
                    .select('id_cliente, nombre_razon_social, apellidos, dni, municipio, email, tlf')
                    .eq('dni', dniFinal)
                    .neq('id_cliente', req.params.id)
                    .maybeSingle();
                existingCliente = data;
            }
            return res.status(409).json({ error: 'Ya existe un cliente con ese DNI/NIF.', existing_cliente: existingCliente });
        }
        res.status(500).json({ error: 'Error al actualizar el cliente', details: err.message });
    }
});

// DELETE /api/clientes/:id -> Eliminar cliente (solo ADMIN)
// Lo que tiene colgado un cliente: con algo de esto, el PARTNER no lo borra (las obras, los CEE, las
// facturas y sus presupuestos son historia). Un `count` que falla cuenta como «tiene» (no se adivina).
const COLGADO_CLIENTE = [
    ['oportunidades', 'cliente_id'], ['expedientes', 'cliente_id'], ['cee_directos', 'cliente_id'], ['cee_directos', 'pagador_cliente_id'],
    ['cee_ofertas', 'cliente_id'], ['cee_ofertas', 'propietario_cliente_id'], ['facturas_emitidas', 'cliente_id'], ['informes', 'cliente_id'],
    ['instalador_presupuestos', 'cliente_id'],
];
async function tieneColgado(idCliente) {
    for (const [tabla, col] of COLGADO_CLIENTE) {
        // eslint-disable-next-line no-await-in-loop
        const { count, error } = await supabase.from(tabla).select('*', { count: 'exact', head: true }).eq(col, idCliente);
        if (error || count > 0) return tabla;
    }
    return null;
}

// El PARTNER borra un cliente SUYO que no tiene nada colgado (23/11/2026, RCA: el presupuesto por
// WhatsApp le dejó tres «Gregoria/Gregorio González» repetidos y no podía quitarlos). ADMIN, como siempre.
router.delete('/:id', enforceAuth, async (req, res) => {
    try {
        if (req.user.rol_nombre !== 'ADMIN') {
            if (isStaff(req) || !req.user.prescriptor_id) {
                return res.status(403).json({ error: 'Solo el administrador puede eliminar clientes' });
            }
            const { data: c, error: e1 } = await supabase.from('clientes')
                .select('id_cliente, prescriptor_id, id_usuario').eq('id_cliente', req.params.id).maybeSingle();
            if (e1) return res.status(503).json({ error: 'Ahora mismo no se puede comprobar el cliente. Prueba en un momento.' });
            // Uno que no es suyo, como si no existiera (regla 102).
            if (!c || String(c.prescriptor_id) !== String(req.user.prescriptor_id)) return res.status(404).json({ error: 'Cliente no encontrado' });
            if (c.id_usuario) return res.status(409).json({ error: 'Este cliente tiene cuenta en BROKERGY: escríbenos y lo quitamos nosotros.', code: 'CLIENTE_CON_CUENTA' });
            const colgado = await tieneColgado(c.id_cliente);
            if (colgado) return res.status(409).json({ error: 'Este cliente tiene obras, presupuestos o certificados: no se puede borrar.', code: 'CLIENTE_CON_OBRAS' });
        }

        const { error } = await supabase
            .from('clientes')
            .delete()
            .eq('id_cliente', req.params.id);

        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        console.error('Error DELETE cliente:', err);
        res.status(500).json({ error: 'Error al eliminar el cliente' });
    }
});

module.exports = router;
