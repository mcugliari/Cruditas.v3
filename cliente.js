import { supabasePublic } from './config.js';
import { buscarPrecio, resumirPedido, precioDocenaDeGrupo, titularNombre } from './precios.js';

let cacheCategorias = [];
let cacheProductos = [];
let cachePrecios = [];
let cachePreciosGrupo = [];   // precio de la docena por grupo (menu_publico)
let carrito = {}; // { id_producto: cantidad }
let bloqueDeProducto = {}; // { id_producto: id del bloque (g0, g1...) } (se arma al dibujar el menú)
let productosDeBloque = {}; // { id del bloque: [ids de producto en el orden del menú] } (para el resumen de lo elegido)
let enviando = false; // true mientras se está enviando el pedido (evita envíos duplicados)

// Categorías desplegables: false = arranca abierta solo la primera; true = arrancan todas abiertas.
const ABRIR_TODAS_LAS_CATEGORIAS = false;

// Foto FIJA por sección: la misma imagen en todas las tarjetas de la sección. Los archivos van en la
// carpeta "img" junto a cliente.html. Se elige la foto cuando el nombre de la sección CONTIENE la clave
// (ej.: "Pizzas" contiene "pizza"). Si el archivo no existe o no carga, se ve el ícono de la sección.
const FOTOS_SECCION = {
  empanada: 'img/empanada.jpg',
  canastita: 'img/canastita.jpg',
  pizza: 'img/pizza.jpg'
};

// WhatsApp del NEGOCIO al que apunta el botón "Avisarnos por WhatsApp" de la pantalla "Pedido recibido".
// No está escrito acá: se lee de la base (función whatsapp_negocio, script 40) y se cambia con un UPDATE.
// Solo dígitos, formato internacional (549 + característica + número). Si está vacío, el botón no se muestra.
let whatsappNegocio = '';

// Datos fijos del local que se muestran al confirmar el pedido (bajo "Retiro por el local").
// Dejá '' lo que no quieras mostrar: si los tres están vacíos, no aparece nada.
const INFO_LOCAL = {
  direccion: 'Catriel 4806 - La Tablada',   // ej.: 'Av. Siempre Viva 123, Springfield'
  horario: 'Lun a Sáb de 17 a 20 hs',     // ej.: 'Lun a Sáb de 10 a 21 hs'
  pago: 'Efectivo al retirar o transferencia'         // ej.: 'Efectivo al retirar o transferencia'
};

// Token opcional del link (?t=...). Lo genera el bot desde el servidor.
// Cliente consumidor final, lista de precios y medio de pago se fijan en la base.
const TOKEN_LINK = new URLSearchParams(window.location.search).get('t');

// Escapa texto antes de ponerlo en innerHTML (evita inyección de HTML/JS)
function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// Importe en pesos con formato argentino. Enteros sin decimales; si hay centavos, hasta 2.
// Ejemplo: 17000 -> '$17.000'   |   26533.33 -> '$26.533,33'
function formatoPesos(n) {
  return '$' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
}

const MENSAJES_ERROR = {
  demasiados_pedidos: 'Ya enviaste varios pedidos hace poco. Si necesitás cambiar algo, escribinos por WhatsApp.',
  servicio_ocupado: 'Estamos recibiendo muchos pedidos. Probá de nuevo en unos minutos.',
  link_invalido: 'Este link venció o ya fue usado. Pedí uno nuevo por WhatsApp.',
  producto_invalido: 'Algún producto del pedido ya no está disponible. Recargá la página e intentá de nuevo.',
  datos_invalidos: 'Revisá tu nombre y teléfono (solo números, con característica).'
};

function mensajeError(err) {
  const clave = Object.keys(MENSAJES_ERROR).find(k => (err?.message || '').includes(k));
  return MENSAJES_ERROR[clave] || 'No pudimos guardar el pedido. Intentá de nuevo en un momento.';
}

document.addEventListener('DOMContentLoaded', async () => {
  // UN solo oyente para todos los botones + y −. El menú se dibuja una vez y al tocar
  // solo se actualiza la tarjeta tocada (no se rehace todo, así las categorías
  // desplegadas/cerradas se mantienen).
  document.getElementById('contenedor-productos-cliente')?.addEventListener('click', alTocarCantidad);

  // El número del negocio se pide aparte y SIN esperar: si falla, solo no aparece el botón de WhatsApp.
  cargarWhatsAppNegocio();

  await cargarDatosMenu();

  // Al abrir el modal: vuelve al paso de datos, autocompleta lo que vino en la URL y arma el desglose.
  $('#modalConfirmarCliente').on('show.bs.modal', prepararModalConfirmacion);

  // Mientras se está enviando no se puede cerrar el modal (ni con la X ni tocando afuera).
  $('#modalConfirmarCliente').on('hide.bs.modal', (e) => {
    if (enviando) e.preventDefault();
  });

  document.getElementById('btn-confirmar-pedido')?.addEventListener('click', () => {
    $('#modalConfirmarCliente').modal('show');
  });

  document.getElementById('btn-finalizar-pedido')?.addEventListener('click', enviarPedidoASupabase);
});

