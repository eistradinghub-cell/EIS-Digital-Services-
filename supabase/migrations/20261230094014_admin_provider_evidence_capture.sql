-- Append-only provider evidence ledger. Recording evidence never settles a request or moves funds.
create table if not exists public.verification_provider_evidence (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.wallet_verification_requests(id) on delete restrict,
 recorded_by uuid not null references auth.users(id) on delete restrict,
 evidence_source text not null check(evidence_source in('provider_dashboard','provider_support','provider_api','other')),
 provider_outcome text not null check(provider_outcome in('pending','completed','failed')),
 provider_reference text,
 evidence_reference text,
 notes text not null check(char_length(trim(notes)) between 10 and 1000),
 created_at timestamptz not null default now(),
 constraint verification_provider_evidence_provider_ref_length check(provider_reference is null or char_length(provider_reference)<=160),
 constraint verification_provider_evidence_reference_length check(evidence_reference is null or char_length(evidence_reference)<=160),
 constraint verification_provider_evidence_final_reference_required check(provider_outcome='pending' or nullif(trim(provider_reference),'') is not null)
);
create index if not exists verification_provider_evidence_request_created_idx on public.verification_provider_evidence(request_id,created_at desc);
alter table public.verification_provider_evidence enable row level security;
revoke all on public.verification_provider_evidence from public,anon,authenticated;

create or replace function public.admin_record_verification_provider_evidence(
 p_request_id uuid,p_evidence_source text,p_provider_outcome text,
 p_provider_reference text default null,p_evidence_reference text default null,p_notes text default null
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_user_id uuid:=auth.uid();v_role text;v_request public.wallet_verification_requests%rowtype;v_evidence public.verification_provider_evidence%rowtype;
 v_source text:=lower(trim(coalesce(p_evidence_source,'')));v_outcome text:=lower(trim(coalesce(p_provider_outcome,'')));
 v_provider_ref text:=nullif(left(trim(coalesce(p_provider_reference,'')),160),'');
 v_evidence_ref text:=nullif(left(trim(coalesce(p_evidence_reference,'')),160),'');v_notes text:=trim(coalesce(p_notes,''));
begin
 if v_user_id is null then raise exception 'Authentication required' using errcode='42501';end if;
 select lower(coalesce(role,'')) into v_role from public.profiles where id=v_user_id;
 if v_role not in('admin','super_admin') then raise exception 'Administrator access required' using errcode='42501';end if;
 if p_request_id is null then raise exception 'Select a verification request';end if;
 if v_source not in('provider_dashboard','provider_support','provider_api','other') then raise exception 'Unsupported evidence source' using errcode='22023';end if;
 if v_outcome not in('pending','completed','failed') then raise exception 'Unsupported provider outcome' using errcode='22023';end if;
 if char_length(v_notes)<10 or char_length(v_notes)>1000 then raise exception 'Admin notes must contain between 10 and 1000 characters' using errcode='22023';end if;
 if v_outcome in('completed','failed') and v_provider_ref is null then raise exception 'A provider transaction or tracking reference is required for a final outcome' using errcode='22023';end if;
 select * into v_request from public.wallet_verification_requests where id=p_request_id for update;
 if not found then raise exception 'Verification request not found' using errcode='P0002';end if;
 if v_request.status not in('processing','unknown') then raise exception 'Evidence can only be recorded for unresolved verification requests' using errcode='22023';end if;
 insert into public.verification_provider_evidence(request_id,recorded_by,evidence_source,provider_outcome,provider_reference,evidence_reference,notes)
 values(p_request_id,v_user_id,v_source,v_outcome,v_provider_ref,v_evidence_ref,v_notes) returning * into v_evidence;
 insert into public.wallet_verification_request_events(request_id,event_type,old_status,new_status,message,metadata)
 values(p_request_id,'provider_evidence_recorded',v_request.status,v_request.status,'Admin recorded provider-side evidence for manual verification review.',
 jsonb_build_object('evidence_id',v_evidence.id,'evidence_source',v_source,'provider_outcome',v_outcome,'provider_reference',v_provider_ref,'recorded_by',v_user_id));
 return jsonb_build_object('id',v_evidence.id,'request_id',v_evidence.request_id,'provider_outcome',v_evidence.provider_outcome,'created_at',v_evidence.created_at);
end;$function$;

create or replace function public.admin_list_verification_provider_evidence(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare v_role text;v_result jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select lower(coalesce(role,'')) into v_role from public.profiles where id=auth.uid();
 if v_role not in('admin','super_admin') then raise exception 'Administrator access required' using errcode='42501';end if;
 if p_request_id is null then raise exception 'Select a verification request';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'evidence_source',e.evidence_source,'provider_outcome',e.provider_outcome,
 'provider_reference',e.provider_reference,'evidence_reference',e.evidence_reference,'notes',e.notes,
 'recorded_by_name',coalesce(p.full_name,'Admin'),'created_at',e.created_at) order by e.created_at desc),'[]'::jsonb)
 into v_result from public.verification_provider_evidence e left join public.profiles p on p.id=e.recorded_by where e.request_id=p_request_id;
 return v_result;
end;$function$;
revoke all on function public.admin_record_verification_provider_evidence(uuid,text,text,text,text,text) from public,anon;
revoke all on function public.admin_list_verification_provider_evidence(uuid) from public,anon;
grant execute on function public.admin_record_verification_provider_evidence(uuid,text,text,text,text,text) to authenticated;
grant execute on function public.admin_list_verification_provider_evidence(uuid) to authenticated;
