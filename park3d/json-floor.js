/**
 * Cuánto va a medir, como mínimo, lo que `JSON.stringify` escribe de un valor, sin escribirlo.
 *
 * El núcleo rechaza sin leerlo un texto de más de `MAX_TEXT` bytes (la regla del rango, docs/ESQUEMA.md, «Cuánto
 * entra»), pero la API de objetos escribe el texto antes de pasárselo: con un layout de un millón de zonas eran 6,2 s
 * y 1,7 GB antes del rechazo, y con tres millones `JSON.stringify` no volvía (tercera revisión de rt4-walk-speed).
 * Con esta cuenta el envoltorio (`core.ts`) lo rechaza antes de escribirlo.
 *
 * Interno: no es una entrada del paquete.
 */
/** La cota del texto de una entrada del núcleo (`MAX_TEXT` de `park3d_model::range`), en bytes. */
export const MAX_TEXT = 4 * 1024 * 1024;
/**
 * Una cota por lo bajo de los bytes de `JSON.stringify(value)`: nunca más que lo que mide el texto (así no se rechaza
 * nada que el núcleo aceptaría). Deja de contar apenas pasa de `cap` y devuelve lo que lleva (más que `cap`): el
 * trabajo es a lo sumo un paso por cada byte de `cap`, más las claves que `JSON.stringify` tampoco escribe.
 *
 * Lo que cuenta: de un número, un booleano o `null`, 1; de un texto y de cada clave, sus unidades UTF-16 (en UTF-8
 * no son menos bytes, y escapar solo agrega) y sus comillas; de una lista, los corchetes, las comas y al menos un
 * byte por elemento; de un objeto, las llaves y los dos puntos de cada clave que se escribe. Lo que `JSON.stringify`
 * no escribe (una clave en `undefined`, una función, un símbolo) no suma, y lo que trae su `toJSON` (una fecha)
 * tampoco, porque no se sabe qué va a dar. Una lista tipada se escribe como un objeto con sus índices de clave: 4
 * bytes por elemento como mínimo, sin recorrerla. Un valor que se contiene a sí mismo pasa de cualquier `cap` (y
 * `JSON.stringify` lo hubiera rechazado igual, con otro mensaje).
 */
export function jsonFloor(value, cap) {
    let n = 0;
    const stack = [value];
    while (stack.length > 0 && n <= cap) {
        const v = stack.pop();
        if (typeof v === 'string')
            n += v.length + 2;
        else if (v === null || typeof v !== 'object')
            n += 1;
        else if (typeof v.toJSON === 'function')
            continue;
        else if (v instanceof String)
            n += v.length + 2;
        else if (v instanceof Number || v instanceof Boolean)
            n += 1;
        else if (ArrayBuffer.isView(v))
            n += 2 + 4 * (v.length ?? 0);
        else if (Array.isArray(v)) {
            // los corchetes y las comas; y cada elemento suma al menos 1 cuando le toca: una lista con más elementos que
            // lo que queda ya pasó, sin recorrerla (ni apilarla)
            n += v.length + 1;
            if (v.length > cap - n)
                n = cap + 1;
            else
                for (let i = 0; i < v.length; i++)
                    stack.push(v[i]);
        }
        else {
            n += 2;
            for (const k of Object.keys(v)) {
                const x = v[k];
                if (x === undefined || typeof x === 'function' || typeof x === 'symbol')
                    continue;
                // (lo que trae `toJSON` puede dar `undefined`, y entonces la clave no se escribe)
                if (x !== null && typeof x === 'object' && typeof x.toJSON === 'function')
                    continue;
                n += k.length + 3;
                if (n > cap)
                    break;
                stack.push(x);
            }
        }
    }
    return n;
}
//# sourceMappingURL=json-floor.js.map