import { supabaseAdmin } from './config.js';
import { mostrarNotificacion, obtenerFechaActualISO, esc, mensajeErrorFuncion } from './utils.js';
import { cargarDocenasPorUnidadNegocio, docenasDeUnidadNegocio } from './docenasUnidadNegocio.js';

// -----------------------------------------------------------------------------
// Formato de números para este reporte.
//   toLocaleString('es-AR') sin tope de decimales puede mostrar hasta 3 (ej. 34.941,176) cuando el valor
//   viene de un reparto proporcional (cobros parciales). Por eso se fija el máximo explícito.
//   Es solo de pantalla: los valores que llegan de la base no se modifican.
// -----------------------------------------------------------------------------
const formatearPesos = (n) =>
  '$' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Unidades: entero si es entero, hasta 2 decimales si hubo cobros parciales (23,29).
const formatearUnidades = (n) =>
  Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
// Docenas: siempre 1 decimal, con coma (7,1).
const formatearDocenas = (unidades) =>
  (Number(unidades || 0) / 12).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// -----------------------------------------------------------------------------
// Tarjetas de arriba: una por UNIDAD DE NEGOCIO (columna unidad_negocio), igual que "Ventas por unidad de negocio" del cierre.
//   * Total de la tarjeta = suma de todas las categorías que comparten esa unidad de negocio
//     (ej.: Empanada + Canastita, si las dos tienen la unidad de negocio EMPANADAS).
//   * Título = nombres de las SECCIONES que hay adentro (ej.: "Empanadas + Canastitas").
//   * Nada depende de nombres escritos en el código: una unidad de negocio nueva tiene su tarjeta automáticamente.
// La base manda las columnas unidad_negocio y seccion (script 82).
// Vocabulario en pantalla (desde el 26/11/2026): "Sección" = dónde se muestra la categoría al tomar el pedido
// (columna seccion); "Unidad de negocio" = cómo se suman las ventas (columna unidad_negocio).
// -----------------------------------------------------------------------------
const normalizarNombre = (g) => String(g ?? '').toUpperCase().trim();
const unidadNegocioDe = (item) => normalizarNombre(item.unidad_negocio) || normalizarNombre(item.seccion) || 'OTROS';
const seccionDe = (item) => normalizarNombre(item.seccion) || 'OTROS';

// Suma una fila del resultado en la tarjeta de su unidad de negocio.
//   unidadesDocena = unidades de productos que permiten docena (para mostrar las docenas de la tarjeta).
// Qué unidades de negocio tienen TODOS sus productos con docena (catálogo completo; ver docenasUnidadNegocio.js). Se actualiza en cada
// consulta. null = no se pudo leer: en ese caso no se muestran docenas en tarjetas ni en el pie de la tabla.
let infoDocenas = null;

// Total de docenas: suma SOLO las unidades de negocio que cumplen la regla (todos sus productos permiten docena).
//   texto = '' si ninguna unidad de negocio cumple; hayExcluidos = hay ventas de alguna unidad de negocio que no suma (para la aclaración).
function totalDocenas(tarjetas) {
  const claves = Object.keys(tarjetas);
  const cumplen = claves.filter(k => docenasDeUnidadNegocio(infoDocenas, k));
  const unidades = cumplen.reduce((suma, k) => suma + tarjetas[k].unidadesDocena, 0);
  return {
    texto: cumplen.length ? `${formatearDocenas(unidades)} doc.` : '',
    hayExcluidos: cumplen.length > 0 && cumplen.length < claves.length
  };
}
const mostrarNotaDocenas = (id, visible) => document.getElementById(id)?.classList.toggle('d-none', !visible);

function sumarATarjeta(tarjetas, item, unidades, monto) {
  const clave = unidadNegocioDe(item);
  const t = (tarjetas[clave] ??= { unidades: 0, unidadesDocena: 0, monto: 0, pestanas: new Set() });
  t.unidades += unidades;
  t.monto += monto;
  if (item.permite_docena) t.unidadesDocena += unidades;
  t.pestanas.add(seccionDe(item));
}

// El descuento por docena (producto 999, monto negativo) YA TRAE SU UNIDAD DE NEGOCIO (script 75: una línea por unidad de negocio; script 77:
// ventas_por_producto devuelve una fila de descuento por unidad de negocio, con su nombre en unidad_negocio). Se suma directo a la
// tarjeta de su unidad de negocio: ya no se reparte entre tarjetas. No cuenta como unidades ni agrega la sección «SISTEMA» al título.
function sumarDescuentoATarjeta(tarjetas, item, monto) {
  const clave = unidadNegocioDe(item);
  const t = (tarjetas[clave] ??= { unidades: 0, unidadesDocena: 0, monto: 0, pestanas: new Set() });
  t.monto += monto;
}

