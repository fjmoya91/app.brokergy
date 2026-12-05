/**
 * test_docs_fotos — el gestor de fotografías, sin tocar Drive ni Supabase.
 *
 * Cubre lo que se rompe en silencio:
 *   1. La SUBIDA EN TANDA: un solo listado de Drive, índices consecutivos que no
 *      pisan lo que ya hay, y un fallo suelto que no se lleva por delante las
 *      demás fotos.
 *   2. El ALCANCE nuevo: el apartado de HIBRIDACIÓN y la fusión del depósito de
 *      ACS con la unidad interior cuando son la misma máquina.
 *
 * Drive y Supabase se sustituyen por dobles en `require.cache` antes de cargar
 * el servicio: nada de esto habla con producción.
 *
 *   node implementation/backend/scripts/test_docs_fotos.js
 */

const path = require('path');

// ── Dobles ──────────────────────────────────────────────────────────────────
const drive = {
    llamadas: { listar: 0, subir: 0, carpeta: 0, borrar: 0 },
    ficheros: [],            // lo que "ya hay" en la carpeta
    fallarCon: new Set(),    // nombres que fallan al subir
    _reset() { this.llamadas = { listar: 0, subir: 0, carpeta: 0, borrar: 0 }; this.ficheros = []; this.fallarCon = new Set(); },
};
const driveDoble = {
    async getOrCreateSubfolder() { drive.llamadas.carpeta++; return 'SUB'; },
    async getOrCreateSubfolderNormalized() { drive.llamadas.carpeta++; return 'SUBF'; },
    async findSubfolderByName() { return null; },
    async findSubfolderByNameNormalized() { return null; },
    async listFilesByPrefix() { drive.llamadas.listar++; return drive.ficheros.slice(); },
    async listFiles() { return drive.ficheros.slice(); },
    async deleteFile() { drive.llamadas.borrar++; },
    async saveFileToFolder(_sub, nombre) {
        drive.llamadas.subir++;
        if (drive.fallarCon.has(nombre)) throw new Error('Drive dijo que no');
        return { id: `id-${nombre}`, link: `https://drive/${nombre}` };
    },
};
const rpcs = [];
const supabaseDoble = {
    from() {
        return {
            select() { return this; },
            eq() { return this; },
            update() { return this; },
            // La carpeta del expediente ya existe: `ensureDriveFolder` sale por ahí
            // y el test no tiene que simular la creación.
            async maybeSingle() { return { data: { id: 'U1', id_oportunidad: 'OP1', datos_calculo: { drive_folder_id: 'FOLDER' } } }; },
        };
    },
    async rpc(nombre, args) { rpcs.push({ nombre, args }); return { error: null }; },
};

const req = (rel) => require.resolve(path.join(__dirname, '..', rel));
require.cache[req('services/driveService.js')] = { id: 'drive', filename: 'drive', loaded: true, exports: driveDoble };
require.cache[req('services/supabaseClient.js')] = { id: 'sb', filename: 'sb', loaded: true, exports: supabaseDoble };

const svc = require('../services/reformaUploadService');
const { acsEquipoPropio } = require('../services/docsAlcance');

// ── Utilidades del test ─────────────────────────────────────────────────────
let fallos = 0;
function ok(cond, txt, detalle) {
    if (cond) { console.log(`  ✓ ${txt}`); return; }
    fallos++;
    console.log(`  ✗ ${txt}${detalle ? `\n      ${detalle}` : ''}`);
}
const foto = (nombre) => ({ originalname: nombre, mimetype: 'image/jpeg', buffer: Buffer.from('x') });
const SLOT_MULTI = { key: 'FOTO_VENTANAS_ANTES', multiple: true, label: 'Ventanas' };
const SLOT_UNICO = { key: 'VIDEO_VIVIENDA', multiple: false, label: 'Vídeo' };

