# work log (flaky render test)

- `test_render_pages` fails about 1 in 9 on CI, 0 in 200 on my machine
- run set: 45 CI runs, 5 red. all red runs are on the small runner pool, big pool is 0 of 21
- C1 font fetch race -> out. fonts are vendored
- C2 golden drift -> out. golden files unchanged since March, and the diff is a missing page, not pixels
- C3 worker starvation -> strong. renderer spawns 4 workers, small runner has 2 cores. page N is skipped when a worker misses the 5s deadline, and the join treats a skipped page as done
- repro: `taskset -c 0,1` + 4 workers gives 11 red in 100. with 2 workers 0 in 100
- so the product has the same hole: a slow machine can emit a PDF with a page missing and exit 0. not only a test problem
- S1 cap workers to the core count. S2 raise the deadline to 30s. S3 make the join fail loudly on a skipped page
- S1+S3 is the pair I want. S2 only hides it
- S3 breaks the preview path, which relies on partial output. needs a flag or a carve-out
- TODO: confirm in ci/summary.txt that every red run is small pool
- TODO: look at src/render.py and confirm where the skipped page is treated as done