// Título: la sección que se llama igual que la unidad de negocio va primero; las demás, alfabéticas. "Empanadas + Canastitas".
const capitalizar = (s) => s.charAt(0) + s.slice(1).toLowerCase();
function tituloTarjeta(clave, pestanas) {
  if (clave === 'OTROS') return 'Otros / Varios';
  const nombres = [...pestanas].filter(Boolean).sort((a, b) =>
    a === clave ? -1 : b === clave ? 1 : a.localeCompare(b));
  return (nombres.length ? nombres : [clave]).map(capitalizar).join(' + ');
}

// Ícono y color: SOLO decoración (ningún cálculo depende de esto).
function decoracionTarjeta(clave) {
  if (clave === 'EMPANADAS') return '<span class="info-box-icon bg-warning text-white" style="font-size: 1.8rem;">🥟</span>';
  if (clave === 'PIZZAS') return '<span class="info-box-icon bg-danger text-white"><i class="fas fa-pizza-slice"></i></span>';
  return '<span class="info-box-icon bg-info text-white"><i class="fas fa-box"></i></span>';
}

// -----------------------------------------------------------------------------
// Solapas del reporte
//   COBRADO   : ventas por fecha de PAGO (ventas_por_producto). Es el reporte de siempre.
//   ENTREGADO : unidades por fecha de ENTREGA (unidades_entregadas_por_producto), sin importes.
// Las dos comparten el rango de fechas y el cliente. Los criterios no se mezclan en una misma fila.
// -----------------------------------------------------------------------------
let vistaActiva = 'COBRADO';
let solapasEnlazadas = false;

// Orden de la tabla de detalle (selector "Ordenar por"). Cambiarlo NO vuelve a consultar la base: se guardan
// las últimas filas de cada solapa y solo se redibuja el cuerpo de la tabla. Las tarjetas y los totales
// no dependen del orden.
//   VENDIDO    : lo que más se vendió primero (Cobrado: mayor importe; Entregado: más unidades)
//   CATEGORIA  : agrupado por unidad de negocio y categoría (el orden de antes)
//   ALFABETICO : por nombre de producto
let ordenResumen = 'VENDIDO';
let filasCobrado = [];    // filas de la tabla de la solapa "Cobrado"
let filasEntregado = [];  // filas de la tabla de la solapa "Entregado"

// clavePrincipal: campo por el que se ordena en "VENDIDO" ('montoTotal' o 'unidades').
// El nombre del producto desempata, así el orden no cambia entre consultas.
function comparadorResumen(clavePrincipal) {
  const porNombre = (a, b) => a.producto.localeCompare(b.producto);
  if (ordenResumen === 'CATEGORIA') {
    return (a, b) => a.seccion.localeCompare(b.seccion) || a.categoria.localeCompare(b.categoria) || porNombre(a, b);
  }
  if (ordenResumen === 'ALFABETICO') return porNombre;
  return (a, b) => (b[clavePrincipal] - a[clavePrincipal]) || porNombre(a, b);
}

// La primera opción del selector dice qué significa "lo más vendido" en la solapa activa.
function actualizarEtiquetaOrden() {
  const op = document.querySelector('#filtro-prod-orden option[value="VENDIDO"]');
  if (op) op.textContent = vistaActiva === 'COBRADO' ? 'Mayor importe' : 'Más unidades';
}

// Redibuja solo las filas de la tabla activa (sin tocar totales, tarjetas ni notas).
function redibujarFilasSegunOrden() {
  if (vistaActiva === 'COBRADO') dibujarFilasCobrado();
  else dibujarFilasEntregado();
}

function dibujarFilasCobrado() {
  const tbody = document.getElementById('tbody-resumen-productos');
  if (!tbody || filasCobrado.length === 0) return;   // sin datos se conserva el aviso "No hay ventas…"
  tbody.innerHTML = [...filasCobrado].sort(comparadorResumen('montoTotal')).map(row => {
    const textoDocenas = row.permiteDocena
      ? `${formatearDocenas(row.unidades)} doc.`
      : '-';
    return `
      <tr>
        <td>${esc(row.categoria)}</td>
        <td class="font-weight-bold">${esc(row.producto)}</td>
        <td class="text-center">${formatearUnidades(row.unidades)} u.</td>
        <td class="text-center text-muted">${textoDocenas}</td>
        <td class="text-right font-weight-bold">${formatearPesos(row.montoTotal)}</td>
      </tr>
    `;
  }).join('');
}

