"""Download the raw Quick, Draw! shape files used by segment_shapes.py.

Fetches https://storage.googleapis.com/quickdraw_dataset/full/raw/<shape>.ndjson
into tools/datasets/quickdraw/full_raw_<shape>.ndjson (about 1.9 GB for all eight
shapes). Existing files are skipped unless --force is given. Standard library only.

Quick, Draw! data by Google is licensed CC BY 4.0:
https://github.com/googlecreativelab/quickdraw-dataset

Usage:
  python3 tools/scripts/download_quickdraw.py                 # all shapes
  python3 tools/scripts/download_quickdraw.py --shapes circle line
"""

from __future__ import annotations

import argparse
import shutil
import sys
import urllib.parse
import urllib.request
from pathlib import Path

SHAPES = ["circle", "hexagon", "line", "octagon", "square", "squiggle", "triangle", "zigzag"]
BASE_URL = "https://storage.googleapis.com/quickdraw_dataset/full/raw/"
DEFAULT_OUT = Path(__file__).resolve().parent.parent / "datasets" / "quickdraw"


def remote_size(url: str) -> int:
    with urllib.request.urlopen(urllib.request.Request(url, method="HEAD")) as response:
        return int(response.headers["Content-Length"])


def download(url: str, dest: Path, attempts: int = 5) -> None:
    """Download to <dest>.part, resuming with HTTP Range requests if the connection drops.

    The file is only renamed to <dest> once its size matches the server's Content-Length,
    so a truncated download is never mistaken for a finished one.
    """
    total = remote_size(url)
    tmp = dest.with_name(dest.name + ".part")
    for _ in range(attempts):
        done = tmp.stat().st_size if tmp.exists() else 0
        if done >= total:
            break
        request = urllib.request.Request(url, headers={"Range": f"bytes={done}-"} if done else {})
        try:
            with urllib.request.urlopen(request) as response, tmp.open("ab" if done else "wb") as fh:
                if done and response.status != 206:  # server ignored the range: start over
                    fh.truncate(0)
                    done = 0
                while chunk := response.read(1 << 20):
                    fh.write(chunk)
                    done += len(chunk)
                    print(f"\r  {done / 1e6:7.1f} / {total / 1e6:.1f} MB", end="", flush=True)
        except OSError as e:
            print(f"\n  connection error ({e}), resuming")
    print()
    size = tmp.stat().st_size if tmp.exists() else 0
    if size != total:
        raise OSError(f"incomplete download: {size} of {total} bytes (partial file kept, rerun to resume)")
    tmp.replace(dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--shapes", nargs="+", default=SHAPES, help=f"default: {' '.join(SHAPES)}")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--force", action="store_true", help="re-download files that already exist")
    args = parser.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)
    print(f"free disk space: {shutil.disk_usage(args.out).free / 1e9:.1f} GB (all shapes need about 1.9 GB)")
    failed = []
    for shape in args.shapes:
        dest = args.out / f"full_raw_{shape}.ndjson"
        if dest.exists() and not args.force:
            print(f"{shape}: already downloaded, skipping ({dest.name})")
            continue
        print(f"{shape}: downloading")
        try:
            download(BASE_URL + urllib.parse.quote(shape) + ".ndjson", dest)
        except Exception as e:  # keep going with the other shapes
            print(f"{shape}: FAILED ({e})")
            failed.append(shape)
    if failed:
        sys.exit(f"failed: {' '.join(failed)}")


if __name__ == "__main__":
    main()
