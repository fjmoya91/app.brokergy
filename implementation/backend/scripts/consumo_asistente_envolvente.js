#!/usr/bin/env node
/**
 * Cuánto gasta el ASISTENTE de la envolvente (SOLO LECTURA).
 *
 * Lee lo que ya se apunta:
 *   · el detalle de cada petición, `scratch/asistente-envolvente/consumo.jsonl`
 *     (o ASISTENTE_ENV_DIR_CONSUMO): por día, por quién, coste, lo que se rechazó
 *     antes de llegar a Claude (frase vacía o larga, cupo, tope del mes) y lo que
 *     Claude contestó como «no es de este edificio»;
 *   · con `--bd`, además, `certapp_asistente_uso` (filas «envolvente:…»), que es
 *     lo que cuentan los TOPES y lo único que sobrevive a un despliegue en el VPS.
 *
 *   node scripts/consumo_asistente_envolvente.js                 # este mes
 *   node scripts/consumo_asistente_envolvente.js --mes 2026-11
 *   node scripts/consumo_asistente_envolvente.js --bd            # + lo de la BD (solo SELECT)
 *   node scripts/consumo_asistente_envolvente.js --fichero ruta.jsonl
 *
 * No escribe nada en ningún sitio.
 */
const fs = require('fs');
const path = require('path');

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const hay = (n) => process.argv.includes(`--${n}`);

