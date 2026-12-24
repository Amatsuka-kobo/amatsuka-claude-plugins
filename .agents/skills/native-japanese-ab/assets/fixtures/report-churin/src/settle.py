import re
import sys

ROW = re.compile(r"(\d\d):(\d\d) gate=(\w) ev=(\w+)(?: ticket=(\w+))?(?: fee=(\d+))?")


def settle(lines):
    entries = {}
    total = 0
    for line in lines:
        m = ROW.match(line)
        if not m:
            continue
        ev, ticket, fee = m.group(4), m.group(5), m.group(6)
        if ev == "entry":
            entries[ticket] = line
        elif ev == "exit":
            if ticket not in entries:
                continue
            total += int(fee)
            del entries[ticket]
    return total


if __name__ == "__main__":
    with open(sys.argv[1]) as f:
        print(settle(f))
