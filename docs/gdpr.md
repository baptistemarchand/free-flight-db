# Data protection notes

Internal record behind the public [privacy page](../src/routes/privacy/+page.svelte). Keep both in sync.

## Record of processing (GDPR article 30)

|            |                                                                                                |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Controller | Baptiste Marchand, privacy@free-flight-db.org                                                  |
| Purposes   | Publish an open dataset of paragliding flights; run the site securely                          |
| People     | Pilots, sometimes passengers; visitors                                                         |
| Data       | GPS track with times, glider and instrument model, pilot name on request; visitors' IP address |
| Recipients | The public, Cloudflare (processor), OpenStreetMap Foundation (map tiles)                       |
| Transfers  | Cloudflare: EU-U.S. Data Privacy Framework and standard contractual clauses                    |
| Retention  | Until removal is asked for; D1 backups (Time Travel) 30 days more                              |
| Security   | See "Measures"                                                                                 |

## Legal basis

- **Names: consent.** Off by default, an unticked box on the upload page, `?named=1` in the API.
- **Tracks: legitimate interest.**
  - Interest: an open dataset for research and for the sport.
  - Necessity: the track and its times are the dataset. Names, serial numbers and comments aren't needed, so they are removed.
  - Balance: a track can reveal a home landing field or habits (the browse page can list the flights that take off or land near a point, or pass through a 1 km square), and can be matched with flights published elsewhere under a name. What weighs the other way: pilots provide the files themselves, removal is unconditional, names are off by default.
- A stored "anonymous" flight is **pseudonymous**, not anonymous in the GDPR sense. It stays personal data: never write otherwise on the site.

## Measures

- `anonymizeIgc` runs in the browser, then again on the server.
- Upload and processing times are cut to the day on flight rows that leave the server (`coarsenTimes`). The exception is `/history`, a log of uploads and reports with their exact time: it can show which flights were uploaded together, so which anonymous flights likely share a pilot.
- Flight pages that show a name are `noindex`.
- No cookies, analytics, accounts or IP addresses in our tables.

## Removal requests

Pilots email privacy@free-flight-db.org with the links of their flights. Answer within one month. A flight can be in six places: its D1 row, its `history` rows (`DELETE FROM history WHERE json_extract(data, '$.flight_id') = ?`), its 1 km squares in `flight_cells` (`npm run backfill:cells -- --forget <id>`, before the file goes, since it reads it), its file in R2, the zips online, `.dump/`.

## Data breach

Tell the CNIL within 72 hours unless a risk to people is unlikely, and tell the people concerned if the risk is high. Write down every breach, even the ones not reported.
