-- Retain exact takeoff geometry provenance for planning overlay evidence.
alter table public.feasibility_layout_evidence
 add column boundary_layer_id uuid references public.takeoff_layers(id) on delete restrict,
 add column overlay_layer_ids uuid[] not null default '{}' check(cardinality(overlay_layer_ids)<=8),
 add column mapped_acres numeric(16,4) check(mapped_acres>0),
 add column mapped_perimeter_ft numeric(16,2) check(mapped_perimeter_ft>=0),
 add column aerial_status text check(aerial_status in ('available','unavailable','not_requested')),
 add column aerial_source_url text,
 add constraint layout_geometry_complete check((boundary_layer_id is null and cardinality(overlay_layer_ids)=0 and mapped_acres is null and mapped_perimeter_ft is null and aerial_status is null and aerial_source_url is null) or
 (boundary_layer_id is not null and mapped_acres is not null and mapped_perimeter_ft is not null and aerial_status is not null and aerial_source_url ~ '^https://imagery\.nationalmap\.gov/'));
create function public.validate_layout_geometry_scope() returns trigger language plpgsql set search_path='' as $$
declare layer uuid;
begin
 if new.boundary_layer_id is null then return new; end if;
 if new.boundary_layer_id=any(new.overlay_layer_ids) or exists(select 1 from unnest(new.overlay_layer_ids) x group by x having count(*)>1) then raise exception 'Choose distinct drawing layers'; end if;
 foreach layer in array array[new.boundary_layer_id]||new.overlay_layer_ids loop
  if not exists(select 1 from public.takeoff_layers l join public.takeoff_sources s on s.id=l.source_id join public.service_engagements e on e.id=new.engagement_id
    join public.bd_opportunities o on o.id=s.opportunity_id where l.id=layer and (e.opportunity_id=o.id or (e.project_id is not null and e.project_id=o.project_id))) then
   raise exception 'Drawing layer must belong to this engagement site';
  end if;
 end loop;
 return new;
end $$;
create trigger feasibility_layout_geometry_scope before insert on public.feasibility_layout_evidence for each row execute function public.validate_layout_geometry_scope();
grant insert(boundary_layer_id,overlay_layer_ids,mapped_acres,mapped_perimeter_ft,aerial_status,aerial_source_url) on public.feasibility_layout_evidence to authenticated;