function dibujarFilasEntregado() {
  const tbody = document.getElementById('tbody-entregado-productos');
  if (!tbody || filasEntregado.length === 0) return;
  tbody.innerHTML = [...filasEntregado].sort(comparadorResumen('unidades')).map(row => {
    const textoDocenas = row.permiteDocena ? `${formatearDocenas(row.unidades)} doc.` : '-';
    return `
      <tr>
        <td>${esc(row.categoria)}</td>
        <td class="font-weight-bold">${esc(row.producto)}</td>
        <td class="text-center">${formatearUnidades(row.unidades)} u.</td>
        <td class="text-center text-muted">${textoDocenas}</td>
      </tr>
    `;
  }).join('');
}

// El clic se engancha una sola vez (inicializarReporteVentas puede ejecutarse varias veces).
function enlazarSolapas() {
  if (solapasEnlazadas) return;
  const cont = document.getElementById('tabs-resumen-ventas');
  if (!cont) return;
  solapasEnlazadas = true;
  actualizarEtiquetaOrden();
  document.getElementById('filtro-prod-orden')?.addEventListener('change', (e) => {
    ordenResumen = e.target.value;
    redibujarFilasSegunOrden();
  });
  cont.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-vista]');
    if (!tab) return;
    e.preventDefault();
    cambiarVista(tab.dataset.vista);
  });
}

function cambiarVista(vista) {
  if (vista === vistaActiva) return;
  vistaActiva = vista;
  document.querySelectorAll('#tabs-resumen-ventas [data-vista]').forEach(a => {
    const activa = a.dataset.vista === vista;
    a.classList.toggle('active', activa);
    a.setAttribute('aria-selected', activa ? 'true' : 'false');
  });
  document.getElementById('panel-vista-cobrado')?.classList.toggle('d-none', vista !== 'COBRADO');
  document.getElementById('panel-vista-entregado')?.classList.toggle('d-none', vista !== 'ENTREGADO');
  actualizarEtiquetaOrden();
  // Al cambiar de solapa se consulta de nuevo con los filtros que ya están cargados.
  generarResumenVentasProductos();
}

export async function inicializarReporteVentas() {
  enlazarSolapas();
  await cargarSelectClientesFiltro();

  const hoy = obtenerFechaActualISO(); // fecha local (Argentina), no UTC
  const inputDesde = document.getElementById('filtro-prod-fecha-desde');
  const inputHasta = document.getElementById('filtro-prod-fecha-hasta');

  if (inputDesde && !inputDesde.value) inputDesde.value = hoy;
  if (inputHasta && !inputHasta.value) inputHasta.value = hoy;

  await generarResumenVentasProductos();
}

export async function cargarSelectClientesFiltro() {
  const select = document.getElementById('filtro-prod-cliente');
  if (!select) return;

  const { data: clientes } = await supabaseAdmin
    .from('TB_BCLIENTES')
    .select('id, nombre')
    .order('nombre');

  if (clientes) {
    select.innerHTML = '<option value="">-- Todos los Clientes --</option>' + 
      clientes.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
  }
}