// ── 1. Subida en tanda ──────────────────────────────────────────────────────
async function tanda() {
    console.log('\n1. Subida en TANDA');

    drive._reset();
    rpcs.length = 0;
    let r = await svc.subirFicherosASlot({
        oportunidadUuid: 'U1', datosCalculo: {}, slotDef: SLOT_MULTI,
        archivos: [foto('a.jpg'), foto('b.jpg'), foto('c.jpg')],
    });
    ok(r.subidas.length === 3, 'suben las tres');
    ok(drive.llamadas.listar === 1, 'UN solo listado de Drive para toda la tanda',
        `listados: ${drive.llamadas.listar}`);
    ok(drive.llamadas.carpeta === 1, 'la subcarpeta se resuelve una vez');
    ok(r.subidas.map(s => s.name).join() === 'FOTO_VENTANAS_ANTES_1.jpg,FOTO_VENTANAS_ANTES_2.jpg,FOTO_VENTANAS_ANTES_3.jpg',
        'índices consecutivos', r.subidas.map(s => s.name).join());
    ok(rpcs.length === 3 && rpcs.every(x => x.nombre === 'reforma_append'), 'una entrada por foto en la BD');

    // La subcarpeta queda CACHEADA: una segunda tanda no vuelve a pedirla.
    drive.llamadas.carpeta = 0;
    await svc.subirFicherosASlot({ oportunidadUuid: 'U1', datosCalculo: {}, slotDef: SLOT_MULTI, archivos: [foto('d.jpg')] });
    ok(drive.llamadas.carpeta === 0, 'la subcarpeta no se vuelve a buscar (cacheada)');

    // Los índices NO pisan lo que ya está en Drive aunque la BD no lo sepa
    // (fotos migradas o copiadas a mano).
    drive._reset();
    drive.ficheros = [{ id: 'x', name: 'FOTO_VENTANAS_ANTES_7.jpg' }];
    r = await svc.subirFicherosASlot({
        oportunidadUuid: 'U1', datosCalculo: {}, slotDef: SLOT_MULTI, archivos: [foto('e.jpg'), foto('f.jpg')],
    });
    ok(r.subidas.map(s => s.name).join() === 'FOTO_VENTANAS_ANTES_8.jpg,FOTO_VENTANAS_ANTES_9.jpg',
        'el índice sigue al mayor que hay en Drive, no al de la BD', r.subidas.map(s => s.name).join());

    // Un fallo suelto no se lleva por delante el resto.
    drive._reset();
    drive.fallarCon = new Set(['FOTO_VENTANAS_ANTES_2.jpg']);
    r = await svc.subirFicherosASlot({
        oportunidadUuid: 'U1', datosCalculo: {}, slotDef: SLOT_MULTI,
        archivos: [foto('a.jpg'), foto('b.jpg'), foto('c.jpg')],
    });
    ok(r.subidas.length === 2 && r.fallidas.length === 1, 'parcial: dos dentro, una fuera',
        `subidas=${r.subidas.length} fallidas=${r.fallidas.length}`);
    ok(r.fallidas[0].originalname === 'b.jpg', 'se dice CUÁL se quedó fuera');

    // Slot de una sola foto: entra la primera y se retira la anterior.
    drive._reset();
    drive.ficheros = [{ id: 'viejo', name: 'VIDEO_VIVIENDA.mp4' }];
    r = await svc.subirFicherosASlot({
        oportunidadUuid: 'U1', datosCalculo: {}, slotDef: SLOT_UNICO, archivos: [foto('1.jpg'), foto('2.jpg')],
    });
    ok(r.subidas.length === 1 && r.subidas[0].name === 'VIDEO_VIVIENDA.jpg', 'slot único: solo la primera');
    ok(drive.llamadas.borrar === 1, 'la versión anterior se retira');
    ok(drive.llamadas.listar === 1, 'y sin pedirle a Drive un segundo listado para borrarla');
}

