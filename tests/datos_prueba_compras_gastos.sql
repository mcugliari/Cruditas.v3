-- =====================================================================================================
-- datos_prueba_compras_gastos.sql  ·  COMPRAS, PAGOS, GASTOS Y RETIROS DE PRUEBA (8 semanas)
--
-- Complementa a datos_prueba_generar.sql (que carga los pedidos): carga proveedores e insumos de prueba,
-- unas 24 compras con sus pagos (pagadas, con seña y saldo, pagadas después e impagas), gastos en las
-- categorías de gasto que ya existen, retiros del cajón y de una reserva, y tres registros anulados
-- (una compra, un gasto y un retiro) para comprobar que los reportes no los cuentan.
-- No toca los pedidos: se puede correr con los pedidos de prueba ya cargados.
--
-- CÓMO FUNCIONA (y por qué es seguro)
--   * Cada paso llama a la función OFICIAL del sistema (registrar_compra, registrar_pago_compra,
--     registrar_pago_proveedor, registrar_egreso, anular_egreso, anular_compra), simulando al Dueño.
--     Esas funciones aceptan la fecha, así que NO hace falta correr fechas a mano ni apagar ningún trigger.
--   * TODO lleva "[PRUEBA]": proveedores e insumos en el nombre; compras y gastos/retiros en las
--     observaciones y el concepto. Los pagos a proveedores se reconocen por la compra a la que pagan.
--     datos_prueba_limpiar.sql borra solo eso.
--   * Si un paso falla no se aborta todo: se anota en el informe y se sigue (ese paso se deshace solo).
--   * Los datos salen de fórmulas fijas, sin azar. El ÚLTIMO DÍA es el del último pedido "[PRUEBA]": así
--     compras y ventas cubren siempre las mismas fechas. Por eso hay que correr antes datos_prueba_generar.sql.
--   * EL CAJÓN NO QUEDA EN NEGATIVO: cada día, las salidas en efectivo usan como máximo el 80 % de lo vendido
--     en efectivo ese día. Lo que no entra se paga por transferencia; el retiro semanal se lleva solo lo que
--     sobra de ese día; el retiro desde una reserva se hace solo si la reserva tiene saldo.
--
-- USO
--   1) Dejá v_modo = 'ENSAYO' y ejecutá. Corre TODO y lo deshace: el mensaje de "error" es el informe.
--   2) Si el informe se ve bien, cambiá v_modo a 'CONFIRMAR' y volvé a ejecutar para cargarlo de verdad.
--   Condiciones: pedidos de prueba ya cargados; no tener cierres de caja vigentes dentro de las fechas (anulalos antes) ni la caja de hoy
--   cerrada. Para volver a correrlo: primero datos_prueba_limpiar.sql.
--   Aviso: los pagos y gastos en efectivo salen del cajón en días que no están cerrados, así que el
--   "efectivo esperado" de esos días los refleja. La limpieza lo deja todo como antes.
-- =====================================================================================================
do $seed$
declare
  -- ======================= PARÁMETROS =======================
  v_modo    constant text := 'ENSAYO';   -- 'ENSAYO' (deshace todo y muestra el informe) o 'CONFIRMAR'
  v_semanas constant int  := 8;          -- cuántas semanas hacia atrás cargar (1 a 8)
  v_tope_efe constant numeric := 0.80; -- parte de la venta en efectivo del día que pueden usar las salidas
  -- ===========================================================

  -- Catálogo de la prueba. Insumos: nombre, unidad (válida según el CHECK), precio base, cantidad base
  -- por compra y proveedor (posición en c_prov_n).
  c_prov_n constant text[]    := array['Distribuidora de Harinas', 'Carnicería Los Pinos', 'Lácteos del Sur', 'Packaging Express'];
  c_ins_n  constant text[]    := array['Harina 000', 'Queso muzzarella', 'Carne picada', 'Bondiola', 'Cebolla',
                                       'Jamón cocido', 'Tapas de empanada', 'Cajas de pizza', 'Bolsas de empanadas', 'Salsa de tomate'];
  c_ins_u  constant text[]    := array['KG', 'KG', 'KG', 'KG', 'KG', 'KG', 'DOC', 'UN', 'PAQ', 'LT'];
  c_ins_p  constant numeric[] := array[900, 7500, 8200, 9500, 1100, 8800, 1300, 450, 3500, 2300];
  c_ins_q  constant numeric[] := array[150, 40, 35, 15, 40, 15, 120, 200, 10, 30];
  c_ins_s  constant int[]     := array[1, 3, 2, 2, 2, 3, 1, 4, 4, 3];
  c_ciclo  constant int[]     := array[2, 3, 1, 2, 3, 4];   -- proveedor de cada compra (se repite cada 6)
  -- Gastos: una serie por categoría de gasto existente (las primeras 6): cada cuántos días, en qué día
  -- del ciclo y el importe base.
  c_g_per  constant int[]     := array[28, 14, 7, 9, 11, 13];
  c_g_off  constant int[]     := array[3, 5, 2, 4, 6, 1];
  c_g_base constant numeric[] := array[700000, 95000, 22000, 15000, 30000, 12000];

  v_hoy date; v_fin date; v_disp numeric; v_saldo numeric;
  v_dueno uuid; v_efe bigint; v_trf bigint; v_cuentas bigint[]; v_reservas bigint[];
  v_provs bigint[] := '{}'; v_ins bigint[] := '{}';
  v_gcats bigint[]; v_gnom text[]; v_icats bigint[]; v_ngc int;
  r record; rp record;
  v_id bigint; v_res jsonb; v_eg bigint;
  v_d int; v_dd int; v_dia date; v_n int := 0; v_p int; v_pol int; v_k int;
  v_items jsonb; v_total numeric; v_monto numeric; v_venc date;
  v_medio bigint; v_cuenta bigint; v_usa_trf boolean;
  v_occ int[] := array[0, 0, 0, 0, 0, 0];
  v_txt text; v_x numeric; v_y numeric; v_z numeric; v_m bigint; v_c bigint;
  v_dmin date; v_dmax date;
  n_ok int := 0; n_err int := 0; n_omit int := 0;
  v_errores text := ''; v_inf text := '';