export async function generarResumenVentasProductos() {
  const fDesde = document.getElementById('filtro-prod-fecha-desde')?.value;
  const fHasta = document.getElementById('filtro-prod-fecha-hasta')?.value;
  const idCliente = document.getElementById('filtro-prod-cliente')?.value;

  if (!fDesde || !fHasta) {
    mostrarNotificacion('Seleccioná un rango de fechas válido.', 'warning');
    return;
  }

  // Qué unidades de negocio muestran docenas (las dos solapas lo usan en las tarjetas y en el pie de la tabla).
  infoDocenas = await cargarDocenasPorUnidadNegocio();
  mostrarNotaDocenas('nota-resumen-docenas', false);      // se vuelve a mostrar solo si corresponde
  mostrarNotaDocenas('nota-entregado-docenas', false);

  // Solapa "Entregado": otra consulta y otra tabla. La solapa "Cobrado" sigue desde acá sin cambios.
  enlazarSolapas();
  if (vistaActiva === 'ENTREGADO') {
    await generarResumenEntregado(fDesde, fHasta, idCliente);
    return;
  }

  // Aviso aparte de los pedidos entregados y todavía sin cobrar (no suman a los totales).
  // No se espera: se completa solo cuando llega la respuesta.
  mostrarNotaImpagos(fDesde, fHasta, idCliente);

  // 1. Ventas por producto según los PAGOS del rango (script 50): la venta cuenta el día en que se cobra
  //    (aunque el pedido se retire después) y cada pago se reparte entre las líneas de su pedido en proporción a lo
  //    cobrado. Una devolución resta el día en que ocurre. La base devuelve una fila por producto; el renglón de
  //    descuento por docena (producto 999) viene con monto negativo, una fila por unidad de negocio.
  const { data: filas, error: errVentas } = await supabaseAdmin.rpc('ventas_por_producto', {
    p_desde: fDesde,
    p_hasta: fHasta,
    p_id_cliente: idCliente ? Number(idCliente) : null
  });

  const tbody = document.getElementById('tbody-resumen-productos');
  const tfoot = document.getElementById('tfoot-resumen-productos');

  if (errVentas) {
    mostrarNotificacion('Error al consultar las ventas: ' + mensajeErrorFuncion(errVentas, 'reporte'), 'danger');
    return;
  }

  if (!filas || filas.length === 0) {
    filasCobrado = [];
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-3">No hay ventas cobradas para los filtros seleccionados.</td></tr>`;
    if (tfoot) tfoot.style.display = 'none';
    renderizarTarjetasUnidadesNegocio({});
    mostrarNotaDescuento(0);
    return;
  }

  // 2. Agrupar por producto (tabla) y por unidad de negocio (tarjetas)
  const tarjetas = {};
  const productosAgrupados = {};
  // Suma (negativa) de los descuentos por docena: no se muestra como fila, pero se resta de los totales.
  let descuentoTotal = 0;
  let descuentoPromos = 0;   // parte de ese total que es de promos (script 92 les pone otro nombre)

  filas.forEach(item => {
    // El renglón de descuento (producto 999) guarda "docenas" en cantidad:
    // suma el monto (negativo) pero no cuenta como unidades vendidas.
    const esDescuento = Number(item.id_producto) === 999;
    const cant = esDescuento ? 0 : Number(item.unidades || 0);
    const monto = Number(item.monto || 0);

    const seccionNombre = seccionDe(item);
    const catNombre = item.categoria || 'Sin Categoría';

    // La bonificación (producto 999) no se muestra como producto: su monto (una fila por unidad de negocio) se suma a la tarjeta
    // de su unidad de negocio y al total de descuentos de la nota.
    if (esDescuento) {
      descuentoTotal += monto;
      if (item.producto === 'Descuento por promos') descuentoPromos += monto;
      sumarDescuentoATarjeta(tarjetas, item, monto);
      return;
    }

    // Acumulador de las tarjetas, por unidad de negocio
    sumarATarjeta(tarjetas, item, cant, monto);

    productosAgrupados[item.id_producto] = {
      seccion: seccionNombre,
      categoria: catNombre,
      producto: item.producto,
      permiteDocena: Boolean(item.permite_docena),
      unidades: cant,
      montoTotal: monto
    };
  });

  // Las unidades pueden quedar con decimales si hubo cobros parciales o devoluciones: se redondean a 2.
  const redondearUnidades = (n) => Math.round(n * 100) / 100;
  Object.values(productosAgrupados).forEach(r => { r.unidades = redondearUnidades(r.unidades); });

  // 3. Renderizar KPIs visuales superiores (el descuento por docena ya quedó en la tarjeta de su unidad de negocio)
  renderizarTarjetasUnidadesNegocio(tarjetas);

  // 4. Renderizar Tabla de Detalle
  // El orden lo define el selector "Ordenar por" y se aplica al dibujar las filas (dibujarFilasCobrado).
  const listaConsolidada = Object.values(productosAgrupados);

  // Sin filas que mostrar (por ejemplo, solo había un descuento): mismo aviso que sin ventas.
  if (listaConsolidada.length === 0) {
    filasCobrado = [];
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-3">No hay ventas cobradas para los filtros seleccionados.</td></tr>`;
    if (tfoot) tfoot.style.display = 'none';
    mostrarNotaDescuento(0);
    return;
  }

  let totalUnidadesGral = 0;
  // El total arranca en el descuento (negativo): así sigue siendo lo realmente vendido
  // aunque la fila del descuento ya no se vea.
  let totalMontoGral = descuentoTotal;

  listaConsolidada.forEach(row => {
    totalUnidadesGral += row.unidades;
    totalMontoGral += row.montoTotal;
  });

  filasCobrado = listaConsolidada;
  dibujarFilasCobrado();

  if (tfoot) {
   tfoot.style.display = 'table-footer-group';
    document.getElementById('total-resumen-unidades').innerText = `${formatearUnidades(redondearUnidades(totalUnidadesGral))} u.`;

    // Docenas del total: suman solo las unidades de negocio con todos sus productos con docena (si ninguna cumple, queda vacío).
    const docTotal = totalDocenas(tarjetas);
    document.getElementById('total-resumen-docenas').innerText = docTotal.texto;
    mostrarNotaDocenas('nota-resumen-docenas', docTotal.hayExcluidos);

    document.getElementById('total-resumen-monto').innerText = formatearPesos(totalMontoGral);
  }

  mostrarNotaDescuento(descuentoTotal, descuentoPromos);
}

