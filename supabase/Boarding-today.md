# Boarding booked today

The homepage reads the last complete aggregate from `hq_boarding_today_snapshot()` while it checks HQ membership. The database independently requires active staff membership. The widget waits for approval before displaying the result. It never stores a copy in browser storage.

The browser also calls `hq-boarding-today` with an empty JSON object. This requires a live membership check through `hq-workspace-access`, including on cache hits. Keep JWT verification enabled. Staff cannot choose the date, location, API host or credentials. The widget only reads from Gingr.

## Counting

Each distinct reservation ID for cat boarding (7), standard dog boarding (20) or luxury dog boarding (22) counts once if created today in America/New_York. Cancelled and unaccepted waitlisted reservations are excluded. Customer and staff bookings both count. The response contains only the business day, count, arrival cutoff and refresh timestamp. The function does not look up booking creators.

- The ordinary server-side `GINGR_API_KEY` requests adjacent date ranges from [Gingr reservations](https://support.gingrapp.com/hc/en-us/articles/25722122517517-Gingr-API-Functions-Reference). By default 13 calls cover 365 calendar days of arrivals including today. The widget shows the count beside “Boarding reservations made today” and includes the arrival range in its accessible label. The number changes from blue at 0 to red at 25 and stays red for higher counts. Change `GINGR_BOARDING_DAYS` to 1–390 to adjust the tradeoff between coverage and request volume.
- With separate organization access, `GINGR_ORGANIZATION_API_KEY` selects the paginated [Gingr V1 bookings](https://docs.gingr.io/documentation?type=redoc) reader. It filters by creation date, independent of stay dates. Verify this separately with Gingr before enabling it. Failed or inconsistent pagination does not fall back to a partial count.
- The organization reader has synthetic test coverage only. Before enabling it, compare against known real bookings, including a stay beyond the standard date range.

## Operations

Run `node --test tests/boarding-today.test.mjs tests/home-boarding.test.cjs` with Node 24. Install `boarding-today-setup.sql` in the HQ project with pg_cron and pg_net enabled, deploy the edge function, then publish the homepage. The first authorized request starts a full scan and supplies the project's public anon key for scheduled requests. The Gingr and service keys stay in the edge runtime.

- A private singleton holds the last complete aggregate. Only the service role can claim a two-minute refresh lease or write the result. Visible dashboards read the staff-only snapshot every minute from 6 a.m. through 7:59 p.m. Eastern and every five minutes overnight. They keep the full live access and fallback refresh check on its five-minute interval. Hidden tabs stop polling.
- The `paws-hq-boarding-warm` job calls a short private function every minute. From 6 a.m. to 8 p.m. America/New_York daily it requests one shared scan per minute even if HQ is closed. Overnight it checks every third minute and requests a scan at Eastern midnight or after nine minutes without a new count. That normally gives 9–12 minutes between idle scans. A scan still in progress blocks the next start, and a failed scan leaves its lease in place for up to two minutes. Each scheduled call uses a single-use ticket valid for 90 seconds and receives no count.
- In a 30-day month without failures or overlap, this works out to roughly 27,000 scheduled function invocations and 350,000 requests to Gingr with the standard key. A visible dashboard adds about 24 function invocations per hour including its live access checks. Minute snapshot reads go directly to the database.
- Run `boarding-log-retention.sql` once as the refresh job owner in the same database. At minute 22 of each hour, `paws-hq-boarding-log-retention` removes only completed success and failure logs older than 168 hours from the boarding refresh and its own cleanup. The cleanup runs independently of the refresh. The current count and all other jobs stay outside its scope.
- Missing, expired and previous-day counts stay hidden. A failed scan does not replace a good total with zero or reset its 15-minute expiry. Access denial clears the display immediately. Without a usable snapshot, including just after midnight, a full scan can take about one minute. Other homepage features load independently.