// ── 2. Alcance ──────────────────────────────────────────────────────────────
function alcance() {
    console.log('\n2. Apartados según el ALCANCE');

    const base = { estado: 'ACEPTADA', inputs: { boilerHeatingType: 'Caldera de Gas', fuelType: 'gas' } };
    const claves = (dc) => svc.buildDocChecklist(dc).map(s => s.key);

    ok(!claves(base).includes('FOTO_HIBRIDACION'), 'sin hibridación NO se pide su foto');
    ok(claves({ ...base, alcance: { hibridacion: true } }).includes('FOTO_HIBRIDACION'),
        'una ficha híbrida pide la foto de las dos máquinas conectadas');
    ok(claves({ ...base, docs_overrides: { FOTO_HIBRIDACION: { enabled: true } } }).includes('FOTO_HIBRIDACION'),
        'y el admin puede activarla a mano');

    // La etiqueta de la unidad interior avisa de que lleva el depósito dentro.
    const conjunto = svc.buildDocChecklist({ ...base, alcance: { acs: true, acs_equipo_propio: false } })
        .find(s => s.key === 'FOTO_UNIDAD_INTERIOR');
    ok(/depósito/i.test(conjunto?.label || ''), 'con el depósito integrado, la unidad interior lo dice',
        conjunto?.label);
    const aparte = svc.buildDocChecklist({ ...base, alcance: { acs: true, acs_equipo_propio: true } })
        .find(s => s.key === 'FOTO_UNIDAD_INTERIOR');
    ok(!/depósito/i.test(aparte?.label || ''), 'con el ACS aparte, la etiqueta no cambia', aparte?.label);
    // 26RES093_19: la máquina daría el ACS, pero la obra no lo toca → nada de «depósito integrado».
    const sinAcs = svc.buildDocChecklist({ ...base, alcance: { acs: false, acs_equipo_propio: false } })
        .find(s => s.key === 'FOTO_UNIDAD_INTERIOR');
    ok(!/depósito|ACS/i.test(sinAcs?.label || ''), 'con el ACS fuera del alcance, no habla de depósito ni de ACS', sinAcs?.label);
    const conAcs = svc.buildDocChecklist({ ...base, alcance: { acs: true } }).find(s => s.key === 'FOTO_UNIDAD_INTERIOR');
    ok(/ACS/.test(conAcs?.label || ''), 'con el ACS dentro, el rótulo de siempre', conAcs?.label);

    // 26RES060FM_285 (04/12/2026): MONOBLOC sin unidad interior → ni la unidad de
    // dentro ni su placa pasan a obligatorias al aceptar; con un bibloc, sí.
    const interiores = (dc) => svc.buildDocChecklist(dc).filter(s => /^FOTO_UNIDAD_INTERIOR/.test(s.key));
    const mono = interiores({ ...base, alcance: { acs: true, sin_ud_interior: true } });
    ok(mono.length === 2 && mono.every(s => !s.required && s.optionalAlways),
        'monobloc: unidad interior y su placa quedan opcionales', mono.map(s => `${s.key}:${s.required}`));
    ok(mono.every(s => /monobloc/i.test(s.noRequeridoMotivo || '')), 'y el barrido dice por qué no se piden');
    const bi = interiores({ ...base, alcance: { acs: true, sin_ud_interior: null } });
    ok(bi.length === 2 && bi.every(s => s.required), 'sin constar el monobloc, se piden como siempre');

    // 26RES060_299: caldera de gasóleo, la simulación dice «Termo» en el ACS y la obra
    // no toca el ACS → el termo es el depósito de la caldera (reglas 12.b y 201).
    const termo = { estado: 'ACEPTADA', inputs: { boilerHeatingType: 'Caldera de Gasóleo', boilerAcsType: 'Termo', fuelType: 'gasoleo' } };
    ok(!claves({ ...termo, alcance: { ficha: 'RES060', esSustitucionCaldera: true, acs: false } }).includes('FOTO_ACS_ANTES'),
        'RES060 sin ACS en la obra: NO se pide el termo');
    ok(claves({ ...termo, alcance: { ficha: 'RES060', esSustitucionCaldera: true, acs: true } }).includes('FOTO_ACS_ANTES'),
        'RES060 que SÍ toca el ACS: el termo se sigue pidiendo');
    ok(claves({ ...termo, alcance: { ficha: 'RES080', esSustitucionCaldera: false, acs: false } }).includes('FOTO_ACS_ANTES'),
        'RES080: el termo existente se sigue pidiendo (entra en el antes/después)');
    ok(claves(termo).includes('FOTO_ACS_ANTES'), 'una oportunidad sin alcance del expediente: como siempre');
    ok(claves({ ...termo, alcance: { ficha: 'RES060', esSustitucionCaldera: true, acs: false },
        docs_overrides: { FOTO_ACS_ANTES: { enabled: true } } }).includes('FOTO_ACS_ANTES'),
        'y el admin puede volver a añadirlo a mano');
    console.log('\n3. ¿El ACS es OTRA máquina? (docsAlcance)');
    ok(acsEquipoPropio(null) === null, 'sin instalación no se afirma nada');
    ok(acsEquipoPropio({}) === null, 'con los dos nodos en blanco tampoco');
    ok(acsEquipoPropio({ aerotermia_cal: { aerotermia_db_id: 7 }, aerotermia_acs: { aerotermia_db_id: 7 } }) === false,
        'mismo modelo del catálogo → UNA máquina');
    ok(acsEquipoPropio({ aerotermia_cal: { aerotermia_db_id: 7 }, aerotermia_acs: { aerotermia_db_id: 9 } }) === true,
        'modelos distintos → dos aparatos');
    ok(acsEquipoPropio({ misma_aerotermia_acs: true }) === false, 'el flag activo también basta');
}

