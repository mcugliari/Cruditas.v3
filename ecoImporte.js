// ecoImporte.js
// Muestra DENTRO de cada campo de plata, a la derecha y en gris, cómo se lee lo escrito ("$ 137.000").
// Es solo lectura: no cambia el tipo de campo, el valor, ni cómo lo leen los demás módulos.
// Se dibuja como imagen de fondo del campo para no agregar elementos ni ocupar alto en la pantalla.
// PARA REVERTIR: borrar este archivo y su import en main.js.
import { formatearPesos } from './utils.js';

// Un campo de plata nuevo se suma acá.
const CAMPOS = [
  '#cobro-monto', '#cobro-paga-con',
  '#input-efectivo-real', '#input-efectivo-queda', '#input-arqueo-efectivo', '.reparto-monto',
  '#egreso-monto', '#pago-monto', '#compra-pago-monto', 'input[data-campo="precio_unitario"]',
  '#transf-monto', '#ajuste-monto', '#cuenta-saldo',
  '#modal-especial-unidad', '#modal-especial-docena'
].join(',');

// La imagen no puede usar la tipografía web de la página, y Arial se ve más grande que la del sistema a
// igual número de píxeles. Por eso la letra de la lectura se calcula desde la de cada campo (85 %).
const fuenteDe = estilo => `${(parseFloat(estilo.fontSize) * 0.85).toFixed(1)}px Arial, sans-serif`;
const FLECHAS = 24;                        // ancho de las flechitas, que van por DENTRO del relleno derecho
// Los campos más angostos que esto no muestran nunca la lectura (así no aparece y desaparece al escribir).
const ANCHO_MINIMO = 180;
const medidor = document.createElement('canvas').getContext('2d');
const ancho = (texto, fuente) => { medidor.font = fuente; return medidor.measureText(texto).width; };

function dibujar(input) {
  const numero = Number(input.value);
  let texto = input.value === '' || !Number.isFinite(numero) ? '' : formatearPesos(numero);
  let posicion = '';

  if (input.clientWidth < ANCHO_MINIMO) texto = '';

  if (texto) {
    const estilo = getComputedStyle(input);
    const fuente = fuenteDe(estilo);
    const escrito = ancho(input.value, `${estilo.fontSize} ${estilo.fontFamily}`);
    const eco = Math.ceil(ancho(texto, fuente)) + 6;   // margen por si la imagen dibuja algo más ancho
    const libre = input.clientWidth;
    let entra;
    if (estilo.textAlign === 'right' || estilo.textAlign === 'end') {
      posicion = 'left 10px center';        // el número está a la derecha: la lectura va a la izquierda
      entra = 10 + eco + 12 + escrito + parseFloat(estilo.paddingRight) + FLECHAS <= libre;
    } else if (estilo.textAlign === 'center') {
      posicion = 'left 10px center';
      entra = (libre - escrito) / 2 >= eco + 18;
    } else {
      // Cada campo tiene su propio relleno: la lectura va antes del relleno derecho Y de las flechitas.
      const derecha = parseFloat(estilo.paddingRight) + FLECHAS;
      posicion = `right ${derecha}px center`;
      entra = parseFloat(estilo.paddingLeft) + escrito + 12 + eco + derecha <= libre;
    }
    // Si no hay lugar (campo angosto) no se muestra: nunca se tapa lo que se está escribiendo.
    if (!entra) texto = '';
    else {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${eco}" height="20">`
        + `<text x="1" y="15" fill="#6b7280" style="font:${fuente}">${texto}</text></svg>`;
      input.style.setProperty('background-image', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, 'important');
      input.style.setProperty('background-repeat', 'no-repeat', 'important');
      input.style.setProperty('background-position', posicion, 'important');
    }
  }
  if (!texto) ['background-image', 'background-repeat', 'background-position']
    .forEach(p => input.style.removeProperty(p));
}

// Se vuelve a dibujar cuando el campo aparece (al abrirse su ventana) o cambia de ancho.
const tamanos = new ResizeObserver(cambios => cambios.forEach(c => dibujar(c.target)));
const preparados = new WeakSet();
const nativo = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

function preparar(input) {
  if (preparados.has(input)) return;
  preparados.add(input);
  // Cuando el sistema completa el monto solo (cobro, pago, reparto) no hay evento "input":
  // se intercepta la asignación de .value de ESE campo para redibujar.
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() { return nativo.get.call(this); },
    set(v) { nativo.set.call(this, v); dibujar(this); }
  });
  input.addEventListener('input', () => dibujar(input));
  tamanos.observe(input);
  dibujar(input);
}

function buscar(nodo) {
  if (nodo.matches?.(CAMPOS)) preparar(nodo);
  nodo.querySelectorAll?.(CAMPOS).forEach(preparar);
}

buscar(document);
// Las líneas de una compra y el reparto del cierre se crean después: se vigilan los agregados.
new MutationObserver(cambios => cambios.forEach(c => c.addedNodes.forEach(buscar)))
  .observe(document.body, { childList: true, subtree: true });
// "Limpiar formulario" (reset) no asigna .value: se redibuja en el paso siguiente.
document.addEventListener('reset', e => setTimeout(() => e.target.querySelectorAll(CAMPOS).forEach(dibujar)));
