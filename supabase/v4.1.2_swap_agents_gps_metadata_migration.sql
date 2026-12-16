-- Moto Nzuri v4.1.2: store GPS quality and capture provenance for Swap Agents onboarding.
-- Run this migration in the Supabase SQL Editor before deploying the matching application code.
alter table public.agent_onboarding_tracker
  add column if not exists gps_accuracy_meters numeric(10,2),
  add column if not exists gps_capture_method text,
  add column if not exists gps_captured_at timestamptz;

alter table public.agent_onboarding_tracker
  drop constraint if exists agent_onboarding_gps_accuracy_positive;
alter table public.agent_onboarding_tracker
  add constraint agent_onboarding_gps_accuracy_positive
  check (gps_accuracy_meters is null or gps_accuracy_meters > 0);

alter table public.agent_onboarding_tracker
  drop constraint if exists agent_onboarding_gps_method_valid;
alter table public.agent_onboarding_tracker
  add constraint agent_onboarding_gps_method_valid
  check (gps_capture_method is null or gps_capture_method in ('gps', 'manual'));

comment on column public.agent_onboarding_tracker.gps_accuracy_meters is 'Browser-reported horizontal GPS accuracy in metres; null for manual coordinates.';
comment on column public.agent_onboarding_tracker.gps_capture_method is 'Whether coordinates were captured by device GPS or entered manually.';
comment on column public.agent_onboarding_tracker.gps_captured_at is 'Timestamp at which the device GPS coordinates were captured.';
