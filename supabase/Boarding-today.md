# Boarding booked today

The homepage reads one aggregate from `hq-boarding-today`. It requires the current HQ session and a positive membership check from `hq-workspace-access`, including on cache hits. Keep JWT verification enabled. The function takes an empty JSON object. Staff cannot choose the date, location, API host or credentials. No database migration or Gingr write is involved.

## Counting

Each distinct reservation ID for cat boarding (7), standard dog boarding (20) or luxury dog boarding (22) counts once if created today in America/New_York. Cancelled and unaccepted waitlisted reservations are excluded. Customer and staff bookings both count. The response contains only the business day, count, arrival cutoff and refresh timestamp. The function does not look up booking creators.

- The ordinary server-side `GINGR_API_KEY` requests adjacent date ranges from [Gingr reservations](https://support.gingrapp.com/hc/en-us/articles/25722122517517-Gingr-API-Functions-Reference). By default 13 calls cover 365 calendar days of arrivals including today. The widget shows the count beside “Boarding reservations made today” and includes the arrival range in its accessible label. The number changes from blue at 0 to red at 25 and stays red for higher counts. Change `GINGR_BOARDING_DAYS` to 1–390 to adjust the tradeoff between coverage and request volume.
- With separate organization access, `GINGR_ORGANIZATION_API_KEY` selects the paginated [Gingr V1 bookings](https://docs.gingr.io/documentation?type=redoc) reader. It filters by creation date, independent of stay dates. Verify this separately with Gingr before enabling it. Failed or inconsistent pagination does not fall back to a partial count.
- The organization reader has synthetic test coverage only. Before enabling it, compare against known real bookings, including a stay beyond the standard date range.

## Operations

Run `node --test tests/boarding-today.test.mjs tests/home-boarding.test.cjs` with Node 24. Deploy the edge function before the homepage. The app never depends on a successful widget request. A cold 365-day staff lookup took about one minute locally. Each warm server instance coalesces concurrent requests and caches only the aggregate for five minutes. The cache is not shared across cold starts or regions. Check provider volume before a wider rollout. An expired day or failed refresh clears the display.
