# PostPin for Baselight. PostPin Desktop installs this script into Baselight's scripts folder
# and rewrites it when it changes; don't edit it there.
#
# Baselight starts its scripts with FLAPI_PORT pointing at the FLAPI server inside the running
# application, the only one that knows the open scene (the flapid daemon on port 1984 only reaches
# the database). This script tells PostPin Desktop that port; PostPin then connects to it itself
# with the user's FLAPI token, like any other FLAPI client.

import json
import os
import platform
import sys
import time

VERSION = 1


def _state_file():
    home = os.path.expanduser("~")
    if platform.system() == "Darwin":
        folder = os.path.join(home, "Library", "Preferences", "FilmLight")
    else:
        folder = os.path.join(home, ".filmlight")
    return folder, os.path.join(folder, "postpin.json")


def _announce():
    port = os.environ.get("FLAPI_PORT")
    if not port:
        sys.stderr.write("PostPin: no FLAPI_PORT, Baselight didn't start this script\n")
        return
    folder, path = _state_file()
    os.makedirs(folder, exist_ok=True)
    state = {
        "version": VERSION,
        "port": int(port),
        # the plugin host runs as long as the application, PostPin checks it's still there
        "pid": os.getpid(),
        "parentPid": os.getppid(),
        "startedAt": time.time(),
    }
    tmp = path + ".tmp"
    with open(tmp, "w") as fp:
        json.dump(state, fp)
    os.replace(tmp, path)
    sys.stderr.write(f"PostPin: FLAPI port {port} announced in {path}\n")


try:
    _announce()
except Exception as ex:
    sys.stderr.write(f"PostPin: {ex}\n")
