// El id de build del sitio (el `?v=<id>` que `naves:build` sella en cada URL de un módulo, scripts/build-id.mjs), visto
// desde el editor y sus Workers: la página dice cuando el ARCHIVO de uno de sus Workers es de otra publicación del
// sitio que el módulo de ella que lo arranca. Se compara un sello con otro, cada uno en los bytes de un archivo: el
// del módulo de la página con el de cada uno de los tres archivos de Worker, y el del coordinador del exacto con el de
// cada ayudante. NO se compara lo que esos archivos importan (JavaScript o `.wasm`) ni los módulos de la página entre
// sí: un Worker que arranca después de una publicación dentro de los 600 s desde que la pestaña cargó su archivo lo
// toma de la caché (el de antes) y puede traer un import de la publicación nueva; sus respuestas llevan el id de la
// página y nada lo dice. Corrido por la revisión de la pasada 18 en Chromium (su escenario `late`): 8 de 8 con un
// solo módulo, `park3d/autolayout.js`; ningún otro se probó. Lo que falta: docs/PORTING.md, «Lo que falta», 14.
//
// El sello arregla la caché del navegador, no el servidor: Pages guarda un solo árbol y su CDN no mira la query. Una
// página del editor que quedó abierta (o en la caché) a través de una publicación arranca un Worker con su id en la
// URL y recibe el archivo de la publicación nueva, con los módulos y el núcleo de esa: el park salía igual, armado
// por otra versión del generador que la de la página, sin que nada lo dijera (revisión de la pasada 18, G2 iv).
//
// Cada parte sabe su id sin que el build haga nada más, porque el build ya escribe el id en cada URL con que un módulo
// nombra un archivo del sitio:
// - un Worker: el de su archivo (`own`) es el sello de una URL que él mismo escribe con su propio nombre (un
//   `new URL` contra `import.meta.url`, como el de la página que lo arranca), y el que la página pidió (`asked`), el
//   de su `location`;
// - la página: el sello de la URL con que arranca cada Worker.
// Un Worker pedido con otro id que el de su archivo no trabaja: contesta cada pedido con `mixed` (`refusal`). Y cada
// respuesta de un Worker lleva el id de su archivo (`site`): la página lo compara con el suyo (`foreign`), así también
// ve el archivo de antes guardado bajo el sello nuevo, o uno anterior a esto, que no dicen nada. Ahí la página avisa
// una vez, con «Recargar la página» (`mixedNotice`); si después de recargar la mezcla es la misma, dice que la
// recarga no alcanzó y hasta cuándo (`STILL`; la marca que lo recuerda, en park-queues.js). Sin sello de un lado o
// del otro (un sitio sin sellar, un Worker de los tests) no hay con qué comparar y todo sigue como siempre.

/** El `v` de `url` (una URL o su texto), o null: sin sello, o sin URL. */
export function stampOf(url) {
  try {
    return new URL(String(url)).searchParams.get('v') || null;
  } catch {
    return null;
  }
}

/**
 * El sitio de un Worker: `asked`, el id con que la página lo pidió (el sello de su `location`); `own`, el de la
 * publicación de su archivo (el sello de una URL que el archivo escribe con su propio nombre); `mixed`, si son dos
 * publicaciones. Sin uno de los dos no se sabe.
 */
export function siteOf(asked, own) {
  const [a, o] = [stampOf(asked), stampOf(own)];
  return { asked: a, own: o, mixed: a !== null && o !== null && a !== o };
}

/**
 * El principio de lo que la página dice, y el error de un Worker que no trabaja (una página sellada que no sabe de
 * esto lo muestra en la línea de su error).
 */
export const MIXED = 'Hay una versión nueva del editor. Recarga la página para seguir.';
/** Lo mismo, con el dibujo ya escrito en el navegador. */
export const MIXED_SAVED = 'Hay una versión nueva del editor. Recarga la página para seguir: el dibujo está guardado.';
/**
 * Con el dibujo que no se pudo escribir: el aviso pide una recarga que pierde lo dibujado desde el último guardado
 * que sí entró, así que lo dice, con lo que la página muestra después de recargar. Acá, el dibujo guardado de antes.
 */
export const MIXED_UNSAVED = `${MIXED} El dibujo no se pudo guardar: al recargar vuelve el último que se guardó.`;
/**
 * Y sin ninguno guardado que se lea: el rectángulo con que el editor abre (`state.js`: `rectangleBuilding(15, 40)`;
 * el test compara las medidas de esta frase con las de ese).
 */
export const MIXED_NEVER =
  `${MIXED} El dibujo no se pudo guardar y no hay otro guardado: ` +
  'al recargar vuelve el rectángulo de 15 × 40 m con que abre el editor.';