// Pide a la base el WhatsApp del negocio. Cualquier error se ignora (queda vacío y no se muestra el botón).
async function cargarWhatsAppNegocio() {
  try {
    const { data, error } = await supabasePublic.rpc('whatsapp_negocio');
    if (error) throw error;
    whatsappNegocio = String(data ?? '').replace(/\D/g, '');
  } catch (err) {
    console.warn('No se pudo leer el WhatsApp del negocio (el botón no se mostrará):', err);
  }
}

async function cargarDatosMenu() {
  const contenedor = document.getElementById('contenedor-productos-cliente');

  try {
    const { data: menu, error: errMenu } = await supabasePublic.rpc('menu_publico');
    if (errMenu) throw errMenu;

    // Cada categoría llega con `seccion` (bloques del formulario) y `unidad_negocio` (docenas). Script 82.
    cacheCategorias = menu?.categorias || [];
    cacheProductos = menu?.productos || [];
    cachePrecios = menu?.precios || [];
    cachePreciosGrupo = menu?.precios_grupo || [];

    if (cacheProductos.length === 0) {
      if (contenedor) {
        contenedor.innerHTML = '<p class="text-center text-muted my-4">No hay productos disponibles en este momento.</p>';
      }
      return;
    }

    renderizarMenuPorCategorias();

  } catch (err) {
    console.error('Error al cargar datos del menú para clientes:', err);
    if (contenedor) {
      contenedor.innerHTML = '<p class="text-danger text-center my-4">Error al conectar con la base de datos.</p>';
    }
  }
}

// -----------------------------------------------------------------------------
// Secciones, íconos y orden: MISMA lógica que el POS (pos.js), para que el menú del cliente se vea
// agrupado igual: Empanada / Canastita / Pizzas (sin abrir por Simple, Especial y Premium).
// Si se cambia la lógica en pos.js, cambiarla también acá.
// -----------------------------------------------------------------------------

// Sección (bloque) de una categoría. Si la categoría no tiene sección cargada, usa su propio nombre.
function seccionDeCategoria(cat) {
  return String(cat.seccion || '').trim() || String(cat.nombre || '').trim();
}

// La sección "sistema" (bonificaciones) no se muestra. Se mantiene también la comprobación del id 99.
function esCategoriaSistema(cat) {
  return Number(cat.id) === 99 || seccionDeCategoria(cat).toUpperCase() === 'SISTEMA';
}

// (titularNombre -'PIZZAS' -> 'Pizzas'- y unidadDeNegocio viven en precios.js: una sola copia para el POS y este formulario.)

// Clase del ícono de Font Awesome según el nombre (los mismos íconos que el POS).
function iconoCategoria(nombre) {
  const nom = String(nombre || '').toLowerCase();
  if (nom.includes('pizza')) return 'fa-pizza-slice';
  if (nom.includes('empanada')) return 'fa-cookie-bite';
  if (nom.includes('canastita')) return 'fa-shopping-basket';
  if (nom.includes('bebida')) return 'fa-wine-bottle';
  if (nom.includes('otros')) return 'fa-th-large';
  return 'fa-utensils'; // respaldo para cualquier categoría nueva
}

// Orden de las tarjetas: 1) por categoría (en el orden en que vienen), 2) por el campo "orden" del
// producto (el menor primero; los que no tienen número van al final), 3) por id.
function compararProductosCatalogo(a, b) {
  const posCategoria = p => cacheCategorias.findIndex(c => Number(c.id) === Number(p.id_categoria || p.idCategoria));
  // Sin orden = Infinity: queda al final. (Number(null) daría 0 y los pondría primeros.)
  const ordenDe = p => (p.orden === null || p.orden === undefined || p.orden === '') ? Infinity : Number(p.orden);

  const porCategoria = posCategoria(a) - posCategoria(b);
  if (porCategoria !== 0) return porCategoria;

  const oa = ordenDe(a);
  const ob = ordenDe(b);
  if (oa !== ob) return oa < ob ? -1 : 1; // (no se resta: Infinity - Infinity daría NaN)

  return Number(a.id) - Number(b.id);
}

// Clave de la foto fija de una sección ('' si no hay foto definida para esa sección).
function claveFotoSeccion(titulo) {
  const nom = String(titulo || '').toLowerCase();
  return Object.keys(FOTOS_SECCION).find(clave => nom.includes(clave)) || '';
}

// Pone la foto fija en las tarjetas. El ícono queda debajo SIEMPRE: la foto se agrega solo si el
// archivo carga. Se prueba UNA vez por foto (no una por tarjeta), así un archivo faltante no genera
// decenas de pedidos fallidos.
function cargarFotosFijas() {
  Object.entries(FOTOS_SECCION).forEach(([clave, url]) => {
    const fichas = document.querySelectorAll(`.prod-foto[data-foto="${clave}"]`);
    if (fichas.length === 0) return;

    const prueba = new Image();
    prueba.onload = () => {
      fichas.forEach(ficha => {
        if (ficha.querySelector('img')) return;
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        img.decoding = 'async';
        ficha.appendChild(img);
      });
    };
    prueba.src = url; // si el archivo no existe, no pasa nada: queda el ícono
  });
}

