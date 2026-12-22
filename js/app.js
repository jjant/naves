// Visor de una nave (sim.html?id=<id>): la interfaz de jjant.github.io/naves sobre createPark() de park3d, con el motor
// Rust (Bevy + WebGPU: el .wasm de rust/pkg y sus assets de rust/assets, que copia build.mjs junto a la página).
// El 3D (escena, luz, gente, cámaras, cine) es del paquete; acá va lo que dibuja la página: cabecera, barra de vistas,
// recorrido, modo a pie con joystick, etiquetas (park.labels + park.project()), ficha con el plano acotado y las
// fotos del anuncio, galería de renders de Cycles con visor 360° y «Foto realista» de cada vista. Solo usa la API de
// `Park` (nada del motor por dentro).
// Parámetros: id, view, src (layout a leer; o el layout entero en `#layout=…`, layout-link.js), people=0 / life=0 (sin gente), photos (abre la galería), baked=0 / baked=1
// (sin la luz horneada de Cycles / pedirla aunque el índice no la liste: por defecto va en las naves con un bake al día;
// lm=<carpeta dentro de rust/assets>, otra carpeta), hoy=1 (la
// nave como está hoy, el botón «La nave como está hoy»: `fitout: false` del layout), fps=1 (el medidor de cuadros
// por segundo y ms por cuadro, ver fps.js), upscaler=fsr|browser (cómo se sube a la pantalla una escala de render < 1:
// FSR 1 o el navegador estirando, para compararlos a ojo), scale=0.75 (la escala de render fija, de 0,25 a 1, en vez
// del gobernador; `auto` es el de siempre) y sky=clear|overcast (el cielo: sin él, el del día de las fotos del anuncio,
// el `sky` del layout, en la nave de hoy, y el despejado con la propuesta).
import { engineGone, instrument, showFps } from './fps.js?v=543ea68ebf08';
import { fillSheet } from './sheet.js?v=543ea68ebf08';
import { covers, layer, onLayers } from './layers.js?v=543ea68ebf08';
import { openPano } from './pano.js?v=543ea68ebf08';
import { layoutFromHash, otherLayout } from './layout-link.js?v=543ea68ebf08';
import {
  errorNotice,
  pageError,
  painted,
  parkStalled,
  sheetNotice,
  statusCard,
  whileRunning,
} from './engine-stopped.js?v=543ea68ebf08';
import { tourWait } from './tour-wait.js?v=543ea68ebf08';

const q = new URLSearchParams(location.search);
const id = q.get('id') || 'montigala';
// el paquete sin esperarlo (su núcleo, ~0,5 MB, se importa con await al nivel del módulo): así el plano se pide a la
// vez, no después; sim.html ya pidió con `modulepreload`/`preload` el paquete y el motor (build.mjs)
const PARK3D = import('@snowpark-bcn/park3d');
PARK3D.catch(() => {}); // el error lo ve `main`, al esperarlo
const FPS = q.get('fps') === '1';
const UPSCALER = q.get('upscaler');
const SCALE = q.get('scale');
/**
 * La óptica del cine desde `?lens=` (para medir lo que cuesta, docs/PERF.md): `0` ninguna, `dof` o `blur` solo esa;
 * sin el parámetro (o con otro valor), las dos, como siempre.
 */
const LENS = { 0: [false, false], none: [false, false], dof: [true, false], blur: [false, true] }[q.get('lens') ?? ''];
const SKY = q.get('sky');
/**
 * `?people=plain`: la gente sin el campo de luz de la nave (`light.plainPeople`: la ropa, la piel y el pelo solo con
 * la luz de Bevy, sin leer el campo), para medir en la GPU lo que cuesta (`…&fps=1&people=plain` contra `…&fps=1`,
 * docs/PERF.md). No es un modo del sitio: la gente sale más oscura.
 */
const PLAIN_PEOPLE = q.get('people') === 'plain';
/**
 * `?bounce=plain`: el rebote de la nave sola, con un solo color (`light.plainBounce`: sin los LED ni los tabiques de
 * los recintos y sin las dos lecturas del color de cada lugar en el sombreador), para medir en la GPU lo que cuesta
 * (`…&fps=1&bounce=plain` contra `…&fps=1`, docs/PERF.md). No es un modo del sitio: los recintos salen más fríos.
 */
const PLAIN_BOUNCE = q.get('bounce') === 'plain';
/**
 * `?leds=plain`: la luz directa de los paneles y las tiras LED cruzando tabiques, recintos y forjados
 * (`light.plainLeds`: sin la cuenta contra las cajas de los recintos en el sombreador), para medir en la GPU lo que
 * cuesta (`…&fps=1&leds=plain` contra `…&fps=1`, docs/PERF.md). No es un modo del sitio: los recintos salen más claros.
 */
const PLAIN_LEDS = q.get('leds') === 'plain';
/**
 * `?mat=plain`, `?shade=plain` y `?ceilings=plain`: la luz directa de la propuesta de antes de `o14-direct`, cada cosa
 * por separado (`light.plainMat`: la manta y el césped sin lo que su relieve se queda de la luz; `light.plainShade`:
 * los lucernarios sin la sombra de lo que se dibuja debajo ni la luz que entra bajo los forjados por su canto;
 * `light.plainCeilings`: los lucernarios de un falso techo con la luz de uno de la cubierta), para medir en la GPU y
 * al cargar lo que cuestan (`…&fps=1&shade=plain` contra `…&fps=1`, docs/PERF.md). No son modos del sitio: la nave
 * sale más clara.
 */
