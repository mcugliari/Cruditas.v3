// =============================================================================
// tests/casos-precios.js  ·  CASOS DE PRUEBA de precios, descuento por docena y formato de importes
// =============================================================================
//
// Es una lista de casos con su resultado ESPERADO. Los valores esperados están escritos a mano
// (a partir de la regla documentada), NO salen de llamar a las funciones: así, si alguien rompe
// una fórmula, el caso falla en lugar de "aprobar" un resultado equivocado.
//
// Lo usan dos corredores que comparten estos mismos casos:
//   - tests/precios.html        -> se abre en el navegador (sin instalar nada)
//   - tests/precios.test.mjs    -> se ejecuta con Node:  node --test
//
// Para agregar un caso: sumá una fila a CASOS_RESUMEN (pedidos completos), CASOS_PRECIO (búsqueda de
// precio), CASOS_SUBTOTAL o CASOS_FORMATO, con el resultado que DEBERÍA dar según el negocio.
// =============================================================================

// --- Catálogo de ejemplo ---
// Precio unitario (por categoría o producto) en PRECIOS y precio de docena (por grupo y lista) en DOCENAS.
// Lista 1 (minorista): empanada $1.500, con la bondiola con precio propio ($1.600); docena de tradicionales $17.000;
//                      pizza $9.500 sin grupo; pizza con docena $3.000 / docena $33.500.
// Lista 2 (mayorista): empanada $1.400 / docena $16.000.
import { calcularCombo } from '../precios.js';

const EMP = { precioUnidad: 1500, precioDocena: 17000, permiteDocena: true, grupoDocena: 1, idUnidadNegocio: 1 };
const PIZ = { precioUnidad: 10000, precioDocena: 0, permiteDocena: false, grupoDocena: null, idUnidadNegocio: 2 };
const DESC = [{ id_unidad_negocio: 1, importe: 1000 }, { id_unidad_negocio: 2, importe: 2000 }];
export const CASOS_COMBO = [
  { nombre: '12 empanadas + pizza', lineas: [{ ...EMP, cantidad: 12 }, { ...PIZ, cantidad: 1 }], descuentos: DESC,
    esperado: { docena: 1000, combo: 3000, total: 24000, excede: false } },
  { nombre: '6 empanadas no hacen docena', lineas: [{ ...EMP, cantidad: 6 }], descuentos: [DESC[0]],
    esperado: { docena: 0, combo: 1000, total: 8000, excede: false } },
  { nombre: 'descuento mayor que la unidad de negocio', lineas: [{ ...EMP, cantidad: 1 }, { ...PIZ, cantidad: 1 }],
    descuentos: [{ id_unidad_negocio: 1, importe: 2000 }], esperado: { excede: true } }
];

export const PRECIOS = [
  { id_lista_precio: 1, id_categoria: 1, id_producto: null, precio_unidad: 1500 },
  { id_lista_precio: 1, id_categoria: 1, id_producto: 20,   precio_unidad: 1600 },
  { id_lista_precio: 1, id_categoria: 1, id_producto: 70,   precio_unidad: 2000 },
  { id_lista_precio: 1, id_categoria: 2, id_producto: null, precio_unidad: 9500 },
  { id_lista_precio: 1, id_categoria: 3, id_producto: null, precio_unidad: 1500 },
  { id_lista_precio: 1, id_categoria: 4, id_producto: null, precio_unidad: 1550 },   // da fracciones
  { id_lista_precio: 1, id_categoria: 5, id_producto: null, precio_unidad: 1000 },
  { id_lista_precio: 1, id_categoria: 6, id_producto: null, precio_unidad: 3000 },
  { id_lista_precio: 2, id_categoria: 1, id_producto: null, precio_unidad: 1400 }
];

// Precio de la docena de cada grupo, por lista.
const DOCENAS = {
  1: { TRADICIONALES: 17000, ESPECIALES: 17000, CARAS: 13000, PIZZAS: 33500 },   // CARAS: docena MÁS cara que 12 sueltas
  2: { TRADICIONALES: 16000 }
};

