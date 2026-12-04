// Un partner solo toca LO SUYO: rutas REALES con Supabase y Drive SIMULADOS.
//   node scripts/test_rutas_partner.js   (desde implementation/backend)
// Ver la regla 102 de CLAUDE.md.
const path = require('path');
const B = path.join(__dirname, '..');
Object.assign(process.env, { WHATSAPP_ENABLED: 'false', PROPUESTA_PROGRAMADA_ENABLED: 'false', REVISION_ALERTA_ENABLED: 'false',
  BOT_WHATSAPP_ENABLED: 'false', CEE_ENTREGA_AUTO: 'false', WA_SYNC_INSTALADORES: 'false', INTERNAL_API_KEY: 'clave-de-prueba-123' });
const DB = {
  usuarios: [
    { auth_user_id: 'a-tok-admin', id_usuario: 'u-admin', activo: true, roles: { nombre_rol: 'ADMIN' } },
    { auth_user_id: 'a-tok-partner', id_usuario: 'u-partner', activo: true, roles: { nombre_rol: 'DISTRIBUIDOR' } },
  ],
  prescriptores: [
    { id_empresa: 'p-1', representante_legal_id: 'u-partner', razon_social: 'PARTNER UNO', acronimo: 'P1',
      contactos_notificacion: [
        { id: 'ct_00000000b1', nombre: 'ANA', tlf: '600000011', roles: ['comercial'] },
        { id: 'ct_00000000b2', nombre: 'LUIS', tlf: '600000012', roles: [] },
      ] },
    { id_empresa: 'p-2', representante_legal_id: 'u-otro', razon_social: 'PARTNER DOS', acronimo: 'P2',
      contactos_notificacion: [{ id: 'ct_00000000c1', nombre: 'EVA', tlf: '600000021', roles: ['comercial'] }] },
    { id_empresa: 'inst-red', razon_social: 'INSTALADOR DE SU RED', acronimo: 'RED' },
    { id_empresa: 'inst-ajeno', razon_social: 'INSTALADOR AJENO', acronimo: 'AJ' },
  ],
  oportunidades: [
    { id: '11111111-1111-1111-1111-111111111111', id_oportunidad: '26RES060_OP900', ref_catastral: 'RC-A', creador_id: 'u-partner', prescriptor_id: 'p-1', prescriptor: 'P1', cliente_id: 'c-suyo', instalador_asociado_id: null,
      comercial_contacto_id: 'ct_00000000b1',
      datos_calculo: { estado: 'PTE ENVIAR', drive_folder_id: 'drive-A', historial: [] } },
    { id: '22222222-2222-2222-2222-222222222222', id_oportunidad: '26RES060_OP901', ref_catastral: 'RC-B', creador_id: 'u-otro', prescriptor_id: 'p-2', prescriptor: 'P2', cliente_id: 'c-ajeno', instalador_asociado_id: null,
      datos_calculo: { estado: 'PTE ENVIAR', drive_folder_id: 'drive-B', historial: [] } },
    // Para la ficha del cliente: lleva el MARGEN (precio al S.O., beneficio), que es solo de ADMIN.
    { id: '33333333-3333-3333-3333-333333333333', id_oportunidad: '26RES060_OP902', ref_catastral: 'RC-MARGEN', creador_id: 'u-partner', prescriptor_id: 'p-1', prescriptor: 'P1', cliente_id: 'c-suyo', instalador_asociado_id: null,
      datos_calculo: { estado: 'ENVIADA', historial: [], inputs: { caePriceSO: 175, caePriceClient: 95 }, result: { financials: { caeBonus: 1000, profitBrokergy: 640 } } } },
  ],
  clientes: [
    { id_cliente: 'c-suyo', prescriptor_id: 'p-1', id_usuario: 'u-partner', nombre_razon_social: 'SUYO' },
    { id_cliente: 'c-ajeno', prescriptor_id: 'p-2', id_usuario: 'u-otro', nombre_razon_social: 'AJENO' },
  ],
  distribuidor_instalador: [{ distribuidor_id: 'p-1', instalador_id: 'inst-red' }],
  expedientes: [],
};
const ESCRITURAS = [];
const get = (row, col) => {
  if (col.includes('->')) { const [base, ...rest] = col.split(/->>?/); return rest.reduce((o, k) => o?.[k], row[base]); }
  return row[col];
};
function qb(table) {
  const st = { filters: [], op: 'select', payload: null, limit: null, select: null };
  const run = () => {
    let rows = (DB[table] || []).slice();
    for (const f of st.filters) rows = rows.filter(f);
    if (st.op === 'insert') { const rec = { id: 'nuevo-uuid', ...([].concat(st.payload)[0]) }; ESCRITURAS.push({ table, op: 'insert', rec }); return [rec]; }
    if (st.op === 'update') { ESCRITURAS.push({ table, op: 'update', payload: st.payload, filas: rows.map(r => r.id_oportunidad || r.id) }); return rows.map(r => ({ ...r, ...st.payload })); }
    if (st.select) rows = rows.map(r => { const o = { ...r }; for (const part of st.select.split(',').map(s => s.trim())) { const m = part.match(/^(\w+):(.+)$/); if (m) o[m[1]] = get(r, m[2]); } return o; });
    if (st.limit) rows = rows.slice(0, st.limit);
    return rows;
  };
  const b = new Proxy({}, { get(_, k) {
    if (k === 'then') return (ok, ko) => Promise.resolve({ data: run(), error: null }).then(ok, ko);
    if (k === 'single' || k === 'maybeSingle') return () => Promise.resolve({ data: run()[0] || null, error: null });
    if (k === 'select') return (s) => { if (st.op === 'select') st.select = s; return b; };
    if (k === 'eq') return (c, v) => { st.filters.push(r => String(get(r, c)) === String(v)); return b; };
    if (k === 'in') return (c, vs) => { st.filters.push(r => vs.includes(get(r, c))); return b; };
    if (k === 'or') return (e) => {
      const ps = e.split(',').map(p => p.match(/^([\w>-]+)\.eq\.(.*)$/)).filter(Boolean).map(m => [m[1], m[2].replace(/^"|"$/g, '')]);
      st.filters.push(r => ps.some(([c, v]) => String(get(r, c)) === v)); return b;
    };
    if (k === 'insert') return (p) => { st.op = 'insert'; st.payload = p; return b; };
    if (k === 'update') return (p) => { st.op = 'update'; st.payload = p; return b; };
    if (k === 'limit') return (n) => { st.limit = n; return b; };
    return () => b;
  } });
  return b;
}
const fakeSb = { auth: { getUser: async (t) => ({ data: { user: { id: 'a-' + t, email: t + '@x' } }, error: null }) },
  from: qb, rpc: () => Promise.resolve({ data: null, error: null }), storage: { from: () => qb('st') } };