const PLAIN_MAT = q.get('mat') === 'plain';
const PLAIN_SHADE = q.get('shade') === 'plain';
const PLAIN_CEILINGS = q.get('ceilings') === 'plain';
/**
 * `?lamps=shade`: las campanas del tercer tramo de `o14-direct` (`light.lampShade`: su luz con la sombra de lo que se
 * dibuja debajo, en el rebote y en lo que se ve, y bajo los forjados lo que entra por su canto), apagadas de fábrica
 * (docs/PORTING.md), para medir lo que cuesta su sombra al cargar y en la GPU (`…&fps=1&lamps=shade` contra
 * `…&fps=1`, docs/PERF.md). No es un modo del sitio.
 */
const LAMP_SHADE = q.get('lamps') === 'shade';
/**
 * `upscaler`, `renderScale`, `light.sky`, `light.plainPeople`, `light.plainBounce`, `light.plainLeds`,
 * `light.plainMat`, `light.plainShade`, `light.plainCeilings` y `light.lampShade` de createPark desde `?upscaler=`,
 * `?scale=`, `?sky=`, `?people=plain`, `?bounce=plain`, `?leds=plain`, `?mat=plain`, `?shade=plain`, `?ceilings=plain`
 * y `?lamps=shade` (lo que no sirve se ignora).
 */
const renderOptions = () => {
  const o = {};
  if (SKY === 'clear' || SKY === 'overcast') o.light = { sky: SKY };
  if (PLAIN_PEOPLE) o.light = { ...o.light, plainPeople: true };
  if (PLAIN_BOUNCE) o.light = { ...o.light, plainBounce: true };
  if (PLAIN_LEDS) o.light = { ...o.light, plainLeds: true };
  if (PLAIN_MAT) o.light = { ...o.light, plainMat: true };
  if (PLAIN_SHADE) o.light = { ...o.light, plainShade: true };
  if (PLAIN_CEILINGS) o.light = { ...o.light, plainCeilings: true };
  if (LAMP_SHADE) o.light = { ...o.light, lampShade: true };
  if (UPSCALER === 'fsr' || UPSCALER === 'browser') o.upscaler = UPSCALER;
  const s = Number(SCALE);
  if (SCALE === 'auto') o.renderScale = 'auto';
  else if (SCALE && s >= 0.25 && s <= 1) o.renderScale = s;
  return o;
};
const TOUCH = matchMedia('(pointer: coarse)').matches; // solo interfaz (joystick, etiquetas): el render es siempre ultra
// el motor Rust: el módulo de wasm-bindgen (el .wasm va al lado) y la carpeta de los assets para Bevy
const WASM = new URL('rust/pkg/park3d_web.js?v=543ea68ebf08', location.href);
const RUST_ASSETS = new URL('rust/assets/', location.href).href;
const $ = s => document.querySelector(s);

/**
 * El cartel del medio (js/engine-stopped.js): `setStatus`, el texto y, si se sabe, la barra de avance (`done` de 0 a 1;
 * sin ella, la barra se va); `flash`, un aviso que se va solo a los 4 s (si no lo reemplazó otro); y `showStopped`,
 * que con el error del motor detenido (un pánico, un error del render, la GPU perdida) deja el aviso sin el texto
 * técnico y con el botón de recargar, para quedarse, y devuelve true (con cualquier otro error no hace nada: false).
 * El cartel es del lugar del 3D, el de un park que se detuvo como el de una carga que falló: queda debajo de la
 * ficha, la galería y el visor 360°, que son lo que le queda a quien mira (una capa que tapa la página lo deja inerte
 * y sin dibujar; al cerrarla se ve de nuevo). Con la ficha al lado va en lo que se ve del 3D; donde su texto no
 * entra ahí (sim.html) queda su botón solo, y el cartel que no lleva botón no dibuja nada hasta que la ficha se cierra.
 * El del avance de la carga lleva ahí su barra, y su texto desde donde entra entero. Un aviso con el mensaje de un
 * error (`flash`, y el de un error del park que no lo detiene: `card.note`) no se dibuja ahí ni debajo de una capa:
 * el de 4 s los cuenta desde que se ve (`card.seen`, con cada cambio de las capas o del tamaño de la ventana).
 * Con `live` (el error es del park que ya estaba en pantalla: su evento `error`, el rechazo de un `setLayout`) el
 * plazo vencido (`timeout`) es también un motor detenido, con el mismo cartel: el park no avanzó en un minuto con la
 * página animada. Su texto técnico, que el motor no llegó a escribir, va a la consola una vez.
 * Con `load` (el error es el de la carga: la página no llegó a tener su park) cada motivo va con su frase llana y lo
 * que se puede hacer (recargar, volver a la lista de naves, o ver la ficha y las fotos si falta WebGPU: `photos` dice
 * cuáles tiene la nave, y `sheet` si la ficha se pudo armar); el texto técnico lo escribe en la consola quien atrapa
 * la carga.
 * En los que llevan un botón, el foco queda en él; si el cartel salió debajo de una capa que tapa el 3D (inerte, sin
 * dibujar), se lo da cuando la capa se cierra, o deja de taparlo, y vuelve a estar a la vista (`focusCard`). En los
 * que no llevan botón el foco no se mueve: queda donde estaba (al cargar, en la página), y lo
 * primero que encuentra Tab son los botones de arriba, «Fotos» y «Ficha», que son los que la frase nombra.
 * `stopped` dice si ya lo mostró: lo que la página hace sola en cada cuadro corre hasta ahí (`whileRunning`), y los
 * botones no le piden nada más al park.
 */
const card = statusCard(
  { status: $('#status'), text: $('#statusText'), bar: $('#statusBar'), said: $('#statusSaid') },
  undefined,
  undefined,
  // ¿el cartel se dibuja? No debajo de una capa que tapa el 3D (inerte), ni un aviso donde la ficha al lado no le
  // deja lugar a un texto cualquiera (sim.html): el aviso de 4 s que sale ahí espera a verse (`card.seen`)
  () => !$('#status').hasAttribute('inert') && getComputedStyle($('#status')).visibility !== 'hidden',
);
const { set: setStatus, flash, stopped } = card;
/**
 * Lo que la página deja como estaba al salir el cartel del motor detenido: lo que el modo del park le había puesto
 * (`sync`, en `main`; sin park todavía, nada).
 */