// Productos de ejemplo: id, categoría, ¿permite docena? y grupo de docena (la docena se arma dentro del grupo).
const CARNE      = { id: 1,  cat: 1, docena: true,  grupoDocena: 'TRADICIONALES' };
const BONDIOLA   = { id: 20, cat: 1, docena: true,  grupoDocena: 'TRADICIONALES' };
const PIZZA      = { id: 30, cat: 2, docena: false, grupoDocena: null };
const CANASTITA  = { id: 40, cat: 3, docena: true,  grupoDocena: 'TRADICIONALES' };   // otra categoría, mismo grupo
const ESPECIAL   = { id: 50, cat: 4, docena: true,  grupoDocena: 'ESPECIALES' };
const CARA       = { id: 60, cat: 5, docena: true,  grupoDocena: 'CARAS' };
const PIZZA_DOC  = { id: 80, cat: 6, docena: true,  grupoDocena: 'PIZZAS' };

// Pedidos: cada ítem es [producto, cantidad]. "lista" = id de la lista de precios.
export const CASOS_RESUMEN = [
  // ---- los 4 casos de referencia del proyecto ----
  { nombre: '12 carne = $17.000',                       items: [[CARNE, 12]],                    lista: 1, esperado: { unidades: 12, subtotal: 18000, docenas: 1, descuento: 1000, total: 17000 } },
  { nombre: '13 carne = $18.500',                       items: [[CARNE, 13]],                    lista: 1, esperado: { unidades: 13, subtotal: 19500, docenas: 1, descuento: 1000, total: 18500 } },
  { nombre: '6 bondiola + 6 carne = $17.000',           items: [[BONDIOLA, 6], [CARNE, 6]],      lista: 1, esperado: { unidades: 12, subtotal: 18600, docenas: 1, descuento: 1600, total: 17000 } },
  { nombre: '12 carne + 3 bondiola = $21.560',          items: [[CARNE, 12], [BONDIOLA, 3]],     lista: 1, esperado: { unidades: 15, subtotal: 22800, docenas: 1, descuento: 1240, total: 21560 } },
  // ---- bordes de la regla ----
  { nombre: '12 carne + 1 bondiola: el descuento lleva centavos ($1.092,31)', items: [[CARNE, 12], [BONDIOLA, 1]], lista: 1, esperado: { unidades: 13, subtotal: 19600, docenas: 1, descuento: 1092.31, total: 18507.69 } },
  { nombre: '11 carne: no completa docena, sin descuento', items: [[CARNE, 11]],                 lista: 1, esperado: { unidades: 11, subtotal: 16500, docenas: 0, descuento: 0, total: 16500 } },
  { nombre: '24 carne: dos docenas = $34.000',          items: [[CARNE, 24]],                    lista: 1, esperado: { unidades: 24, subtotal: 36000, docenas: 2, descuento: 2000, total: 34000 } },
  { nombre: '12 pizzas: no permiten docena, sin descuento', items: [[PIZZA, 12]],                lista: 1, esperado: { unidades: 12, subtotal: 114000, docenas: 0, descuento: 0, total: 114000 } },
  { nombre: '6 carne + 12 pizzas: las pizzas no cuentan para la docena', items: [[CARNE, 6], [PIZZA, 12]], lista: 1, esperado: { unidades: 18, subtotal: 123000, docenas: 0, descuento: 0, total: 123000 } },
  { nombre: '6 carne + 6 canastitas (dos categorías del mismo grupo): forman una docena', items: [[CARNE, 6], [CANASTITA, 6]], lista: 1, esperado: { unidades: 12, subtotal: 18000, docenas: 1, descuento: 1000, total: 17000 } },
  { nombre: 'lista mayorista: 12 carne = $16.000',      items: [[CARNE, 12]],                    lista: 2, esperado: { unidades: 12, subtotal: 16800, docenas: 1, descuento: 800, total: 16000 } },
  { nombre: '13 unidades a $1.550 (docena $17.000): descuento exacto $1.600', items: [[ESPECIAL, 13]], lista: 1, esperado: { unidades: 13, subtotal: 20150, docenas: 1, descuento: 1600, total: 18550 } },
  { nombre: 'docena más cara que 12 sueltas: el descuento nunca es negativo', items: [[CARA, 12]],  lista: 1, esperado: { unidades: 12, subtotal: 12000, docenas: 1, descuento: 0, total: 12000 } },
  { nombre: 'pedido vacío',                             items: [],                               lista: 1, esperado: { unidades: 0, subtotal: 0, docenas: 0, descuento: 0, total: 0 } },
  { nombre: 'una línea con cantidad 0',                 items: [[CARNE, 0]],                     lista: 1, esperado: { unidades: 0, subtotal: 0, docenas: 0, descuento: 0, total: 0 } },
  // ---- la docena se arma DENTRO de cada grupo de docena ----
  // "renglonesDescuento" = cantidad de renglones; "desc_<GRUPO>" = descuento de ese grupo.
  { nombre: '12 carne + 12 pizzas con docena (dos grupos): descuento propio de cada uno', items: [[CARNE, 12], [PIZZA_DOC, 12]], lista: 1, esperado: { unidades: 24, subtotal: 54000, docenas: 2, descuento: 3500, total: 50500, renglonesDescuento: 2, desc_TRADICIONALES: 1000, desc_PIZZAS: 2500 } },
  { nombre: '6 carne + 6 pizzas con docena: NO se mezclan, sin descuento', items: [[CARNE, 6], [PIZZA_DOC, 6]], lista: 1, esperado: { unidades: 12, subtotal: 27000, docenas: 0, descuento: 0, total: 27000, renglonesDescuento: 0 } },
  { nombre: '24 carne + 12 pizzas con docena: 2 docenas y 1 docena', items: [[CARNE, 24], [PIZZA_DOC, 12]], lista: 1, esperado: { unidades: 36, subtotal: 72000, docenas: 3, descuento: 4500, total: 67500, renglonesDescuento: 2, desc_TRADICIONALES: 2000, desc_PIZZAS: 2500 } },
  { nombre: '13 pizzas con docena: una docena descontada ($2.500)', items: [[PIZZA_DOC, 13]], lista: 1, esperado: { unidades: 13, subtotal: 39000, docenas: 1, descuento: 2500, total: 36500, renglonesDescuento: 1, desc_PIZZAS: 2500 } },
  { nombre: '6 carne + 12 pizzas con docena: solo descuentan las pizzas', items: [[CARNE, 6], [PIZZA_DOC, 12]], lista: 1, esperado: { unidades: 18, subtotal: 45000, docenas: 1, descuento: 2500, total: 42500, renglonesDescuento: 1, desc_PIZZAS: 2500 } },
  { nombre: '6 carne + 6 canastitas + 12 pizzas con docena: carne y canastita (mismo grupo) forman una docena', items: [[CARNE, 6], [CANASTITA, 6], [PIZZA_DOC, 12]], lista: 1, esperado: { unidades: 24, subtotal: 54000, docenas: 2, descuento: 3500, total: 50500, renglonesDescuento: 2, desc_TRADICIONALES: 1000, desc_PIZZAS: 2500 } }
];

