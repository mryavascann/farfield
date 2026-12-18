# Read-only Horizon GET requests with a local cache, gzip and a request counter.
import gzip, json, os, time, hashlib, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.abspath(__file__))
OUTPUT = os.path.join(ROOT, "results")
CACHE = os.path.join(OUTPUT, "cache")
os.makedirs(CACHE, exist_ok=True)
COUNTER = os.path.join(OUTPUT, "request-count.json")
HZ = "https://horizon.stellar.org"
USDC_ISS = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"


def _count(host):
    try:
        d = json.load(open(COUNTER))
    except Exception:
        d = {}
    d[host] = d.get(host, 0) + 1
    json.dump(d, open(COUNTER, "w"))


def get(url, cache=True):
    h = hashlib.sha1(url.encode()).hexdigest()
    path = os.path.join(CACHE, h + ".json")
    if cache and os.path.exists(path):
        return json.load(open(path, encoding="utf-8"))
    for attempt in range(6):
        req = urllib.request.Request(url, headers={"Accept-Encoding": "gzip", "User-Agent": "readonly-research", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                b = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    b = gzip.decompress(b)
                host = url.split("/")[2]
                _count(host)
                d = json.loads(b)
                json.dump(d, open(path, "w", encoding="utf-8"))
                time.sleep(0.12)
                return d
        except urllib.error.HTTPError as e:
            _count(url.split("/")[2])
            if e.code == 404:
                return None
            if e.code in (429, 503, 504):
                time.sleep(3 * (attempt + 1))
                continue
            raise
        except Exception:
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("failed: " + url)


def recs(d):
    return d["_embedded"]["records"] if d else []


def pages(url, max_pages=10):
    """Follow Horizon pagination links up to the page limit."""
    out = []
    for _ in range(max_pages):
        d = get(url)
        r = recs(d)
        out += r
        if len(r) == 0 or not d["_links"].get("next"):
            break
        url = d["_links"]["next"]["href"]
        if len(r) < 200 and "limit=200" in url:
            break
    return out


def short(a):
    return a[:6] + "…" + a[-4:] if a and len(a) > 12 else a
