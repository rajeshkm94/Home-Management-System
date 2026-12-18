/**
 * India festivals/holidays seed list. Fixed-date items recur yearly. Lunar/lunisolar festivals move every year, so they are
 * listed per year (2026-2027) and flagged approximate: moon-sighting based dates (Eid, Muharram) can differ by a day.
 * Extend the list by adding rows; seeding is idempotent on `key`.
 */
export interface Festival { key: string; title: string; date: string; kind: 'festival' | 'holiday'; yearly: boolean }

const fixed = (key: string, title: string, mmdd: string, kind: 'festival' | 'holiday' = 'holiday'): Festival =>
  ({ key: `fixed-${key}`, title, date: `2026-${mmdd}`, kind, yearly: true });
const dated = (key: string, title: string, date: string): Festival =>
  ({ key: `${key}-${date.slice(0, 4)}`, title, date, kind: 'festival', yearly: false });

export const FESTIVALS: Festival[] = [
  fixed('new-year', "New Year's Day", '01-01', 'festival'),
  fixed('makar-sankranti', 'Makar Sankranti / Pongal', '01-14', 'festival'),
  fixed('republic-day', 'Republic Day', '01-26'),
  fixed('ambedkar-jayanti', 'Ambedkar Jayanti', '04-14'),
  fixed('labour-day', 'Labour Day', '05-01'),
  fixed('independence-day', 'Independence Day', '08-15'),
  fixed('gandhi-jayanti', 'Gandhi Jayanti', '10-02'),
  fixed('christmas', 'Christmas', '12-25', 'festival'),
  // 2026
  dated('maha-shivratri', 'Maha Shivratri', '2026-02-15'),
  dated('holi', 'Holi', '2026-03-04'),
  dated('eid-ul-fitr', 'Eid ul-Fitr (approx.)', '2026-03-21'),
  dated('ram-navami', 'Ram Navami', '2026-03-26'),
  dated('good-friday', 'Good Friday', '2026-04-03'),
  dated('eid-ul-adha', 'Eid ul-Adha / Bakrid (approx.)', '2026-05-27'),
  dated('muharram', 'Muharram (approx.)', '2026-06-26'),
  dated('onam', 'Onam', '2026-08-26'),
  dated('raksha-bandhan', 'Raksha Bandhan', '2026-08-28'),
  dated('janmashtami', 'Janmashtami', '2026-09-04'),
  dated('ganesh-chaturthi', 'Ganesh Chaturthi', '2026-09-14'),
  dated('dussehra', 'Dussehra', '2026-10-20'),
  dated('diwali', 'Diwali', '2026-11-08'),
  dated('guru-nanak-jayanti', 'Guru Nanak Jayanti', '2026-11-24'),
  // 2027
  dated('maha-shivratri', 'Maha Shivratri', '2027-03-06'),
  dated('holi', 'Holi', '2027-03-22'),
  dated('eid-ul-fitr', 'Eid ul-Fitr (approx.)', '2027-03-10'),
  dated('good-friday', 'Good Friday', '2027-03-26'),
  dated('ram-navami', 'Ram Navami', '2027-04-15'),
  dated('raksha-bandhan', 'Raksha Bandhan', '2027-08-17'),
  dated('janmashtami', 'Janmashtami', '2027-08-25'),
  dated('ganesh-chaturthi', 'Ganesh Chaturthi', '2027-09-04'),
  dated('dussehra', 'Dussehra', '2027-10-09'),
  dated('diwali', 'Diwali', '2027-10-29'),
];