// Precio de docena por grupo (script 86): [argumentos de precioDocenaDeGrupo, esperado]
const PRECIOS_GRUPO = [{ id_lista_precio: 1, id_grupo_docena: 7, precio_docena: '17000.00' }];
export const CASOS_PRECIO_GRUPO = [
  { nombre: 'grupo con precio en la lista',            args: [PRECIOS_GRUPO, 7, 1],    esperado: 17000 },
  { nombre: 'sin filtrar por lista (formulario web)',  args: [PRECIOS_GRUPO, 7],       esperado: 17000 },
  { nombre: 'otra lista sin precio: 0',                args: [PRECIOS_GRUPO, 7, 2],    esperado: 0 },
  { nombre: 'categoría sin grupo: 0',                  args: [PRECIOS_GRUPO, null, 1], esperado: 0 }
];

// Líneas ya armadas: sin grupo no hay docena, y un grupo sin precio se avisa.
const linea = (grupoDocena, precioDocena) => ({ cantidad: 12, precioUnidad: 1500, precioDocena, permiteDocena: true, grupoDocena });
export const CASOS_GRUPO = [
  { nombre: 'sin grupo: no arma docena aunque el producto la permita', lineas: [linea(null, 17000)], esperado: { docenas: 0, descuento: 0, sinPrecio: 0 } },
  { nombre: 'grupo sin precio de docena: se cobra por unidad y se avisa', lineas: [linea(7, 0)], esperado: { docenas: 1, descuento: 0, sinPrecio: 1 } },
  { nombre: 'grupo con precio: sin aviso', lineas: [linea(7, 17000)], esperado: { docenas: 1, descuento: 1000, sinPrecio: 0 } }
];

