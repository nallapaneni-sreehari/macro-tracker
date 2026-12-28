"""Writes every Sprout + Milo source SVG into the repo, from one set of shapes.
Usage: python -I gen_svgs.py <repo root>"""
import sys, pathlib

root = pathlib.Path(sys.argv[1])
DEEP, MINT, LIME, INK, PALE = "#065F46", "#6EE7B7", "#A3E635", "#0B2A20", "#D1FAE5"

# Sprout mark, drawn in a 100-unit box (stem from y 46 to 78, leaves up to y 21).
def sprout(stem="#fff", left=MINT, right=LIME, sw=6):
    return (f'<path d="M50 78V46" stroke="{stem}" stroke-width="{sw}" stroke-linecap="round" fill="none"/>'
            f'<path d="M50 56C33 56 23 45 23 30C39 30 50 40 50 56Z" fill="{left}"/>'
            f'<path d="M50 48C50 32 60 21 77 21C77 37 67 48 50 48Z" fill="{right}"/>')

# Milo: the two sprout leaves on top of a round face, also in a 100-unit box.
TOP = ('<path d="M50 34V22" stroke="#065F46" stroke-width="4" stroke-linecap="round"/>'
       '<path d="M50 27C41 27 35 22 35 14C44 14 50 19 50 27Z" fill="#10B981"/>'
       '<path d="M50 24C50 16 55 10 65 10C65 18 59 24 50 24Z" fill="#84CC16"/>')
BLUSH = '<circle cx="33" cy="66" r="3.5" fill="#F9A8A8"/><circle cx="67" cy="66" r="3.5" fill="#F9A8A8"/>'
MILO = {
    "happy": TOP + f'<circle cx="50" cy="62" r="30" fill="{MINT}"/><circle cx="41" cy="58" r="4" fill="{INK}"/><circle cx="59" cy="58" r="4" fill="{INK}"/>'
             f'<path d="M42 68Q50 75 58 68" fill="none" stroke="{INK}" stroke-width="4" stroke-linecap="round"/>' + BLUSH,
    "hungry": TOP + f'<circle cx="50" cy="62" r="30" fill="#FCD34D"/><path d="M36 58Q41 53 46 58M54 58Q59 53 64 58" fill="none" stroke="{INK}" stroke-width="4" stroke-linecap="round"/>'
              f'<ellipse cx="50" cy="71" rx="6" ry="5" fill="{INK}"/>',
    "thirsty": TOP + f'<circle cx="50" cy="62" r="30" fill="#7DD3FC"/><circle cx="41" cy="58" r="4" fill="{INK}"/><circle cx="59" cy="58" r="4" fill="{INK}"/>'
               f'<path d="M43 70H57" stroke="{INK}" stroke-width="4" stroke-linecap="round"/><path d="M80 40C76 46 76 50 80 50C84 50 84 46 80 40Z" fill="#0284C7"/>',
    "think": TOP + f'<circle cx="50" cy="62" r="30" fill="{MINT}"/><circle cx="43" cy="55" r="4" fill="{INK}"/><circle cx="61" cy="55" r="4" fill="{INK}"/>'
             f'<path d="M44 70H56" stroke="{INK}" stroke-width="4" stroke-linecap="round"/><circle cx="80" cy="34" r="4" fill="#C4B5FD"/><circle cx="88" cy="24" r="6" fill="#C4B5FD"/>',
    "proud": TOP + f'<circle cx="50" cy="62" r="30" fill="{LIME}"/><path d="M36 59Q41 53 46 59M54 59Q59 53 64 59" fill="none" stroke="{INK}" stroke-width="4" stroke-linecap="round"/>'
             f'<path d="M40 67Q50 78 60 67Z" fill="{INK}"/>' + BLUSH,
}

def svg(w, h, body, vb=None):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{vb or f"0 0 {w} {h}"}">{body}</svg>\n'

def write(rel, text):
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8", newline="\n")
    print("wrote", rel)

# Capacitor asset sources (npx capacitor-assets generate --android)
write("assets/icon-only.svg", svg(1024, 1024, f'<rect width="100" height="100" fill="{DEEP}"/>' + sprout(), "0 0 100 100"))
write("assets/icon-background.svg", svg(1024, 1024, f'<rect width="1024" height="1024" fill="{DEEP}"/>'))
# Adaptive foreground: capacitor-assets insets it 16.7% on each side, so it fills the part a
# launcher shows; draw the mark at the same size as icon-only, on transparent.
write("assets/icon-foreground.svg", svg(1024, 1024, sprout(), "0 0 100 100"))
splash = f'<rect width="2732" height="2732" fill="{DEEP}"/><g transform="translate(1366 1366) scale(7.2) translate(-50 -49.5)">{sprout()}</g>'
write("assets/splash.svg", svg(2732, 2732, splash))
write("assets/splash-dark.svg", svg(2732, 2732, splash))

