// Prueba de las FRASES del asistente con nombres de persona (vista sencilla de
// la envolvente, 2026-11-30): textoConNombres, diccionarioNombres,
// conComaDecimal y codigosQueSeFueron, en logic/nombresHumanos.js.
// Uso: node implementation/backend/scripts/test_nombres_en_frases.mjs
import {
    diccionarioNombres, textoConNombres, conComaDecimal, codigosQueSeFueron,
} from '../../frontend/src/features/cee-envolvente/logic/nombresHumanos.js';

let fallos = 0;
const igual = (a, b, que) => {
    const bien = a === b;
    console.log(`${bien ? '  ✓' : '  ✗'} ${que}${bien ? '' : `\n      sale:   ${a}\n      espera: ${b}`}`);
    if (!bien) fallos++;
};

const muros = {
    FBE1: { id: 'FBE1', planta: 'PB', tipo: 'FACHADA', orientacion: 'E',
            huecos: [{ nombre: 'V1' }, { nombre: 'V3' }, { nombre: 'P1' }] },
    FBN1: { id: 'FBN1', planta: 'PB', tipo: 'FACHADA', orientacion: 'N', huecos: [{ nombre: 'V11' }] },
    FBN2: { id: 'FBN2', planta: 'PB', tipo: 'FACHADA', orientacion: 'N', huecos: [] },
    MBO1: { id: 'MBO1', planta: 'PB', tipo: 'MEDIANERA', orientacion: 'O', huecos: [] },
    FBS1: { id: 'FBS1', planta: 'PB', tipo: 'FACHADA', orientacion: 'S', nombre_manual: 'CALLE MAYOR', huecos: [] },
    CU1:  { id: 'CU1', planta: 'PB', tipo: 'FACHADA', orientacion: 'S', huecos: [{ nombre: 'L2' }] },
};
const dic = diccionarioNombres(muros, null, ['V12']);

console.log('Diccionario');
igual(dic.paredes.get('FBE1'), 'Fachada este', 'pared con su nombre de persona');
igual(dic.paredes.has('FBS1'), false, 'el nombre escrito por una persona no se toca');
igual(dic.huecos.has('V11') && dic.huecos.has('V12'), true, 'huecos del plano y los recién propuestos');

console.log('Frases');
igual(textoConNombres('La FBE1 tiene dos ventanas más.', dic), 'La fachada este tiene dos ventanas más.',
      'el ejemplo del encargo');
igual(textoConNombres('FBE1 tiene dos ventanas.', dic), 'Fachada este tiene dos ventanas.',
      'mayúscula si abre la frase');
igual(textoConNombres('Hecho. FBN2 da al patio.', dic), 'Hecho. Fachada norte 2 da al patio.',
      'mayúscula tras un punto');
igual(textoConNombres('¿FBN1 o FBN2?', dic), '¿Fachada norte o fachada norte 2?', 'tras «¿» y en mitad');
igual(textoConNombres('Muevo el V3 a la FBN1.', dic), 'Muevo la ventana 3 a la fachada norte.',
      '«el V3» → «la ventana 3»');
igual(textoConNombres('Quito la V3.', dic), 'Quito la ventana 3.', '«la V3» → «la ventana 3»');
igual(textoConNombres('El ancho del P1 es 0,90.', dic), 'El ancho de la puerta 1 es 0,90.', '«del P1» → «de la puerta 1»');
igual(textoConNombres('Paso el V1 al FBN1.', dic), 'Paso la ventana 1 a la fachada norte.', '«al FBN1» → «a la fachada norte»');
igual(textoConNombres('El L2 va en la cubierta.', dic), 'El lucernario 2 va en la cubierta.', 'lucernario: masculino');
igual(textoConNombres('V11 y V1 son de PVC.', dic), 'Ventana 11 y ventana 1 son de PVC.',
      'palabras enteras: «V1» no toca «V11»');
igual(textoConNombres('La V7 no existe.', dic), 'La V7 no existe.', 'un hueco que no está en el plano se deja');
igual(textoConNombres('FBE10 y XFBE1 no son nada.', dic), 'FBE10 y XFBE1 no son nada.', 'un código dentro de otro no se toca');
igual(textoConNombres('La CALLE MAYOR y la MBO1.', dic), 'La CALLE MAYOR y la medianera oeste.',
      'lo propio, tal cual; lo demás, en minúscula');
igual(textoConNombres('Nueva ventana V12 en FBE1', dic), 'Nueva ventana ventana 12 en fachada este',
      'el recién propuesto también');
igual(textoConNombres('', dic), '', 'vacío');
igual(textoConNombres('La FBE1', null), 'La FBE1', 'sin diccionario, tal cual');

console.log('Números y códigos');
igual(conComaDecimal('Ventana 11 nueva en Fachada este: 1.30×1.30 m'), 'Ventana 11 nueva en Fachada este: 1,30 × 1,30 m',
      'coma decimal y «×» con aire');
igual(codigosQueSeFueron('Nueva ventana V11 en FBE1: 1.30×1.30 m', 'Ventana 11 nueva en Fachada este').join(' · '),
      'V11 · FBE1', 'los códigos que ya no se dicen');
igual(codigosQueSeFueron('V3: CALLE MAYOR', 'Ventana 3: CALLE MAYOR').join(' · '), 'V3', 'lo que sigue dicho no se repite');

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