// -----------------------------------------------------------------------------
// generarResumenEntregado  (interna)
//   Solapa "Entregado": unidades entregadas por producto en el rango (por fecha de entrega, tomada del
//   historial del pedido en la base), sin importes. Cuenta aunque el pedido todavía no se haya cobrado.
//   Las unidades son enteras (las del pedido), sin reparto proporcional. Pedidos anulados y el
//   descuento por docena (producto 999) ya vienen excluidos desde la base.
// -----------------------------------------------------------------------------
async function generarResumenEntregado(fDesde, fHasta, idCliente) {
  const tbody = document.getElementById('tbody-entregado-productos');
  const tfoot = document.getElementById('tfoot-entregado-productos');
  if (!tbody) return;

  const { data: filas, error } = await supabaseAdmin.rpc('unidades_entregadas_por_producto', {
    p_desde: fDesde,
    p_hasta: fHasta,
    p_id_cliente: idCliente ? Number(idCliente) : null
  });

  // Si mientras esperaba la respuesta se cambió de solapa, esta respuesta ya no corresponde.
  if (vistaActiva !== 'ENTREGADO') return;

  if (error) {
    mostrarNotificacion('Error al consultar las entregas: ' + mensajeErrorFuncion(error, 'reporte'), 'danger');
    return;
  }

  if (!filas || filas.length === 0) {
    filasEntregado = [];
    tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted py-3">No hay pedidos entregados para los filtros seleccionados.</td></tr>`;
    if (tfoot) tfoot.style.display = 'none';
    renderizarTarjetasUnidadesNegocio({}, false);
    return;
  }

  // Mismas tarjetas que la solapa "Cobrado" (por unidad de negocio), pero sin importes.
  const tarjetas = {};
  const lista = filas.map(item => {
    const unidades = Number(item.unidades || 0);
    sumarATarjeta(tarjetas, item, unidades, 0);
    return {
      seccion: seccionDe(item),
      categoria: item.categoria || 'Sin Categoría',
      producto: item.producto,
      permiteDocena: Boolean(item.permite_docena),
      unidades
    };
  });

  renderizarTarjetasUnidadesNegocio(tarjetas, false);

  // El orden lo define el selector "Ordenar por" y se aplica al dibujar las filas (dibujarFilasEntregado).
  const totalUnidades = lista.reduce((suma, row) => suma + row.unidades, 0);
  filasEntregado = lista;
  dibujarFilasEntregado();

  if (tfoot) {
    tfoot.style.display = 'table-footer-group';
    document.getElementById('total-entregado-unidades').innerText = `${formatearUnidades(totalUnidades)} u.`;
    // Igual que en "Cobrado": suman solo las unidades de negocio con todos sus productos con docena.
    const docTotal = totalDocenas(tarjetas);
    document.getElementById('total-entregado-docenas').innerText = docTotal.texto;
    mostrarNotaDocenas('nota-entregado-docenas', docTotal.hayExcluidos);
  }
}

