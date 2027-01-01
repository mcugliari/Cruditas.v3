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
//   (script 86) LA DOCENA SE ARMA DENTRO DE CADA GRUPO DE DOCENA y el precio de la docena es uno por grupo
//   y lista (ver precioDocenaDeGrupo). Cada línea trae su `grupoDocena` (id del grupo de la categoría): la
//   fórmula de arriba se aplica una vez por grupo y el descuento del pedido es la suma. Sin grupo no hay docena.
//   Sin precio de docena en la lista se cobra a precio unitario (y se avisa). Es el mismo cálculo que hace el
//   servidor (fn_descuento_docena_por_grupo_docena).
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
// precioDocenaDeGrupo
//   Precio de la docena de un grupo (filas de TB_DLISTA_PRECIOS_GRUPOS_DOCENA). Sin grupo o sin precio: 0.
//   idLista vacío = sin filtrar (menu_publico ya manda una sola lista).
// -----------------------------------------------------------------------------
export function precioDocenaDeGrupo(preciosGrupo, idGrupo, idLista = null) {
  if (!idGrupo) return 0;
  const fila = (preciosGrupo || []).find(p => Number(p.id_grupo_docena) === Number(idGrupo)
    && (!idLista || Number(p.id_lista_precio) === Number(idLista)));
  return fila ? Number(fila.precio_docena) || 0 : 0;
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
//   Devuelve { unidad } : el precio unitario de un producto para una lista de precios.
//   El precio de la DOCENA no sale de acá: es uno por grupo y lista (precioDocenaDeGrupo).
//     listaPrecios -> filas de TB_DLISTA_PRECIOS (id_lista_precio, id_categoria, id_producto,
//                     precio_unidad)
//     idLista      -> lista a usar; vacío/0 = sin filtrar por lista
//     opciones     -> { sinRespaldo }: con true, si la lista elegida NO tiene ninguna fila devuelve 0
//                     en lugar de usar los precios de otra lista. Lo usa el POS (F2): nunca debe mostrar ni
//                     cobrar con los precios de una lista distinta a la elegida. Por defecto es false
//                     (comportamiento de siempre, que usa cliente.js).
//   Orden de búsqueda: primero el precio propio del producto, después el de su categoría.
//   Sin ningún precio devuelve { unidad: 0 }.
// -----------------------------------------------------------------------------
export function buscarPrecio(listaPrecios, idProducto, idCategoria, idLista = null, { sinRespaldo = false } = {}) {
  if (!listaPrecios || listaPrecios.length === 0) return { unidad: 0 };

  const idP = Number(idProducto);
  const idC = Number(idCategoria);
  const idL = idLista ? Number(idLista) : 0;

  const preciosFiltrados = listaPrecios.filter(p => !idL || Number(p.id_lista_precio || p.id_lista) === idL);
  // Lista elegida sin ninguna fila: en modo estricto no se "presta" el precio de otra lista.
  if (sinRespaldo && idL && preciosFiltrados.length === 0) return { unidad: 0 };
  const listaABuscar = preciosFiltrados.length > 0 ? preciosFiltrados : listaPrecios;

  const pProd = listaABuscar.find(p => p.id_producto !== null && Number(p.id_producto) === idP);
  if (pProd) {
    return { unidad: Number(pProd.precio_unidad ?? pProd.precio ?? 0) };
  }

  const pCat = listaABuscar.find(p => Number(p.id_categoria) === idC && (p.id_producto === null || p.id_producto === undefined));
  if (pCat) {
    return { unidad: Number(pCat.precio_unidad ?? pCat.precio ?? 0) };
  }

  return { unidad: 0 };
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
//   Recibe las líneas que PERMITEN docena: [{ cantidad, precioUnidad, precioDocena, grupoDocena }].
//   Las docenas se arman DENTRO de cada grupo de docena: grupos distintos nunca se juntan, y las líneas sin
//   grupo no arman docena. Dentro de un grupo, cada gusto ahorra según SU precio y solo por la parte que entra
//   en docenas completas.
//   Devuelve { docenasCompletas, descuentoTotal, descuentos, sinPrecio }:
//     docenasCompletas -> docenas completas de todos los grupos
//     descuentoTotal   -> suma de los descuentos, en centavos y nunca negativo
//     descuentos       -> [{ grupoDocena, docenas, descuento }] solo de los que tienen descuento > 0
//                         (una línea del producto 999 por cada uno en la base)
//     sinPrecio        -> grupos que completan una docena pero no tienen precio de docena (para avisar)
// -----------------------------------------------------------------------------
export function calcularDescuentoDocena(lineas) {
  const porGrupo = new Map();
  lineas.forEach(l => {
    if (!l.grupoDocena) return;   // sin grupo de docena
    if (!porGrupo.has(l.grupoDocena)) porGrupo.set(l.grupoDocena, []);
    porGrupo.get(l.grupoDocena).push(l);
  });

  let docenasCompletas = 0;
  let descuentoTotal = 0;
  const descuentos = [];
  const sinPrecio = [];
  porGrupo.forEach((lineasDelGrupo, grupoDocena) => {
    const r = descuentoDeUnGrupo(lineasDelGrupo);
    docenasCompletas += r.docenasCompletas;
    if (r.docenasCompletas > 0 && !lineasDelGrupo.some(l => l.precioDocena > 0)) sinPrecio.push(grupoDocena);
    // Igual que el servidor: un grupo sin ahorro (docena más cara que 12 sueltas) no genera renglón.
    if (r.descuentoTotal > 0) {
      descuentoTotal += r.descuentoTotal;
      descuentos.push({ grupoDocena, docenas: r.docenasCompletas, descuento: r.descuentoTotal });
    }
  });

  return { docenasCompletas, descuentoTotal: Math.round(descuentoTotal * 100) / 100, descuentos, sinPrecio };
}

// Fórmula ponderada para las líneas de UN grupo de docena (la fórmula de siempre).
function descuentoDeUnGrupo(lineas) {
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
// calcularCombo  (vista previa de un combo; la base es la fuente de verdad)
//   El combo arma su docena con sus propias unidades y después resta su descuento fijo.
//     lineas     -> como en resumirPedido, más `idUnidadNegocio`
//     descuentos -> [{ id_unidad_negocio, importe }]
//   excede = el descuento de alguna unidad de negocio supera lo que valen sus productos (ya con docena).
// -----------------------------------------------------------------------------
export function calcularCombo(lineas, descuentos) {
  const r = resumirPedido(lineas);
  const descCombo = (descuentos || []).reduce((n, d) => n + Number(d.importe), 0);
  const excede = (descuentos || []).some(d => {
    const propias = lineas.filter(l => Number(l.idUnidadNegocio) === Number(d.id_unidad_negocio));
    return Number(d.importe) > resumirPedido(propias).total;
  });
  return { bruto: r.subtotal, descDocena: r.descuentoTotal, descCombo, total: r.total - descCombo, excede };
}


// -----------------------------------------------------------------------------
// resumirPedido
//   Totales del pedido a partir de sus líneas:
//     lineas = [{ cantidad, precioUnidad, precioDocena, permiteDocena, grupoDocena }]  (una por producto)
//   `grupoDocena` = id_grupo_docena de la categoría del producto (si falta, la línea no arma docena).
//   Devuelve { unidades, subtotal, docenasCompletas, descuentoTotal, descuentos, sinPrecio, total }.
//   El subtotal es la suma de cantidad x precio unitario de TODAS las líneas; el descuento
//   considera solo las que permiten docena, un grupo por vez. Es lo que muestra el panel "Pedido Actual".
// -----------------------------------------------------------------------------
export function resumirPedido(lineas) {
  let unidades = 0;
  let subtotal = 0;
  const lineasDocena = [];   // las que permiten docena (para el descuento)

  lineas.forEach(l => {
    unidades += l.cantidad;
    subtotal += l.cantidad * l.precioUnidad;
    if (l.permiteDocena) {
      lineasDocena.push({ cantidad: l.cantidad, precioUnidad: l.precioUnidad, precioDocena: l.precioDocena || 0, grupoDocena: l.grupoDocena });
    }
  });

  const { docenasCompletas, descuentoTotal, descuentos, sinPrecio } = calcularDescuentoDocena(lineasDocena);
  return { unidades, subtotal, docenasCompletas, descuentoTotal, descuentos, sinPrecio, total: subtotal - descuentoTotal };
}
