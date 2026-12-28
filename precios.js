// =============================================================================
// precios.js  ·  CÁLCULO DE PRECIOS Y DESCUENTO POR DOCENA (funciones PURAS)
// =============================================================================
//
// QUÉ HACE
//   Reúne la matemática del pedido en un solo lugar: qué precio tiene un producto, cuánto
//   cuesta una cantidad y cuánto se descuenta por docenas completas.
//
// POR QUÉ ES UN ARCHIVO APARTE
//   Son funciones "puras": solo usan lo que reciben y devuelven un resultado. No tocan la
//   pantalla, no consultan la base y no importan nada. Por eso se pueden PROBAR solas
//   (carpeta tests/) con los casos de referencia, y por eso pos.js las usa sin tener
//   copias propias del cálculo.
//
// REGLAS (no cambian; vienen del servidor)
//   Descuento por docena (fórmula ponderada):
//     descuento = (unidades en docenas completas / unidades docenables)
//                 x suma de [ cantidad x (precio unitario - precio docena / 12) ]
//   redondeado a centavos y nunca negativo. La FUENTE DE VERDAD es el servidor
//   (guardar_pedido y crear_pedido_cliente): esto solo muestra el valor en pantalla.
//   Es el ÚNICO código del descuento: lo usan el POS (pos.js) y la página del cliente (cliente.js).
//
//   (script 75) LA DOCENA SE ARMA DENTRO DE CADA UNIDAD DE NEGOCIO. 12 empanadas descuentan; 6 empanadas
//   + 6 pizzas no. Cada línea trae su `unidadNegocio` (ver unidadDeNegocio) y la fórmula de arriba se aplica
//   una vez por unidad de negocio; el descuento del pedido es la suma. Es el mismo cálculo que hace el servidor
//   (fn_descuento_docena_por_unidad_negocio). Líneas sin `unidadNegocio` se tratan como una sola (como antes).
//
// CÓMO SE CONECTA: lo importan pos.js (que lo re-exporta donde hacía falta), cliente.js y tests/.
//   Tiene que estar en la MISMA carpeta que cliente.html (cliente.js lo importa con './precios.js').
// =============================================================================


// -----------------------------------------------------------------------------
// unidadDeNegocio
//   Unidad de negocio de una categoría (campo `unidad_negocio`), en MAYÚSCULAS; sin dato, 'OTROS'.
//   Con ella se arman las docenas y se etiqueta cada renglón de descuento, igual que en la base.
// -----------------------------------------------------------------------------
export function unidadDeNegocio(cat) {
  return (String(cat?.unidad_negocio ?? '').trim() || 'OTROS').toUpperCase();
}


// -----------------------------------------------------------------------------
// titularNombre
//   Texto para mostrar el nombre de una unidad de negocio: 'PIZZAS' -> 'Pizzas'. (Antes estaba copiada en pos.js y en cliente.js.)
// -----------------------------------------------------------------------------
export function titularNombre(texto) {
  const t = String(texto ?? '').trim();
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}


// -----------------------------------------------------------------------------
// avisoPrecioDocena
//   Revisa un par (precio de la unidad, precio de la docena) al cargar una lista de precios. El precio de la docena
//   es lo que cuestan las 12 unidades JUNTAS (no el precio de cada una). Devuelve:
//     'menor_que_unidad' -> la docena sale menos que UNA unidad (casi seguro se cargó mal)
//     'sin_ahorro'       -> la docena sale más que 12 unidades sueltas (no genera descuento)
//     null               -> nada que avisar (también sin alguno de los dos precios, o con precio 0)
//   Solo avisa: no impide guardar. Una docena igual a 12 unidades es válida (no hay ahorro, pero no es un error).
// -----------------------------------------------------------------------------
export function avisoPrecioDocena(precioUnidad, precioDocena) {
  const un = Number(precioUnidad);
  const doc = Number(precioDocena);
  if (!(un > 0) || !(doc > 0)) return null;   // vacío, 0 o inválido: no hay nada que comparar
  if (doc < un) return 'menor_que_unidad';
  if (doc > un * 12) return 'sin_ahorro';
  return null;
}


