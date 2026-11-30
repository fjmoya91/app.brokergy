import { Building2, CloudOff, KeyRound, MapPinOff, RefreshCw, TriangleAlert, WifiOff } from 'lucide-react';
import { errorEnPalabras } from '../../logic/errorEnPalabras';
import { CONTROL_PRINCIPAL } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// Lo que ve en la VISTA SENCILLA quien abre una obra que todavía NO tiene plano
// (la «Traer la envolvente» de la vista completa), o cuyo plano no se ha podido
// preparar. Es lo primero que ve alguien nuevo: el mismo acabado que el resto de
// la vista (tarjeta centrada, iconos de `lucide-react`, 13–18 px) y frases que
// entiende un certificador, sin «motor», «contenedor» ni «geometría».
//
// Hace lo MISMO que `Arranque` de `EnvolventeView` (mismo `onTraer`, que ya va
// envuelto): solo cambia cómo se dice. El detalle técnico del fallo lo ve solo
// el equipo (`conDetalle`).
// ─────────────────────────────────────────────────────────────────────────────

const ICONO_FALLO = { conexion: WifiOff, catastro: CloudOff, sesion: KeyRound, nuestro: TriangleAlert, otro: TriangleAlert };

export function ArranqueSencillo({ rc, cargando, error, onTraer, retomando, conDetalle = false }) {
    const fallo = errorEnPalabras(error);
    const Icono = !rc ? MapPinOff : fallo ? ICONO_FALLO[fallo.tipo] : Building2;
    const titulo = !rc ? 'Esta obra no tiene referencia catastral'
        : fallo ? fallo.titulo
        : retomando ? 'Volviendo a abrir el plano'
        : 'Todavía no hay plano de esta casa';
    const texto = !rc
        ? 'El plano sale del Catastro con la referencia de la obra. Ponla en la ficha de la obra y vuelve a abrir esta pantalla.'
        : fallo ? fallo.texto
        : 'Lo preparamos con los datos del Catastro: cada planta con sus paredes ya medidas y orientadas. Después solo tienes que revisar las ventanas y las puertas.';
    const sinBoton = !rc || fallo?.tipo === 'sesion';
    return (
        <div className="flex h-full min-h-[420px] items-center justify-center p-6">
            <div role={fallo ? 'alert' : undefined}
                 className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-white/10
                            bg-bkg-surface p-6 text-center shadow-lg">
                <span className={`inline-flex h-12 w-12 items-center justify-center rounded-full
                                  ${fallo || !rc ? 'bg-amber-400/15 text-amber-400' : 'bg-brand/15 text-brand'}`}>
                    <Icono size={24} aria-hidden="true" />
                </span>
                <div>
                    <h2 className="text-[18px] font-bold leading-snug">{titulo}</h2>
                    <p className="mt-2 text-[13px] leading-relaxed text-white/60">{texto}</p>
                </div>
                {rc && (
                    <p className="text-[12px] text-white/45">
                        Referencia catastral <span className="select-all font-mono text-white/70">{rc}</span>
                    </p>
                )}
                {!sinBoton && (
                    <button type="button" onClick={onTraer} disabled={cargando} className={CONTROL_PRINCIPAL}>
                        <RefreshCw size={16} aria-hidden="true" className={cargando ? 'animate-spin' : ''} />
                        {cargando ? 'Preparando el plano…' : fallo ? 'Volver a intentarlo' : 'Preparar el plano'}
                    </button>
                )}
                {!sinBoton && !fallo && (
                    <p className="text-[12px] text-white/45">Tarda entre veinte segundos y un minuto.</p>
                )}
                {conDetalle && error && (
                    <details className="w-full text-left text-[12px] text-white/50">
                        <summary className="cursor-pointer">Detalle (solo lo ve el equipo)</summary>
                        <p className="mt-1 break-words">{error}</p>
                    </details>
                )}
            </div>
        </div>
    );
}

export default ArranqueSencillo;
