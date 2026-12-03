# Lista (o borra con --borrar) las cookies de Cl@ve y del IVACE (clave.gob.es, aven.es, gva.es)
# del perfil de Chrome, para que el siguiente acceso a Cl@ve vuelva a pedir el certificado.
# Skill presentar-cee-valencia: entre el certificado personal (pestañas 1-3) y el de
# representante (pestaña 4). CON CHROME CERRADO (si no, la base está bloqueada).
#
#   python -I cookies_clave.py "%LOCALAPPDATA%\Google\Chrome\User Data\Default\Network\Cookies"
#   python -I cookies_clave.py "<ruta Cookies>" --borrar
import sqlite3, sys

db = sys.argv[1]
c = sqlite3.connect(db)
W = "host_key like '%clave.gob.es' or host_key like '%aven.es' or host_key like '%gva.es'"
for r in c.execute("select host_key, name, has_expires, is_httponly from cookies where " + W).fetchall():
    print(r)
if '--borrar' in sys.argv:
    n = c.execute("delete from cookies where " + W).rowcount
    c.commit()
    print('BORRADAS', n)
