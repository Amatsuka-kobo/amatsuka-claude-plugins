import concurrent.futures as cf

WORKERS = 4
DEADLINE = 5


def render(score, draw_page):
    pages = {}
    with cf.ThreadPoolExecutor(WORKERS) as pool:
        jobs = {pool.submit(draw_page, score, n): n for n in range(score.page_count)}
        done, late = cf.wait(jobs, timeout=DEADLINE)
        for job in done:
            pages[jobs[job]] = job.result()
        for job in late:
            job.cancel()
    return [pages[n] for n in sorted(pages)]


def preview(score, draw_page):
    return render(score, draw_page)[:3]


def export(score, draw_page, path):
    pages = render(score, draw_page)
    with open(path, "wb") as f:
        for page in pages:
            f.write(page)
    return 0