// -----------------------------------------------------------------------------
// buscarPrecio
//   Devuelve { unidad, docena } de un producto para una lista de precios.
//     listaPrecios -> filas de TB_DLISTA_PRECIOS (id_lista_precio, id_categoria, id_producto,
//                     precio_unidad, precio_docena)
//     idLista      -> lista a usar; vacío/0 = sin filtrar por lista
//     opciones     -> { sinRespaldo }: con true, si la lista elegida NO tiene ninguna fila devuelve 0 y 0
//                     en lugar de usar los precios de otra lista. Lo usa el POS (F2): nunca debe mostrar ni
//                     cobrar con los precios de una lista distinta a la elegida. Por defecto es false
//                     (comportamiento de siempre, que usa cliente.js).
//   Orden de búsqueda: primero el precio propio del producto, después el de su categoría.
//   Sin precio de docena (0/null) la docena vale 12 unidades (o sea: sin ahorro).
//   Sin ningún precio devuelve { unidad: 0, docena: 0 }.
// -----------------------------------------------------------------------------
export function buscarPrecio(listaPrecios, idProducto, idCategoria, idLista = null, { sinRespaldo = false } = {}) {
  if (!listaPrecios || listaPrecios.length === 0) return { unidad: 0, docena: 0 };

  const idP = Number(idProducto);
  const idC = Number(idCategoria);
  const idL = idLista ? Number(idLista) : 0;

  const preciosFiltrados = listaPrecios.filter(p => !idL || Number(p.id_lista_precio || p.id_lista) === idL);
  // Lista elegida sin ninguna fila: en modo estricto no se "presta" el precio de otra lista.
  if (sinRespaldo && idL && preciosFiltrados.length === 0) return { unidad: 0, docena: 0 };
  const listaABuscar = preciosFiltrados.length > 0 ? preciosFiltrados : listaPrecios;

  const pProd = listaABuscar.find(p => p.id_producto !== null && Number(p.id_producto) === idP);
  if (pProd) {
    const un = Number(pProd.precio_unidad ?? pProd.precio ?? 0);
    const doc = pProd.precio_docena ? Number(pProd.precio_docena) : (un * 12);
    return { unidad: un, docena: doc };
  }

  const pCat = listaABuscar.find(p => Number(p.id_categoria) === idC && (p.id_producto === null || p.id_producto === undefined));
  if (pCat) {
    const un = Number(pCat.precio_unidad ?? pCat.precio ?? 0);
    const doc = pCat.precio_docena ? Number(pCat.precio_docena) : (un * 12);
    return { unidad: un, docena: doc };
  }

  return { unidad: 0, docena: 0 };
}


// -----------------------------------------------------------------------------
// listaTienePrecios
//   ¿Hay al menos una fila de precios para esa lista? Sirve para avisar (y no dejar cargar el pedido)
//   cuando se elige una lista que todavía no tiene precios cargados.
//   Sin lista elegida (vacío/0) alcanza con que haya alguna fila.
// -----------------------------------------------------------------------------
export function listaTienePrecios(listaPrecios, idLista) {
  if (!Array.isArray(listaPrecios) || listaPrecios.length === 0) return false;
  const idL = idLista ? Number(idLista) : 0;
  if (!idL) return true;
  return listaPrecios.some(p => Number(p.id_lista_precio || p.id_lista) === idL);
}


// -----------------------------------------------------------------------------
// calcularSubtotalItem
//   Costo de UNA línea aplicando docenas por separado: docenas completas al precio de docena
//   y el resto al precio unitario. (El descuento del pedido NO usa esta: usa
//   calcularDescuentoDocena, que junta las unidades de todos los gustos.)
// -----------------------------------------------------------------------------
export function calcularSubtotalItem(cantidad, precios, permiteDocena = true) {
  if (!permiteDocena || !precios.docena) {
    return cantidad * precios.unidad;
  }
  const docenas = Math.floor(cantidad / 12);
  const sueltas = cantidad % 12;

  return (docenas * precios.docena) + (sueltas * precios.unidad);
}


