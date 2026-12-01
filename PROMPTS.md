# Prompt & Fix Log

| Date | What the AI did wrong | How I noticed | What I changed |
| :--- | :--- | :--- | :--- |
| 1/Dec 2026     |      Test suite used a 2-second hold TTL, which doesn't work with real database latency (~250ms per request, serialized by the row lock). Holds expired mid-test.                 |   Several tests failed with 410 and zero counts while server logs showed healthy holds. Test 1 returned 45 instead of 10.            |      Changed tests to use a 120s TTL and force expiry with direct SQL in the expiry tests. Locking logic untouched.          |
