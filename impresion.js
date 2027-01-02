import { supabaseAdmin } from './config.js';
import { titularNombre } from './precios.js';   // nombre visible dla unidad de negocio en el renglón de descuento por docena
import { formatearPesos } from './utils.js';   // formato único de importes ($ 43.000); utils.js no importa nada: sin riesgo de círculo

// Escapa texto antes de insertarlo con innerHTML (evita inyección de HTML/JS).
// nombre_referencia lo escribe un cliente anónimo desde la web.
function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export async function obtenerPedidoParaImprimir(idPedido) {
  // Se agregan id, id_categoria e id_producto al SELECT para que el filtro funcione
  const { data: pedido, error } = await supabaseAdmin
    .from('TB_TPEDIDOS')
    .select('*, TB_BCLIENTES(nombre), TB_DPEDIDOS(id_producto, cantidad, precioUnitario, subTotal, id_grupo_docena, id_combo, TB_BUNIDADES_NEGOCIO(nombre), TB_BGRUPOS_DOCENA(nombre), TB_BPRODUCTOS(id, id_categoria, nombre, TB_BCATEGORIAS(nombre))), TB_DPEDIDOS_COMBOS(id, nombre)')
    .eq('id', idPedido)
    .single();

  if (error || !pedido) {
    console.error('Error al obtener pedido para imprimir:', error);
    return null;
  }

  // Cobros del pedido (script 49): medios, lo pagado y lo que falta. Si no se pueden leer, el ticket
  // sale igual y dice "Sin cobrar".
  const { data: pago } = await supabaseAdmin
    .from('VW_PEDIDO_SALDO')
    .select('pagado, saldo, medios')
    .eq('id_pedido', idPedido)
    .maybeSingle();
  pedido._pago = pago || null;
  return pedido;
}

// esModificada: comanda de un pedido que estaba Listo y se cambió: sale marcada para que la cocina lo rehaga.
export function imprimirComprobante(pedido, esComandaCocina = false, esModificada = false) {
  if (!pedido) return;

  let ticketElem = document.getElementById('ticket-impresion');
  if (!ticketElem) {
    ticketElem = document.createElement('div');
    ticketElem.id = 'ticket-impresion';
    document.body.appendChild(ticketElem);
  }

  const clienteNombre = pedido.nombre_referencia || pedido.TB_BCLIENTES?.nombre || 'Consumidor Final';

  // Línea "Pago:" del ticket: medios si ya se cobró; "resta $X" si el pago es parcial; "Sin cobrar" si no hay pagos.
  const pago = pedido._pago;
  let textoPago = 'Sin cobrar';
  if (pago && Number(pago.pagado) > 0) {
    textoPago = pago.medios || 'Pagado';
    if (Number(pago.saldo) > 0) textoPago += ` · resta ${formatearPesos(pago.saldo)}`;
  }
  
  // Formatear hora de creación
  // Siempre en hora de Argentina, aunque el equipo tenga mal la zona.
  const opcionesHora = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' };
  const horaPedido = pedido.created_at 
    ? new Date(pedido.created_at).toLocaleTimeString('es-AR', opcionesHora)
    : new Date().toLocaleTimeString('es-AR', opcionesHora);

  const items = pedido.TB_DPEDIDOS || [];

  // Función helper para detectar si es el ítem de descuento
  const esItemDescuento = (item) => {
    const idCat = Number(item.TB_BPRODUCTOS?.id_categoria);
    return idCat === 99;
  };

  // FILTRO: Excluir el producto de descuento si es comanda de cocina
  // (en el ticket del cliente también se oculta un renglón de descuento en $0)
  const itemsAImprimir = esComandaCocina 
    ? items.filter(item => !esItemDescuento(item))
    : items.filter(item => !esItemDescuento(item) || Number(item.subTotal) !== 0);

  // Los renglones de descuento por docena van siempre al final, aunque la base devuelva las líneas en otro
  // orden (pasa en algunos pedidos viejos). sort() es estable: el resto de las líneas no se mueve.
  // Con promos: cada una en su bloque (productos y sus descuentos) y al final lo suelto.
  itemsAImprimir.sort((a, b) => (a.id_combo ?? Infinity) - (b.id_combo ?? Infinity)
    || esItemDescuento(a) - esItemDescuento(b)
    || (a.id_grupo_docena == null) - (b.id_grupo_docena == null));   // primero docena, después promo

  const promos = pedido.TB_DPEDIDOS_COMBOS || [];
  let promoAnterior;
  const filaHTML = (item) => {
    const esDescuento = esItemDescuento(item);

    // Descuento de la promo: renglón 999 de un combo, sin grupo de docena.
    if (esDescuento && item.id_combo != null && item.id_grupo_docena == null) {
      const unidad = item.TB_BUNIDADES_NEGOCIO?.nombre;
      return `
        <div class="linea-item">
          <span class="cant"></span>
          <span class="nombre">${esc('Desc. promo' + (unidad ? ' · ' + titularNombre(unidad) : ''))}</span>
          <span class="precio">${formatearPesos(-Math.abs(item.subTotal))}</span>
        </div>
      `;
    }

    // Renglón de descuento exclusivo para el comprobante del cliente
    if (esDescuento) {
      // Grupo de docena; los pedidos anteriores al script 86 solo tienen la unidad de negocio.
      const unidad = item.TB_BUNIDADES_NEGOCIO?.nombre;
      const grupo = item.TB_BGRUPOS_DOCENA?.nombre || (unidad ? titularNombre(unidad) : '');
      return `
        <div class="linea-item text-danger" style="color: #dc3545;">
          <span class="cant">${item.cantidad} doc.</span>
          <span class="nombre">${esc(grupo ? 'Desc. docena · ' + grupo : 'Descuento por Docena')}</span>
          <span class="precio">${formatearPesos(-Math.abs(item.subTotal))}</span>
        </div>
      `;
    }

    const esDocena = item.cantidad >= 12 && (item.cantidad % 12 === 0);
    const cantTexto = esDocena ? `${item.cantidad / 12} doc.` : `${item.cantidad} u.`;
    
    const categoriaNombre = item.TB_BPRODUCTOS?.TB_BCATEGORIAS?.nombre;
    const nombreProd = categoriaNombre 
      ? `${categoriaNombre} ${item.TB_BPRODUCTOS?.nombre || 'Producto'}` 
      : (item.TB_BPRODUCTOS?.nombre || 'Producto');
    
    if (esComandaCocina) {
      return `
        <div class="linea-item">
          <span class="cant">${cantTexto}</span>
          <span class="nombre">${esc(nombreProd)}</span>
        </div>
      `;
    }

    return `
      <div class="linea-item">
        <span class="cant">${cantTexto}</span>
        <span class="nombre">${esc(nombreProd)}</span>
        <span class="precio">${formatearPesos(item.subTotal)}</span>
      </div>
    `;
  };

  // Encabezado de cada bloque, para que en cocina se sepa qué va junto.
  const filasHTML = itemsAImprimir.map(item => {
    let encabezado = '';
    const idPromo = item.id_combo ?? null;
    if (promos.length && idPromo !== promoAnterior) {
      promoAnterior = idPromo;
      const titulo = idPromo === null ? 'SUELTOS' : `PROMO: ${promos.find(c => c.id === idPromo)?.nombre || ''}`;
      encabezado = `<div class="linea-item"><strong>${esc(titulo)}</strong></div>`;
    }
    return encabezado + filaHTML(item);
  }).join('');

  ticketElem.innerHTML = `
    <div class="ticket-wrapper">
      <div class="encabezado">
        <h2>🍕 CRUDITAS 🥟</h2>
        <p class="subtitulo">${esComandaCocina ? (esModificada ? '*** COMANDA MODIFICADA ***' : '*** COMANDA COCINA ***') : 'COMPROBANTE DE VENTA'}</p>
        <hr class="dashed">
        <p><strong>Pedido #${pedido.id}</strong> | ${horaPedido} hs</p>
        <p><strong>Cliente:</strong> ${esc(clienteNombre)}</p>
        ${!esComandaCocina ? `<p><strong>Pago:</strong> ${esc(textoPago)}</p>` : ''}
      </div>
      
      <hr class="dashed">
      
      <div class="cuerpo-items">
        ${filasHTML}
      </div>
      
      <hr class="dashed">
      
      ${!esComandaCocina ? `
        <div class="total-linea">
          <span>TOTAL:</span>
          <strong>${formatearPesos(pedido.importe_total)}</strong>
        </div>
        <hr class="dashed">
        <p class="pie-pagina">¡Muchas gracias por su compra!</p>
      ` : ''}
    </div>
  `;

  // Disparar la impresión nativa
  window.print();
}


