-- Every proposal RPC path, including an idempotent submission retry, checks the protected parent.
alter function public.transition_bd_proposal(uuid,text,date,text) set schema bd_commercial_private;
revoke execute on function bd_commercial_private.transition_bd_proposal(uuid,text,date,text) from public,anon,authenticated;
create function public.transition_bd_proposal(p_draft_id uuid,p_action text,p_submitted_on date default null,p_proposal_url text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare opportunity uuid;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'') not in ('phil','bd') then raise exception 'Not authorized';end if;
 select opportunity_id into opportunity from public.bd_proposal_drafts where id=p_draft_id;
 if opportunity is null or not public.can_access_rapid_opportunity(opportunity) then raise exception 'Not authorized';end if;
 return bd_commercial_private.transition_bd_proposal(p_draft_id,p_action,p_submitted_on,p_proposal_url);
end $$;
revoke execute on function public.transition_bd_proposal(uuid,text,date,text) from public,anon;
grant execute on function public.transition_bd_proposal(uuid,text,date,text) to authenticated;
