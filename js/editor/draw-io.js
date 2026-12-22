// La barra de arriba del editor de naves: empezar otra nave (en blanco, un rectángulo o el edificio de una de las naves
// del sitio), importar y exportar el JSON, copiarlo, deshacer y rehacer, y soltar en el plano un JSON (la nave) o una
// imagen (el fondo para calcar).
import * as S from './state.js?v=543ea68ebf08';
import { parseNum } from './draw-geom.js?v=543ea68ebf08';
import {
  emptyBuilding,
  limitSaid,
  MAX_TEXT,
  naveOf,
  rangeIssues,
  rectangleBuilding,
  shrinkable,
  textTooBig,
} from './draw-model.js?v=543ea68ebf08';

const $ = s => /** @type {HTMLElement} */ (document.querySelector(s));
const esc = s =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');

export function initIO(ed) {
  /** Las naves del sitio: `[{ id, name, city }]`, que escribe editor-build.mjs en la página. */
  const naves = (() => {
    try {
      return JSON.parse($('#naveList').textContent || '[]');
    } catch {
      return [];
    }
  })();
  const menu = $('#newMenu');
  $('#naveMenu').innerHTML = naves.length
    ? naves
        .map(n => `<button data-nave="${esc(n.id)}">${esc(n.name)}<small>${esc(n.city ?? '')}</small></button>`)
        .join('')
    : '<div class="sep">(no hay naves en esta copia del sitio)</div>';
  const close = () => (menu.hidden = true);
  $('#newBtn').onclick = e => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  };
  window.addEventListener('click', e => {
    if (!menu.hidden && !menu.contains(/** @type {Node} */ (e.target))) close();
  });
  menu.addEventListener('click', async e => {
    const btn = /** @type {HTMLElement} */ (e.target).closest('button');
    if (!btn) return;
    close();
    if (btn.dataset.new === 'blank') {
      S.loadBuilding(emptyBuilding());
      ed.setTool('outline');
      ed.toast('Nave en blanco: clic en cada vértice del contorno');
    } else if (btn.dataset.new === 'rect') rectDialog();
    else if (btn.dataset.nave) await openNave(btn.dataset.nave);
  });

  async function openNave(id) {
    if (!/^[a-z0-9-]+$/.test(id)) return;
    try {
      const res = await fetch(`data/${id}.json`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const L = await res.json();
      const long = S.loadBuilding(naveOf(L));
      if (long) throw new Error(limitSaid(long));
      ed.setTool('select');
      ed.toast(`${L.name}: el edificio, sin la pista ni las zonas (⌘Z vuelve a la de antes)`);
    } catch (e) {
      ed.toast(`No se pudo abrir ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function rectDialog() {
    const dlg = /** @type {HTMLDialogElement} */ ($('#rectDialog'));
    const form = /** @type {HTMLFormElement} */ (dlg.querySelector('form'));
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return;
      const f = new FormData(form);
      const w = parseNum(f.get('w'));
      const l = parseNum(f.get('l'));
      const h = parseNum(f.get('h'));
      if (!(w > 1 && l > 1 && h > 1))
        return ed.toast('Ancho, largo y altura libre tienen que ser números de más de 1 m');
      const b = rectangleBuilding(w, l, { clearHeight: h, doors: f.get('doors') === 'on' });
      // una medida que el núcleo no arma (el alero y la cumbrera salen de la altura libre: con 500 m ya pasan): se dice
      // acá, y la nave de antes queda como estaba
      const far = rangeIssues(b)[0];
      if (far) return ed.toast(`Rectángulo sin crear · ${far.msg}`);
      S.loadBuilding(b);
      ed.setTool('select');
    };
    dlg.returnValue = '';
    dlg.showModal();
  }

  // ---------------------------------------------------------------- archivos

  const fileInput = /** @type {HTMLInputElement} */ ($('#fileInput'));
  $('#importBtn').onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) void openFile(f);
  };

  async function openFile(f) {
    if (f.type.startsWith('image/')) return ed.bg?.loadFile(f);
    try {
      // un archivo de más de 4 MiB no se lee siquiera (el núcleo tampoco lo leería)
      if (f.size > MAX_TEXT) throw new Error(textTooBig(f.size));
      // (lo que `parseBuilding` deja pasar y la nave que sale de ahí no: un `name` que es una lista de textos)
      const long = S.loadBuilding(S.parseBuilding(await f.text()));
      if (long) throw new Error(long.msg);
      ed.setTool('select');
      ed.toast(`Importada: ${S.getBuilding().name}`);
    } catch (e) {
      ed.toast(`No se pudo importar ${f.name}: ${e instanceof Error ? e.message : String(e)}`, 6000);
    }
  }

  const canvas = $('#canvas');
  canvas.addEventListener('dragover', e => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  canvas.addEventListener('drop', e => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) void openFile(f);
  });

  const exportBtn = /** @type {HTMLButtonElement} */ ($('#exportBtn'));
  const copyBtn = /** @type {HTMLButtonElement} */ ($('#copyBtn'));
  const exportTitles = [exportBtn.title, copyBtn.title];
  /**
   * Exportar y copiar, apagados con el motivo mientras la nave pase una cota de largo del núcleo (una guardada en este
   * navegador antes de que hubiera cotas): «Importar» rechazaría ese mismo archivo (cuarta revisión de rt4-walk-speed).
   * El motivo nombra todo lo que hay de más (se achica en el orden que sea). Lo que el editor no tiene dónde achicar
   * (un texto sin campo, de un archivo hecho a mano) no los apaga: ese dibujo no saldría nunca del navegador; ahí
   * exportan con el aviso, en el botón y al exportar.
   */
  const exportState = () => {
    const longs = S.overLimits();
    const here = longs.filter(shrinkable);
    const said = fs => fs.map(limitSaid).join('; ');
    if (here.length)
      return {
        off: `No se puede exportar: ${said(here)}. Así el editor no la volvería a importar: ${
          here.length > 1 ? `achicá las ${here.length} cosas, en el orden que sea,` : 'achicalo'
        } y se habilita.`,
      };
    if (longs.length)
      return {
        warn: `${said(longs)}. El editor no tiene dónde achicarlo: el archivo sale así, e «Importar» no lo va a leer hasta que se lo corrija a mano en el JSON.`,
      };
    return {};
  };
  const markExport = () => {
    const { off, warn } = exportState();
    [exportBtn, copyBtn].forEach((btn, i) => {
      btn.disabled = !!off;
      btn.title = off ?? (warn ? `${exportTitles[i]} · Ojo: ${warn}` : exportTitles[i]);
    });
  };
  exportBtn.onclick = () => {
    const { off, warn } = exportState();
    if (off) return;
    if (warn) ed.toast(`Exportada con algo de más · ${warn}`, 9000);
    const b = S.getBuilding();
    const blob = new Blob([S.exportJSON(b)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${b.id || 'nave'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  copyBtn.onclick = async () => {
    const { off, warn } = exportState();
    if (off) return;
    try {
      await navigator.clipboard.writeText(S.exportJSON());
      ed.toast(
        warn ? `JSON de la nave copiado, con algo de más · ${warn}` : 'JSON de la nave copiado',
        warn ? 9000 : undefined,
      );
    } catch (e) {
      ed.toast(`No se pudo copiar: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // ---------------------------------------------------------------- deshacer y guardado

  const undoBtn = /** @type {HTMLButtonElement} */ ($('#undoBtn'));
  const redoBtn = /** @type {HTMLButtonElement} */ ($('#redoBtn'));
  undoBtn.onclick = () => S.undo();
  redoBtn.onclick = () => S.redo();
  const saved = $('#saved');
  let t = 0;
  const sync = (_, meta) => {
    undoBtn.disabled = !S.canUndo();
    redoBtn.disabled = !S.canRedo();
    markExport();
    if (meta && !meta.live) {
      clearTimeout(t);
      t = setTimeout(() => {
        saved.textContent = `guardada en este navegador · ${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
      }, 400);
    }
  };
  S.subscribe(sync);
  sync(null, null);
  saved.textContent = 'se guarda sola en este navegador';
  return { openNave };
}
