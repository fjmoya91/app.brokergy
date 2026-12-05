/**
 * El agente de los LEADS WEB (services/leadsWeb.js), sin tocar nada de verdad.
 *
 * Las funciones puras (caso, canal, textos, días hábiles, contactos repetidos) y vueltas enteras
 * contra una base de datos y unos envíos FALSOS en memoria:
 *  - modo COPIA: nada va a un lead; los topes (2 por vuelta, 5 a la hora) y el horario mandan;
 *    en la oportunidad no se escribe nada (ni historial) y no se programan recordatorios.
 *  - modo REAL: el mensaje va al lead, se anota en el historial por la RPC, se programa el
 *    recordatorio; el R1 sale a su hora; contestar o subir algo pasa a INTERES y avisa a Fran.
 *  - en SECO: no escribe ni envía nada.
 * Los datos son inventados (example.com, 600 000 0xx).
 *
 *   node implementation/backend/scripts/test_leads_web.js
 */
'use strict';

// Lo que el agente lee del entorno, fijado para la prueba (y sin cargar el .env: aquí no hay BD).
for (const k of Object.keys(process.env)) if (k.startsWith('LEADS_WEB_')) delete process.env[k];
delete process.env.ASISTENTE_WHATSAPP_GRUPO;
delete process.env.WHATSAPP_ADMIN_CHAT;
process.env.LEADS_WEB_AVISOS = 'grupo-prueba@g.us';

const LW = require('../services/leadsWeb');

let fallos = 0;
function comprobar(titulo, ok, detalle = '') {
    if (!ok) fallos++;
    console.log(`${ok ? '  ✓' : '  ✗'} ${titulo}${ok || !detalle ? '' : `  → ${detalle}`}`);
}
const igual = (titulo, real, esperado) => comprobar(titulo, JSON.stringify(real) === JSON.stringify(esperado), `esperaba ${JSON.stringify(esperado)}, salió ${JSON.stringify(real)}`);
const EMOJI = /\p{Extended_Pictographic}/u;
const madrid = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', hour12: false }).format(new Date(d));

// ─── Los leads de la prueba ──────────────────────────────────────────────────
const MIERCOLES = new Date('2026-12-02T09:00:00Z'); // miércoles, 10:00 en Madrid
const SABADO = new Date('2026-12-05T10:00:00Z');
const gas = { combustible_actual: 'gasoleo', obra_estado: 'no_empezada' };
function op(n, { fecha, funnel = {}, ru = {}, email = null, tlf = null, pref = null, bono = 4000, estado = 'LEAD', partner = null, rc = null, origen = 'landing_publica', municipio = 'CIUDAD REAL' } = {}) {
    return {
        id: `uuid-${n}`, id_oportunidad: n, created_at: fecha || '2026-11-30T10:00:00Z', prescriptor_id: partner, cliente_id: email || tlf ? `cli-${n}` : null,
        ref_catastral: rc, estado, mun_in: municipio, via_fm: null, funnel: { ...gas, ...funnel }, historial: [], bono: String(bono), bono080: null,
        ru, pref, origen, _cliente: email || tlf ? { id_cliente: `cli-${n}`, nombre_razon_social: `PRUEBA ${n}`, email, tlf, municipio } : null,
    };
}
const FOTOS_OK = { FOTO_CALDERA_ANTES: [{ n: 1 }], FOTO_PLACA_CALDERA_ANTES: [{ n: 1 }], DOC_PRESUPUESTO: [{ n: 1 }] };
function leads() {
    return [
        op('T_OP1', { fecha: '2026-12-01T10:00:00Z', email: 'lead1@example.com', pref: ['email'] }),                       // B, email
        op('T_OP2', { fecha: '2026-11-30T10:00:00Z', email: 'lead2@example.com', tlf: '600000002', pref: ['whatsapp'], funnel: { presupuesto_modo: 'tengo', presupuesto_eur: 9000 } }), // A, WhatsApp (lo eligió)
        op('T_OP3', { fecha: '2026-11-20T10:00:00Z', email: 'lead3@example.com', tlf: '600000003', funnel: { obra_estado: 'a_medias' } }), // F, urgente
        op('T_OP4', { fecha: '2026-11-29T10:00:00Z', email: 'lead4@example.com', ru: FOTOS_OK, bono: 5000 }),               // K
        op('T_OP5', { fecha: '2026-11-29T09:00:00Z', email: 'lead5@example.com', funnel: { obra_estado: 'ejecutada', reforma_ejec_fecha: 'antes2024' } }), // M
        op('T_OP6', { fecha: '2026-11-29T08:00:00Z', email: 'lead6@example.com', partner: 'EMP1' }),                        // P
        op('T_OP7', { fecha: '2026-11-29T07:00:00Z' }),                                                                   // N
        op('T_OP8', { fecha: '2026-11-26T10:00:00Z', email: 'lead8@example.com', rc: '1111111AA1111A0001AA' }),           // G (mismo email que la 9)
        op('T_OP9', { fecha: '2026-11-29T12:00:00Z', email: 'lead8@example.com', rc: '2222222BB2222B0001BB' }),           // B, con la 8 en el mensaje
        op('T_OP10', { fecha: '2026-11-27T10:00:00Z', email: 'lead10@example.com', rc: '3333333CC3333C0001CC' }),         // G (misma vivienda que T_OPX)
        op('T_OP11', { fecha: '2026-11-15T10:00:00Z', email: 'lead11@example.com', estado: 'ENVIADA' }),                  // ya no es LEAD
        op('T_OP12', { fecha: '2026-11-25T10:00:00Z', email: 'lead12@example.com', pref: ['tecnico'] }),                   // B, pidió que le llamen
        op('T_OP13', { fecha: '2026-11-28T10:00:00Z', email: 'lead13@example.com', tlf: '600000013', funnel: { reforma_elementos: { ventanas: true } } }), // C
        op('T_OPX', { fecha: '2026-10-01T10:00:00Z', estado: 'ACEPTADA', rc: '3333333CC3333C0001CC', origen: 'whatsapp' }),
    ];
}