let onStopped = () => {};
const showStopped = (error, live = false, load = false, photos = false, sheet = true) => {
  const first = !stopped();
  if (!card.showStopped(error, live, load, photos, sheet)) return false;
  if (FPS) engineGone(); // el medidor de ?fps=1 suelta el dispositivo del motor
  // el aviso de las texturas que seguían llegando: lo saca el avance de la última, y un motor detenido no avisa más
  $('#stream').hidden = true;
  onStopped();
  focusCard();
  if (first && !load && parkStalled(error)) console.error(error.message);
  return true;
};
/** ¿El cartel le debe el foco a su botón? (Salió con una capa encima: se lo da cuando vuelve a estar a la vista.) */
let focusOwed = false;
/**
 * El foco, al botón del cartel; con el cartel debajo de una capa que tapa el 3D (inerte: no se dibuja), queda debido.
 * Con la ficha al lado el cartel está a la vista en lo que se ve del 3D, y el foco va a su botón.
 */
function focusCard() {
  const status = $('#status');
  focusOwed = status.hasAttribute('inert') || getComputedStyle(status).visibility === 'hidden';
  if (!focusOwed) card.focusAction();
}
onLayers(() => {
  if (focusOwed) focusCard();
  card.seen();
});
/**
 * Lo que la carga ya tiene cuando falla: el plano, la ficha (`sheet()` la arma si no lo estaba y dice si se pudo: sin
 * plano no hay), las fotos de Cycles de la nave (o null), y el park y sus etiquetas si lo que falló vino con el park
 * ya creado.
 */
const got = {
  layout: false,
  sheet: () => Promise.resolve(false),
  renders: Promise.resolve(null),
  park: null,
  labels: null,
};
/**
 * La carga falló y no hay park: lo que lo maneja no se dibuja (los botones de la nave como está hoy, las etiquetas, a
 * pie, el recorrido y el cine, las vistas, la ayuda del teclado y el aviso de las texturas), para que no queden
 * botones que no hacen nada alrededor del aviso. La ficha y las fotos no dependen del park y se quedan; sin el plano
 * (`sheet` en false) tampoco hay ficha, y su botón se va con los demás.
 */
const noPark = sheet => {
  for (const s of ['#todayBtn', '#labelsBtn', '#mode', '#tourBtn', '#cineBtn', '#hint', '#viewPhoto', '#stream'])
    $(s).hidden = true;
  $('#views').replaceChildren();
  if (!sheet) $('#sheetBtn').hidden = true;
};
/** Lo que dé `p`, o null si a los 2 s no llegó: el aviso de una carga que falló no espera más a saber de las fotos. */
const soon = p => Promise.race([p, new Promise(done => setTimeout(done, 2000, null))]);
/** El visor 360° de una foto de Cycles: mientras está abierto el park se pausa (ni dibuja ni simula), si lo hay. */
const pano = (url, title) =>
  openPano(url, title, {
    pause: () => {
      got.park?.pause(true);
      got.labels?.pause(true);
    },
    resume: () => {
      got.park?.pause(false);
      got.labels?.pause(false);
    },
  });
/**
 * El avance de createPark en el cartel: la descarga del motor (bytes) y después las texturas (bytes de las cercanas
 * hasta que se ven; el resto sigue llegando con la nave en pantalla, abajo a la derecha).
 */
const onProgress = p => {
  if (p.stage === 'renderer' && p.total) setStatus(p.message, p.loaded / p.total);
  else if (p.stage === 'textures' && p.textures?.near) setStatus(p.message, p.textures.nearReady / p.textures.near);
  else if (p.stage === 'textures' && p.textures?.bytes) setStatus(p.message, p.textures.bytesReady / p.textures.bytes);
  else setStatus(p.message);
};
/** Las texturas que siguen llegando con la nave ya en pantalla: un aviso chico abajo a la derecha, hasta la última. */
const streamEl = $('#stream');
const streaming = p => {
  // (un avance que venía en camino no lo vuelve a poner al lado del cartel del motor detenido)
  if (stopped()) return;
  streamEl.textContent = p.message;
  streamEl.hidden = !p.message || !!p.textures?.done;
};
/** Lo que pesa el .wasm del motor (lo anota build.mjs en el preload de sim.html): el total de su descarga. */
const WASM_BYTES = Number(document.querySelector('link[data-wasm-bytes]')?.getAttribute('data-wasm-bytes')) || 0;

/** El layout de `src` o el de la nave `id` en data/. */
async function fetchLayout() {
  const res = await fetch(q.get('src') || `data/${id}.json`, { cache: 'no-store' });
  // la que no está (o ya no está) es una dirección que no es de una nave; cualquier otra respuesta, una descarga fallida
  if (res.status === 404 || res.status === 410)
    throw pageError('nave', `no está el plano de «${id}» (HTTP ${res.status})`);
  if (!res.ok) throw new Error(`el plano de «${id}» no bajó (HTTP ${res.status})`);
  return res.json();
}