const ahora = new Date();
const MES = arg('mes') || `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;
const DIR = process.env.ASISTENTE_ENV_DIR_CONSUMO || path.join(__dirname, '..', 'scratch', 'asistente-envolvente');
const FICHERO = arg('fichero') || path.join(DIR, 'consumo.jsonl');
const TOPE = Number(process.env.ASISTENTE_ENV_TOPE_USD_MES) || 15;

const usd = (x) => `${(x || 0).toFixed(4)} $`;
const diaMadrid = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(iso));

function leerJsonl(f) {
    if (!fs.existsSync(f)) return null;
    return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
}

/** El resumen, puro (lo prueba test_topes_asistente_envolvente.mjs). */
function resumir(lineas, mes) {
    const del = lineas.filter(l => l.fecha && diaMadrid(l.fecha).startsWith(mes));
    const r = { peticiones: 0, rechazadas: 0, fuera_de_tema: 0, coste: 0, sonnet: 0, porDia: {}, porQuien: {},
                porMotivo: {}, ejemplosRechazo: [], ejemplosFuera: [] };
    for (const l of del) {
        const dia = diaMadrid(l.fecha);
        const quien = l.quien || '(sin nombre)';
        const d = (r.porDia[dia] ||= { peticiones: 0, rechazadas: 0, coste: 0 });
        const q = (r.porQuien[quien] ||= { peticiones: 0, rechazadas: 0, coste: 0 });
        if (l.rechazo) {
            r.rechazadas += 1; d.rechazadas += 1; q.rechazadas += 1;
            r.porMotivo[l.rechazo] = (r.porMotivo[l.rechazo] || 0) + 1;
            if (r.ejemplosRechazo.length < 10) r.ejemplosRechazo.push(`${dia} ${quien} [${l.rechazo}] ${String(l.texto || '').slice(0, 80)}`);
            continue;
        }
        const c = Number(l.coste_usd) || 0;
        r.peticiones += 1; d.peticiones += 1; q.peticiones += 1;
        r.coste += c; d.coste += c; q.coste += c;
        if ((l.vueltas || []).some(v => /sonnet/.test(v.modelo || ''))) r.sonnet += 1;
        if (l.fuera_de_tema) {
            r.fuera_de_tema += 1;
            if (r.ejemplosFuera.length < 10) r.ejemplosFuera.push(`${dia} ${quien}: ${String(l.texto || '').slice(0, 80)}`);
        }
    }
    return r;
}

async function deLaBd(mes) {
    const supabase = require('../services/supabaseClient');
    const desde = new Date(`${mes}-01T00:00:00Z`);
    const hasta = new Date(Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth() + 1, 1));
    const { data, error } = await supabase.from('certapp_asistente_uso')
        .select('created_at, cuenta_id, modelo, coste_usd').like('modelo', 'envolvente%')
        .gte('created_at', desde.toISOString()).lt('created_at', hasta.toISOString()).limit(100000);
    if (error) throw new Error(error.message);
    const cuentas = [...new Set((data || []).map(f => f.cuenta_id).filter(Boolean))];
    const nombres = {};
    if (cuentas.length) {
        const { data: cs } = await supabase.from('certapp_cuentas').select('id, email, nombre').in('id', cuentas.slice(0, 200));
        for (const c of cs || []) nombres[c.id] = c.email || c.nombre || c.id;
    }
    const porCuenta = {};
    let coste = 0;
    for (const f of data || []) {
        const k = f.cuenta_id ? (nombres[f.cuenta_id] || f.cuenta_id) : '(equipo interno)';
        const p = (porCuenta[k] ||= { texto: 0, voz: 0, coste: 0 });
        if (String(f.modelo).startsWith('envolvente-voz:')) p.voz += 1; else p.texto += 1;
        p.coste += Number(f.coste_usd) || 0;
        coste += Number(f.coste_usd) || 0;
    }
    return { filas: (data || []).length, coste, porCuenta };
}

async function main() {
    console.log(`Asistente de la envolvente · ${MES}\n`);
    const lineas = leerJsonl(FICHERO);
    if (!lineas) {
        console.log(`(No hay detalle en ${FICHERO}: en el VPS se pierde en cada despliegue. Usa --bd.)\n`);
    } else {
        const r = resumir(lineas, MES);
        console.log(`Detalle (${FICHERO})`);
        console.log(`  ${r.peticiones} peticiones a Claude · ${usd(r.coste)} · ${r.sonnet} pasaron a Sonnet`);
        console.log(`  ${r.rechazadas} rechazadas antes de Claude · ${r.fuera_de_tema} contestadas como «no es de este edificio»`);
        console.log(`  Tope del mes: ${usd(TOPE)} (${Math.round((r.coste / TOPE) * 100)} % según el detalle)`);
        console.log('\n  Por día');
        for (const [d, x] of Object.entries(r.porDia).sort()) {
            console.log(`    ${d}  ${String(x.peticiones).padStart(4)} pet. · ${String(x.rechazadas).padStart(3)} rech. · ${usd(x.coste)}`);
        }
        console.log('\n  Por quién');
        for (const [q, x] of Object.entries(r.porQuien).sort((a, b) => b[1].coste - a[1].coste)) {
            console.log(`    ${q.padEnd(36)} ${String(x.peticiones).padStart(4)} pet. · ${String(x.rechazadas).padStart(3)} rech. · ${usd(x.coste)}`);
        }
        if (Object.keys(r.porMotivo).length) {
            console.log('\n  Rechazadas, por motivo');
            for (const [m, n] of Object.entries(r.porMotivo)) console.log(`    ${m.padEnd(24)} ${n}`);
            for (const e of r.ejemplosRechazo) console.log(`      · ${e}`);
        }
        if (r.ejemplosFuera.length) {
            console.log('\n  «No es de este edificio» (ejemplos)');
            for (const e of r.ejemplosFuera) console.log(`      · ${e}`);
        }
    }
    if (hay('bd')) {
        try {
            const b = await deLaBd(MES);
            console.log(`\nBase de datos (certapp_asistente_uso, lo que cuentan los topes)`);
            console.log(`  ${b.filas} peticiones · ${usd(b.coste)} de ${usd(TOPE)} (${Math.round((b.coste / TOPE) * 100)} %)`);
            for (const [k, x] of Object.entries(b.porCuenta).sort((a, c) => c[1].coste - a[1].coste)) {
                console.log(`    ${k.padEnd(36)} ${String(x.texto).padStart(4)} texto · ${String(x.voz).padStart(3)} audios · ${usd(x.coste)}`);
            }
        } catch (e) { console.error(`\nNo se ha podido leer la BD: ${e.message}`); process.exitCode = 1; }
    }
}

if (require.main === module) main();
module.exports = { resumir, leerJsonl };
