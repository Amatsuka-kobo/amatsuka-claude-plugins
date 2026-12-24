# work log (settlement mismatch)

- symptom: daily total in the DB is lower than the kiosk receipt total. 7 days checked, diff 150-600 yen/day, never higher
- replay harness: `replay` = feed the gate log of one day through settle.py offline. baseline replay reproduces the 04-12 gap exactly (-450)
- H1 rounding -> dead. all fees are multiples of 50
- H2 timezone at day cutover -> dead. cutover rows are 0 in 04-12
- H3 orphan exits: exit rows whose entry is missing. 3 in 04-12. settle.py drops them silently (see `continue` in settle())
- H4 grace window: exits within 120s of payment are re-billed? -> not a cause, but noisy
- control day 04-09 has 0 orphans and gap 0. so H3 explains both
- why orphans exist: gate B reboots at 03:00, entries between reboot and first heartbeat are not flushed. seen on B only, A is clean
- P1 = keep orphan exits and bill from the kiosk receipt. P2 = make gate B flush before reboot (vendor firmware, 3 weeks). P1 is ours, 1 day
- P1 caveat: 2 of the orphans in past 7 days have no receipt either (kiosk offline) -> cannot be billed, need a manual bucket
- TODO: count orphans per gate in logs/gate-0412.log and check that their fees add up to 450
- TODO: check settle.py for any other silent drop