const fakeDrive = new Proxy({
  findSubfolderByName: async (carpeta, nombre) => (nombre === '0. PRESUPUESTO' ? 'pres-' + carpeta : null),
  getOrCreateSubfolder: async (carpeta) => 'pres-' + carpeta,
  getFileMetadata: async (fileId) => ({ id: fileId, parents: [fileId.startsWith('f-A') ? 'pres-drive-A' : 'pres-drive-B'] }),
  getFileContent: async () => Buffer.from('PDF'),
  deleteFile: async () => true,
  listFiles: async (carpeta) => [{ id: 'listado-de-' + carpeta }],
  setupOpportunityFolder: async () => ({ id: 'drive-nueva', link: 'https://drive/nueva' }),
}, { get: (t, k) => (k in t ? t[k] : async () => null) });
for (const [mod, exp] of [['services/supabaseClient.js', fakeSb], ['services/driveService.js', fakeDrive]]) {
  const r = require.resolve(path.join(B, mod)); require.cache[r] = { id: r, filename: r, loaded: true, exports: exp };
}
const express = require(path.join(B, 'node_modules/express'));
const app = express(); app.use(express.json({ limit: '5mb' }));
app.use('/api/oportunidades', require(path.join(B, 'routes/oportunidades')));
app.use('/api/clientes', require(path.join(B, 'routes/clientes')));