// Unidad de negocio de una categoría (igual que en la base); sin dato, OTROS.
export const CASOS_UNIDAD_NEGOCIO = [
  { nombre: 'canastita: sección CANASTITAS pero unidad de negocio EMPANADAS', cat: { seccion: 'CANASTITAS', unidad_negocio: 'EMPANADAS' }, esperado: 'EMPANADAS' },
  { nombre: 'la sección no define las docenas: sin unidad es OTROS',        cat: { seccion: 'PIZZAS' },                           esperado: 'OTROS' },
  { nombre: 'recorta espacios y pasa a mayúsculas',                         cat: { unidad_negocio: '  empanadas ' },             esperado: 'EMPANADAS' },
  { nombre: 'unidad con solo espacios se ignora',                           cat: { seccion: 'PIZZAS', unidad_negocio: '   ' },   esperado: 'OTROS' },
  { nombre: 'sin ningún dato: OTROS',                                       cat: {},                                              esperado: 'OTROS' },
  { nombre: 'categoría inexistente (undefined): OTROS',                     cat: undefined,                                       esperado: 'OTROS' }
];

// Búsqueda de precio unitario: [nombre, lista de precios, id producto, id categoría, id lista, esperado {unidad}]
export const CASOS_PRECIO = [
  { nombre: 'precio de la categoría (carne, lista 1)',            args: [PRECIOS, 1, 1, 1],       esperado: { unidad: 1500 } },
  { nombre: 'el precio propio del producto gana al de su categoría (bondiola)', args: [PRECIOS, 20, 1, 1], esperado: { unidad: 1600 } },
  { nombre: 'lista 2: la bondiola no tiene precio propio, usa el de la categoría', args: [PRECIOS, 20, 1, 2], esperado: { unidad: 1400 } },
  { nombre: 'precio de categoría de otra categoría (pizza)', args: [PRECIOS, 30, 2, 1], esperado: { unidad: 9500 } },
  { nombre: 'otro producto con precio propio', args: [PRECIOS, 70, 1, 1], esperado: { unidad: 2000 } },
  { nombre: 'sin ningún precio: 0',                          args: [PRECIOS, 999, 99, 1],    esperado: { unidad: 0 } },
  { nombre: 'sin lista elegida: toma la primera coincidencia',   args: [PRECIOS, 1, 1, null],    esperado: { unidad: 1500 } },
  { nombre: 'catálogo de precios vacío: 0',                  args: [[], 1, 1, 1],            esperado: { unidad: 0 } },
  { nombre: 'acepta los nombres alternativos de columna (precio / id_lista)', args: [[{ id_lista: 3, id_categoria: 7, id_producto: null, precio: 2000 }], 5, 7, 3], esperado: { unidad: 2000 } },
  // OBSERVACIÓN (comportamiento actual, no necesariamente deseado): si la lista elegida NO tiene ninguna fila, se
  // usan los precios de las demás listas en lugar de mostrar 0. Este caso fija ese comportamiento para notar si cambia.
  { nombre: 'lista sin filas (la 9): hoy cae a los precios de otras listas', args: [PRECIOS, 1, 1, 9], esperado: { unidad: 1500 } },
  // F2 · modo estricto (lo usa el POS): una lista sin filas NO usa los precios de otra lista.
  { nombre: 'sinRespaldo: lista sin filas (la 9) da 0',        args: [PRECIOS, 1, 1, 9, { sinRespaldo: true }],    esperado: { unidad: 0 } },
  { nombre: 'sinRespaldo: una lista con filas busca igual que siempre', args: [PRECIOS, 20, 1, 1, { sinRespaldo: true }], esperado: { unidad: 1600 } },
  { nombre: 'sinRespaldo: la lista 2 sigue usando su precio de categoría', args: [PRECIOS, 20, 1, 2, { sinRespaldo: true }], esperado: { unidad: 1400 } },
  { nombre: 'sinRespaldo sin lista elegida: toma la primera coincidencia', args: [PRECIOS, 1, 1, null, { sinRespaldo: true }], esperado: { unidad: 1500 } }
];

