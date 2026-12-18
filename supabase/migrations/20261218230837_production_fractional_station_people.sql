alter table public.production_station_reports
 alter column people type numeric using people::numeric,
 add constraint production_station_reports_people_fraction_check
 check (people is null or (people > 0 and people < 'Infinity'::numeric and people = round(people,2)));
