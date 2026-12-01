# Prompt & Fix Log

| Date | What the AI did wrong | How I noticed | What I changed |
| :--- | :--- | :--- | :--- |
| 1/Dec 2026  
1/Dec 2026|      Test suite used a 2-second hold TTL, which doesn't work with real database latency (~250ms per request, serialized by the row lock). Holds expired mid-test.       
Vite replaced process.env.BASE_URL with "/" at build time, so the tests were silently skipped.|   Several tests failed with 410 and zero counts while server logs showed healthy holds. Test 1 returned 45 instead of 10.            
The output showed [skipped] instead of passing tests.|      Changed tests to use a 120s TTL and force expiry with direct SQL in the expiry tests. Locking logic untouched.         
Read the env var dynamically at runtime and renamed it to API_BASE_URL.|