// ¿La lista tiene al menos una fila de precios? (F2: avisar y no dejar cargar el pedido con una lista vacía)
export const CASOS_LISTA_TIENE_PRECIOS = [
  { nombre: 'lista 1 con filas: sí',                       args: [PRECIOS, 1],        esperado: true },
  { nombre: 'lista 2 con filas: sí',                       args: [PRECIOS, 2],        esperado: true },
  { nombre: 'lista 9 sin filas: no',                       args: [PRECIOS, 9],        esperado: false },
  { nombre: 'catálogo vacío: no',                          args: [[], 1],             esperado: false },
  { nombre: 'sin catálogo (null): no',                     args: [null, 1],           esperado: false },
  { nombre: 'sin lista elegida: alcanza con que haya filas', args: [PRECIOS, null],   esperado: true },
  { nombre: 'acepta el nombre alternativo de columna (id_lista)', args: [[{ id_lista: 3, id_categoria: 7, id_producto: null, precio: 2000 }], 3], esperado: true }
];

// Aviso al cargar precios de lista: la docena es lo que cuestan las 12 unidades juntas (no solo avisa: no impide guardar).
export const CASOS_AVISO_DOCENA = [
  { nombre: 'docena normal (1500 / 17000): sin aviso',                   args: [1500, 17000],   esperado: null },
  { nombre: 'docena menor que una unidad (11000 / 10000): aviso',        args: [11000, 10000],  esperado: 'menor_que_unidad' },
  { nombre: 'docena menor que una unidad (1500 / 1400): aviso',          args: [1500, 1400],    esperado: 'menor_que_unidad' },
  { nombre: 'docena más cara que 12 sueltas (1500 / 19000): sin ahorro', args: [1500, 19000],   esperado: 'sin_ahorro' },
  { nombre: 'docena = 12 unidades (1500 / 18000): válida, sin aviso',    args: [1500, 18000],   esperado: null },
  { nombre: 'docena igual a la unidad (1500 / 1500): no es menor, sin aviso', args: [1500, 1500], esperado: null },
  { nombre: 'sin precio de docena (null): sin aviso',                    args: [1500, null],    esperado: null },
  { nombre: 'precio de docena 0: sin aviso',                             args: [1500, 0],       esperado: null },
  { nombre: 'sin precio de unidad: sin aviso',                           args: [null, 17000],   esperado: null },
  { nombre: 'acepta textos numéricos ("11000" / "10000")',               args: ['11000', '10000'], esperado: 'menor_que_unidad' },
  { nombre: 'valores inválidos (NaN): sin aviso',                        args: [NaN, 17000],    esperado: null }
];