// -----------------------------------------------------------------------------
// mostrarNotaImpagos  (interna)
//   Avisa cuántos pedidos están entregados pero con saldo sin cobrar y por cuánto. Se buscan por su
//   FECHA DE PEDIDO dentro del rango (y del cliente, si hay uno elegido). Esa plata NO está en los totales:
//   entra al reporte el día que se cobra. Si no hay ninguno, la nota se oculta.
//   (Antes eran los pedidos ENTREGADO_IMPAGO; ahora es ENTREGADO con saldo mayor a cero, de VW_PEDIDO_SALDO.)
// -----------------------------------------------------------------------------
async function mostrarNotaImpagos(fDesde, fHasta, idCliente) {
  const nota = document.getElementById('nota-resumen-impagos');
  if (!nota) return;

  let query = supabaseAdmin
    .from('VW_PEDIDO_SALDO')
    .select('id_pedido, saldo')
    .eq('estado', 'ENTREGADO')
    .gt('saldo', 0)
    .gte('fecha', fDesde)
    .lte('fecha', fHasta);
  if (idCliente) query = query.eq('id_cliente', idCliente);

  const { data, error } = await query;

  // Si la consulta falla, no se muestra nada: es solo un aviso extra, el reporte sigue igual.
  if (error || !data || data.length === 0) {
    nota.classList.add('d-none');
    return;
  }

  const cantidad = data.length;
  const monto = formatearPesos(data.reduce((suma, p) => suma + Number(p.saldo || 0), 0));
  nota.innerText = `Hay ${cantidad} ${cantidad === 1 ? 'pedido entregado' : 'pedidos entregados'} con saldo sin cobrar en este período, por ${monto}. No están incluidos en los totales: aparecen cuando se cobran.`;
  nota.classList.remove('d-none');
}


// -----------------------------------------------------------------------------
// mostrarNotaDescuento  (interna)
//   Como la bonificación no es una fila, los totales ya la traen restada. Esta nota lo
//   aclara debajo de la tabla. Con 0 se oculta.
// -----------------------------------------------------------------------------
function mostrarNotaDescuento(descuento, promos = 0) {
  const nota = document.getElementById('nota-resumen-descuento');
  if (!nota) return;
  const hay = Number(descuento) !== 0;
  nota.classList.toggle('d-none', !hay);
  if (hay) {
    const partes = [['por docena', descuento - promos], ['por promos', promos]]
      .filter(([, n]) => Math.round(n * 100) !== 0)
      .map(([texto, n]) => `${texto} por -${formatearPesos(Math.abs(n))}`);
    nota.innerText = `Los totales incluyen descuentos ${partes.join(' y ')}.`;
  }
}

// Dibuja una tarjeta por unidad de negocio, con ventas en el rango. Orden alfabético y "Otros" al final.
// conMonto = false (solapa "Entregado"): las tarjetas muestran solo unidades, sin importes.
function renderizarTarjetasUnidadesNegocio(tarjetas, conMonto = true) {
  const cont = document.getElementById('contenedor-kpis-grupos');
  if (!cont) return;

  const claves = Object.keys(tarjetas).sort((a, b) =>
    (a === 'OTROS') - (b === 'OTROS') || a.localeCompare(b));

  // Sin ventas en el rango no hay tarjetas (la tabla de abajo ya avisa que no hay datos).
  if (claves.length === 0) {
    cont.innerHTML = '';
    return;
  }

  const html = claves.map(clave => {
    const g = tarjetas[clave];
    // Las docenas se muestran solo si TODOS los productos dla unidad de negocio permiten docena (en una unidad de negocio mezclada
    // el número cubre solo una parte de las unidades y confunde).
    const docenas = g.unidadesDocena > 0 && docenasDeUnidadNegocio(infoDocenas, clave)
      ? ` <small class="text-muted">(${formatearDocenas(g.unidadesDocena)} doc.)</small>`
      : '';
    const lineaMonto = conMonto
      ? `<span class="progress-description text-success font-weight-bold">${formatearPesos(g.monto)}</span>`
      : '';
    return `
      <div class="col-md-4 col-sm-6 mb-2">
        <div class="info-box bg-light border">
          ${decoracionTarjeta(clave)}
          <div class="info-box-content">
            <span class="info-box-text font-weight-bold">${esc(tituloTarjeta(clave, g.pestanas))}</span>
            <span class="info-box-number text-dark">${formatearUnidades(g.unidades)} u.${docenas}</span>
            ${lineaMonto}
          </div>
        </div>
      </div>`;
  }).join('');

  // Con más de 3 unidades de negocio, las tarjetas pasan a una segunda fila.
  cont.innerHTML = `<div class="row mb-3">${html}</div>`;
}