/**
 * El principio del aviso que vuelve después de recargar con la misma mezcla que antes (`again` de `mixedNotice`): la
 * recarga no alcanzó. Vale en las dos formas de eso: el navegador guardó bajo el id nuevo un archivo de la
 * publicación anterior y lo da sin pedirlo hasta que vence (Pages: `max-age=600`), o el servidor todavía da la
 * página de antes (segundos). Recargar enseguida da lo mismo: dice hasta cuándo.
 */
export const STILL =
  'La recarga no alcanzó: todavía llega una copia anterior de una parte del editor, por hasta 10 minutos.';
/** Con el dibujo ya escrito en el navegador. */
export const STILL_SAVED = `${STILL} El dibujo está guardado; recarga otra vez pasado ese tiempo.`;
/** Con el dibujo que no se pudo escribir: lo mismo que dicen `MIXED_UNSAVED` y `MIXED_NEVER` de lo que vuelve. */
export const STILL_UNSAVED =
  `${STILL} Recarga otra vez pasado ese tiempo. ` +
  'El dibujo no se pudo guardar: al recargar vuelve el último que se guardó.';
export const STILL_NEVER =
  `${STILL} Recarga otra vez pasado ese tiempo. El dibujo no se pudo guardar y no hay otro guardado: ` +
  'al recargar vuelve el rectángulo de 15 × 40 m con que abre el editor.';

/** Lo que un Worker de otra publicación contesta al pedido de etiqueta `tag`, en vez de trabajar. */
export const refusal = (tag, site) => ({
  ...tag,
  ok: false,
  error: MIXED,
  mixed: { asked: site.asked, own: site.own },
  ms: 0,
});

/**
 * Lo que atiende los pedidos de un Worker del editor de sitio `site` (`siteOf`): `(msg, post)`. Cada cosa que sale
 * (la respuesta de `handle(msg, send)` y lo que mande antes por `send`) lleva el id de su archivo; el de otra
 * publicación contesta `refusal` con la etiqueta del pedido (`tagOf(msg)`) y no llama a `handle`.
 */
export function serve(site, handle, tagOf) {
  return async (msg, post) => {
    const send = m => post(site.own === null ? m : { ...m, site: site.own });
    if (site.mixed) send(refusal(tagOf(msg), site));
    else send(await handle(msg, send));
  };
}

/**
 * ¿`data`, lo que mandó un Worker, es de otra publicación que la de la página (`site`: el sello de la URL con que lo
 * arrancó)? También si no dice de cuál. Sin `site` no se mira.
 */
export const foreign = (site, data) => site != null && (data?.site ?? null) !== site;

/**
 * El aviso de la página, una sola vez por más que lo pidan (cada Worker de otra publicación lo pide): devuelve la
 * función que lo da, que dice si fue esta vez. Antes de mostrar nada escribe el dibujo (`save()`, que dice si pudo),
 * y `show(texto)` dice «el dibujo está guardado» solo si quedó escrito: el guardado solo del editor va 0,3 s después
 * de cada cambio, y la respuesta de un Worker que no trabaja llega antes. Si no se pudo escribir lo dice, con lo que
 * la página muestra al recargar: el último dibujo guardado, si hay uno que se lea (`kept()`), o el rectángulo con que
 * el editor abre. La función recibe la mezcla, `{ asked, own }` (el id de la página y el que contestó el Worker), y
 * `again(mezcla)` dice si es la misma que la página ya mostró antes de recargar: entonces el aviso es el de la
 * recarga que no alcanzó (`STILL`), con las mismas tres terminaciones. Sin `again`, o si no contesta que sí, el de
 * siempre.
 */
export function mixedNotice({ save, show, kept = () => false, again = () => false }) {
  let told = false;
  /** Lo que `ask` contesta, y un no si tira. */
  const yes = ask => {
    try {
      return ask() === true;
    } catch {
      return false;
    }
  };
  return pair => {
    if (told) return false;
    told = true;
    if (yes(() => again(pair))) {
      show(yes(save) ? STILL_SAVED : yes(kept) ? STILL_UNSAVED : STILL_NEVER);
      return true;
    }
    show(yes(save) ? MIXED_SAVED : yes(kept) ? MIXED_UNSAVED : MIXED_NEVER);
    return true;
  };
}

/**
 * Lo que `mixedNotice` le pide al estado del editor (`state.js`): escribir el dibujo, y si hay uno guardado que se
 * lea, que es el que la página muestra al recargar (`loadSaved() ?? el rectángulo`).
 */
export const savesOf = store => ({
  save: () => store.save?.(),
  kept: () => store.loadSaved?.() != null,
});
