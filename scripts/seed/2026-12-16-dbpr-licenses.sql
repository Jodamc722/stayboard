-- SEED: BUILDING LICENSES FROM THE DBPR REVIEW (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere
-- in Lighthouse that's easily accessible."). Source: Reese's DBPR license review of 2026-12-16 (Rustic, Eden, 17 West, Pelican,
-- 906, Hendricks, plus Stay's collective DWE1621389). NOT A MIGRATION, AND NOT RUN BY ANYTHING: Jon (or someone he asks)
-- runs it by hand in the Supabase SQL editor, AFTER migration 243_building_licenses_dbpr.sql.
--
-- Every status is "as of" the newest document found, and NONE was checked on DBPR (myfloridalicense.com could not be
-- reached from the review): status_source says so on every row. The page works the badge out from expires_on and today.
-- Upserts on the license number (the partial unique index from migration 243), so running it twice changes nothing.
-- NEW rows start with reminders OFF (reminders_on = false) until Jon turns them on; the page shows what each would send.
-- Eden's row already exists (entered 12-10, Jon OK): its reminder switch, reminder stamps and Drive link are kept.
-- No responsible person is set: the review found nobody clearly owns DBPR renewals (open question 9). Fill it on the page.
begin;

insert into public.building_licenses as bl (
  building, license_type, issuer, license_number, licensee, address, market, units_covered, licensed_units, count_by, scope_address,
  issued_on, expires_on, last_inspection_on, last_inspection_type, last_inspection_result, open_violations, correction_due,
  followup_inspection_on, balcony_cert_due, status_as_of, status_source, force_unverified, notes, reminders_on, remind_days, active, updated_by
) values
-- Rustic: only a 30-day temporary license (printed 5/1/2026) after the opening / change-of-ownership inspection.
('Rustic', 'Transient Apartment', 'FL DBPR Division of Hotels & Restaurants', 'TAP1621796', '50 SE 12TH STREET PARTNERS, LLC',
 '50 SE 12th Street, Fort Lauderdale FL 33316', null, 24, null, 'building', null,
 null, null, '2026-05-01', 'opening / change of ownership', 'Verification checklist only; no violations shown (#1645738-1)', null, null,
 null, null, '2026-05-01', 'From documents, not verified on DBPR (newest: 30-day temporary license printed 5/1/2026)', true,
 'Probably expired or never renewed: no annual certificate and no 12/1/2026 renewal found; transient-apartment licenses run on a 12/1 cycle, so the annual expiration is unknown. The prior license (exp 12/1/2025) was in the name 50 SE 12TH STREET, LLC. Guesty owner "TER 50 SE 12th" is probably stale after the October 2025 sale. Guesty and Lighthouse call it 50 Davie Blvd (same building). Sources: Gmail "Rustic temporary license", "Fwd: Verification Check List" (2026-05-01), "Re: Transition: Stay Hospitality//50 SE 12 St Partners LLC" (Oct 2025).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- Eden: current. The row exists; this fills the new columns.
('Eden', 'Motel', 'FL DBPR Division of Hotels & Restaurants', 'MOT1620743', '3020 SEVILLE ST LLC (d/b/a EDEN)',
 '3020-3024 Seville St, Fort Lauderdale FL 33304', null, 24, null, 'building', null,
 '2026-10-12', '2027-12-01', '2026-12-10', 'routine', 'Met inspection standards, no violations (routine lodging, #1247500-1)', null, null,
 null, '2029-03-04', '2026-12-10', 'From documents, not verified on DBPR (newest: 12/10/2026 inspection report)', false,
 'Guesty has 25 active Eden listings; the license covers 24 units (open question: which listing is the 25th). Balcony certification dated 3/4/2026; the re-cert date is 3 years on (DBPR rule for 3+ stories), not read from a document. Guesty propertyLicenseNumber approved for filling 12/10. Sources: Gmail "Eden License" (2026-12-09, PDF "2026-10-12 DBPR Motel License MOT1620743 exp 12-01-2027 - Eden.pdf"), "Fwd: Eden Lodging Inspection Report" (2026-12-10).',
 true, 60, true, 'seed:dbpr-review-2026-12-16'),

-- 17 West: expired 10/1/2026, held by Sonder USA Inc (neither us nor the owner). Administrative Complaint recommended 12/8.
('17WEST', 'Hotel', 'FL DBPR Division of Hotels & Restaurants', 'HOT2329460', 'SONDER USA INC (business name 17 WEST)',
 '1220 17th Street, Miami Beach FL 33139', null, 26, null, 'building', null,
 '2025-10-03', '2026-10-01', '2026-12-08', 'routine', 'Follow-up required; Administrative Complaint recommended (#1190691-1)',
 '38-17-2 operating on an expired license (high priority; Administrative Complaint recommended). 38-03-4 current license not displayed (repeat). 04-01-4 fire-alarm panel trouble light on and beeping by the elevators (repeat; reported to the fire authority).',
 null, null, '2027-02-17', '2026-12-08', 'From documents, not verified on DBPR (newest: 12/8/2026 inspection report)', false,
 'The licensee is Sonder USA Inc, not us and not the owner (Rock Soffer); licenses cannot be transferred, so if Sonder is out a new license (change of ownership/operator) is needed. Guesty shows HOT2329460 on all 26 listings. A fine mentioned in Karla''s 12/8 email is unconfirmed; no follow-up found after Ryan''s "I''m on this". Balcony certification 2/17/2024; the 12/8 report shows 2/17/2027 as next. Sources: Gmail "Fwd: Lodging inspection" (2026-12-08, report 13795177_2), "Fwd: Fw: Lodging inspection report" (2026-01-22), "License Information Needed for 17 West Listing" (2025-12-26).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- Pelican 3204: expired 12/1/2026. Counted against the Guesty listings at 3204 (units 6, 7, 9, 10).
('Pelican', 'Transient Apartment', 'FL DBPR Division of Hotels & Restaurants', 'TAP1621952', '3204-3208 NE 9TH ST LLC',
 '3204 NE 9th St, Pompano Beach FL 33062', null, 5, null, 'address', '3204',
 null, '2026-12-01', '2026-03-31', 'routine', 'Met inspection standards; 34-03-1 Miya''s Law proof corrected on site; backflow preventer cited',
 '19-08-4 no backflow preventer on the hose bibb (cited 3/31/2026; still not fixed at the 12/16/2026 complaint inspection of 3208).',
 null, null, null, '2026-06-10', 'From documents, not verified on DBPR (newest: DBPR screenshot dated 6/10/2026)', false,
 'No renewal found; Jon asked Ryan 12/16. Guesty owner is TIBA FL I, LLC, not the licensee (the inspector wrote "Verified ownership" 12/16; unverified). Guesty puts 4 units at 3204 against 5 licensed. Sources: Gmail "Pelican DBPR license" and "Pelican DBPR license renewal" (2026-12-16, PDF Pelican-DBPR-license-TAP1621952), "Pelican inspection" (2026-03-31).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- Pelican 3208: expired 12/1/2026; complaint inspection today, correct by 2/15/2027.
('Pelican', 'Transient Apartment', 'FL DBPR Division of Hotels & Restaurants', 'TAP1621953', '3204-3208 NE 9TH ST LLC',
 '3208 NE 9th St, Pompano Beach FL 33062', null, 5, null, 'address', '3208',
 null, '2026-12-01', '2026-12-16', 'complaint', 'Follow-up inspection required; warnings issued (#1195208-1, complaint #2026085940)',
 '19-08-4 no backflow preventer on the hose bibb next to room 6 (high priority, repeat, first cited 3/31/2026). 38-17-2 license expired (high priority).',
 '2027-02-15', '2027-02-15', null, '2026-12-16', 'From documents, not verified on DBPR (newest: 12/16/2026 complaint inspection report)', false,
 'Install the backflow preventer at both 3204 and 3208 and photograph it before the re-inspection. Guesty puts 6 units at 3208 against 5 licensed (units 5 and 8 have no unit number in their Guesty address). Sources: Gmail "Fwd: Complaint Inspection 3204 - 3208 9th St." (2026-12-16, report 13993328_5), "Pelican inspection" (2026-03-31).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- 906: TAP1621934 current through 12/1/2027.
('906', 'Transient Apartment', 'FL DBPR Division of Hotels & Restaurants', 'TAP1621934', 'EDWARD & SONS DEVELOPMENT LLC',
 '906 N Riverside Drive, Pompano Beach FL 33062', null, 9, null, 'building', null,
 '2026-10-30', '2027-12-01', null, null, null, null, null,
 null, null, '2026-10-30', 'From documents, not verified on DBPR (newest: certificate emailed 10/30/2026)', false,
 'Renewed; the new certificate was posted on site. No DBPR inspection on record in Gmail or Lighthouse. Account holder Eva Musheyev; Guesty owner Alex Musheyev. Sources: Gmail "License" (Asi Sade, 2026-10-30, license9049173).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- 906: DWE1627076 probably lapsed 12/1/2025; its unit list leaves out unit 7.
('906', 'Vacation Rental - Dwelling (renewal form: Resort Dwelling)', 'FL DBPR Division of Hotels & Restaurants', 'DWE1627076', 'EDWARD & SONS DEVELOPMENT LLC',
 '906 N Riverside Drive, Pompano Beach FL 33062', null, 8, '1,2,3,4,5,6,8,9', 'building', null,
 null, '2025-12-01', null, null, null, null, null,
 null, null, '2025-10-03', 'From documents, not verified on DBPR (newest: renewal summary of 10/3/2025)', false,
 'Probably lapsed: online renewal opened 10/3/2025 (application 502150, $180 due) but the only receipt found is $155 for TAP1621934. The unit list leaves out unit 7, which we operate. Ask the owner whether it is still needed (TAP1621934 covers all 8 of our units). Sources: Gmail "license renewal docs" (2025-10-03), "Fwd: DIVISION OF HOTELS AND RESTAURANTS LICENSE DWE1627076" (2024-12-12).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- Hendricks: expiration 12/1/2026, no renewal found.
('Hendricks', 'Transient Apartment', 'FL DBPR Division of Hotels & Restaurants', 'TAP1621840', 'WONDERLAND REALTY CORP',
 '37 Hendricks Isle, Fort Lauderdale FL 33301', null, 6, null, 'building', null,
 null, '2026-12-01', '2026-03-26', 'routine', 'Met inspection standards, no violations (#1638250-1)', null, null,
 null, null, '2026-03-26', 'From documents, not verified on DBPR (newest: 3/26/2026 inspection report)', false,
 'Probably expired: no 2026 renewal found. Ryan paid the 2024 renewal on the company card (June 2024); who pays now is not documented. Guesty owner Len Ungaro; the link to Wonderland Realty Corp is presumed. Sources: Gmail "Fwd: Wonderland Realty Lodging Inspection Report" (2026-03-28, report 10953682_1), "Fwd: Online Payment Summary - Ref Id: I13279075" (2024-06-13).',
 false, 60, true, 'seed:dbpr-review-2026-12-16'),

-- Stay's collective license: marked Unverified. Counted against the active Guesty listings that show this number.
('Stay collective', 'Vacation Rental - Dwelling (collective)', 'FL DBPR Division of Hotels & Restaurants', 'DWE1621389', 'ER Properties LLC / Stay Hospitality',
 '3208 NE 9th St, Pompano Beach FL 33062', 'Broward', 12, null, 'guesty_number', null,
 null, '2026-12-01', null, null, null, null, null,
 null, null, null, 'From documents, not verified on DBPR', true,
 'The only Stay-held license found. Not tied to any of the six buildings; listed at 3208 NE 9th St (Pelican), which is unexplained. Which units it covers today, and whether it was renewed by 12/1/2026, are open questions.',
 false, 60, true, 'seed:dbpr-review-2026-12-16')

on conflict (upper(license_number)) where active and license_number is not null do update set
  building = excluded.building, license_type = excluded.license_type, issuer = excluded.issuer, licensee = excluded.licensee,
  address = excluded.address, market = excluded.market, units_covered = excluded.units_covered, licensed_units = excluded.licensed_units,
  count_by = excluded.count_by, scope_address = excluded.scope_address, issued_on = excluded.issued_on, expires_on = excluded.expires_on,
  last_inspection_on = excluded.last_inspection_on, last_inspection_type = excluded.last_inspection_type,
  last_inspection_result = excluded.last_inspection_result, open_violations = excluded.open_violations, correction_due = excluded.correction_due,
  followup_inspection_on = excluded.followup_inspection_on, balcony_cert_due = excluded.balcony_cert_due, status_as_of = excluded.status_as_of,
  status_source = excluded.status_source, force_unverified = excluded.force_unverified, notes = excluded.notes,
  source_link = coalesce(bl.source_link, excluded.source_link),
  -- reminders_on, remind_days, reminded_at, reminded_for and nagged_at are left as they are on an existing row (Eden).
  updated_by = excluded.updated_by, updated_at = now();

commit;

-- Check: select building, license_number, expires_on, force_unverified, reminders_on from public.building_licenses where active order by building;
