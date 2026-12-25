import time

LEASE_SEC = 30


def grab(db, worker):
    now = time.time()
    row = db.one(
        "select * from outbox where sent_at is null and leased_until < ? order by id limit 1",
        now,
    )
    if row is None:
        return None
    db.run(
        "update outbox set leased_until = ?, worker = ? where id = ?",
        now + LEASE_SEC,
        worker,
        row["id"],
    )
    return row


def work(db, worker, provider):
    row = grab(db, worker)
    if row is None:
        return
    provider.send(to=row["mail"], body=row["body"])
    db.run("update outbox set sent_at = ? where id = ?", time.time(), row["id"])
