"""Compare the pinned demo inputs in a disposable emulator. Never persist the reference vectors."""

import os
import re
import secrets
import subprocess
import sys

from android_replay import OUT
from android_replay import main as stage

APP = "studio.efface.facepass"


def adb(command, **options):
    return (
        subprocess.run(
            ["adb", "shell", "-T", command],
            timeout=30,
            capture_output=True,
            check=True,
            **options,
        )
        .stdout.decode()
        .strip()
    )


def main():
    serial = os.environ.get("ANDROID_SERIAL", "")
    if (
        not re.fullmatch(r"emulator-\d+", serial)
        or adb("getprop ro.kernel.qemu") != "1"
    ):
        raise ValueError(
            "Set ANDROID_SERIAL to a dedicated emulator with the pilot debug and test APKs"
        )
    stage()
    read, write = os.pipe()
    with os.fdopen(read, "rb") as pipe:
        try:
            subprocess.run(
                [sys.argv[1], str(OUT), str(write)],
                pass_fds=(write,),
                check=True,
                timeout=60,
            )
        finally:
            os.close(write)
        lines = pipe.read(4000)
    if len(lines.splitlines()) != 5:
        raise ValueError("Invalid public fixture set")
    name = "pair-" + secrets.token_hex(8)
    path = "cache/" + name
    adb(f"run-as {APP} mkfifo -m 600 {path}")
    try:
        command = (
            f"am instrument -w -r -e pair {name} -e class {APP}.TrialInteropTest "
            f"{APP}.test/androidx.test.runner.AndroidJUnitRunner"
        )
        with subprocess.Popen(
            ["adb", "shell", "-T", command], stdout=subprocess.PIPE
        ) as runner:
            try:
                adb(f"run-as {APP} sh -c 'test -p {path} && cat > {path}'", input=lines)
                output = runner.communicate(timeout=40)[0].decode()
            finally:
                if runner.poll() is None:
                    runner.kill()
        for line in output.splitlines():
            if line.startswith(
                ("EVIDENCE PAIR ", "OK (", "INSTRUMENTATION_STATUS: stack=")
            ):
                print(line[:180])
        if "OK (1 test)" not in output or "EVIDENCE PAIR " not in output:
            raise RuntimeError("Paired verification failed")
    finally:
        adb(f"run-as {APP} sh -c 'test -p {path} && rm {path}'")


if __name__ == "__main__":
    main()
