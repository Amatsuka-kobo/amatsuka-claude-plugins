# Work log: duplicate confirmation mails (museum tickets)

- Report: some visitors get 2 confirmation mails for 1 booking. 7 of 412 bookings on 05-18.
- R1 (user double-clicks "book") -> out. 7 bookings each have 1 row in bookings, no dup booking id.
- R2 (mail provider retries) -> out. Provider shows 2 distinct message ids, both requested by us.
- R3 (two workers grab the same outbox row) -> likely. Lease = 30s, no renew.
- Slow sends: provider took >30s in the 14:00 window. Lease expires, w2 re-grabs, both send.
- Repro w/ fake provider sleeping 40s: 2 sends, 20/20. Sleeping 10s: 1 send, 20/20.
- F1: lease 30s -> 120s. 10 min. Narrows the window only.
- F2: idempotency key = booking id, provider drops the 2nd. half day. Provider docs say key kept 24h.
- F3: mark "sending" before the call, never re-grab. Loses mail if the worker dies mid-send. no.
- Leaning F1+F2.

## Left
- check logs/send.csv: are all 7 dups from slow sends?
- check src/outbox.py: is the late worker's result handled anywhere?