// Subtotal de una línea con docenas por separado: [nombre, cantidad, precios, permite docena, esperado]
export const CASOS_SUBTOTAL = [
  { nombre: '13 con docena = 1 docena + 1 suelta',   args: [13, { unidad: 1500, docena: 17000 }, true],  esperado: 18500 },
  { nombre: '13 sin permitir docena = 13 sueltas',   args: [13, { unidad: 1500, docena: 17000 }, false], esperado: 19500 },
  { nombre: '11 = todas sueltas',                    args: [11, { unidad: 1500, docena: 17000 }, true],  esperado: 16500 },
  { nombre: 'precio de docena 0 = todas sueltas',    args: [12, { unidad: 1500, docena: 0 }, true],      esperado: 18000 }
];

// Formato de importes en pantalla (utils.js, formatearPesos). El espacio entre $ y el número es "no cortable" (U+00A0).
export const CASOS_FORMATO = [
  { nombre: '43000 -> "$ 43.000"',          valor: 43000,   esperado: '$\u00A043.000' },
  { nombre: '1500 -> "$ 1.500"',            valor: 1500,    esperado: '$\u00A01.500' },
  { nombre: '1234,5 -> "$ 1.234,50" (decimales solo si los hay)', valor: 1234.5, esperado: '$\u00A01.234,50' },
  { nombre: '-2000 -> "-$ 2.000"',          valor: -2000,   esperado: '-$\u00A02.000' },
  { nombre: '0 -> "$ 0"',                   valor: 0,       esperado: '$\u00A00' },
  { nombre: 'vacío o inválido -> "$ 0"',    valor: null,    esperado: '$\u00A00' },
  { nombre: '-0,004 se redondea a "$ 0" (no "-$ 0")', valor: -0.004, esperado: '$\u00A00' }
];

// -----------------------------------------------------------------------------
// ejecutarTodo
//   CASOS_COMBO usa calcularCombo (importado arriba): docena dentro del combo y después su descuento.
//   Corre todos los casos con las funciones que se le pasan y devuelve una lista:
//   [{ grupo, nombre, ok, esperado, obtenido }]. No lanza errores: informa cada resultado.
// -----------------------------------------------------------------------------
// Importes: se exige el valor EXACTO (la diferencia admitida, 0,000001, solo cubre el error de la coma flotante).
// Así un descuento sin redondear a centavos (1015,3846 en vez de 1015,38) se detecta como falla.
const casiIgual = (a, b) => Math.abs(a - b) < 0.000001;