// ── 3. El contestador: a quién se le pide un documento FM ──────────────────
function quienFm() {
    console.log('\n3. Vía FM: a quién se le pide');
    const { _pendientesParaCliente } = require('../services/botContexto');
    const item = (key, quien) => ({ key, label: key, fase: 'DESPUES', presente: false, required: true, ...(quien ? { quien } : {}) });
    const p = _pendientesParaCliente({ grupos: [{ responsable: 'CUALQUIERA', items: [
        item('FM_OFERTA_MANTENIMIENTO', 'cliente'), item('FM_X', 'brokergy'), item('FOTO_UNIDAD_EXTERIOR'),
    ] }] });
    const r = Object.fromEntries(p.map(x => [x.clave, x.responsable]));
    ok(r.FM_OFERTA_MANTENIMIENTO === 'CLIENTE', 'la oferta de mantenimiento es del CLIENTE, no «cliente o instalador»', r);
    ok(!('FM_X' in r), 'lo de BROKERGY no se le pide a nadie de fuera');
    ok(r.FOTO_UNIDAD_EXTERIOR === 'CLIENTE_O_INSTALADOR', 'una foto de después sigue siendo de cualquiera');
}

// ── 4. Vía FM y MONOBLOC (regla 268) ────────────────────────────────────────
function viaFmYMonobloc() {
    console.log('\n4. Vía FM y MONOBLOC (regla 268)');
    const base = { estado: 'ACEPTADA', inputs: { boilerHeatingType: 'Caldera de Gas', fuelType: 'gas' } };
    const lista = (dc) => svc.buildDocChecklist(dc);
    const claves = (dc) => lista(dc).map(s => s.key);
    const { contextoFm } = require('../utils/viaFm');
    const fm = (datos = {}, numero = '26RES060FM_1') => contextoFm({ numero, datos, zona: 'D3' });

    // Monobloc (`sin_ud_interior`, lo rellena docsAlcance.conUdInterior): el ACS va
    // en un interacumulador aparte, nunca «integrado en la unidad interior».
    const mono = lista({ ...base, alcance: { acs: true, sin_ud_interior: true, acs_equipo_propio: false } });
    ok(mono.some(s => s.key === 'FOTO_ACS_DEPOSITO'), 'monobloc con ACS: el depósito se pide aparte (nunca «integrado»)');
    const monoInt = mono.find(s => s.key === 'FOTO_UNIDAD_INTERIOR');
    ok(!/depósito/i.test(monoInt?.label || ''), 'monobloc «conjunto»: la unidad interior no dice «con depósito integrado»', monoInt?.label);

    // Fuera de la vía FM: ni inercia ni desconexión.
    const sinFm = claves({ ...base, alcance: { acs: true } });
    ok(!sinFm.includes('FOTO_INERCIA_DEPOSITO') && !sinFm.includes('FOTO_CALDERA_DESCONEXION'),
        'sin vía FM: ni inercia ni desconexión de la caldera');

    // RES060_FM: el depósito de inercia, con su placa opcional.
    const conFm = lista({ ...base, alcance: { acs: true, fm: fm({ caldera_retirada: true }) } });
    const inercia = conFm.find(s => s.key === 'FOTO_INERCIA_DEPOSITO');
    const placaInercia = conFm.find(s => s.key === 'FOTO_INERCIA_PLACA');
    ok(!!inercia && inercia.required, 'RES060_FM: el depósito de inercia se pide (obligatorio tras aceptar)');
    ok(!!placaInercia && placaInercia.optionalAlways, 'y su placa, opcional');
    ok(!conFm.some(s => s.key === 'FOTO_CALDERA_DESCONEXION'), 'caldera retirada: no se pide la desconexión');
    ok(conFm.some(s => s.key === 'FOTO_CALDERA_DESMONTADA'), 'caldera retirada: la desmontada, como siempre');
    ok(!claves({ ...base, alcance: { acs: true, fm: fm(), inercia_modo: 'sin_deposito' } }).includes('FOTO_INERCIA_DEPOSITO'),
        'si Instalación dice «sin depósito», la inercia no se pide');
    ok(!claves({ ...base, alcance: { acs: true, fm: fm({}, '26RES093FM_1') } }).includes('FOTO_INERCIA_DEPOSITO'),
        'RES093_FM: sin inercia');
    ok(claves({ ...base, alcance: { acs: false, fm: fm() } }).includes('FOTO_ACS_DEPOSITO'),
        'RES060_FM: el depósito de ACS se pide aunque el expediente aún no cambie el ACS');

    // Caldera que se queda (preinstalación, punto 3.b).
    const seQueda = lista({ ...base, alcance: { acs: true, fm: fm({ caldera_retirada: false }) } });
    const descon = seQueda.find(s => s.key === 'FOTO_CALDERA_DESCONEXION');
    ok(!!descon && descon.required && !descon.optionalAlways, 'caldera que se queda: su desconexión, obligatoria');
    const desm = seQueda.find(s => s.key === 'FOTO_CALDERA_DESMONTADA');
    ok(!!desm && desm.optionalAlways && !desm.required && /reserva/i.test(desm.noRequeridoMotivo || ''),
        'y la caldera desmontada no se pide: opcional, con su motivo (la vista la retira vacía)');
    const sinSaber = lista({ ...base, alcance: { acs: true, fm: fm() } });
    const desconOpc = sinSaber.find(s => s.key === 'FOTO_CALDERA_DESCONEXION');
    ok(!!desconOpc && desconOpc.optionalAlways, 'sin saber si se retira: la desconexión, opcional');
    ok(sinSaber.some(s => s.key === 'FOTO_CALDERA_DESMONTADA'), 'y la desmontada, como siempre');

    // Rótulo del depósito de ACS según qué máquina da el agua caliente.
    const rotulo = (alc) => lista({ ...base, alcance: { acs: true, fm: fm(), ...alc } })
        .find(s => s.key === 'FOTO_ACS_DEPOSITO')?.label || '';
    ok(/aerotermo/i.test(rotulo({ acs_equipo_propio: true })), 'aerotermo aparte: se pide el aerotermo', rotulo({ acs_equipo_propio: true }));
    ok(/interacumulador/i.test(rotulo({ acs_equipo_propio: false, sin_ud_interior: true })), 'monobloc: el interacumulador con sus tuberías');
    ok(!/inercia/i.test(rotulo({})), 'en la vía FM el depósito de ACS ya no se llama «/ inercia»', rotulo({}));

    // Fran, 05/12/2026: la desconexión vale total, hidráulica o con las llaves de
    // corte; la inercia o el ACS en el sitio de la caldera = retirada; y el ACS es
    // interacumulador, acumulador o aerotermo (un termo eléctrico ajeno a la bomba, no).
    ok(/hidráulicamente/.test(descon?.label || '') && /llaves de corte/.test(descon?.label || ''),
        'desconexión: del todo, hidráulica o con las llaves de corte', descon?.label);
    ok(/cuenta como retirada/.test(descon?.help || ''), 'desconexión: la inercia o el ACS en el sitio de la caldera cuentan como retirada');
    const desmComb = sinSaber.find(s => s.key === 'FOTO_CALDERA_DESMONTADA');
    ok(/valen como caldera retirada/.test(desmComb?.help || ''), 'caldera desmontada: la inercia o el ACS en su sitio valen', desmComb?.help);
    const ayudaAcs = lista({ ...base, alcance: { acs: true, fm: fm() } }).find(s => s.key === 'FOTO_ACS_DEPOSITO')?.help || '';
    ok(/acumulador/.test(ayudaAcs) && /termo eléctrico/.test(ayudaAcs), 'ACS FM: interacumulador o acumulador; el termo eléctrico ajeno no vale', ayudaAcs);
}

(async () => {
    console.log('── Gestor de fotografías ────────────────────────────────');
    await tanda();
    alcance();
    quienFm();
    viaFmYMonobloc();
    console.log(`\n${fallos ? `✗ ${fallos} comprobación(es) fallida(s)` : '✓ todo correcto'}\n`);
    process.exit(fallos ? 1 : 0);
})();