begin
  -- ---------- controles previos ----------
  if v_modo not in ('ENSAYO', 'CONFIRMAR') then raise exception 'v_modo debe ser ENSAYO o CONFIRMAR'; end if;
  if v_semanas < 1 or v_semanas > 8 then raise exception 'v_semanas debe estar entre 1 y 8'; end if;
  v_hoy := public.fn_hoy_ar();
  -- El último día de compras y gastos es el último día con ventas de prueba.
  select max(fecha) into v_fin from "TB_TPEDIDOS" where nombre_referencia like '[PRUEBA]%' and fecha <= v_hoy;
  if v_fin is null then
    raise exception 'No hay pedidos de prueba. Corré primero datos_prueba_generar.sql (con CONFIRMAR).';
  end if;

  if public.fn_dia_cerrado(v_hoy) then
    raise exception 'La caja de hoy está cerrada. Anulá el cierre y volvé a correr.';
  end if;
  if exists (select 1 from "TB_TCIERRE_CAJA"
              where estado = 'CERRADO' and fecha between v_fin - (7 * v_semanas - 1) and v_hoy) then
    raise exception 'Hay cierres de caja vigentes dentro de las fechas de los datos. Anulalos y volvé a correr (o bajá v_semanas).';
  end if;
  if exists (select 1 from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%')
     or exists (select 1 from "TB_BPROVEEDORES" where nombre like '[PRUEBA]%') then
    raise exception 'Ya hay compras de prueba cargadas. Corré primero datos_prueba_limpiar.sql.';
  end if;

  -- ---------- usuario que "hace" todo: un Dueño ----------
  select user_id into v_dueno from "TB_BROLES_USUARIO" where rol = 'DUENO' limit 1;
  if v_dueno is null then raise exception 'No hay ningún usuario con rol DUENO.'; end if;
  perform set_config('request.jwt.claim.sub', v_dueno::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);

  -- ---------- datos maestros que se usan (se buscan, no se asumen ids) ----------
  select id into v_efe from "TB_BMEDIO_PAGO" where es_efectivo order by id limit 1;
  select id into v_trf from "TB_BMEDIO_PAGO" where not coalesce(es_efectivo, false) order by id limit 1;
  select array_agg(id order by id) into v_cuentas from "TB_BCUENTAS" where activo and tipo <> 'EFECTIVO';
  select array_agg(id order by id) into v_reservas
    from "TB_BCUENTAS" where activo and tipo = 'EFECTIVO' and not coalesce(es_caja_operativa, false);
  if v_efe is null then raise exception 'No hay un medio de pago en efectivo.'; end if;
  if v_trf is null or v_cuentas is null then v_trf := null; end if;   -- sin transferencia: todo va en efectivo

  select array_agg(t.id order by t.id), array_agg(t.nombre order by t.id) into v_gcats, v_gnom
    from (select id, nombre from "TB_BCATEGORIAS_EGRESO" where activo order by id limit 6) t;
  if v_gcats is null then raise exception 'No hay categorías de gasto activas.'; end if;
  v_ngc := array_length(v_gcats, 1);
  select array_agg(id order by id) into v_icats from "TB_BCATEGORIAS_INSUMO" where activo;

  create temp table _seed_c (n int, id bigint, fecha date, total numeric) on commit drop;
  create temp table _seed_pend (fecha date, id_compra bigint, monto numeric, trf boolean, n int) on commit drop;

  -- ---------- efectivo que se puede gastar cada día ----------
  -- 80 % de lo cobrado en efectivo ese día (cobros menos devoluciones), menos lo que ya haya salido
  -- del cajón. Las salidas desde una reserva no cuentan: no tocan el cajón.
  create temp table _seed_caja (fecha date primary key, disp numeric) on commit drop;
  insert into _seed_caja
  select d.f,
         floor(v_tope_efe * coalesce((select sum(g.monto) from "TB_TPAGOS_PEDIDO" g
                                       where g.fecha = d.f and g.id_medio_pago = v_efe), 0))
         - coalesce((select sum(e.monto) from "TB_TEGRESOS" e
                      where e.fecha = d.f and e.estado = 'ACTIVO' and e.id_medio_pago = v_efe
                        and (e.id_cuenta is null or not (e.id_cuenta = any (coalesce(v_reservas, '{}'))))), 0)
    from (select v_fin - i as f from generate_series(0, 7 * v_semanas - 1) as i) d;

  -- ---------- proveedores e insumos de prueba (se borran con la limpieza) ----------
  for r in select n, i from unnest(c_prov_n) with ordinality as t(n, i) loop
    insert into "TB_BPROVEEDORES" (nombre, telefono, activo)
    values ('[PRUEBA] ' || r.n, '11444400' || lpad(r.i::text, 2, '0'), true)
    returning id into v_id;
    v_provs := v_provs || v_id;
  end loop;
  for r in select n, i from unnest(c_ins_n) with ordinality as t(n, i) loop
    insert into "TB_BINSUMOS" (nombre, id_categoria_insumo, unidad_medida, activo)
    values ('[PRUEBA] ' || r.n,
            case when v_icats is null then null else v_icats[1 + (r.i::int % array_length(v_icats, 1))] end,
            c_ins_u[r.i::int], true)
    returning id into v_id;
    v_ins := v_ins || v_id;
  end loop;

  -- ---------- día por día ----------
  -- v_dd = días desde el comienzo del plan (0 = hace 55 días ... 55 = último día)
  for v_d in -(7 * v_semanas - 1) .. 0 loop
    v_dia := v_fin + v_d;
    v_dd  := v_d + 55;

    -- ===== COMPRA (3 por semana) =====
    if v_dd % 7 in (0, 3, 5) then
      v_p   := c_ciclo[1 + (v_n % 6)];
      v_pol := v_n % 8;
      begin
        -- todos los insumos del proveedor, con cantidad variable y un precio que sube de a poco
        select jsonb_agg(jsonb_build_object('id_insumo', v_ins[x.i], 'cantidad', x.q, 'precio_unitario', x.pr) order by x.i),
               sum(x.q * x.pr)
          into v_items, v_total
          from (select gi as i,
                       greatest(1, round(c_ins_q[gi] * (80 + ((v_n * 37 + gi * 11) % 41)) / 100.0, 0)) as q,
                       round(c_ins_p[gi] * (1 + 0.0035 * v_dd), -1) as pr
                  from generate_series(1, array_length(c_ins_n, 1)) as gi
                 where c_ins_s[gi] = v_p) x;

        -- vencimiento según el caso: con seña o sin pago inmediato, a 7 o 15 días
        v_venc := case when v_pol = 2 then v_dia + 7 when v_pol in (3, 6, 7) then v_dia + 15 else null end;

        v_res := public.registrar_compra(
                   p_id_proveedor := v_provs[v_p], p_fecha := v_dia,
                   p_nro_comprobante := '0001-' || lpad(v_n::text, 6, '0'),
                   p_fecha_vencimiento := v_venc, p_observaciones := '[PRUEBA] Compra de prueba',
                   p_items := v_items);
        v_id := (v_res->>'id_compra')::bigint;
        insert into _seed_c values (v_n, v_id, v_dia, v_total);

        -- pago el mismo día: 0 y 4 total en efectivo, 1 y 5 total por transferencia, 2 mitad en efectivo
        v_monto := case when v_pol in (0, 1, 4, 5) then v_total when v_pol = 2 then round(v_total / 2, 0) else 0 end;
        if v_monto > 0 then
          v_usa_trf := (v_pol in (1, 5)) and v_trf is not null;
          -- si no entra en el efectivo disponible del día, va por transferencia
          select disp into v_disp from _seed_caja where fecha = v_dia;
          if not v_usa_trf and v_monto > v_disp then v_usa_trf := v_trf is not null; end if;
          if v_usa_trf or v_monto <= v_disp then
            v_medio  := case when v_usa_trf then v_trf else v_efe end;
            v_cuenta := case when v_usa_trf then v_cuentas[1 + (v_n % array_length(v_cuentas, 1))] else null end;
            perform public.registrar_pago_compra(p_id_compra := v_id, p_id_medio_pago := v_medio, p_monto := v_monto,
                                                 p_fecha := v_dia, p_observaciones := '[PRUEBA] Pago de prueba',
                                                 p_id_cuenta := v_cuenta);
            if not v_usa_trf then update _seed_caja set disp = disp - v_monto where fecha = v_dia; end if;
          else
            n_omit := n_omit + 1;   -- sin transferencia disponible y sin efectivo: queda impaga
            v_monto := 0;
          end if;
        end if;

        -- pagos posteriores (solo si caen hasta el último día; si no, la compra queda pendiente)
        if v_pol = 2 and v_dia + 7 <= v_fin then
          insert into _seed_pend values (v_dia + 7, v_id, v_total - v_monto, true, v_n);
        elsif v_pol = 3 and v_dia + 10 <= v_fin then
          insert into _seed_pend values (v_dia + 10, v_id, v_total, false, v_n);
        elsif v_pol = 6 and v_dia + 12 <= v_fin then
          insert into _seed_pend values (v_dia + 12, v_id, v_total, true, v_n);
        end if;   -- el caso 7 queda impago a propósito
        n_ok := n_ok + 1;
      exception when others then
        n_err := n_err + 1;
        if n_err <= 25 then v_errores := v_errores || E'\n   compra ' || v_n || ' (' || v_dia || '): ' || sqlerrm; end if;
      end;
      v_n := v_n + 1;
    end if;

    -- ===== GASTOS: una serie por categoría =====
    for v_k in 1 .. least(v_ngc, 6) loop
      if v_dd % c_g_per[v_k] = c_g_off[v_k] then
        v_occ[v_k] := v_occ[v_k] + 1;
        v_monto := round(c_g_base[v_k] * (90 + ((v_dd * 17 + v_k * 5) % 21)) / 100.0 / 500.0, 0) * 500;
        -- una de cada dos por transferencia (si hay con qué)
        v_usa_trf := (v_occ[v_k] % 2 = 1) and v_trf is not null;
        v_medio  := case when v_usa_trf then v_trf else v_efe end;
        v_cuenta := case when v_usa_trf then v_cuentas[1 + ((v_dd + v_k) % array_length(v_cuentas, 1))] else null end;
        begin
          select disp into v_disp from _seed_caja where fecha = v_dia;
          if not v_usa_trf and v_monto > v_disp and v_trf is not null then
            v_usa_trf := true; v_medio := v_trf;
            v_cuenta  := v_cuentas[1 + ((v_dd + v_k) % array_length(v_cuentas, 1))];
          end if;
          if v_usa_trf or v_monto <= v_disp then
          perform public.registrar_egreso(p_tipo := 'GASTO',
                    p_concepto := '[PRUEBA] ' || v_gnom[v_k] || ' #' || v_occ[v_k],
                    p_id_categoria := v_gcats[v_k], p_id_medio_pago := v_medio, p_monto := v_monto,
                    p_fecha := v_dia, p_observaciones := '[PRUEBA]', p_id_cuenta := v_cuenta);
            if not v_usa_trf then update _seed_caja set disp = disp - v_monto where fecha = v_dia; end if;
            n_ok := n_ok + 1;
          else
            n_omit := n_omit + 1;
          end if;
        exception when others then
          n_err := n_err + 1;
          if n_err <= 25 then v_errores := v_errores || E'\n   gasto ' || v_gnom[v_k] || ' (' || v_dia || '): ' || sqlerrm; end if;
        end;
      end if;
    end loop;

    -- ===== GASTO SIN CATEGORÍA (cada 19 días) =====
    if v_dd % 19 = 5 then
      begin
        select disp into v_disp from _seed_caja where fecha = v_dia;
        v_usa_trf := v_disp < 8000 and v_trf is not null;
        if v_usa_trf or v_disp >= 8000 then
          perform public.registrar_egreso(p_tipo := 'GASTO', p_concepto := '[PRUEBA] Gasto menor sin categoría',
                    p_id_categoria := null, p_id_medio_pago := case when v_usa_trf then v_trf else v_efe end,
                    p_monto := 8000, p_fecha := v_dia, p_observaciones := '[PRUEBA]',
                    p_id_cuenta := case when v_usa_trf then v_cuentas[1] else null end);
          if not v_usa_trf then update _seed_caja set disp = disp - 8000 where fecha = v_dia; end if;
          n_ok := n_ok + 1;
        else
          n_omit := n_omit + 1;
        end if;
      exception when others then
        n_err := n_err + 1;
        if n_err <= 25 then v_errores := v_errores || E'\n   gasto sin categoría (' || v_dia || '): ' || sqlerrm; end if;
      end;
    end if;

    -- ===== RETIRO DESDE UNA RESERVA (cada 28 días; solo si existe una reserva) =====
    if v_dd % 28 = 20 and v_reservas is not null then
      begin
        v_saldo := null;
        select saldo_actual into v_saldo from "VW_SALDOS_CUENTAS" where id = v_reservas[1];
        if coalesce(v_saldo, 0) >= 300000 then
          perform public.registrar_egreso(p_tipo := 'RETIRO', p_concepto := '[PRUEBA] Retiro de reserva',
                    p_id_categoria := null, p_id_medio_pago := v_efe, p_monto := 300000,
                    p_fecha := v_dia, p_observaciones := '[PRUEBA]', p_id_cuenta := v_reservas[1]);
          n_ok := n_ok + 1;
        else
          n_omit := n_omit + 1;   -- la reserva no tiene saldo
        end if;
      exception when others then
        n_err := n_err + 1;
        if n_err <= 25 then v_errores := v_errores || E'\n   retiro de reserva (' || v_dia || '): ' || sqlerrm; end if;
      end;
    end if;

    -- ===== REGISTROS ANULADOS (para comprobar que los reportes no los cuentan) =====
    if v_dd = 35 then   -- una compra con su pago, y las dos cosas anuladas (primero el pago, después la compra)
      begin
        v_total := 100 * round(c_ins_p[8] * (1 + 0.0035 * v_dd), -1);
        v_res := public.registrar_compra(
                   p_id_proveedor := v_provs[4], p_fecha := v_dia, p_nro_comprobante := 'ANUL-000001',
                   p_fecha_vencimiento := null, p_observaciones := '[PRUEBA] Compra anulada',
                   p_items := jsonb_build_array(jsonb_build_object('id_insumo', v_ins[8], 'cantidad', 100,
                                'precio_unitario', round(c_ins_p[8] * (1 + 0.0035 * v_dd), -1))));
        v_id := (v_res->>'id_compra')::bigint;
        perform public.registrar_pago_compra(p_id_compra := v_id, p_id_medio_pago := v_efe, p_monto := v_total,
                                             p_fecha := v_dia, p_observaciones := '[PRUEBA] Pago de compra anulada',
                                             p_id_cuenta := null);
        select id into v_eg from "TB_TEGRESOS" where id_compra = v_id and estado = 'ACTIVO' order by id desc limit 1;
        perform public.anular_egreso(v_eg, 'Prueba: pago anulado');
        perform public.anular_compra(v_id, 'Prueba: compra anulada');
        n_ok := n_ok + 1;
      exception when others then
        n_err := n_err + 1;
        if n_err <= 25 then v_errores := v_errores || E'\n   compra anulada (' || v_dia || '): ' || sqlerrm; end if;
      end;
    end if;
    if v_dd = 40 then   -- un gasto anulado
      begin
        v_res := public.registrar_egreso(p_tipo := 'GASTO', p_concepto := '[PRUEBA] Gasto anulado',
                   p_id_categoria := v_gcats[1], p_id_medio_pago := v_efe, p_monto := 5000,
                   p_fecha := v_dia, p_observaciones := '[PRUEBA]', p_id_cuenta := null);
        perform public.anular_egreso((v_res->>'id_egreso')::bigint, 'Prueba: gasto anulado');
        n_ok := n_ok + 1;
      exception when others then
        n_err := n_err + 1;
        if n_err <= 25 then v_errores := v_errores || E'\n   gasto anulado (' || v_dia || '): ' || sqlerrm; end if;
      end;
    end if;
    if v_dd = 46 then   -- un retiro anulado
      begin
        v_res := public.registrar_egreso(p_tipo := 'RETIRO', p_concepto := '[PRUEBA] Retiro anulado',
                   p_id_categoria := null, p_id_medio_pago := v_efe, p_monto := 100000,
                   p_fecha := v_dia, p_observaciones := '[PRUEBA]', p_id_cuenta := null);
        perform public.anular_egreso((v_res->>'id_egreso')::bigint, 'Prueba: retiro anulado');
        n_ok := n_ok + 1;
      exception when others then
        n_err := n_err + 1;
        if n_err <= 25 then v_errores := v_errores || E'\n   retiro anulado (' || v_dia || '): ' || sqlerrm; end if;
      end;
    end if;
  end loop;

  -- ---------- pagos posteriores de las compras (en orden de fecha) ----------
  for r in select * from _seed_pend order by fecha, id_compra loop
    v_usa_trf := r.trf and v_trf is not null;
    begin
      select disp into v_disp from _seed_caja where fecha = r.fecha;
      if not v_usa_trf and r.monto > v_disp then v_usa_trf := v_trf is not null; end if;
      if v_usa_trf or r.monto <= v_disp then
      perform public.registrar_pago_compra(
                p_id_compra := r.id_compra,
                p_id_medio_pago := case when v_usa_trf then v_trf else v_efe end,
                p_monto := r.monto, p_fecha := r.fecha, p_observaciones := '[PRUEBA] Pago posterior de prueba',
                p_id_cuenta := case when v_usa_trf then v_cuentas[1 + (r.n % array_length(v_cuentas, 1))] else null end);
        if not v_usa_trf then update _seed_caja set disp = disp - r.monto where fecha = r.fecha; end if;
        n_ok := n_ok + 1;
      else
        n_omit := n_omit + 1;
      end if;
    exception when others then
      n_err := n_err + 1;
      if n_err <= 25 then v_errores := v_errores || E'\n   pago posterior de la compra ' || r.n || ' (' || r.fecha || '): ' || sqlerrm; end if;
    end;
  end loop;

  -- ---------- un pago a proveedor aplicado FIFO (la mitad de la deuda de la carnicería, al último día) ----------
  begin
    select coalesce(sum(saldo), 0) into v_x from "VW_COMPRAS_SALDO" where id_proveedor = v_provs[2];
    v_monto := round(v_x / 2, -2);
    select disp into v_disp from _seed_caja where fecha = v_fin;
    v_usa_trf := v_monto > v_disp and v_trf is not null;
    if v_monto > 0 and (v_usa_trf or v_monto <= v_disp) then
      perform public.registrar_pago_proveedor(p_id_proveedor := v_provs[2],
                p_id_medio_pago := case when v_usa_trf then v_trf else v_efe end, p_monto := v_monto,
                p_fecha := v_fin, p_observaciones := '[PRUEBA] Pago a proveedor (FIFO)',
                p_id_cuenta := case when v_usa_trf then v_cuentas[1] else null end);
      if not v_usa_trf then update _seed_caja set disp = disp - v_monto where fecha = v_fin; end if;
      n_ok := n_ok + 1;
    else
      n_omit := n_omit + 1;   -- no había deuda o no había con qué pagarla
    end if;
  exception when others then
    n_err := n_err + 1;
    if n_err <= 25 then v_errores := v_errores || E'\n   pago a proveedor FIFO: ' || sqlerrm; end if;
  end;

  -- ---------- retiro semanal del cajón ----------
  -- Va al final, cuando ya se sabe cuánto sobró cada día: se lleva como mucho ese sobrante.
  for v_d in -(7 * v_semanas - 1) .. 0 loop
    v_dia := v_fin + v_d;
    v_dd  := v_d + 55;
    if v_dd % 7 <> 1 then continue; end if;
    begin
      select disp into v_disp from _seed_caja where fecha = v_dia;
      v_monto := least(400000 + ((v_dd * 7) % 4) * 50000, floor(v_disp / 1000) * 1000);
      if v_monto >= 10000 then
        perform public.registrar_egreso(p_tipo := 'RETIRO', p_concepto := '[PRUEBA] Retiro semanal del cajón',
                  p_id_categoria := null, p_id_medio_pago := v_efe, p_monto := v_monto,
                  p_fecha := v_dia, p_observaciones := '[PRUEBA]', p_id_cuenta := null);
        update _seed_caja set disp = disp - v_monto where fecha = v_dia;
        n_ok := n_ok + 1;
      else
        n_omit := n_omit + 1;
      end if;
    exception when others then
      n_err := n_err + 1;
      if n_err <= 25 then v_errores := v_errores || E'\n   retiro del cajón (' || v_dia || '): ' || sqlerrm; end if;
    end;
  end loop;

  -- ---------- informe ----------
  v_inf := E'\nPASOS: ok ' || n_ok || ', con error ' || n_err || ', omitidos ' || n_omit;
  if n_err > 0 then v_inf := v_inf || E'\nERRORES (los primeros):' || v_errores; end if;
  v_inf := v_inf || E'\nFECHAS: los datos terminan el ' || v_fin || ' (último pedido de prueba)';

  select count(*) filter (where estado = 'ACTIVA'), count(*) filter (where estado = 'ANULADA'),
         coalesce(sum(total) filter (where estado = 'ACTIVA'), 0), min(fecha), max(fecha)
    into v_m, v_c, v_x, v_dmin, v_dmax
    from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%';
  v_inf := v_inf || E'\nCOMPRAS: ' || v_m || ' activas por $' || round(v_x, 2) || ' y ' || v_c || ' anulada(s) (del '
           || coalesce(v_dmin::text, '-') || ' al ' || coalesce(v_dmax::text, '-') || ')';

  select count(*), coalesce(sum(e.monto), 0) into v_m, v_x
    from "TB_TEGRESOS" e
   where e.tipo = 'PAGO_PROVEEDOR' and e.estado = 'ACTIVO'
     and e.id_compra in (select id from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%');
  v_inf := v_inf || E'\nPAGOS A PROVEEDORES: ' || v_m || ' por $' || round(v_x, 2);

  select count(*), coalesce(sum(monto), 0) into v_m, v_x
    from "TB_TEGRESOS" where tipo = 'GASTO' and estado = 'ACTIVO' and concepto like '[PRUEBA]%';
  v_inf := v_inf || E'\nGASTOS: ' || v_m || ' por $' || round(v_x, 2);

  select count(*), coalesce(sum(monto), 0) into v_m, v_x
    from "TB_TEGRESOS" where tipo = 'RETIRO' and estado = 'ACTIVO' and concepto like '[PRUEBA]%';
  v_inf := v_inf || E'\nRETIROS: ' || v_m || ' por $' || round(v_x, 2);

  select count(*) into v_m from "TB_TEGRESOS"
   where estado = 'ANULADO'
     and (concepto like '[PRUEBA]%' or id_compra in (select id from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%'));
  v_inf := v_inf || E'\nEGRESOS ANULADOS: ' || v_m || ' (un pago, un gasto y un retiro; no deben contar en los reportes)';

  select count(*), coalesce(sum(saldo), 0), coalesce(sum(saldo) filter (where vencida), 0) into v_m, v_x, v_y
    from "VW_COMPRAS_SALDO" where id_compra in (select id from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%') and saldo > 0;
  v_inf := v_inf || E'\nDEUDA de las compras de prueba: ' || v_m || ' compras con saldo por $' || round(v_x, 2)
           || ' (vencida: $' || round(v_y, 2) || ')';

  -- el reporte nuevo (script 72) sobre todo el rango, con sus controles cruzados
  if v_dmin is not null then
    select * into rp from public.resultado_periodo(least(v_dmin, v_fin - (7 * v_semanas - 1)), v_hoy);
    v_inf := v_inf || E'\nRESULTADO DEL PERÍODO (base caja, ' || least(v_dmin, v_fin - (7 * v_semanas - 1)) || ' al ' || v_hoy || '):'
             || E'\n   cobrado neto $' || round(rp.r_cobrado_neto, 2) || ' - pagos a proveedores $' || round(rp.r_pagos_proveedores, 2)
             || ' - gastos $' || round(rp.r_gastos, 2) || ' = resultado $' || round(rp.r_resultado, 2)
             || E'\n   retiros: cajón $' || round(rp.r_retiros_cajon, 2) || ', reservas $' || round(rp.r_retiros_reservas, 2)
             || E'\n   informativo: compras del período $' || round(rp.r_compras_periodo, 2) || ' (' || rp.r_cantidad_compras
             || '), deuda al cierre $' || round(rp.r_deuda_al_cierre, 2);
    select coalesce(sum(deuda_total), 0) into v_x from "VW_DEUDA_PROVEEDORES";
    v_inf := v_inf || E'\nCONTROL deuda del reporte contra VW_DEUDA_PROVEEDORES: ' || round(rp.r_deuda_al_cierre, 2) || ' | ' || round(v_x, 2)
             || case when abs(rp.r_deuda_al_cierre - v_x) < 0.01 then '  -> OK' else '  -> NO COINCIDEN' end;
    select coalesce(sum(r_total), 0) into v_y
      from public.gastos_por_categoria(least(v_dmin, v_fin - (7 * v_semanas - 1)), v_hoy);
    v_inf := v_inf || E'\nCONTROL gastos por categoría contra el total de gastos: ' || round(v_y, 2) || ' | ' || round(rp.r_gastos, 2)
             || case when abs(v_y - rp.r_gastos) < 0.01 then '  -> OK' else '  -> NO COINCIDEN' end;
  end if;

  -- el control principal: días en los que salió del cajón más efectivo del que entró
  with dias as (
    select d.f,
           coalesce((select sum(g.monto) from "TB_TPAGOS_PEDIDO" g
                      where g.fecha = d.f and g.id_medio_pago = v_efe), 0)
           - coalesce((select sum(e.monto) from "TB_TEGRESOS" e
                        where e.fecha = d.f and e.estado = 'ACTIVO' and e.id_medio_pago = v_efe
                          and (e.id_cuenta is null or not (e.id_cuenta = any (coalesce(v_reservas, '{}'))))), 0) as neto
      from (select v_fin - i as f from generate_series(0, 7 * v_semanas - 1) as i) d)
  select count(*) filter (where neto < 0), coalesce(min(neto), 0),
         string_agg(f::text || ' (' || round(neto, 2) || ')', ', ' order by f) filter (where neto < 0)
    into v_m, v_x, v_txt from dias;
  v_inf := v_inf || E'\nCONTROL días con efectivo negativo (debe ser 0): ' || v_m || ' | día más bajo $' || round(v_x, 2)
           || case when v_m > 0 then E'\n   ' || v_txt else '' end;

  if v_modo = 'ENSAYO' then
    raise exception 'ENSAYO COMPLETO: se deshizo todo, no quedó ningún dato. Si el informe se ve bien, cambiá v_modo a CONFIRMAR y volvé a ejecutar.%', v_inf;
  end if;
  raise notice 'DATOS DE COMPRAS Y GASTOS CARGADOS.%', v_inf;
end
$seed$;

-- Resumen visible (solo con v_modo = 'CONFIRMAR'; en ENSAYO el script se corta antes, con el informe)
select e.tipo, e.estado, count(*) as cantidad, round(sum(e.monto), 2) as total
from "TB_TEGRESOS" e
where e.concepto like '[PRUEBA]%'
   or e.id_compra in (select id from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%')
group by e.tipo, e.estado
order by e.tipo, e.estado;