async function main() {
  // el id va a rutas y a atributos: solo los de las naves (minúsculas, cifras y guiones)
  if (!/^[a-z0-9-]+$/.test(id)) throw pageError('nave', `id de nave no válido: «${id}»`);
  setStatus('Cargando el plano…');
  // a la vez que el plano: el índice de la luz horneada es un JSON chico
  const bakedP = bakedLightmaps(id);
  // `#layout=…`: el layout entero en la URL, comprimido (el de «Abrir en el visor» del editor, js/layout-link.js)
  const linked = layoutFromHash(location.hash)?.catch(e => {
    // el enlace llegó cortado o dañado: recargar da lo mismo
    throw pageError('link', `el diseño del enlace no se puede leer: ${e?.message ?? e}`);
  });
  const L = await (linked ?? fetchLayout());
  // la nave como está hoy (`fitout: false`): sin el park ni lo que la propuesta pone en la nave, con sus luminarias
  let today = q.get('hoy') === '1';
  const layoutFor = on => (on ? { ...L, fitout: false } : L);
  got.layout = true;
  // las fotos de Cycles no necesitan el motor: si la carga falla, la galería se arma igual
  const renders = loadRenders(id);
  got.renders = renders;
  document.title = `${L.name} · simulador 3D · Snowpark Barcelona`;
  $('#name').textContent = L.name;
  $('#city').textContent = `${L.city || ''}${L.rank ? ` · puesto ${L.rank}` : ''}${L.score ? ` · ${L.score}/100` : ''}`;

  // ------- ficha (no depende del 3D: se puede abrir mientras carga; se arma la primera vez que se abre) -------
  let sheet = null;
  // una capa de la página (js/layers.js): Esc la cierra. Donde tapa el park entero (una ventana de menos de 700 px:
  // ahí mide el ancho de la página, sim.html) es modal, como la galería, y el teclado es suyo; donde lo deja a la
  // vista es un panel al lado, y el park se sigue manejando con el teclado mientras el foco no esté dentro de ella
  const sheetLayer = layer($('#sheet'), {
    show: () => document.body.classList.add('sheet-open'),
    hide: () => document.body.classList.remove('sheet-open'),
    modal: () => covers($('#sheet'), $('#stage')),
  });
  // la ficha, armada una vez: si se pudo. La que no se arma lo dice llano (el texto técnico, a la consola) y se
  // intenta de nuevo la próxima vez que se abra
  const buildSheet = () =>
    (sheet ??= fillSheet($('#sheetBody'), L).then(
      () => true,
      e => {
        console.error(e);
        sheet = null;
        $('#sheetBody').textContent = sheetNotice(e);
        return false;
      },
    ));
  got.sheet = buildSheet;
  const openSheet = () => {
    void buildSheet();
    sheetLayer.toggle();
  };
  $('#sheetBtn').onclick = openSheet;
  $('#closeSheet').onclick = () => sheetLayer.close();
  // después de la ficha: si el paquete no baja, la ficha ya se puede abrir
  const { createPark } = await PARK3D;

  // ------- el park -------
  const people = q.get('people') !== '0' && q.get('life') !== '0';
  const canvas = /** @type {HTMLCanvasElement} */ ($('#park'));
  if (FPS) instrument(); // antes de crear el park: cuenta desde el primer cuadro
  let ready = false;
  const baked = await bakedP;
  const park = await createPark(canvas, {
    layout: layoutFor(today),
    engine: 'rust',
    wasm: WASM,
    // `rustAssets` es la carpeta de Bevy; `assets` (la del motor JS, obligatoria en el tipo) apunta a la misma
    assets: RUST_ASSETS,
    rustAssets: RUST_ASSETS,
    view: q.get('view') || 'maqueta',
    people,
    ...renderOptions(),
    ...(baked ? { lightmaps: q.get('lm') || 'lightmaps/' } : {}),
    // la nave se entrega con las texturas que se ven desde la vista inicial; el resto (y la gente) llega después
    ready: 'near',
    wasmBytes: WASM_BYTES,
    onProgress: p => {
      // para las herramientas (load-time.mjs: cuándo estuvieron las cercanas), como `__ready`
      if (p.textures) window.__textures = p.textures;
      if (!ready) onProgress(p);
      else if (p.stage === 'textures') streaming(p);
    },
  });
  ready = true;
  got.park = park;
  if (LENS) park.cinemaLens(LENS[0], LENS[1]);
  setStatus('');
  if (FPS) showFps(park, canvas, stopped);
  park.on('error', ({ error }) => showStopped(error, true) || card.note(errorNotice(error).text));
  /**
   * Una orden al park desde un botón o el joystick. Con el cartel del motor detenido puesto no se le pide nada: uno
   * caído contesta cada orden con ese mismo error, y uno que no avanza (el plazo vencido) la dejaría esperando detrás
   * del cartel. Si el park contesta con el error del motor detenido, el cartel lo dice y queda, así que no sale además
   * como un error sin atrapar en la consola. Cualquier otro error sigue su camino.
   */
  const order = fn => {
    if (stopped()) return;
    try {
      fn();
    } catch (e) {
      if (!showStopped(e)) throw e;
    }
  };

  // ------- vistas, a pie, recorrido y cine -------
  const chips = $('#views');
  // las vistas del park (cambian con «La nave como está hoy»: sin park no hay plataforma, pista ni zonas)
  const fillChips = () => {
    chips.replaceChildren();
    for (const v of park.views) {
      const b = document.createElement('button');
      b.textContent = v.title;
      b.dataset.name = v.name;
      // la vista va al park ya, también mientras el otro se arma (el que llega la conserva). En ese rato retira lo
      // guardado (`wish`, abajo): es la última pulsación, y con el park armado una ficha saca el recorrido, el cine y,
      // si es de órbita, al que camina. Sin esto, «A pie» y después una ficha terminaba a pie en la entrada, no en la
      // vista apretada última (revisión, L24-3)
      b.onclick = () =>
        order(() => {
          if (switching) wish = null;
          park.goTo(v);
          if (switching) sync();
        });
      chips.appendChild(b);
    }
  };
  fillChips();
  const photoBtn = $('#viewPhoto');
  const RENDERS = new Map();
  const syncPhoto = () => {
    // las fotos de Cycles son del park: la nave de hoy no tiene
    const v = today || park.mode === 'tour' || park.mode === 'cinema' ? null : park.view;
    const r = v && RENDERS.get(v.name);
    const p = v && RENDERS.get(v.name + '-360');
    photoBtn.hidden = !r && !p;
    if (!v || (!r && !p)) return;
    photoBtn.textContent = p ? 'Foto 360° realista' : 'Foto realista';
    photoBtn.onclick = () =>
      p ? pano(`renders/${id}/${p.file}`, p.title || v.title) : window.open(`renders/${id}/${r.file}`, '_blank');
  };
  // «La nave como está hoy» y vuelta (más abajo): mientras el park se arma el motor todavía tiene el layout de antes,
  // y lo que se le pide ahí es del park que se va (la nave de hoy, además, no tiene pista: ni cine ni recorrido).
  // «Cine», «▶ Recorrido» y «A pie» apretados en ese rato se perdían sin aviso. La página guarda uno solo, el de la
  // última pulsación (`wish`: el modo que se quiere con el park armado), lo dibuja en su botón y lo pide cuando el
  // park está; apretado otra vez, se retira, y una ficha apretada después también lo retira (`fillChips`, arriba). C y
  // Esc van al mismo lugar (`switchKeys`, abajo)
  let switching = false;
  /** @type {'walk' | 'tour' | 'cinema' | 'orbit' | null} */
  let wish = null;
  /** Lo pedido, para lo que un botón dice y hace: lo guardado mientras el park se arma y, si no hay, lo del park. */
  const wanted = () => (switching && wish) || park.modeAsked;
  /**
   * Una pulsación mientras el park se arma: se queda con `mode`, o lo retira si ya era lo que se quería (a pie desde
   * antes del cambio, retirarlo es querer la maqueta).
   */
  const keep = mode => {
    if (wanted() !== mode) wish = mode;
    else wish = park.modeAsked === mode ? 'orbit' : null;
    sync();
  };
  const sync = () => {
    const mode = park.mode;
    for (const b of chips.children) b.classList.toggle('on', mode !== 'tour' && b.dataset.name === park.view?.name);
    // lo que dice qué va a hacer un botón que cambia de modo (el texto de «A pie»/«Maqueta», lo apretado de «Cine»)
    // va con lo pedido, que es sobre lo que la pulsación actúa; lo que se dibuja sobre el canvas (el cartel de a pie,
    // las bandas del cine, las etiquetas), con el modo de la imagen. El del recorrido dice lo pedido con su
    // «Preparando…» (js/tour-wait.js), y lo marcado sigue al recorrido que se ve. Mientras el park se arma, los tres
    // dicen lo guardado
    const asked = wanted();
    // con el motor detenido no hay nada en marcha: detrás del cartel ni «Recorrido» ni «Cine» quedan marcados, y la
    // página sale de lo que el modo le había puesto (el cine le saca las barras, que son por donde se llega a la
    // ficha y a las fotos; a pie deja el cartel de las teclas y el joystick)
    const running = !stopped();
    $('#mode').textContent = asked === 'walk' ? 'Maqueta' : 'A pie';
    $('#tourBtn').classList.toggle('on', running && (switching ? wish === 'tour' : mode === 'tour'));
    $('#cineBtn').classList.toggle('on', running && asked === 'cinema');
    document.body.classList.toggle('walking', running && mode === 'walk');
    document.body.classList.toggle('touring', running && mode === 'tour');
    document.body.classList.toggle('cine', running && mode === 'cinema');
    syncPhoto();
  };
  park.on('view', sync);
  park.on('mode', sync);
  park.on('modeAsked', sync);
  // lo que un botón cambia o cancela es lo pedido (`park.modeAsked`), no lo que se ve (`park.mode`, que cambia con el
  // cuadro que lo muestra, y un corte de cámara espera su lectura antes de presentarse): con `mode`, «Cine» pulsado
  // otra vez dentro de la espera de su primer plano lo volvía a pedir en vez de sacarlo, y «A pie» dentro de la espera
  // de una vista a pie mandaba a la entrada
  $('#mode').onclick = () => order(() => (switching ? keep('walk') : park.walk(park.modeAsked !== 'walk')));
  // el recorrido se planea de a poco: si todavía no está, el botón y el cartel dicen que se prepara (js/tour-wait.js)
  const preparing = tourWait({ park, button: $('#tourBtn'), statusText: $('#statusText'), setStatus, stopped });
  park.on('mode', preparing.update);
  park.on('modeAsked', preparing.update);
  park.on('tourPending', preparing.update);
  // otra pulsación lo cancela, también si el park no pasó a `tour` todavía (con cuadros lentos la orden espera al
  // próximo), y la que sigue lo vuelve a pedir: lo que vale entre cuadros es lo que la página pidió
  $('#tourBtn').onclick = () => order(() => (switching ? keep('tour') : preparing.press()));
  const cinema = on => {
    try {
      park.cinema(on);
    } catch (e) {
      if (!showStopped(e)) flash('El cine no arrancó: ' + e.message);
    }
  };
  $('#cineBtn').onclick = () => {
    if (stopped()) return;
    if (switching) keep('cinema');
    else cinema(park.modeAsked !== 'cinema');
  };
  // C y Esc mientras el park se arma. El atajo del paquete (C entra al cine y sale, Esc sale) no sabe de lo guardado:
  // con «Cine» guardado, Esc no lo sacaba y C se lo pedía al motor, que todavía tenía la nave de hoy («sin cine»), y
  // el botón seguía prendido y la película arrancaba igual (revisión, L18-2). En ese rato las contesta la página, en
  // la captura de `window` y sin dejarlas seguir (como el Esc de las capas, js/layers.js): C es una pulsación de
  // «Cine» (hacia la nave de hoy, que no tiene, no hace nada) y Esc retira el cine guardado. Ni con modificadores ni
  // cuando el teclado no es del park: mientras se escribe en un campo, con el foco en un panel de la página o con una
  // capa que la tapa (js/layers.js la deja inerte), lo mismo que mira el paquete (src/page-keys.ts)
  addEventListener(
    'keydown',
    e => {
      if (!switching || stopped() || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code !== 'KeyC' && !(e.code === 'Escape' && wish === 'cinema')) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input,select,textarea,[contenteditable],dialog,[role="dialog"]')) return;
      if (canvas.closest('[inert]')) return;
      e.stopImmediatePropagation();
      if (e.code === 'Escape') e.preventDefault();
      // una pulsación: la tecla que sigue apretada no lo pide y lo retira una y otra vez
      if (e.repeat) return;
      if (e.code === 'KeyC') {
        if (!today) keep('cinema');
      } else {
        wish = null;
        sync();
      }
    },
    true,
  );
  // Enter apretado sobre un botón: el navegador lo pulsa con cada repetición de la tecla, unas 30 por segundo. En los
  // botones que le piden algo a la cámara del park es una sola pulsación, como la C de arriba. Con las repeticiones,
  // una ficha pedía su vista cada vez, y «A pie», «▶ Recorrido», «Cine» y «La nave como está hoy» daban vuelta lo
  // pedido con cada una: cada pedido, un corte de cámara dentro de la espera del anterior, y mientras durara la tecla
  // no se presentaba nada. Medido en granland-895 a 320x200: con 20 s de Enter sobre «A pie», 490 pulsaciones, 440
  // cortes, ningún cuadro en 19 s y después uno a pie con la exposición de la maqueta (20/12); sobre «Plataforma»,
  // 45 s, ningún cuadro en 44,6 s y la plataforma a −4,73 pasos durante 11,6 s (revisión de `o14-direct`, L21-1 de
  // la pasada 18). Antes de que una transición pedida en una espera cortara (19/12), la misma tecla sobre «A pie»
  // alternaba las dos vistas en pantalla. La repetición no llega a pulsar: sin su `keydown` no hay `keypress`, que es
  // el que hace el clic. Soltar y apretar de nuevo pulsa otra vez, y la barra espaciadora pulsa al soltar: nunca
  // repitió
  addEventListener(
    'keydown',
    e => {
      if (!e.repeat || e.key !== 'Enter') return;
      const t = e.target;
      if (t instanceof Element && t.closest('#views button, #mode, #tourBtn, #cineBtn, #todayBtn')) e.preventDefault();
    },
    true,
  );
  sync();
  onStopped = sync;

  // ------- joystick táctil (modo a pie) -------
  const joy = $('#joy'),
    knob = $('#knob');
  let joyId = null,
    joyC = [0, 0];
  joy.addEventListener('pointerdown', e => {
    joyId = e.pointerId;
    const r = joy.getBoundingClientRect();
    joyC = [r.left + r.width / 2, r.top + r.height / 2];
    joy.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  joy.addEventListener('pointermove', e => {
    if (e.pointerId !== joyId) return;
    let dx = (e.clientX - joyC[0]) / 50,
      dy = (e.clientY - joyC[1]) / 50;
    const m = Math.hypot(dx, dy);
    if (m > 1) {
      dx /= m;
      dy /= m;
    }
    order(() => park.setJoystick(dx, dy));
    knob.style.transform = `translate(${dx * 38}px, ${dy * 38}px)`;
  });
  const joyEnd = () => {
    joyId = null;
    order(() => park.setJoystick(0, 0));
    knob.style.transform = '';
  };
  joy.addEventListener('pointerup', joyEnd);
  joy.addEventListener('pointercancel', joyEnd);

  // ------- etiquetas -------
  const labels = makeLabels(park, L);
  got.labels = labels;

  // ------- la nave como está hoy -------
  // el mismo park con `fitout: false` (setLayout: la cámara vuelve a la vista en la que estaba; a pie, a esa vista
  // con lugar para caminar, como con «A pie», y no adonde había caminado); otra vez, la propuesta
  const todayBtn = $('#todayBtn');
  const syncToday = () => {
    todayBtn.classList.toggle('on', today);
    todayBtn.textContent = today ? 'Con el park' : 'La nave como está hoy';
    document.body.classList.toggle('today', today);
  };
  todayBtn.onclick = async () => {
    if (switching || stopped()) return;
    switching = true;
    // el recorrido no sigue en el otro layout (la nave de hoy no tiene qué recorrer): se corta, y el botón vuelve a
    // «▶ Recorrido» ya, sin esperar al park nuevo. El cine, también el que todavía espera su primer plano
    order(() => {
      preparing.stop();
      if (park.modeAsked === 'cinema') park.cinema(false);
    });
    today = !today;
    syncToday();
    setStatus(today ? 'Armando la nave como está hoy…' : 'Armando el park…');
    try {
      // el cartel, a la pantalla antes de que el motor reciba el layout: en una máquina lenta el primer cuadro del
      // park nuevo tarda más de un minuto, y hasta que termina el navegador no repinta la página (el plazo de
      // `setLayout` lo espera: el motor no está detenido). Sin esto ese minuto pasaba sin ningún aviso
      await painted();
      await park.setLayout(layoutFor(today));
      setStatus('');
    } catch (e) {
      today = !today;
      syncToday();
      // el plazo vencido de este park (el motor no avanzó en un minuto con la página animada) es un motor detenido:
      // el mismo cartel con «Recargar la página», no un aviso técnico que se va a los 4 s
      if (!showStopped(e, true)) flash('No se pudo cambiar: ' + e.message);
    } finally {
      switching = false;
    }
    fillChips();
    labels.rebuild();
    // lo que se apretó mientras el park se armaba, ahora que está. El cine y el recorrido, no en la nave de hoy (no
    // tiene, y ahí sus botones no se dibujan), tampoco si el cambio falló y quedó ella; a pie, solo si cambia lo que
    // el park tiene (`walk(true)` otra vez lo mandaría a la entrada)
    const mode = wish;
    wish = null;
    if (mode && !stopped()) {
      if (mode === 'cinema' || mode === 'tour') {
        if (!today && park.modeAsked !== mode) order(() => (mode === 'tour' ? preparing.press() : cinema(true)));
      } else if ((mode === 'walk') !== (park.modeAsked === 'walk')) order(() => park.walk(mode === 'walk'));
    }
    sync();
  };
  syncToday();

  // ------- fotos de Cycles (galería, 360° y «Foto realista» por vista) -------
  // mientras está abierto el 360° el park se pausa (`pano`, arriba)
  renders.then(views => {
    if (!views) return;
    for (const v of views) RENDERS.set(v.name, v);
    galleryFor(id, views, pano);
    syncPhoto();
  });

  // dev/: capturas y depuración en Chromium sin pantalla
  Object.assign(window, { park, __park: park, __views: park.views, __ready: true });
}

/** Etiquetas del motor sobre el canvas: prioridad por tipo, sin solaparse, y a pie solo lo cercano. */
function makeLabels(park, L) {
  const layer = $('#labels');
  const short = t => {
    let x = String(t)
      .split(/[:(;·]| — | - /)[0]
      .replace(/,\s*$/, '')
      .trim();
    if (x.length > 34) x = x.slice(0, 32).trim() + '…';
    return x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  };
  const PRIO = { slope: 0, module: 2, zone: 1, existing: 3, safety: 4 };
  // las del park de ahora (otra vez tras un setLayout: «La nave como está hoy» no tiene las de la pista ni las zonas)
  const make = () => {
    layer.replaceChildren();
    const out = park.labels.map(l => {
      const el = document.createElement('div');
      el.className = 'tag ' + l.kind;
      el.title = l.text;
      el.innerHTML = `<b>${short(l.text)}</b>${l.sub ? `<small>${short(l.sub)}</small>` : ''}`;
      layer.appendChild(el);
      return { el, l, size: null, shown: undefined };
    });
    out.sort((a, b) => (PRIO[a.l.kind] ?? 5) - (PRIO[b.l.kind] ?? 5));
    return out;
  };
  let items = make();
  const poly = L.shell.outline;
  const inPoly = (x, z) => {
    let c = false;
    for (let i = 0, n = poly.length; i < n; i++) {
      const [x1, z1] = poly[i],
        [x2, z2] = poly[(i + 1) % n];
      if (z1 > z !== z2 > z && x < x1 + ((z - z1) * (x2 - x1)) / (z2 - z1)) c = !c;
    }
    return c;
  };
  const xs = poly.map(p => p[0]),
    zs = poly.map(p => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  let show = !(TOUCH || Math.min(innerWidth, innerHeight) < 600); // pantallas chicas: sin etiquetas de entrada
  let paused = false;
  const btn = $('#labelsBtn');
  const syncBtn = () => {
    layer.hidden = !show;
    btn.classList.toggle('on', show);
  };
  btn.onclick = () => {
    show = !show;
    syncBtn();
  };
  syncBtn();
  addEventListener('resize', () => {
    for (const it of items) it.size = null;
  });
  const hide = it => {
    if (it.shown !== false) {
      it.el.style.display = 'none';
      it.shown = false;
    }
  };
  // rectángulos ya puestos (se reciclan): una etiqueta que pisa a otra de más prioridad no se muestra
  const placed = [];
  let frame = 0;
  const update = () => {
    if (!show || paused) return;
    const mode = park.mode;
    const onFoot = mode === 'walk' || mode === 'tour';
    const c = park.cameraState?.position;
    if (!c) return;
    if (onFoot && !inPoly(c[0], c[2])) {
      for (const it of items) hide(it);
      return;
    }
    let n = 0;
    frame++;
    for (const it of items) {
      const { el, l } = it;
      const p = park.project(l.position);
      const dist = Math.hypot(c[0] - l.position[0], c[1] - l.position[1], c[2] - l.position[2]);
      let vis =
        p.visible &&
        (onFoot
          ? l.kind === 'safety'
            ? dist < 6
            : dist < 10
          : l.kind === 'slope' || l.kind === 'zone' || (l.kind === 'module' && dist < span * 0.7));
      if (vis) {
        if (!it.size || (it.size[2] && frame % 30 === 0)) {
          el.style.display = '';
          it.shown = true;
          const w = el.offsetWidth,
            h = el.offsetHeight;
          it.size = [w || 80, h || 20, !w];
        }
        const x0 = p.x - it.size[0] / 2,
          y0 = p.y - it.size[1] - 6,
          x1 = p.x + it.size[0] / 2,
          y1 = p.y;
        let hit = false;
        for (let i = 0; i < n && !hit; i++) {
          const r = placed[i];
          hit = x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1];
        }
        if (hit) vis = false;
        else {
          const r = placed[n] || (placed[n] = [0, 0, 0, 0]);
          r[0] = x0;
          r[1] = y0;
          r[2] = x1;
          r[3] = y1;
          n++;
        }
      }
      if (it.shown !== vis) {
        el.style.display = vis ? '' : 'none';
        it.shown = vis;
      }
      if (vis) el.style.transform = `translate(-50%, -100%) translate(${p.x}px, ${p.y}px)`;
    }
  };
  // en cada cuadro, mientras haya motor: detenido ya no hay imagen debajo, y las etiquetas se van con ella
  whileRunning(stopped, update, () => {
    for (const it of items) hide(it);
  });
  return {
    pause(on) {
      paused = on;
    },
    rebuild() {
      items = make();
    },
  };
}

/** renders/<id>/renders.json (fotos de Cycles que pasaron el filtro de frescura de build.mjs), o null. */
/**
 * ¿La nave lleva la luz horneada de Cycles? Por defecto, sí si su bake está al día: las que lista `naves` de
 * rust/assets/lightmaps/index.json (build.mjs publica solo los bakes que cubren todos los lotes de la escena que arma
 * el motor publicado, del mismo layout). Es de la escena con el park: en la nave como está hoy (`hoy=1`, el mismo park
 * con `fitout: false`) el motor no lo aplica (`fits_scene` de lightmap.rs: el manifiesto dice de qué escena es, y la
 * cobertura sola no las separa, porque la cáscara y la calle son las mismas), así que se pide igual con «La nave como
 * está hoy» y vale al volver al park (cada `setLayout` lo vuelve a pedir). `baked=0` lo apaga (la luz en tiempo real);
 * `baked=1` lo pide aunque el índice no lo liste (uno de otra geometría lo descarta el motor). Sin índice, sin bake.
 * Con otro layout que el publicado (el del editor en `#layout=…`, o `src`) no se pide: el bake es de la escena del
 * layout publicado (`otherLayout` de layout-link.js), salvo con `baked=1`. Sin `navigator.gpu` el índice no se pide:
 * el motor no se va a cargar (`createPark` lo rechaza antes de bajar nada), y lo que diga no cambia el cartel.
 * @param {string} nave
 */
async function bakedLightmaps(nave) {
  const b = q.get('baked');
  if (b === '0') return false;
  if (b === '1') return true;
  if (otherLayout(location.hash, q.get('src'))) return false;
  if (!navigator.gpu) return false;
  try {
    const r = await fetch(new URL('lightmaps/index.json', RUST_ASSETS), { cache: 'no-store' });
    if (!r.ok) return false;
    const index = await r.json();
    return Array.isArray(index?.naves) && index.naves.includes(nave);
  } catch {
    return false;
  }
}

async function loadRenders(id) {
  try {
    const r = await fetch(`renders/${id}/renders.json`);
    if (!r.ok) return null;
    const data = await r.json();
    const views = Array.isArray(data) ? data : data.views;
    return Array.isArray(views) && views.length ? views : null;
  } catch {
    return null; // sin renders todavía
  }
}

const esc = s =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');

function galleryFor(id, views, pano) {
  const box = $('#photos');
  box.hidden = false;
  // una capa de la página (js/layers.js), debajo del visor 360° que se abre desde ella
  const gallery = layer(box, {
    show: () => document.body.classList.add('photos-open'),
    hide: () => document.body.classList.remove('photos-open'),
  });
  $('#photosBtn').hidden = false;
  $('#photosBtn').onclick = () => gallery.toggle();
  box.querySelector('.close').onclick = () => gallery.close();
  const panos = views.filter(v => v.type === 'pano'),
    stills = views.filter(v => v.type !== 'pano');
  const base = `renders/${id}/`;
  box.querySelector('.grid').innerHTML =
    panos
      .map(v => {
        const t = (v.title || v.name).replace(/\s*·\s*360°$/, '');
        return `<a href="#" data-pano="${esc(base + v.file)}" data-title="${esc(t)} · 360°"><img loading="lazy" src="${esc(base + (v.thumb || v.file))}" alt=""><span>360° · ${esc(t)}</span></a>`;
      })
      .join('') +
    stills
      .map(
        v =>
          `<a href="${esc(base + v.file)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(base + (v.thumb || v.file))}" alt="${esc(v.title || v.name)}"><span>${esc(v.title || v.name)}</span></a>`,
      )
      .join('');
  for (const a of box.querySelectorAll('[data-pano]'))
    a.onclick = ev => {
      ev.preventDefault();
      pano(a.dataset.pano, a.dataset.title);
    };
  if (q.get('photos') !== null) gallery.open();
}

// La carga que falla (lo que rechace `main`, hasta su última línea): el texto técnico va a la consola y el cartel dice
// qué pasó y qué se puede hacer (`showStopped` con `load`). Si el park ya estaba creado, se suelta: nada dibujado ni
// manejado detrás de un aviso que dice que no cargó. Lo que maneja al park no se dibuja, y las fotos de la nave, que
// no necesitan el motor, se arman igual; la ficha se arma ahí mismo, para saber si se puede ofrecer.
main().catch(async e => {
  console.error(e);
  // para las herramientas, como `__ready`: la carga terminó mal, y por qué (el cartel no lleva el texto técnico)
  window.__error = String(e?.message ?? e);
  const { park } = got;
  got.park = got.labels = null;
  try {
    park?.dispose();
  } catch {
    // un park que ya no se deja soltar no cambia lo que hay para decir
  }
  noPark(got.layout);
  // lo que queda para ver sin el 3D: las fotos, si la nave las tiene, y la ficha, si se arma (la que no, no se
  // promete ni deja su botón). El cartel las espera 2 s; lo que llegue después lo dice cuando llega
  const renders = got.layout ? got.renders : Promise.resolve(null);
  const sheet = got.sheet();
  void renders.then(views => views && galleryFor(id, views, pano));
  void sheet.then(ok => ok || ($('#sheetBtn').hidden = true));
  const photos = views => (!views ? false : views.some(v => v.type === 'pano') ? '360' : true);
  const [views, built] = await Promise.all([soon(renders), soon(sheet)]);
  showStopped(e, false, true, photos(views), built === true);
  if (views === null || built === null) card.retell(photos(await renders), await sheet);
});