// -----------------------------------------------------------------------------
// calcularDescuentoDocena
//   Recibe las líneas que PERMITEN docena: [{ cantidad, precioUnidad, precioDocena, unidadNegocio }].
//   Las docenas se arman DENTRO de cada unidad de negocio (script 75): productos de unidades de negocio distintas nunca
//   se juntan para completar una docena. Dentro de una unidad de negocio, cada gusto ahorra lo que le corresponde
//   según SU precio y se descuenta solo la parte que entra en docenas completas (las unidades
//   sueltas no se descuentan). Líneas sin `unidadNegocio` = una sola (el comportamiento anterior).
//   Sin precio de docena (0) la línea no ahorra, pero sus unidades igual cuentan para completar docenas.
//   Devuelve { docenasCompletas, descuentoTotal, descuentos }:
//     docenasCompletas -> docenas completas de todas las unidades de negocio
//     descuentoTotal   -> suma de los descuentos, en centavos y nunca negativo
//     descuentos       -> [{ unidadNegocio, docenas, descuento }] solo de las que tienen descuento > 0
//                         (una línea del producto 999 por cada uno en la base)
// -----------------------------------------------------------------------------
export function calcularDescuentoDocena(lineas) {
  // Se separan las líneas por unidad de negocio.
  const porUnidadNegocio = new Map();
  lineas.forEach(l => {
    const u = l.unidadNegocio ?? '';
    if (!porUnidadNegocio.has(u)) porUnidadNegocio.set(u, []);
    porUnidadNegocio.get(u).push(l);
  });

  let docenasCompletas = 0;
  let descuentoTotal = 0;
  const descuentos = [];
  porUnidadNegocio.forEach((lineasDeUnidadNegocio, unidadNegocio) => {
    const r = descuentoDeUnaUnidadNegocio(lineasDeUnidadNegocio);
    docenasCompletas += r.docenasCompletas;
    // Igual que el servidor: una unidad de negocio sin ahorro (docena más cara que 12 sueltas) no genera renglón.
    if (r.descuentoTotal > 0) {
      descuentoTotal += r.descuentoTotal;
      descuentos.push({ unidadNegocio, docenas: r.docenasCompletas, descuento: r.descuentoTotal });
    }
  });

  return { docenasCompletas, descuentoTotal: Math.round(descuentoTotal * 100) / 100, descuentos };
}

// Fórmula ponderada para las líneas de UNA unidad de negocio (es la fórmula de siempre; solo que ahora se llama por cada una).
function descuentoDeUnaUnidadNegocio(lineas) {
  const unidades = lineas.reduce((suma, l) => suma + l.cantidad, 0);
  const docenasCompletas = Math.floor(unidades / 12);
  if (docenasCompletas === 0) return { docenasCompletas: 0, descuentoTotal: 0 };

  // Ahorro de cada línea. Sin precio de docena (0) no ahorra, pero sus unidades igual cuentan.
  const ahorroTotal = lineas.reduce((suma, l) => (
    l.precioDocena > 0 ? suma + l.cantidad * (l.precioUnidad - l.precioDocena / 12) : suma
  ), 0);

  const descuento = ((docenasCompletas * 12) / unidades) * ahorroTotal;
  // Math.round(x * 100) / 100: redondea a 2 decimales (evita restos como 999,9999999).
  return { docenasCompletas, descuentoTotal: Math.max(0, Math.round(descuento * 100) / 100) };
}


// -----------------------------------------------------------------------------
// resumirPedido
//   Totales del pedido a partir de sus líneas:
//     lineas = [{ cantidad, precioUnidad, precioDocena, permiteDocena, unidadNegocio }]  (una por producto)
//   `unidadNegocio` = unidadDeNegocio de la categoría del producto (si falta, todas cuentan como una).
//   Devuelve { unidades, subtotal, docenasCompletas, descuentoTotal, descuentos, total }.
//   El subtotal es la suma de cantidad x precio unitario de TODAS las líneas; el descuento
//   considera solo las que permiten docena, una unidad de negocio por vez. Es lo que muestra el panel "Pedido Actual".
// -----------------------------------------------------------------------------
export function resumirPedido(lineas) {
  let unidades = 0;
  let subtotal = 0;
  const lineasDocena = [];   // las que permiten docena (para el descuento)

  lineas.forEach(l => {
    unidades += l.cantidad;
    subtotal += l.cantidad * l.precioUnidad;
    if (l.permiteDocena) {
      lineasDocena.push({ cantidad: l.cantidad, precioUnidad: l.precioUnidad, precioDocena: l.precioDocena || 0, unidadNegocio: l.unidadNegocio });
    }
  });

  const { docenasCompletas, descuentoTotal, descuentos } = calcularDescuentoDocena(lineasDocena);
  return { unidades, subtotal, docenasCompletas, descuentoTotal, descuentos, total: subtotal - descuentoTotal };
}