// ─── Una base de datos falsa (lo justo de PostgREST que usa el agente) ───────
function baseFalsa(opps, filas = []) {
    const st = { opps, filas: filas.map(f => ({ ...f })), rpc: [], escrituras: 0, sig: 1 };
    const val = (row, col) => row[col];
    const pasa = (row, fs) => fs.every(([t, c, v]) => {
        if (t === 'eq') return val(row, c) === v;
        if (t === 'in') return v.includes(val(row, c));
        if (t === 'is') return v === null ? val(row, c) == null : val(row, c) === v;
        if (t === 'not') return !(v === null ? val(row, c) == null : val(row, c) === v);
        if (t === 'gte') return Date.parse(val(row, c)) >= Date.parse(v);
        return true;
    });
    const clon = (x) => JSON.parse(JSON.stringify(x));
    function resolver(q) {
        const uno = (data) => (q.single ? (data || [])[0] || null : data);
        if (q.t === 'oportunidades') {
            const eqOrigen = q.f.find(f => f[1] === 'datos_calculo->>origen');
            if (eqOrigen) return { data: st.opps.filter(o => o.origen === eqOrigen[2]).map(o => ({ id: o.id, id_oportunidad: o.id_oportunidad, created_at: o.created_at, estado: o.estado })), error: null };
            const inId = q.f.find(f => f[0] === 'in' && f[1] === 'id');
            if (inId) return { data: clon(st.opps.filter(o => inId[2].includes(o.id)).map(({ _cliente, origen, ...o }) => o)), error: null };
            if (q.or) {
                const rcs = [...q.or.matchAll(/ref_catastral\.ilike\.([0-9A-Z]+)%/g)].map(m => m[1]);
                return { data: st.opps.filter(o => o.ref_catastral && rcs.some(r => o.ref_catastral.startsWith(r))).map(o => ({ id: o.id, id_oportunidad: o.id_oportunidad, ref_catastral: o.ref_catastral, estado: o.estado })), error: null };
            }
            const eqNum = q.f.find(f => f[1] === 'id_oportunidad');
            if (eqNum) return { data: uno(st.opps.filter(o => o.id_oportunidad === eqNum[2]).map(o => ({ id: o.id, id_oportunidad: o.id_oportunidad }))), error: null };
        }
        if (q.t === 'clientes') {
            const ids = q.f.find(f => f[0] === 'in')[2];
            return { data: st.opps.map(o => o._cliente).filter(c => c && ids.includes(c.id_cliente)), error: null };
        }
        if (q.t === 'prescriptores') return { data: [], error: null };
        if (q.t === 'whatsapp_queue') return { data: uno([{ status: 'SENT', error: null }]), error: null };
        if (q.t === 'leads_web_contactos') {
            if (q.op === 'select') {
                const rows = st.filas.filter(r => pasa(r, q.f));
                if (q.opts && q.opts.head) return { count: rows.length, error: null };
                return { data: uno(clon(rows)), error: null };
            }
            st.escrituras++;
            if (q.op === 'insert') {
                if (st.filas.some(r => r.oportunidad_id === q.p.oportunidad_id)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
                const fila = { id: `f${st.sig++}`, acciones: [], created_at: new Date().toISOString(), proximo_at: null, ...clon(q.p) };
                st.filas.push(fila);
                return { data: uno([{ id: fila.id, acciones: fila.acciones }]), error: null };
            }
            if (q.op === 'update') {
                const rows = st.filas.filter(r => pasa(r, q.f));
                rows.forEach(r => Object.assign(r, clon(q.p)));
                return { data: q.ret ? clon(rows.map(r => ({ id: r.id, acciones: r.acciones }))) : null, error: null };
            }
            if (q.op === 'upsert') {
                const r = st.filas.find(x => x.oportunidad_id === q.p.oportunidad_id);
                if (r) Object.assign(r, clon(q.p)); else st.filas.push({ id: `f${st.sig++}`, acciones: [], ...clon(q.p) });
                return { data: null, error: null };
            }
        }
        throw new Error(`consulta no prevista en la prueba: ${q.t} ${q.op} ${JSON.stringify(q.f)}`);
    }
    function from(t) {
        const q = { t, op: 'select', f: [], opts: null, p: null, ret: false, single: false, or: null };
        const b = {
            select(cols, opts) { if (q.op === 'select') q.opts = opts || null; else q.ret = true; return b; },
            insert(p) { q.op = 'insert'; q.p = p; return b; },
            update(p) { q.op = 'update'; q.p = p; return b; },
            upsert(p) { q.op = 'upsert'; q.p = p; return b; },
            eq(c, v) { q.f.push(['eq', c, v]); return b; },
            in(c, v) { q.f.push(['in', c, v]); return b; },
            is(c, v) { q.f.push(['is', c, v]); return b; },
            not(c, _op, v) { q.f.push(['not', c, v]); return b; },
            gte(c, v) { q.f.push(['gte', c, v]); return b; },
            or(s) { q.or = s; return b; },
            order() { return b; },
            limit() { return b; },
            maybeSingle() { q.single = true; return b; },
            then(ok, ko) { return Promise.resolve().then(() => resolver(q)).then(ok, ko); },
        };
        return b;
    }
    const sb = { from, rpc: async (name, args) => { st.rpc.push({ name, args }); st.escrituras++; return { error: null }; } };
    return { sb, st };
}

// Los envíos falsos: se apunta todo, no sale nada.
function enviosFalsos() {
    const env = { wa: [], mail: [] };
    let n = 0;
    return {
        env,
        ws: { sendText: async (to, text) => { env.wa.push({ to, text }); return { ok: true, id: `q${++n}` }; }, onMessage() {}, getClient: () => null },
        email: { buildSolicitudEmail: ({ mensaje }) => `<p>${mensaje}</p>`, sendMail: async (o) => { env.mail.push(o); return { messageId: `m${++n}` }; } },
        uploads: { ensureUploadLink: async (u) => `https://app.example/subir/${u}?token=t`, uploadLinkSiExiste: async () => null },
        esperas: { pausaDe: async () => null, esAutomatica: () => false, describirMensaje: () => 'una foto' },
    };
}
function preparar(opps, filas, { modo = 'copia' } = {}) {
    const { sb, st } = baseFalsa(opps, filas);
    const e = enviosFalsos();
    Object.assign(LW._deps, { supabase: sb, ws: e.ws, email: e.email, uploads: e.uploads, esperas: e.esperas, esperarCola: async () => 'SENT', correos: null, ahora: () => MIERCOLES });
    process.env.LEADS_WEB_ENABLED = 'true';
    process.env.LEADS_WEB_MODO = modo;
    return { st, env: e.env };
}
const lead = (n) => {
    const o = leads().find(x => x.id_oportunidad === n);
    return LW.normalizar(o, o._cliente, o.prescriptor_id);
};

(async () => {
    // ─── 1 · El canal ────────────────────────────────────────────────────────
    console.log('\n── El canal: manda lo que eligió en el formulario (decisión 7) ──');
    igual('solo WhatsApp y con teléfono → WhatsApp', LW.canalDe({ pref: ['whatsapp'], email: 'a@example.com', tel9: '600000001' }), 'whatsapp');
    igual('solo WhatsApp sin teléfono → email', LW.canalDe({ pref: ['whatsapp'], email: 'a@example.com', tel9: null }), 'email');
    igual('email y WhatsApp → email', LW.canalDe({ pref: ['email', 'whatsapp'], email: 'a@example.com', tel9: '600000001' }), 'email');
    igual('email sin email → WhatsApp', LW.canalDe({ pref: ['email'], email: null, tel9: '600000001' }), 'whatsapp');
    igual('sin elegir (leads antiguos) → email si lo hay', LW.canalDe({ pref: [], email: 'a@example.com', tel9: '600000001' }), 'email');
    igual('«que me llame un técnico» → email si lo hay', LW.canalDe({ pref: ['tecnico'], email: 'a@example.com', tel9: '600000001' }), 'email');
    igual('sin email ni teléfono → nadie', LW.canalDe({ pref: ['email'], email: null, tel9: null }), null);

    // ─── 2 · Los casos ───────────────────────────────────────────────────────
    console.log('\n── Los casos ──');
    const ctx = { ahora: MIERCOLES };
    const caso = (n, x = ctx) => LW.clasificar(lead(n), x);
    igual('sin presupuesto → B, por email', [caso('T_OP1').caso, caso('T_OP1').canal], ['B', 'email']);
    igual('con presupuesto y eligió WhatsApp → A, por WhatsApp', [caso('T_OP2').caso, caso('T_OP2').canal], ['A', 'whatsapp']);
    igual('obra a medias → F', caso('T_OP3').caso, 'F');
    igual('con la caldera, su placa y el presupuesto → K (no se le escribe)', LW.conK(caso('T_OP4'), ctx).caso, 'K');
    igual('obra terminada antes de 2024 → M', caso('T_OP5').caso, 'M');
    igual('de un instalador → P', caso('T_OP6').caso, 'P');
    igual('ni email ni teléfono → N', caso('T_OP7').caso, 'N');
    igual('reforma con ventanas → C', caso('T_OP13').caso, 'C');
    igual('ya no es LEAD → 0', caso('T_OP11').caso, '0');
    igual('excluido a mano → 0', caso('T_OP1', { ...ctx, excluidos: new Map([['T_OP1', 'excluido a mano']]) }).caso, '0');
    const conHistorial = { ...lead('T_OP1'), historial: [{ texto: 'Propuesta v1 enviada' }] };
    igual('con propuesta ya enviada → 0', LW.clasificar(conHistorial, ctx).caso, '0');
    const conEmailNuestro = { ...lead('T_OP1'), historial: [{ texto: 'Email al cliente con lo que falta' }] };
    igual('ya le escribimos por email → R', LW.clasificar(conEmailNuestro, ctx).caso, 'R');
    comprobar('pidió solo que le llamen: el aviso a Fran lo dice', LW.avisoLlamar(caso('T_OP12'), 'prueba', {}).includes('«que me llame un técnico»'));
    comprobar('y si eligió email, el aviso no lo dice', !LW.avisoLlamar(caso('T_OP1'), 'prueba', {}).includes('le llame un técnico'));
    comprobar('Miguelturra sin partner → P (decisión 12)', LW.clasificar({ ...lead('T_OP1'), municipio: 'MIGUELTURRA' }, ctx).caso === 'P');

    // ─── 3 · Los textos ──────────────────────────────────────────────────────
    console.log('\n── Los textos: sin emojis, sin presentarse, sin «ya tenemos», firma BROKERGY ──');
    const textos = [];
    for (const n of ['T_OP1', 'T_OP2', 'T_OP3', 'T_OP13', 'T_OP12']) {
        const c = caso(n);
        textos.push(LW.redactar(c, { ahora: MIERCOLES, enlace: 'https://app.example/subir' }), LW.redactarR1(c, { ahora: MIERCOLES }), LW.redactarR2(c, {}));
    }
    textos.push({ cuerpo: LW.borradorNoPodemos(caso('T_OP5')) });
    comprobar('ninguno lleva un emoji', textos.every(t => !EMOJI.test(t.cuerpo)), textos.find(t => EMOJI.test(t.cuerpo))?.cuerpo.slice(0, 80));
    comprobar('todos firman BROKERGY', textos.every(t => /Un saludo,\nBROKERGY$/.test(t.cuerpo)));
    comprobar('ninguno dice «ya tenemos»', textos.every(t => !/ya tenemos/i.test(t.cuerpo)));
    comprobar('ninguno se presenta («soy…», «te escribe…»)', textos.every(t => !/\bsoy\b|te escribe /i.test(t.cuerpo)));
    const b = LW.redactar(caso('T_OP1'), { ahora: MIERCOLES, enlace: 'https://app.example/subir' });
    comprobar('B pide la caldera, su placa y el presupuesto', b.items.some(t => /caldera en su cuarto/.test(t)) && b.items.some(t => /presupuesto de tu instalador/.test(t)));
    comprobar('B lleva el aviso de la factura', b.cuerpo.includes('que no te emitan la factura definitiva'));
    comprobar('el email lleva el enlace en su línea (el botón)', b.cuerpo.includes('subirlos aquí:\nhttps://app.example/subir'));
    comprobar('por email y sin teléfono, le pide uno', b.cuerpo.includes('si nos dejas un teléfono'));
    const f = LW.redactar(caso('T_OP3'), { ahora: MIERCOLES });
    comprobar('F: lo urgente primero (ninguna factura más) y la pregunta de la cesión', f.cuerpo.includes('que no te emitan ninguna factura más') && f.cuerpo.includes('ceder o vender el ahorro'));
    comprobar('F tiene asunto de obra empezada', LW.asuntoDe(caso('T_OP3')).startsWith('Tu obra empezada'));
    const wa = LW.redactar(caso('T_OP2'), { ahora: MIERCOLES });
    comprobar('por WhatsApp no hay asunto', wa.asunto === null);
    comprobar('A con presupuesto de 9.000 € lo nombra', wa.items.some(t => t.includes('9.000 €')));

    // ─── 4 · Días hábiles, contactos, copia ──────────────────────────────────
    console.log('\n── Días hábiles, contactos repetidos y destino de la copia ──');
    const viernes = new Date('2026-12-04T09:00:00Z');
    igual('3 hábiles desde el viernes → el miércoles siguiente', madrid(LW.sumarHabiles(viernes, 3)).split(',')[0], 'Wed');
    const r = LW.agruparContactos([
        { op: 'A1', email: 'x@example.com', tel9: null, fecha: '2026-11-01T10:00:00Z', rc: 'R1' },
        { op: 'A2', email: 'x@example.com', tel9: null, fecha: '2026-11-02T10:00:00Z', rc: 'R2' },
    ], new Map());
    comprobar('mismo email: el antiguo va en el mensaje del reciente', r.mismoContacto.has('A1') && !r.mismoContacto.has('A2') && r.conOtra.get('A2')?.[0]?.op === 'A1');
    const r2 = LW.agruparContactos([{ op: 'A3', email: 'y@example.com', tel9: null, fecha: '2026-11-02T10:00:00Z' }], new Map([['e:y@example.com', 'A0']]));
    comprobar('si ya se le escribió por otra, no se le escribe aparte', /mismo contacto que A0/.test(r2.mismoContacto.get('A3') || ''));
    const cs = LW.contarSubidas({ A: [1, 2], B: { files: [1] }, C: [] });
    igual('contar las subidas', [cs.n, [...cs.slots]], [3, ['A', 'B']]);
    igual('copia sin LEADS_WEB_PRUEBA → al grupo de Fran', LW.destinoCopia('email'), { canal: 'whatsapp', to: 'grupo-prueba@g.us', grupo: true });
    process.env.LEADS_WEB_PRUEBA = 'prueba@example.com, 600000099';
    igual('copia de un email → al email de prueba', LW.destinoCopia('email'), { canal: 'email', to: 'prueba@example.com' });
    igual('copia de un WhatsApp → al teléfono de prueba', LW.destinoCopia('whatsapp'), { canal: 'whatsapp', to: '34600000099' });
    delete process.env.LEADS_WEB_PRUEBA;

    // ─── 5 · Apagado y en seco ───────────────────────────────────────────────
    console.log('\n── Apagado no hace nada; en seco no escribe ni envía ──');
    {
        const { st, env } = preparar(leads(), []);
        process.env.LEADS_WEB_ENABLED = 'false';
        const off = await LW.vuelta({ ahora: MIERCOLES });
        comprobar('apagado: la vuelta no corre', off.apagado === true && st.escrituras === 0 && env.wa.length === 0);
        const seco = await LW.vuelta({ seco: true, todo: true, ahora: MIERCOLES });
        comprobar('en seco corre aunque esté apagado, y bien', seco.ok === true, seco.error);
        comprobar('en seco: cero escrituras y cero envíos', st.escrituras === 0 && env.wa.length === 0 && env.mail.length === 0, `escrituras ${st.escrituras}, wa ${env.wa.length}`);
        igual('en seco: los seis que se escriben', seco.nuevos.map(x => x.op), ['T_OP3', 'T_OP1', 'T_OP2', 'T_OP9', 'T_OP13', 'T_OP12']);
        igual('en seco: los casos', seco.casos, { B: 3, A: 1, F: 1, K: 1, M: 1, P: 1, N: 1, G: 2, C: 1 });
        comprobar('T_OP9 pregunta por la otra solicitud (T_OP8)', /dos solicitudes/.test(seco.nuevos.find(x => x.op === 'T_OP9')?.texto || ''));
        comprobar('T_OP10, la misma vivienda que T_OPX → aviso de duplicado', seco.avisos.some(a => a.op === 'T_OP10' && /DUPLICADO/.test(a.aviso || '')));
        comprobar('T_OP3 (F) lleva el aviso de LLAMAR URGENTE', /LLAMAR URGENTE/.test(seco.nuevos.find(x => x.op === 'T_OP3')?.aviso || ''));
        comprobar('ningún texto del seco lleva un emoji', seco.nuevos.every(x => !EMOJI.test(x.texto)));
    }

    // ─── 6 · Modo COPIA ──────────────────────────────────────────────────────
    console.log('\n── Modo COPIA: nada va al lead; topes y horario ──');
    {
        const filaVieja = { id: 'f0', oportunidad_id: 'uuid-T_OP11', numero: 'T_OP11', estado: 'ESCRITO', modo: 'copia', paso: 'P1', created_at: '2026-11-16T10:00:00Z', acciones: [] };
        const { st, env } = preparar(leads(), [filaVieja]);
        const v1 = await LW.vuelta({ ahora: MIERCOLES });
        comprobar('la vuelta va bien', v1.ok === true, v1.error);
        igual('la de un lead que ya no es LEAD se cierra', v1.cerrados, [{ op: 'T_OP11', motivo: 'pasó a ENVIADA' }]);
        comprobar('...y su fila queda CERRADO', st.filas.find(x => x.id === 'f0').estado === 'CERRADO');
        igual('vuelta 1: el F primero y el más reciente (tope de 2 por vuelta)', v1.nuevos.map(x => x.op), ['T_OP3', 'T_OP1']);
        comprobar('los demás esperan por los topes', v1.pendientes.length === 4 && v1.pendientes.every(p => /topes/.test(p.por)));
        const lead_ = new Set(leads().flatMap(o => [o._cliente?.email, o._cliente?.tlf && `34${o._cliente.tlf}`]).filter(Boolean));
        comprobar('ningún WhatsApp ni email va a un lead', env.wa.every(m => !lead_.has(m.to)) && env.mail.every(m => !lead_.has(m.to)));
        comprobar('todo va al grupo de Fran, con la marca de copia', env.wa.every(m => m.to === 'grupo-prueba@g.us' && m.text.startsWith('LEADS WEB')));
        comprobar('sin LEADS_WEB_PRUEBA no sale ningún email', env.mail.length === 0);
        comprobar('en copia no se escribe en la oportunidad (ni historial)', st.rpc.length === 0);
        const env1 = st.filas.filter(x => x.paso === 'P1' && x.modo === 'copia' && x.id !== 'f0');
        comprobar('las filas enviadas: modo copia, ESCRITO y sin recordatorio', env1.length === 2 && env1.every(x => x.estado === 'ESCRITO' && x.proximo_at === null));
        comprobar('K → RELEVO, M → PARA_FRAN, T_OP8 → EN_OTRO, T_OP10 → PARA_FRAN', ['T_OP4:RELEVO', 'T_OP5:PARA_FRAN', 'T_OP8:EN_OTRO', 'T_OP10:PARA_FRAN'].every(s => { const [n, e] = s.split(':'); return st.filas.find(x => x.numero === n)?.estado === e; }));
        comprobar('a Fran le llegan el relevo, el «no podemos» y el duplicado', ['RELEVO AL COMERCIAL', 'OBRA DE ANTES DE 2024', 'DUPLICADO'].every(t => env.wa.some(m => m.text.includes(t))));
        comprobar('P, N y 0 no se tocan', !st.filas.some(x => ['T_OP6', 'T_OP7'].includes(x.numero)));

        const v2 = await LW.vuelta({ ahora: new Date(MIERCOLES.getTime() + 15 * 60_000) });
        igual('vuelta 2: los dos siguientes, sin repetir', v2.nuevos.map(x => x.op), ['T_OP2', 'T_OP9']);
        const v3 = await LW.vuelta({ ahora: new Date(MIERCOLES.getTime() + 30 * 60_000) });
        igual('vuelta 3: solo uno (tope de 5 a la hora)', v3.nuevos.map(x => x.op), ['T_OP13']);
        comprobar('...y el que queda, por los topes', v3.pendientes.length === 1 && v3.pendientes[0].op === 'T_OP12');
        const v4 = await LW.vuelta({ ahora: new Date(MIERCOLES.getTime() + 75 * 60_000) });
        igual('vuelta 4, pasada la hora: el último', v4.nuevos.map(x => x.op), ['T_OP12']);
        comprobar('a nadie se le ha escrito dos veces', new Set(st.filas.map(x => x.oportunidad_id)).size === st.filas.length);

        // Un lead nuevo el sábado: espera al lunes.
        st.opps.push(op('T_OP14', { fecha: '2026-12-05T09:00:00Z', email: 'lead14@example.com' }));
        const sab = await LW.vuelta({ ahora: SABADO });
        comprobar('el sábado no se escribe: queda pendiente por el horario', sab.nuevos.length === 0 && sab.pendientes.some(p => p.op === 'T_OP14' && /fuera de horario/.test(p.por)));
        comprobar('en copia, contestar o subir no hace nada', (await LW.cerrarPorSubida('uuid-T_OP1')) === false);
    }

    // ─── 7 · Modo REAL (con envíos falsos) ───────────────────────────────────
    console.log('\n── Modo REAL: al lead, historial por la RPC, recordatorios y señales ──');
    {
        const solo = leads().filter(o => ['T_OP1', 'T_OP2'].includes(o.id_oportunidad));
        // T_OP2 ya tenía su fila de copia: en real se le escribe de verdad (reclama esa fila).
        const copia2 = { id: 'fc', oportunidad_id: 'uuid-T_OP2', numero: 'T_OP2', estado: 'ESCRITO', modo: 'copia', paso: 'P1', caso: 'A', canal: 'whatsapp', created_at: '2026-12-01T10:00:00Z', acciones: [] };
        const { st, env } = preparar(solo, [copia2], { modo: 'real' });
        const v = await LW.vuelta({ ahora: MIERCOLES });
        comprobar('la vuelta va bien', v.ok === true, v.error);
        igual('se escribe a los dos', v.nuevos.map(x => x.op).sort(), ['T_OP1', 'T_OP2']);
        comprobar('el email va al lead, sin [COPIA] y con el enlace de subida', env.mail.length === 1 && env.mail[0].to === 'lead1@example.com' && !/COPIA/.test(env.mail[0].subject) && env.mail[0].text.includes('https://app.example/subir/uuid-T_OP1'));
        comprobar('el WhatsApp va a su teléfono, sin marca de copia', env.wa.some(m => m.to === '34600000002' && !/COPIA/.test(m.text)));
        comprobar('la fila de copia pasa a real (no se crea otra)', st.filas.filter(x => x.oportunidad_id === 'uuid-T_OP2').length === 1 && st.filas.find(x => x.id === 'fc').modo === 'real');
        igual('dos líneas en el historial, por la RPC', st.rpc.map(x => x.name), ['oportunidad_historial_append', 'oportunidad_historial_append']);
        const f1 = st.filas.find(x => x.numero === 'T_OP1');
        comprobar('el R1 queda programado a 3 días hábiles, de lunes a viernes', f1.proximo_at && madrid(f1.proximo_at).startsWith('Mon'), f1.proximo_at);

        // A los 3 días hábiles, el primer recordatorio.
        const lunes = new Date(Date.parse(f1.proximo_at) + 60 * 60_000);
        const vr = await LW.vuelta({ ahora: lunes });
        igual('el lunes, el R1 de los dos', vr.recordatorios.map(x => `${x.op}:${x.paso}`).sort(), ['T_OP1:R1', 'T_OP2:R1']);
        comprobar('el R1 por email va como respuesta («Re:»)', env.mail.length === 2 && env.mail[1].subject.startsWith('Re: '));
        comprobar('y queda programado el R2', st.filas.filter(x => x.paso === 'R1').every(x => Date.parse(x.proximo_at) > lunes.getTime()));

        // Contesta por WhatsApp → INTERES y aviso a Fran.
        const antes = env.wa.length;
        await LW.alMensajeEntrante({ from: '34600000002@c.us', fromMe: false, body: 'hola' });
        comprobar('contesta por WhatsApp → INTERES', st.filas.find(x => x.numero === 'T_OP2').estado === 'INTERES');
        comprobar('...y a Fran le llega el aviso', env.wa.slice(antes).some(m => m.to === 'grupo-prueba@g.us' && /T_OP2/.test(m.text)));
        // Sube algo por el enlace → INTERES.
        comprobar('sube por el enlace → INTERES', (await LW.cerrarPorSubida('uuid-T_OP1', 'ha subido 2 archivos')) === true && st.filas.find(x => x.numero === 'T_OP1').estado === 'INTERES');
        comprobar('una señal repetida no avisa dos veces', (await LW.cerrarPorSubida('uuid-T_OP1')) === false);
        const vf = await LW.vuelta({ ahora: new Date(lunes.getTime() + 864e5 * 7) });
        comprobar('con INTERES ya no hay recordatorios', vf.recordatorios.length === 0 && vf.nuevos.length === 0);

        // Quitar uno a mano.
        const { st: st2 } = preparar(solo, [], { modo: 'real' });
        await LW.excluir('T_OP1', 'ya hablado por teléfono');
        const vx = await LW.vuelta({ ahora: MIERCOLES });
        comprobar('excluido a mano: no se le escribe', !vx.nuevos.some(x => x.op === 'T_OP1') && st2.filas.find(x => x.numero === 'T_OP1').estado === 'EXCLUIDO');
    }

    console.log(fallos ? `\n✗ ${fallos} comprobación(es) fallida(s)\n` : '\n✓ Todo bien\n');
    process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