export function ejecutarTodo({ buscarPrecio, calcularSubtotalItem, resumirPedido, formatearPesos, listaTienePrecios, unidadDeNegocio, avisoPrecioDocena, precioDocenaDeGrupo }) {
  const resultados = [];
  const sumar = (grupo, nombre, ok, esperado, obtenido) => resultados.push({ grupo, nombre, ok, esperado, obtenido });

  CASOS_RESUMEN.forEach(c => {
    // Arma las líneas igual que el panel del pedido: precio unitario de la lista + precio de docena del grupo.
    const lineas = c.items.map(([prod, cantidad]) => {
      const precio = buscarPrecio(PRECIOS, prod.id, prod.cat, c.lista);
      return { cantidad, precioUnidad: precio.unidad, precioDocena: DOCENAS[c.lista]?.[prod.grupoDocena] || 0, permiteDocena: prod.docena, grupoDocena: prod.grupoDocena };
    });
    const r = resumirPedido(lineas);
    const obtenido = { unidades: r.unidades, subtotal: r.subtotal, docenas: r.docenasCompletas, descuento: r.descuentoTotal, total: r.total, renglonesDescuento: r.descuentos.length };
    // Descuento de cada grupo: desc_TRADICIONALES, desc_PIZZAS... (si el esperado pide uno que no salió, el caso falla)
    r.descuentos.forEach(d => { obtenido['desc_' + d.grupoDocena] = d.descuento; });
    const ok = Object.keys(c.esperado).every(k => casiIgual(obtenido[k], c.esperado[k]));
    sumar('Pedido completo', c.nombre, ok, c.esperado, obtenido);
  });

  CASOS_PRECIO.forEach(c => {
    const obtenido = buscarPrecio(...c.args);
    sumar('Búsqueda de precio', c.nombre, casiIgual(obtenido.unidad, c.esperado.unidad), c.esperado, obtenido);
  });

  CASOS_SUBTOTAL.forEach(c => {
    const obtenido = calcularSubtotalItem(...c.args);
    sumar('Subtotal de una línea', c.nombre, casiIgual(obtenido, c.esperado), c.esperado, obtenido);
  });

  // listaTienePrecios es nueva: si el corredor (precios.html / precios.test.mjs) todavía no la pasa, se marca una
  // falla visible en lugar de saltear los casos en silencio.
  if (typeof listaTienePrecios !== 'function') {
    sumar('Lista con precios', 'el corredor no le pasó listaTienePrecios a ejecutarTodo', false, 'una función', typeof listaTienePrecios);
  } else {
    CASOS_LISTA_TIENE_PRECIOS.forEach(c => {
      const obtenido = listaTienePrecios(...c.args);
      sumar('Lista con precios', c.nombre, obtenido === c.esperado, c.esperado, obtenido);
    });
  }

  // unidadDeNegocio (script 75): si el corredor todavía no la pasa, falla a la vista en lugar de saltearse.
  if (typeof unidadDeNegocio !== 'function') {
    sumar('Unidad de negocio', 'el corredor no le pasó unidadDeNegocio a ejecutarTodo', false, 'una función', typeof unidadDeNegocio);
  } else {
    CASOS_UNIDAD_NEGOCIO.forEach(c => {
      const obtenido = unidadDeNegocio(c.cat);
      sumar('Unidad de negocio', c.nombre, obtenido === c.esperado, c.esperado, obtenido);
    });
  }

  // avisoPrecioDocena es nueva: si el corredor no la pasa, falla a la vista en lugar de saltearse.
  if (typeof avisoPrecioDocena !== 'function') {
    sumar('Aviso de precio de docena', 'el corredor no le pasó avisoPrecioDocena a ejecutarTodo', false, 'una función', typeof avisoPrecioDocena);
  } else {
    CASOS_AVISO_DOCENA.forEach(c => {
      const obtenido = avisoPrecioDocena(...c.args);
      sumar('Aviso de precio de docena', c.nombre, obtenido === c.esperado, c.esperado, obtenido);
    });
  }

  if (typeof precioDocenaDeGrupo !== 'function') {
    sumar('Grupo de docena', 'el corredor no le pasó precioDocenaDeGrupo a ejecutarTodo', false, 'una función', typeof precioDocenaDeGrupo);
  } else {
    CASOS_PRECIO_GRUPO.forEach(c => {
      const obtenido = precioDocenaDeGrupo(...c.args);
      sumar('Grupo de docena', c.nombre, obtenido === c.esperado, c.esperado, obtenido);
    });
  }
  CASOS_GRUPO.forEach(c => {
    const r = resumirPedido(c.lineas);
    const obtenido = { docenas: r.docenasCompletas, descuento: r.descuentoTotal, sinPrecio: r.sinPrecio.length };
    sumar('Grupo de docena', c.nombre, Object.keys(c.esperado).every(k => casiIgual(obtenido[k], c.esperado[k])), c.esperado, obtenido);
  });

  CASOS_COMBO.forEach(c => {
    const r = calcularCombo(c.lineas, c.descuentos);
    const obtenido = { docena: r.descDocena, combo: r.descCombo, total: r.total, excede: r.excede };
    sumar('Combo', c.nombre, Object.keys(c.esperado).every(k => obtenido[k] === c.esperado[k]), c.esperado, obtenido);
  });

  CASOS_FORMATO.forEach(c => {
    const obtenido = formatearPesos(c.valor);
    sumar('Formato de importes', c.nombre, obtenido === c.esperado, c.esperado, obtenido);
  });

  return resultados;
}
