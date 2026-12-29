import { supabaseAdmin } from './config.js';

// =============================================================================
// docenasUnidadNegocio.js  ·  ¿Tiene sentido mostrar «docenas» para una unidad de negocio?
//
// REGLA (decidida el 17/12/2026): las docenas de una unidad de negocio se muestran SOLO si TODOS sus productos
// pueden armar docena: permiten docena (`m_permite_docena`) Y su categoría tiene grupo de docena. En una unidad de negocio mezclada (por ejemplo, pizzas donde solo unas pizzetas
// tienen docena) esa cifra cubre una parte de las unidades y confunde, así que se deja vacía.
// El TOTAL de docenas suma solo las unidades de negocio que cumplen la regla (con una aclaración en pantalla).
//
// Se mira el CATÁLOGO COMPLETO y no solo lo vendido en el rango: así una tarjeta no muestra docenas un mes
// y no las muestra el siguiente según qué se haya vendido. Se excluyen el producto 999 y la categoría 99
// (el descuento por docena, que es del sistema).
//
// La clave es la unidad de negocio de la categoría (OTROS si faltara), sin espacios sobrantes y en mayúsculas.
// =============================================================================

export const claveUnidadNegocio = (unidadNegocio) => String(unidadNegocio ?? '').trim().toUpperCase() || 'OTROS';

// Normaliza un nombre que ya viene escrito (selector, filas de los reportes) para compararlo con el catálogo.
export const normalizarClaveUnidadNegocio = (u) => String(u ?? '').trim().toUpperCase();

// Devuelve { porUnidadNegocio: Map(unidad de negocio → true si TODOS sus productos arman docena),
//            todos:  true si lo cumplen todas las del catálogo,
//            alguno: true si lo cumple al menos una,
//            mezcla: true si alguna unidad de negocio tiene productos con docena y otros sin ella }.
// `mezcla` importa en Ventas por Período: ahí el total de docenas viene sumado de todas las unidades de negocio y no se
// puede separar la mezclada; con una mezcla ese total no se muestra. Devuelve null si el catálogo no se pudo leer (en ese caso los reportes no
// muestran docenas: mejor vacío que un dato dudoso).
export async function cargarDocenasPorUnidadNegocio() {
  try {
    const productos = [];
    // El servidor corta las respuestas en 1.000 filas: se pide el catálogo por tandas.
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabaseAdmin
        .from('TB_BPRODUCTOS')
        .select('id, id_categoria, m_permite_docena, TB_BCATEGORIAS(id_grupo_docena, TB_BUNIDADES_NEGOCIO(nombre))')
        .order('id', { ascending: true })
        .range(desde, desde + 999);
      if (error) throw error;
      productos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    const cuentas = new Map();   // unidad de negocio → { total de productos, productos con docena }
    productos.forEach(p => {
      if (Number(p.id) === 999 || Number(p.id_categoria) === 99) return;   // descuento por docena (sistema)
      const cat = p.TB_BCATEGORIAS || {};
      const clave = claveUnidadNegocio(cat.TB_BUNIDADES_NEGOCIO?.nombre);
      const c = cuentas.get(clave) ?? { total: 0, conDocena: 0 };
      c.total += 1;
      if (p.m_permite_docena && cat.id_grupo_docena) c.conDocena += 1;   // sin grupo no arma docenas
      cuentas.set(clave, c);
    });
    const porUnidadNegocio = new Map([...cuentas].map(([u, c]) => [u, c.total === c.conDocena]));
    const valores = [...porUnidadNegocio.values()];
    return {
      porUnidadNegocio,
      todos: valores.length > 0 && valores.every(Boolean),
      alguno: valores.some(Boolean),
      mezcla: [...cuentas.values()].some(c => c.conDocena > 0 && c.conDocena < c.total)
    };
  } catch (e) {
    console.error('No se pudo leer el catálogo para decidir si se muestran docenas:', e);
    return null;
  }
}

// ¿Se muestran las docenas de esta unidad de negocio? (info = lo que devuelve cargarDocenasPorUnidadNegocio)
export const docenasDeUnidadNegocio = (info, unidadNegocio) => info?.porUnidadNegocio?.get(normalizarClaveUnidadNegocio(unidadNegocio)) === true;
