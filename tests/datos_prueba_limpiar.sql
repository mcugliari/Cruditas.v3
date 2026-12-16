-- =====================================================================================================
-- datos_prueba_limpiar.sql  ·  BORRA los datos que cargaron datos_prueba_generar.sql (pedidos) y
-- datos_prueba_compras_gastos.sql (compras, pagos, gastos y retiros)
--
-- Borra SOLO lo marcado con "[PRUEBA]":
--   * pedidos (con sus detalles, pagos e historial) y clientes de prueba;
--   * compras de prueba (con sus líneas), todos los egresos de esas compras (pagos), los gastos y retiros
--     de prueba, y los proveedores e insumos de prueba que queden sin uso.
-- No toca tus otras pruebas, ni productos, ni precios, ni cuentas, ni usuarios.
-- Sirve en cualquier orden respecto del reset: si el reset ya vació los pedidos, igual borra los clientes
-- de prueba (el reset no los saca, porque son datos maestros); lo mismo con proveedores e insumos.
-- Los pagos de pedidos son inmutables: se apagan un instante los triggers de usuario de esas tablas y se
-- vuelven a prender, todo dentro de la misma transacción (si algo falla se deshace). Los egresos y las
-- compras no tienen esa protección: se borran directo.
-- NO se puede ejecutar si hay cierres de caja vigentes dentro del rango de fechas de los datos de prueba
-- (pedidos o egresos/compras), ni si algún egreso de prueba ya pertenece a un cierre: anulá esos cierres
-- primero.
--
-- USO: v_modo = 'ENSAYO' muestra qué borraría y lo deshace; 'CONFIRMAR' lo borra de verdad.
-- =====================================================================================================
do $limpieza$
declare
  v_modo constant text := 'ENSAYO';   -- 'ENSAYO' o 'CONFIRMAR'
  v_ids bigint[]; v_n_ped bigint := 0; v_n_pag bigint := 0; v_n_cli bigint := 0; v_n_cli_pre bigint;
  v_dmin date; v_dmax date; v_inf text;
  -- compras, gastos y retiros de prueba
  v_cids bigint[]; v_eids bigint[]; v_cmin date; v_cmax date; v_emin date; v_emax date;
  v_n_com bigint := 0; v_n_egr bigint := 0; v_n_ins bigint := 0; v_n_prov bigint := 0;
  v_n_ins_pre bigint; v_n_prov_pre bigint; v_rmin date; v_rmax date;