// =============================================================================
// IMPRESIÓN AUTOMÁTICA AL TOMAR UN PEDIDO (la llama pos.js según las preferencias de
// preferencias.js). Reutiliza obtenerPedidoParaImprimir e imprimirComprobante.
// =============================================================================

// Pausa corta. Sirve para que la 2ª impresión no pise a la 1ª cuando el navegador imprime
// directo (modo kiosco): se espera a que la primera ya haya salido hacia la impresora.
const esperar = (ms) => new Promise(resolver => setTimeout(resolver, ms));

// Lee el pedido ya guardado y manda a imprimir la comanda y/o el ticket.
// Si hay que imprimir los dos, va primero la comanda y después el ticket.
// Devuelve true si imprimió, false si no encontró el pedido.
export async function imprimirAutomatico(idPedido, { comanda = false, ticket = false, modificada = false } = {}) {
  const pedido = await obtenerPedidoParaImprimir(idPedido);
  if (!pedido) return false;

  if (comanda) imprimirComprobante(pedido, true, modificada);
  if (comanda && ticket) await esperar(700);
  if (ticket) imprimirComprobante(pedido, false);
  return true;
}

// Imprime una comanda y un ticket de PRUEBA (no toca la base), para comprobar la impresora
// y el ancho del papel. Se usa desde la pantalla "Impresión".
export async function imprimirPrueba() {
  const pedido = {
    id: 'PRUEBA',
    created_at: new Date().toISOString(),
    nombre_referencia: 'Prueba de impresión',
    importe_total: 3000,
    _pago: { pagado: 3000, saldo: 0, medios: 'Efectivo' },
    TB_DPEDIDOS: [
      { cantidad: 12, subTotal: 2400, TB_BPRODUCTOS: { id: 0, id_categoria: 0, nombre: 'Producto de prueba', TB_BCATEGORIAS: { nombre: 'Empanada' } } },
      { cantidad: 1,  subTotal: 600,  TB_BPRODUCTOS: { id: 0, id_categoria: 0, nombre: 'Otro producto',    TB_BCATEGORIAS: { nombre: 'Pizza' } } }
    ]
  };
  imprimirComprobante(pedido, true);
  await esperar(700);
  imprimirComprobante(pedido, false);
}
