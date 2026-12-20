# reporting

## Summary cache (T-REP-05)

`GET /v1/families/:id/reports/summary` is served from an in-process LRU (max 500 entries, TTL 60 s) keyed
`familyId:userId:month`. Ledger transaction events and `families.MemberRemoved.v1` clear the family's entries.
The cache is per process: with several instances a value can be up to 60 seconds old on another instance.
This is accepted. The route sets `X-Cache: hit|miss` for tests.