begin
  if v_modo not in ('ENSAYO', 'CONFIRMAR') then raise exception 'v_modo debe ser ENSAYO o CONFIRMAR'; end if;

  -- pedidos y clientes de prueba
  select array_agg(id), min(fecha), max(fecha) into v_ids, v_dmin, v_dmax
    from "TB_TPEDIDOS" where nombre_referencia like '[PRUEBA]%';
  select count(*) into v_n_cli_pre from "TB_BCLIENTES" where nombre like '[PRUEBA]%';

  -- compras de prueba (por la marca de sus observaciones) y egresos de prueba: los gastos y retiros llevan la
  -- marca en el concepto; los pagos a proveedores se reconocen por la compra a la que pagan
  select array_agg(id), min(fecha), max(fecha) into v_cids, v_cmin, v_cmax
    from "TB_TCOMPRAS" where observaciones like '[PRUEBA]%';
  select array_agg(id), min(fecha), max(fecha) into v_eids, v_emin, v_emax
    from "TB_TEGRESOS"
   where concepto like '[PRUEBA]%' or id_compra = any(coalesce(v_cids, '{}'::bigint[]));
  select count(*) into v_n_prov_pre from "TB_BPROVEEDORES" where nombre like '[PRUEBA]%';
  select count(*) into v_n_ins_pre   from "TB_BINSUMOS"    where nombre like '[PRUEBA]%';

  if v_ids is null and v_n_cli_pre = 0 and v_cids is null and v_eids is null
     and v_n_prov_pre = 0 and v_n_ins_pre = 0 then
    raise exception 'No hay datos de prueba para borrar.';
  end if;

  -- ---------- controles de seguridad ----------
  if v_ids is not null then
    if exists (select 1 from "TB_TCIERRE_CAJA" where fecha between v_dmin and v_dmax and estado = 'CERRADO') then
      raise exception 'Hay cierres de caja vigentes dentro del rango de los pedidos de prueba (% al %). Anulalos primero.', v_dmin, v_dmax;
    end if;
  end if;
  if v_cids is not null or v_eids is not null then
    v_rmin := least(v_cmin, v_emin);
    v_rmax := greatest(v_cmax, v_emax);
    if exists (select 1 from "TB_TCIERRE_CAJA" where fecha between v_rmin and v_rmax and estado = 'CERRADO') then
      raise exception 'Hay cierres de caja vigentes dentro del rango de las compras y gastos de prueba (% al %). Anulalos primero.', v_rmin, v_rmax;
    end if;
    if v_eids is not null and exists (select 1 from "TB_TEGRESOS" where id = any(v_eids) and id_cierre is not null) then
      raise exception 'Hay egresos de prueba que ya pertenecen a un cierre de caja. Anulá ese cierre primero.';
    end if;
  end if;

  -- ---------- pedidos ----------
  if v_ids is not null then
    select count(*) into v_n_pag from "TB_TPAGOS_PEDIDO" where id_pedido = any(v_ids) or id_pedido_relacionado = any(v_ids);
    v_n_ped := array_length(v_ids, 1);

    execute 'alter table "TB_TPAGOS_PEDIDO" disable trigger user';
    execute 'alter table "TB_TPEDIDOS" disable trigger user';
    execute 'alter table "TB_TPEDIDOS_HIST" disable trigger user';

    delete from "TB_TPAGOS_PEDIDO" where id_pedido = any(v_ids) or id_pedido_relacionado = any(v_ids);
    delete from "TB_TPEDIDOS_HIST" where id_pedido = any(v_ids);
    delete from "TB_DPEDIDOS" where id_pedido = any(v_ids);
    delete from "TB_TPEDIDOS" where id = any(v_ids);

    execute 'alter table "TB_TPAGOS_PEDIDO" enable trigger user';
    execute 'alter table "TB_TPEDIDOS" enable trigger user';
    execute 'alter table "TB_TPEDIDOS_HIST" enable trigger user';
  end if;

  -- ---------- egresos y compras (primero los egresos: apuntan a la compra) ----------
  if v_eids is not null then
    delete from "TB_TEGRESOS" where id = any(v_eids);
    get diagnostics v_n_egr = row_count;
  end if;
  if v_cids is not null then
    delete from "TB_TCOMPRAS" where id = any(v_cids);   -- sus líneas (TB_DCOMPRAS) se borran en cascada
    get diagnostics v_n_com = row_count;
  end if;
  -- insumos y proveedores de prueba (solo los que no quedaron usados por otra compra)
  delete from "TB_BINSUMOS" i
   where i.nombre like '[PRUEBA]%'
     and not exists (select 1 from "TB_DCOMPRAS" d where d.id_insumo = i.id);
  get diagnostics v_n_ins = row_count;
  delete from "TB_BPROVEEDORES" p
   where p.nombre like '[PRUEBA]%'
     and not exists (select 1 from "TB_TCOMPRAS" c where c.id_proveedor = p.id);
  get diagnostics v_n_prov = row_count;

  -- ---------- clientes de prueba (solo los que no tienen pedidos) ----------
  delete from "TB_BCLIENTES" c
   where c.nombre like '[PRUEBA]%'
     and not exists (select 1 from "TB_TPEDIDOS" p where p.id_cliente = c.id);
  get diagnostics v_n_cli = row_count;

  v_inf := E'\nPedidos borrados: ' || v_n_ped || E'\nPagos de pedidos borrados: ' || v_n_pag
           || E'\nClientes de prueba borrados: ' || v_n_cli
           || E'\nCompras borradas: ' || v_n_com || E'\nEgresos borrados (pagos a proveedores, gastos y retiros): ' || v_n_egr
           || E'\nInsumos de prueba borrados: ' || v_n_ins || E'\nProveedores de prueba borrados: ' || v_n_prov
           || E'\nQuedan en la base: ' || (select count(*) from "TB_TPEDIDOS") || ' pedidos, '
           || (select count(*) from "TB_TCOMPRAS") || ' compras, ' || (select count(*) from "TB_TEGRESOS") || ' egresos';

  if v_modo = 'ENSAYO' then
    raise exception 'ENSAYO: se deshizo todo, no se borró nada. Si se ve bien, cambiá v_modo a CONFIRMAR.%', v_inf;
  end if;
  raise notice 'LIMPIEZA HECHA.%', v_inf;
end
$limpieza$;

select (select count(*) from "TB_TPEDIDOS") as pedidos_que_quedan,
       (select count(*) from "TB_TCOMPRAS") as compras_que_quedan,
       (select count(*) from "TB_TEGRESOS") as egresos_que_quedan;
