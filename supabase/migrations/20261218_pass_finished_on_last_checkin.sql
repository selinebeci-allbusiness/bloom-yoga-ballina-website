-- Same as Yoga with Selin: the "keep your practice going" email (and text) goes when the last class of a
-- 3 for $45 or 5 Class Pass is checked in, not when that last class is booked. (Applied 18 Dec 2026.)
drop trigger if exists queue_pass_finished_email on public.student_passes;
create or replace function public.queue_pass_finished_on_checkin()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if new.status = 'attended' and old.status is distinct from 'attended' and new.student_pass_id is not null
     and exists (select 1 from public.student_passes sp join public.products p on p.id = sp.product_id
                  where sp.id = new.student_pass_id and p.slug in ('3-for-45', '5-class-pass') and sp.status = 'used_up')
     and not exists (select 1 from public.class_bookings b where b.student_pass_id = new.student_pass_id and b.id <> new.id and b.status = 'booked') then
    insert into public.email_outbox (kind, student_id, student_pass_id) values ('pass_finished', new.student_id, new.student_pass_id) on conflict do nothing;
  end if;
  return null;
end $function$;
drop trigger if exists queue_pass_finished_on_checkin on public.class_bookings;
create trigger queue_pass_finished_on_checkin after update of status on public.class_bookings
  for each row execute function public.queue_pass_finished_on_checkin();
