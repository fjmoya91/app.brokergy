-- ============================================================================
-- El COMERCIAL de una oportunidad: a QUIÉN de la empresa del partner le llegan
-- los avisos comerciales de ESTA obra
-- ----------------------------------------------------------------------------
-- Caso de origen (Fran, 04/12/2026): en LOS SIETE HERMANOS DEL BONILLO hay
-- varias personas dadas de alta (Rufino y David, comerciales; Juanma,
-- ingeniero) y los avisos comerciales de cada obra les llegaban a todos o a
-- Rufino, aunque la obra la llevara otro. Ahora cada oportunidad puede llevar
-- marcado SU comercial —una de las personas de `contactos_notificacion` de su
-- partner— y los avisos comerciales de esa oportunidad y de su expediente le
-- llegan solo a él. Lo marcan el equipo interno y el propio partner desde su
-- sesión. Sin marcar, el reparto de siempre (regla 44).
--
-- Para poder apuntar a una persona, cada contacto lleva ahora un `id` ESTABLE
-- (`ct_xxxxxxxxxx`): antes el JSONB se reescribía entero al guardar la ficha y
-- la única forma de nombrar a alguien era su posición, que cambia al borrar o
-- reordenar. El backend (`buildContactosFields`) conserva el id al guardar y se
-- lo da a los contactos nuevos; este script se lo da a los que ya había.
--
-- Fecha: 2026-12-04
-- ============================================================================

-- Escalar: el listado lo lee sin tocar `datos_calculo` (regla 22). Sin FK: el
-- contacto vive dentro de un JSONB. Si la persona desaparece de la ficha, la
-- marca deja de casar con nadie y se vuelve al reparto de siempre.
ALTER TABLE public.oportunidades
    ADD COLUMN IF NOT EXISTS comercial_contacto_id TEXT;

COMMENT ON COLUMN public.oportunidades.comercial_contacto_id IS
    'id (ct_…) de la persona de prescriptores.contactos_notificacion que lleva esta obra: los avisos COMERCIALES de la oportunidad y de su expediente le llegan solo a ella. Vacío = reparto por roles de siempre.';

-- Un id estable para cada contacto que todavía no lo tenga. Solo se tocan las
-- fichas con algún contacto sin id; el orden del array se conserva.
UPDATE public.prescriptores p
SET contactos_notificacion = sub.nuevo
FROM (
    SELECT p2.id_empresa,
           jsonb_agg(
               CASE WHEN coalesce(t.e->>'id', '') <> '' THEN t.e
                    ELSE t.e || jsonb_build_object('id', 'ct_' || substr(md5(gen_random_uuid()::text), 1, 10))
               END
               ORDER BY t.ord
           ) AS nuevo
    FROM public.prescriptores p2,
         jsonb_array_elements(p2.contactos_notificacion) WITH ORDINALITY AS t(e, ord)
    WHERE jsonb_typeof(p2.contactos_notificacion) = 'array'
      AND jsonb_array_length(p2.contactos_notificacion) > 0
    GROUP BY p2.id_empresa
) sub
WHERE p.id_empresa = sub.id_empresa
  AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(p.contactos_notificacion) x
      WHERE coalesce(x->>'id', '') = ''
  );

-- Comprobación (debe salir 0):
--   SELECT count(*) FROM prescriptores p, jsonb_array_elements(p.contactos_notificacion) e
--   WHERE jsonb_typeof(p.contactos_notificacion) = 'array' AND coalesce(e->>'id','') = '';
