# Data protection notes

Internal record behind the public [privacy page](../src/routes/privacy/+page.svelte). Keep both in sync.

## Record of processing (GDPR article 30)

|            |                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Controller | Baptiste Marchand, privacy@free-flight-db.org                                                                                                                      |
| Purposes   | Publish an open dataset of paragliding flights; let pilots manage the flights they upload (optional accounts); run the site securely                               |
| People     | Pilots, sometimes passengers; account holders; visitors                                                                                                            |
| Data       | GPS track with times, glider and instrument model, pilot name on request; accounts (email address, password hash, the flights each uploaded); visitors' IP address |
| Recipients | The public, Cloudflare (processor: hosting, sending emails), OpenStreetMap Foundation (map tiles)                                                                  |
| Transfers  | Cloudflare: EU-U.S. Data Privacy Framework and standard contractual clauses                                                                                        |
| Retention  | Flights until removal; accounts until deleted, sign-ins 1 year; D1 backups (Time Travel) 30 days more                                                              |
| Security   | See "Measures"                                                                                                                                                     |

## Legal basis

- **Names: consent.** Off by default, an unticked box on the upload page, `?named=1` in the API.
- **Accounts: contract** (6.1.b). Optional, created and deleted by the pilot on `/account`.
- **Tracks: legitimate interest.**
  - Interest: an open dataset for research and for the sport.
  - Necessity: the track and its times are the dataset. Names, serial numbers and comments aren't needed, so they are removed.
  - Balance: a track can reveal a home landing field or habits (the browse page can list the flights that take off or land near a point, or pass through a 1 km square), and can be matched with flights published elsewhere under a name. What weighs the other way: pilots provide the files themselves, removal is unconditional, names are off by default.
- A stored "anonymous" flight is **pseudonymous**, not anonymous in the GDPR sense. It stays personal data: never write otherwise on the site.

## Measures

- `anonymizeIgc` runs in the browser, then again on the server.
- Upload and processing times are cut to the day on flight rows that leave the server (`coarsenTimes`). The exception is `/history`, a log of uploads and reports with their exact time: it can show which flights were uploaded together, so which anonymous flights likely share a pilot. It also logs deletions from accounts (`FLIGHT_DELETE` with a count, `ACCOUNT_DELETE`), with no flight or account id.
- Flight pages that show a name are `noindex`.
- No analytics. No IP address in clear: `rate_limits` holds SHA-256 hashes covering an IP and an email address, for windows of an hour at most, swept at the next attempt. Such a hash can be guessed back, so it is still personal data.
- Accounts hold an email address, a scrypt hash of the password, and SHA-256 hashes of session and email link tokens. No name.
- The email address links a person to their anonymous flights. It is shown only to its owner, on `/account`.
- `flights.user_id` (who uploaded a flight) reaches only its owner's pages: never the API, the zips or other visitors.
- One cookie, the session, set at sign-in. Strictly necessary, so no consent banner.

## Removal requests

Pilots email privacy@free-flight-db.org with the links of their flights. Answer within one month. A flight can be in six places: its D1 row, its `history` rows (`DELETE FROM history WHERE json_extract(data, '$.flight_id') = ?`), its 1 km squares in `flight_cells` (`npm run backfill:cells -- --forget <id>`, before the file goes, since it reads it), its file in R2, the zips online, `.dump/`.

Flights uploaded while signed in can be deleted by their owner on `/account`. The D1 row, the `history` rows, the `flight_cells` squares and the R2 file go at once (`deleteUserFlights`). The zips online keep them until the next rebuild, as the privacy page says, and `.dump/` keeps its cached copy.

## Data breach

Tell the CNIL within 72 hours unless a risk to people is unlikely, and tell the people concerned if the risk is high. Write down every breach, even the ones not reported.
