REVOKE ALL ON FUNCTION public.rebuild_trip_pitch_outcome_memory(), public.rebuild_trip_product_outcome_memory() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rebuild_trip_pitch_outcome_memory(), public.rebuild_trip_product_outcome_memory() TO service_role;