// -----------------------------------------------------------------------------
// renderizarMenuPorCategorias
//   Dibuja el menú UNA vez (al cargar), agrupado como el POS. Cada sección es un bloque desplegable
//   (Bootstrap "collapse"): el encabezado es un botón que abre/cierra la lista y muestra un globito
//   con las unidades elegidas aunque esté cerrado. Todos los encabezados tienen el mismo color.
// -----------------------------------------------------------------------------
function renderizarMenuPorCategorias() {
  const contenedor = document.getElementById('contenedor-productos-cliente');
  if (!contenedor) return;

  // Secciones SIN repetir, en el orden en que aparecen las categorías. La clave va en minúsculas
  // para que 'Pizzas' y 'PIZZAS' cuenten como la misma sección.
  const secciones = new Map(); // clave -> { titulo, ids: ids de las categorías de la sección }
  cacheCategorias.forEach(cat => {
    if (esCategoriaSistema(cat)) return;
    const nombreSeccion = seccionDeCategoria(cat);
    const clave = nombreSeccion.toLowerCase();
    // foto: nombre_foto de la sección (no cambia al renombrarla); si no viene, se usa el título como antes.
    if (!secciones.has(clave)) secciones.set(clave, { titulo: titularNombre(nombreSeccion), foto: cat.nombre_foto, ids: new Set() });
    secciones.get(clave).ids.add(Number(cat.id));
  });

  // Aviso de la promo por docena (solo si hay productos docenables).
  let html = cacheProductos.some(p => p.m_permite_docena)
    ? '<p class="nota-docena"><i class="fas fa-tags mr-1" aria-hidden="true"></i>Docena: mezclá sabores de empanadas y canastitas y llevás el precio de docena.</p>'
    : '';
  let indice = 0;
  bloqueDeProducto = {};
  productosDeBloque = {};

  secciones.forEach(seccion => {
    // Productos de TODAS las categorías de la sección, en el orden del catálogo (sin el producto 999).
    const prodsSeccion = cacheProductos
      .filter(p => Number(p.id) !== 999 && seccion.ids.has(Number(p.id_categoria || p.idCategoria)))
      .sort(compararProductosCatalogo);
    if (prodsSeccion.length === 0) return;

    const idDom = `g${indice}`;
    const abierta = ABRIR_TODAS_LAS_CATEGORIAS || indice === 0;
    indice++;

    // Precio de cada producto tal como se muestra (la docena solo cuenta si el producto la permite).
    // Si TODOS los productos de la sección tienen el mismo precio, se muestra una sola vez en el encabezado
    // y las tarjetas quedan sin precio (menos repetición). Si alguno difiere, cada tarjeta muestra el suyo.
    const preciosSeccion = {};
    prodsSeccion.forEach(p => {
      const pr = obtenerPrecioProductoCliente(p.id, p.id_categoria || p.idCategoria);
      preciosSeccion[p.id] = { unidad: pr.unidad || 0, docena: (p.m_permite_docena && pr.docena) ? pr.docena : 0 };
    });
    const clavesPrecio = new Set(prodsSeccion.map(p => `${preciosSeccion[p.id].unidad}|${preciosSeccion[p.id].docena}`));
    const precioDeSeccion = preciosSeccion[prodsSeccion[0].id];
    // Precio único solo si es mayor a 0 (con un precio faltante, mejor que cada tarjeta lo muestre).
    const precioUnico = clavesPrecio.size === 1 && precioDeSeccion.unidad > 0;
    const htmlPrecioSeccion = precioUnico
      ? `<span class="cat-precio">${formatoPesos(precioDeSeccion.unidad)} c/u${precioDeSeccion.docena ? ` · Docena ${formatoPesos(precioDeSeccion.docena)}` : ''}</span>`
      : '';
    productosDeBloque[idDom] = prodsSeccion.map(p => p.id);

    const icono = iconoCategoria(seccion.titulo);
    const claveFoto = claveFotoSeccion(seccion.foto || seccion.titulo);
    // Si la sección reúne varias categorías (ej. Pizzas: Simple, Especial, Premium), cada tarjeta
    // muestra una etiqueta chica con la suya, porque el precio puede cambiar entre ellas.
    const variasCategorias = seccion.ids.size > 1;

    html += `
      <section class="grupo-cat">
        <button type="button" class="cat-header ${abierta ? '' : 'collapsed'}"
                data-toggle="collapse" data-target="#cat-${idDom}"
                aria-expanded="${abierta ? 'true' : 'false'}" aria-controls="cat-${idDom}">
          <span class="cat-titulo"><i class="fas ${icono}" aria-hidden="true"></i>
            <span class="cat-textos">
              <span class="cat-nombre">${esc(seccion.titulo)}</span>
              ${htmlPrecioSeccion}
              <span class="cat-seleccion" id="sel-${idDom}"></span>
            </span>
          </span>
          <span class="cat-der">
            <span class="cat-badge d-none" id="badge-${idDom}"></span>
            <i class="fas fa-chevron-down cat-chevron" aria-hidden="true"></i>
          </span>
        </button>
        <div class="collapse ${abierta ? 'show' : ''}" id="cat-${idDom}">
          <div class="cat-lista">
    `;

    prodsSeccion.forEach(p => {
      bloqueDeProducto[p.id] = idDom;

      const cant = carrito[p.id] || 0;
      const idCatProd = p.id_categoria || p.idCategoria;
      const precios = obtenerPrecioProductoCliente(p.id, idCatProd);

      let htmlEtiqueta = '';
      if (variasCategorias) {
        const cat = cacheCategorias.find(c => Number(c.id) === Number(idCatProd));
        if (cat) htmlEtiqueta = `<span class="prod-cat">${esc(cat.nombre)}</span>`;
      }

      // Jerarquía: nombre (protagonista) > precio por unidad > precio por docena (discreto)
      let htmlDocena = '';
      if (p.m_permite_docena && precios.docena) {
        htmlDocena = `<span class="prod-docena">Docena: ${formatoPesos(precios.docena)}</span>`;
      }

      // Precio en la tarjeta: solo si la sección NO tiene un precio único (en ese caso va en el encabezado).
      const htmlPrecio = precioUnico ? '' : `
                <div class="prod-precio">${formatoPesos(precios.unidad)} <span class="prod-unidad">c/u</span></div>
                ${htmlDocena}`;

      // Foto propia del producto (columna imagen_url, como en el POS). Si no viene o no carga, queda la foto de la sección / el ícono.
      const urlFoto = urlImagenSegura(p.imagen_url);

      html += `
            <div class="prod-card ${cant > 0 ? 'en-carrito' : ''}" data-prod="${p.id}">
              <div class="prod-foto" ${(claveFoto && !urlFoto) ? `data-foto="${claveFoto}"` : ''} aria-hidden="true">
                <i class="fas ${icono}"></i>
                ${urlFoto ? `<img src="${esc(urlFoto)}" alt="" width="64" height="64" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
              </div>
              <div class="prod-info">
                ${htmlEtiqueta}
                <div class="prod-nombre">${esc(p.nombre)}</div>
                ${htmlPrecio}
              </div>
              <div class="qty">
                <button type="button" class="qty-btn qty-menos" data-accion="restar" data-id="${p.id}"
                        aria-label="Quitar uno de ${esc(p.nombre)}" ${cant === 0 ? 'disabled' : ''}>&minus;</button>
                <span class="qty-num" aria-live="polite">${cant}</span>
                <button type="button" class="qty-btn qty-mas" data-accion="sumar" data-id="${p.id}"
                        aria-label="Agregar uno de ${esc(p.nombre)}">+</button>
              </div>
            </div>
      `;
    });

    html += `
          </div>
        </div>
      </section>
    `;
  });

  contenedor.innerHTML = html;

  // Globitos de las secciones y barra de abajo, según lo que ya haya en el carrito.
  for (let i = 0; i < indice; i++) actualizarBadgeSeccion(`g${i}`);
  actualizarBarraCarrito();

  // Fotos fijas por sección (solo se agregan si el archivo carga).
  cargarFotosFijas();
}

// Atiende los toques en + y − (delegación: un solo oyente sobre el contenedor).
function alTocarCantidad(e) {
  const btn = e.target.closest('.qty-btn');
  if (!btn || btn.disabled) return;
  cambiarCantidad(Number(btn.dataset.id), btn.dataset.accion === 'sumar' ? 1 : -1);
}

// Precio { unidad, docena } de un producto. La búsqueda vive en precios.js (la misma que usa el POS, con pruebas
// automáticas en tests/). Acá no se filtra por lista: menu_publico ya devuelve los precios de UNA sola lista.
function obtenerPrecioProductoCliente(idProd, idCat) {
  const { unidad } = buscarPrecio(cachePrecios, idProd, idCat);
  // La docena es la del grupo de docena de la categoría (0 = no hay).
  const cat = cacheCategorias.find(c => Number(c.id) === Number(idCat));
  return { unidad, docena: precioDocenaDeGrupo(cachePreciosGrupo, cat?.id_grupo_docena) };
}

function cambiarCantidad(idProd, cambio) {
  const actual = carrito[idProd] || 0;
  const nuevo = actual + cambio;

  if (nuevo <= 0) {
    delete carrito[idProd];
  } else {
    carrito[idProd] = nuevo;
  }

  // Se actualiza solo lo que cambió (tarjeta, globito de su categoría y barra de abajo).
  actualizarTarjeta(idProd);
  actualizarBadgeSeccion(bloqueDeProducto[idProd]);
  actualizarBarraCarrito();
}

// Pone en la tarjeta de un producto la cantidad actual: número, resaltado y botón −.
function actualizarTarjeta(idProd) {
  const card = document.querySelector(`.prod-card[data-prod="${Number(idProd)}"]`);
  if (!card) return;

  const cant = carrito[idProd] || 0;
  card.classList.toggle('en-carrito', cant > 0);

  const num = card.querySelector('.qty-num');
  if (num) num.textContent = cant;

  const menos = card.querySelector('.qty-menos');
  if (menos) menos.disabled = cant === 0;
}

// Globito del encabezado de una sección: unidades elegidas en él (oculto si es 0).
function actualizarBadgeSeccion(idDom) {
  const badge = document.getElementById(`badge-${idDom}`);
  if (!badge) return;

  let unidades = 0;
  Object.entries(carrito).forEach(([idProd, cant]) => {
    if (bloqueDeProducto[idProd] === idDom) unidades += cant;
  });

  badge.textContent = `${unidades} u.`;
  badge.classList.toggle('d-none', unidades === 0);

  // Resumen de lo elegido ("Carne ×3, Pollo ×3"): se ve en el encabezado solo cuando la categoría está plegada.
  const cabecera = badge.closest('.cat-header');
  const resumen = document.getElementById(`sel-${idDom}`);
  if (cabecera && resumen) {
    const partes = (productosDeBloque[idDom] || [])
      .filter(id => (carrito[id] || 0) > 0)
      .map(id => {
        const p = cacheProductos.find(x => Number(x.id) === Number(id));
        return `${p ? p.nombre : ''} ×${carrito[id]}`;
      });
    resumen.textContent = partes.join(', ');
    cabecera.classList.toggle('con-seleccion', partes.length > 0);
  }
}

// (El descuento por docena y los totales del pedido viven en precios.js: es el MISMO código que usa el POS, con
//  pruebas automáticas en tests/. El servidor es la fuente de verdad: crear_pedido_cliente calcula el total real.)

// Cálculo centralizado para el cliente
function obtenerResumenCarritoCliente() {
  const lineasPedido = []; // una por producto del pedido: de acá salen los totales y el descuento (precios.js)
  const listaItems = [];

  Object.entries(carrito).forEach(([idProd, cant]) => {

    // FILTRO: Omitir el producto bonificación 999 del desglose normal
    if (Number(idProd) === 999) return;
    
    const p = cacheProductos.find(x => Number(x.id) === Number(idProd));
    if (!p) return;

    const cantidad = Number(cant) || 0;
    if (cantidad <= 0) return;

    const idCatProd = p.id_categoria || p.idCategoria;
    const precios = obtenerPrecioProductoCliente(p.id, idCatProd);
    const precioUnidad = precios.unidad || 0;
    const subTotal = cantidad * precioUnidad;

    // grupo de docena de la categoría (script 86): las docenas se arman dentro de cada grupo.
    const catProd = cacheCategorias.find(c => Number(c.id) === Number(idCatProd));
    lineasPedido.push({ cantidad, precioUnidad, precioDocena: precios.docena || 0, permiteDocena: !!p.m_permite_docena, grupoDocena: catProd?.id_grupo_docena ?? null });

    listaItems.push({
      id: p.id,
      nombre: p.nombre,
      cantidad: cantidad,
      precioUnitario: precioUnidad,
      subTotal: subTotal
    });
  });

  const {
    unidades: totalUnidades, subtotal: subtotalSinDescuento, docenasCompletas, descuentoTotal, descuentos, total
  } = resumirPedido(lineasPedido);

  // Nunca negativo (como estaba antes en esta pantalla).
  const totalFinal = Math.max(0, total);

  return {
    totalUnidades,
    subtotalSinDescuento,
    descuentoTotal,
    docenasCompletas,
    descuentos,
    totalFinal,
    listaItems
  };
}

function actualizarBarraCarrito() {
  const resumen = obtenerResumenCarritoCliente();

  const badgeQty = document.getElementById('cant-items-carrito');
  const badgeMonto = document.getElementById('monto-total-carrito');
  const btn = document.getElementById('btn-confirmar-pedido');

  if (badgeQty) badgeQty.innerText = `${resumen.totalUnidades} u.`;
  if (badgeMonto) badgeMonto.innerText = formatoPesos(resumen.totalFinal);

  if (btn) {
    if (resumen.totalUnidades > 0) {
      btn.removeAttribute('disabled');
    } else {
      btn.setAttribute('disabled', 'true');
    }
  }
}

// -----------------------------------------------------------------------------
// Modal de confirmación
// -----------------------------------------------------------------------------

// Texto del botón final. Incluye el total para que se vea qué importe se confirma.
function textoBotonConfirmar() {
  const total = obtenerResumenCarritoCliente().totalFinal;
  return `<i class="fas fa-check mr-1" aria-hidden="true"></i> CONFIRMAR PEDIDO · ${formatoPesos(total)}`;
}

// Bloquea / desbloquea el botón final. "html" opcional: si no viene, el texto normal.
function ponerBotonConfirmar(bloqueado, html) {
  const btn = document.getElementById('btn-finalizar-pedido');
  if (!btn) return;
  btn.disabled = bloqueado;
  btn.innerHTML = html ?? textoBotonConfirmar();
}

// Aviso rojo dentro del modal (reemplaza a los alert del navegador).
// "campo" opcional: el input que se marca y recibe el foco.
function mostrarErrorModal(mensaje, campo) {
  const caja = document.getElementById('cliente-error');
  if (caja) {
    caja.textContent = mensaje;
    caja.classList.remove('d-none');
  }
  if (campo) {
    campo.classList.add('is-invalid');
    campo.focus();
  }
}

function ocultarErrorModal() {
  document.getElementById('cliente-error')?.classList.add('d-none');
  ['cliente-nombre', 'cliente-telefono'].forEach(id => {
    document.getElementById(id)?.classList.remove('is-invalid');
  });
}

// Muestra el paso 1 (datos) y oculta el paso 2 (pedido recibido).
function mostrarPasoDatos() {
  document.getElementById('cliente-paso-datos')?.classList.remove('d-none');
  document.getElementById('cliente-paso-exito')?.classList.add('d-none');
}

// Dibuja dirección, horario y forma de pago bajo "Retiro por el local" (solo los que tengan texto).
function pintarInfoRetiro() {
  const el = document.getElementById('retiro-detalle');
  if (!el) return;
  const html = htmlInfoLocal();
  el.innerHTML = html;
  el.classList.toggle('d-none', html === '');
}

// Filas de INFO_LOCAL como HTML ('' si no hay ninguna cargada). Solo se muestran las que tienen texto.
function htmlInfoLocal() {
  return [
    ['fa-location-dot', INFO_LOCAL.direccion],
    ['fa-clock', INFO_LOCAL.horario],
    ['fa-wallet', INFO_LOCAL.pago]
  ]
    .filter(([, texto]) => String(texto || '').trim())
    .map(([icono, texto]) => `<div><i class="fas ${icono}" aria-hidden="true"></i>${esc(texto)}</div>`)
    .join('');
}

function prepararModalConfirmacion() {
  mostrarPasoDatos();
  ocultarErrorModal();
  pintarInfoRetiro();

  // Datos que pueden venir en el link del bot (?tel=...&nombre=...). Solo se completan
  // si el campo está vacío, para no pisar lo que la persona ya escribió.
  const params = new URLSearchParams(window.location.search);
  const telParam = params.get('tel');
  const nombreParam = params.get('nombre');

  const inputTel = document.getElementById('cliente-telefono');
  const inputNombre = document.getElementById('cliente-nombre');
  if (telParam && inputTel && !inputTel.value) inputTel.value = telParam;
  if (nombreParam && inputNombre && !inputNombre.value) inputNombre.value = nombreParam;

  renderizarResumenEnModalCliente();
  ponerBotonConfirmar(false);
}

// Nombre de la categoría de un producto (ej.: 'Canastita', 'Empanada', 'Pizza especial'). Sirve para distinguir
// productos que se llaman igual en categorías distintas (ej.: Caprese). Devuelve '' si no se encuentra.
function nombreCategoriaDeProducto(idProd) {
  const p = cacheProductos.find(x => Number(x.id) === Number(idProd));
  if (!p) return '';
  const cat = cacheCategorias.find(c => Number(c.id) === Number(p.id_categoria || p.idCategoria));
  return cat ? String(cat.nombre) : '';
}

function renderizarResumenEnModalCliente() {
  const contenedor = document.getElementById('resumen-pedido-modal-cliente');
  if (!contenedor) return;

  const resumen = obtenerResumenCarritoCliente();

  if (resumen.listaItems.length === 0) {
    contenedor.innerHTML = `<p class="text-center text-muted my-2">El carrito está vacío</p>`;
    return;
  }

  let html = `<ul class="list-group list-group-flush mb-3">`;

  resumen.listaItems.forEach(item => {
    // Categoría del producto, para distinguir por ejemplo un Caprese de Canastita de uno de Empanada.
    const categoria = nombreCategoriaDeProducto(item.id);
    const htmlCategoria = categoria ? `<span class="prod-cat">${esc(categoria)}</span>` : '';

    html += `
      <li class="list-group-item d-flex justify-content-between align-items-center p-2 bg-transparent border-bottom">
        <div>
          ${htmlCategoria}
          <strong class="d-block text-dark">${esc(item.nombre)}</strong>
          <small class="text-muted">${item.cantidad} u. x ${formatoPesos(item.precioUnitario)}</small>
        </div>
        <span class="font-weight-bold text-dark">${formatoPesos(item.subTotal)}</span>
      </li>
    `;
  });

  html += `</ul>`;

  // Subtotal y descuento (solo si hay descuento por docena). Son valores ya calculados en precios.js.
  if (resumen.descuentoTotal > 0) {
    html += `<div class="fila-calculo"><span>Subtotal</span><span>${formatoPesos(resumen.subtotalSinDescuento)}</span></div>`;
    // Un renglón por grupo de docena con descuento. Con un solo grupo no hace falta aclarar cuál es.
    const variosGrupos = resumen.descuentos.length > 1;
    const nombreGrupo = (id) => cacheCategorias.find(c => c.id_grupo_docena === id)?.grupo_docena || '';
    resumen.descuentos.forEach(d => {
      html += `
      <div class="fila-desc">
        <span><i class="fas fa-tag mr-1" aria-hidden="true"></i> Descuento por docena${variosGrupos ? ' · ' + esc(nombreGrupo(d.grupoDocena)) : ''}
          <small class="d-block">${d.docenas === 1 ? '1 docena promocional' : d.docenas + ' docenas promocionales'}</small></span>
        <span>-${formatoPesos(d.descuento)}</span>
      </div>`;
    });
  }

  html += `
    <div class="total-franja">
      <span class="font-weight-bold">TOTAL DEL PEDIDO</span>
      <span class="monto">${formatoPesos(resumen.totalFinal)}</span>
    </div>
  `;

  contenedor.innerHTML = html;
}

// Paso 2: "Pedido recibido". Resume lo pedido y cómo retirarlo. No promete ningún aviso: el local lo revisa antes
// de prepararlo, y el WhatsApp es opcional (la persona decide si lo manda). Es de un solo pedido: no hay botón para
// "hacer otro"; la persona cierra la página (el navegador no deja cerrarla desde el código).
//   items: [{ id, nombre, cantidad }] del pedido enviado (se copian antes de vaciar el carrito).
function mostrarPasoExito(idPedido, total, nombre, telefono, items = []) {
  const paso = document.getElementById('cliente-paso-exito');
  if (!paso) return;

  // Botón OPCIONAL: abre WhatsApp con el mensaje ya escrito hacia el negocio. Es un simple link (wa.me):
  // no usa la API de Meta, no cuesta nada y el cliente decide si lo manda.
  const numeroNegocio = whatsappNegocio;
  let htmlWhatsApp = '';
  if (numeroNegocio) {
    const mensajeWS = `Hola! Envié mi pedido *#${idPedido}* por *${formatoPesos(total)}* a nombre de *${nombre}*. Quedo atento a la confirmación!`;
    const urlWS = `https://wa.me/${numeroNegocio}?text=${encodeURIComponent(mensajeWS)}`;
    htmlWhatsApp = `
      <p class="exito-ws-ayuda">Si querés, avisanos por WhatsApp que enviaste el pedido.</p>
      <a class="btn btn-success btn-block font-weight-bold py-2 mb-3" href="${urlWS}" target="_blank" rel="noopener">
        <i class="fa-brands fa-whatsapp mr-1" aria-hidden="true"></i> AVISARNOS POR WHATSAPP
      </a>`;
  }

  // Detalle de lo pedido (sin precios por línea: el total es el que calculó el servidor).
  const htmlItems = items.map(i => {
    const categoria = nombreCategoriaDeProducto(i.id);
    const htmlCategoria = categoria ? `<span class="prod-cat">${esc(categoria)}</span>` : '';
    return `<li><span>${htmlCategoria}${esc(i.nombre)}</span><span class="cant">× ${esc(i.cantidad)}</span></li>`;
  }).join('');
  const htmlDetalle = items.length === 0 ? '' : `
      <ul class="exito-items">${htmlItems}</ul>`;

  const infoLocal = htmlInfoLocal();

  paso.innerHTML = `
    <div class="modal-body text-center py-4">
      <div class="mb-2" style="font-size: 3.2rem; color: #198754;"><i class="fas fa-circle-check" aria-hidden="true"></i></div>
      <h4 class="font-weight-bold text-dark mb-1">¡Pedido recibido!</h4>
      <p class="text-muted mb-3">Pedido <strong>#${esc(idPedido)}</strong> · Gracias por elegir CRUDITAS. El local lo revisa antes de prepararlo.</p>
      <div class="exito-detalle">
        ${htmlDetalle}
        <div class="exito-total"><span>Total del pedido</span><strong>${formatoPesos(total)}</strong></div>
      </div>
      <p class="exito-contacto">A nombre de <strong>${esc(nombre)}</strong> · Tel. <strong>${esc(telefono)}</strong></p>
      <div class="retiro-info">
        <i class="fas fa-store" aria-hidden="true"></i>
        <div>
          <strong>Retiro por el local</strong>
          ${infoLocal ? `<div class="retiro-detalle">${infoLocal}</div>` : ''}
        </div>
      </div>
      ${htmlWhatsApp}
      <p class="exito-cerrar">Listo, ya podés salir de esta página.</p>
    </div>
  `;

  document.getElementById('cliente-paso-datos')?.classList.add('d-none');
  paso.classList.remove('d-none');
}

async function enviarPedidoASupabase() {
  // Si ya hay un envío en curso, se ignora el toque (evita pedidos duplicados).
  if (enviando) return;

  revisarTelefonoEnCampo(); // corrige +54 / 0 / 15 aunque la persona no haya salido del campo

  const inputNombre = document.getElementById('cliente-nombre');
  const inputTelefono = document.getElementById('cliente-telefono');
  const inputObservaciones = document.getElementById('cliente-observaciones');

  const nombre = inputNombre ? inputNombre.value.trim() : '';
  const telefono = inputTelefono ? inputTelefono.value.trim() : '';
  const observaciones = inputObservaciones ? inputObservaciones.value.trim() : '';

  ocultarErrorModal();

  if (!nombre) {
    mostrarErrorModal('Escribí tu nombre.', inputNombre);
    return;
  }
  if (!telefono) {
    mostrarErrorModal('Escribí tu teléfono o WhatsApp.', inputTelefono);
    return;
  }

  const resumen = obtenerResumenCarritoCliente();
  if (resumen.listaItems.length === 0) {
    mostrarErrorModal('El carrito está vacío. Cerrá esta ventana y elegí productos.');
    return;
  }

  enviando = true;
  ponerBotonConfirmar(true, '<span class="spinner-border spinner-border-sm mr-2" role="status" aria-hidden="true"></span>Enviando pedido...');

  try {
    const { data: resultado, error: errPedido } = await supabasePublic.rpc('crear_pedido_cliente', {
      p_nombre: nombre,
      p_telefono: telefono,
      p_observaciones: observaciones || null,
      p_items: resumen.listaItems.map(i => ({ id_producto: i.id, cantidad: i.cantidad })),
      p_token: TOKEN_LINK
    });

    if (errPedido || !resultado) {
      console.error('Error al crear el pedido:', errPedido);
      mostrarErrorModal(mensajeError(errPedido));
      return;
    }

    // El id y el total válidos son los que calculó el servidor
    const pedidoCreado = { id: resultado.id_pedido };
    const totalServidor = Number(resultado.total);

    // El pedido ya quedó guardado: se vacía el carrito y el formulario.
    carrito = {};
    if (inputNombre) inputNombre.value = '';
    if (inputTelefono) inputTelefono.value = '';
    if (inputObservaciones) inputObservaciones.value = '';

    // Pantalla "Pedido recibido" dentro del modal (con el botón opcional de WhatsApp)
    mostrarPasoExito(pedidoCreado.id, totalServidor, nombre, telefono, resumen.listaItems);

    // Se vuelve a pedir el menú por si cambiaron precios o productos.
    await cargarDatosMenu();

  } catch (err) {
    console.error('Error al procesar el pedido:', err);
    mostrarErrorModal('Ocurrió un error inesperado. Intentá de nuevo.');
  } finally {
    enviando = false;
    ponerBotonConfirmar(false);
  }
}

// -----------------------------------------------------------------------------
// Mejoras del formulario (solo presentación; no cambian lo que se envía ni las validaciones)
// -----------------------------------------------------------------------------

// Revisa el teléfono y devuelve { mensaje, sugerido } o null si está bien. "sugerido" solo se ofrece
// cuando la corrección es inequívoca (sacar +54, el 0 o el 15); nunca se aplica solo.
function analizarTelefono(valor) {
  const crudo = String(valor || '').trim();
  if (!crudo) return null;
  if (/[^\d\s\-().+]/.test(crudo)) return { mensaje: 'Usá solo números.', sugerido: '' };

  let d = crudo.replace(/\D/g, '');
  const original = d;
  if (d.startsWith('549') && d.length >= 12) d = d.slice(3);
  else if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 12 && d.startsWith('11') && d.slice(2, 4) === '15') d = '11' + d.slice(4);
  else if (d.length === 12 && !d.startsWith('11') && d.slice(3, 5) === '15') d = d.slice(0, 3) + d.slice(5);

  const cambio = d !== original;
  if (d.length === 10) {
    return cambio ? { mensaje: 'Sin +54, 0 ni 15 sería:', sugerido: d } : null;
  }
  return { mensaje: 'Tiene que tener 10 dígitos: característica + número (ej: 1122334455).', sugerido: '' };
}

// Revisa el teléfono del campo. Si la corrección es inequívoca (sacar +54, el 0 o el 15) la APLICA y lo avisa en una
// línea; si el número no puede quedar bien, solo muestra qué falta. Se usa al salir del campo y al confirmar.
function revisarTelefonoEnCampo() {
  const inputTel = document.getElementById('cliente-telefono');
  const aviso = document.getElementById('cliente-tel-aviso');
  if (!inputTel || !aviso) return;
  const r = analizarTelefono(inputTel.value);
  aviso.textContent = '';
  aviso.classList.toggle('d-none', !r);
  if (!r) return;
  if (r.sugerido) {
    inputTel.value = r.sugerido;
    aviso.textContent = `Lo dejamos como ${r.sugerido} (sin +54, 0 ni 15).`;
  } else {
    aviso.textContent = r.mensaje;
  }
}

function iniciarMejorasFormulario() {
  const inputTel = document.getElementById('cliente-telefono');
  const aviso = document.getElementById('cliente-tel-aviso');

  inputTel?.addEventListener('blur', revisarTelefonoEnCampo);
  inputTel?.addEventListener('input', () => aviso?.classList.add('d-none'));
  $('#modalConfirmarCliente').on('show.bs.modal', () => aviso?.classList.add('d-none'));

  // Con el teclado abierto, el campo enfocado se mantiene a la vista.
  ['cliente-nombre', 'cliente-telefono', 'cliente-observaciones'].forEach(id => {
    const el = document.getElementById(id);
    el?.addEventListener('focus', () => setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300));
  });
}

document.addEventListener('DOMContentLoaded', iniciarMejorasFormulario);

// Igual que en el POS: solo se aceptan direcciones http(s); cualquier otra cosa se trata como "sin foto".
function urlImagenSegura(url) {
  const u = String(url || '').trim();
  return /^https?:\/\//i.test(u) ? u : '';
}
