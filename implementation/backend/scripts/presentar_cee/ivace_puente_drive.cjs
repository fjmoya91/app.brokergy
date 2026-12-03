// Puente de DESCARGA para los informes del IVACE (skill presentar-cee-valencia).
//
// El Chrome que maneja Claude no deja bajar ficheros: `navigate` a un adjunto, los blob y
// `<a download>` no llegan al disco, un receptor en 127.0.0.1 lo bloquea «Local Network Access»
// y el portapapeles congela la pestaña (26RES060_291, 02/12/2026). Lo que SÍ funciona: este
// script abre sesiones de subida «resumable» de Drive con el Origin del portal (así Google
// responde con CORS para esa página); la página baja el PDF con su sesión (`credentials:
// 'include'`) y hace PUT del Blob a la URI de la sesión; después este script los baja al PC y
// los BORRA de Drive.
//
//   node scripts/presentar_cee/ivace_puente_drive.cjs crear reg tasa etq cert   → sesiones.json {clave: uri}
//   node scripts/presentar_cee/ivace_puente_drive.cjs bajar <carpeta>           → <carpeta>/<clave>.pdf y borra los tmp_ivace_*
//
// Opcional: --origin https://otro.portal (por defecto https://sgcee.aven.es) y --sesiones <ruta>.
const path = require('path');
const fs = require('fs');
const B = path.resolve(__dirname, '..', '..');
require(path.join(B, 'node_modules/dotenv')).config({ path: path.join(B, '.env') });
const { google } = require(path.join(B, 'node_modules/googleapis'));

const auth = new google.auth.OAuth2(process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET);
auth.setCredentials({ refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN });
const drive = google.drive({ version: 'v3', auth });

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const ORIGIN = opt('--origin', 'https://sgcee.aven.es');
const SESIONES = opt('--sesiones', path.join(process.cwd(), 'sesiones.json'));
const PREFIJO = 'tmp_ivace_';

(async () => {
    const [orden, ...resto] = args;
    if (orden === 'crear') {
        if (!resto.length) throw new Error('Di qué ficheros: crear reg tasa etq cert');
        const { token } = await auth.getAccessToken();
        const out = {};
        for (const k of resto) {
            const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8',
                    'X-Upload-Content-Type': 'application/pdf', Origin: ORIGIN,
                },
                body: JSON.stringify({ name: `${PREFIJO}${k}.pdf`, mimeType: 'application/pdf' }),
            });
            if (!r.ok) throw new Error(`${k}: ${r.status} ${await r.text()}`);
            out[k] = r.headers.get('location');
        }
        fs.writeFileSync(SESIONES, JSON.stringify(out, null, 1));
        console.log(`sesiones creadas (${Object.keys(out).join(', ')}) → ${SESIONES}`);
    } else if (orden === 'bajar') {
        const dir = resto[0];
        if (!dir) throw new Error('Falta la carpeta: bajar <carpeta>');
        fs.mkdirSync(dir, { recursive: true });
        const { data } = await drive.files.list({ q: `name contains '${PREFIJO}' and trashed = false`, fields: 'files(id,name,size)' });
        for (const f of data.files) {
            const res = await drive.files.get({ fileId: f.id, alt: 'media' }, { responseType: 'arraybuffer' });
            const buf = Buffer.from(res.data);
            const dest = path.join(dir, f.name.replace(PREFIJO, ''));
            fs.writeFileSync(dest, buf);
            await drive.files.delete({ fileId: f.id });
            const pdf = buf.slice(0, 5).toString() === '%PDF-';
            console.log(`${f.name} ${buf.length} bytes ${pdf ? 'PDF' : '⚠ NO ES PDF'} → ${dest} (borrado de Drive)`);
        }
        if (!data.files.length) console.log(`no hay ${PREFIJO}* en Drive`);
    } else {
        console.log('Uso: crear <claves…> | bajar <carpeta>  [--origin URL] [--sesiones ruta]');
        process.exit(1);
    }
})().catch(e => { console.error('ERROR', e.message); process.exit(1); });
