-- =====================================================================================================
-- datos_prueba_limpiar.sql  ·  BORRA los datos que cargó datos_prueba_generar.sql
--
-- Borra SOLO lo marcado con "[PRUEBA]": los pedidos (con sus detalles, pagos e historial) y los clientes de
-- prueba. No toca tus otras pruebas, ni productos, ni precios, ni cuentas, ni usuarios.
-- Sirve en cualquier orden respecto del reset: si el reset ya vació los pedidos, igual borra los clientes
-- de prueba (el reset no los saca, porque son datos maestros).
-- Los pagos son inmutables: se apagan un instante los triggers de usuario de esas tablas y se vuelven a
-- prender, todo dentro de la misma transacción (si algo falla se deshace).
-- NO se puede ejecutar si hay cierres de caja vigentes dentro del rango de fechas de los datos de prueba:
-- anulá esos cierres primero.
--
-- USO: v_modo = 'ENSAYO' muestra qué borraría y lo deshace; 'CONFIRMAR' lo borra de verdad.
-- =====================================================================================================
do $limpieza$
declare
  v_modo constant text := 'ENSAYO';   -- 'ENSAYO' o 'CONFIRMAR'
  v_ids bigint[]; v_n_ped bigint := 0; v_n_pag bigint := 0; v_n_cli bigint := 0; v_n_cli_pre bigint;
  v_dmin date; v_dmax date; v_inf text;
begin
  if v_modo not in ('ENSAYO', 'CONFIRMAR') then raise exception 'v_modo debe ser ENSAYO o CONFIRMAR'; end if;

  select array_agg(id), min(fecha), max(fecha) into v_ids, v_dmin, v_dmax
    from "TB_TPEDIDOS" where nombre_referencia like '[PRUEBA]%';
  select count(*) into v_n_cli_pre from "TB_BCLIENTES" where nombre like '[PRUEBA]%';
  if v_ids is null and v_n_cli_pre = 0 then raise exception 'No hay datos de prueba para borrar.'; end if;

  if v_ids is not null then
    if exists (select 1 from "TB_TCIERRE_CAJA" where fecha between v_dmin and v_dmax and estado = 'CERRADO') then
      raise exception 'Hay cierres de caja vigentes dentro del rango de los datos de prueba (% al %). Anulalos primero.', v_dmin, v_dmax;
    end if;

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

  -- clientes de prueba (solo los que no tienen pedidos)
  delete from "TB_BCLIENTES" c
   where c.nombre like '[PRUEBA]%'
     and not exists (select 1 from "TB_TPEDIDOS" p where p.id_cliente = c.id);
  get diagnostics v_n_cli = row_count;

  v_inf := E'\nPedidos borrados: ' || v_n_ped || E'\nPagos borrados: ' || v_n_pag || E'\nClientes de prueba borrados: ' || v_n_cli
           || E'\nPedidos que quedan en la base: ' || (select count(*) from "TB_TPEDIDOS");

  if v_modo = 'ENSAYO' then
    raise exception 'ENSAYO: se deshizo todo, no se borró nada. Si se ve bien, cambiá v_modo a CONFIRMAR.%', v_inf;
  end if;
  raise notice 'LIMPIEZA HECHA.%', v_inf;
end
$limpieza$;

select count(*) as pedidos_que_quedan from "TB_TPEDIDOS";