const srv = app.listen(0, async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  let fallos = 0, n = 0;
  const t = async (quien, m, ruta, esperado, body, extra) => {
    n++; const h = { 'Content-Type': 'application/json' };
    if (quien !== 'anónimo') h.Authorization = 'Bearer tok-' + quien;
    ESCRITURAS.length = 0;
    const r = await fetch(base + ruta, { method: m, headers: h, body: body ? JSON.stringify(body) : undefined });
    const txt = await r.text(); let js = null; try { js = JSON.parse(txt); } catch { /* binario */ }
    let ok = r.status === esperado; let nota = '';
    if (ok && extra) { const e = extra(js, ESCRITURAS); ok = e === true; if (!ok) nota = '  ' + e; }
    if (!ok) fallos++;
    console.log(`${ok ? '✓' : '✗'} ${quien.padEnd(8)} ${m.padEnd(6)} ${ruta.padEnd(56)} → ${r.status}${ok ? '' : ' (esperaba ' + esperado + ')' + nota}`);
  };
  console.log('— Ver');
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP900', 200);
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP901', 404);
  await t('partner', 'GET', '/api/oportunidades/RC-B', 404);
  await t('partner', 'GET', '/api/oportunidades/RC-A', 200);
  await t('admin', 'GET', '/api/oportunidades/26RES060_OP901', 200);
  await t('partner', 'GET', '/api/oportunidades/22222222-2222-2222-2222-222222222222/docs', 404);
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP901/propuesta/versiones', 404);
  console.log('— Ficha del cliente: el margen es SOLO de ADMIN (02/12/2026)');
  const opMargen = (js) => (js?.oportunidades_vinculadas || []).find(o => o.id_oportunidad === '26RES060_OP902')?.datos_calculo;
  await t('partner', 'GET', '/api/clientes/c-suyo', 200, null, (js) => {
    const dc = opMargen(js); if (!dc) return 'sin la oportunidad';
    if (dc.inputs?.caePriceSO !== undefined || dc.result?.financials?.profitBrokergy !== undefined) return 'llega el margen ' + JSON.stringify(dc);
    return dc.result?.financials?.caeBonus === 1000 || 'se perdió el bono';
  });
  await t('admin', 'GET', '/api/clientes/c-suyo', 200, null,
    (js) => (opMargen(js)?.inputs?.caePriceSO === 175 && opMargen(js)?.result?.financials?.profitBrokergy === 640) || 'al ADMIN le falta el margen');
  console.log('— Cambiar de partner');
  await t('partner', 'PATCH', '/api/oportunidades/26RES060_OP900/asignar', 403, { prescriptor_id: 'p-2' });
  await t('admin', 'PATCH', '/api/oportunidades/26RES060_OP901/asignar', 200, { prescriptor_id: 'p-1', prescriptor_name: 'P1' },
    (js, W) => {
      const upd = W.find(w => w.op === 'update' && w.table === 'oportunidades' && 'prescriptor_id' in (w.payload || {}));
      return upd?.payload?.comercial_contacto_id === null || 'al cambiar de partner no quitó el comercial';
    });
  console.log('— Cliente, código y estado');
  await t('partner', 'PATCH', '/api/oportunidades/26RES060_OP901/vincular-cliente', 404, { cliente_id: 'c-suyo' });
  await t('partner', 'PATCH', '/api/oportunidades/26RES060_OP900/vincular-cliente', 404, { cliente_id: 'c-ajeno' });
  await t('partner', 'PATCH', '/api/oportunidades/26RES060_OP900/cod-cliente', 200, { cod_cliente_interno: 'X1' });
  await t('partner', 'PATCH', '/api/oportunidades/26RES060_OP901/cod-cliente', 404, { cod_cliente_interno: 'X1' });
  await t('partner', 'PATCH', '/api/oportunidades/26RES060_OP901/estado', 404, { nuevo_estado: 'ENVIADA' });
  console.log('— Vía del factor multiplicador (16/11/2026)');
  // El partner PIDE la vía FM en la suya (respuestas como booleanos) y no en la ajena;
  // ELEGIRLA (ruta-fm) sigue siendo del equipo interno.
  await t('partner', 'POST', '/api/oportunidades/26RES060_OP900/peticion-fm', 200,
    { respuestas: { caldera: true, habitual: 'SI', aerotermia: null, fechas: true, retirada: false, colada: true } },
    (js) => {
      const p = js?.peticion_fm; if (!p) return 'sin peticion_fm';
      const r = p.respuestas || {};
      if (Object.keys(r).sort().join() !== 'aerotermia,caldera,fechas,habitual,retirada') return 'claves ' + Object.keys(r);
      if (r.habitual !== null || r.retirada !== false || r.caldera !== true) return 'respuestas ' + JSON.stringify(r);
      return p.veredicto === 'no_cumple' || 'veredicto ' + p.veredicto;
    });
  await t('partner', 'POST', '/api/oportunidades/26RES060_OP901/peticion-fm', 404, { respuestas: {} });
  await t('anónimo', 'POST', '/api/oportunidades/26RES060_OP900/peticion-fm', 401, { respuestas: {} });
  await t('partner', 'POST', '/api/oportunidades/26RES060_OP900/ruta-fm', 403, { activar: true });
  console.log('— Comercial de la obra (04/12/2026, regla 265)');
  // Una persona de la ficha del partner recibe lo comercial de ESA obra. La marcan el
  // equipo interno y el partner en LO SUYO, y solo entre las personas de su empresa.
  const updComercial = (W) => W.find(w => w.op === 'update' && w.table === 'oportunidades');
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP900/comercial', 200, null, (js) => {
    const ids = (js?.personas || []).map(p => p.id).join();
    if (ids !== 'ct_00000000b1,ct_00000000b2') return 'personas ' + ids;
    if (js.comercial_contacto_id !== 'ct_00000000b1' || js.vigente !== true) return 'marca ' + js.comercial_contacto_id + ' vigente=' + js.vigente;
    return js.puede_editar === true || 'no puede editar';
  });
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP901/comercial', 404);
  await t('anónimo', 'GET', '/api/oportunidades/26RES060_OP900/comercial', 401);
  await t('partner', 'PUT', '/api/oportunidades/26RES060_OP900/comercial', 400, { comercial_contacto_id: 'ct_00000000c1' },
    (js, W) => !updComercial(W) || 'escribió la persona de OTRA empresa');
  await t('partner', 'PUT', '/api/oportunidades/26RES060_OP900/comercial', 200, { comercial_contacto_id: 'ct_00000000b2' },
    (js, W) => updComercial(W)?.payload?.comercial_contacto_id === 'ct_00000000b2' || 'no guardó a LUIS');
  await t('partner', 'PUT', '/api/oportunidades/26RES060_OP900/comercial', 200, { comercial_contacto_id: null },
    (js, W) => updComercial(W)?.payload?.comercial_contacto_id === null || 'no quitó la marca');
  await t('partner', 'PUT', '/api/oportunidades/26RES060_OP900/comercial', 200, { comercial_contacto_id: 'ct_00000000b1' },
    (js, W) => (js?.sin_cambios === true && !updComercial(W)) || 'reescribió la misma persona');
  await t('partner', 'PUT', '/api/oportunidades/26RES060_OP901/comercial', 404, { comercial_contacto_id: 'ct_00000000c1' });
  await t('admin', 'GET', '/api/oportunidades/26RES060_OP901/comercial', 200, null,
    (js) => (js?.personas || []).map(p => p.id).join() === 'ct_00000000c1' || 'personas ' + JSON.stringify(js?.personas));
  await t('admin', 'PUT', '/api/oportunidades/26RES060_OP901/comercial', 200, { comercial_contacto_id: 'ct_00000000c1' },
    (js, W) => updComercial(W)?.payload?.comercial_contacto_id === 'ct_00000000c1' || 'el admin no pudo marcar');
  console.log('— Anexos (Drive)');
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP900/anexos?driveFolderId=drive-B', 200, null,
    (js) => js?.[0]?.id === 'listado-de-pres-drive-A' || 'listó ' + js?.[0]?.id);
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP900/anexos/f-A-1', 200);
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP900/anexos/f-B-DNI', 404);
  await t('partner', 'DELETE', '/api/oportunidades/26RES060_OP900/anexos/f-B-DNI', 404);
  await t('partner', 'DELETE', '/api/oportunidades/26RES060_OP900/anexos/f-A-1', 200);
  await t('partner', 'GET', '/api/oportunidades/26RES060_OP901/anexos/f-B-DNI', 404);
  await t('admin', 'GET', '/api/oportunidades/26RES060_OP901/anexos/f-B-DNI', 200);
  await t('admin', 'GET', '/api/oportunidades/26RES060_OP901/anexos', 200, null,
    (js) => js?.[0]?.id === 'listado-de-pres-drive-B' || 'listó ' + js?.[0]?.id);
  console.log('— Guardar desde la calculadora (POST /)');
  const sim = { datos_calculo: { inputs: {}, result: {} } };
  await t('partner', 'POST', '/api/oportunidades', 404, { ...sim, id_oportunidad: '26RES060_OP901', ref_catastral: 'RC-B' });
  await t('partner', 'POST', '/api/oportunidades', 201,
    { ...sim, ref_catastral: 'RC-B', prescriptor_id: 'p-2', creador_id: 'u-otro', prescriptor: 'P2', cliente_id: 'c-ajeno', instalador_asociado_id: 'inst-ajeno' },
    (js, W) => {
      const upd = W.find(w => w.op === 'update' && w.table === 'oportunidades'); if (upd) return 'SOBRESCRIBIÓ ' + upd.filas;
      const ins = W.find(w => w.op === 'insert' && w.table === 'oportunidades'); if (!ins) return 'no insertó';
      const r = ins.rec; const mal = [];
      if (r.prescriptor_id !== 'p-1') mal.push('prescriptor_id=' + r.prescriptor_id);
      if (r.creador_id !== 'u-partner') mal.push('creador_id=' + r.creador_id);
      if (r.cliente_id !== null) mal.push('cliente_id=' + r.cliente_id);
      if (r.instalador_asociado_id !== null) mal.push('instalador=' + r.instalador_asociado_id);
      if (r.prescriptor !== 'P1') mal.push('prescriptor=' + r.prescriptor);
      if (r.id_oportunidad === '26RES060_OP901') mal.push('reutilizó el nº de la ajena');
      return mal.length ? mal.join(' ') : true;
    });
  await t('partner', 'POST', '/api/oportunidades', 201,
    { ...sim, id_oportunidad: '26RES060_OP900', ref_catastral: 'RC-A', prescriptor_id: 'p-2', creador_id: 'u-otro', prescriptor: 'P2', cliente_id: 'c-suyo', instalador_asociado_id: 'inst-red' },
    (js, W) => {
      const upd = W.find(w => w.op === 'update' && w.table === 'oportunidades'); if (!upd) return 'no actualizó';
      if (String(upd.filas) !== '26RES060_OP900') return 'actualizó ' + upd.filas;
      const p = upd.payload; const mal = [];
      if (p.prescriptor_id !== 'p-1') mal.push('prescriptor_id=' + p.prescriptor_id);
      if (p.creador_id !== 'u-partner') mal.push('creador_id=' + p.creador_id);
      if (p.cliente_id !== 'c-suyo') mal.push('cliente_id=' + p.cliente_id);
      if (p.instalador_asociado_id !== 'inst-red') mal.push('instalador=' + p.instalador_asociado_id);
      if (p.prescriptor !== 'P1') mal.push('prescriptor=' + p.prescriptor);
      // Mismo partner: el guardado NO toca el comercial de la obra.
      if ('comercial_contacto_id' in p) mal.push('tocó comercial_contacto_id=' + p.comercial_contacto_id);
      return mal.length ? mal.join(' ') : true;
    });
  await t('admin', 'POST', '/api/oportunidades', 201,
    { ...sim, id_oportunidad: '26RES060_OP901', ref_catastral: 'RC-B', prescriptor_id: 'p-1', prescriptor: 'P1' },
    (js, W) => {
      const upd = W.find(w => w.op === 'update' && w.table === 'oportunidades');
      if (!(upd && upd.payload.prescriptor_id === 'p-1')) return 'el admin no pudo reasignar';
      // Cambia de partner: el comercial (una persona del anterior) se quita.
      return upd.payload.comercial_contacto_id === null || 'no quitó el comercial: ' + upd.payload.comercial_contacto_id;
    });
  console.log(`\n${n - fallos}/${n} correctas`);
  srv.close(); process.exit(fallos ? 1 : 0);
});
