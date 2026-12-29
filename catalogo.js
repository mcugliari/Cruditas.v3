// =============================================================================
// catalogo.js  ·  CARGA DE CATEGORÍAS CON EL NOMBRE DE SU SECCIÓN Y DE SU UNIDAD DE NEGOCIO
//
// Los nombres se leen de TB_BSECCIONES y TB_BUNIDADES_NEGOCIO a través del id de la categoría (ya no de las
// columnas de texto de TB_BCATEGORIAS). Cada categoría sale con dos campos: `seccion` y `unidad_negocio`.
// Lo usan el POS, Productos, Categorías y Listas: los tres primeros comparten el caché de categorías
// (state.js), así que TODOS tienen que cargarlo con esta función.
// =============================================================================
import { supabaseAdmin } from './config.js';

export async function cargarCategorias(orden = 'id') {
  const { data, error } = await supabaseAdmin
    .from('TB_BCATEGORIAS')
    .select('*, TB_BSECCIONES(nombre), TB_BUNIDADES_NEGOCIO(nombre), TB_BGRUPOS_DOCENA(nombre)')
    .order(orden, { ascending: true });
  if (error) return { data: null, error };

  const categorias = (data || []).map(c => ({
    ...c,
    seccion: c.TB_BSECCIONES?.nombre || '',
    unidad_negocio: c.TB_BUNIDADES_NEGOCIO?.nombre || '',
    grupo_docena: c.TB_BGRUPOS_DOCENA?.nombre || ''   // opcional: hay categorías sin grupo
  }));
  // Las dos son obligatorias en la base. Si un nombre no llega (permisos), se informa como error: seguir
  // mostraría mal las solapas y el descuento por docena sin que nadie se entere.
  if (categorias.some(c => !c.seccion || !c.unidad_negocio)) {
    return { data: null, error: { message: 'No se pudieron leer las secciones o las unidades de negocio.' } };
  }
  return { data: categorias, error: null };
}