# In-app logo, web favicon and the website (rounded tile)
logo = svg(100, 100, f'<rect width="100" height="100" rx="23" fill="{DEEP}"/>' + sprout())
write("src/assets/icon/macrotracker_app_logo.svg", logo)
write("macros-tracker-server/views/macrotracker_app_logo.svg", logo)

# Brand kit sources
write("docs/brand/sprout-icon.svg", logo)
write("docs/brand/sprout-mark.svg", svg(100, 100, sprout(stem=DEEP, left="#10B981", right="#84CC16", sw=5)))
write("docs/brand/sprout-mono.svg", svg(100, 100, sprout(stem="#fff", left="#fff", right="#fff", sw=6)))
for mood, body in MILO.items():
    write(f"docs/brand/milo/milo-{mood}.svg", svg(100, 100, body))
    # The app's copies (Milo's card, Add a meal, the Milo chat)
    write(f"src/assets/milo/milo-{mood}.svg", svg(100, 100, body))
# Close crop of happy Milo for small buttons (log bar, chat avatar)
write("src/assets/milo/milo-face.svg", svg(100, 100, MILO["happy"], "8 6 84 88"))

# Android small notification icon: the sprout in white only (the system tints it).
stat = """<?xml version="1.0" encoding="utf-8"?>
<!-- Small notification icon: the Sprout mark in one colour (the system tints it). Source: docs/brand/sprout-mono.svg -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="100"
    android:viewportHeight="100">
    <path
        android:strokeColor="#FFFFFFFF"
        android:strokeWidth="11"
        android:strokeLineCap="round"
        android:pathData="M50,92V48" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M50,60C28,60 12,46 12,24C34,24 50,39 50,60Z" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M50,50C50,28 65,12 88,12C88,34 72,50 50,50Z" />
</vector>
"""
write("android/app/src/main/res/drawable/ic_stat_notify.xml", stat)

# Milo for the home screen widgets: Android vector drawables, the same close crop as milo-face.
import xml.etree.ElementTree as ET

def argb(c):
    return "#FF" + c.lstrip("#").upper()

def vector_paths(body):
    out = []
    for el in ET.fromstring(f'<g xmlns="http://www.w3.org/2000/svg">{body}</g>'):
        tag, a = el.tag.split("}")[-1], el.attrib
        if tag == "path":
            d = a["d"]
        elif tag in ("circle", "ellipse"):
            cx, cy = float(a["cx"]), float(a["cy"])
            rx = float(a.get("rx", a.get("r"))); ry = float(a.get("ry", a.get("r")))
            d = f"M{cx - rx:g},{cy:g}a{rx:g},{ry:g} 0 1,0 {2 * rx:g},0a{rx:g},{ry:g} 0 1,0 {-2 * rx:g},0Z"
        else:
            continue
        attrs = [f'android:pathData="{d}"']
        if a.get("fill", "none" if "stroke" in a else "#000") != "none":
            attrs.append(f'android:fillColor="{argb(a.get("fill", "#000000"))}"')
        if "stroke" in a:
            attrs += [f'android:strokeColor="{argb(a["stroke"])}"', f'android:strokeWidth="{a.get("stroke-width", "1")}"']
            if a.get("stroke-linecap"):
                attrs.append(f'android:strokeLineCap="{a["stroke-linecap"]}"')
        out.append("        <path " + " ".join(attrs) + " />")
    return "\n".join(out)

for mood in ("happy", "hungry", "thirsty", "proud"):
    write(f"android/app/src/main/res/drawable/milo_{mood}.xml", f"""<?xml version="1.0" encoding="utf-8"?>
<!-- Milo ({mood}) for the home screen widgets. Generated by docs/brand/source/gen_svgs.py: don't edit. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="48dp"
    android:height="50dp"
    android:viewportWidth="84"
    android:viewportHeight="88">
    <group android:translateX="-8" android:translateY="-6">
{vector_paths(MILO[mood])}
    </group>
</vector>
""")
