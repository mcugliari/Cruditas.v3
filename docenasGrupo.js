import { supabaseAdmin } from './config.js';

// =============================================================================
// docenasGrupo.js  ·  ¿Tiene sentido mostrar «docenas» para un grupo de ventas?
//
// REGLA (decidida el 17/12/2026): las docenas de un grupo se muestran SOLO si TODOS los productos del grupo
// permiten docena (`m_permite_docena`). En un grupo mezclado (por ejemplo, pizzas donde solo unas pizzetas
// tienen docena) esa cifra cubre una parte de las unidades y confunde, así que se deja vacía.
// El TOTAL de docenas suma solo los grupos que cumplen la regla (con una aclaración en pantalla).
//
// Se mira el CATÁLOGO COMPLETO y no solo lo vendido en el rango: así una tarjeta no muestra docenas un mes
// y no las muestra el siguiente según qué se haya vendido. Se excluyen el producto 999 y la categoría 99
// (el descuento por docena, que es del sistema).
//
// El grupo se arma igual que en la base (`fn_grupo_recuento`): grupo_caja; si está vacío, la sección (grupo);
// si tampoco, OTROS; sin espacios sobrantes y en mayúsculas.
// =============================================================================

export const claveGrupo = (grupo, grupoCaja) =>
  String(grupoCaja ?? '').trim().toUpperCase() || String(grupo ?? '').trim().toUpperCase() || 'OTROS';

// Normaliza un grupo que ya viene escrito (selector, filas de los reportes) para compararlo con el catálogo.
export const normalizarClaveGrupo = (g) => String(g ?? '').trim().toUpperCase();

// Devuelve { porGrupo: Map(grupo → true si TODOS sus productos permiten docena),
//            todos:  true si lo cumplen todos los grupos del catálogo,
//            alguno: true si lo cumple al menos un grupo,
//            mezcla: true si algún grupo tiene productos con docena y otros sin ella }.
// `mezcla` importa en Ventas por Período: ahí el total de docenas viene sumado de todos los grupos y no se
// puede separar el grupo mezclado; con una mezcla ese total no se muestra. Devuelve null si el catálogo no se pudo leer (en ese caso los reportes no
// muestran docenas: mejor vacío que un dato dudoso).
export async function cargarDocenasPorGrupo() {
  try {
    const productos = [];
    // El servidor corta las respuestas en 1.000 filas: se pide el catálogo por tandas.
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabaseAdmin
        .from('TB_BPRODUCTOS')
        .select('id, id_categoria, m_permite_docena, TB_BCATEGORIAS(grupo, grupo_caja)')
        .order('id', { ascending: true })
        .range(desde, desde + 999);
      if (error) throw error;
      productos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    const cuentas = new Map();   // grupo → { total de productos, productos con docena }
    productos.forEach(p => {
      if (Number(p.id) === 999 || Number(p.id_categoria) === 99) return;   // descuento por docena (sistema)
      const cat = p.TB_BCATEGORIAS || {};
      const clave = claveGrupo(cat.grupo, cat.grupo_caja);
      const c = cuentas.get(clave) ?? { total: 0, conDocena: 0 };
      c.total += 1;
      if (p.m_permite_docena) c.conDocena += 1;
      cuentas.set(clave, c);
    });
    const porGrupo = new Map([...cuentas].map(([g, c]) => [g, c.total === c.conDocena]));
    const valores = [...porGrupo.values()];
    return {
      porGrupo,
      todos: valores.length > 0 && valores.every(Boolean),
      alguno: valores.some(Boolean),
      mezcla: [...cuentas.values()].some(c => c.conDocena > 0 && c.conDocena < c.total)
    };
  } catch (e) {
    console.error('No se pudo leer el catálogo para decidir si se muestran docenas:', e);
    return null;
  }
}

// ¿Se muestran las docenas de este grupo? (info = lo que devuelve cargarDocenasPorGrupo)
export const docenasDelGrupo = (info, grupo) => info?.porGrupo?.get(normalizarClaveGrupo(grupo)) === true;
